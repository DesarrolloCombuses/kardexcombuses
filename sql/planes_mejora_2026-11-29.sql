-- ============================================================================
-- Kardex / ERP Combuses -- Indicador 5: cumplimiento de planes de mejora
--
-- LA FORMULA ES LA DEL DOCUMENTO
--   Acciones que vencian en el mes cerradas en plazo CON EVIDENCIA
--   / acciones que vencian en el mes * 100.    Meta >= 90%.
--
-- DE DONDE SALE EL MODELO
-- Del documento de evaluacion de desempeno que dejo Gerencia en la carpeta
-- "indicadores gerencia". Ahi estan los cinco planes de mejora de noviembre
-- (cada uno con objetivo, indicador, meta y responsable), la matriz de
-- seguimiento semanal que los parte en actividades, y el formato de
-- seguimiento individual de compromisos. Son dos niveles:
--
--   PLAN      "Cumplimiento de vacantes"      -- el objetivo del mes
--   ACCION    "Entrevistas y seleccion"       -- lo que alguien tiene que
--                                                hacer, con fecha y evidencia
--
-- EL INDICADOR SE MIDE SOBRE LAS ACCIONES, NO SOBRE LOS PLANES
-- Un plan no "vence": lo que vence es cada accion. Por eso el denominador
-- son las acciones con fecha de compromiso dentro del mes, y el numerador
-- las que ademas se cerraron a tiempo y con evidencia.
--
-- "CON EVIDENCIA" ES UNA CONDICION, NO UN ADORNO
-- Una accion marcada como cumplida sin evidencia NO entra al numerador. Es
-- literal en la formula, y es lo unico que separa este indicador de una
-- lista de buenas intenciones. El concepto final del lider del documento
-- dice lo mismo: "No cumple: ejecuto menos del 70% o NO PRESENTO EVIDENCIAS".
--
-- REPROGRAMAR NO PUEDE SER LA SALIDA FACIL
-- El documento contempla el estado "Reprogramado: actividad aplazada con
-- justificacion". Mover la fecha saca la accion del mes y la mete en otro,
-- asi que reprogramar sin control volveria el indicador imposible de
-- incumplir. Por eso: reprogramar exige motivo, queda el rastro de la fecha
-- anterior y de cuantas veces se ha movido, y la lectura devuelve
-- `reprogramadas` al lado del porcentaje. El numero no se castiga solo; se
-- muestra para que nadie lo lea sin saberlo.
--
-- Seguro de re-ejecutar.
-- ============================================================================

create table if not exists public.kardex_planes_mejora (
  id uuid primary key default gen_random_uuid(),

  nombre text not null,
  objetivo text,

  -- Tal como los escribe el documento: texto, no una formula. El indicador
  -- del plan es cosa del plan; el indicador 5 mide si sus acciones se
  -- cumplieron.
  indicador text,
  meta text,
  responsable text,

  -- Mes al que pertenece el plan (siempre dia 1). Los planes del documento
  -- son "Planes de Mejora de Desempeno - Noviembre".
  mes date not null,

  -- 'abierto' mientras tenga acciones por cerrar. 'cerrado' cuando el lider
  -- emite el concepto final. 'anulado' si el plan se cae.
  estado text not null default 'abierto'
    check (estado in ('abierto', 'cerrado', 'anulado')),

  -- De donde salio el plan: del documento mensual de Gerencia, de una
  -- evaluacion de desempeno con resultado entre 3,0 y 3,4 (el documento dice
  -- que ahi va "Plan de mejora"), o de un proceso disciplinario.
  origen text not null default 'mensual'
    check (origen in ('mensual', 'evaluacion', 'disciplinario', 'otro')),

  observaciones text,
  registrado_por_email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint kardex_planes_nombre_no_vacio check (btrim(nombre) <> ''),
  constraint kardex_planes_mes_dia1 check (mes = date_trunc('month', mes)::date)
);

create index if not exists idx_kardex_planes_mes
  on public.kardex_planes_mejora (mes desc, estado);

comment on table public.kardex_planes_mejora is
  'Planes de mejora de desempeno. El indicador 5 no se mide sobre estos sino sobre sus acciones (kardex_plan_acciones).';

-- ---------------------------------------------------------------------------
-- Las acciones: lo que de verdad vence
-- ---------------------------------------------------------------------------
create table if not exists public.kardex_plan_acciones (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.kardex_planes_mejora(id) on delete cascade,

  descripcion text not null,
  responsable text,

  -- Cuando el compromiso es de una persona concreta (el "FORMATO DE
  -- SEGUIMIENTO INDIVIDUAL DE COMPROMISOS" del documento). Opcional: muchas
  -- acciones son de un area, no de alguien.
  employee_id uuid references public.employees(id) on delete set null,

  -- La fecha que define a que mes pertenece la accion. Es la que se mueve
  -- cuando se reprograma.
  fecha_compromiso date not null,

  -- Cuando el lider verifico. Si es posterior a fecha_compromiso, la accion
  -- se cerro TARDE y no entra al numerador.
  fecha_verificacion date,

  -- Que se presento como prueba. Sin esto no cuenta como cumplida.
  evidencia text,
  evidencia_url text,

  estado text not null default 'pendiente'
    check (estado in ('pendiente', 'cumplida', 'no_cumplida')),

  -- Rastro de las reprogramaciones.
  veces_reprogramada integer not null default 0,
  fecha_compromiso_original date,
  motivo_reprogramacion text,

  observacion text,
  cerrada_por_email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint kardex_acciones_descripcion_no_vacia check (btrim(descripcion) <> ''),

  -- Una accion cumplida tiene fecha de verificacion y evidencia. Sin las dos
  -- no es una accion cerrada, es una casilla marcada.
  constraint kardex_acciones_cumplida_completa check (
    estado <> 'cumplida'
    or (fecha_verificacion is not null
        and nullif(btrim(coalesce(evidencia, '')), '') is not null)),

  constraint kardex_acciones_reprogramada_con_motivo check (
    veces_reprogramada = 0
    or nullif(btrim(coalesce(motivo_reprogramacion, '')), '') is not null),

  constraint kardex_acciones_veces_no_negativa check (veces_reprogramada >= 0)
);

create index if not exists idx_kardex_acciones_plan
  on public.kardex_plan_acciones (plan_id);
create index if not exists idx_kardex_acciones_mes
  on public.kardex_plan_acciones (fecha_compromiso);

comment on column public.kardex_plan_acciones.evidencia is
  'Que se presento como prueba. Sin evidencia la accion NO entra al numerador del indicador 5, aunque este marcada como cumplida.';
comment on column public.kardex_plan_acciones.veces_reprogramada is
  'Cuantas veces se movio la fecha. Se muestra al lado del indicador: reprogramar saca la accion del mes.';

-- ---------------------------------------------------------------------------
-- Quien ve y quien escribe
-- ---------------------------------------------------------------------------
-- NO se usa kardex_es_gestion_humana(): deja entrar a los viewer.
create or replace function kardex_planes_puede_ver()
returns boolean language sql stable as $$
  select coalesce(
    kardex_mi_rol_autorizado() = 'admin'
    or kardex_mi_grupo() = 'GESTION HUMANA'
    or kardex_tiene_permiso('planes-mejora', 'ver')
    or kardex_tiene_permiso('personal-rotacion', 'ver'),
    false);
$$;

create or replace function kardex_planes_puede_editar()
returns boolean language sql stable as $$
  select coalesce(
    kardex_mi_rol_autorizado() = 'admin'
    or kardex_mi_grupo() = 'GESTION HUMANA'
    or kardex_tiene_permiso('planes-mejora', 'agregar')
    or kardex_tiene_permiso('planes-mejora', 'editar'),
    false);
$$;

create or replace function kardex_planes_puede_borrar()
returns boolean language sql stable as $$
  select coalesce(
    kardex_mi_rol_autorizado() = 'admin'
    or kardex_mi_grupo() = 'GESTION HUMANA'
    or kardex_tiene_permiso('planes-mejora', 'borrar'),
    false);
$$;

revoke all on function kardex_planes_puede_ver() from public, anon;
revoke all on function kardex_planes_puede_editar() from public, anon;
revoke all on function kardex_planes_puede_borrar() from public, anon;
grant execute on function kardex_planes_puede_ver() to authenticated;
grant execute on function kardex_planes_puede_editar() to authenticated;
grant execute on function kardex_planes_puede_borrar() to authenticated;

alter table public.kardex_planes_mejora enable row level security;
alter table public.kardex_plan_acciones enable row level security;

do $$
declare t text;
begin
  foreach t in array array['kardex_planes_mejora', 'kardex_plan_acciones'] loop
    execute format('drop policy if exists %I_sel on public.%I', t, t);
    execute format('create policy %I_sel on public.%I for select to authenticated using (kardex_planes_puede_ver())', t, t);
    execute format('drop policy if exists %I_ins on public.%I', t, t);
    execute format('create policy %I_ins on public.%I for insert to authenticated with check (kardex_planes_puede_editar())', t, t);
    execute format('drop policy if exists %I_upd on public.%I', t, t);
    execute format('create policy %I_upd on public.%I for update to authenticated using (kardex_planes_puede_editar()) with check (kardex_planes_puede_editar())', t, t);
    execute format('drop policy if exists %I_del on public.%I', t, t);
    execute format('create policy %I_del on public.%I for delete to authenticated using (kardex_planes_puede_borrar())', t, t);
    execute format('revoke all on table public.%I from public, anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Guardar un plan
-- ---------------------------------------------------------------------------
create or replace function kardex_plan_guardar(
  p_id uuid default null,
  p_nombre text default null,
  p_objetivo text default null,
  p_indicador text default null,
  p_meta text default null,
  p_responsable text default null,
  p_mes date default null,
  p_origen text default 'mensual',
  p_observaciones text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_correo text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_nombre text := nullif(btrim(coalesce(p_nombre, '')), '');
  v_mes date := date_trunc('month', coalesce(p_mes, current_date))::date;
  v_id uuid;
begin
  if not kardex_planes_puede_editar() then
    raise exception 'Tu cuenta no tiene permiso para registrar planes de mejora'
      using errcode = '42501';
  end if;
  if v_nombre is null then
    raise exception 'El plan necesita un nombre' using errcode = '22023';
  end if;

  if p_id is null then
    insert into kardex_planes_mejora
      (nombre, objetivo, indicador, meta, responsable, mes, origen, observaciones, registrado_por_email)
    values
      (v_nombre, nullif(btrim(coalesce(p_objetivo, '')), ''),
       nullif(btrim(coalesce(p_indicador, '')), ''), nullif(btrim(coalesce(p_meta, '')), ''),
       nullif(btrim(coalesce(p_responsable, '')), ''), v_mes,
       coalesce(nullif(btrim(coalesce(p_origen, '')), ''), 'mensual'),
       nullif(btrim(coalesce(p_observaciones, '')), ''), v_correo)
    returning id into v_id;
  else
    update kardex_planes_mejora set
      nombre = v_nombre,
      objetivo = nullif(btrim(coalesce(p_objetivo, '')), ''),
      indicador = nullif(btrim(coalesce(p_indicador, '')), ''),
      meta = nullif(btrim(coalesce(p_meta, '')), ''),
      responsable = nullif(btrim(coalesce(p_responsable, '')), ''),
      mes = v_mes,
      origen = coalesce(nullif(btrim(coalesce(p_origen, '')), ''), origen),
      observaciones = nullif(btrim(coalesce(p_observaciones, '')), ''),
      updated_at = now()
    where id = p_id
    returning id into v_id;
    if v_id is null then
      raise exception 'Ese plan no existe' using errcode = '22023';
    end if;
  end if;

  return v_id;
end;
$$;

revoke all on function kardex_plan_guardar(uuid, text, text, text, text, text, date, text, text)
  from public, anon;
grant execute on function kardex_plan_guardar(uuid, text, text, text, text, text, date, text, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Guardar una accion
-- ---------------------------------------------------------------------------
create or replace function kardex_accion_guardar(
  p_id uuid default null,
  p_plan_id uuid default null,
  p_descripcion text default null,
  p_responsable text default null,
  p_employee_id uuid default null,
  p_fecha_compromiso date default null,
  p_observacion text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_desc text := nullif(btrim(coalesce(p_descripcion, '')), '');
  v_id uuid;
begin
  if not kardex_planes_puede_editar() then
    raise exception 'Tu cuenta no tiene permiso para registrar acciones'
      using errcode = '42501';
  end if;
  if v_desc is null then
    raise exception 'La accion necesita una descripcion' using errcode = '22023';
  end if;
  if p_fecha_compromiso is null then
    raise exception 'La accion necesita una fecha de compromiso' using errcode = '22023';
  end if;

  if p_id is null then
    if p_plan_id is null then
      raise exception 'La accion tiene que pertenecer a un plan' using errcode = '22023';
    end if;
    insert into kardex_plan_acciones
      (plan_id, descripcion, responsable, employee_id, fecha_compromiso, observacion)
    values
      (p_plan_id, v_desc, nullif(btrim(coalesce(p_responsable, '')), ''),
       p_employee_id, p_fecha_compromiso, nullif(btrim(coalesce(p_observacion, '')), ''))
    returning id into v_id;
  else
    -- Corregir una accion NO mueve su fecha sin dejar rastro: para eso esta
    -- kardex_accion_reprogramar. Aqui la fecha solo se puede corregir
    -- mientras la accion siga pendiente.
    update kardex_plan_acciones set
      descripcion = v_desc,
      responsable = nullif(btrim(coalesce(p_responsable, '')), ''),
      employee_id = p_employee_id,
      fecha_compromiso = case when estado = 'pendiente' then p_fecha_compromiso else fecha_compromiso end,
      observacion = nullif(btrim(coalesce(p_observacion, '')), ''),
      updated_at = now()
    where id = p_id
    returning id into v_id;
    if v_id is null then
      raise exception 'Esa accion no existe' using errcode = '22023';
    end if;
  end if;

  return v_id;
end;
$$;

revoke all on function kardex_accion_guardar(uuid, uuid, text, text, uuid, date, text)
  from public, anon;
grant execute on function kardex_accion_guardar(uuid, uuid, text, text, uuid, date, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Cerrar una accion
-- ---------------------------------------------------------------------------
-- La evidencia la exige la funcion y tambien un CHECK de la tabla: la
-- formula del indicador dice "con evidencia", y eso no puede depender de que
-- la pantalla se acuerde de pedirla.
create or replace function kardex_accion_cerrar(
  p_id uuid,
  p_estado text,
  p_fecha_verificacion date default null,
  p_evidencia text default null,
  p_evidencia_url text default null,
  p_observacion text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_correo text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_estado text := nullif(btrim(lower(coalesce(p_estado, ''))), '');
  v_fecha date := coalesce(p_fecha_verificacion, current_date);
  v_existe boolean;
begin
  if not kardex_planes_puede_editar() then
    raise exception 'Tu cuenta no tiene permiso para cerrar acciones'
      using errcode = '42501';
  end if;

  select true into v_existe from kardex_plan_acciones where id = p_id;
  if v_existe is null then
    raise exception 'Esa accion no existe' using errcode = '22023';
  end if;

  if v_estado = 'cumplida' then
    if nullif(btrim(coalesce(p_evidencia, '')), '') is null then
      raise exception 'Para dar por cumplida la accion hay que decir con que evidencia'
        using errcode = '22023';
    end if;
    if v_fecha > current_date then
      raise exception 'Esa fecha de verificacion todavia no llega' using errcode = '22023';
    end if;

    update kardex_plan_acciones set
      estado = 'cumplida',
      fecha_verificacion = v_fecha,
      evidencia = btrim(p_evidencia),
      evidencia_url = nullif(btrim(coalesce(p_evidencia_url, '')), ''),
      observacion = coalesce(nullif(btrim(coalesce(p_observacion, '')), ''), observacion),
      cerrada_por_email = v_correo,
      updated_at = now()
    where id = p_id;

  elsif v_estado = 'no_cumplida' then
    update kardex_plan_acciones set
      estado = 'no_cumplida',
      fecha_verificacion = v_fecha,
      evidencia = nullif(btrim(coalesce(p_evidencia, '')), ''),
      evidencia_url = nullif(btrim(coalesce(p_evidencia_url, '')), ''),
      observacion = coalesce(nullif(btrim(coalesce(p_observacion, '')), ''), observacion),
      cerrada_por_email = v_correo,
      updated_at = now()
    where id = p_id;

  elsif v_estado = 'pendiente' then
    -- Reabrir: se borra el cierre, no se "corrige" encima.
    update kardex_plan_acciones set
      estado = 'pendiente',
      fecha_verificacion = null,
      evidencia = null,
      evidencia_url = null,
      cerrada_por_email = null,
      updated_at = now()
    where id = p_id;

  else
    raise exception 'Estado de accion desconocido: %', coalesce(v_estado, '(vacio)')
      using errcode = '22023';
  end if;
end;
$$;

revoke all on function kardex_accion_cerrar(uuid, text, date, text, text, text) from public, anon;
grant execute on function kardex_accion_cerrar(uuid, text, date, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Reprogramar
-- ---------------------------------------------------------------------------
-- Mover la fecha saca la accion del mes en el que vencia. Por eso tiene
-- funcion propia, exige motivo, guarda la fecha original y lleva la cuenta.
create or replace function kardex_accion_reprogramar(
  p_id uuid,
  p_nueva_fecha date,
  p_motivo text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actual date;
  v_original date;
begin
  if not kardex_planes_puede_editar() then
    raise exception 'Tu cuenta no tiene permiso para reprogramar acciones'
      using errcode = '42501';
  end if;
  if nullif(btrim(coalesce(p_motivo, '')), '') is null then
    raise exception 'Reprogramar exige decir por que' using errcode = '22023';
  end if;
  if p_nueva_fecha is null then
    raise exception 'Falta la nueva fecha' using errcode = '22023';
  end if;

  select fecha_compromiso, fecha_compromiso_original
    into v_actual, v_original
  from kardex_plan_acciones where id = p_id;

  if v_actual is null then
    raise exception 'Esa accion no existe' using errcode = '22023';
  end if;
  if p_nueva_fecha <= v_actual then
    raise exception 'Reprogramar es mover la fecha hacia adelante' using errcode = '22023';
  end if;

  update kardex_plan_acciones set
    fecha_compromiso = p_nueva_fecha,
    fecha_compromiso_original = coalesce(v_original, v_actual),
    veces_reprogramada = veces_reprogramada + 1,
    motivo_reprogramacion = btrim(p_motivo),
    estado = 'pendiente',
    fecha_verificacion = null,
    updated_at = now()
  where id = p_id;
end;
$$;

revoke all on function kardex_accion_reprogramar(uuid, date, text) from public, anon;
grant execute on function kardex_accion_reprogramar(uuid, date, text) to authenticated;

create or replace function kardex_plan_eliminar(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not kardex_planes_puede_borrar() then
    raise exception 'Tu cuenta no tiene permiso para borrar planes' using errcode = '42501';
  end if;
  delete from kardex_planes_mejora where id = p_id;
end;
$$;

create or replace function kardex_accion_eliminar(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not kardex_planes_puede_borrar() then
    raise exception 'Tu cuenta no tiene permiso para borrar acciones' using errcode = '42501';
  end if;
  delete from kardex_plan_acciones where id = p_id;
end;
$$;

revoke all on function kardex_plan_eliminar(uuid) from public, anon;
revoke all on function kardex_accion_eliminar(uuid) from public, anon;
grant execute on function kardex_plan_eliminar(uuid) to authenticated;
grant execute on function kardex_accion_eliminar(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- El indicador
-- ---------------------------------------------------------------------------
-- `cumplidas_tarde` y `reprogramadas` viajan al lado del porcentaje a
-- proposito: un 100% logrado moviendo fechas no es un 100%, y un mes con
-- tres acciones no se lee igual que uno con treinta.
create or replace function kardex_gh_indicador_planes(p_meses integer default 12)
returns table (
  mes date,
  debian integer,
  cumplidas_en_plazo integer,
  cumplidas_tarde integer,
  cumplidas_sin_evidencia integer,
  no_cumplidas integer,
  pendientes_vencidas integer,
  pendientes_por_vencer integer,
  reprogramadas_hacia_el_mes integer,
  pct numeric,
  mes_en_curso boolean
)
language sql
stable
as $$
  with v as (
    select
      date_trunc('month', a.fecha_compromiso)::date as mes,
      a.estado,
      a.fecha_compromiso,
      a.fecha_verificacion,
      nullif(btrim(coalesce(a.evidencia, '')), '') is not null as con_evidencia,
      a.veces_reprogramada
    from kardex_plan_acciones a
    join kardex_planes_mejora p on p.id = a.plan_id
    where p.estado <> 'anulado'
      and a.fecha_compromiso >= (date_trunc('month', current_date)
            - make_interval(months => greatest(coalesce(p_meses, 12), 1) - 1))::date
  ),
  g as (
    select
      v.mes,
      count(*)::integer debian,
      count(*) filter (where v.estado = 'cumplida' and v.con_evidencia
                         and v.fecha_verificacion <= v.fecha_compromiso)::integer en_plazo,
      count(*) filter (where v.estado = 'cumplida' and v.con_evidencia
                         and v.fecha_verificacion > v.fecha_compromiso)::integer tarde,
      count(*) filter (where v.estado = 'cumplida' and not v.con_evidencia)::integer sin_evidencia,
      count(*) filter (where v.estado = 'no_cumplida')::integer no_cumplidas,
      count(*) filter (where v.estado = 'pendiente'
                         and v.fecha_compromiso < current_date)::integer pend_vencidas,
      count(*) filter (where v.estado = 'pendiente'
                         and v.fecha_compromiso >= current_date)::integer pend_por_vencer,
      count(*) filter (where v.veces_reprogramada > 0)::integer reprogramadas
    from v group by v.mes
  )
  select
    g.mes, g.debian, g.en_plazo, g.tarde, g.sin_evidencia, g.no_cumplidas,
    g.pend_vencidas, g.pend_por_vencer, g.reprogramadas,
    case when g.debian = 0 then null
         else round(g.en_plazo::numeric * 100 / g.debian, 1) end as pct,
    g.mes = date_trunc('month', current_date)::date as mes_en_curso
  from g
  order by g.mes desc;
$$;

revoke all on function kardex_gh_indicador_planes(integer) from public, anon;
grant execute on function kardex_gh_indicador_planes(integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Lo que lee la pantalla
-- ---------------------------------------------------------------------------
create or replace function kardex_planes_listar(p_meses integer default 6)
returns table (
  id uuid,
  nombre text,
  objetivo text,
  indicador text,
  meta text,
  responsable text,
  mes date,
  estado text,
  origen text,
  observaciones text,
  acciones integer,
  cumplidas integer,
  vencidas integer
)
language sql
stable
as $$
  select
    p.id, p.nombre, p.objetivo, p.indicador, p.meta, p.responsable,
    p.mes, p.estado, p.origen, p.observaciones,
    count(a.id)::integer as acciones,
    count(a.id) filter (where a.estado = 'cumplida')::integer as cumplidas,
    count(a.id) filter (where a.estado = 'pendiente'
                          and a.fecha_compromiso < current_date)::integer as vencidas
  from kardex_planes_mejora p
  left join kardex_plan_acciones a on a.plan_id = p.id
  where p.mes >= (date_trunc('month', current_date)
        - make_interval(months => greatest(coalesce(p_meses, 6), 1) - 1))::date
  group by p.id
  -- Por created_at y no alfabetico: los cinco planes del documento tienen un
  -- orden (1 vacantes, 2 comunicacion, 3 compromisos...) y ordenarlos por
  -- nombre lo perderia.
  order by p.mes desc, p.created_at;
$$;

create or replace function kardex_plan_acciones_listar(p_plan_id uuid)
returns table (
  id uuid,
  plan_id uuid,
  descripcion text,
  responsable text,
  employee_id uuid,
  empleado_nombre text,
  fecha_compromiso date,
  fecha_verificacion date,
  evidencia text,
  evidencia_url text,
  estado text,
  veces_reprogramada integer,
  fecha_compromiso_original date,
  motivo_reprogramacion text,
  observacion text,
  dias integer,
  cuenta_en_el_indicador boolean
)
language sql
stable
as $$
  select
    a.id, a.plan_id, a.descripcion, a.responsable, a.employee_id,
    e.nombre as empleado_nombre,
    a.fecha_compromiso, a.fecha_verificacion, a.evidencia, a.evidencia_url,
    a.estado, a.veces_reprogramada, a.fecha_compromiso_original,
    a.motivo_reprogramacion, a.observacion,
    (coalesce(a.fecha_verificacion, current_date) - a.fecha_compromiso)::integer as dias,
    (a.estado = 'cumplida'
      and nullif(btrim(coalesce(a.evidencia, '')), '') is not null
      and a.fecha_verificacion <= a.fecha_compromiso) as cuenta_en_el_indicador
  from kardex_plan_acciones a
  left join employees e on e.id = a.employee_id
  where a.plan_id = p_plan_id
  order by a.fecha_compromiso, a.descripcion;
$$;

revoke all on function kardex_planes_listar(integer) from public, anon;
revoke all on function kardex_plan_acciones_listar(uuid) from public, anon;
grant execute on function kardex_planes_listar(integer) to authenticated;
grant execute on function kardex_plan_acciones_listar(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Los cinco planes de noviembre que trae el documento
-- ---------------------------------------------------------------------------
-- Se siembran tal cual los escribio Gerencia, con las diez actividades de su
-- matriz de seguimiento semanal. No hay un solo dato de persona aqui: son
-- objetivos de area, y el responsable es un cargo.
--
-- SOBRE LA FECHA DE CADA ACCION
-- La matriz del documento las programa por semanas (marca las cuatro para
-- todas), no en un dia concreto. El mes SI es cierto, el dia no. Se usa el
-- cierre del mes como fecha de compromiso y cada accion lo dice en su
-- observacion, para que Gestion Humana la corrija con la fecha real en vez
-- de empezar con la pantalla vacia. Ninguna nace cerrada: el indicador de
-- noviembre arranca en 0% con diez acciones por vencer, que es la verdad.
--
-- Idempotente: no vuelve a insertar lo que ya este.

insert into public.kardex_planes_mejora
  (nombre, objetivo, indicador, meta, responsable, mes, origen, observaciones)
select d.* from (values
  ('Cumplimiento de vacantes',
   'Garantizar la cobertura oportuna de las vacantes solicitadas por las áreas de la organización.',
   'Vacantes cubiertas / Vacantes solicitadas',
   '100% de las vacantes priorizadas cubiertas dentro del tiempo establecido',
   'Coordinación de Gestión Humana', date '2026-11-01', 'mensual',
   'Del documento de planes de mejora de noviembre. Se cruza con el indicador 6 (tiempo de cobertura de vacantes).'),
  ('Mejora de la comunicación del área administrativa',
   'Fortalecer el flujo de información entre las áreas administrativas y operativas.',
   'Reuniones realizadas y compromisos comunicados',
   '100% de reuniones programadas ejecutadas y comunicadas',
   'Coordinadores Administrativos y líderes de área', date '2026-11-01', 'mensual',
   'Del documento de planes de mejora de noviembre.'),
  ('Establecimiento de compromisos con Gestores de Servicio y Gestores de Movilidad',
   'Definir e implementar acuerdos de convivencia, conducta y desempeño laboral.',
   'Colaboradores con compromiso firmado',
   '100% del personal firmado y socializado',
   'Líder de Servicios y Jefes de Ruta', date '2026-11-01', 'mensual',
   'Del documento de planes de mejora de noviembre. El acta de compromiso del 06/11/2026 es parte de su evidencia.'),
  ('Seguimiento al cumplimiento de compromisos de desempeño',
   'Verificar el avance y ejecución de los compromisos adquiridos en evaluaciones anteriores.',
   'Compromisos ejecutados / Compromisos establecidos',
   '≥ 90% de cumplimiento',
   'Líderes de proceso', date '2026-11-01', 'mensual',
   'Del documento de planes de mejora de noviembre.'),
  ('Evidencia y cierre de planes de mejoramiento',
   'Documentar las acciones ejecutadas y validar su efectividad.',
   'Planes cerrados con evidencia',
   '100% de los planes de mejora documentados y evaluados',
   'Gestión Humana y líderes directos', date '2026-11-01', 'mensual',
   'Del documento de planes de mejora de noviembre.')
) as d(nombre, objetivo, indicador, meta, responsable, mes, origen, observaciones)
where not exists (
  select 1 from public.kardex_planes_mejora p
  where p.nombre = d.nombre and p.mes = d.mes);

-- Las diez actividades de la matriz de seguimiento semanal.
insert into public.kardex_plan_acciones
  (plan_id, descripcion, responsable, fecha_compromiso, observacion)
select p.id, a.descripcion, a.responsable, date '2026-11-30',
       'Evidencia esperada: ' || a.evidencia
       || '. La matriz del documento la programa por semanas, sin dia fijo: '
       || 'la fecha es el cierre del mes hasta que se ponga la real.'
from (values
  ('Cumplimiento de vacantes', 'Publicación de vacantes y recepción de hojas de vida', 'Gestión Humana', 'publicaciones y bases de datos'),
  ('Cumplimiento de vacantes', 'Entrevistas y selección de candidatos', 'Gestión Humana', 'formatos de entrevista'),
  ('Cumplimiento de vacantes', 'Contratación e ingreso del personal', 'Gestión Humana', 'contratos firmados'),
  ('Mejora de la comunicación del área administrativa', 'Reunión de seguimiento entre líderes administrativos', 'Coordinadores', 'actas de reunión'),
  ('Mejora de la comunicación del área administrativa', 'Socialización de decisiones y novedades', 'Coordinadores', 'correos o circulares'),
  ('Establecimiento de compromisos con Gestores de Servicio y Gestores de Movilidad', 'Reuniones de convivencia laboral', 'Líder de Servicios', 'actas firmadas'),
  ('Establecimiento de compromisos con Gestores de Servicio y Gestores de Movilidad', 'Socialización de compromisos de desempeño', 'Líder de Servicios', 'formatos firmados'),
  ('Seguimiento al cumplimiento de compromisos de desempeño', 'Verificación individual de cumplimiento', 'Líderes de proceso', 'registro de seguimiento'),
  ('Seguimiento al cumplimiento de compromisos de desempeño', 'Retroalimentación al colaborador', 'Líderes de proceso', 'formato de retroalimentación'),
  ('Evidencia y cierre de planes de mejoramiento', 'Validación de evidencias y resultados', 'Gestión Humana', 'informe final')
) as a(plan, descripcion, responsable, evidencia)
join public.kardex_planes_mejora p on p.nombre = a.plan and p.mes = date '2026-11-01'
where not exists (
  select 1 from public.kardex_plan_acciones x
  where x.plan_id = p.id and x.descripcion = a.descripcion);

-- ============================================================================
-- Kardex / ERP Combuses -- Indicador 3: cumplimiento de evaluaciones de
-- desempeno
--
-- LA FORMULA ES LA DEL DOCUMENTO
--   Evaluaciones con vencimiento en el mes completadas en plazo
--   / evaluaciones que vencian en el mes * 100.    Meta 100%.
--
-- QUE VENCE EN EL MES, Y POR QUE ESO NO NECESITA UN CALENDARIO
-- El documento define la evaluacion de desempeno MENSUAL para todo el
-- personal, y Gerencia lo confirmo el 2026-11-29: se evalua a todo el mundo
-- todos los meses. Entonces el calendario no hay que inventarlo ni
-- digitarlo: cada empleado activo debe una evaluacion cada mes, y el plazo
-- es el ultimo dia de ese mes. Evaluar en diciembre el desempeno de
-- noviembre es evaluar tarde.
--
-- SOLO CUENTA LA MENSUAL
-- El documento define cuatro evaluaciones (mensual, semestral, periodo de
-- prueba y satisfaccion). La tabla las acepta todas, pero el indicador 3
-- solo mira la mensual: la de periodo de prueba ya la mide el indicador 4
-- (kardex_contratos_indicador_evaluacion) y contarla dos veces inflaria los
-- dos numeros.
--
-- QUIEN EVALUA A QUIEN SALE DEL ORGANIGRAMA
-- No se vuelve a digitar: es `evaluador` (o, si esta vacio, `padre`) de
-- kardex_organigrama, que se cargo de la MATRIZ DE RESPONSABLES DE
-- EVALUACION. Una caja sin nadie adentro deja a sus evaluados SIN EVALUADOR
-- ASIGNADO, y eso no se esconde: la lectura lo devuelve como tal, porque es
-- justo lo que hay que resolver.
--
-- EL DENOMINADOR NO SE RECONSTRUYE HACIA ATRAS
-- Son los empleados activos HOY. De quien ya salio no se vuelve a preguntar
-- si lo evaluaron en junio. A quien se le conoce la fecha de ingreso, solo
-- se le exige desde su mes de ingreso; a los 93 que no la tienen cargada se
-- les cuenta desde el principio, y la pantalla lo advierte.
--
-- LOS PESOS SON DATOS, NO CODIGO
-- Los seis factores de la evaluacion mensual y sus pesos (30/25/15/10/10/10)
-- estan en una tabla. Si Gerencia cambia un peso, se cambia ahi y el total
-- se recalcula solo: no hay que tocar ni la pantalla ni una formula escrita
-- a mano.
--
-- Seguro de re-ejecutar.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Los factores y sus pesos
-- ---------------------------------------------------------------------------
create table if not exists public.kardex_evaluacion_factores (
  tipo text not null check (tipo in ('mensual', 'periodo_prueba')),
  codigo text not null,
  nombre text not null,
  peso numeric not null check (peso > 0 and peso <= 100),
  orden integer not null default 0,
  primary key (tipo, codigo)
);

comment on table public.kardex_evaluacion_factores is
  'Factores y pesos de cada tipo de evaluacion, del documento de Gerencia. El total se calcula con estos pesos, no con una formula en el codigo.';

insert into public.kardex_evaluacion_factores (tipo, codigo, nombre, peso, orden)
select * from (values
  -- EVALUACION DE DESEMPENO MENSUAL
  ('mensual', 'funciones',      'Cumplimiento de funciones',   30, 1),
  ('mensual', 'calidad',        'Calidad del trabajo',         25, 2),
  ('mensual', 'responsabilidad','Responsabilidad',             15, 3),
  ('mensual', 'equipo',         'Trabajo en equipo',           10, 4),
  ('mensual', 'actitud',        'Actitud y disciplina',        10, 5),
  ('mensual', 'sst',            'Cumplimiento SST y normas',   10, 6),
  -- EVALUACION DE PERIODO DE PRUEBA (contratos a termino fijo de 3 meses)
  ('periodo_prueba', 'adaptacion',   'Adaptación al cargo',          20, 1),
  ('periodo_prueba', 'funciones',    'Cumplimiento de funciones',    25, 2),
  ('periodo_prueba', 'calidad',      'Calidad del trabajo',          20, 3),
  ('periodo_prueba', 'disciplina',   'Disciplina y cumplimiento',    15, 4),
  ('periodo_prueba', 'relaciones',   'Relaciones interpersonales',   10, 5),
  ('periodo_prueba', 'compromiso',   'Compromiso institucional',     10, 6)
) as d(tipo, codigo, nombre, peso, orden)
on conflict (tipo, codigo) do update set
  nombre = excluded.nombre, peso = excluded.peso, orden = excluded.orden;

-- ---------------------------------------------------------------------------
-- Las evaluaciones
-- ---------------------------------------------------------------------------
create table if not exists public.kardex_evaluaciones (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,

  tipo text not null default 'mensual'
    check (tipo in ('mensual', 'periodo_prueba', 'semestral', 'satisfaccion')),

  -- El mes evaluado, siempre dia 1. No es la fecha en que se hizo.
  periodo date not null,

  -- Cuando se hizo. Si cae despues del ultimo dia del periodo, se hizo
  -- tarde y no entra al numerador del indicador 3.
  fecha_evaluacion date not null,

  -- Calculados por kardex_evaluacion_guardar con los pesos de la tabla de
  -- factores. No se digitan.
  total numeric,
  concepto text,

  -- Solo para la de periodo de prueba (el documento pide concepto y
  -- recomendacion del lider).
  supera_prueba boolean,
  recomendacion text check (recomendacion is null or recomendacion in
    ('continuar', 'continuar_con_plan', 'no_supera')),

  fortalezas text,
  por_mejorar text,
  observaciones text,

  evaluador_email text,
  evaluador_nombre text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- Una evaluacion de un tipo por empleado y periodo. Si llega otra,
  -- corrige la que habia.
  constraint kardex_evaluaciones_unica unique (employee_id, tipo, periodo),

  constraint kardex_evaluaciones_periodo_dia1 check (periodo = date_trunc('month', periodo)::date),

  -- No se puede evaluar un mes antes de que empiece.
  constraint kardex_evaluaciones_fecha_no_antes check (fecha_evaluacion >= periodo),

  constraint kardex_evaluaciones_total_en_escala check (
    total is null or (total >= 1 and total <= 5))
);

create index if not exists idx_kardex_evaluaciones_periodo
  on public.kardex_evaluaciones (periodo desc, tipo);
create index if not exists idx_kardex_evaluaciones_empleado
  on public.kardex_evaluaciones (employee_id, periodo desc);

comment on column public.kardex_evaluaciones.periodo is
  'Mes evaluado (dia 1). El plazo es el ultimo dia de ese mes: evaluarlo despues cuenta como tarde.';

create table if not exists public.kardex_evaluacion_puntajes (
  evaluacion_id uuid not null references public.kardex_evaluaciones(id) on delete cascade,
  factor_codigo text not null,
  puntaje smallint not null check (puntaje between 1 and 5),
  primary key (evaluacion_id, factor_codigo)
);

-- ---------------------------------------------------------------------------
-- Quien evalua a quien
-- ---------------------------------------------------------------------------
-- Sale del organigrama: la caja del cargo del empleado, y de ahi su
-- evaluador. Devuelve null cuando el cargo no tiene caja.
create or replace function kardex_evaluador_de(p_employee_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(o.evaluador, o.padre)
  from employees e
  join kardex_organigrama o on o.codigo = kardex_organigrama_caja_de_cargo(e.cargo)
  where e.id = p_employee_id;
$$;

-- Si la cuenta que esta mirando ocupa la caja que evalua a esa persona.
-- Asi un lider con cuenta de empleado puede evaluar a su equipo sin que
-- haya que darle permisos de Gestion Humana.
create or replace function kardex_soy_evaluador_de(p_employee_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select kardex_organigrama_caja_de_cargo(yo.cargo) = kardex_evaluador_de(p_employee_id)
    from employees yo
    where yo.id = kardex_own_employee_id()
  ), false);
$$;

revoke all on function kardex_evaluador_de(uuid) from public, anon;
revoke all on function kardex_soy_evaluador_de(uuid) from public, anon;
grant execute on function kardex_evaluador_de(uuid) to authenticated;
grant execute on function kardex_soy_evaluador_de(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Quien ve y quien escribe
-- ---------------------------------------------------------------------------
-- NO se usa kardex_es_gestion_humana(): deja entrar a los viewer.
create or replace function kardex_evaluaciones_puede_ver()
returns boolean language sql stable as $$
  select coalesce(
    kardex_mi_rol_autorizado() = 'admin'
    or kardex_mi_grupo() = 'GESTION HUMANA'
    or kardex_tiene_permiso('evaluaciones', 'ver')
    or kardex_tiene_permiso('personal-rotacion', 'ver'),
    false);
$$;

create or replace function kardex_evaluaciones_puede_editar(p_employee_id uuid default null)
returns boolean language sql stable as $$
  select coalesce(
    kardex_mi_rol_autorizado() = 'admin'
    or kardex_mi_grupo() = 'GESTION HUMANA'
    or kardex_tiene_permiso('evaluaciones', 'agregar')
    or kardex_tiene_permiso('evaluaciones', 'editar')
    or (p_employee_id is not null and kardex_soy_evaluador_de(p_employee_id)),
    false);
$$;

create or replace function kardex_evaluaciones_puede_borrar()
returns boolean language sql stable as $$
  select coalesce(
    kardex_mi_rol_autorizado() = 'admin'
    or kardex_mi_grupo() = 'GESTION HUMANA'
    or kardex_tiene_permiso('evaluaciones', 'borrar'),
    false);
$$;

revoke all on function kardex_evaluaciones_puede_ver() from public, anon;
revoke all on function kardex_evaluaciones_puede_editar(uuid) from public, anon;
revoke all on function kardex_evaluaciones_puede_borrar() from public, anon;
grant execute on function kardex_evaluaciones_puede_ver() to authenticated;
grant execute on function kardex_evaluaciones_puede_editar(uuid) to authenticated;
grant execute on function kardex_evaluaciones_puede_borrar() to authenticated;

alter table public.kardex_evaluacion_factores enable row level security;
alter table public.kardex_evaluaciones enable row level security;
alter table public.kardex_evaluacion_puntajes enable row level security;

drop policy if exists kardex_eval_factores_sel on public.kardex_evaluacion_factores;
create policy kardex_eval_factores_sel on public.kardex_evaluacion_factores
  for select to authenticated using (kardex_evaluaciones_puede_ver());

drop policy if exists kardex_evaluaciones_sel on public.kardex_evaluaciones;
create policy kardex_evaluaciones_sel on public.kardex_evaluaciones
  for select to authenticated using (kardex_evaluaciones_puede_ver());

drop policy if exists kardex_evaluaciones_ins on public.kardex_evaluaciones;
create policy kardex_evaluaciones_ins on public.kardex_evaluaciones
  for insert to authenticated with check (kardex_evaluaciones_puede_editar(employee_id));

drop policy if exists kardex_evaluaciones_upd on public.kardex_evaluaciones;
create policy kardex_evaluaciones_upd on public.kardex_evaluaciones
  for update to authenticated
  using (kardex_evaluaciones_puede_editar(employee_id))
  with check (kardex_evaluaciones_puede_editar(employee_id));

drop policy if exists kardex_evaluaciones_del on public.kardex_evaluaciones;
create policy kardex_evaluaciones_del on public.kardex_evaluaciones
  for delete to authenticated using (kardex_evaluaciones_puede_borrar());

drop policy if exists kardex_eval_puntajes_sel on public.kardex_evaluacion_puntajes;
create policy kardex_eval_puntajes_sel on public.kardex_evaluacion_puntajes
  for select to authenticated using (kardex_evaluaciones_puede_ver());

drop policy if exists kardex_eval_puntajes_all on public.kardex_evaluacion_puntajes;
create policy kardex_eval_puntajes_all on public.kardex_evaluacion_puntajes
  for all to authenticated
  using (exists (select 1 from kardex_evaluaciones e
                 where e.id = evaluacion_id and kardex_evaluaciones_puede_editar(e.employee_id)))
  with check (exists (select 1 from kardex_evaluaciones e
                 where e.id = evaluacion_id and kardex_evaluaciones_puede_editar(e.employee_id)));

revoke all on table public.kardex_evaluacion_factores from public, anon;
revoke all on table public.kardex_evaluaciones from public, anon;
revoke all on table public.kardex_evaluacion_puntajes from public, anon;
grant select on public.kardex_evaluacion_factores to authenticated;
grant select, insert, update, delete on public.kardex_evaluaciones to authenticated;
grant select, insert, update, delete on public.kardex_evaluacion_puntajes to authenticated;

-- ---------------------------------------------------------------------------
-- El concepto segun el total
-- ---------------------------------------------------------------------------
-- La tabla del documento deja huecos entre banda y banda (4,4 a 4,5), asi
-- que se leen como "de aqui en adelante": un 4,45 cae en Sobresaliente y no
-- en el limbo.
create or replace function kardex_evaluacion_concepto(p_total numeric)
returns text language sql immutable as $$
  select case
    when p_total is null then null
    when p_total >= 4.5 then 'Excelente'
    when p_total >= 4.0 then 'Sobresaliente'
    when p_total >= 3.5 then 'Satisfactorio'
    when p_total >= 3.0 then 'Plan de mejora'
    else 'Correctivo disciplinario o plan de acompañamiento'
  end;
$$;

revoke all on function kardex_evaluacion_concepto(numeric) from public, anon;
grant execute on function kardex_evaluacion_concepto(numeric) to authenticated;

-- ---------------------------------------------------------------------------
-- Guardar una evaluacion
-- ---------------------------------------------------------------------------
-- Los puntajes llegan como {"funciones":4,"calidad":5,...}. El total lo
-- calcula el SERVIDOR con los pesos de la tabla: si lo calculara la
-- pantalla, dos navegadores con versiones distintas podrian guardar totales
-- distintos para los mismos puntajes.
create or replace function kardex_evaluacion_guardar(
  p_employee_id uuid,
  p_tipo text,
  p_periodo date,
  p_fecha_evaluacion date default null,
  p_puntajes jsonb default '{}'::jsonb,
  p_fortalezas text default null,
  p_por_mejorar text default null,
  p_observaciones text default null,
  p_recomendacion text default null,
  p_nombre text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_correo text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_tipo text := coalesce(nullif(btrim(lower(coalesce(p_tipo, ''))), ''), 'mensual');
  v_periodo date := date_trunc('month', p_periodo)::date;
  v_fecha date := coalesce(p_fecha_evaluacion, current_date);
  v_faltan text;
  v_total numeric;
  v_id uuid;
begin
  if not kardex_evaluaciones_puede_editar(p_employee_id) then
    raise exception 'Tu cuenta no tiene permiso para evaluar a esa persona'
      using errcode = '42501';
  end if;

  if v_periodo > date_trunc('month', current_date)::date then
    raise exception 'Ese mes todavia no llega' using errcode = '22023';
  end if;
  if v_fecha > current_date then
    raise exception 'Esa fecha de evaluacion todavia no llega' using errcode = '22023';
  end if;

  -- Tienen que venir TODOS los factores del tipo. Guardar una evaluacion a
  -- medias daria un total que no es comparable con los demas.
  select string_agg(f.nombre, ', ' order by f.orden) into v_faltan
  from kardex_evaluacion_factores f
  where f.tipo = v_tipo
    and not (coalesce(p_puntajes, '{}'::jsonb) ? f.codigo);

  if v_faltan is not null then
    raise exception 'Faltan factores por calificar: %', v_faltan using errcode = '22023';
  end if;

  -- A dos decimales: puntaje entero por peso entero dividido en 100 no da
  -- mas de dos, y sin el round la division deja un numeric con dieciseis
  -- decimales que despues se asoma en cualquier consulta cruda.
  select round(sum((p_puntajes ->> f.codigo)::numeric * f.peso) / 100, 2)
    into v_total
  from kardex_evaluacion_factores f
  where f.tipo = v_tipo;

  insert into kardex_evaluaciones as e
    (employee_id, tipo, periodo, fecha_evaluacion, total, concepto,
     fortalezas, por_mejorar, observaciones, recomendacion,
     supera_prueba, evaluador_email, evaluador_nombre)
  values
    (p_employee_id, v_tipo, v_periodo, v_fecha, v_total,
     kardex_evaluacion_concepto(v_total),
     nullif(btrim(coalesce(p_fortalezas, '')), ''),
     nullif(btrim(coalesce(p_por_mejorar, '')), ''),
     nullif(btrim(coalesce(p_observaciones, '')), ''),
     nullif(btrim(coalesce(p_recomendacion, '')), ''),
     case when v_tipo = 'periodo_prueba'
          then (p_recomendacion is distinct from 'no_supera') else null end,
     v_correo, nullif(btrim(coalesce(p_nombre, '')), ''))
  on conflict (employee_id, tipo, periodo) do update set
    fecha_evaluacion = excluded.fecha_evaluacion,
    total = excluded.total,
    concepto = excluded.concepto,
    fortalezas = excluded.fortalezas,
    por_mejorar = excluded.por_mejorar,
    observaciones = excluded.observaciones,
    recomendacion = excluded.recomendacion,
    supera_prueba = excluded.supera_prueba,
    evaluador_email = excluded.evaluador_email,
    evaluador_nombre = excluded.evaluador_nombre,
    updated_at = now()
  returning e.id into v_id;

  delete from kardex_evaluacion_puntajes where evaluacion_id = v_id;
  insert into kardex_evaluacion_puntajes (evaluacion_id, factor_codigo, puntaje)
  select v_id, f.codigo, (p_puntajes ->> f.codigo)::smallint
  from kardex_evaluacion_factores f
  where f.tipo = v_tipo;

  return v_id;
end;
$$;

revoke all on function kardex_evaluacion_guardar(uuid, text, date, date, jsonb,
  text, text, text, text, text) from public, anon;
grant execute on function kardex_evaluacion_guardar(uuid, text, date, date, jsonb,
  text, text, text, text, text) to authenticated;

create or replace function kardex_evaluacion_eliminar(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not kardex_evaluaciones_puede_borrar() then
    raise exception 'Tu cuenta no tiene permiso para borrar evaluaciones' using errcode = '42501';
  end if;
  delete from kardex_evaluaciones where id = p_id;
end;
$$;

revoke all on function kardex_evaluacion_eliminar(uuid) from public, anon;
grant execute on function kardex_evaluacion_eliminar(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Quien debe que, en un mes
-- ---------------------------------------------------------------------------
-- Una fila por empleado activo que deba la evaluacion mensual de ese mes,
-- con su evaluador y con lo que ya tenga. Es la lista de trabajo del lider
-- y, a la vez, el denominador del indicador.
-- Cambiar las columnas que devuelve obliga a soltarla antes: Postgres no
-- deja un "create or replace" que cambie el tipo de retorno.
drop function if exists kardex_evaluaciones_del_mes(date);
create or replace function kardex_evaluaciones_del_mes(p_periodo date)
returns table (
  employee_id uuid,
  nombre text,
  cargo text,
  caja text,
  evaluador_codigo text,
  evaluador_nombre text,
  evaluador_ocupado boolean,
  evaluacion_id uuid,
  fecha_evaluacion date,
  total numeric,
  concepto text,
  en_plazo boolean,
  -- Lo ya calificado viaja de vuelta para que "corregir" no obligue a
  -- volver a digitar los seis factores desde cero.
  puntajes jsonb,
  fortalezas text,
  por_mejorar text,
  observaciones text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_periodo date := date_trunc('month', p_periodo)::date;
  v_fin date := (v_periodo + interval '1 month - 1 day')::date;
begin
  if not kardex_evaluaciones_puede_ver() then
    raise exception 'Tu cuenta no tiene permiso para ver las evaluaciones'
      using errcode = '42501';
  end if;

  return query
  with ocupacion as (
    -- Cuantas personas tiene cada caja hoy: sirve para decir si el
    -- evaluador existe o la caja esta vacia.
    select kardex_organigrama_caja_de_cargo(e.cargo) codigo, count(*)::int n
    from employees e where e.activo = true
    group by 1
  )
  select
    e.id,
    e.nombre,
    e.cargo,
    kardex_organigrama_caja_de_cargo(e.cargo) as caja,
    kardex_evaluador_de(e.id) as evaluador_codigo,
    ev.nombre as evaluador_nombre,
    coalesce(oc.n, 0) > 0 as evaluador_ocupado,
    ee.id as evaluacion_id,
    ee.fecha_evaluacion,
    ee.total,
    ee.concepto,
    (ee.id is not null and ee.fecha_evaluacion <= v_fin) as en_plazo,
    (select jsonb_object_agg(pp.factor_codigo, pp.puntaje)
     from kardex_evaluacion_puntajes pp where pp.evaluacion_id = ee.id) as puntajes,
    ee.fortalezas,
    ee.por_mejorar,
    ee.observaciones
  from employees e
  left join perfil_sociodemografico ps on ps.employee_id = e.id
  left join kardex_organigrama ev on ev.codigo = kardex_evaluador_de(e.id)
  left join ocupacion oc on oc.codigo = ev.codigo
  left join kardex_evaluaciones ee
    on ee.employee_id = e.id and ee.tipo = 'mensual' and ee.periodo = v_periodo
  where e.activo = true
    -- A quien se le conoce la fecha de ingreso, solo se le exige desde su
    -- mes de ingreso. Al que no la tiene cargada se le cuenta: no se le
    -- regala el mes por un dato faltante.
    and (ps.fecha_ingreso is null or ps.fecha_ingreso <= v_fin)
  order by ev.orden nulls last, e.nombre;
end;
$$;

revoke all on function kardex_evaluaciones_del_mes(date) from public, anon;
grant execute on function kardex_evaluaciones_del_mes(date) to authenticated;

-- ---------------------------------------------------------------------------
-- El indicador
-- ---------------------------------------------------------------------------
-- `sin_evaluador` viaja al lado del porcentaje a proposito: una evaluacion
-- que nadie tiene asignada no es lo mismo que una que su jefe no hizo, y el
-- numero solo no distingue las dos cosas.
drop function if exists kardex_gh_indicador_evaluaciones(integer);
create or replace function kardex_gh_indicador_evaluaciones(p_meses integer default 12)
returns table (
  mes date,
  debian integer,
  en_plazo integer,
  tarde integer,
  pendientes integer,
  sin_evaluador integer,
  pct numeric,
  mes_en_curso boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_desde date := (date_trunc('month', current_date)
                   - make_interval(months => greatest(coalesce(p_meses, 12), 1) - 1))::date;
  v_mes date;
begin
  if not kardex_evaluaciones_puede_ver() then
    raise exception 'Tu cuenta no tiene permiso para ver las evaluaciones'
      using errcode = '42501';
  end if;

  for v_mes in
    select generate_series(v_desde, date_trunc('month', current_date)::date, '1 month')::date
  loop
    return query
    select
      v_mes,
      count(*)::integer,
      count(*) filter (where d.en_plazo)::integer,
      count(*) filter (where d.evaluacion_id is not null and not d.en_plazo)::integer,
      count(*) filter (where d.evaluacion_id is null)::integer,
      count(*) filter (where d.evaluador_codigo is null or not d.evaluador_ocupado)::integer,
      case when count(*) = 0 then null
           else round(count(*) filter (where d.en_plazo)::numeric * 100 / count(*), 1) end,
      v_mes = date_trunc('month', current_date)::date
    from kardex_evaluaciones_del_mes(v_mes) d;
  end loop;
end;
$$;

revoke all on function kardex_gh_indicador_evaluaciones(integer) from public, anon;
grant execute on function kardex_gh_indicador_evaluaciones(integer) to authenticated;

-- ---------------------------------------------------------------------------
-- La carga de cada evaluador
-- ---------------------------------------------------------------------------
-- Cuanta gente le toca evaluar a cada caja en un mes, cuantos lleva y
-- cuantos le faltan. Es lo que hace manejable una meta de cientos de
-- evaluaciones: sin esto, el indicador dice "falta" pero no a quien.
drop function if exists kardex_evaluaciones_carga(date);
create or replace function kardex_evaluaciones_carga(p_periodo date)
returns table (
  evaluador_codigo text,
  evaluador_nombre text,
  evaluador_ocupado boolean,
  personas integer,
  hechas integer,
  en_plazo integer,
  faltan integer
)
language sql
stable
as $$
  select
    coalesce(d.evaluador_codigo, '(sin caja)') as evaluador_codigo,
    coalesce(d.evaluador_nombre, 'Sin evaluador asignado') as evaluador_nombre,
    bool_or(d.evaluador_ocupado) as evaluador_ocupado,
    count(*)::integer as personas,
    count(*) filter (where d.evaluacion_id is not null)::integer as hechas,
    count(*) filter (where d.en_plazo)::integer as en_plazo,
    count(*) filter (where d.evaluacion_id is null)::integer as faltan
  from kardex_evaluaciones_del_mes(p_periodo) d
  group by 1, 2
  order by 7 desc, 4 desc;
$$;

revoke all on function kardex_evaluaciones_carga(date) from public, anon;
grant execute on function kardex_evaluaciones_carga(date) to authenticated;

-- Los factores, para que la pantalla arme el formulario sin repetirlos.
drop function if exists kardex_evaluacion_factores_de(text);
create or replace function kardex_evaluacion_factores_de(p_tipo text default 'mensual')
returns table (codigo text, nombre text, peso numeric, orden integer)
language sql stable as $$
  select f.codigo, f.nombre, f.peso, f.orden
  from kardex_evaluacion_factores f
  where f.tipo = coalesce(nullif(btrim(lower(p_tipo)), ''), 'mensual')
  order by f.orden;
$$;

revoke all on function kardex_evaluacion_factores_de(text) from public, anon;
grant execute on function kardex_evaluacion_factores_de(text) to authenticated;

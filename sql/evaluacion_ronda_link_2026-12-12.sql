-- Rondas de evaluacion con link publico
-- ===========================================================================
--
-- EL PROBLEMA QUE RESUELVE
-- El modulo de evaluaciones existe desde v1.175.0 y lleva CERO evaluaciones
-- registradas. No es que no se evalue: es que quien evalua no tiene con que.
-- Todo el ERP tiene cinco cuentas (tres admin y dos de consulta), y el
-- servidor exige -- con razon -- que cada lider llene SU casilla, para que
-- una evaluacion no quede con la firma de quien no la hizo. El resultado es
-- que las 375 evaluaciones del mes no las puede llenar nadie.
--
-- Un link por ronda le da al evaluador una via de entrada sin cuenta, igual
-- que la entrevista de retiro y la asistencia a la induccion.
--
-- POR QUE LA RONDA ES (tipo, periodo, caja) Y NO UNA POR PERSONA
-- Un Jefe de Ruta evalua a 300 conductores cada mes. Un link por evaluacion
-- serian 300 links que alguien tendria que repartir, que es mas trabajo del
-- que el link viene a quitar. La ronda es el permiso temporal de un lider
-- para calificar a SU gente durante un periodo.
--
-- POR QUE SE GUARDA UNA A UNA Y NO AL CERRAR
-- Aca esta la diferencia con induccion_sesion_2026-12-12.sql, donde las
-- constancias nacen al cerrar la sesion. Una induccion es UN acto con su
-- lista de asistencia; una ronda son 300 actos independientes repartidos a
-- lo largo del mes. Nadie califica a 300 personas de una sentada: entra,
-- hace veinte, vuelve mañana. Si las evaluaciones solo existieran al
-- cerrar, el trabajo de tres semanas viviria en una tabla intermedia
-- esperando un boton, y el indicador 3 mentiria hasta el ultimo dia.
-- Entonces cada evaluacion se escribe en kardex_evaluaciones al enviarla.
-- Cerrar la ronda solo apaga el link; no crea ni borra nada.
--
-- QUE SE ESCRIBE DONDE
-- La escritura real la hace kardex_evaluacion_escribir(), que es el cuerpo
-- que hasta hoy vivia dentro de kardex_evaluacion_guardar(). Se extrae para
-- que la via con cuenta y la via por link calculen el total con el mismo
-- codigo: si se copiara, el dia que cambien los pesos una de las dos se
-- quedaria atras y nadie lo notaria hasta comparar dos evaluaciones del
-- mismo mes.
--
-- LO QUE EL LINK **NO** PUEDE HACER
-- - Calificar a alguien que no este en los convocados de la ronda.
-- - Entrar sin ser titular de la caja evaluadora (se pide la cedula).
-- - Borrar evaluaciones.
-- - Ver nada de nadie fuera de su propia lista.
-- - Seguir sirviendo despues de que la ronda se cierre o el token venza.
--
-- RIESGO ACEPTADO, EL MISMO DE LA INDUCCION
-- Quien tenga el link y la cedula de un titular puede calificar. El token
-- es de 122 bits, dura 15 dias, no se indexa y no aparece en ningun
-- listado publico. A cambio, Gestion Humana no tiene que crear y mantener
-- una cuenta por cada jefe de la empresa.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. La escritura, separada del permiso
-- ---------------------------------------------------------------------------
-- Mismo cuerpo que tenia kardex_evaluacion_guardar, sin las comprobaciones
-- de quien es el que llama. NO se concede a nadie: solo la alcanzan las dos
-- funciones security definer de abajo.
create or replace function public.kardex_evaluacion_escribir(
  p_employee_id uuid,
  p_tipo text,
  p_periodo date,
  p_fecha_evaluacion date,
  p_puntajes jsonb,
  p_fortalezas text,
  p_por_mejorar text,
  p_observaciones text,
  p_recomendacion text,
  p_evaluador_caja text,
  p_evaluador_email text,
  p_evaluador_nombre text
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tipo text := coalesce(nullif(btrim(lower(coalesce(p_tipo, ''))), ''), 'mensual');
  v_periodo date := date_trunc('month', p_periodo)::date;
  v_fecha date := coalesce(p_fecha_evaluacion, current_date);
  v_caja text := nullif(btrim(coalesce(p_evaluador_caja, '')), '');
  v_faltan text;
  v_total numeric;
  v_id uuid;
begin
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

  select round(sum((p_puntajes ->> f.codigo)::numeric * f.peso) / 100, 2)
    into v_total
  from kardex_evaluacion_factores f
  where f.tipo = v_tipo;

  insert into kardex_evaluaciones as e
    (employee_id, tipo, periodo, evaluador_caja, fecha_evaluacion, total, concepto,
     fortalezas, por_mejorar, observaciones, recomendacion,
     supera_prueba, evaluador_email, evaluador_nombre)
  values
    (p_employee_id, v_tipo, v_periodo, v_caja, v_fecha, v_total,
     kardex_evaluacion_concepto(v_total),
     nullif(btrim(coalesce(p_fortalezas, '')), ''),
     nullif(btrim(coalesce(p_por_mejorar, '')), ''),
     nullif(btrim(coalesce(p_observaciones, '')), ''),
     nullif(btrim(coalesce(p_recomendacion, '')), ''),
     case when v_tipo = 'periodo_prueba'
          then (p_recomendacion is distinct from 'no_supera') else null end,
     nullif(btrim(lower(coalesce(p_evaluador_email, ''))), ''),
     nullif(btrim(coalesce(p_evaluador_nombre, '')), ''))
  on conflict (employee_id, tipo, periodo, (coalesce(evaluador_caja, ''))) do update set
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

revoke all on function public.kardex_evaluacion_escribir(
  uuid, text, date, date, jsonb, text, text, text, text, text, text, text) from public, anon, authenticated;

-- La de siempre, ahora solo guardian: comprueba quien llama y delega.
create or replace function public.kardex_evaluacion_guardar(
  p_employee_id uuid,
  p_tipo text,
  p_periodo date,
  p_fecha_evaluacion date default null,
  p_puntajes jsonb default '{}'::jsonb,
  p_fortalezas text default null,
  p_por_mejorar text default null,
  p_observaciones text default null,
  p_recomendacion text default null,
  p_nombre text default null,
  p_evaluador_caja text default null
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_correo text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_caja text := nullif(btrim(coalesce(p_evaluador_caja, '')), '');
  v_cuantos integer;
begin
  if not kardex_evaluaciones_puede_editar(p_employee_id) then
    raise exception 'Tu cuenta no tiene permiso para evaluar a esa persona'
      using errcode = '42501';
  end if;

  select count(*) into v_cuantos from kardex_evaluadores_de(p_employee_id);

  if v_cuantos > 1 then
    if v_caja is null then
      raise exception 'A esa persona la evaluan % lideres: falta decir de cual de ellos es esta evaluacion', v_cuantos
        using errcode = '22023';
    end if;
    if not exists (select 1 from kardex_evaluadores_de(p_employee_id) c where c = v_caja) then
      raise exception 'Esa casilla no es de ninguno de los que evaluan a esa persona'
        using errcode = '22023';
    end if;
    -- Un lider solo puede firmar SU casilla: si pudiera llenar la de otro,
    -- la evaluacion quedaria con la firma de quien no la hizo. Gestion
    -- Humana y los admin si registran por cualquiera, que es como ya
    -- funciona todo el modulo.
    if not kardex_evaluaciones_puede_editar()
       and v_caja is distinct from kardex_mi_caja_organigrama() then
      raise exception 'Solo puedes registrar la evaluacion que te corresponde a ti'
        using errcode = '42501';
    end if;
  else
    v_caja := null;
  end if;

  return kardex_evaluacion_escribir(
    p_employee_id, p_tipo, p_periodo, p_fecha_evaluacion, p_puntajes,
    p_fortalezas, p_por_mejorar, p_observaciones, p_recomendacion,
    v_caja, v_correo, p_nombre);
end;
$$;

revoke all on function public.kardex_evaluacion_guardar(
  uuid, text, date, date, jsonb, text, text, text, text, text, text) from public, anon;
grant execute on function public.kardex_evaluacion_guardar(
  uuid, text, date, date, jsonb, text, text, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. La ronda
-- ---------------------------------------------------------------------------
create table if not exists public.kardex_evaluacion_ronda (
  id uuid primary key default gen_random_uuid(),

  tipo text not null default 'mensual'
    check (tipo in ('mensual', 'periodo_prueba', 'semestral', 'satisfaccion')),
  -- El mes evaluado, siempre dia 1 (igual que kardex_evaluaciones.periodo).
  periodo date not null,
  -- La caja del organigrama que evalua. No se usa llave foranea a
  -- kardex_organigrama porque esa tabla se recarga entera cuando llega un
  -- organigrama nuevo, y una ronda vieja no deberia caerse por eso.
  caja text not null,
  caja_nombre text,

  token text not null unique,
  token_expira_at timestamptz not null,

  cerrada_at timestamptz,
  cerrada_por_email text,
  creada_por_email text,
  creada_por_nombre text,
  created_at timestamptz not null default now(),

  constraint kardex_eval_ronda_periodo_dia1
    check (periodo = date_trunc('month', periodo)::date),
  constraint kardex_eval_ronda_periodo_no_futuro
    check (periodo <= date_trunc('month', (now() at time zone 'America/Bogota'))::date)
);

-- Quien puede ENTRAR por el link: los titulares de la caja evaluadora en el
-- momento de abrir la ronda. Se copia la cedula igual que en la induccion,
-- para que un cambio posterior en la ficha no deje a alguien por fuera a
-- mitad de un periodo.
create table if not exists public.kardex_evaluacion_ronda_evaluador (
  ronda_id uuid not null references public.kardex_evaluacion_ronda(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  nombre text not null,
  cedula text,
  cargo text,
  primer_ingreso_at timestamptz,
  ultimo_ingreso_at timestamptz,
  primary key (ronda_id, employee_id)
);

-- A quien puede calificar. Se congela al abrir: si entra gente nueva a mitad
-- de mes, va en otra ronda. Asi la lista que el jefe ve hoy es la misma que
-- vera mañana, y el conteo de "le faltan N" no se mueve solo.
create table if not exists public.kardex_evaluacion_ronda_persona (
  ronda_id uuid not null references public.kardex_evaluacion_ronda(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  nombre text not null,
  cedula text,
  cargo text,
  primary key (ronda_id, employee_id)
);

create index if not exists idx_eval_ronda_token
  on public.kardex_evaluacion_ronda (token);
create index if not exists idx_eval_ronda_periodo
  on public.kardex_evaluacion_ronda (periodo desc, created_at desc);
create index if not exists idx_eval_ronda_eval_cedula
  on public.kardex_evaluacion_ronda_evaluador (ronda_id, regexp_replace(coalesce(cedula, ''), '\D', '', 'g'));
create index if not exists idx_eval_ronda_persona_emp
  on public.kardex_evaluacion_ronda_persona (employee_id);

alter table public.kardex_evaluacion_ronda enable row level security;
alter table public.kardex_evaluacion_ronda_evaluador enable row level security;
alter table public.kardex_evaluacion_ronda_persona enable row level security;

-- Solo lectura, y solo para quien ya puede ver evaluaciones. No hay policy
-- de escritura a proposito: todo pasa por las funciones de abajo, que son
-- las que saben quien puede que.
drop policy if exists kardex_eval_ronda_sel on public.kardex_evaluacion_ronda;
create policy kardex_eval_ronda_sel on public.kardex_evaluacion_ronda
  for select to authenticated using (kardex_evaluaciones_puede_ver());

drop policy if exists kardex_eval_ronda_eval_sel on public.kardex_evaluacion_ronda_evaluador;
create policy kardex_eval_ronda_eval_sel on public.kardex_evaluacion_ronda_evaluador
  for select to authenticated using (kardex_evaluaciones_puede_ver());

drop policy if exists kardex_eval_ronda_persona_sel on public.kardex_evaluacion_ronda_persona;
create policy kardex_eval_ronda_persona_sel on public.kardex_evaluacion_ronda_persona
  for select to authenticated using (kardex_evaluaciones_puede_ver());

revoke all on table public.kardex_evaluacion_ronda from public, anon;
revoke all on table public.kardex_evaluacion_ronda_evaluador from public, anon;
revoke all on table public.kardex_evaluacion_ronda_persona from public, anon;
grant select on public.kardex_evaluacion_ronda to authenticated;
grant select on public.kardex_evaluacion_ronda_evaluador to authenticated;
grant select on public.kardex_evaluacion_ronda_persona to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Token
-- ---------------------------------------------------------------------------
-- gen_random_uuid() y no gen_random_bytes(): pgcrypto puede estar en otro
-- esquema segun como se instalo, y esto no depende de eso. Dos uuid dan 32
-- hex = 122 bits de azar, de sobra para un link que vive 15 dias.
create or replace function public.kardex_eval_ronda_token_nuevo()
returns text language sql volatile as $$
  select replace(gen_random_uuid()::text, '-', '');
$$;

create or replace function public.kardex_eval_ronda_dias_token()
returns integer language sql immutable as $$ select 15; $$;

-- ---------------------------------------------------------------------------
-- 4. Abrir una ronda (desde el ERP)
-- ---------------------------------------------------------------------------
create or replace function public.kardex_eval_ronda_abrir(
  p_caja text,
  p_periodo date,
  p_tipo text default 'mensual',
  p_creada_por_nombre text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tipo text := coalesce(nullif(btrim(lower(coalesce(p_tipo, ''))), ''), 'mensual');
  v_periodo date := date_trunc('month', coalesce(p_periodo, kardex_hoy_colombia()))::date;
  v_caja text := nullif(btrim(coalesce(p_caja, '')), '');
  v_id uuid;
  v_token text := kardex_eval_ronda_token_nuevo();
  v_evaluadores integer;
  v_personas integer;
begin
  -- Abrir una ronda es dar permiso de escribir evaluaciones a alguien que no
  -- tiene cuenta: es decision de Gestion Humana, no de un lider.
  if not kardex_evaluaciones_puede_editar() then
    raise exception 'Tu cuenta no tiene permiso para abrir rondas de evaluacion'
      using errcode = '42501';
  end if;
  if v_caja is null then
    raise exception 'Falta decir que caja del organigrama evalua' using errcode = '22023';
  end if;
  if v_periodo > date_trunc('month', kardex_hoy_colombia())::date then
    raise exception 'Ese mes todavia no llega' using errcode = '22023';
  end if;

  insert into kardex_evaluacion_ronda
    (tipo, periodo, caja, caja_nombre, token, token_expira_at,
     creada_por_email, creada_por_nombre)
  values
    (v_tipo, v_periodo, v_caja,
     (select o.nombre from kardex_organigrama o where o.codigo = v_caja),
     v_token, now() + make_interval(days => kardex_eval_ronda_dias_token()),
     lower(coalesce(auth.jwt() ->> 'email', '')),
     nullif(btrim(coalesce(p_creada_por_nombre, '')), ''))
  returning id into v_id;

  -- Los titulares de la caja: quienes hoy tienen un cargo que cae en ella.
  insert into kardex_evaluacion_ronda_evaluador (ronda_id, employee_id, nombre, cedula, cargo)
  select v_id, e.id, e.nombre, e.cedula, e.cargo
    from employees e
   where e.activo = true
     and kardex_organigrama_caja_de_cargo(e.cargo) = v_caja;
  get diagnostics v_evaluadores = row_count;

  -- A quien evalua: lo que el ERP ya calcula para ese mes, filtrado por esta
  -- caja. Si una persona tiene varios evaluadores, solo entra la casilla que
  -- le toca a esta.
  insert into kardex_evaluacion_ronda_persona (ronda_id, employee_id, nombre, cedula, cargo)
  select v_id, m.employee_id, m.nombre,
         (select e.cedula from employees e where e.id = m.employee_id), m.cargo
    from kardex_evaluaciones_del_mes(v_periodo) m
   where coalesce(m.evaluador_caja, m.evaluador_codigo) = v_caja;
  get diagnostics v_personas = row_count;

  if v_personas = 0 then
    raise exception 'Esa caja no evalua a nadie en ese mes' using errcode = '22023';
  end if;

  return jsonb_build_object('id', v_id, 'token', v_token,
                            'evaluadores', v_evaluadores, 'personas', v_personas);
end;
$$;

revoke all on function public.kardex_eval_ronda_abrir(text, date, text, text) from public, anon;
grant execute on function public.kardex_eval_ronda_abrir(text, date, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Listar, ver y cerrar (desde el ERP)
-- ---------------------------------------------------------------------------
create or replace function public.kardex_eval_rondas_listar(p_limite integer default 30)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(f order by f->>'periodo' desc, f->>'created_at' desc), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id', r.id, 'tipo', r.tipo, 'periodo', r.periodo, 'caja', r.caja,
      'caja_nombre', r.caja_nombre, 'token', r.token,
      'token_expira_at', r.token_expira_at, 'vencida', r.token_expira_at < now(),
      'cerrada_at', r.cerrada_at, 'created_at', r.created_at,
      'evaluadores', (select count(*) from kardex_evaluacion_ronda_evaluador x where x.ronda_id = r.id),
      'personas', (select count(*) from kardex_evaluacion_ronda_persona p where p.ronda_id = r.id),
      'hechas', (select count(*) from kardex_evaluacion_ronda_persona p
                  where p.ronda_id = r.id
                    and exists (select 1 from kardex_evaluaciones e
                                 where e.employee_id = p.employee_id
                                   and e.tipo = r.tipo and e.periodo = r.periodo
                                   and coalesce(e.evaluador_caja, r.caja) = r.caja)),
      'entro', (select max(x.ultimo_ingreso_at) from kardex_evaluacion_ronda_evaluador x where x.ronda_id = r.id)
    ) as f
    from kardex_evaluacion_ronda r
    where kardex_evaluaciones_puede_ver()
    order by r.periodo desc, r.created_at desc
    limit greatest(coalesce(p_limite, 30), 1)
  ) z;
$$;

revoke all on function public.kardex_eval_rondas_listar(integer) from public, anon;
grant execute on function public.kardex_eval_rondas_listar(integer) to authenticated;

create or replace function public.kardex_eval_ronda_detalle(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select case when not kardex_evaluaciones_puede_ver() then '[]'::jsonb else
    coalesce((
      select jsonb_agg(jsonb_build_object(
               'employee_id', p.employee_id, 'nombre', p.nombre, 'cargo', p.cargo,
               'total', e.total, 'concepto', e.concepto,
               'fecha_evaluacion', e.fecha_evaluacion,
               'hecha', e.id is not null
             ) order by p.nombre)
        from kardex_evaluacion_ronda_persona p
        join kardex_evaluacion_ronda r on r.id = p.ronda_id
        left join kardex_evaluaciones e
               on e.employee_id = p.employee_id and e.tipo = r.tipo
              and e.periodo = r.periodo and coalesce(e.evaluador_caja, r.caja) = r.caja
       where p.ronda_id = p_id), '[]'::jsonb)
  end;
$$;

revoke all on function public.kardex_eval_ronda_detalle(uuid) from public, anon;
grant execute on function public.kardex_eval_ronda_detalle(uuid) to authenticated;

-- Cerrar NO crea ni borra nada: las evaluaciones ya estan escritas. Solo
-- apaga el link.
create or replace function public.kardex_eval_ronda_cerrar(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r kardex_evaluacion_ronda;
  v_personas integer;
  v_hechas integer;
begin
  if not kardex_evaluaciones_puede_editar() then
    raise exception 'Tu cuenta no tiene permiso para cerrar rondas' using errcode = '42501';
  end if;

  select * into v_r from kardex_evaluacion_ronda where id = p_id for update;
  if not found then
    raise exception 'Esa ronda no existe' using errcode = '22023';
  end if;
  if v_r.cerrada_at is not null then
    raise exception 'Esa ronda ya estaba cerrada' using errcode = '22023';
  end if;

  select count(*) into v_personas
    from kardex_evaluacion_ronda_persona p where p.ronda_id = p_id;
  select count(*) into v_hechas
    from kardex_evaluacion_ronda_persona p
   where p.ronda_id = p_id
     and exists (select 1 from kardex_evaluaciones e
                  where e.employee_id = p.employee_id and e.tipo = v_r.tipo
                    and e.periodo = v_r.periodo
                    and coalesce(e.evaluador_caja, v_r.caja) = v_r.caja);

  update kardex_evaluacion_ronda
     set cerrada_at = now(),
         cerrada_por_email = lower(coalesce(auth.jwt() ->> 'email', ''))
   where id = p_id;

  return jsonb_build_object('personas', v_personas, 'hechas', v_hechas,
                            'faltaron', v_personas - v_hechas);
end;
$$;

revoke all on function public.kardex_eval_ronda_cerrar(uuid) from public, anon;
grant execute on function public.kardex_eval_ronda_cerrar(uuid) to authenticated;

create or replace function public.kardex_eval_ronda_eliminar(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not kardex_evaluaciones_puede_borrar() then
    raise exception 'Tu cuenta no tiene permiso para borrar rondas' using errcode = '42501';
  end if;
  -- Borrar la ronda NO borra las evaluaciones que se hicieron con ella: esas
  -- ya son del empleado, no del link. Por eso se puede borrar una cerrada.
  delete from kardex_evaluacion_ronda where id = p_id;
end;
$$;

revoke all on function public.kardex_eval_ronda_eliminar(uuid) from public, anon;
grant execute on function public.kardex_eval_ronda_eliminar(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Las publicas: las unicas tres que puede ejecutar anon
-- ---------------------------------------------------------------------------
-- No devuelve la lista de evaluados: con el token solo se sabe de que ronda
-- se trata, nunca a quien hay que calificar. Para eso hay que identificarse.
create or replace function public.kardex_eval_publica_obtener(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r kardex_evaluacion_ronda;
begin
  select * into v_r from kardex_evaluacion_ronda
   where token = nullif(btrim(coalesce(p_token, '')), '');
  if not found then
    return jsonb_build_object('ok', false, 'motivo', 'no_existe');
  end if;
  if v_r.cerrada_at is not null then
    return jsonb_build_object('ok', false, 'motivo', 'cerrada');
  end if;
  if v_r.token_expira_at < now() then
    return jsonb_build_object('ok', false, 'motivo', 'vencida');
  end if;
  return jsonb_build_object(
    'ok', true, 'tipo', v_r.tipo, 'periodo', v_r.periodo,
    'caja_nombre', v_r.caja_nombre,
    'factores', (select coalesce(jsonb_agg(jsonb_build_object(
                          'codigo', f.codigo, 'nombre', f.nombre, 'peso', f.peso)
                        order by f.orden), '[]'::jsonb)
                   from kardex_evaluacion_factores f where f.tipo = v_r.tipo));
end;
$$;

-- Identificarse: solo los titulares de la caja pueden entrar. Devuelve la
-- lista de a quien tiene que calificar y lo que ya lleva hecho.
create or replace function public.kardex_eval_publica_identificar(
  p_token text, p_cedula text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r kardex_evaluacion_ronda;
  v_cedula text := regexp_replace(coalesce(p_cedula, ''), '\D', '', 'g');
  v_ev kardex_evaluacion_ronda_evaluador;
begin
  if v_cedula = '' then
    return jsonb_build_object('ok', false, 'motivo', 'sin_cedula');
  end if;

  select * into v_r from kardex_evaluacion_ronda
   where token = nullif(btrim(coalesce(p_token, '')), '');
  if not found or v_r.cerrada_at is not null or v_r.token_expira_at < now() then
    return jsonb_build_object('ok', false, 'motivo', 'ronda_no_valida');
  end if;

  select * into v_ev from kardex_evaluacion_ronda_evaluador x
   where x.ronda_id = v_r.id
     and regexp_replace(coalesce(x.cedula, ''), '\D', '', 'g') = v_cedula;
  if not found then
    return jsonb_build_object('ok', false, 'motivo', 'no_autorizado');
  end if;

  update kardex_evaluacion_ronda_evaluador
     set primer_ingreso_at = coalesce(primer_ingreso_at, now()),
         ultimo_ingreso_at = now()
   where ronda_id = v_r.id and employee_id = v_ev.employee_id;

  return jsonb_build_object(
    'ok', true, 'nombre', v_ev.nombre, 'cargo', v_ev.cargo,
    'gente', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'employee_id', p.employee_id, 'nombre', p.nombre, 'cargo', p.cargo,
               'hecha', e.id is not null, 'total', e.total, 'concepto', e.concepto,
               'puntajes', (select coalesce(jsonb_object_agg(q.factor_codigo, q.puntaje), '{}'::jsonb)
                              from kardex_evaluacion_puntajes q where q.evaluacion_id = e.id),
               'fortalezas', e.fortalezas, 'por_mejorar', e.por_mejorar,
               'observaciones', e.observaciones)
             order by (e.id is not null), p.nombre), '[]'::jsonb)
        from kardex_evaluacion_ronda_persona p
        left join kardex_evaluaciones e
               on e.employee_id = p.employee_id and e.tipo = v_r.tipo
              and e.periodo = v_r.periodo and coalesce(e.evaluador_caja, v_r.caja) = v_r.caja
       where p.ronda_id = v_r.id));
end;
$$;

-- Calificar a una persona. Cada envio escribe en kardex_evaluaciones de una
-- vez: no hay borrador que se pierda si se cierra el navegador.
create or replace function public.kardex_eval_publica_calificar(
  p_token text,
  p_cedula text,
  p_employee_id uuid,
  p_puntajes jsonb,
  p_fortalezas text default null,
  p_por_mejorar text default null,
  p_observaciones text default null,
  p_recomendacion text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r kardex_evaluacion_ronda;
  v_cedula text := regexp_replace(coalesce(p_cedula, ''), '\D', '', 'g');
  v_ev kardex_evaluacion_ronda_evaluador;
  v_caja text;
  v_id uuid;
  v_total numeric;
  v_concepto text;
begin
  select * into v_r from kardex_evaluacion_ronda
   where token = nullif(btrim(coalesce(p_token, '')), '');
  if not found or v_r.cerrada_at is not null or v_r.token_expira_at < now() then
    return jsonb_build_object('ok', false, 'motivo', 'ronda_no_valida');
  end if;

  select * into v_ev from kardex_evaluacion_ronda_evaluador x
   where x.ronda_id = v_r.id
     and regexp_replace(coalesce(x.cedula, ''), '\D', '', 'g') = v_cedula;
  if not found then
    return jsonb_build_object('ok', false, 'motivo', 'no_autorizado');
  end if;

  -- La persona tiene que estar en ESTA ronda. Sin esto, el link de un jefe
  -- serviria para calificar a cualquiera de la empresa.
  if not exists (select 1 from kardex_evaluacion_ronda_persona p
                  where p.ronda_id = v_r.id and p.employee_id = p_employee_id) then
    return jsonb_build_object('ok', false, 'motivo', 'no_es_de_tu_gente');
  end if;

  -- La casilla solo se guarda cuando la persona tiene varios evaluadores;
  -- con uno solo va en null, que es como lo espera el indice unico.
  select case when count(*) > 1 then v_r.caja else null end into v_caja
    from kardex_evaluadores_de(p_employee_id);

  begin
    v_id := kardex_evaluacion_escribir(
      p_employee_id, v_r.tipo, v_r.periodo, kardex_hoy_colombia(),
      p_puntajes, p_fortalezas, p_por_mejorar, p_observaciones, p_recomendacion,
      v_caja, null, v_ev.nombre);
  exception when sqlstate '22023' then
    return jsonb_build_object('ok', false, 'motivo', 'datos_invalidos',
                              'detalle', sqlerrm);
  end;

  select e.total, e.concepto into v_total, v_concepto
    from kardex_evaluaciones e where e.id = v_id;

  return jsonb_build_object('ok', true, 'evaluacion_id', v_id,
                            'total', v_total, 'concepto', v_concepto);
end;
$$;

revoke all on function public.kardex_eval_publica_obtener(text) from public;
revoke all on function public.kardex_eval_publica_identificar(text, text) from public;
revoke all on function public.kardex_eval_publica_calificar(text, text, uuid, jsonb, text, text, text, text) from public;
grant execute on function public.kardex_eval_publica_obtener(text) to anon, authenticated;
grant execute on function public.kardex_eval_publica_identificar(text, text) to anon, authenticated;
grant execute on function public.kardex_eval_publica_calificar(text, text, uuid, jsonb, text, text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Indicador 7: cumplimiento de capacitacion
-- ---------------------------------------------------------------------------
-- Gerencia aclaro el 2026-12-02 como esta organizado el programa: TODA
-- persona que ingresa a la empresa queda capacitada. Asi que el indicador no
-- es "capacitaciones ejecutadas sobre programadas" -- no hay un plan anual
-- que cargar -- sino:
--
--     personas que ingresaron y quedaron capacitadas
--     ----------------------------------------------   (meta >= 95%)
--              personas que ingresaron
--
-- El DENOMINADOR ya lo sabe el ERP: es la misma fecha de ingreso del perfil
-- sociodemografico que alimenta los indicadores 1 y 9, asi que no se digita
-- y no se puede inflar. Lo que faltaba es el NUMERADOR: hoy la constancia es
-- una planilla de asistencia firmada en papel, y en papel no se puede contar.
-- Esta tabla es ese registro.
--
-- UNA FILA POR PERSONA, NO POR EVENTO
-- La induccion se le hace a alguien, no a un grupo: lo que el indicador
-- necesita saber es si ESA persona quedo capacitada. Por eso la llave es el
-- empleado. Si varias personas se capacitan el mismo dia, son varias filas
-- con la misma fecha -- cuesta lo mismo y evita el enredo de "asistio al
-- evento pero no firmo".
--
-- NO SE INVENTA UN PLAZO
-- El documento no fija en cuantos dias debe darse la induccion, y ponerle uno
-- aqui seria decidir por Gestion Humana. El indicador cuenta capacitados
-- sobre ingresos, y aparte informa cuantos dias pasaron entre el ingreso y la
-- induccion: con esa serie a la vista se puede fijar el plazo mas adelante,
-- con datos en la mano en vez de a ojo.
-- ---------------------------------------------------------------------------

-- 1. El registro -----------------------------------------------------------
create table if not exists kardex_induccion (
  employee_id uuid primary key references employees(id) on delete cascade,
  fecha date not null,
  tema text,
  dictada_por text,
  observacion text,
  -- La planilla firmada, escaneada. No es obligatoria para no bloquear el
  -- registro de lo que ya paso en papel, pero la pantalla la pide.
  evidencia_url text,
  registrado_por_email text,
  registrado_por_nombre text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint kardex_induccion_fecha_no_futura check (fecha <= current_date + 1)
);

comment on table kardex_induccion is
  'Capacitacion de ingreso (induccion) por persona. Numerador del indicador 7; '
  'el denominador sale de perfil_sociodemografico.fecha_ingreso.';

-- 2. Quien puede ----------------------------------------------------------
-- Mismo patron que el resto de Gestion Humana. NO se usa
-- kardex_es_gestion_humana(): esa deja entrar a cualquier fila de
-- kardex_authorized_users, viewer incluido.
create or replace function kardex_capacitacion_puede_ver()
returns boolean language sql stable as $$
  select coalesce(
    kardex_mi_rol_autorizado() = 'admin'
    or kardex_mi_grupo() = 'GESTION HUMANA'
    or kardex_tiene_permiso('capacitacion', 'ver')
    or kardex_tiene_permiso('personal-rotacion', 'ver'),
    false);
$$;

create or replace function kardex_capacitacion_puede_editar()
returns boolean language sql stable as $$
  select coalesce(
    kardex_mi_rol_autorizado() = 'admin'
    or kardex_mi_grupo() = 'GESTION HUMANA'
    or kardex_tiene_permiso('capacitacion', 'agregar')
    or kardex_tiene_permiso('capacitacion', 'editar'),
    false);
$$;

create or replace function kardex_capacitacion_puede_borrar()
returns boolean language sql stable as $$
  select coalesce(
    kardex_mi_rol_autorizado() = 'admin'
    or kardex_mi_grupo() = 'GESTION HUMANA'
    or kardex_tiene_permiso('capacitacion', 'borrar'),
    false);
$$;

revoke all on function kardex_capacitacion_puede_ver() from public, anon;
revoke all on function kardex_capacitacion_puede_editar() from public, anon;
revoke all on function kardex_capacitacion_puede_borrar() from public, anon;
grant execute on function kardex_capacitacion_puede_ver() to authenticated;
grant execute on function kardex_capacitacion_puede_editar() to authenticated;
grant execute on function kardex_capacitacion_puede_borrar() to authenticated;

alter table public.kardex_induccion enable row level security;
drop policy if exists kardex_induccion_sel on public.kardex_induccion;
create policy kardex_induccion_sel on public.kardex_induccion
  for select to authenticated using (kardex_capacitacion_puede_ver());
drop policy if exists kardex_induccion_ins on public.kardex_induccion;
create policy kardex_induccion_ins on public.kardex_induccion
  for insert to authenticated with check (kardex_capacitacion_puede_editar());
drop policy if exists kardex_induccion_upd on public.kardex_induccion;
create policy kardex_induccion_upd on public.kardex_induccion
  for update to authenticated
  using (kardex_capacitacion_puede_editar()) with check (kardex_capacitacion_puede_editar());
drop policy if exists kardex_induccion_del on public.kardex_induccion;
create policy kardex_induccion_del on public.kardex_induccion
  for delete to authenticated using (kardex_capacitacion_puede_borrar());
revoke all on table public.kardex_induccion from public, anon;
grant select, insert, update, delete on public.kardex_induccion to authenticated;

-- El modulo nuevo entra a la lista blanca. Desde
-- sql/permisos_modulos_2026-12-01.sql esto es UN solo lugar: antes habia que
-- acordarse de tocar el check, y tres modulos se quedaron por fuera.
create or replace function kardex_modulos_validos()
returns text[] language sql immutable as $$
  select array[
    'dashboard',
    'inventario', 'inventario-historico', 'nueva-prenda', 'estadisticas',
    'entrada', 'salida', 'historial', 'facturas',
    'aspirantes', 'empleados',
    'personal-cumpleanos', 'personal-alertas', 'personal-conductores',
    'personal-perfil', 'personal-rotacion',
    'permisos-vacaciones', 'incapacidades',
    'siniestros-transito', 'parque-automotor', 'alertas-vencimientos',
    'actividades',
    'fondo-siniestros', 'fondo-rendimientos', 'lineas-celulares',
    'informes-disciplinarios', 'procesos-disciplinarios',
    'procesos-disciplinarios-gh', 'procesos-disciplinarios-historico',
    'mantenimiento', 'informe-gestion',
    'organigrama', 'evaluaciones', 'planes-mejora',
    'capacitacion'
  ];
$$;

-- 3. Registrar y borrar ----------------------------------------------------
drop function if exists kardex_induccion_guardar(uuid, date, text, text, text, text);
create or replace function kardex_induccion_guardar(
  p_employee_id uuid,
  p_fecha date,
  p_tema text default null,
  p_dictada_por text default null,
  p_observacion text default null,
  p_evidencia_url text default null,
  -- El nombre para mostrar lo trae el cliente, como en el resto de los
  -- modulos (ver DB.getMyDisplayName): la base solo conoce el correo.
  p_registrado_por_nombre text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ingreso date;
  v_activo boolean;
begin
  if not kardex_capacitacion_puede_editar() then
    raise exception 'Tu cuenta no tiene permiso para registrar capacitaciones'
      using errcode = '42501';
  end if;
  if p_employee_id is null or p_fecha is null then
    raise exception 'Falta el empleado o la fecha';
  end if;

  select e.activo, p.fecha_ingreso into v_activo, v_ingreso
  from employees e
  left join perfil_sociodemografico p on p.employee_id = e.id
  where e.id = p_employee_id;

  if v_activo is null then
    raise exception 'Ese empleado no existe';
  end if;

  -- Capacitar a alguien antes de que entrara no es un dato, es un error de
  -- digitacion -- y uno que inflaria el indicador del mes anterior.
  if v_ingreso is not null and p_fecha < v_ingreso then
    raise exception 'La capacitacion (%) es anterior a la fecha de ingreso (%)', p_fecha, v_ingreso;
  end if;

  insert into kardex_induccion as i
    (employee_id, fecha, tema, dictada_por, observacion, evidencia_url,
     registrado_por_email, registrado_por_nombre)
  values
    (p_employee_id, p_fecha, nullif(btrim(p_tema), ''), nullif(btrim(p_dictada_por), ''),
     nullif(btrim(p_observacion), ''), nullif(btrim(p_evidencia_url), ''),
     lower(coalesce(auth.jwt() ->> 'email', '')),
     nullif(btrim(coalesce(p_registrado_por_nombre, '')), ''))
  on conflict (employee_id) do update set
    fecha = excluded.fecha,
    tema = excluded.tema,
    dictada_por = excluded.dictada_por,
    observacion = excluded.observacion,
    -- Reguardar sin adjuntar no borra la evidencia que ya estaba.
    evidencia_url = coalesce(excluded.evidencia_url, i.evidencia_url),
    registrado_por_email = excluded.registrado_por_email,
    registrado_por_nombre = excluded.registrado_por_nombre,
    updated_at = now();

  return p_employee_id;
end;
$$;
revoke all on function kardex_induccion_guardar(uuid, date, text, text, text, text, text) from public, anon;
grant execute on function kardex_induccion_guardar(uuid, date, text, text, text, text, text) to authenticated;

create or replace function kardex_induccion_eliminar(p_employee_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not kardex_capacitacion_puede_borrar() then
    raise exception 'Tu cuenta no tiene permiso para borrar capacitaciones'
      using errcode = '42501';
  end if;
  delete from kardex_induccion where employee_id = p_employee_id;
end;
$$;
revoke all on function kardex_induccion_eliminar(uuid) from public, anon;
grant execute on function kardex_induccion_eliminar(uuid) to authenticated;

-- 4. A quien le falta ------------------------------------------------------
-- La pantalla de trabajo: quien entro, si ya quedo capacitado y cuantos dias
-- tardo. Trae tambien a los que NO tienen fecha de ingreso, en su propio
-- cajon, porque esos no caen en ningun mes y desaparecerian del indicador
-- sin que nadie lo note.
drop function if exists kardex_capacitacion_ingresos(integer);
create or replace function kardex_capacitacion_ingresos(p_meses integer default 12)
returns table (
  employee_id uuid,
  nombre text,
  cedula text,
  cargo text,
  area text,
  activo boolean,
  fecha_ingreso date,
  mes text,
  capacitado boolean,
  fecha_capacitacion date,
  dias integer,
  tema text,
  dictada_por text,
  observacion text,
  evidencia_url text
)
language plpgsql
security definer
set search_path = public
as $$
declare v_desde date;
begin
  if not kardex_capacitacion_puede_ver() then
    raise exception 'Tu cuenta no tiene permiso para ver capacitaciones'
      using errcode = '42501';
  end if;
  v_desde := date_trunc('month', current_date)::date
             - ((greatest(coalesce(p_meses, 12), 1) - 1) || ' months')::interval;

  return query
  select
    e.id, e.nombre, e.cedula, e.cargo, e.area, e.activo,
    p.fecha_ingreso,
    to_char(p.fecha_ingreso, 'YYYY-MM') as mes,
    (i.employee_id is not null) as capacitado,
    i.fecha,
    (i.fecha - p.fecha_ingreso)::integer as dias,
    i.tema, i.dictada_por, i.observacion, i.evidencia_url
  from employees e
  left join perfil_sociodemografico p on p.employee_id = e.id
  left join kardex_induccion i on i.employee_id = e.id
  where p.fecha_ingreso is not null
    and p.fecha_ingreso >= v_desde
    and p.fecha_ingreso <= current_date
  order by p.fecha_ingreso desc, e.nombre;
end;
$$;
revoke all on function kardex_capacitacion_ingresos(integer) from public, anon;
grant execute on function kardex_capacitacion_ingresos(integer) to authenticated;

-- 5. El indicador ----------------------------------------------------------
drop function if exists kardex_gh_indicador_capacitacion(integer);
create or replace function kardex_gh_indicador_capacitacion(p_meses integer default 12)
returns table (
  mes text,
  ingresaron integer,
  capacitados integer,
  pendientes integer,
  dias_promedio numeric,
  dias_maximo integer,
  pct numeric,
  mes_en_curso boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_meses integer := greatest(coalesce(p_meses, 12), 1);
  v_desde date;
begin
  if not kardex_capacitacion_puede_ver() then
    raise exception 'Tu cuenta no tiene permiso para ver capacitaciones'
      using errcode = '42501';
  end if;
  v_desde := date_trunc('month', current_date)::date
             - ((v_meses - 1) || ' months')::interval;

  return query
  with meses as (
    select to_char(d, 'YYYY-MM') mes, d::date primero
    from generate_series(v_desde, date_trunc('month', current_date)::date, interval '1 month') d
  ),
  base as (
    select to_char(p.fecha_ingreso, 'YYYY-MM') mes,
           (i.employee_id is not null) capacitado,
           (i.fecha - p.fecha_ingreso)::integer dias
    from employees e
    join perfil_sociodemografico p on p.employee_id = e.id
    left join kardex_induccion i on i.employee_id = e.id
    where p.fecha_ingreso is not null
      and p.fecha_ingreso >= v_desde
      and p.fecha_ingreso <= current_date
  )
  select
    m.mes,
    count(b.*)::integer,
    count(b.*) filter (where b.capacitado)::integer,
    count(b.*) filter (where not b.capacitado)::integer,
    round(avg(b.dias) filter (where b.capacitado), 1),
    max(b.dias) filter (where b.capacitado)::integer,
    case when count(b.*) > 0
         then round(100.0 * count(b.*) filter (where b.capacitado) / count(b.*), 2)
         else null end,
    (m.mes = to_char(current_date, 'YYYY-MM'))
  from meses m
  left join base b on b.mes = m.mes
  group by m.mes, m.primero
  order by m.primero;
end;
$$;
revoke all on function kardex_gh_indicador_capacitacion(integer) from public, anon;
grant execute on function kardex_gh_indicador_capacitacion(integer) to authenticated;

-- 6. Lo que el indicador NO ve ---------------------------------------------
-- Quien no tiene fecha de ingreso no cae en ningun mes: no suma al
-- denominador y no se le puede exigir la induccion. El numero va a la
-- pantalla en rojo, como la cobertura del indicador 2, porque un 100% sobre
-- la mitad de la gente no es un 100%.
drop function if exists kardex_capacitacion_sin_fecha();
create or replace function kardex_capacitacion_sin_fecha()
returns table (activos_sin_fecha integer, activos integer)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not kardex_capacitacion_puede_ver() then
    raise exception 'Tu cuenta no tiene permiso para ver capacitaciones'
      using errcode = '42501';
  end if;
  return query
  select
    count(*) filter (where p.fecha_ingreso is null)::integer,
    count(*)::integer
  from employees e
  left join perfil_sociodemografico p on p.employee_id = e.id
  where e.activo;
end;
$$;
revoke all on function kardex_capacitacion_sin_fecha() from public, anon;
grant execute on function kardex_capacitacion_sin_fecha() to authenticated;

-- 7. Verificacion ----------------------------------------------------------
do $$
declare v_n integer;
begin
  if to_regclass('public.kardex_induccion') is null then
    raise exception 'No quedo creada la tabla';
  end if;
  if 'capacitacion' <> all (kardex_modulos_validos()) then
    raise exception 'El modulo capacitacion no entro a la lista blanca';
  end if;
  select count(*) into v_n
  from employees e join perfil_sociodemografico p on p.employee_id = e.id
  where p.fecha_ingreso >= date_trunc('month', current_date)::date - interval '11 months'
    and p.fecha_ingreso <= current_date;
  raise notice 'Ingresos de los ultimos 12 meses que ya tiene el denominador: %', v_n;
end $$;

-- ---------------------------------------------------------------------------
-- Induccion: cargue en bloque, y quien la dicta
-- ---------------------------------------------------------------------------
-- El 2026-12-04 Gestion Humana aclaro dos cosas sobre el indicador 7:
--
--   1. La induccion la dicta SIEMPRE la coordinacion de SST.
--   2. Se le hizo a TODA persona que ingreso a la empresa.
--
-- Lo segundo cambia el trabajo de la pantalla. Si la induccion ya se dio a
-- los 261 ingresos de los ultimos 12 meses, registrarlos de uno en uno son
-- 261 veces el mismo formulario: nadie lo hace, el indicador se queda en
-- cero y la pantalla queda contando una omision que no existe.
--
-- QUE SE SABE Y QUE NO
-- Se sabe el HECHO -- esa persona quedo capacitada -- porque es como esta
-- organizado el programa. NO se sabe el DIA: la constancia individual es una
-- planilla firmada en papel y nadie la va a digitar una por una hacia atras.
--
-- Por eso el cargue en bloque escribe fecha = fecha de ingreso, que es la
-- unica fecha que de verdad se conoce, y MARCA la fila como cargada en
-- bloque. La marca no es decoracion: con fecha = ingreso los dias
-- transcurridos salen 0, y si esas filas entraran al promedio el indicador
-- diria "0,0 dias hasta la induccion" -- un numero que nadie midio. Esa
-- serie existe justamente para poder fijar despues el plazo con datos en la
-- mano (ver sql/capacitacion_ingreso_2026-12-02.sql), asi que ensuciarla
-- seria perder lo unico que el indicador iba a aportar de nuevo.
--
-- El porcentaje de cumplimiento SI cuenta las filas en bloque, porque el
-- hecho que mide -- quedo capacitado si o no -- es el que se conoce.
--
-- DOS REGLAS DEL CARGUE
--   * No pisa nada: a quien ya tenga induccion registrada no se le toca.
--   * Corregir una fila a mano le quita la marca. Si alguien abre el
--     formulario y pone la fecha real de la planilla, eso ya es un registro
--     individual y vuelve a contar para el promedio de dias.
-- ---------------------------------------------------------------------------

-- 1. La marca --------------------------------------------------------------
alter table public.kardex_induccion
  add column if not exists cargue_masivo boolean not null default false;

comment on column public.kardex_induccion.cargue_masivo is
  'true = la fila salio de un cargue en bloque: el hecho esta confirmado por el '
  'programa de induccion, pero la fecha es la de ingreso y no la de la planilla. '
  'Esas filas no entran al promedio de dias. Se apaga al corregir a mano.';

-- 2. Quien la dicta --------------------------------------------------------
-- El nombre no se escribe en el codigo: es dato personal y el repositorio es
-- publico. Se busca por el CARGO, que no lo es, y asi el valor sigue siendo
-- correcto el dia que cambie la persona.
create or replace function kardex_capacitacion_quien_dicta()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select e.nombre
  from employees e
  where e.activo and upper(btrim(e.cargo)) = 'COORDINADOR SST'
  order by e.nombre
  limit 1;
$$;
revoke all on function kardex_capacitacion_quien_dicta() from public, anon;
grant execute on function kardex_capacitacion_quien_dicta() to authenticated;

-- 3. El cargue -------------------------------------------------------------
-- Recibe la lista explicita de personas. No existe un "marcar todo" sin que
-- el cliente enumere a quien: lo que se registra es lo que estaba a la vista
-- en la pantalla, no un filtro que alguien adivine desde el servidor.
drop function if exists kardex_induccion_cargar_masivo(uuid[], text, text, text, text);
create or replace function kardex_induccion_cargar_masivo(
  p_employee_ids uuid[],
  p_tema text default null,
  p_dictada_por text default null,
  p_observacion text default null,
  p_registrado_por_nombre text default null
)
returns table (insertados integer, ya_tenian integer, sin_fecha integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ids uuid[] := coalesce(p_employee_ids, array[]::uuid[]);
  v_ins integer := 0;
  v_ya integer := 0;
  v_sin integer := 0;
begin
  if not kardex_capacitacion_puede_editar() then
    raise exception 'Tu cuenta no tiene permiso para registrar capacitaciones'
      using errcode = '42501';
  end if;
  if array_length(v_ids, 1) is null then
    raise exception 'No se recibio ninguna persona';
  end if;

  select count(*) into v_ya
  from kardex_induccion i
  where i.employee_id = any (v_ids);

  select count(*) into v_sin
  from employees e
  left join perfil_sociodemografico p on p.employee_id = e.id
  where e.id = any (v_ids)
    and not exists (select 1 from kardex_induccion i where i.employee_id = e.id)
    and (p.fecha_ingreso is null or p.fecha_ingreso > current_date);

  with nuevos as (
    insert into kardex_induccion
      (employee_id, fecha, tema, dictada_por, observacion,
       registrado_por_email, registrado_por_nombre, cargue_masivo)
    select
      e.id,
      p.fecha_ingreso,
      nullif(btrim(coalesce(p_tema, '')), ''),
      nullif(btrim(coalesce(p_dictada_por, '')), ''),
      nullif(btrim(coalesce(p_observacion, '')), ''),
      lower(coalesce(auth.jwt() ->> 'email', '')),
      nullif(btrim(coalesce(p_registrado_por_nombre, '')), ''),
      true
    from employees e
    join perfil_sociodemografico p on p.employee_id = e.id
    where e.id = any (v_ids)
      and p.fecha_ingreso is not null
      and p.fecha_ingreso <= current_date
    -- Lo que ya estaba registrado se respeta: un cargue en bloque nunca
    -- puede degradar un registro individual con su fecha de verdad.
    on conflict (employee_id) do nothing
    returning 1
  )
  select count(*) into v_ins from nuevos;

  return query select v_ins, v_ya, v_sin;
end;
$$;
revoke all on function kardex_induccion_cargar_masivo(uuid[], text, text, text, text) from public, anon;
grant execute on function kardex_induccion_cargar_masivo(uuid[], text, text, text, text) to authenticated;

-- 4. Corregir a mano quita la marca ----------------------------------------
create or replace function kardex_induccion_guardar(
  p_employee_id uuid,
  p_fecha date,
  p_tema text default null,
  p_dictada_por text default null,
  p_observacion text default null,
  p_evidencia_url text default null,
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

  if v_ingreso is not null and p_fecha < v_ingreso then
    raise exception 'La capacitacion (%) es anterior a la fecha de ingreso (%)', p_fecha, v_ingreso;
  end if;

  insert into kardex_induccion as i
    (employee_id, fecha, tema, dictada_por, observacion, evidencia_url,
     registrado_por_email, registrado_por_nombre, cargue_masivo)
  values
    (p_employee_id, p_fecha, nullif(btrim(p_tema), ''), nullif(btrim(p_dictada_por), ''),
     nullif(btrim(p_observacion), ''), nullif(btrim(p_evidencia_url), ''),
     lower(coalesce(auth.jwt() ->> 'email', '')),
     nullif(btrim(coalesce(p_registrado_por_nombre, '')), ''),
     false)
  on conflict (employee_id) do update set
    fecha = excluded.fecha,
    tema = excluded.tema,
    dictada_por = excluded.dictada_por,
    observacion = excluded.observacion,
    evidencia_url = coalesce(excluded.evidencia_url, i.evidencia_url),
    registrado_por_email = excluded.registrado_por_email,
    registrado_por_nombre = excluded.registrado_por_nombre,
    -- Alguien abrio el formulario y escribio la fecha: ya no es un cargue en
    -- bloque y la fila vuelve a contar para el promedio de dias.
    cargue_masivo = false,
    updated_at = now();

  return p_employee_id;
end;
$$;
revoke all on function kardex_induccion_guardar(uuid, date, text, text, text, text, text) from public, anon;
grant execute on function kardex_induccion_guardar(uuid, date, text, text, text, text, text) to authenticated;

-- 5. La lista de trabajo, con la marca -------------------------------------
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
  evidencia_url text,
  cargue_masivo boolean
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
    i.tema, i.dictada_por, i.observacion, i.evidencia_url,
    coalesce(i.cargue_masivo, false)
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

-- 6. El indicador: el porcentaje cuenta todo, los dias no ------------------
drop function if exists kardex_gh_indicador_capacitacion(integer);
create or replace function kardex_gh_indicador_capacitacion(p_meses integer default 12)
returns table (
  mes text,
  ingresaron integer,
  capacitados integer,
  en_bloque integer,
  pendientes integer,
  dias_promedio numeric,
  dias_maximo integer,
  dias_base integer,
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
           coalesce(i.cargue_masivo, false) en_bloque,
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
    count(b.*) filter (where b.capacitado and b.en_bloque)::integer,
    count(b.*) filter (where not b.capacitado)::integer,
    -- Solo los registros individuales: en los cargados en bloque la fecha es
    -- la de ingreso, asi que el 0 no es una medicion.
    round(avg(b.dias) filter (where b.capacitado and not b.en_bloque), 1),
    max(b.dias) filter (where b.capacitado and not b.en_bloque)::integer,
    -- Sobre cuantas personas se calculo ese promedio, para que no se lea
    -- como si fuera sobre todo el mes.
    count(b.*) filter (where b.capacitado and not b.en_bloque)::integer,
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

-- 7. Verificacion ----------------------------------------------------------
do $$
declare
  v_col boolean;
  v_dicta text;
begin
  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'kardex_induccion'
      and column_name = 'cargue_masivo') into v_col;
  if not v_col then
    raise exception 'No quedo la columna cargue_masivo';
  end if;
  select kardex_capacitacion_quien_dicta() into v_dicta;
  if v_dicta is null then
    raise warning 'No hay ningun activo con cargo COORDINADOR SST: el campo "quien la dicto" va a salir vacio';
  else
    raise notice 'La induccion la dicta el cargo COORDINADOR SST, y hay quien lo ocupa';
  end if;
end $$;

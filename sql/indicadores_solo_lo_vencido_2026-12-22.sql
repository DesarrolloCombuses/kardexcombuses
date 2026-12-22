-- Indicadores 3, 4, 5 y 7: solo se juzga lo que ya vencio.
--
-- EL DEFECTO
-- El 22/12/2026 el tablero de diciembre (en curso) decia:
--   3. Evaluaciones de desempeno   0,30%   NO CUMPLE
--   7. Capacitacion               88,24%   NO CUMPLE
-- y ninguno de los dos era un incumplimiento:
--   - Las evaluaciones del mes vencen el ULTIMO dia del mes. El 22 de
--     diciembre no habia vencido ninguna: las 377 que faltaban eran
--     pendientes, no atrasadas (la columna "tarde" estaba en cero).
--   - Las 2 personas sin induccion habian ENTRADO ESE MISMO DIA. La
--     constancia la crea un job a la 1 a. m.; nadie puede tener la
--     induccion de un dia que no ha empezado.
-- Las cuatro funciones dividian por TODO lo del mes, incluido lo que vence
-- mas adelante, y lo que todavia no vencia contaba como incumplido.
-- Planes (5) y contratos (4) tienen la misma formula; hoy no se nota
-- porque diciembre no tiene acciones ni contratos que venzan.
--
-- LA REGLA
-- Un compromiso se juzga cuando vence su plazo, no antes. Antes de eso no
-- es cumplido ni incumplido, y queda FUERA del porcentaje -- del
-- numerador y del denominador.
--
-- Fuera de los DOS. No basta con sacar los pendientes: si se dejaran
-- adentro los que se adelantaron, el 22 de diciembre las evaluaciones
-- darian 1 de 1 = 100% CUMPLE con 377 sin hacer, que es el mismo error al
-- reves. Lo adelantado entra cuando llega su fecha, y entra como "en
-- plazo", asi que no pierde nada por esperar.
--
-- Consecuencia: en el mes en curso las evaluaciones no tienen veredicto
-- hasta el 31 (no vence ninguna antes). La pantalla muestra el avance
-- aparte -- "van 1 de 378, vence el 31" -- para que el null no se lea como
-- "todo bien".
--
-- "HOY" ES EL DE COLOMBIA
-- current_date es la fecha UTC: de 7 p. m. a medianoche en Colombia ya es
-- el dia siguiente. El ultimo dia del mes, a las 8 p. m., las evaluaciones
-- habrian vencido con cuatro horas de plazo por delante. El vencimiento se
-- decide con la fecha de Bogota. Las ventanas de meses y mes_en_curso se
-- dejan como estaban: no son parte de este arreglo.
--
-- EVALUACIONES: DESDE CUANDO SE MIDEN
-- Ademas de lo anterior, septiembre a noviembre salian en 0% -- de 325, 342
-- y 360 evaluaciones no habia ninguna -- porque el modulo se creo el
-- 29/11/2026 (sql/evaluaciones_desempeno_2026-11-29.sql). Septiembre y
-- octubre no tenian donde registrarse y noviembre lo tuvo dos dias.
-- Diciembre es el primer mes completo con el modulo; los anteriores van
-- en null con antes_del_corte = true. Es la misma fecha de corte que usa
-- la medicion disciplinaria (2026-12-01).
--
-- LOS CIERRES NO CAMBIAN
-- En un mes cerrado todo ya vencio, asi que su porcentaje es el mismo de
-- antes. Lo unico que cambia es el mes en curso y, en evaluaciones, los
-- meses anteriores al corte.

-- ---------------------------------------------------------------------------
-- 3. Evaluaciones de desempeno
-- ---------------------------------------------------------------------------
drop function if exists kardex_gh_indicador_evaluaciones(integer);
create function kardex_gh_indicador_evaluaciones(p_meses integer default 12)
returns table (
  mes date,
  debian integer,
  en_plazo integer,
  tarde integer,
  pendientes integer,
  sin_evaluador integer,
  pct numeric,
  mes_en_curso boolean,
  vencieron integer,        -- denominador del pct: 0 mientras el plazo no vence
  antes_del_corte boolean   -- mes anterior al primero que se mide
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_desde date := (date_trunc('month', current_date)
                   - make_interval(months => greatest(coalesce(p_meses, 12), 1) - 1))::date;
  v_mes date;
  v_fin date;
  v_hoy date := (now() at time zone 'America/Bogota')::date;
  -- Primer mes completo con el modulo de evaluaciones (ver cabecera).
  v_primer_mes constant date := date '2026-12-01';
  v_vence boolean;
begin
  if not kardex_evaluaciones_puede_ver() then
    raise exception 'Tu cuenta no tiene permiso para ver las evaluaciones'
      using errcode = '42501';
  end if;

  for v_mes in
    select generate_series(v_desde, date_trunc('month', current_date)::date, '1 month')::date
  loop
    v_fin := (v_mes + interval '1 month - 1 day')::date;
    -- Todas las evaluaciones del mes vencen el mismo dia, el ultimo, asi
    -- que el mes vence entero o no vence.
    v_vence := v_fin < v_hoy and v_mes >= v_primer_mes;

    return query
    select
      v_mes,
      count(*)::integer,
      count(*) filter (where d.en_plazo)::integer,
      count(*) filter (where d.evaluacion_id is not null and not d.en_plazo)::integer,
      count(*) filter (where d.evaluacion_id is null)::integer,
      count(*) filter (where d.evaluador_codigo is null or not d.evaluador_ocupado)::integer,
      case when not v_vence or count(*) = 0 then null
           else round(count(*) filter (where d.en_plazo)::numeric * 100 / count(*), 1) end,
      v_mes = date_trunc('month', current_date)::date,
      case when v_vence then count(*)::integer else 0 end,
      v_mes < v_primer_mes
    from kardex_evaluaciones_del_mes(v_mes) d;
  end loop;
end;
$$;
revoke all on function kardex_gh_indicador_evaluaciones(integer) from public, anon;
grant execute on function kardex_gh_indicador_evaluaciones(integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. Capacitacion (induccion de ingreso)
-- ---------------------------------------------------------------------------
-- La induccion vence el dia de ingreso: quien entro hoy se cuenta desde
-- manana. Para entonces el job de las 1 a. m. ya le creo la constancia, asi
-- que un pendiente que aparezca es real: el job fallo o el ingreso se
-- registro tarde.
drop function if exists kardex_gh_indicador_capacitacion(integer);
create function kardex_gh_indicador_capacitacion(p_meses integer default 12)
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
  mes_en_curso boolean,
  vencieron integer,   -- denominador del pct
  por_vencer integer   -- ingresaron hoy: todavia no se juzgan
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_meses integer := greatest(coalesce(p_meses, 12), 1);
  v_desde date;
  v_hoy date := (now() at time zone 'America/Bogota')::date;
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
           (i.fecha - p.fecha_ingreso)::integer dias,
           (p.fecha_ingreso < v_hoy) vencio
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
    case when count(b.*) filter (where b.vencio) > 0
         then round(100.0 * count(b.*) filter (where b.vencio and b.capacitado)
                    / count(b.*) filter (where b.vencio), 2)
         else null end,
    (m.mes = to_char(current_date, 'YYYY-MM')),
    count(b.*) filter (where b.vencio)::integer,
    count(b.*) filter (where not b.vencio)::integer
  from meses m
  left join base b on b.mes = m.mes
  group by m.mes, m.primero
  order by m.primero;
end;
$$;
revoke all on function kardex_gh_indicador_capacitacion(integer) from public, anon;
grant execute on function kardex_gh_indicador_capacitacion(integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Planes de mejora
-- ---------------------------------------------------------------------------
-- Se mantiene como estaba: language sql, sin security definer (la protege
-- la RLS de las tablas). Solo cambia el pct y se agrega vencieron.
-- pendientes_vencidas / por_vencer pasan a decidirse con la fecha de Bogota.
drop function if exists kardex_gh_indicador_planes(integer);
create function kardex_gh_indicador_planes(p_meses integer default 12)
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
  mes_en_curso boolean,
  vencieron integer   -- denominador del pct
)
language sql
stable
as $$
  with h as (
    select (now() at time zone 'America/Bogota')::date as hoy
  ),
  v as (
    select
      date_trunc('month', a.fecha_compromiso)::date as mes,
      a.estado,
      a.fecha_compromiso,
      a.fecha_verificacion,
      nullif(btrim(coalesce(a.evidencia, '')), '') is not null as con_evidencia,
      a.veces_reprogramada,
      a.fecha_compromiso < h.hoy as vencio
    from kardex_plan_acciones a
    join kardex_planes_mejora p on p.id = a.plan_id
    cross join h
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
      count(*) filter (where v.estado = 'pendiente' and v.vencio)::integer pend_vencidas,
      count(*) filter (where v.estado = 'pendiente' and not v.vencio)::integer pend_por_vencer,
      count(*) filter (where v.veces_reprogramada > 0)::integer reprogramadas,
      count(*) filter (where v.vencio)::integer vencieron,
      count(*) filter (where v.vencio and v.estado = 'cumplida' and v.con_evidencia
                         and v.fecha_verificacion <= v.fecha_compromiso)::integer en_plazo_vencidas
    from v group by v.mes
  )
  select
    g.mes, g.debian, g.en_plazo, g.tarde, g.sin_evidencia, g.no_cumplidas,
    g.pend_vencidas, g.pend_por_vencer, g.reprogramadas,
    case when g.vencieron = 0 then null
         else round(g.en_plazo_vencidas::numeric * 100 / g.vencieron, 1) end as pct,
    g.mes = date_trunc('month', current_date)::date as mes_en_curso,
    g.vencieron
  from g
  order by g.mes desc;
$$;
revoke all on function kardex_gh_indicador_planes(integer) from public, anon;
grant execute on function kardex_gh_indicador_planes(integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Seguimiento a contratos de 3 meses
-- ---------------------------------------------------------------------------
drop function if exists kardex_contratos_indicador_evaluacion(integer);
create function kardex_contratos_indicador_evaluacion(p_meses integer default 12)
returns table (
  mes date,
  debian integer,
  en_plazo integer,
  tarde integer,
  pendientes_vencidos integer,
  pendientes_por_vencer integer,
  pct numeric,
  mes_en_curso boolean,
  vencieron integer   -- denominador del pct
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_hoy date := (now() at time zone 'America/Bogota')::date;
begin
  if not kardex_contratos_puede_ver() then
    raise exception 'Tu cuenta no tiene permiso para ver los contratos'
      using errcode = '42501';
  end if;

  return query
  with base as (
    select date_trunc('month', c.fecha_evaluacion_interna)::date as mes,
           c.fecha_evaluacion_interna as interna,
           c.evaluacion_realizada_en as hecha,
           c.fecha_evaluacion_interna < v_hoy as vencio
    from kardex_contratos c
    where c.fecha_evaluacion_interna is not null
      and c.fecha_evaluacion_interna
          >= (date_trunc('month', current_date)
              - make_interval(months => greatest(coalesce(p_meses, 12), 1) - 1))::date
      and c.fecha_evaluacion_interna < (date_trunc('month', current_date)
                                        + interval '1 month')::date
  )
  select
    b.mes,
    count(*)::integer,
    count(*) filter (where b.hecha is not null and b.hecha <= b.interna)::integer,
    count(*) filter (where b.hecha is not null and b.hecha > b.interna)::integer,
    count(*) filter (where b.hecha is null and b.vencio)::integer,
    count(*) filter (where b.hecha is null and not b.vencio)::integer,
    round(100.0 * count(*) filter (where b.vencio and b.hecha is not null and b.hecha <= b.interna)
          / nullif(count(*) filter (where b.vencio), 0), 1),
    (b.mes = date_trunc('month', current_date)::date),
    count(*) filter (where b.vencio)::integer
  from base b
  group by b.mes
  order by b.mes;
end;
$$;
revoke all on function kardex_contratos_indicador_evaluacion(integer) from public, anon;
grant execute on function kardex_contratos_indicador_evaluacion(integer) to authenticated, service_role;

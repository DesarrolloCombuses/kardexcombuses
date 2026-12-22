-- Accidentalidad: alinear la tabla con el formato que SST ya usa.
-- 2026-12-22.
--
-- La tabla nació el 2026-12-21 con lo mínimo para calcular el indicador 8.
-- Al mirar el libro de SST ("Indicadores SGSST", hoja CARACTERIZACION) se ve
-- que su formato tiene más columnas, y dos de ellas no son decorativas:
--
--   1. TIPO DE EVENTO (AT / IT). Un INCIDENTE de trabajo se registra igual
--      -- es lo que permite ver lo que casi pasa antes de que pase -- pero NO
--      cuenta en el indicador. Sin esta columna, cargar el archivo de SST
--      metería los incidentes como accidentes y la frecuencia saldría
--      inflada. Es el mismo error que ya cometimos al revés con Incapacidades
--      (contar de menos); este sería contar de más.
--   2. Toda la parte de investigación (causas, acción, responsable,
--      seguimiento). Si el ERP no la tiene, SST no puede dejar su planilla:
--      tendría que llevar las dos, y entonces esto no sirvió de nada.
--
-- Los catálogos de tipo de accidente, tipo de lesión, agente y parte del
-- cuerpo son los de la norma y viven en js/accidentalidad-catalogos.js, no
-- acá: son listas para ayudar a escribir, no una restricción. Un check que
-- rechace un valor fuera del catálogo haría fallar el cargue del archivo
-- histórico por una tilde, y el dato se perdería en vez de entrar.

begin;

alter table kardex_accidentes
  -- 'AT' accidente de trabajo, 'IT' incidente. Solo los AT cuentan.
  add column if not exists tipo_evento text not null default 'AT',
  add column if not exists tipo_contrato text,
  add column if not exists tipo_vinculacion text,
  add column if not exists tipo_accidente text,
  add column if not exists agente text,
  add column if not exists origen_peligro text,
  add column if not exists investigado boolean not null default false,
  add column if not exists investigacion_arl boolean not null default false,
  add column if not exists causas_inmediatas text,
  add column if not exists causas_basicas text,
  add column if not exists accion_implementar text,
  add column if not exists fecha_ejecucion_esperada date,
  add column if not exists responsable text,
  add column if not exists fecha_seguimiento date,
  add column if not exists plan_ejecutado text,
  add column if not exists evidencia text;

alter table kardex_accidentes
  drop constraint if exists kardex_accidentes_tipo_evento_ok;
alter table kardex_accidentes
  add constraint kardex_accidentes_tipo_evento_ok check (tipo_evento in ('AT', 'IT'));

comment on column kardex_accidentes.tipo_evento is
  'AT = accidente de trabajo (cuenta en el indicador 8). IT = incidente: se '
  'registra para poder verlo venir, pero NO cuenta.';
comment on column kardex_accidentes.dias_cargados is
  'Penalizacion de la norma por muerte o perdida de capacidad laboral. NO son '
  'dias que alguien dejo de trabajar: si no hubo muerte ni PCL, van en cero.';

commit;

-- El indicador solo cuenta los AT ----------------------------------------

begin;

create or replace function kardex_gh_indicador_accidentalidad(p_meses integer default 12)
returns table (
  mes text,
  accidentes integer,
  mortales integer,
  dias_perdidos integer,
  dias_cargados integer,
  planta numeric,
  frecuencia numeric,
  severidad numeric,
  parcial boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_meses integer := greatest(coalesce(p_meses, 12), 1);
  v_desde date;
begin
  if not kardex_accidentes_puede_ver() then
    raise exception 'Tu cuenta no tiene permiso para ver la accidentalidad'
      using errcode = '42501';
  end if;

  v_desde := (date_trunc('month', current_date)
              - ((v_meses - 1) || ' months')::interval)::date;

  return query
  with
  -- Solo los ACCIDENTES. Un incidente no tuvo lesionado ni dias perdidos, y
  -- si se colara aca subiria la frecuencia sin que nadie se hubiera
  -- accidentado.
  at_solo as (
    select * from kardex_accidentes where coalesce(tipo_evento, 'AT') = 'AT'
  ),
  dias as (
    select (a.fecha_accidente + (g.i || ' days')::interval)::date as dia
      from at_solo a,
           lateral generate_series(0, a.dias_perdidos - 1) as g(i)
     where a.dias_perdidos > 0
  ),
  meses as (
    select to_char(d, 'YYYY-MM') as mes,
           d::date as primero,
           (d + interval '1 month' - interval '1 day')::date as ultimo
      from generate_series(v_desde, date_trunc('month', current_date)::date,
                           interval '1 month') d
  )
  select m.mes,
         c.n_acc::integer,
         c.n_mortal::integer,
         c.n_dias::integer,
         c.n_cargados::integer,
         round(c.planta, 1),
         case when c.planta > 0
              then round(c.n_acc / c.planta * 100, 2) else null end,
         case when c.planta > 0
              then round((c.n_dias + c.n_cargados) / c.planta * 100, 2) else null end,
         (current_date between m.primero and m.ultimo)
    from meses m
    cross join lateral (
      select kardex_planta_promedio(m.primero, m.ultimo) as planta,
             (select count(*) from at_solo a
               where a.fecha_accidente between m.primero and m.ultimo) as n_acc,
             (select count(*) from at_solo a
               where a.fecha_accidente between m.primero and m.ultimo and a.mortal) as n_mortal,
             (select count(*) from dias x
               where x.dia between m.primero and m.ultimo) as n_dias,
             (select coalesce(sum(a.dias_cargados), 0) from at_solo a
               where a.fecha_accidente between m.primero and m.ultimo) as n_cargados
    ) c
   order by m.mes;
end;
$$;

revoke all on function kardex_gh_indicador_accidentalidad(integer) from public, anon;
grant execute on function kardex_gh_indicador_accidentalidad(integer) to authenticated, service_role;

create or replace function kardex_gh_accidentes_mortales_anio(p_anio integer default null)
returns table (anio integer, accidentes integer, mortales integer, proporcion numeric)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_anio integer := coalesce(p_anio, extract(year from current_date)::integer);
begin
  if not kardex_accidentes_puede_ver() then
    raise exception 'Tu cuenta no tiene permiso para ver la accidentalidad'
      using errcode = '42501';
  end if;

  return query
  select v_anio,
         count(*)::integer,
         count(*) filter (where a.mortal)::integer,
         case when count(*) > 0
              then round(count(*) filter (where a.mortal) * 100.0 / count(*), 2)
              else null end
    from kardex_accidentes a
   where extract(year from a.fecha_accidente)::integer = v_anio
     and coalesce(a.tipo_evento, 'AT') = 'AT';
end;
$$;

revoke all on function kardex_gh_accidentes_mortales_anio(integer) from public, anon;
grant execute on function kardex_gh_accidentes_mortales_anio(integer) to authenticated, service_role;

commit;

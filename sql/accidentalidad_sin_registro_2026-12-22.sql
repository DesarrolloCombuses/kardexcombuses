-- Accidentalidad: distinguir "no hubo accidentes" de "nadie ha registrado".
--
-- EL DEFECTO
-- La funcion devolvia frecuencia 0,00 para todo mes sin accidentes. Con la
-- tabla vacia eso daba 0,00 en los doce meses. Mientras la meta del indicador
-- 8 decia "Decreciente" no se notaba, porque sin meta numerica el indicador
-- no entraba al promedio general. Al ponerle la meta real de SST (1%) empezo
-- a entrar, y un cero por falta de datos pasa el filtro como cumplimiento
-- perfecto: el tablero sumaba un 100% de un indicador que no tiene ni un
-- registro, y subia el porcentaje general de Gerencia.
--
-- Es el mismo patron de siempre: el respaldo silencioso se va para el lado
-- comodo. "No se ha accidentado nadie" y "no hemos cargado nada" se ven
-- identicos desde un conteo, y de los dos el tablero elegia el que queda
-- bonito.
--
-- EL ARREGLO
-- Un mes solo tiene dato si cae en la ventana que alguien esta registrando:
-- desde el PRIMER accidente cargado en adelante. Antes de esa fecha nadie
-- sabe lo que paso, asi que frecuencia y severidad van en null -- y null, a
-- diferencia del cero, el tablero ya lo sabe dejar fuera del promedio. La
-- columna sin_registro va para que la pantalla lo pueda explicar en vez de
-- mostrar una raya sin motivo.
--
-- Por que desde el primer registro y no "la tabla tiene o no tiene filas":
-- si cargan solo 2026, los meses de 2025 saldrian en cero falso igual. El
-- primer registro es la unica fecha que dice desde cuando hay alguien
-- llevando esto.
--
-- Lo que NO resuelve: si SST deja de registrar a mitad de ano, los meses
-- siguientes vuelven a salir en cero y parecen limpios. Eso solo lo cierra
-- un corte declarado por mes, y no lo hay todavia.

-- Se agrega una columna al retorno, y eso "create or replace" no lo permite:
-- hay que botar la funcion primero. Nadie mas depende de ella (solo la llama
-- js/db.js), asi que el drop no arrastra nada.
drop function if exists kardex_gh_indicador_accidentalidad(integer);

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
  parcial boolean,
  sin_registro boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_meses integer := greatest(coalesce(p_meses, 12), 1);
  v_desde date;
  v_primer date;
begin
  if not kardex_accidentes_puede_ver() then
    raise exception 'Tu cuenta no tiene permiso para ver la accidentalidad'
      using errcode = '42501';
  end if;

  v_desde := (date_trunc('month', current_date)
              - ((v_meses - 1) || ' months')::interval)::date;

  -- Desde cuando hay alguien registrando. Cuenta cualquier evento, tambien
  -- los incidentes: un incidente cargado tambien prueba que el modulo se
  -- esta usando ese mes. Null = la tabla esta vacia, no hay ningun mes con
  -- dato.
  select min(fecha_accidente) into v_primer from kardex_accidentes;

  return query
  with
  -- Solo los ACCIDENTES para los indices. Un incidente no tuvo lesionado ni
  -- dias perdidos, y si se colara aca subiria la frecuencia sin que nadie se
  -- hubiera accidentado.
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
         case when c.sin_reg or c.planta <= 0 then null
              else round(c.n_acc / c.planta * 100, 2) end,
         case when c.sin_reg or c.planta <= 0 then null
              else round((c.n_dias + c.n_cargados) / c.planta * 100, 2) end,
         (current_date between m.primero and m.ultimo),
         c.sin_reg
    from meses m
    cross join lateral (
      select kardex_planta_promedio(m.primero, m.ultimo) as planta,
             -- El mes queda fuera de la ventana registrada si termina antes
             -- del primer accidente cargado (o si no hay ninguno).
             (v_primer is null or m.ultimo < v_primer) as sin_reg,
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

comment on function kardex_gh_indicador_accidentalidad(integer) is
  'Indices de accidentalidad por mes. Solo cuenta tipo_evento = AT. '
  'frecuencia y severidad van en NULL para los meses anteriores al primer '
  'accidente registrado: un cero ahi seria "no hemos cargado nada" disfrazado '
  'de "no se accidento nadie", y el tablero lo tomaria como cumplimiento.';

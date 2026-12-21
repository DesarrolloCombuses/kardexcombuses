-- Accidentalidad laboral (indicador 8) + una sola definición de "planta".
-- 2026-12-21.
--
-- Dos cosas en un mismo archivo porque son la misma cosa: los indicadores 1, 2
-- y 8 dividen por la planta del mes, y hasta hoy cada uno la calculaba por su
-- cuenta. El indicador 1 se corrigió en v1.246.0 (JS) y el 2 traía todavía la
-- definición vieja, copiada "para que los dos hablen de la misma empresa" --
-- hablaban de la misma empresa equivocada. Antes de agregar un tercero que
-- divida por lo mismo, la definición pasa a estar en un solo lugar.
--
-- Fórmulas (las de la planilla de SST, verificadas contra sus propios totales
-- del 2026: 9 accidentes y 73+73 días sobre 3.316 trabajadores-mes dan el 0,2%
-- y el 4,4% que muestra su cuadro):
--
--   Frecuencia = accidentes del mes / trabajadores del mes x 100
--   Severidad  = (días perdidos + días cargados del mes) / trabajadores x 100
--   Proporción de AT mortales = AT mortales / total de AT x 100
--
-- Los días perdidos se reparten DÍA A DÍA desde la fecha del accidente, igual
-- que las novedades del indicador 2: una incapacidad de 60 días que empieza en
-- agosto le pertenece a agosto, septiembre y octubre, no solo a agosto. Es lo
-- que hace que en la planilla de SST noviembre tenga severidad alta sin ningún
-- accidente nuevo. Los días CARGADOS no se reparten: son una penalización por
-- muerte o pérdida de capacidad, no tiempo que alguien dejó de trabajar, así
-- que se imputan al mes del accidente.

begin;

-- 1. La planta, en un solo lugar ---------------------------------------------
-- Quién estaba trabajando en una fecha. `fecha_ingreso` vive en un perfil
-- opcional y 93 de los 372 activos no la tienen, así que para ellos se usa el
-- día en que entraron a la base: no es su fecha de ingreso real, es la cota
-- inferior conocida (el ERP sabe que ya estaban trabajando desde al menos
-- entonces). Sin esto el denominador perdía el 25% de la planta mientras el
-- numerador contaba completo, y los porcentajes salían inflados.
--
-- A quien ya no está NO se le aplica el respaldo: 193 de los 195 inactivos sin
-- fecha de salida tampoco tienen la de ingreso, y contarlos los dejaría en la
-- planta para siempre.
--
-- OJO: esto sirve para "¿estaba trabajando?", nunca para "¿cuándo entró?". Las
-- cohortes de retención y rotación temprana y la columna de Ingresos siguen
-- pidiendo la fecha real; ahí el día de la migración convertiría a 91 personas
-- antiguas en ingresos de septiembre de 2026.
create or replace function kardex_planta_en(p_fecha date)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer
    from employees e
    left join perfil_sociodemografico ps on ps.employee_id = e.id
   where coalesce(ps.fecha_ingreso,
                  case when e.activo then e.created_at::date end) <= p_fecha
     and (e.fecha_salida is null or e.fecha_salida > p_fecha);
$$;

comment on function kardex_planta_en(date) is
  'Cuanta gente estaba trabajando en esa fecha. Usa el dia de alta en la base '
  'como cota inferior para los activos sin fecha de ingreso. No sirve para '
  'saber cuando entro alguien: solo si ya estaba.';

-- Planta promedio del mes: (al inicio + al cierre) / 2, como pide la fórmula.
-- "Al inicio" es el día anterior al primero, antes de los movimientos del mes.
create or replace function kardex_planta_promedio(p_primero date, p_ultimo date)
returns numeric
language sql
stable
as $$
  select (kardex_planta_en(p_primero - 1) + kardex_planta_en(p_ultimo)) / 2.0;
$$;

comment on function kardex_planta_promedio(date, date) is
  'Planta promedio del periodo: (al dia anterior al primero + al ultimo) / 2. '
  'Denominador unico de los indicadores 1, 2 y 8.';

revoke all on function kardex_planta_en(date) from public, anon;
revoke all on function kardex_planta_promedio(date, date) from public, anon;
grant execute on function kardex_planta_en(date) to authenticated, service_role;
grant execute on function kardex_planta_promedio(date, date) to authenticated, service_role;

-- 2. El indicador 2 pasa a usarla --------------------------------------------
-- Solo cambia el cálculo de la planta; el resto del cuerpo es el mismo. Con la
-- planta corregida el ausentismo baja donde el padrón estaba corto: septiembre
-- 1,89 -> 1,61%, octubre 1,40 -> 1,05%, noviembre 1,46 -> 1,09%, diciembre
-- 1,00 -> 0,75%. Mayo a agosto no cambian (esa gente aun no estaba en la base).
create or replace function kardex_gh_indicador_ausentismo(p_meses integer default 12)
returns table (
  mes text,
  dias_ausencia numeric,
  personas integer,
  planta numeric,
  dias_cubiertos integer,
  dias_del_mes integer,
  denominador numeric,
  pct numeric,
  parcial boolean,
  desglose jsonb
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_meses integer := greatest(coalesce(p_meses, 12), 1);
  v_desde date;
  v_cubre_desde date;
  v_cubre_hasta date;
begin
  if not kardex_ausentismo_puede_ver() then
    raise exception 'Tu cuenta no tiene permiso para ver el ausentismo'
      using errcode = '42501';
  end if;

  v_desde := (date_trunc('month', current_date)
              - ((v_meses - 1) || ' months')::interval)::date;

  select min(corte_desde), max(corte_hasta)
    into v_cubre_desde, v_cubre_hasta
    from kardex_novedades;
  if v_cubre_hasta is null then
    return;
  end if;

  return query
  with
  dias as (
    select n.cedula,
           n.tipo,
           (n.fecha_inicio + (g.i || ' days')::interval)::date as dia
      from kardex_novedades n,
           lateral generate_series(0, n.dias - 1) as g(i)
     where coalesce(n.causa, '') <> 'Suspensión'
  ),
  meses as (
    select to_char(d, 'YYYY-MM') as mes,
           d::date as primero,
           (d + interval '1 month' - interval '1 day')::date as ultimo
      from generate_series(v_desde, date_trunc('month', current_date)::date,
                           interval '1 month') d
  ),
  calc as (
    select m.mes,
           m.primero,
           m.ultimo,
           greatest(m.primero, v_cubre_desde) as cubre_ini,
           least(m.ultimo, v_cubre_hasta) as cubre_fin,
           (select count(*) from dias x
             where x.dia between greatest(m.primero, v_cubre_desde)
                             and least(m.ultimo, v_cubre_hasta)) as dias_aus,
           (select count(distinct x.cedula) from dias x
             where x.dia between greatest(m.primero, v_cubre_desde)
                             and least(m.ultimo, v_cubre_hasta)) as personas,
           -- Antes esto repetía el conteo acá con `join
           -- perfil_sociodemografico`, que dejaba fuera a los activos sin
           -- fecha de ingreso. Ahora hay una sola definición.
           kardex_planta_promedio(m.primero, m.ultimo) as planta
      from meses m
     where least(m.ultimo, v_cubre_hasta) >= greatest(m.primero, v_cubre_desde)
  )
  select c.mes,
         c.dias_aus::numeric,
         c.personas::integer,
         round(c.planta, 1),
         (c.cubre_fin - c.cubre_ini + 1)::integer,
         (c.ultimo - c.primero + 1)::integer,
         round(c.planta * (c.cubre_fin - c.cubre_ini + 1), 1),
         case when c.planta > 0 and (c.cubre_fin - c.cubre_ini + 1) > 0
              then round(c.dias_aus / (c.planta * (c.cubre_fin - c.cubre_ini + 1)) * 100, 2)
              else null end,
         (c.cubre_ini > c.primero or c.cubre_fin < c.ultimo),
         (select coalesce(jsonb_object_agg(t.tipo, t.n), '{}'::jsonb)
            from (select x.tipo, count(*) as n
                    from dias x
                   where x.dia between c.cubre_ini and c.cubre_fin
                   group by x.tipo) t)
    from calc c
   order by c.mes;
end;
$$;

revoke all on function kardex_gh_indicador_ausentismo(integer) from public, anon;
grant execute on function kardex_gh_indicador_ausentismo(integer) to authenticated, service_role;

commit;

-- 3. Los accidentes ----------------------------------------------------------

begin;

create table if not exists kardex_accidentes (
  id uuid primary key default gen_random_uuid(),

  -- A quién le pasó. Los datos de la persona se COPIAN al registrar, como en
  -- los informes disciplinarios: un accidente de hace ocho meses tiene que
  -- seguir diciendo en qué cargo estaba entonces, no en cuál está hoy, y la
  -- persona puede haberse retirado.
  employee_id uuid references employees(id) on delete set null,
  cedula text not null,
  nombre text not null,
  cargo text,
  area text,

  fecha_accidente date not null,
  hora time,
  lugar text,
  descripcion text,
  parte_cuerpo text,
  tipo_lesion text,

  -- Mortal es su propio campo y no un tipo_lesion cualquiera: entra en un
  -- indicador aparte (proporción de AT mortales) y la meta es cero.
  mortal boolean not null default false,

  -- Días de incapacidad de verdad, los que la persona no trabajó. Se reparten
  -- día a día desde la fecha del accidente para el indicador.
  dias_perdidos integer not null default 0,
  -- Días CARGADOS: la penalización por muerte o pérdida de capacidad laboral,
  -- según la tabla de la norma. No es tiempo que alguien dejó de trabajar, así
  -- que no se reparte en el calendario: se imputa al mes del accidente. Si no
  -- hubo muerte ni PCL, va en cero.
  dias_cargados integer not null default 0,

  reportado_arl boolean not null default false,
  fecha_reporte_arl date,
  observaciones text,

  registrado_por uuid,
  registrado_por_nombre text,
  registrado_en timestamptz not null default now(),
  actualizado_por uuid,
  actualizado_en timestamptz,

  constraint kardex_accidentes_dias_perdidos_ok check (dias_perdidos >= 0 and dias_perdidos <= 3650),
  constraint kardex_accidentes_dias_cargados_ok check (dias_cargados >= 0),
  constraint kardex_accidentes_fecha_ok check (fecha_accidente >= date '2000-01-01'),
  -- Una misma persona no puede tener dos accidentes el mismo día: sería el
  -- mismo cargado dos veces, y eso inflaría la frecuencia.
  constraint kardex_accidentes_unico unique (cedula, fecha_accidente)
);

create index if not exists kardex_accidentes_fecha_idx on kardex_accidentes (fecha_accidente);
create index if not exists kardex_accidentes_empleado_idx on kardex_accidentes (employee_id);

comment on table kardex_accidentes is
  'Accidentes de trabajo, uno por fila. Numerador del indicador 8. Los dias '
  'perdidos se reparten dia a dia desde la fecha del accidente; los dias '
  'cargados (muerte / PCL) se imputan al mes del accidente.';

-- 4. El módulo nuevo ---------------------------------------------------------
-- La lista de módulos vive en UN solo lugar y el check de la columna la lee de
-- ahí (ver sql/permisos_modulos_2026-12-01.sql). Agregar un módulo sin tocar
-- esta función hace que la pantalla de Usuarios ofrezca una casilla que la
-- base rechaza, y el guardado entero se cae. Ya pasó tres veces.
create or replace function kardex_modulos_validos()
returns text[]
language sql
immutable
as $$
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
    'capacitacion',
    'entrevistas-retiro',
    'accidentalidad'
  ];
$$;

-- 5. Quién puede -------------------------------------------------------------
-- El patrón del resto de Gestión Humana, con las tres ramas. `kardex_tiene_
-- permiso` sola NO deja pasar a los admin: solo mira los permisos granulares
-- por cuenta, y un admin sin fila ahí recibe false. Eso ya hizo que el
-- indicador 2 saliera en blanco el día que se publicó.
--
-- Entra también quien pueda ver el tablero ('personal-rotacion'): el indicador
-- 8 se muestra ahí, y pedir el módulo de accidentes para verlo dejaría el
-- tablero cojo. Acá hay nombres y cédulas, así que la tabla no queda al
-- alcance de la llave pública.
create or replace function kardex_accidentes_puede_ver()
returns boolean language sql stable as $$
  select coalesce(
    kardex_mi_rol_autorizado() = 'admin'
    or kardex_mi_grupo() = 'GESTION HUMANA'
    or kardex_tiene_permiso('accidentalidad', 'ver')
    or kardex_tiene_permiso('personal-rotacion', 'ver'),
    false);
$$;

-- Escribir es más estrecho que leer: el tablero lo ve mucha gente, pero
-- registrar un accidente es de SST / Gestión Humana.
create or replace function kardex_accidentes_puede_escribir(p_accion text)
returns boolean language sql stable as $$
  select coalesce(
    kardex_mi_rol_autorizado() = 'admin'
    or kardex_mi_grupo() = 'GESTION HUMANA'
    or kardex_tiene_permiso('accidentalidad', p_accion),
    false);
$$;

revoke all on function kardex_accidentes_puede_ver() from public, anon;
revoke all on function kardex_accidentes_puede_escribir(text) from public, anon;
grant execute on function kardex_accidentes_puede_ver() to authenticated, service_role;
grant execute on function kardex_accidentes_puede_escribir(text) to authenticated, service_role;

alter table kardex_accidentes enable row level security;

drop policy if exists kardex_accidentes_ver on kardex_accidentes;
create policy kardex_accidentes_ver on kardex_accidentes
  for select using (kardex_accidentes_puede_ver());

drop policy if exists kardex_accidentes_agregar on kardex_accidentes;
create policy kardex_accidentes_agregar on kardex_accidentes
  for insert with check (kardex_accidentes_puede_escribir('agregar'));

drop policy if exists kardex_accidentes_editar on kardex_accidentes;
create policy kardex_accidentes_editar on kardex_accidentes
  for update using (kardex_accidentes_puede_escribir('editar'))
  with check (kardex_accidentes_puede_escribir('editar'));

drop policy if exists kardex_accidentes_borrar on kardex_accidentes;
create policy kardex_accidentes_borrar on kardex_accidentes
  for delete using (kardex_accidentes_puede_escribir('borrar'));

revoke all on kardex_accidentes from public, anon;
grant select, insert, update, delete on kardex_accidentes to authenticated;

commit;

-- 6. El indicador 8 ----------------------------------------------------------

begin;

drop function if exists kardex_gh_indicador_accidentalidad(integer);

create function kardex_gh_indicador_accidentalidad(p_meses integer default 12)
returns table (
  mes text,
  accidentes integer,
  mortales integer,
  -- Días de incapacidad que cayeron DENTRO del mes (reparto día a día), no los
  -- del accidente entero. Un accidente de agosto con 60 días le pone días a
  -- agosto, septiembre y octubre.
  dias_perdidos integer,
  dias_cargados integer,
  planta numeric,
  -- accidentes / planta x 100
  frecuencia numeric,
  -- (dias perdidos + dias cargados) / planta x 100
  severidad numeric,
  -- El mes en curso lleva solo los días corridos: sin esta bandera se compara
  -- medio mes contra meses cerrados y parece siempre el mejor del año.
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
  -- Un día por cada día de incapacidad, desde la fecha del accidente.
  dias as (
    select (a.fecha_accidente + (g.i || ' days')::interval)::date as dia
      from kardex_accidentes a,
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
  -- La planta se calcula UNA vez por mes (el lateral), no una por columna:
  -- kardex_planta_en recorre `employees` entero cada vez que se la llama.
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
         -- Parcial mientras hoy caiga DENTRO del mes, el último día incluido:
         -- el 31 a mediodía el mes todavía no terminó.
         (current_date between m.primero and m.ultimo)
    from meses m
    cross join lateral (
      select kardex_planta_promedio(m.primero, m.ultimo) as planta,
             (select count(*) from kardex_accidentes a
               where a.fecha_accidente between m.primero and m.ultimo) as n_acc,
             (select count(*) from kardex_accidentes a
               where a.fecha_accidente between m.primero and m.ultimo and a.mortal) as n_mortal,
             (select count(*) from dias x
               where x.dia between m.primero and m.ultimo) as n_dias,
             (select coalesce(sum(a.dias_cargados), 0) from kardex_accidentes a
               where a.fecha_accidente between m.primero and m.ultimo) as n_cargados
    ) c
   order by m.mes;
end;
$$;

comment on function kardex_gh_indicador_accidentalidad(integer) is
  'Indicador 8. Frecuencia = accidentes / planta x 100. Severidad = (dias '
  'perdidos + dias cargados) / planta x 100. Los dias perdidos se reparten dia '
  'a dia desde la fecha del accidente; los cargados van al mes del accidente.';

revoke all on function kardex_gh_indicador_accidentalidad(integer) from public, anon;
grant execute on function kardex_gh_indicador_accidentalidad(integer) to authenticated, service_role;

-- Proporción de AT mortales: es del AÑO, no del mes -- el denominador son
-- todos los accidentes del año, así que no tiene sentido por mes.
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
   where extract(year from a.fecha_accidente)::integer = v_anio;
end;
$$;

revoke all on function kardex_gh_accidentes_mortales_anio(integer) from public, anon;
grant execute on function kardex_gh_accidentes_mortales_anio(integer) to authenticated, service_role;

commit;

-- Ausentismo (indicador 2) desde las novedades de nómina
-- =============================================================================
--
-- DE DÓNDE SALÍA ANTES, Y POR QUÉ NO SERVÍA
-- El indicador 2 se calculaba con los turnos del sistema de flota: turno
-- programado sin ninguna marcación ese día = ausencia (Edge Function
-- `gh-ausentismo`). Dos problemas, medidos el 2026-12-21:
--
--   1. COBERTURA. Solo mide a quien tiene turno programado: 136 personas de
--      372 activos, el 37% de la planta. Los administrativos no aparecían.
--   2. NO DISTINGUE NADA. Una marcación que falló, un descanso mal programado
--      y una incapacidad de 15 días pesaban igual. Diciembre daba 5,55%
--      contra una meta de 3%, y nadie podía decir de qué estaba hecho ese
--      número.
--
-- LA FUENTE NUEVA
-- El reporte de novedades de Buk: incapacidades, licencias, permisos e
-- inasistencias, ya aprobadas por nómina, para TODA la planta. El primer
-- archivo cargado cubre del 2026-05-01 al 2026-12-15: 264 novedades de 132
-- personas, y las 132 cruzan con `employees`.
--
-- LAS SUSPENSIONES NO CUENTAN (decisión de Gestión Humana, 2026-12-21)
-- Las 44 suspensiones del archivo son sanción disciplinaria, no ausencia: la
-- persona no está trabajando porque la empresa decidió que no trabajara, y eso
-- ya se mide en el módulo de procesos disciplinarios. Contarlas acá sería
-- cobrarle dos veces al mismo hecho, y además ensuciaría el indicador que
-- Gerencia usa para ver salud y asistencia. Quedan guardadas (se cargan igual,
-- no se pierden), pero fuera del cálculo.
--
-- EL DENOMINADOR NO VIENE EN EL ARCHIVO
-- El reporte trae los días de ausencia y nada más. El denominador lo pone el
-- ERP: planta promedio del mes x días cubiertos del mes. "Cubiertos" porque un
-- reporte con corte al 15 no puede medirse contra 31 días -- daría la mitad
-- del ausentismo real, que es la forma silenciosa de cumplir la meta.
--
-- POR DÍAS, NO POR HORAS
-- El documento de Gerencia escribe la fórmula en horas. El reporte de nómina
-- trae días y no hay forma de sacar horas de ahí sin inventarlas. Se mide por
-- días y el documento hay que ajustarlo: dejar escrita una fórmula que no es
-- la que se usa es peor que cambiarla.

begin;

-- 1. La tabla ---------------------------------------------------------------

create table if not exists kardex_novedades (
  id uuid primary key default gen_random_uuid(),
  -- La cédula es la llave del archivo; employee_id se resuelve al cargar y
  -- puede quedar nulo si alguien no está en employees (hoy no pasa: cruzan
  -- las 132). Se guardan las dos para poder auditar el cruce.
  cedula text not null,
  employee_id uuid references employees(id) on delete set null,
  nombre text,
  -- 'Incapacidad', 'Licencia', 'Inasistencia', 'Permiso no remunerado',
  -- 'Permiso remunerado'. Tal como los nombra Buk, sin traducir: si mañana
  -- aparece uno nuevo, se ve que es nuevo.
  tipo text not null,
  -- El detalle: 'Incapacidad por enfermedad general', 'Suspensión', 'Luto',
  -- 'Maternidad/Paternidad'... Viene vacío en inasistencias y permisos.
  causa text,
  codigo_tipo text,
  descripcion text,
  fecha_inicio date not null,
  dias integer not null check (dias > 0),
  dias_en_rango integer,
  estado text,
  -- Qué archivo la trajo y qué periodo cubría. Sin esto no se puede saber si
  -- un mes está medido entero o a medias.
  corte_desde date not null,
  corte_hasta date not null,
  fuente text not null default 'buk-novedades',
  cargado_en timestamptz not null default now(),
  cargado_por text,
  -- Una persona puede tener dos novedades el mismo día si son de distinto
  -- tipo; dos del mismo tipo el mismo día serían la misma novedad cargada dos
  -- veces. Comprobado contra el archivo: 0 duplicados con esta llave.
  constraint kardex_novedades_unica unique (cedula, fecha_inicio, tipo)
);

create index if not exists kardex_novedades_fecha_idx on kardex_novedades (fecha_inicio);
create index if not exists kardex_novedades_empleado_idx on kardex_novedades (employee_id);

comment on table kardex_novedades is
  'Novedades de nomina (incapacidades, licencias, permisos, inasistencias) del '
  'reporte de Buk. Numerador del indicador 2. Las suspensiones se guardan pero '
  'no cuentan como ausentismo.';

-- 2. Quién puede ------------------------------------------------------------
-- Mismo patrón del resto de Gestión Humana. Hay nombres y cédulas acá, así que
-- la tabla NO queda al alcance de la llave pública.

-- El guard tiene que seguir el patrón del resto de Gestión Humana, y en la
-- primera versión de este archivo NO lo seguía: pedía solo
-- `kardex_tiene_permiso(...)`, que mira únicamente los permisos granulares por
-- cuenta. Un administrador sin fila en `kardex_permisos_usuario` quedaba por
-- fuera, y el ausentismo le salía vacío sin decir por qué -- parecía que no
-- había datos cuando lo que no había era permiso.
create or replace function kardex_ausentismo_puede_ver()
returns boolean language sql stable as $$
  select coalesce(
    kardex_mi_rol_autorizado() = 'admin'
    or kardex_mi_grupo() = 'GESTION HUMANA'
    or kardex_tiene_permiso('personal-rotacion', 'ver')
    or kardex_tiene_permiso('incapacidades', 'ver'),
    false);
$$;

-- La usan la politica de abajo y la funcion del indicador, las dos bajo la
-- sesion de quien consulta, asi que `authenticated` tiene que poder ejecutarla.
revoke all on function kardex_ausentismo_puede_ver() from public, anon;
grant execute on function kardex_ausentismo_puede_ver() to authenticated, service_role;

alter table kardex_novedades enable row level security;

drop policy if exists kardex_novedades_ver on kardex_novedades;
-- La tabla y el indicador piden lo mismo: quien pueda ver el tablero de
-- Gerencia o el módulo de salud y ausencias. Pedir menos dejaría el indicador
-- vacío para media Gestión Humana; pedir más dejaría la tabla, que sí tiene
-- nombres y cédulas, al alcance de quien solo necesita el porcentaje.
create policy kardex_novedades_ver on kardex_novedades
  for select using (kardex_ausentismo_puede_ver());

revoke all on kardex_novedades from public, anon;
grant select on kardex_novedades to authenticated;

-- 3. El indicador -----------------------------------------------------------

-- `create or replace` no puede cambiar las columnas que devuelve una función
-- que ya existe, así que se borra primero. Si algún día se le agrega una
-- columna más, este drop es lo que deja repetir el archivo sin editarlo.
drop function if exists kardex_gh_indicador_ausentismo(integer);

create function kardex_gh_indicador_ausentismo(p_meses integer default 12)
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
  -- Días por tipo de novedad: {"Incapacidad": 42, "Licencia": 18, ...}. Es la
  -- pregunta que de verdad se hace Gestión Humana -- cuánto de esto es salud
  -- y cuánto es permiso -- y sin el desglose el porcentaje solo no la responde.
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

  -- Hasta dónde alcanza la información cargada. Un mes que el archivo no
  -- cubre no se mide a medias: no sale.
  select min(corte_desde), max(corte_hasta)
    into v_cubre_desde, v_cubre_hasta
    from kardex_novedades;
  if v_cubre_hasta is null then
    return;
  end if;

  return query
  with
  -- Cada novedad se reparte DÍA A DÍA. 15 de las 264 del primer archivo
  -- cruzan de un mes al siguiente: contarlas por su fecha de inicio le
  -- cargaría a un mes días que se vivieron en el otro.
  dias as (
    select n.cedula,
           n.tipo,
           (n.fecha_inicio + (g.i || ' days')::interval)::date as dia
      from kardex_novedades n,
           lateral generate_series(0, n.dias - 1) as g(i)
     -- Las suspensiones son sanción, no ausencia. Ver la cabecera.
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
           -- Planta promedio del mes: (al inicio + al cierre) / 2, la misma
           -- definición del indicador 1, para que los dos hablen de la misma
           -- empresa.
           ((select count(*) from employees e
               join perfil_sociodemografico p on p.employee_id = e.id
              where p.fecha_ingreso <= m.primero - 1
                and (e.fecha_salida is null or e.fecha_salida > m.primero - 1))
            + (select count(*) from employees e
                 join perfil_sociodemografico p on p.employee_id = e.id
                where p.fecha_ingreso <= m.ultimo
                  and (e.fecha_salida is null or e.fecha_salida > m.ultimo))
           ) / 2.0 as planta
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
         -- Un mes medido a medias se marca. Sin esta bandera, un corte al día
         -- 15 se lee como un mes bueno cuando es medio mes.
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

comment on function kardex_gh_indicador_ausentismo(integer) is
  'Indicador 2: dias de ausencia / (planta promedio x dias cubiertos) x 100. '
  'Excluye suspensiones. Marca parcial = true el mes que el archivo cubre solo '
  'en parte.';

revoke all on function kardex_gh_indicador_ausentismo(integer) from public, anon;
grant execute on function kardex_gh_indicador_ausentismo(integer) to authenticated, service_role;

commit;

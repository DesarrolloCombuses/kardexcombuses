-- ============================================================================
-- Kardex de Dotación -- Combuses SA
-- Incapacidades: se trae de Buk lo que el módulo no tenía.
--
-- POR QUÉ
-- -------
-- Desde que se jubiló el Google Sheet (17/11/2026) nadie registró una sola
-- incapacidad en Kardex: la última que tenía el módulo empezaba el 10/11. Pero
-- Nómina sí las llevaba en Buk, y el reporte de novedades de Buk ya está
-- cargado en kardex_novedades (lo usa el indicador de ausentismo, ver
-- sql/novedades_ausentismo_2026-12-21.sql). Cruzadas el 2026-12-22: Buk tenía
-- 163 incapacidades aprobadas entre el 01/05 y el 15/12, y 79 no estaban en el
-- módulo -- 36 de ellas de noviembre y diciembre.
--
-- Lo que trae Buk es justo la parte de Nómina (persona, tipo, fechas). No trae
-- diagnóstico ni EPS: esas quedan «pendientes» y el diagnóstico lo pone SST con
-- la CIE-10 (ver sql/incapacidades_cie10_2026-12-22.sql).
--
-- QUÉ SE TRAE Y QUÉ NO
-- --------------------
--  * Solo las que NO se cruzan con ninguna que ya esté en el módulo para la
--    misma cédula. Si se cruzan aunque sea un día, se deja la del módulo: 20
--    de Buk se solapan con una del módulo con otras fechas (prórrogas partidas
--    distinto, casi siempre), y decidir cuál vale es de Nómina, no de un script.
--  * El tipo: «enfermedad general» es EG. «Enfermedad laboral o accidente» NO
--    se adivina -- Buk junta las dos cosas y aquí AT y EL son distintas. Esas
--    entran SIN tipo y con una nota; la pantalla las señala y al corregirlas
--    obliga a escoger.
--  * origen = 'BUK', para que se distingan de las del sheet y de las
--    registradas a mano. En `datos` queda el id de la novedad de la que salió.
--
-- SE PUEDE CORRER OTRA VEZ
-- ------------------------
-- Después de cada carga nueva del reporte de Buk: el «no se cruza con ninguna»
-- hace que lo ya traído no se repita, y trae solo lo nuevo.
-- ============================================================================

-- El origen nuevo.
alter table kardex_incapacidades drop constraint if exists kardex_incapacidades_origen_check;
alter table kardex_incapacidades add constraint kardex_incapacidades_origen_check
  check (origen = any (array['SHEET', 'KARDEX', 'BUK']));

-- Las fechas coherentes se exigen a todo lo que no sea el sheet viejo. Antes
-- decía «origen <> 'KARDEX'», que habría eximido también a las de Buk sin
-- ningún motivo: el sheet es el único que trae el error guardado.
alter table kardex_incapacidades drop constraint if exists kardex_incapacidades_fechas_check;
alter table kardex_incapacidades add constraint kardex_incapacidades_fechas_check
  check (origen = 'SHEET'
         or (fecha_inicio is not null and fecha_fin is not null and fecha_fin >= fecha_inicio));

insert into kardex_incapacidades (
  origen, sheet_key, cedula, nombre, cargo, area, tipo_evento, eps,
  fecha_inicio, fecha_fin, dias, dias_mes_real, dias_mes_siguiente,
  diagnostico_codigo, diagnostico_descripcion, fecha_registro,
  observaciones, datos, creado_por, creado_en)
select
  'BUK', null, e.cedula, e.nombre, e.cargo, e.area,
  case when n.causa ilike '%enfermedad general%' then 'EG' end,
  null,
  n.fecha_inicio, x.fin, n.dias,
  (least(x.fin, x.fin_mes) - n.fecha_inicio) + 1,
  n.dias - ((least(x.fin, x.fin_mes) - n.fecha_inicio) + 1),
  null, null, (now() at time zone 'America/Bogota')::date,
  case when n.causa ilike '%enfermedad general%'
    then 'Traída del reporte de novedades de Buk (Nómina). El diagnóstico lo pone SST.'
    else 'Traída del reporte de novedades de Buk, que la registra como «' || n.causa
         || '» sin decir cuál de las dos: al corregirla hay que escoger AT o EL. El diagnóstico lo pone SST.'
  end,
  jsonb_build_object('fuente', 'buk-novedades', 'novedad_id', n.id, 'causa', n.causa,
                     'corte_hasta', n.corte_hasta),
  'carga desde Buk (novedades de nómina)', now()
from kardex_novedades n
join employees e on e.id = n.employee_id
cross join lateral (
  select n.fecha_inicio + (n.dias - 1) as fin,
         (date_trunc('month', n.fecha_inicio) + interval '1 month - 1 day')::date as fin_mes
) x
where n.tipo = 'Incapacidad'
  and n.dias >= 1
  and not exists (
    select 1 from kardex_incapacidades i
    where i.cedula = e.cedula
      and i.fecha_inicio <= x.fin
      and i.fecha_fin >= n.fecha_inicio);

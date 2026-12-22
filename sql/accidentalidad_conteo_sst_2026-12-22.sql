-- Indicador 8: los accidentes de 2026 segun el comparativo mensual de SST.
--
-- La tabla kardex_accidentes esta vacia: SST todavia no ha registrado los
-- accidentes uno por uno. Mientras tanto, el indicador 8 salia vacio en el
-- tablero de Gerencia. Pero la FRECUENCIA -- que es lo que sube al tablero
-- -- solo necesita cuantos accidentes hubo en el mes y la planta, y SST si
-- reporta el conteo mensual (cuadro "Comparativo mensual de accidentes de
-- trabajo", 2025 vs 2026, entregado el 22/12/2026). Con eso el indicador se
-- calcula de verdad, sin inventar nada:
--
--   numerador   = accidentes del mes segun SST
--   denominador = planta promedio del mes segun el ERP, la misma de los
--                 indicadores 1 y 2 (kardex_planta_promedio)
--
-- Va como medicion REPORTADA (kardex_gh_mediciones), no como accidentes:
-- meter filas sin persona, sin fecha exacta y sin dias en kardex_accidentes
-- ensuciaria el registro que SST tiene que llenar. El tablero ya sabe usar
-- lo reportado cuando el ERP no mide, y lo rotula "Reportado por Gestion
-- Humana". En cuanto SST registre los accidentes uno por uno, el ERP mide
-- esos meses y estas cifras dejan de usarse solas (lo medido manda).
--
-- La severidad NO se puede calcular con esto: necesita los dias de
-- incapacidad de cada accidente. Por eso solo se carga la frecuencia.
--
-- Solo conteos: no hay nombres ni cedulas en este archivo.

with sst(mes, accidentes) as (
  values
    (date '2026-01-01', 1), (date '2026-02-01', 0), (date '2026-03-01', 1),
    (date '2026-04-01', 0), (date '2026-05-01', 1), (date '2026-06-01', 1),
    (date '2026-07-01', 0), (date '2026-08-01', 2), (date '2026-09-01', 0),
    (date '2026-10-01', 0), (date '2026-11-01', 1), (date '2026-12-01', 2)
),
con_planta as (
  select s.mes, s.accidentes,
         round(kardex_planta_promedio(s.mes, (s.mes + interval '1 month - 1 day')::date), 1) as planta
    from sst s
)
insert into kardex_gh_mediciones as m
  (indicador, mes, numerador, denominador, unidad, origen, observacion,
   registrado_por_email, registrado_por_nombre)
select 8, c.mes, c.accidentes, c.planta, 'porcentaje', 'reportado',
       c.accidentes || case when c.accidentes = 1 then ' accidente' else ' accidentes' end
         || ' de trabajo segun el comparativo mensual de SST, sobre la planta promedio del ERP ('
         || c.planta || '). Cuando SST registre los accidentes uno por uno, el ERP mide el mes y '
         || 'esta cifra deja de usarse.',
       null, 'Reporte de SST (conteo mensual)'
  from con_planta c
 where c.planta > 0
on conflict (indicador, mes) do update set
  numerador = excluded.numerador,
  denominador = excluded.denominador,
  unidad = excluded.unidad,
  origen = excluded.origen,
  observacion = excluded.observacion,
  registrado_por_email = excluded.registrado_por_email,
  registrado_por_nombre = excluded.registrado_por_nombre,
  updated_at = now();

select to_char(mes, 'YYYY-MM') as mes, numerador as accidentes, denominador as planta,
       round(100.0 * numerador / denominador, 2) as frecuencia_pct
  from kardex_gh_mediciones where indicador = 8 order by mes;

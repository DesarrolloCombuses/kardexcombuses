-- Inducción de ingreso: la constancia nace sola
-- =============================================================================
--
-- EL PROBLEMA
-- El indicador 7 (cumplimiento de capacitación) cuenta filas de
-- `kardex_induccion` contra los ingresos del mes. El 2026-12-21 esa tabla
-- tenía CERO filas y los 273 ingresos de 2026 figuraban sin capacitar, con el
-- indicador en 0,0% todos los meses del año.
--
-- No era que no se capacitara. SST le dicta la inducción a TODA persona que
-- ingresa -- es política de la empresa, no un caso por caso -- y la constancia
-- individual es la planilla firmada que reposa en el archivo físico. Lo que
-- faltaba era pasar eso al ERP, y nadie lo hizo nunca porque exigía entrar a
-- una pantalla y oprimir un botón que no le cambia la vida a nadie.
--
-- LA DECISIÓN (Gestión Humana, 2026-12-21)
-- Si la respuesta es siempre la misma, no tiene sentido pedirla. El registro
-- pasa a ser automático: todo ingreso queda con su constancia sin que nadie
-- oprima nada, y el indicador refleja la política.
--
-- LO QUE ESTO SIGNIFICA, Y CONVIENE TENERLO ESCRITO
-- A partir de acá el indicador 7 dará 100% todos los meses. No porque mida
-- algo distinto, sino porque mide "¿se le dio inducción a quien entró?" y la
-- respuesta, por política, siempre es sí. Deja de ser una medición y pasa a
-- ser una constante. Cuando entren las capacitaciones con prueba -- que son
-- las que sí pueden salir mal -- habrá algo real que medir y este indicador
-- tendrá que replantearse.
--
-- Consecuencia práctica: **borrar una constancia no sirve de nada**, porque el
-- cron la vuelve a crear al día siguiente. Hoy no hay forma de decir "a esta
-- persona no se le dio". Se decidió así a propósito (no hay excepciones que
-- registrar), pero si algún día aparece una, hay que construir la excepción
-- antes de poder anotarla.
--
-- CÓMO QUEDAN MARCADAS
-- Con `cargue_masivo = true`, igual que las del botón "Registrar en bloque":
-- la fecha es la de ingreso, no la de la planilla, así que NO entran en el
-- promedio de días. Si entraran, el indicador diría "0,0 días" y ese número
-- nadie lo midió. El porcentaje de cumplimiento sí las cuenta.
--
-- Se firman como "Sistema", no con el nombre de una persona. Poner el nombre
-- de alguien en 271 registros que esa persona no digitó sería una firma falsa.
--
-- Ver sql/capacitacion_ingreso_2026-12-02.sql (la tabla y el indicador) y
-- sql/induccion_cargue_masivo_2026-12-04.sql (el botón, que se conserva).

begin;

-- 1. La sincronización ------------------------------------------------------

create or replace function kardex_induccion_sincronizar(p_meses integer default 12)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_meses integer := greatest(coalesce(p_meses, 12), 1);
  v_desde date;
  v_ins integer := 0;
begin
  v_desde := (date_trunc('month', current_date)
              - ((v_meses - 1) || ' months')::interval)::date;

  with nuevos as (
    insert into kardex_induccion (
      employee_id, fecha, tema, dictada_por, observacion,
      registrado_por_email, registrado_por_nombre, cargue_masivo)
    select e.id,
           p.fecha_ingreso,
           'Inducción general',
           'Coordinación de SST',
           'Registrada automáticamente: la inducción de ingreso la dicta SST a '
             || 'toda persona que entra a la empresa. La constancia individual es '
             || 'la planilla firmada que reposa en el archivo físico; la fecha de '
             || 'esta fila es la de ingreso, no la de la planilla.',
           null,
           'Sistema',
           true
      from employees e
      join perfil_sociodemografico p on p.employee_id = e.id
     where p.fecha_ingreso is not null
       and p.fecha_ingreso >= v_desde
       -- Un ingreso con fecha futura todavía no ocurrió, y además el check de
       -- la tabla no deja escribir una fecha de mañana en adelante.
       and p.fecha_ingreso <= current_date
       and not exists (select 1 from kardex_induccion i where i.employee_id = e.id)
    on conflict (employee_id) do nothing
    returning 1)
  select count(*) into v_ins from nuevos;

  return v_ins;
end;
$$;

comment on function kardex_induccion_sincronizar(integer) is
  'Registra la constancia de induccion de todo ingreso que no la tenga, dentro '
  'de la ventana de meses dada. Idempotente: no toca a quien ya tiene fila. La '
  'llama el cron kardex-induccion-sincronizar una vez al dia.';

-- Esta función escribe y no pregunta por permisos, porque la llama el cron,
-- que no tiene sesión. Por eso NO puede quedar al alcance de la llave pública:
-- `revoke from public` no le quita nada a anon en Supabase, hay que nombrarlo.
revoke all on function kardex_induccion_sincronizar(integer) from public, anon, authenticated;
grant execute on function kardex_induccion_sincronizar(integer) to postgres, service_role;

-- 2. El cron ----------------------------------------------------------------
-- A las 6 de la mañana: antes de que alguien abra el tablero, y después de que
-- hayan quedado registrados los ingresos del día anterior. El advisory lock es
-- el mismo patrón de los otros dos cron de Kardex: si una corrida se queda
-- colgada, la siguiente no se le encima.

select cron.unschedule('kardex-induccion-sincronizar')
 where exists (select 1 from cron.job where jobname = 'kardex-induccion-sincronizar');

select cron.schedule('kardex-induccion-sincronizar', '0 6 * * *', $cron$
DO $lock$
BEGIN
  IF pg_try_advisory_xact_lock(778020) THEN
    PERFORM public.kardex_induccion_sincronizar(12);
  END IF;
END
$lock$;
$cron$);

commit;

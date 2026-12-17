-- ============================================================================
-- Kardex / ERP Combuses -- Gestion de los informes automaticos del biometrico
-- y apertura del proceso disciplinario por acumulacion (2026-12-17)
--
-- Correr DESPUES de sql/informes_auto_biometrico_2026-12-17.sql.
--
-- QUE RESUELVE (decidido con el usuario el 2026-12-17)
--   * El informe tecnico (FO-GH-06) que genera el biometrico se GESTIONA
--     desde el biometrico: Administracion lo ve todo y cada base ve los de su
--     gente (CombuAsigna, "Mi base"). Cada informe se CONFIRMA (queda en el
--     historial y cuenta) o se JUSTIFICA (con el motivo; no cuenta).
--   * El proceso disciplinario se abre solo AL ACUMULAR: cuando una persona
--     llega a 3 informes del biometrico confirmados en 30 dias, el sistema
--     abre el proceso en el Kardex con esos informes como hechos y pruebas.
--     Cuentan juntos los tres casos (no marco la salida, no marco la entrada,
--     retardo): todos son incumplimientos del registro del biometrico.
--   * La decision que se PROPONE es el llamado de atencion escrito. Solo se
--     propone (origen_datos.decision_propuesta): tipo_decision queda vacio,
--     porque escribir la decision antes de los descargos es lo que despues
--     sirve para pedir la nulidad. Decide Gestion Humana.
--
--   * Si en 3 dias nadie lo confirma ni lo justifica, se CONFIRMA SOLO
--     (cron kardex-informes-auto-confirmar, 07:10). Sin esto, un informe que
--     ninguna base revisa nunca cuenta. Los 3 dias corren desde que se creo, o
--     desde que alguien lo reabrio. En el Kardex queda "sin revisar", para que
--     Gestion Humana lo vea.
--
-- PLAZOS (art. 106 del RIT)
--   El proceso nace sin fecha de citacion: la pone Gestion Humana. Como
--   fecha de conocimiento lleva la del informe del ultimo hecho, y desde ahi
--   corren los 4 dias habiles para entregar la citacion. La ficha del proceso
--   avisa ese limite (js/views/procesos-disciplinarios.js, pdAvisosPlazos).
--   Por eso importa confirmar los informes rapido: el proceso se abre en el
--   momento en que se confirma el tercero.
--
-- Se puede volver a correr.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Estado de la gestion del informe
-- ---------------------------------------------------------------------------
-- Solo aplica a los automaticos (origen = 'biometrico'); en los que llena una
-- persona queda nulo. proceso_id = el proceso en el que termino contando. No
-- lleva llave foranea a proposito: kardex_procesos_disciplinarios ya apunta a
-- esta tabla (informe_id), y una llave en los dos sentidos hace que borrar
-- cualquiera de los dos dispare el guard del otro.
alter table public.kardex_informes_disciplinarios
  add column if not exists gestion_estado text,
  add column if not exists gestion_nota text,
  add column if not exists gestion_por_email text,
  add column if not exists gestion_en timestamptz,
  add column if not exists proceso_id uuid;

alter table public.kardex_informes_disciplinarios
  drop constraint if exists informes_disc_gestion_estado_chk;
alter table public.kardex_informes_disciplinarios
  add constraint informes_disc_gestion_estado_chk
  check (gestion_estado is null or gestion_estado in ('pendiente', 'confirmado', 'justificado'));

comment on column public.kardex_informes_disciplinarios.gestion_estado is
  'Solo informes del biometrico: pendiente / confirmado (cuenta para abrir proceso) / justificado (no cuenta).';
comment on column public.kardex_informes_disciplinarios.proceso_id is
  'Proceso disciplinario en el que el informe ya conto (apertura por acumulacion).';

update public.kardex_informes_disciplinarios
   set gestion_estado = 'pendiente'
 where origen = 'biometrico' and gestion_estado is null;

create index if not exists idx_informes_disc_auto_cedula
  on public.kardex_informes_disciplinarios (empleado_cedula, gestion_estado)
  where origen = 'biometrico';

-- ---------------------------------------------------------------------------
-- 2. Procesos: de donde salio
-- ---------------------------------------------------------------------------
alter table public.kardex_procesos_disciplinarios
  add column if not exists origen text,
  add column if not exists origen_datos jsonb;

comment on column public.kardex_procesos_disciplinarios.origen is
  'Nulo = abierto por una persona. ''biometrico'' = abierto al acumular informes del biometrico.';

-- ---------------------------------------------------------------------------
-- 3. El guard de procesos deja pasar SOLO la apertura automatica
-- ---------------------------------------------------------------------------
-- Mismo patron que la firma por link: una bandera de transaccion, que solo
-- abre INSERT y solo en las tres tablas que la apertura necesita. La funcion
-- que la prende la apaga en la linea siguiente a sus inserts (set_config con
-- is_local dura toda la TRANSACCION, no la funcion: dejarla prendida abriria
-- cualquier escritura posterior -- ver notificacion_disciplinaria_link).
create or replace function public.kardex_pd_guard()
returns trigger
language plpgsql
as $function$
declare
  v_accion text := case tg_op
    when 'INSERT' then 'agregar'
    when 'DELETE' then 'borrar'
    else 'editar'
  end;
begin
  if coalesce(current_setting('kardex.pd_firma_link', true), '') = 'si'
     and tg_op = 'INSERT'
     and tg_table_name = 'kardex_procesos_disc_firmas' then
    return null;
  end if;

  if coalesce(current_setting('kardex.pd_auto_biometrico', true), '') = 'si'
     and tg_op = 'INSERT'
     and tg_table_name in ('kardex_procesos_disciplinarios',
                           'kardex_procesos_disc_faltas',
                           'kardex_procesos_disc_normas') then
    return null;
  end if;

  if not coalesce(kardex_pd_autorizado(v_accion) or kardex_pd_autorizado('editar'), false) then
    raise exception 'Procesos disciplinarios esta en marcha blanca: solo la cuenta autorizada puede modificarlo.'
      using errcode = 'insufficient_privilege';
  end if;
  return null;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 4. Las filas de los informes automaticos, listas para mostrar
-- ---------------------------------------------------------------------------
-- Una linea que diga que paso, para la lista y para el relato del proceso.
create or replace function public.kardex_informe_auto_resumen(d jsonb)
returns text
language sql
stable
as $$
  select case d ->> 'tipo'
    when 'sin_salida' then case d ->> 'subtipo'
      when 'cierre_declarado' then 'no marcó la salida; cerró el turno después declarando la hora'
        || coalesce(' («' || nullif(trim(d ->> 'cierre_motivo'), '') || '»)', '')
      when 'salida_tardia' then 'no marcó la salida al terminar; la marcó '
        || replace(coalesce(d ->> 'horas', '?'), '.', ',') || ' h después de la entrada'
      when 'entrada_sin_salida' then 'no marcó la salida; volvió a marcar entrada'
      else 'no marcó la salida; el turno quedó abierto '
        || replace(coalesce(d ->> 'horas', '?'), '.', ',') || ' h'
    end
    when 'sin_entrada' then 'no marcó la entrada del turno ' || coalesce(d ->> 'turno', '')
      || coalesce(' de las ' || to_char((d ->> 'prog_entrada')::timestamp, 'HH24:MI'), '')
      || case when jsonb_array_length(coalesce(d -> 'marcas', '[]'::jsonb)) = 0
              then ' (sin ninguna marca en el turno)' else '' end
    when 'retardo' then 'entró ' || coalesce(d ->> 'minutos', '?') || ' min tarde al turno de las '
      || coalesce(to_char((d ->> 'prog_entrada')::timestamp, 'HH24:MI'), '?')
    else 'incumplimiento del registro biométrico'
  end;
$$;


-- La base sale de lo que guardo el generador (programacion o marca); si no la
-- trae, de la ficha; y si es personal que no conduce y sigue sin base, va a
-- GESTORES (que solo ve Administracion), igual que en pendientes_en_vivo.
-- Cambio la forma del resultado (vence): create or replace no lo permite.
drop function if exists public.kardex_informes_auto_filas(integer);
create or replace function public.kardex_informes_auto_filas(p_ventana integer default 30)
returns table (
  id uuid, fecha_hechos date, fecha_entrega date, created_at timestamptz,
  tipo text, subtipo text, falta_num integer,
  nombre text, cedula text, cargo text, base text, lugar text,
  resumen text, descripcion text, evidencia text, fotos integer,
  gestion_estado text, gestion_nota text, gestion_por text, gestion_en timestamptz,
  proceso_id uuid, confirmados_ventana integer, total_persona integer,
  vence date)
language sql
stable
security definer
set search_path = public
as $$
  select i.id, i.fecha_hechos, i.fecha_entrega, i.created_at,
         i.origen_datos ->> 'tipo', i.origen_datos ->> 'subtipo',
         substring(i.tipo_novedad from '^\s*(\d+)\s*\.')::integer,
         i.empleado_nombre, i.empleado_cedula, i.empleado_cargo,
         coalesce(
           nullif(i.origen_datos ->> 'base', ''),
           (select 'BASE ' || trim(e.base) from public.employees e
             where e.id = i.employee_id and trim(coalesce(e.base, '')) ~ '^[0-9]+$'),
           case when upper(coalesce(i.empleado_cargo, '')) not like '%CONDUCTOR%' then 'GESTORES' end),
         i.lugar_hechos,
         public.kardex_informe_auto_resumen(i.origen_datos),
         i.descripcion_hechos, i.evidencia,
         jsonb_array_length(coalesce(i.origen_datos -> 'fotos', '[]'::jsonb)),
         i.gestion_estado, i.gestion_nota,
         case when i.gestion_por_email = 'biometrico.automatico@kardex.local'
              then 'Automático: nadie lo gestionó en 3 días' else i.gestion_por_email end,
         i.gestion_en,
         coalesce(i.proceso_id, (select p.id from public.kardex_procesos_disciplinarios p
                                  where p.informe_id = i.id limit 1)),
         (select count(*)::integer from public.kardex_informes_disciplinarios x
           where x.origen = 'biometrico' and x.empleado_cedula = i.empleado_cedula
             and x.gestion_estado = 'confirmado' and x.proceso_id is null
             and not exists (select 1 from public.kardex_procesos_disciplinarios p2 where p2.informe_id = x.id)
             and x.fecha_hechos >= (now() at time zone 'America/Bogota')::date - p_ventana),
         (select count(*)::integer from public.kardex_informes_disciplinarios x
           where x.origen = 'biometrico' and x.empleado_cedula = i.empleado_cedula
             and coalesce(x.gestion_estado, '') <> 'justificado'),
         -- El dia en que se confirma solo si nadie lo gestiona (seccion 8).
         case when i.gestion_estado = 'pendiente'
              then (coalesce(i.gestion_en, i.created_at) at time zone 'America/Bogota')::date + 3 end
    from public.kardex_informes_disciplinarios i
   where i.origen = 'biometrico';
$$;

revoke all on function public.kardex_informes_auto_filas(integer) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Abrir el proceso al llegar a 3 confirmados en 30 dias
-- ---------------------------------------------------------------------------
create or replace function public.kardex_informes_auto_abrir_proceso(p_cedula text, p_quien text default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  c_umbral  constant integer := 3;
  c_ventana constant integer := 30;
  c_quien   constant text := 'biometrico.automatico@kardex.local';
  v_hoy date := (now() at time zone 'America/Bogota')::date;
  v_ids uuid[];
  v_ult record;
  e record;
  v_faltas integer[];
  v_falta integer;
  v_lista text;
  v_pruebas text;
  v_id uuid;
begin
  -- Dos confirmaciones al mismo tiempo de la misma persona no pueden abrir
  -- dos procesos.
  perform pg_advisory_xact_lock(hashtext('kardex_pd_auto|' || p_cedula));

  select array_agg(i.id order by i.fecha_hechos, i.created_at)
    into v_ids
    from public.kardex_informes_disciplinarios i
   where i.origen = 'biometrico' and i.empleado_cedula = p_cedula
     and i.gestion_estado = 'confirmado' and i.proceso_id is null
     -- Uno con el que Gestion Humana ya abrio un proceso a mano no vuelve a contar.
     and not exists (select 1 from public.kardex_procesos_disciplinarios p where p.informe_id = i.id)
     and i.fecha_hechos >= v_hoy - c_ventana;

  if coalesce(array_length(v_ids, 1), 0) < c_umbral then
    return null;
  end if;

  select * into v_ult from public.kardex_informes_disciplinarios
   where id = v_ids[array_length(v_ids, 1)];

  -- Los datos del empleado se copian de su ficha de HOY, como hace el
  -- formulario del proceso. A un retirado no se le abre nada: el formulario
  -- tampoco lo deja.
  select emp.* into e from public.employees emp where emp.id = v_ult.employee_id;
  if not found or not coalesce(e.activo, false) then
    return null;
  end if;

  -- Faltas: la del ultimo hecho es la principal; despues las demas.
  select array_agg(n order by (n <> substring(v_ult.tipo_novedad from '^\s*(\d+)')::integer), n)
    into v_faltas
    from (select distinct substring(i.tipo_novedad from '^\s*(\d+)')::integer as n
            from public.kardex_informes_disciplinarios i where i.id = any (v_ids)) x
   where n is not null;
  v_falta := v_faltas[1];

  select string_agg(format('- %s: %s (falta %s).', to_char(i.fecha_hechos, 'DD/MM/YYYY'),
                           public.kardex_informe_auto_resumen(i.origen_datos),
                           substring(i.tipo_novedad from '^\s*(\d+)')), E'\n'
                    order by i.fecha_hechos, i.created_at)
    into v_lista
    from public.kardex_informes_disciplinarios i where i.id = any (v_ids);

  -- La prueba a) es el informe del ultimo hecho (informe_id): el Kardex la
  -- pone sola con sus fotos. Los demas informes van como pruebas de texto.
  select string_agg(format('Informe técnico disciplinario, formato FO-GH-06, generado por el sistema biométrico de asistencia, de los hechos del %s.',
                           to_char(i.fecha_hechos, 'DD/MM/YYYY')), E'\n'
                    order by i.fecha_hechos, i.created_at)
    into v_pruebas
    from public.kardex_informes_disciplinarios i
   where i.id = any (v_ids) and i.id <> v_ult.id;
  v_pruebas := concat_ws(E'\n', v_pruebas,
    'Registros del sistema biométrico de asistencia y programación de turnos de las fechas citadas.');

  perform set_config('kardex.pd_auto_biometrico', 'si', true);

  insert into public.kardex_procesos_disciplinarios
    (employee_id, empleado_cedula, empleado_nombre, empleado_cargo, empleado_area,
     empleado_interno, empleado_ruta,
     fecha_hechos, fecha_conocimiento, motivo, informe_id, pruebas_texto,
     falta, falta_numero, sancion_primera, sancion_segunda, sancion_tercera, sancion_cuarta,
     estado, creado_por_email, origen, origen_datos)
  values
    (e.id, e.cedula, e.nombre, e.cargo, e.area, e.numero_interno, e.ruta,
     v_ult.fecha_hechos, coalesce(v_ult.fecha_entrega, v_ult.created_at::date),
     v_ult.descripcion_hechos
       || format(E'\n\nCon este hecho suma %s incumplimientos del registro en el sistema biométrico de asistencia confirmados en los últimos %s días:\n%s',
                 array_length(v_ids, 1), c_ventana, v_lista),
     v_ult.id, v_pruebas,
     case v_falta
       when 119 then '119. No realizar el registro biométrico o hacerlo en forma indebida'
       when 1 then '1. Retardo injustificado en el inicio de labores'
     end,
     v_falta,
     case v_falta when 119 then 'Suspensión de 2 días' when 1 then 'Llamado de atención por escrito' end,
     case v_falta when 119 then 'Suspensión de 5 días' when 1 then 'Suspensión de 2 días' end,
     case v_falta when 119 then 'Suspensión de 10 días' when 1 then 'Suspensión de 8 días' end,
     'Falta grave y justa causa para dar por terminado el contrato',
     'citacion', c_quien, 'biometrico',
     jsonb_build_object('informes', to_jsonb(v_ids), 'umbral', c_umbral, 'ventana_dias', c_ventana,
                        'decision_propuesta', 'llamado',
                        'abierto_al_confirmar', p_quien,
                        'abierto_en', to_char(now() at time zone 'America/Bogota', 'YYYY-MM-DD"T"HH24:MI')))
  returning id into v_id;

  insert into public.kardex_procesos_disc_faltas (proceso_id, falta_num, orden, creado_por_email)
  select v_id, f.n, f.o - 1, c_quien from unnest(v_faltas) with ordinality f(n, o);

  insert into public.kardex_procesos_disc_normas (proceso_id, articulo, num, orden, creado_por_email)
  select v_id, '108', f.n::text, f.o - 1, c_quien from unnest(v_faltas) with ordinality f(n, o);

  perform set_config('kardex.pd_auto_biometrico', '', true);

  update public.kardex_informes_disciplinarios
     set proceso_id = v_id, updated_at = now()
   where id = any (v_ids);

  return v_id;
end;
$$;

revoke all on function public.kardex_informes_auto_abrir_proceso(text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Lo que llama el biometrico (Administracion) y CombuAsigna (cada base)
-- ---------------------------------------------------------------------------
-- Mismo control que pendientes_en_vivo: la cuenta baseN@ ve solo su base, sin
-- importar lo que pida; Administracion ve todo; nadie mas entra.
create or replace function public.informes_biometrico_quien(out es_base boolean, out base text, out etiqueta text)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_num text;
begin
  if auth.uid() is null then
    raise exception 'Inicie sesión.' using errcode = '42501';
  end if;
  v_num := substring(v_email from '^base\s*([0-9]+)@combuses\.com\.co$');
  if v_num is not null then
    es_base := true; base := 'BASE ' || v_num; etiqueta := 'Base ' || v_num;
    return;
  end if;
  if v_email = 'administrador@combuses.com.co'
     or exists (select 1 from public.perfiles p where p.user_id = auth.uid() and p.activo and p.rol = 'admin') then
    es_base := false; base := null; etiqueta := 'Administración del biométrico';
    return;
  end if;
  raise exception 'Solo Administración y las cuentas de base gestionan los informes.' using errcode = '42501';
end;
$$;

revoke all on function public.informes_biometrico_quien() from public, anon, authenticated;

create or replace function public.informes_biometrico(
  p_base text default null, p_estado text default 'pendiente', p_dias integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  q record;
  v_base text;
  v_estado text := lower(coalesce(nullif(trim(p_estado), ''), 'pendiente'));
  v_dias integer := least(greatest(coalesce(p_dias, 30), 1), 120);
  v_hoy date := (now() at time zone 'America/Bogota')::date;
  v_filas jsonb;
  v_resumen jsonb;
begin
  select * into q from public.informes_biometrico_quien();
  v_base := case when q.es_base then q.base
                 when upper(trim(coalesce(p_base, ''))) = 'GESTORES' then 'GESTORES'
                 else nullif(public.afiliados_base_canonica(nullif(trim(coalesce(p_base, '')), '')), '') end;
  if v_estado not in ('pendiente', 'confirmado', 'justificado', 'todos') then
    raise exception 'Estado no válido.' using errcode = '22023';
  end if;

  with f as (
    select * from public.kardex_informes_auto_filas(30) x
     where (v_base is null or x.base = v_base)
       and (not q.es_base or x.base = q.base)
  )
  select
    coalesce(jsonb_agg(to_jsonb(f) order by f.fecha_hechos desc, f.nombre)
             filter (where (v_estado = 'todos' or f.gestion_estado = v_estado)
                       and (v_estado = 'pendiente' or f.fecha_hechos >= v_hoy - v_dias)), '[]'::jsonb),
    jsonb_build_object(
      'pendientes', count(*) filter (where f.gestion_estado = 'pendiente'),
      'confirmados', count(*) filter (where f.gestion_estado = 'confirmado' and f.fecha_hechos >= v_hoy - v_dias),
      'justificados', count(*) filter (where f.gestion_estado = 'justificado' and f.fecha_hechos >= v_hoy - v_dias),
      'con_proceso', count(distinct f.proceso_id) filter (where f.proceso_id is not null and f.fecha_hechos >= v_hoy - v_dias))
    into v_filas, v_resumen
    from f;

  return jsonb_build_object('ok', true, 'es_base', q.es_base, 'base', coalesce(q.base, v_base),
                            'estado', v_estado, 'dias', v_dias,
                            'umbral', jsonb_build_object('informes', 3, 'dias', 30, 'decision', 'Llamado de atención escrito',
                                                         'auto_dias', 3),
                            'resumen', v_resumen, 'filas', v_filas);
end;
$$;

revoke all on function public.informes_biometrico(text, text, integer) from public, anon;
grant execute on function public.informes_biometrico(text, text, integer) to authenticated;

create or replace function public.informe_biometrico_gestionar(
  p_id uuid, p_accion text, p_nota text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  q record;
  v_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_accion text := lower(trim(coalesce(p_accion, '')));
  v_nota text := nullif(trim(coalesce(p_nota, '')), '');
  f record;
  v_proc uuid;
  v_estado text;
begin
  select * into q from public.informes_biometrico_quien();

  select * into f from public.kardex_informes_auto_filas(30) x where x.id = p_id;
  if not found then
    raise exception 'Ese informe no existe o no es del biométrico.' using errcode = 'P0002';
  end if;
  if q.es_base and f.base is distinct from q.base then
    raise exception 'Ese informe no es de la %.', q.etiqueta using errcode = '42501';
  end if;
  if f.proceso_id is not null then
    raise exception 'Ese informe ya cuenta en un proceso disciplinario: se gestiona en el Kardex.' using errcode = '22023';
  end if;

  if v_accion = 'confirmar' then
    v_estado := 'confirmado';
  elsif v_accion = 'justificar' then
    if v_nota is null or length(v_nota) < 5 then
      raise exception 'Escriba por qué se justifica.' using errcode = '22023';
    end if;
    v_estado := 'justificado';
  elsif v_accion = 'reabrir' then
    v_estado := 'pendiente';
  else
    raise exception 'Acción no válida.' using errcode = '22023';
  end if;

  -- Confirmar o justificar es el visto bueno del papel: apaga el contador de
  -- "sin revisar" del Kardex, para que Gestion Humana no lo vuelva a revisar.
  update public.kardex_informes_disciplinarios
     set gestion_estado = v_estado,
         gestion_nota = case when v_estado = 'pendiente' then null else v_nota end,
         gestion_por_email = v_email,
         gestion_en = now(),
         revisado_en = case when v_estado = 'pendiente' then null else now() end,
         revisado_por_email = case when v_estado = 'pendiente' then null else v_email end,
         revisado_por_nombre = case when v_estado = 'pendiente' then null
                                    else q.etiqueta || ' (en el biométrico)' end,
         updated_at = now()
   where id = p_id and origen = 'biometrico';

  if v_estado = 'confirmado' then
    v_proc := public.kardex_informes_auto_abrir_proceso(f.cedula, v_email);
  end if;

  return jsonb_build_object(
    'ok', true, 'estado', v_estado, 'proceso_abierto', v_proc,
    'confirmados', (select count(*) from public.kardex_informes_disciplinarios x
                     where x.origen = 'biometrico' and x.empleado_cedula = f.cedula
                       and x.gestion_estado = 'confirmado' and x.proceso_id is null
                       and not exists (select 1 from public.kardex_procesos_disciplinarios p where p.informe_id = x.id)
                       and x.fecha_hechos >= (now() at time zone 'America/Bogota')::date - 30));
end;
$$;

revoke all on function public.informe_biometrico_gestionar(uuid, text, text) from public, anon;
grant execute on function public.informe_biometrico_gestionar(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Contador del menu del Kardex: procesos que esperan la citacion
-- ---------------------------------------------------------------------------
-- SECURITY INVOKER a proposito: corre con la RLS de quien pregunta, igual que
-- kardex_informes_disc_sin_revisar. Solo los nacidos en el ERP desde el corte
-- de medicion (los importados no se miden; ver agSeMide).
create or replace function public.kardex_pd_sin_citacion()
returns integer
language sql
stable
as $$
  select count(*)::integer
    from public.kardex_procesos_disciplinarios
   where importado_en is null
     and created_at >= '2026-12-01'
     and estado = 'citacion'
     and fecha_citacion is null;
$$;

revoke all on function public.kardex_pd_sin_citacion() from public, anon;
grant execute on function public.kardex_pd_sin_citacion() to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Si nadie lo gestiona en 3 dias, se confirma solo
-- ---------------------------------------------------------------------------
-- Decidido con el usuario el 2026-12-17: un informe "por gestionar" no cuenta,
-- y si una base no entra a revisarlos nunca se llegaria a los 3. Los 3 dias
-- (calendario: el transporte trabaja todos los dias) corren desde que se creo
-- o desde que alguien lo reabrio (gestion_en). revisado_* NO se toca: en el
-- Kardex queda "sin revisar" y Gestion Humana lo ve.
--
-- p_simular = solo cuenta. p_hoy = para probar otro dia.
create or replace function public.kardex_informes_auto_confirmar_vencidos(
  p_simular boolean default false, p_hoy date default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c_dias  constant integer := 3;
  c_quien constant text := 'biometrico.automatico@kardex.local';
  v_hoy date := coalesce(p_hoy, (now() at time zone 'America/Bogota')::date);
  v_ids uuid[];
  v_ced text;
  v_p uuid;
  v_procesos jsonb := '[]'::jsonb;
begin
  select array_agg(i.id order by i.fecha_hechos)
    into v_ids
    from public.kardex_informes_disciplinarios i
   where i.origen = 'biometrico' and i.gestion_estado = 'pendiente'
     and i.proceso_id is null
     and not exists (select 1 from public.kardex_procesos_disciplinarios p where p.informe_id = i.id)
     and (coalesce(i.gestion_en, i.created_at) at time zone 'America/Bogota')::date + c_dias <= v_hoy;

  if p_simular or v_ids is null then
    return jsonb_build_object('ok', true, 'simulado', p_simular, 'hoy', v_hoy,
                              'confirmados', coalesce(array_length(v_ids, 1), 0), 'procesos', v_procesos);
  end if;

  update public.kardex_informes_disciplinarios
     set gestion_estado = 'confirmado',
         gestion_nota = format('Confirmado automáticamente: nadie lo confirmó ni lo justificó en %s días.', c_dias),
         gestion_por_email = c_quien,
         gestion_en = now(),
         updated_at = now()
   where id = any (v_ids) and gestion_estado = 'pendiente';

  for v_ced in
    select distinct empleado_cedula from public.kardex_informes_disciplinarios where id = any (v_ids)
  loop
    v_p := public.kardex_informes_auto_abrir_proceso(v_ced, c_quien);
    if v_p is not null then
      v_procesos := v_procesos || to_jsonb(v_p);
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'simulado', false, 'hoy', v_hoy,
                            'confirmados', array_length(v_ids, 1), 'procesos', v_procesos);
end;
$$;

revoke all on function public.kardex_informes_auto_confirmar_vencidos(boolean, date) from public, anon, authenticated;

-- 07:10 de Colombia, despues del generador (07:00).
-- APAGAR: select cron.unschedule('kardex-informes-auto-confirmar');
do $$
begin
  if exists (select 1 from cron.job where jobname = 'kardex-informes-auto-confirmar') then
    perform cron.unschedule('kardex-informes-auto-confirmar');
  end if;
end $$;

select cron.schedule('kardex-informes-auto-confirmar', '10 12 * * *', $cron$
DO $lock$
BEGIN
  IF pg_try_advisory_xact_lock(778019) THEN
    PERFORM public.kardex_informes_auto_confirmar_vencidos(false);
  END IF;
END
$lock$;
$cron$);

commit;

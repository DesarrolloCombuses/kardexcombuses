-- ============================================================================
-- Kardex / ERP Combuses -- Informes disciplinarios AUTOMATICOS desde el
-- biometrico de asistencia (2026-12-17)
--
-- QUE RESUELVE
-- Hasta hoy, que un conductor no marcara la salida o no marcara la entrada de
-- su turno solo se volvia informe si un supervisor lo notaba y llenaba el
-- FO-GH-06 a mano. El biometrico (mismo proyecto de Supabase) ya sabe cada
-- dia quien estaba programado, a que hora y que marco: aca se cruza eso y,
-- cada manana, se crean solos los informes del dia anterior en
-- kardex_informes_disciplinarios, en estado SIN REVISAR. Seguridad y Salud en
-- el Trabajo (SST) los revisa en el modulo y decide si abre proceso o los
-- descarta: el informe no es una sancion, es el reporte de un hecho.
--
-- CASOS (decididos con el usuario el 2026-12-17)
--   sin_salida  -> falta 119 (no realizar el registro biometrico). La jornada
--                  no se cerro con una marca de salida del propio colaborador:
--                  * cierre declarado hecho mas de 2 h despues de la hora que
--                    declaro (los de minutos despues son gente que si marco a
--                    tiempo pero la app le pidio declarar: no cuentan), o con
--                    una jornada de 16 h o mas (agregado el mismo 17-dic con
--                    Novedades del biometrico: desde ese dia la app no deja
--                    marcar SALIDA en un turno de mas de 16 h y la pide
--                    declarada);
--                  * la salida quedo 16 h o mas despues de la entrada;
--                  * la siguiente marca es otra entrada;
--                  * sigue abierta 16 h o mas.
--                  Aplica a todos (conductores, gestores y demas).
--   sin_entrada -> falta 119. Conductor programado (no DISPONIBLE, sin
--                  novedad ese dia) sin marca de entrada entre 6 h antes del
--                  turno y la hora de salida programada. Si no tiene NINGUNA
--                  marca alrededor del turno el texto lo dice, porque entonces
--                  puede ser inasistencia (falta 4) y eso lo decide SST.
--   retardo     -> falta 1 (retardo injustificado). Entrada mas de 15 min
--                  despues de la hora programada.
--
-- LO QUE NO CUENTA
--   * Marcas registradas por el administrador con origen 'manual': son las
--     marcas perdidas por caida de internet que se suben a mano. No son culpa
--     de la persona.
--   * Conductores con novedad del dia (descanso, vacaciones, incapacidad,
--     permiso, calamidad...) y los DISPONIBLES: de 49 disponibles del 1 al 16
--     de diciembre solo 13 marcaron, porque estan a la orden y no siempre los
--     llaman.
--   * Personas que no estan activas en employees: el informe necesita la
--     ficha. Se cuentan en la respuesta (sin_kardex) para que no se pierdan
--     en silencio.
--   * Hechos anteriores al corte (2026-12-17): "de aqui en adelante". Lo de
--     antes ya estaria fuera del plazo del art. 106 del RIT.
--
-- EVIDENCIA Y CONEXION CON EL MODULO (ajustado el 2026-12-17, misma fecha)
--   * Los hechos van limpios porque pasan a la citacion; observaciones vacio
--     porque se imprime en la hoja que firma el trabajador (ver seccion 4).
--   * Las fotos de las marcas se COPIAN al bucket de los informes (seccion 3):
--     la purga del biometrico borra el original a los 15-25 dias.
--   * kardex_informes_auto_registro guarda cada hecho ya informado: borrar un
--     informe improcedente no lo hace renacer.
--   * Al trabajador NO se le avisa: marcar es obligacion del Reglamento
--     Interno de Trabajo (decision del usuario).
--
-- CUANDO
-- Todos los dias a las 07:00 de Colombia, mirando los ultimos 5 dias (no solo
-- ayer): un cierre declarado se hace el dia que la persona vuelve, que puede
-- ser dos o tres dias despues, y un turno que a las 07:00 lleva 11 h abierto
-- todavia no cuenta. Cada caso tiene una clave unica (origen_clave), asi que
-- revisar varias veces el mismo dia no duplica nada.
--
-- Se puede volver a correr: add column if not exists, create or replace, y el
-- cron se desagenda antes de agendarse.
--
-- APAGAR:  select cron.unschedule('kardex-informes-auto-biometrico');
-- PROBAR SIN CREAR NADA (por ejemplo, la semana del 10 al 16 de diciembre):
--   select public.kardex_informes_auto_biometrico(true, '2026-12-17 07:00', '2026-12-10');
-- GENERAR EL DE UNA PERSONA (sirve tambien antes del corte):
--   select public.kardex_informes_auto_biometrico(false, null, '2026-12-16', '<cedula>');
-- GENERAR SOLO UN CASO (lo usa la aprobacion de Novedades del biometrico):
--   select public.kardex_informes_auto_biometrico(false, null, '2026-12-16', '<cedula>', 'sin_salida|<id entrada>');
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. De donde salio el informe
-- ---------------------------------------------------------------------------
-- origen nulo = lo lleno una persona en el formulario, como siempre.
alter table public.kardex_informes_disciplinarios
  add column if not exists origen text,
  add column if not exists origen_clave text,
  add column if not exists origen_datos jsonb;

comment on column public.kardex_informes_disciplinarios.origen is
  'Nulo = diligenciado a mano. ''biometrico'' = generado por kardex_informes_auto_biometrico().';
comment on column public.kardex_informes_disciplinarios.origen_clave is
  'Clave del hecho que genero el informe automatico; unica, para no duplicarlo.';
comment on column public.kardex_informes_disciplinarios.origen_datos is
  'Datos crudos del hecho (marcas, programacion) tal como estaban al generarlo.';

create unique index if not exists uq_informes_disc_origen_clave
  on public.kardex_informes_disciplinarios (origen_clave)
  where origen_clave is not null;

-- El registro de hechos ya convertidos en informe. Es la llave contra
-- duplicados y NO tiene llave foranea al informe a proposito: si SST borra un
-- informe por improcedente, la fila de aca se queda y el hecho no se vuelve a
-- crear en la corrida del dia siguiente (la ventana mira 5 dias atras).
create table if not exists public.kardex_informes_auto_registro (
  clave text primary key,
  informe_id uuid,
  tipo text not null,
  dni text not null,
  fecha_hechos date not null,
  creado_en timestamptz not null default now()
);

alter table public.kardex_informes_auto_registro enable row level security;
revoke all on public.kardex_informes_auto_registro from anon, authenticated;

insert into public.kardex_informes_auto_registro (clave, informe_id, tipo, dni, fecha_hechos, creado_en)
select i.origen_clave, i.id, coalesce(i.origen_datos ->> 'tipo', split_part(i.origen_clave, '|', 1)),
       i.empleado_cedula, i.fecha_hechos, i.created_at
  from public.kardex_informes_disciplinarios i
 where i.origen_clave is not null
on conflict (clave) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Deteccion: que hechos hay entre dos fechas, vistos desde un momento
-- ---------------------------------------------------------------------------
-- p_ahora es hora local de Colombia (sin zona), igual que asistencias y
-- programacion_turnos. Las marcas creadas despues de p_ahora no se ven, para
-- que una simulacion de un dia pasado diga lo que se habria visto ese dia.
create or replace function public.kardex_informes_auto_biometrico_casos(
  p_desde date, p_hasta date, p_ahora timestamp)
returns table (clave text, tipo text, dni text, fecha_hechos date, datos jsonb)
language sql
stable
security definer
set search_path = public
as $$
  with
  visibles as (
    select a.*, (a.fecha + a.hora) as ts
      from public.asistencias a
     where a.fecha between p_desde - 1 and p_ahora::date + 1
       and a.created_at <= (p_ahora at time zone 'America/Bogota')
  ),
  -- Turnos programados ya terminados
  prog as (
    select pt.fecha, pt.dni, pt.turno, pt.entrada_ts, pt.salida_ts,
           nullif(trim(pt.vehiculo), '') as bus,
           nullif(upper(trim(coalesce(pt.puesto, ''))), '') as puesto,
           public.afiliados_base_canonica(pt.base) as base,
           c.id as cid
      from public.programacion_turnos pt
      left join public.colaboradores c on c.dni = pt.dni
     where pt.fecha between p_desde and p_hasta
       and pt.dni is not null
       and pt.entrada_ts is not null
       and coalesce(pt.salida_ts, pt.entrada_ts + interval '10 hours') <= p_ahora
       and upper(coalesce(pt.puesto, '')) <> 'DISPONIBLE'
       and not exists (
         select 1 from public.novedades n
          where n.fecha = pt.fecha
            and upper(trim(n.estado)) not in ('DISPONIBLE', 'PENDIENTE')
            and public.normalizar_nombre_tokens(n.nombre)
                = public.normalizar_nombre_tokens(pt.nombre_programacion))
  ),
  prog_m as (
    select p.*, e.id as ent_id, e.ts as ent_ts, e.origen as ent_origen
      from prog p
      left join lateral (
        select v.id, v.ts, v.origen
          from visibles v
         where v.colaborador_id = p.cid and v.sentido = 'entrada'
           and v.ts between p.entrada_ts - interval '6 hours'
                        and coalesce(p.salida_ts, p.entrada_ts + interval '10 hours')
         order by abs(extract(epoch from (v.ts - p.entrada_ts)))
         limit 1
      ) e on true
  ),
  -- Jornadas (cada entrada) y lo que vino despues
  jornadas as (
    select v.id, v.colaborador_id, v.ts, v.fecha, v.base_operativa, v.punto_operativo,
           nullif(trim(v.vehiculo_reporte), '') as bus,
           s.id as sig_id, s.sentido as sig_sentido, s.origen as sig_origen, s.ts as sig_ts
      from visibles v
      left join lateral (
        select x.id, x.sentido, x.origen, x.ts
          from visibles x
         where x.colaborador_id = v.colaborador_id
           and (x.ts > v.ts or (x.ts = v.ts and x.created_at > v.created_at))
         order by x.ts, x.created_at
         limit 1
      ) s on true
     where v.sentido = 'entrada' and v.fecha between p_desde and p_hasta
  ),
  sin_salida as (
    select j.*, c.dni, ct.created_at as cierre_en, ct.motivo as cierre_motivo,
           ct.declarado_nombre as cierre_por,
           case
             when j.sig_id is null then 'abierto'
             when j.sig_sentido = 'entrada' then 'entrada_sin_salida'
             when j.sig_origen = 'cierre_declarado' then 'cierre_declarado'
             else 'salida_tardia'
           end as subtipo
      from jornadas j
      join public.colaboradores c on c.id = j.colaborador_id
      left join public.cierres_turno ct on ct.salida_id = j.sig_id
     where (j.sig_id is null and p_ahora - j.ts >= interval '16 hours')
        or (j.sig_sentido = 'entrada')
        or (j.sig_sentido = 'salida' and j.sig_origen = 'cierre_declarado'
            and (coalesce(ct.created_at, (select a.created_at from public.asistencias a where a.id = j.sig_id))
                   > ((j.sig_ts + interval '2 hours') at time zone 'America/Bogota')
                 -- 17-dic: declarado a tiempo pero con mas de 16 h tampoco es una salida
                 -- marcada (con una salida normal seria 'salida_tardia').
                 or j.sig_ts - j.ts >= interval '16 hours'))
        or (j.sig_sentido = 'salida' and j.sig_origen not in ('cierre_declarado', 'manual')
            and j.sig_ts - j.ts >= interval '16 hours')
  ),
  -- Marcas alrededor de un turno sin entrada, para el texto
  cercanas as (
    select pm.dni, pm.entrada_ts,
           coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'sentido', v.sentido,
                                                 'ts', to_char(v.ts, 'YYYY-MM-DD"T"HH24:MI'),
                                                 'origen', v.origen)
                              order by v.ts) filter (where v.id is not null), '[]'::jsonb) as marcas
      from prog_m pm
      left join visibles v
        on v.colaborador_id = pm.cid
       and v.ts between pm.entrada_ts - interval '6 hours'
                    and coalesce(pm.salida_ts, pm.entrada_ts + interval '10 hours') + interval '6 hours'
     where pm.ent_id is null
     group by pm.dni, pm.entrada_ts
  )
  select 'sin_entrada|' || pm.dni || '|' || to_char(pm.entrada_ts, 'YYYY-MM-DD"T"HH24:MI'),
         'sin_entrada', pm.dni, pm.fecha,
         jsonb_build_object(
           'turno', pm.turno, 'bus', pm.bus, 'puesto', pm.puesto, 'base', pm.base,
           'prog_entrada', to_char(pm.entrada_ts, 'YYYY-MM-DD"T"HH24:MI'),
           'prog_salida', to_char(pm.salida_ts, 'YYYY-MM-DD"T"HH24:MI'),
           'marcas', ce.marcas)
    from prog_m pm
    join cercanas ce on ce.dni = pm.dni and ce.entrada_ts = pm.entrada_ts
   where pm.ent_id is null
  union all
  select 'retardo|' || pm.ent_id, 'retardo', pm.dni, pm.fecha,
         jsonb_build_object(
           'turno', pm.turno, 'bus', pm.bus, 'puesto', pm.puesto, 'base', pm.base,
           'prog_entrada', to_char(pm.entrada_ts, 'YYYY-MM-DD"T"HH24:MI'),
           'prog_salida', to_char(pm.salida_ts, 'YYYY-MM-DD"T"HH24:MI'),
           'entrada_id', pm.ent_id,
           'entrada', to_char(pm.ent_ts, 'YYYY-MM-DD"T"HH24:MI'),
           'minutos', floor(extract(epoch from (pm.ent_ts - pm.entrada_ts)) / 60)::integer)
    from prog_m pm
   where pm.ent_id is not null
     and coalesce(pm.ent_origen, '') <> 'manual'
     and pm.ent_ts > pm.entrada_ts + interval '15 minutes'
  union all
  select 'sin_salida|' || ss.id, 'sin_salida', ss.dni, ss.fecha,
         jsonb_build_object(
           'subtipo', ss.subtipo,
           'entrada_id', ss.id,
           'entrada', to_char(ss.ts, 'YYYY-MM-DD"T"HH24:MI'),
           'base', nullif(public.afiliados_base_canonica(ss.base_operativa), ''),
           'punto', nullif(upper(trim(coalesce(ss.punto_operativo, ''))), ''),
           'bus', ss.bus,
           'siguiente_id', ss.sig_id,
           'siguiente', to_char(ss.sig_ts, 'YYYY-MM-DD"T"HH24:MI'),
           'horas', round(extract(epoch from (coalesce(ss.sig_ts, p_ahora) - ss.ts)) / 3600.0, 1),
           'cierre_en', to_char(ss.cierre_en at time zone 'America/Bogota', 'YYYY-MM-DD"T"HH24:MI'),
           'cierre_motivo', ss.cierre_motivo,
           'cierre_por', ss.cierre_por,
           'visto', to_char(p_ahora, 'YYYY-MM-DD"T"HH24:MI'))
    from sin_salida ss;
$$;

revoke all on function public.kardex_informes_auto_biometrico_casos(date, date, timestamp)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Copiar una foto del biometrico al bucket de los informes
-- ---------------------------------------------------------------------------
-- La purga diaria del biometrico (purgar_fotos_vencidas) borra cada foto a
-- los 15-25 dias, y un proceso disciplinario dura mas que eso. Por eso la
-- foto no se ENLAZA: se COPIA a informes-disciplinarios/<employee_id>/, que
-- es donde el Kardex guarda la evidencia que se sube a mano. Asi el detalle,
-- el PDF del FO-GH-06 y la citacion la encuentran sin saber que existe el
-- biometrico, y el original se puede purgar tranquilo.
--
-- Va por la API de Storage (pg_net, asincrono) con la service_role key de
-- Vault, igual que la purga. pg_net despacha la peticion al confirmar la
-- transaccion: si la transaccion se deshace, no se copia nada.
create or replace function public.kardex_informes_auto_copiar_foto(
  p_origen text, p_destino text, p_key text)
returns bigint
language sql
security definer
set search_path = public
as $$
  select net.http_post(
    url := 'https://cbplebkmxrkaafqdhiyi.supabase.co/storage/v1/object/copy',
    headers := jsonb_build_object('Authorization', 'Bearer ' || p_key,
                                  'Content-Type', 'application/json'),
    body := jsonb_build_object('bucketId', 'asistencia-fotos', 'sourceKey', p_origen,
                               'destinationBucket', 'informes-disciplinarios',
                               'destinationKey', p_destino));
$$;

revoke all on function public.kardex_informes_auto_copiar_foto(text, text, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Crear los informes (o simular)
-- ---------------------------------------------------------------------------
-- p_simular = true: no escribe nada, devuelve lo que crearia con el texto.
-- p_desde: en real, antes del corte solo se acepta junto con p_dni.
-- p_dni: limita la corrida a una persona. Es el camino para generar a mano el
--   informe de un caso puntual anterior al corte (asi se hizo el primero, el
--   17-dic, con una salida sin marcar del 16), sin abrir la puerta a crear
--   de golpe todo lo de antes.
-- p_clave: limita la corrida a UN caso ('sin_salida|<id de la entrada>'). Lo
--   usa la aprobacion de Novedades del biometrico (novedad_biometrico_aprobar,
--   migracion 20261217140000 del biometrico): hace solo el informe de esa
--   novedad, aunque la entrada sea de hoy o de antes del corte, y nada mas de
--   esa persona.
--
-- COMO SE CONECTA CON EL RESTO DEL MODULO DISCIPLINARIO (revisado el
-- 2026-12-17 contra js/views/informes-disciplinarios.js,
-- procesos-disciplinarios.js, empleados.js y js/datos-citacion.js):
--   * descripcion_hechos lleva SOLO los hechos. Al abrir el proceso desde el
--     informe, ese texto pasa tal cual al motivo, que es el cuerpo de la
--     citacion: nada de "informe generado automaticamente" ni de la falta
--     (la falta viaja aparte, por tipo_novedad, y marca los numerales).
--   * observaciones queda VACIO: el FO-GH-06 lo imprime en la hoja que firma
--     el trabajador. Las instrucciones para quien revisa las pinta el modulo
--     en pantalla, leyendo origen/origen_datos, y no salen en el papel.
--   * fecha_entrega = dia en que se genera. La citacion la usa como fecha en
--     que "se entero la empresa" (plazo de 4 dias habiles del art. 106).
--   * tipo_novedad va como "N. texto" del catalogo: pdFaltaDeTipoNovedad()
--     saca el numero y el proceso arranca con la falta y su escala.
--   * La evidencia lista las marcas alrededor de los hechos y adjunta las
--     fotos (seccion 3), que el PDF incrusta.
--   * El hecho queda en kardex_informes_auto_registro: si SST borra el
--     informe por improcedente, no vuelve a aparecer al dia siguiente.
drop function if exists public.kardex_informes_auto_biometrico(boolean, timestamp, date);
drop function if exists public.kardex_informes_auto_biometrico(boolean, timestamp, date, text);

create or replace function public.kardex_informes_auto_biometrico(
  p_simular boolean default false,
  p_ahora timestamp default null,
  p_desde date default null,
  p_dni text default null,
  p_clave text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c_corte constant date := date '2026-12-17';      -- "de aqui en adelante"
  c_dias  constant integer := 5;                    -- cuantos dias atras se revisan
  c_f119  constant text := '119. No realizar el registro biométrico o hacerlo en forma indebida';
  c_f1    constant text := '1. Retardo injustificado en el inicio de labores';
  c_quien constant text := 'biometrico.automatico@kardex.local';
  -- En minuscula y con articulo a proposito: el Kardex lo pone a mitad de
  -- frase ("Registrado por ...", y en la citacion "reportados por ...").
  c_quien_nombre constant text := 'el sistema biométrico de asistencia';
  v_ahora timestamp := coalesce(p_ahora, now() at time zone 'America/Bogota');
  v_hasta date := v_ahora::date - 1;
  v_desde date;
  r record;
  e record;
  d jsonb;
  f jsonb;
  v_cid uuid;
  v_ids uuid[];
  v_ini timestamp;
  v_fin timestamp;
  v_quien text;
  v_turno text;
  v_hecho text;
  v_desc text;
  v_evid text;
  v_lugar text;
  v_marcas text;
  v_fotos jsonb;
  v_key text;
  v_creados integer := 0;
  v_existian integer := 0;
  v_fotos_pedidas integer := 0;
  v_reintentos integer := 0;
  v_sin_kardex text[] := '{}';
  v_lista jsonb := '[]'::jsonb;
  v_id uuid;
begin
  if p_desde is not null and p_desde < c_corte and not p_simular and p_dni is null and p_clave is null then
    raise exception 'Antes del % solo se puede simular, o generar el de una persona (p_dni).', to_char(c_corte, 'DD/MM/YYYY')
      using errcode = '22023';
  end if;
  v_desde := coalesce(p_desde, greatest(c_corte, v_ahora::date - c_dias));
  -- Un caso puntual puede ser de hoy (la novedad se aprueba antes de la corrida de
  -- mañana): filtrado por su clave no arrastra nada mas.
  if p_clave is not null then
    v_hasta := v_ahora::date;
  end if;

  if not p_simular then
    select decrypted_secret into v_key
      from vault.decrypted_secrets where name = 'service_role_key' limit 1;

    -- Fotos pedidas en corridas anteriores que no llegaron al bucket (pg_net
    -- no reintenta solo). Se vuelven a pedir mientras el original exista.
    if v_key is not null then
      for f in
        select x.foto
          from public.kardex_informes_disciplinarios i
         cross join lateral jsonb_array_elements(coalesce(i.origen_datos -> 'fotos', '[]'::jsonb)) x(foto)
         where i.origen = 'biometrico'
           and i.created_at between now() - interval '5 days' and now() - interval '5 minutes'
           and not exists (select 1 from storage.objects o
                            where o.bucket_id = 'informes-disciplinarios' and o.name = x.foto ->> 'destino')
           and exists (select 1 from storage.objects o
                        where o.bucket_id = 'asistencia-fotos' and o.name = x.foto ->> 'origen')
      loop
        perform public.kardex_informes_auto_copiar_foto(f ->> 'origen', f ->> 'destino', v_key);
        v_reintentos := v_reintentos + 1;
      end loop;
    end if;
  end if;

  if v_desde > v_hasta then
    return jsonb_build_object('ok', true, 'simulado', p_simular, 'desde', v_desde,
                              'hasta', v_hasta, 'creados', 0, 'fotos_reintentadas', v_reintentos,
                              'nota', 'Nada que revisar todavía.');
  end if;

  for r in
    select * from public.kardex_informes_auto_biometrico_casos(v_desde, v_hasta, v_ahora) x
     where (p_dni is null or x.dni = regexp_replace(p_dni, '[^0-9]', '', 'g'))
       and (p_clave is null or x.clave = p_clave)
     order by x.fecha_hechos, x.tipo, x.dni
  loop
    d := r.datos;

    -- El registro manda, no la tabla de informes: un informe borrado por
    -- improcedente deja su clave aca y el hecho no se vuelve a crear.
    if exists (select 1 from public.kardex_informes_auto_registro g where g.clave = r.clave)
       or exists (select 1 from public.kardex_informes_disciplinarios i where i.origen_clave = r.clave) then
      v_existian := v_existian + 1;
      continue;
    end if;

    select emp.id, emp.nombre, emp.cedula, emp.area, emp.cargo
      into e
      from public.employees emp
     where emp.activo
       and regexp_replace(coalesce(emp.cedula, ''), '[^0-9]', '', 'g') = r.dni
     order by emp.created_at desc
     limit 1;
    if not found then
      v_sin_kardex := array_append(v_sin_kardex, r.dni);
      continue;
    end if;

    select c.id into v_cid from public.colaboradores c where c.dni = r.dni limit 1;

    -- Redaccion neutra a proposito: la ficha no dice si es hombre o mujer, y
    -- "El colaborador" delante del nombre de una mujer, en un documento que
    -- se firma, no deberia salir.
    v_quien := format('%s, con cédula de ciudadanía No. %s%s',
                      upper(e.nombre), e.cedula,
                      coalesce(', cargo ' || lower(nullif(trim(e.cargo), '')), ''));

    -- ---- Hechos -----------------------------------------------------------
    if r.tipo in ('sin_entrada', 'retardo') then
      v_ini := (d ->> 'prog_entrada')::timestamp;
      v_fin := coalesce((d ->> 'prog_salida')::timestamp, v_ini + interval '10 hours');
      v_turno := format('tenía programado el turno %s del día %s, de %s a %s horas%s%s%s',
                        d ->> 'turno', to_char(r.fecha_hechos, 'DD/MM/YYYY'),
                        to_char(v_ini, 'HH24:MI'),
                        coalesce(to_char((d ->> 'prog_salida')::timestamp, 'HH24:MI'), '—'),
                        coalesce(', en el vehículo ' || (d ->> 'bus'), ''),
                        coalesce(', punto ' || (d ->> 'puesto'), ''),
                        coalesce(' (' || (d ->> 'base') || ')', ''));
      v_lugar := concat_ws(' · ', d ->> 'base', d ->> 'puesto');
    else
      v_ini := (d ->> 'entrada')::timestamp;
      v_fin := coalesce((d ->> 'siguiente')::timestamp, v_ahora);
      v_lugar := concat_ws(' · ', d ->> 'base', d ->> 'punto');
    end if;

    if r.tipo = 'sin_entrada' then
      if jsonb_array_length(d -> 'marcas') = 0 then
        v_hecho := format(
          'El sistema biométrico de asistencia no tiene registrada la marca de entrada de ese turno, ni ninguna otra marca entre las %s del %s y las %s del %s.',
          to_char(v_ini - interval '6 hours', 'HH24:MI'), to_char(v_ini - interval '6 hours', 'DD/MM/YYYY'),
          to_char(v_fin + interval '6 hours', 'HH24:MI'), to_char(v_fin + interval '6 hours', 'DD/MM/YYYY'));
      else
        select string_agg(format('%s del %s a las %s', m ->> 'sentido',
                                 to_char((m ->> 'ts')::timestamp, 'DD/MM/YYYY'),
                                 to_char((m ->> 'ts')::timestamp, 'HH24:MI')), '; ')
          into v_marcas
          from jsonb_array_elements(d -> 'marcas') m;
        v_hecho := format(
          'El sistema biométrico de asistencia no tiene registrada la marca de entrada de ese turno. '
          || 'Las marcas registradas más cercanas al turno son: %s.', v_marcas);
      end if;
      v_desc := format(E'%s, %s.\n\n%s', v_quien, v_turno, v_hecho);

    elsif r.tipo = 'retardo' then
      v_desc := format(E'%s, %s.\n\nEl sistema biométrico de asistencia registra su marca de entrada a las %s del %s, es decir, %s minutos después de la hora programada de inicio de labores.',
                       v_quien, v_turno,
                       to_char((d ->> 'entrada')::timestamp, 'HH24:MI'),
                       to_char((d ->> 'entrada')::timestamp, 'DD/MM/YYYY'),
                       d ->> 'minutos');

    else  -- sin_salida
      v_hecho := case d ->> 'subtipo'
        when 'cierre_declarado' then format(
          'No marcó la salida al terminar la jornada. El turno se cerró el %s a las %s mediante un cierre declarado%s, en el que se indicó como hora de salida las %s del %s y como motivo: «%s».',
          to_char((d ->> 'cierre_en')::timestamp, 'DD/MM/YYYY'),
          to_char((d ->> 'cierre_en')::timestamp, 'HH24:MI'),
          coalesce(' registrado por ' || nullif(trim(d ->> 'cierre_por'), ''), ''),
          to_char((d ->> 'siguiente')::timestamp, 'HH24:MI'),
          to_char((d ->> 'siguiente')::timestamp, 'DD/MM/YYYY'),
          coalesce(nullif(trim(d ->> 'cierre_motivo'), ''), 'sin motivo'))
        when 'salida_tardia' then format(
          'La siguiente marca de salida quedó registrada el %s a las %s, %s horas después de la entrada, lo que indica que la salida no se marcó al terminar la jornada.',
          to_char((d ->> 'siguiente')::timestamp, 'DD/MM/YYYY'),
          to_char((d ->> 'siguiente')::timestamp, 'HH24:MI'),
          replace(d ->> 'horas', '.', ','))
        when 'entrada_sin_salida' then format(
          'No registró la salida de esa jornada: la siguiente marca es una nueva entrada, el %s a las %s.',
          to_char((d ->> 'siguiente')::timestamp, 'DD/MM/YYYY'),
          to_char((d ->> 'siguiente')::timestamp, 'HH24:MI'))
        else format(
          'Al %s a las %s, cuando se generó este informe, no había marcado la salida: el turno llevaba %s horas abierto.',
          to_char(v_ahora, 'DD/MM/YYYY'), to_char(v_ahora, 'HH24:MI'),
          replace(d ->> 'horas', '.', ','))
      end;
      v_desc := format(E'%s, registró en el sistema biométrico de asistencia su marca de entrada el día %s a las %s horas%s%s.\n\n%s',
                       v_quien,
                       to_char(v_ini, 'DD/MM/YYYY'), to_char(v_ini, 'HH24:MI'),
                       coalesce(', en el vehículo ' || (d ->> 'bus'), ''),
                       coalesce(' (' || nullif(concat_ws(', ', d ->> 'base', d ->> 'punto'), '') || ')', ''),
                       v_hecho);
    end if;

    -- ---- Evidencia: las marcas alrededor de los hechos ----------------------
    -- Desde 12 h antes hasta 6 h despues: alcanza para ver la jornada anterior
    -- (si la persona suele marcar bien, se nota) sin volverse una sabana.
    select string_agg(format('- %s a las %s: %s%s%s',
                             to_char(m.ts, 'DD/MM/YYYY'), to_char(m.ts, 'HH24:MI'), m.sentido,
                             case m.origen
                               when 'movil' then ', desde el celular'
                               when 'admin_form' then ', en el equipo de la base'
                               when 'web' then ', desde la página web'
                               when 'manual' then ', registrada por el administrador'
                               when 'cierre_declarado' then ', cierre declarado el '
                                    || to_char(m.creada, 'DD/MM/YYYY') || ' a las ' || to_char(m.creada, 'HH24:MI')
                               else '' end,
                             coalesce(' (' || nullif(concat_ws(', ', m.base,
                                        case when m.bus is not null then 'bus ' || m.bus end), '') || ')', '')),
                      E'\n' order by m.ts)
      into v_marcas
      from (select (a.fecha + a.hora) as ts, a.sentido, a.origen,
                   a.created_at at time zone 'America/Bogota' as creada,
                   nullif(public.afiliados_base_canonica(a.base_operativa), '') as base,
                   nullif(trim(a.vehiculo_reporte), '') as bus
              from public.asistencias a
             where a.colaborador_id = v_cid
               and a.fecha between (v_ini - interval '12 hours')::date and (v_fin + interval '6 hours')::date
               and (a.fecha + a.hora) between v_ini - interval '12 hours' and v_fin + interval '6 hours'
               and a.created_at <= (v_ahora at time zone 'America/Bogota')
             order by a.fecha, a.hora
             limit 12) m;

    -- Fotos: las de las marcas que prueban el hecho, maximo tres.
    v_ids := case r.tipo
      when 'sin_salida' then array[(d ->> 'entrada_id')::uuid, (d ->> 'siguiente_id')::uuid]
      when 'retardo' then array[(d ->> 'entrada_id')::uuid]
      else array(select (m ->> 'id')::uuid from jsonb_array_elements(d -> 'marcas') m limit 3)
    end;
    select coalesce(jsonb_agg(jsonb_build_object(
             'asistencia_id', a.id,
             'origen', a.foto_path,
             'destino', e.id::text || '/biometrico-' || a.id::text || '.' || a.ext,
             'nombre', 'Biométrico - ' || a.sentido || ' ' || to_char(a.ts, 'DD-MM-YYYY HH24.MI') || '.' || a.ext)
             order by a.ts), '[]'::jsonb)
      into v_fotos
      from (select x.id, x.sentido, x.foto_path, (x.fecha + x.hora) as ts,
                   lower(coalesce(substring(x.foto_path from '\.([A-Za-z0-9]+)$'), 'jpg')) as ext
              from public.asistencias x
             where x.id = any (v_ids) and x.foto_path is not null
             order by x.fecha, x.hora
             limit 3) a;

    v_evid := 'Registros del sistema biométrico de asistencia de Combuses: cada marca guarda la hora, una fotografía y la ubicación del equipo.'
      || case when r.tipo <> 'sin_salida' then
           format(E'\n\nProgramación de turnos del %s: turno %s, de %s a %s horas%s%s%s.',
                  to_char(r.fecha_hechos, 'DD/MM/YYYY'), d ->> 'turno',
                  to_char(v_ini, 'HH24:MI'),
                  coalesce(to_char((d ->> 'prog_salida')::timestamp, 'HH24:MI'), '—'),
                  coalesce(', vehículo ' || (d ->> 'bus'), ''),
                  coalesce(', punto ' || (d ->> 'puesto'), ''),
                  coalesce(' (' || (d ->> 'base') || ')', ''))
         else '' end
      || E'\n\nMarcas registradas alrededor de los hechos:\n'
      || coalesce(v_marcas, format('- Ninguna entre el %s a las %s y el %s a las %s.',
                                   to_char(v_ini - interval '12 hours', 'DD/MM/YYYY'), to_char(v_ini - interval '12 hours', 'HH24:MI'),
                                   to_char(v_fin + interval '6 hours', 'DD/MM/YYYY'), to_char(v_fin + interval '6 hours', 'HH24:MI')))
      || case jsonb_array_length(v_fotos)
           when 0 then ''
           when 1 then E'\n\nSe adjunta la fotografía que tomó el biométrico al marcar.'
           else format(E'\n\nSe adjuntan las %s fotografías que tomó el biométrico al marcar.', jsonb_array_length(v_fotos))
         end;

    if p_simular then
      v_lista := v_lista || jsonb_build_object(
        'tipo', r.tipo, 'subtipo', d ->> 'subtipo', 'fecha', r.fecha_hechos,
        'nombre', e.nombre, 'cargo', e.cargo, 'lugar', nullif(v_lugar, ''),
        'falta', case when r.tipo = 'retardo' then c_f1 else c_f119 end,
        'descripcion', v_desc, 'evidencia', v_evid, 'fotos', jsonb_array_length(v_fotos));
      v_creados := v_creados + 1;
      continue;
    end if;

    insert into public.kardex_informes_disciplinarios
      (employee_id, empleado_nombre, empleado_cedula, empleado_area, empleado_cargo,
       fecha_hechos, fecha_entrega, lugar_hechos, tipo_novedad,
       descripcion_hechos, evidencia, observaciones,
       creado_por_email, creado_por_nombre,
       origen, origen_clave, origen_datos, gestion_estado)
    values
      (e.id, e.nombre, e.cedula, e.area, e.cargo,
       r.fecha_hechos, greatest(v_ahora::date, r.fecha_hechos), nullif(v_lugar, ''),
       case when r.tipo = 'retardo' then c_f1 else c_f119 end,
       v_desc, v_evid, null,
       c_quien, c_quien_nombre,
       'biometrico', r.clave,
       d || jsonb_build_object('tipo', r.tipo,
                               'generado', to_char(v_ahora, 'YYYY-MM-DD"T"HH24:MI'),
                               'fotos', v_fotos),
       -- Lo gestiona el biometrico (sql/informes_auto_gestion_2026-12-17.sql).
       'pendiente')
    on conflict (origen_clave) where origen_clave is not null do nothing
    returning id into v_id;

    if v_id is null then
      v_existian := v_existian + 1;
      continue;
    end if;

    insert into public.kardex_informes_auto_registro (clave, informe_id, tipo, dni, fecha_hechos)
    values (r.clave, v_id, r.tipo, r.dni, r.fecha_hechos)
    on conflict (clave) do nothing;

    if v_key is not null then
      for f in select * from jsonb_array_elements(v_fotos) loop
        insert into public.kardex_informes_disciplinarios_archivos (informe_id, archivo_url, archivo_nombre)
        values (v_id, f ->> 'destino', f ->> 'nombre');
        perform public.kardex_informes_auto_copiar_foto(f ->> 'origen', f ->> 'destino', v_key);
        v_fotos_pedidas := v_fotos_pedidas + 1;
      end loop;
    end if;

    v_creados := v_creados + 1;
    v_lista := v_lista || jsonb_build_object('tipo', r.tipo, 'fecha', r.fecha_hechos, 'id', v_id,
                                             'fotos', jsonb_array_length(v_fotos));
    v_id := null;
  end loop;

  return jsonb_build_object(
    'ok', true, 'simulado', p_simular,
    'ahora', to_char(v_ahora, 'YYYY-MM-DD"T"HH24:MI'),
    'desde', v_desde, 'hasta', v_hasta,
    'creados', v_creados, 'ya_existian', v_existian,
    'fotos_pedidas', v_fotos_pedidas, 'fotos_reintentadas', v_reintentos,
    'sin_kardex', to_jsonb(v_sin_kardex),
    'casos', v_lista);
end;
$$;

revoke all on function public.kardex_informes_auto_biometrico(boolean, timestamp, date, text, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Todos los dias a las 07:00 de Colombia (12:00 UTC)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from cron.job where jobname = 'kardex-informes-auto-biometrico') then
    perform cron.unschedule('kardex-informes-auto-biometrico');
  end if;
end $$;

select cron.schedule('kardex-informes-auto-biometrico', '0 12 * * *', $cron$
DO $lock$
BEGIN
  IF pg_try_advisory_xact_lock(778018) THEN
    PERFORM public.kardex_informes_auto_biometrico(false);
  END IF;
END
$lock$;
$cron$);

commit;

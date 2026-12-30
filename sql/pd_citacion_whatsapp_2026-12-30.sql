-- La citacion a descargos: PDF revisado, WhatsApp directo a WATI y el
-- estado de cada envio en la ficha (v1.272.0).
--
-- QUE CAMBIA
-- 1. La notificacion puede llevar un PDF (antes solo Word). Es el documento
--    que la persona que envia LEYO COMPLETO en Kardex antes de mandarlo.
-- 2. El WhatsApp sale desde esta base directo a WATI, con la plantilla
--    aprobada `documento_disciplinario` y el PDF adjunto. Pabbly queda solo
--    para el correo.
-- 3. La ficha dice que paso con cada envio:
--      WhatsApp: a que numero, y si WATI lo envio, si le llego al telefono,
--                si lo leyo o por que fallo.
--      Correo:   si Pabbly lo recibio y si Office 365 confirmo que lo envio.
--
-- COMO SE SABE QUE PASO CON EL WHATSAPP
-- WATI contesta el envio con `result` y un `local_message_id`, pero eso solo
-- dice que lo acepto. Lo que paso despues (SENT, DELIVERED, READ, FAILED) se
-- lee de getMessages/<numero>: ahi los mensajes NO traen el local_message_id,
-- traen su propio `id`. La primera vez se ubica por la ventana de tiempo, por
-- ser una difusion (`broadcastMessage`) y porque el texto de la plantilla
-- habla de un proceso disciplinario (las alertas de jornada maxima que llegan
-- al mismo numero no). Desde ahi se sigue por su `id`.
--
-- LO QUE NO SE GUARDA
-- La respuesta de sendTemplateMessage trae el contacto entero de WATI, con
-- los datos que otras pruebas o difusiones le dejaron (nombres, cedulas). De
-- esa respuesta se leen solo `result`, `local_message_id`,
-- `validWhatsAppNumber` e `info`: el cuerpo NUNCA se copia a la tabla. De
-- getMessages se leen solo id, fecha, estado, tipo de evento y el detalle del
-- fallo; el texto de los mensajes se mira para ubicarlo y no se guarda.
--
-- COMO SE SABE QUE OFFICE 365 ENVIO EL CORREO
-- Cada correo lleva en el webhook una `confirmar_clave` de un solo uso. El
-- ultimo paso del flujo de Pabbly (despues de Office 365) la devuelve a
-- kardex_pd_correo_confirmar. Si Office 365 falla, Pabbly corta el flujo y
-- la confirmacion no llega: la ficha queda en "Pabbly lo recibio". La base
-- solo guarda la huella de la clave.
--
-- QUIEN REVISA
-- El cron `kardex-pd-envios-revisar` cada 2 minutos, y el boton "Actualizar"
-- de la ficha. Si no hay envios abiertos, el cron no hace nada.

begin;

-- ---------------------------------------------------------------------------
-- 1. Columnas y estados nuevos de los envios
-- ---------------------------------------------------------------------------
alter table kardex_pd_notificacion_envios
  add column if not exists proveedor_ref text,
  add column if not exists proveedor_local_id text,
  add column if not exists consulta_id bigint,
  add column if not exists consulta_at timestamptz,
  add column if not exists enviado_at timestamptz,
  add column if not exists entregado_at timestamptz,
  add column if not exists leido_at timestamptz,
  add column if not exists retorno_hash text;

comment on column kardex_pd_notificacion_envios.proveedor_ref is
  'WhatsApp: el id del mensaje en la conversacion de WATI (getMessages), para seguir su estado.';
comment on column kardex_pd_notificacion_envios.proveedor_local_id is
  'WhatsApp: el local_message_id con que WATI acepto el envio.';
comment on column kardex_pd_notificacion_envios.consulta_id is
  'WhatsApp: la consulta a getMessages pendiente de leer (net._http_response.id).';
comment on column kardex_pd_notificacion_envios.retorno_hash is
  'Correo: SHA-256 de la clave que Pabbly devuelve cuando Office 365 envio el correo.';

-- 'enviado': WhatsApp lo saco hacia el telefono / Office 365 lo envio.
alter table kardex_pd_notificacion_envios
  drop constraint if exists kardex_pd_notificacion_envios_estado_check;
alter table kardex_pd_notificacion_envios
  add constraint kardex_pd_notificacion_envios_estado_check
  check (estado in ('encolado', 'aceptado', 'enviado', 'entregado', 'leido', 'fallido'));

create index if not exists idx_pd_envios_retorno
  on kardex_pd_notificacion_envios (retorno_hash) where retorno_hash is not null;
create index if not exists idx_pd_envios_abiertos
  on kardex_pd_notificacion_envios (created_at)
  where estado in ('encolado', 'aceptado', 'enviado', 'entregado');

-- ---------------------------------------------------------------------------
-- 2. Constantes y ayudas
-- ---------------------------------------------------------------------------
create or replace function kardex_pd_wati_plantilla_documento()
returns text language sql immutable as $$ select 'documento_disciplinario'::text; $$;
revoke all on function kardex_pd_wati_plantilla_documento() from public, anon;
grant execute on function kardex_pd_wati_plantilla_documento() to authenticated;

-- Lo que devuelven WATI y Pabbly no siempre es JSON (un 502 trae HTML).
create or replace function kardex_pd__json(p text)
returns jsonb language plpgsql immutable as $$
begin
  if p is null or p !~ '^\s*[\{\[]' then
    return null;
  end if;
  return p::jsonb;
exception when others then
  return null;
end;
$$;
revoke all on function kardex_pd__json(text) from public, anon, authenticated;

create or replace function kardex_pd__ts(p text)
returns timestamptz language plpgsql stable as $$
begin
  if nullif(btrim(coalesce(p, '')), '') is null then
    return null;
  end if;
  return p::timestamptz;
exception when others then
  return null;
end;
$$;
revoke all on function kardex_pd__ts(text) from public, anon, authenticated;

-- Para no retroceder: un DELIVERED que llega despues de un READ no lo baja.
create or replace function kardex_pd__rango_envio(p_estado text)
returns integer language sql immutable as $$
  select case p_estado
    when 'encolado' then 0 when 'aceptado' then 1 when 'enviado' then 2
    when 'entregado' then 3 when 'leido' then 4 else 9 end;
$$;
revoke all on function kardex_pd__rango_envio(text) from public, anon, authenticated;

create or replace function kardex_pd__hash_clave(p text)
returns text language sql immutable as $$
  select encode(sha256(convert_to(btrim(coalesce(p, '')), 'UTF8')), 'hex');
$$;
revoke all on function kardex_pd__hash_clave(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Pegarle el documento a una notificacion: ahora tambien PDF
-- ---------------------------------------------------------------------------
create or replace function kardex_pd_notificacion_adjuntar(
  p_id uuid,
  p_ruta text,
  p_nombre text,
  p_url text,
  p_url_expira timestamptz,
  p_huella text,
  p_bytes integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v kardex_pd_notificaciones;
  v_nombre text := btrim(coalesce(p_nombre, ''));
  v_ext text;
begin
  if not coalesce(kardex_pd_autorizado('editar'), false) then
    raise exception 'No tiene permiso para notificar procesos disciplinarios.'
      using errcode = 'insufficient_privilege';
  end if;

  select * into v from kardex_pd_notificaciones where id = p_id;
  if v.id is null then
    return jsonb_build_object('ok', false, 'motivo', 'no_existe');
  end if;
  if v.documento <> 'citacion' then
    return jsonb_build_object('ok', false, 'motivo', 'documento_invalido');
  end if;
  if v.anulada_at is not null or v.firmada_at is not null or v.rechazada_at is not null then
    return jsonb_build_object('ok', false, 'motivo', 'no_viva');
  end if;
  if v.token_expira_at < now() then
    return jsonb_build_object('ok', false, 'motivo', 'vencida');
  end if;

  -- La carpeta es la del proceso de ESTA notificacion.
  if coalesce(p_ruta, '') !~ ('^notificaciones/' || v.proceso_id::text || '/[A-Za-z0-9._-]+\.(docx|pdf)$') then
    return jsonb_build_object('ok', false, 'motivo', 'ruta_invalida');
  end if;
  v_ext := lower(substring(p_ruta from '\.([a-z]+)$'));
  -- El link firmado tiene que ser de ese archivo y de ese bucket.
  if position(kardex_pd_storage_firmada_base() || 'procesos-disciplinarios/' || p_ruta || '?token=' in coalesce(p_url, '')) <> 1 then
    return jsonb_build_object('ok', false, 'motivo', 'url_invalida');
  end if;
  -- Y tiene que durar al menos lo que dura el link de la notificacion.
  if p_url_expira is null or p_url_expira < v.token_expira_at then
    return jsonb_build_object('ok', false, 'motivo', 'url_corta');
  end if;
  if coalesce(p_huella, '') !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'motivo', 'huella_invalida');
  end if;
  if v_nombre = '' or lower(v_nombre) !~ ('\.' || v_ext || '$') or length(v_nombre) > 150 then
    v_nombre := 'citacion_descargos.' || v_ext;
  end if;

  update kardex_pd_notificaciones
     set archivo_ruta = p_ruta,
         archivo_nombre = v_nombre,
         archivo_url = p_url,
         archivo_url_expira = p_url_expira,
         archivo_huella = p_huella,
         archivo_bytes = p_bytes
   where id = v.id;

  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function kardex_pd_notificacion_adjuntar(uuid, text, text, text, timestamptz, text, integer) from public, anon;
grant execute on function kardex_pd_notificacion_adjuntar(uuid, text, text, text, timestamptz, text, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. El correo: la clave de confirmacion y el PDF en el webhook
-- ---------------------------------------------------------------------------
-- Igual que en v1.271.0, mas:
--   confirmar_clave / confirmar_url  para el ultimo paso de Pabbly;
--   pdf_url / pdf_nombre             por si se quiere adjuntar el PDF en Office 365.
create or replace function kardex_pd_notificar_correo(
  p_id uuid,
  p_asunto text,
  p_html text,
  p_texto text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v kardex_pd_notificaciones;
  v_dest jsonb;
  v_hook text;
  v_link text;
  v_vence text;
  v_html text;
  v_texto text;
  v_req bigint;
  v_clave text;
  v_es_pdf boolean;
  v_asunto text := btrim(coalesce(p_asunto, ''));
begin
  if not coalesce(kardex_pd_autorizado('editar'), false) then
    raise exception 'No tiene permiso para notificar procesos disciplinarios.'
      using errcode = 'insufficient_privilege';
  end if;

  select * into v from kardex_pd_notificaciones where id = p_id;
  if v.id is null then
    return jsonb_build_object('ok', false, 'motivo', 'no_existe');
  end if;
  if v.documento <> 'citacion' then
    return jsonb_build_object('ok', false, 'motivo', 'documento_invalido');
  end if;
  if v.anulada_at is not null or v.firmada_at is not null or v.rechazada_at is not null then
    return jsonb_build_object('ok', false, 'motivo', 'no_viva');
  end if;
  if v.token_expira_at < now() then
    return jsonb_build_object('ok', false, 'motivo', 'vencida');
  end if;
  if v.archivo_ruta is null or v.archivo_url is null then
    return jsonb_build_object('ok', false, 'motivo', 'sin_archivo');
  end if;
  if position('{{LINK}}' in coalesce(p_html, '')) = 0 then
    return jsonb_build_object('ok', false, 'motivo', 'html_sin_link');
  end if;
  if length(p_html) > 300000 then
    return jsonb_build_object('ok', false, 'motivo', 'html_muy_grande');
  end if;
  if v_asunto = '' or length(v_asunto) > 200 then
    return jsonb_build_object('ok', false, 'motivo', 'asunto_invalido');
  end if;

  -- Un doble clic no manda dos correos.
  if exists (select 1 from kardex_pd_notificacion_envios
              where notificacion_id = v.id and canal = 'correo'
                and estado in ('encolado', 'aceptado', 'enviado')
                and created_at > now() - interval '2 minutes') then
    return jsonb_build_object('ok', false, 'motivo', 'ya_enviado_recien');
  end if;

  v_dest := kardex_pd__correo_resuelto(v.destinatario_cedula);
  if not coalesce((v_dest ->> 'ok')::boolean, false) then
    insert into kardex_pd_notificacion_envios (
      notificacion_id, canal, destino, destino_fuente, estado, proveedor, error
    ) values (
      v.id, 'correo', coalesce(v_dest ->> 'tapado', '(sin correo)'), v_dest ->> 'fuente', 'fallido', 'pabbly',
      case v_dest ->> 'motivo'
        when 'sin_correo' then 'La persona no tiene correo ni en la hoja de vida ni en el expediente.'
        when 'correo_invalido' then 'El correo de la persona está mal escrito.'
        when 'correo_compartido' then 'Ese correo lo tiene otra persona activa: la citación le llegaría a ella.'
        else 'No se pudo saber a qué correo mandarlo.' end
    );
    return jsonb_build_object('ok', true, 'enviado', false, 'motivo', v_dest ->> 'motivo',
                              'destino_tapado', v_dest ->> 'tapado', 'otros', v_dest -> 'otros');
  end if;

  select decrypted_secret into v_hook
    from vault.decrypted_secrets where name = kardex_pd_pabbly_secreto() limit 1;
  if v_hook is null then
    insert into kardex_pd_notificacion_envios (
      notificacion_id, canal, destino, destino_fuente, estado, proveedor, error
    ) values (
      v.id, 'correo', v_dest ->> 'correo', v_dest ->> 'fuente', 'fallido', 'pabbly',
      'No está el webhook de Pabbly en el Vault.'
    );
    return jsonb_build_object('ok', true, 'enviado', false, 'motivo', 'sin_webhook',
                              'destino_tapado', v_dest ->> 'tapado');
  end if;

  v_link := kardex_pd_url_base() || '?t=' || v.token;
  v_vence := to_char(v.token_expira_at at time zone 'America/Bogota', 'DD/MM/YYYY');
  v_html := replace(replace(p_html, '{{LINK}}', v_link), '{{VENCE}}', v_vence);
  v_texto := replace(replace(coalesce(p_texto, ''), '{{LINK}}', v_link), '{{VENCE}}', v_vence);
  v_clave := kardex_pd_token_nuevo() || kardex_pd_token_nuevo();
  v_es_pdf := lower(coalesce(v.archivo_nombre, '')) like '%.pdf';

  -- Si Pabbly falla, la notificacion ya creada no se cae.
  begin
    select net.http_post(
      url     := v_hook,
      headers := jsonb_build_object('Content-Type', 'application/json'),
      body    := jsonb_build_object(
        'evento', 'citacion_descargos',
        'prueba', false,
        'para_correo', v_dest ->> 'correo',
        'para_nombre', coalesce(nullif(btrim(coalesce(v.destinatario_nombre, '')), ''), 'Trabajador(a)'),
        'asunto', v_asunto,
        'html', v_html,
        'texto', v_texto,
        'link', v_link,
        'link_vence', v_vence,
        'notificacion_id', v.id,
        'empresa', 'COMBUSES S.A.',
        'pdf_url', case when v_es_pdf then v.archivo_url end,
        'pdf_nombre', case when v_es_pdf then v.archivo_nombre end,
        'confirmar_url', 'https://cbplebkmxrkaafqdhiyi.supabase.co/rest/v1/rpc/kardex_pd_correo_confirmar',
        'confirmar_clave', v_clave),
      timeout_milliseconds := 15000
    ) into v_req;

    insert into kardex_pd_notificacion_envios (
      notificacion_id, canal, destino, destino_fuente, estado, proveedor, request_id, retorno_hash
    ) values (
      v.id, 'correo', v_dest ->> 'correo', v_dest ->> 'fuente', 'encolado', 'pabbly', v_req,
      kardex_pd__hash_clave(v_clave)
    );
  exception when others then
    insert into kardex_pd_notificacion_envios (
      notificacion_id, canal, destino, destino_fuente, estado, proveedor, error
    ) values (
      v.id, 'correo', v_dest ->> 'correo', v_dest ->> 'fuente', 'fallido', 'pabbly', left(sqlerrm, 300)
    );
    return jsonb_build_object('ok', true, 'enviado', false, 'motivo', 'error_envio',
                              'destino_tapado', v_dest ->> 'tapado');
  end;

  return jsonb_build_object('ok', true, 'enviado', true,
                            'destino_tapado', v_dest ->> 'tapado',
                            'fuente', v_dest ->> 'fuente');
end;
$$;
revoke all on function kardex_pd_notificar_correo(uuid, text, text, text) from public, anon;
grant execute on function kardex_pd_notificar_correo(uuid, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Office 365 confirma que envio el correo (lo llama Pabbly)
-- ---------------------------------------------------------------------------
-- Pabbly no tiene sesion: entra como anon. Lo que lo autoriza es la clave de
-- un solo uso que le llego con ese correo (128 bits por mitad). Sin la clave
-- no se puede marcar nada, y con la clave solo se marca ESE correo.
create or replace function kardex_pd_correo_confirmar(
  p_clave text,
  p_resultado text default 'enviado',
  p_detalle text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v kardex_pd_notificacion_envios;
  v_res text := lower(btrim(coalesce(p_resultado, 'enviado')));
begin
  if length(btrim(coalesce(p_clave, ''))) < 40 then
    return jsonb_build_object('ok', false, 'motivo', 'clave_invalida');
  end if;

  select * into v from kardex_pd_notificacion_envios
   where retorno_hash = kardex_pd__hash_clave(p_clave) and canal = 'correo'
   limit 1
   for update;
  if v.id is null then
    return jsonb_build_object('ok', false, 'motivo', 'clave_invalida');
  end if;
  if v.estado = 'enviado' then
    return jsonb_build_object('ok', true, 'ya', true);
  end if;
  if v.created_at < now() - interval '3 days' then
    return jsonb_build_object('ok', false, 'motivo', 'vencida');
  end if;

  if v_res in ('fallido', 'error', 'fallo') then
    update kardex_pd_notificacion_envios
       set estado = 'fallido', revisado_at = now(),
           error = left(coalesce(nullif(btrim(coalesce(p_detalle, '')), ''),
                                 'Office 365 no pudo enviar el correo.'), 300)
     where id = v.id;
  else
    update kardex_pd_notificacion_envios
       set estado = 'enviado', enviado_at = now(), revisado_at = now(), error = null
     where id = v.id;
  end if;

  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function kardex_pd_correo_confirmar(text, text, text) from public;
grant execute on function kardex_pd_correo_confirmar(text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. El WhatsApp con el PDF, directo a WATI
-- ---------------------------------------------------------------------------
-- Devuelve:
--   {ok:false, motivo}                  no se registro nada (datos malos)
--   {ok:true, enviado:false, motivo}    se registro el intento fallido y por que
--   {ok:true, enviado:true, numero}     quedo en camino a WATI
-- `numero` va entero: quien envia tiene que saber a que numero salio.
--
-- El numero sale de kardex_pd_whatsapp_de (sql/pd_whatsapp_de_2026-12-21.sql):
-- agenda del biometrico, hoja de vida y el celular del expediente, en ese
-- orden. Es la misma cascada que usa el boton "Mandar por WhatsApp" de la
-- ficha y la que la pantalla muestra antes de enviar: el numero que se
-- confirma es el numero al que sale.
create or replace function kardex_pd_notificar_whatsapp_documento(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v kardex_pd_notificaciones;
  v_cel jsonb;
  v_num text;
  v_token_wati text;
  v_base_url text;
  v_req bigint;
  v_nombre text;
begin
  if not coalesce(kardex_pd_autorizado('editar'), false) then
    raise exception 'No tiene permiso para notificar procesos disciplinarios.'
      using errcode = 'insufficient_privilege';
  end if;

  select * into v from kardex_pd_notificaciones where id = p_id;
  if v.id is null then
    return jsonb_build_object('ok', false, 'motivo', 'no_existe');
  end if;
  if v.documento <> 'citacion' then
    return jsonb_build_object('ok', false, 'motivo', 'documento_invalido');
  end if;
  if v.anulada_at is not null or v.firmada_at is not null or v.rechazada_at is not null then
    return jsonb_build_object('ok', false, 'motivo', 'no_viva');
  end if;
  if v.token_expira_at < now() then
    return jsonb_build_object('ok', false, 'motivo', 'vencida');
  end if;
  -- WhatsApp manda el documento adjunto: tiene que ser el PDF, y vigente.
  if v.archivo_url is null or lower(coalesce(v.archivo_nombre, '')) not like '%.pdf' then
    return jsonb_build_object('ok', false, 'motivo', 'sin_pdf');
  end if;
  if v.archivo_url_expira < now() then
    return jsonb_build_object('ok', false, 'motivo', 'pdf_vencido');
  end if;

  if exists (select 1 from kardex_pd_notificacion_envios
              where notificacion_id = v.id and canal = 'whatsapp'
                and plantilla = kardex_pd_wati_plantilla_documento()
                and estado in ('encolado', 'aceptado', 'enviado', 'entregado', 'leido')
                and created_at > now() - interval '2 minutes') then
    return jsonb_build_object('ok', false, 'motivo', 'ya_enviado_recien');
  end if;

  v_cel := kardex_pd_whatsapp_de(v.proceso_id);
  if not coalesce((v_cel ->> 'ok')::boolean, false)
     or coalesce(v_cel ->> 'celular', '') !~ '^3[0-9]{9}$' then
    insert into kardex_pd_notificacion_envios (
      notificacion_id, canal, destino, estado, proveedor, plantilla, error
    ) values (
      v.id, 'whatsapp', '(sin numero)', 'fallido', 'wati', kardex_pd_wati_plantilla_documento(),
      'La persona no tiene celular ni en la agenda del biométrico, ni en la hoja de vida, ni en el expediente.'
    );
    return jsonb_build_object('ok', true, 'enviado', false, 'motivo', 'sin_celular');
  end if;
  v_num := v_cel ->> 'celular';

  select decrypted_secret into v_token_wati
    from vault.decrypted_secrets where name = 'wati_api_token' limit 1;
  select decrypted_secret into v_base_url
    from vault.decrypted_secrets where name = 'wati_api_base_url' limit 1;
  if v_token_wati is null or v_base_url is null then
    insert into kardex_pd_notificacion_envios (
      notificacion_id, canal, destino, destino_fuente, estado, proveedor, plantilla, error
    ) values (
      v.id, 'whatsapp', v_num, v_cel ->> 'fuente', 'fallido', 'wati', kardex_pd_wati_plantilla_documento(),
      'No están las credenciales de WATI en el Vault.'
    );
    return jsonb_build_object('ok', true, 'enviado', false, 'motivo', 'sin_credenciales',
                              'numero', v_num, 'fuente', v_cel ->> 'fuente');
  end if;

  v_nombre := coalesce(nullif(btrim(coalesce(v.destinatario_nombre, '')), ''), 'Colaborador(a)');

  begin
    select net.http_post(
      url     := v_base_url || '/api/v1/sendTemplateMessage?whatsappNumber=57' || v_num,
      headers := jsonb_build_object('Content-Type', 'application/json',
                                    'Authorization', v_token_wati),
      body    := jsonb_build_object(
        'template_name', kardex_pd_wati_plantilla_documento(),
        'broadcast_name', 'citacion_descargos',
        'parameters', jsonb_build_array(
          jsonb_build_object('name', 'document', 'value', v.archivo_url),
          jsonb_build_object('name', '1', 'value', v_nombre),
          -- Con tilde: esto lo lee la persona en su WhatsApp.
          jsonb_build_object('name', '2', 'value', 'Citación a diligencia de descargos'))),
      timeout_milliseconds := 20000
    ) into v_req;

    insert into kardex_pd_notificacion_envios (
      notificacion_id, canal, destino, destino_fuente, estado, proveedor, plantilla, request_id
    ) values (
      v.id, 'whatsapp', v_num, v_cel ->> 'fuente', 'encolado', 'wati',
      kardex_pd_wati_plantilla_documento(), v_req
    );
  exception when others then
    insert into kardex_pd_notificacion_envios (
      notificacion_id, canal, destino, destino_fuente, estado, proveedor, plantilla, error
    ) values (
      v.id, 'whatsapp', v_num, v_cel ->> 'fuente', 'fallido', 'wati',
      kardex_pd_wati_plantilla_documento(), left(sqlerrm, 300)
    );
    return jsonb_build_object('ok', true, 'enviado', false, 'motivo', 'error_envio',
                              'numero', v_num, 'fuente', v_cel ->> 'fuente');
  end;

  return jsonb_build_object('ok', true, 'enviado', true,
                            'numero', v_num, 'fuente', v_cel ->> 'fuente');
end;
$$;
revoke all on function kardex_pd_notificar_whatsapp_documento(uuid) from public, anon;
grant execute on function kardex_pd_notificar_whatsapp_documento(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Revisar los envios (interna: sin chequeo de permisos y sin grants)
-- ---------------------------------------------------------------------------
-- Dos pasos:
--   a) los encolados: leer lo que contesto Pabbly o WATI al envio;
--   b) los WhatsApp aceptados/enviados/entregados de los ultimos 7 dias:
--      leer la consulta a getMessages pendiente y pedir la siguiente.
-- Cada cuanto se pregunta por un WhatsApp: cada vuelta del cron la primera
-- hora, cada 10 minutos el primer dia y cada hora hasta el septimo. Con
-- p_forzar (el boton "Actualizar") se pregunta si pasaron 20 segundos.
create or replace function kardex_pd__envios_revisar(
  p_proceso_id uuid default null,
  p_forzar boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  v_resp record;
  v_j jsonb;
  v_items jsonb;
  v_m jsonb;
  v_st text;
  v_nuevo text;
  v_cada interval;
  v_token_wati text;
  v_base_url text;
  v_req bigint;
  v_revisados integer := 0;
  v_aceptados integer := 0;
  v_fallidos integer := 0;
  v_seguidos integer := 0;
  v_consultas integer := 0;
begin
  -- El cron y el boton no se pisan: si uno esta revisando, el otro sale.
  if not pg_try_advisory_xact_lock(778021) then
    return jsonb_build_object('ok', true, 'ocupado', true);
  end if;

  -- a) Lo que contesto el proveedor al envio ------------------------------
  for r in
    select ev.id, ev.request_id, ev.proveedor, ev.created_at
      from kardex_pd_notificacion_envios ev
      join kardex_pd_notificaciones n on n.id = ev.notificacion_id
     where ev.estado = 'encolado'
       and ev.request_id is not null
       and (p_proceso_id is null or n.proceso_id = p_proceso_id)
     order by ev.created_at
     limit 200
  loop
    v_revisados := v_revisados + 1;

    select status_code, content, error_msg into v_resp
      from net._http_response where id = r.request_id;

    -- Recien mandado: pg_net todavia no tiene la respuesta. No es un error.
    if not found and r.created_at > now() - interval '2 minutes' then
      continue;
    end if;

    if not found then
      update kardex_pd_notificacion_envios
         set revisado_at = now(),
             error = case when r.proveedor = 'pabbly'
                          then 'La respuesta de Pabbly ya no estaba guardada cuando se revisó.'
                          else 'La respuesta de WATI ya no estaba guardada cuando se revisó.' end
       where id = r.id;
      continue;
    end if;

    if r.proveedor = 'pabbly' then
      if v_resp.status_code = 200 and coalesce(v_resp.content, '') ilike '%"status"%success%' then
        update kardex_pd_notificacion_envios
           set estado = 'aceptado', http_status = v_resp.status_code, revisado_at = now(), error = null
         where id = r.id;
        v_aceptados := v_aceptados + 1;
      else
        update kardex_pd_notificacion_envios
           set estado = 'fallido', http_status = v_resp.status_code, revisado_at = now(),
               error = case when v_resp.status_code is null
                            then left('Pabbly no contestó: ' || coalesce(v_resp.error_msg, 'sin respuesta'), 300)
                            else left('Pabbly respondió ' || v_resp.status_code || ': '
                                      || coalesce(v_resp.content, ''), 300) end
         where id = r.id;
        v_fallidos := v_fallidos + 1;
      end if;
      continue;
    end if;

    -- WATI: solo los campos puntuales. El cuerpo trae el contacto entero
    -- con datos de otras personas y no se copia.
    v_j := kardex_pd__json(v_resp.content);
    if v_resp.status_code = 200 and coalesce(v_j ->> 'result', '') = 'true' then
      update kardex_pd_notificacion_envios
         set estado = 'aceptado', http_status = v_resp.status_code, revisado_at = now(), error = null,
             proveedor_local_id = left(v_j ->> 'local_message_id', 80)
       where id = r.id;
      v_aceptados := v_aceptados + 1;
    else
      update kardex_pd_notificacion_envios
         set estado = 'fallido', http_status = v_resp.status_code, revisado_at = now(),
             error = case
               when v_resp.status_code is null
                 then left('WATI no contestó: ' || coalesce(v_resp.error_msg, 'sin respuesta'), 300)
               when coalesce(v_j ->> 'validWhatsAppNumber', '') = 'false'
                 then 'Ese número no tiene WhatsApp.'
               when nullif(btrim(coalesce(v_j ->> 'info', '')), '') is not null
                 then left('WATI no lo aceptó: ' || (v_j ->> 'info'), 300)
               else 'WATI no lo aceptó (respondió ' || v_resp.status_code || ').' end
       where id = r.id;
      v_fallidos := v_fallidos + 1;
    end if;
  end loop;

  -- b) Que paso despues con cada WhatsApp ---------------------------------
  for r in
    select ev.*
      from kardex_pd_notificacion_envios ev
      join kardex_pd_notificaciones n on n.id = ev.notificacion_id
     where ev.canal = 'whatsapp'
       and ev.proveedor = 'wati'
       and ev.estado in ('aceptado', 'enviado', 'entregado')
       and ev.destino ~ '^3[0-9]{9}$'
       and ev.created_at > now() - interval '7 days'
       and (p_proceso_id is null or n.proceso_id = p_proceso_id)
     order by ev.created_at
     limit 50
  loop
    -- La consulta que quedo pedida la vuelta anterior.
    if r.consulta_id is not null then
      select status_code, content into v_resp
        from net._http_response where id = r.consulta_id;

      if found then
        v_seguidos := v_seguidos + 1;
        v_items := case when v_resp.status_code = 200
                        then kardex_pd__json(v_resp.content) -> 'messages' -> 'items' end;
        if jsonb_typeof(v_items) is distinct from 'array' then
          v_items := '[]'::jsonb;
        end if;

        v_m := null;
        if r.proveedor_ref is not null then
          select m into v_m
            from jsonb_array_elements(v_items) m
           where m ->> 'id' = r.proveedor_ref
           limit 1;
        else
          select m into v_m
            from jsonb_array_elements(v_items) m
           where m ->> 'eventType' = 'broadcastMessage'
             and coalesce(m ->> 'finalText', '') ilike '%proceso disciplinario%'
             and kardex_pd__ts(m ->> 'created') between r.created_at - interval '1 minute'
                                                    and r.created_at + interval '15 minutes'
             and nullif(m ->> 'id', '') is not null
             and not exists (select 1 from kardex_pd_notificacion_envios o
                              where o.proveedor_ref = m ->> 'id' and o.id <> r.id)
           order by kardex_pd__ts(m ->> 'created')
           limit 1;
        end if;

        if v_m is not null then
          v_st := upper(coalesce(v_m ->> 'statusString', ''));
          v_nuevo := case v_st
            when 'SENT' then 'enviado'
            when 'DELIVERED' then 'entregado'
            when 'READ' then 'leido'
            when 'FAILED' then 'fallido'
            else r.estado end;
          if v_nuevo <> 'fallido'
             and kardex_pd__rango_envio(v_nuevo) < kardex_pd__rango_envio(r.estado) then
            v_nuevo := r.estado;
          end if;

          update kardex_pd_notificacion_envios
             set proveedor_ref = left(v_m ->> 'id', 80),
                 estado = v_nuevo,
                 enviado_at = case when v_nuevo in ('enviado', 'entregado', 'leido')
                                   then coalesce(enviado_at, now()) else enviado_at end,
                 entregado_at = case when v_nuevo in ('entregado', 'leido')
                                     then coalesce(entregado_at, now()) else entregado_at end,
                 leido_at = case when v_nuevo = 'leido'
                                 then coalesce(leido_at, now()) else leido_at end,
                 error = case when v_nuevo = 'fallido'
                              then left(coalesce(nullif(btrim(coalesce(v_m ->> 'failedDetail', '')), ''),
                                                 'WhatsApp no lo pudo entregar.'), 300)
                              else null end,
                 consulta_id = null,
                 revisado_at = now()
           where id = r.id;
          if v_nuevo = 'fallido' then
            v_fallidos := v_fallidos + 1;
          end if;
        else
          update kardex_pd_notificacion_envios
             set consulta_id = null,
                 revisado_at = now(),
                 error = case
                   when proveedor_ref is null and created_at < now() - interval '30 minutes'
                     then 'WATI lo aceptó, pero el mensaje no aparece en la conversación de ese número. '
                          || 'Revisa la difusión citacion_descargos en WATI.'
                   else error end
           where id = r.id;
        end if;
        continue;
      end if;

      -- pg_net no ha traido la respuesta: se espera un poco, y si se perdio
      -- se vuelve a pedir.
      if r.consulta_at > now() - interval '2 minutes' then
        continue;
      end if;
      update kardex_pd_notificacion_envios set consulta_id = null where id = r.id;
    end if;

    v_cada := case
      when p_forzar then interval '20 seconds'
      when r.created_at > now() - interval '1 hour' then interval '1 minute'
      when r.created_at > now() - interval '1 day' then interval '10 minutes'
      else interval '1 hour' end;
    if r.consulta_at is not null and r.consulta_at > now() - v_cada then
      continue;
    end if;

    if v_token_wati is null then
      select decrypted_secret into v_token_wati
        from vault.decrypted_secrets where name = 'wati_api_token' limit 1;
      select decrypted_secret into v_base_url
        from vault.decrypted_secrets where name = 'wati_api_base_url' limit 1;
      if v_token_wati is null or v_base_url is null then
        exit;
      end if;
    end if;

    begin
      select net.http_get(
        url     := v_base_url || '/api/v1/getMessages/57' || r.destino || '?pageSize=20&pageNumber=1',
        headers := jsonb_build_object('Authorization', v_token_wati),
        timeout_milliseconds := 20000
      ) into v_req;
      update kardex_pd_notificacion_envios
         set consulta_id = v_req, consulta_at = now()
       where id = r.id;
      v_consultas := v_consultas + 1;
    exception when others then
      update kardex_pd_notificacion_envios set consulta_at = now() where id = r.id;
    end;
  end loop;

  return jsonb_build_object('ok', true, 'revisados', v_revisados,
                            'aceptados', v_aceptados, 'fallidos', v_fallidos,
                            'seguidos', v_seguidos, 'consultas', v_consultas);
end;
$$;
revoke all on function kardex_pd__envios_revisar(uuid, boolean) from public, anon, authenticated;

-- Lo que llama la ficha: misma firma de antes.
create or replace function kardex_pd_envios_refrescar(p_proceso_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not coalesce(kardex_pd_autorizado('ver'), false) then
    raise exception 'No tiene permiso para revisar los envios.'
      using errcode = 'insufficient_privilege';
  end if;
  return kardex_pd__envios_revisar(p_proceso_id, p_proceso_id is not null);
end;
$$;
revoke all on function kardex_pd_envios_refrescar(uuid) from public, anon;
grant execute on function kardex_pd_envios_refrescar(uuid) to authenticated;

-- Lo que llama el cron. Sin envios abiertos no hace nada.
create or replace function kardex_pd_envios_revisar_cron()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from kardex_pd_notificacion_envios
                  where estado in ('encolado', 'aceptado', 'enviado', 'entregado')
                    and created_at > now() - interval '7 days') then
    return;
  end if;
  perform kardex_pd__envios_revisar(null, false);
end;
$$;
revoke all on function kardex_pd_envios_revisar_cron() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 8. La ficha: el estado de cada envio
-- ---------------------------------------------------------------------------
-- Cambia `envios`: trae el numero de WhatsApp entero (quien envia tiene que
-- saber a que numero salio; el correo sigue tapado), la plantilla y las
-- horas de enviado, entregado y leido. Los WhatsApp del link viejo que solo
-- dicen "apagado" o "sin numero" ya no salen: el envio con el PDF dice lo
-- suyo.
create or replace function kardex_pd_notificaciones_de(p_proceso_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(x order by x.created_at desc), '[]'::jsonb)
  from (
    select n.id, n.documento, n.documento_titulo, n.documento_huella,
           n.token, n.token_expira_at, n.created_at,
           n.creada_por_email, n.creada_por_nombre,
           n.primer_ingreso_at, n.ultimo_ingreso_at, n.ingresos,
           n.firmada_at, n.rechazada_at, n.rechazo_motivo,
           n.anulada_at, n.anulada_por_email,
           (n.token_expira_at < now()) as vencida,
           e.canal, e.estado as envio_estado, e.destino_fuente,
           e.error as envio_error, e.created_at as envio_at,
           kardex_pd_tapar(e.destino) as destino_tapado,
           n.archivo_nombre, n.archivo_huella, n.archivo_descargas,
           n.archivo_primera_descarga_at, n.archivo_ultima_descarga_at,
           (n.archivo_ruta is not null) as tiene_archivo,
           coalesce((
             select jsonb_agg(jsonb_build_object(
                      'id', ev.id,
                      'canal', ev.canal, 'estado', ev.estado, 'proveedor', ev.proveedor,
                      'plantilla', ev.plantilla,
                      'destino', case when ev.canal = 'whatsapp' then ev.destino
                                      else kardex_pd_tapar(ev.destino) end,
                      'destino_tapado', kardex_pd_tapar(ev.destino),
                      'destino_fuente', ev.destino_fuente, 'error', ev.error,
                      'created_at', ev.created_at,
                      'enviado_at', ev.enviado_at, 'entregado_at', ev.entregado_at,
                      'leido_at', ev.leido_at, 'revisado_at', ev.revisado_at,
                      'confirma_office', (ev.retorno_hash is not null))
                    order by ev.created_at desc)
               from kardex_pd_notificacion_envios ev
              where ev.notificacion_id = n.id
                and not (ev.canal = 'whatsapp' and ev.estado = 'fallido'
                         and ev.plantilla is distinct from kardex_pd_wati_plantilla_documento())
           ), '[]'::jsonb) as envios
      from kardex_pd_notificaciones n
      left join lateral (
        select * from kardex_pd_notificacion_envios ev
         where ev.notificacion_id = n.id
           and not (ev.canal = 'whatsapp' and ev.estado = 'fallido'
                    and ev.plantilla is distinct from kardex_pd_wati_plantilla_documento())
         order by ev.created_at desc limit 1
      ) e on true
     where n.proceso_id = p_proceso_id
       and kardex_pd_autorizado('ver')
  ) x;
$$;
revoke all on function kardex_pd_notificaciones_de(uuid) from public, anon;
grant execute on function kardex_pd_notificaciones_de(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 9. El cron
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from cron.job where jobname = 'kardex-pd-envios-revisar') then
    perform cron.unschedule('kardex-pd-envios-revisar');
  end if;
end $$;

select cron.schedule('kardex-pd-envios-revisar', '*/2 * * * *',
  $cron$select public.kardex_pd_envios_revisar_cron();$cron$);

commit;

-- Recordatorio de la diligencia por link (2026-12-13)
--
-- QUE ES
-- Un cuarto documento notificable: una nota corta que le dice al trabajador
-- el dia, la hora y el sitio de su diligencia de descargos, y que puede
-- firmar como constancia de que quedo enterado -- o decir que no va a poder,
-- con el motivo.
--
-- POR QUE VA SOBRE EL MISMO MECANISMO Y NO SOBRE UNO NUEVO
-- La citacion por link ya existe desde v1.226.0 con todo lo dificil
-- resuelto: token con vencimiento, apertura solo con la cedula, contador de
-- ingresos, anulacion, huella del documento que la persona vio y firma con
-- hora de servidor. Un recordatorio es el mismo acto -- se le entrega un
-- documento y queda constancia -- con otro texto. Montar una segunda tabla y
-- otras cuatro funciones publicas habria sido duplicar la superficie
-- expuesta a internet para no reusar nada.
--
-- Son tres cambios, ninguno destructivo:
--   1. el CHECK de kardex_pd_notificaciones.documento admite 'recordatorio';
--   2. el de kardex_procesos_disc_firmas.documento tambien, porque
--      kardex_pd_publica_firmar copia alli el valor de la notificacion tal
--      cual -- sin esto, la persona firma y la escritura revienta;
--   3. kardex_pd_notificar deja de rechazarlo en su lista blanca.
--
-- El documento_html del recordatorio sigue siendo obligatorio y con su
-- huella, igual que los otros tres: lo que la persona vio queda guardado.
-- El CHECK de tamano pide 200 caracteres como minimo y la nota los pasa de
-- sobra (el membrete solo ya los pasa).

begin;

alter table kardex_pd_notificaciones
  drop constraint if exists kardex_pd_notificaciones_documento_check;
alter table kardex_pd_notificaciones
  add constraint kardex_pd_notificaciones_documento_check
  check (documento in ('citacion', 'descargos', 'decision', 'recordatorio'));

alter table kardex_procesos_disc_firmas
  drop constraint if exists kardex_procesos_disc_firmas_documento_check;
alter table kardex_procesos_disc_firmas
  add constraint kardex_procesos_disc_firmas_documento_check
  check (documento in ('citacion', 'descargos', 'decision', 'recordatorio'));

-- La funcion va copiada VERBATIM de la que esta viva en produccion, con una
-- sola linea cambiada: la lista blanca de documentos. Se copia entera y no
-- se parchea porque create or replace reemplaza el cuerpo completo.

CREATE OR REPLACE FUNCTION public.kardex_pd_notificar(p_proceso_id uuid, p_documento text, p_documento_titulo text, p_documento_html text, p_creada_por_nombre text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
declare
  v_p kardex_procesos_disciplinarios;
  v_ced text;
  v_cel jsonb;
  v_notif kardex_pd_notificaciones;
  v_token text;
  v_envio jsonb := jsonb_build_object('ok', false, 'motivo', 'wati_apagado');
  v_req bigint;
  v_token_wati text;
  v_base_url text;
begin
  if not coalesce(kardex_pd_autorizado('editar'), false) then
    raise exception 'No tiene permiso para notificar procesos disciplinarios.'
      using errcode = 'insufficient_privilege';
  end if;

  if coalesce(p_documento, '') not in ('citacion', 'descargos', 'decision', 'recordatorio') then
    return jsonb_build_object('ok', false, 'motivo', 'documento_invalido');
  end if;

  select * into v_p from kardex_procesos_disciplinarios where id = p_proceso_id;
  if v_p.id is null then
    return jsonb_build_object('ok', false, 'motivo', 'proceso_no_existe');
  end if;

  v_ced := regexp_replace(coalesce(v_p.empleado_cedula, ''), '\D', '', 'g');
  if v_ced = '' then
    return jsonb_build_object('ok', false, 'motivo', 'sin_cedula');
  end if;

  if coalesce(length(btrim(coalesce(p_documento_html, ''))), 0) < 200 then
    return jsonb_build_object('ok', false, 'motivo', 'documento_vacio');
  end if;

  -- Una notificacion anterior del MISMO documento que siga viva se anula: dos
  -- links abiertos del mismo documento es pedir que se firme el equivocado.
  update kardex_pd_notificaciones
     set anulada_at = now(),
         anulada_por_email = lower(coalesce(auth.jwt() ->> 'email', ''))
   where proceso_id = p_proceso_id
     and documento = p_documento
     and anulada_at is null
     and firmada_at is null
     and rechazada_at is null;

  v_token := kardex_pd_token_nuevo();

  insert into kardex_pd_notificaciones (
    proceso_id, documento, destinatario_nombre, destinatario_cedula,
    documento_titulo, documento_html, documento_huella,
    token, token_expira_at, creada_por_email, creada_por_nombre
  ) values (
    p_proceso_id, p_documento, v_p.empleado_nombre, v_ced,
    coalesce(nullif(btrim(coalesce(p_documento_titulo, '')), ''), 'Documento disciplinario'),
    p_documento_html,
    encode(digest(p_documento_html, 'sha256'), 'hex'),
    v_token,
    now() + (kardex_pd_dias_token() || ' days')::interval,
    lower(coalesce(auth.jwt() ->> 'email', '')),
    nullif(btrim(coalesce(p_creada_por_nombre, '')), '')
  )
  returning * into v_notif;

  v_cel := kardex_pd_celular_de(v_ced);

  -- Sin celular la notificacion igual queda creada: el link sirve para
  -- copiarlo a mano, y la constancia de que se intento tambien vale.
  if not coalesce((v_cel ->> 'ok')::boolean, false) then
    insert into kardex_pd_notificacion_envios (
      notificacion_id, canal, destino, estado, proveedor, error
    ) values (
      v_notif.id, 'whatsapp', '(sin numero)', 'fallido', 'wati',
      'La persona no tiene celular ni en la agenda del biometrico ni en la hoja de vida.'
    );
    return jsonb_build_object('ok', true, 'id', v_notif.id, 'token', v_token,
                              'url', kardex_pd_url_base() || '?t=' || v_token,
                              'enviado', false, 'motivo_envio', 'sin_celular');
  end if;

  if not coalesce(kardex_pd_wati_activo(), false) then
    insert into kardex_pd_notificacion_envios (
      notificacion_id, canal, destino, destino_fuente, estado, proveedor, error
    ) values (
      v_notif.id, 'whatsapp', v_cel ->> 'celular', v_cel ->> 'fuente', 'fallido', 'wati',
      'El envio automatico por WhatsApp esta apagado: falta la plantilla aprobada por Meta.'
    );
    return jsonb_build_object('ok', true, 'id', v_notif.id, 'token', v_token,
                              'url', kardex_pd_url_base() || '?t=' || v_token,
                              'enviado', false, 'motivo_envio', 'wati_apagado',
                              'celular_fuente', v_cel ->> 'fuente');
  end if;

  -- Envio por la misma via que los comprobantes del biometrico.
  select decrypted_secret into v_token_wati
    from vault.decrypted_secrets where name = 'wati_api_token' limit 1;
  select decrypted_secret into v_base_url
    from vault.decrypted_secrets where name = 'wati_api_base_url' limit 1;

  if v_token_wati is null or v_base_url is null then
    insert into kardex_pd_notificacion_envios (
      notificacion_id, canal, destino, destino_fuente, estado, proveedor, error
    ) values (
      v_notif.id, 'whatsapp', v_cel ->> 'celular', v_cel ->> 'fuente', 'fallido', 'wati',
      'No estan las credenciales de WATI en el Vault.'
    );
    return jsonb_build_object('ok', true, 'id', v_notif.id, 'token', v_token,
                              'url', kardex_pd_url_base() || '?t=' || v_token,
                              'enviado', false, 'motivo_envio', 'sin_credenciales');
  end if;

  -- Un fallo del envio no puede tumbar la notificacion ya creada: el link
  -- existe y se puede copiar a mano. Mismo criterio que
  -- notificar_comprobante_whatsapp, que no deja que WhatsApp tumbe una marca.
  begin
    select net.http_post(
      url     := v_base_url || '/api/v2/sendTemplateMessage?whatsappNumber=57' || (v_cel ->> 'celular'),
      headers := jsonb_build_object('Content-Type', 'application/json',
                                    'Authorization', v_token_wati),
      body    := jsonb_build_object(
        'template_name', kardex_pd_wati_plantilla(),
        'broadcast_name', 'notificacion_disciplinaria',
        'channel_number', kardex_pd_wati_numero(),
        'parameters', jsonb_build_array(
          jsonb_build_object('name', '1', 'value',
            coalesce(nullif(btrim(coalesce(v_p.empleado_nombre, '')), ''), 'Colaborador')),
          jsonb_build_object('name', '2', 'value',
            -- Con tildes: esto lo lee la persona en su WhatsApp, no es un
            -- comentario del codigo.
            case p_documento when 'citacion' then 'una citaciÃ³n a diligencia de descargos'
                             else 'una decisiÃ³n disciplinaria' end),
          jsonb_build_object('name', '3', 'value', kardex_pd_url_base() || '?t=' || v_token)
        ))
    ) into v_req;

    insert into kardex_pd_notificacion_envios (
      notificacion_id, canal, destino, destino_fuente, estado, proveedor,
      plantilla, request_id
    ) values (
      v_notif.id, 'whatsapp', v_cel ->> 'celular', v_cel ->> 'fuente', 'encolado', 'wati',
      kardex_pd_wati_plantilla(), v_req
    );
    v_envio := jsonb_build_object('ok', true);
  exception when others then
    insert into kardex_pd_notificacion_envios (
      notificacion_id, canal, destino, destino_fuente, estado, proveedor, plantilla, error
    ) values (
      v_notif.id, 'whatsapp', v_cel ->> 'celular', v_cel ->> 'fuente', 'fallido', 'wati',
      kardex_pd_wati_plantilla(), left(sqlerrm, 300)
    );
    v_envio := jsonb_build_object('ok', false, 'motivo', 'error_envio');
  end;

  return jsonb_build_object('ok', true, 'id', v_notif.id, 'token', v_token,
                            'url', kardex_pd_url_base() || '?t=' || v_token,
                            'enviado', coalesce((v_envio ->> 'ok')::boolean, false),
                            'celular_fuente', v_cel ->> 'fuente');
end;
$function$
;

commit;

-- Comprobacion (correr aparte, despues del commit):
--   select pg_get_constraintdef(oid) from pg_constraint
--    where conname in ('kardex_pd_notificaciones_documento_check',
--                      'kardex_procesos_disc_firmas_documento_check');
--   select position('recordatorio' in pg_get_functiondef(p.oid)) > 0
--     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public' and p.proname = 'kardex_pd_notificar';

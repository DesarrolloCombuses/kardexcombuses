-- La citacion a descargos por CORREO (v1.271.0).
--
-- QUE HACE
-- Gestion Humana sube en la ficha del proceso la citacion YA REVISADA en
-- Word. El navegador la lee, arma el correo con ese mismo texto y la deja en
-- el bucket privado del proceso. Esta base:
--   1. decide a que correo se manda (la persona que esta en el proceso, no
--      la que escriba el navegador),
--   2. le pega el link de la notificacion y su vencimiento,
--   3. lo manda al webhook de Pabbly, que es quien envia el correo,
--   4. y deja el rastro en kardex_pd_notificacion_envios (canal 'correo').
-- La persona abre el boton del correo, pone su cedula en notificacion.html,
-- lee la citacion, descarga el Word y firma el recibido.
--
-- POR QUE EL WORD QUE SUBE GESTION HUMANA Y NO EL QUE GENERA EL ERP
-- El Word del ERP sale siempre con un parrafo en amarillo (las clausulas del
-- contrato) que Gestion Humana completa a mano. Mandar ese seria mandar un
-- borrador. El navegador revisa que no le quede amarillo y que tenga la
-- cedula o el nombre de la persona antes de dejarlo subir.
--
-- EL WEBHOOK NO VA EN EL REPOSITORIO
-- El repo es publico: con la URL cualquiera podria mandar correos a nombre de
-- la empresa. Vive en el Vault, como el del comprobante del biometrico
-- (pabbly_webhook_comprobante) y el token de WATI. Se carga aparte con:
--   select vault.create_secret('<url>', 'pabbly_webhook_citacion',
--     'Webhook de Pabbly para el correo de la citacion a descargos');
-- Sin ese secreto todo esto funciona igual, salvo el envio: el correo queda
-- registrado como fallido con el motivo, y el link se puede mandar a mano.
--
-- EL CORREO DE LA PERSONA
-- Primero la hoja de vida (employees.email_personal, que la persona puede
-- corregir desde Mi perfil); si no, el que quedo en el expediente. NO se
-- manda si ese correo lo tiene otra persona activa en su hoja de vida: hay
-- correos compartidos entre varios empleados, y la citacion de uno le
-- llegaria a otro (decision del 2026-12-29: no enviar y avisar).
--
-- EL ARCHIVO
-- El Word va al bucket privado 'procesos-disciplinarios' (sus policies ya
-- dejan subir a quien puede agregar o editar procesos: no se toca ninguna
-- policy de storage). El navegador saca un link firmado que dura mas que la
-- notificacion, y la base solo lo entrega por kardex_pd_publica_archivo, a
-- quien tenga el token Y la cedula del destinatario -- el mismo candado del
-- documento. El link firmado se valida contra el bucket y la ruta: no se
-- puede colar un link a otra parte.
--
-- La huella del Word la calcula el navegador (la base no ve el archivo);
-- vale como referencia. La que prueba lo que se le mostro a la persona es
-- documento_huella, que la sigue calculando el servidor sobre el HTML.

begin;

-- ---------------------------------------------------------------------------
-- 1. El archivo de la notificacion
-- ---------------------------------------------------------------------------
alter table kardex_pd_notificaciones
  add column if not exists archivo_ruta text,
  add column if not exists archivo_nombre text,
  add column if not exists archivo_url text,
  add column if not exists archivo_url_expira timestamptz,
  add column if not exists archivo_huella text,
  add column if not exists archivo_bytes integer,
  add column if not exists archivo_descargas integer not null default 0,
  add column if not exists archivo_primera_descarga_at timestamptz,
  add column if not exists archivo_ultima_descarga_at timestamptz;

comment on column kardex_pd_notificaciones.archivo_ruta is
  'Ruta en el bucket procesos-disciplinarios del documento oficial (Word) que la persona descarga desde el link.';
comment on column kardex_pd_notificaciones.archivo_huella is
  'SHA-256 del Word, calculado por el navegador al subirlo (la base no ve el archivo).';

-- ---------------------------------------------------------------------------
-- 2. Constantes
-- ---------------------------------------------------------------------------
create or replace function kardex_pd_storage_firmada_base()
returns text language sql immutable as $$
  select 'https://cbplebkmxrkaafqdhiyi.supabase.co/storage/v1/object/sign/'::text;
$$;
revoke all on function kardex_pd_storage_firmada_base() from public, anon;

create or replace function kardex_pd_pabbly_secreto()
returns text language sql immutable as $$ select 'pabbly_webhook_citacion'::text; $$;
revoke all on function kardex_pd_pabbly_secreto() from public, anon;

-- ---------------------------------------------------------------------------
-- 3. Tapar un destino para mostrarlo: celular 3xx***1234, correo an***@dominio
-- ---------------------------------------------------------------------------
create or replace function kardex_pd_tapar(p_destino text)
returns text language sql immutable as $$
  select case
    when p_destino ~ '^3[0-9]{9}$' then left(p_destino, 3) || '***' || right(p_destino, 4)
    when p_destino ~ '^[^@]+@[^@]+$' then
      case when length(split_part(p_destino, '@', 1)) <= 2
           then left(p_destino, 1) else left(p_destino, 2) end
      || '***@' || split_part(p_destino, '@', 2)
    else p_destino
  end;
$$;
revoke all on function kardex_pd_tapar(text) from public, anon;
grant execute on function kardex_pd_tapar(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Un correo que se puede usar
-- ---------------------------------------------------------------------------
-- Forma basica y los dominios mal escritos que aparecen en la base (un
-- gmail.com.co rebota y nadie se entera).
create or replace function kardex_pd_correo_valido(p_correo text)
returns boolean language sql immutable as $$
  select coalesce(p_correo, '') ~ '^[a-z0-9._%+''-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$'
     and p_correo !~ '\.\.'
     and split_part(p_correo, '@', 2) not in (
       'gmail.com.co', 'gmail.co', 'gmail.con', 'gmail.cm', 'gmial.com', 'gmai.com', 'gamil.com',
       'gmaill.com', 'hotmial.com', 'hotmal.com', 'hotmail.co', 'hotmail.con', 'hotmil.com',
       'outlok.com', 'outlook.co', 'yaho.com', 'yahoo.co');
$$;
revoke all on function kardex_pd_correo_valido(text) from public, anon;
grant execute on function kardex_pd_correo_valido(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. El correo de una persona (interno: devuelve el correo entero)
-- ---------------------------------------------------------------------------
create or replace function kardex_pd__correo_resuelto(p_cedula text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_ced text := regexp_replace(coalesce(p_cedula, ''), '\D', '', 'g');
  v_correo text;
  v_fuente text;
  v_otros integer;
begin
  if v_ced = '' then
    return jsonb_build_object('ok', false, 'motivo', 'sin_cedula');
  end if;

  -- 1. La hoja de vida: la ficha activa primero.
  select lower(btrim(e.email_personal)) into v_correo
    from employees e
   where regexp_replace(coalesce(e.cedula, ''), '\D', '', 'g') = v_ced
     and nullif(btrim(coalesce(e.email_personal, '')), '') is not null
   order by e.activo desc nulls last, e.created_at desc nulls last
   limit 1;
  if v_correo is not null then
    v_fuente := 'hoja_de_vida';
  end if;

  -- 2. El que quedo en el expediente.
  if v_correo is null then
    select lower(btrim(p.correo)) into v_correo
      from kardex_procesos_disciplinarios p
     where regexp_replace(coalesce(p.empleado_cedula, ''), '\D', '', 'g') = v_ced
       and nullif(btrim(coalesce(p.correo, '')), '') is not null
     order by p.created_at desc nulls last
     limit 1;
    if v_correo is not null then
      v_fuente := 'expediente';
    end if;
  end if;

  if v_correo is null then
    return jsonb_build_object('ok', false, 'motivo', 'sin_correo');
  end if;
  if not kardex_pd_correo_valido(v_correo) then
    return jsonb_build_object('ok', false, 'motivo', 'correo_invalido',
                              'tapado', kardex_pd_tapar(v_correo), 'fuente', v_fuente);
  end if;

  -- Lo tiene otra persona activa: la citacion de uno le llegaria a otro.
  select count(distinct regexp_replace(coalesce(e.cedula, ''), '\D', '', 'g')) into v_otros
    from employees e
   where e.activo = true
     and lower(btrim(coalesce(e.email_personal, ''))) = v_correo
     and regexp_replace(coalesce(e.cedula, ''), '\D', '', 'g') <> v_ced;
  if v_otros > 0 then
    return jsonb_build_object('ok', false, 'motivo', 'correo_compartido',
                              'tapado', kardex_pd_tapar(v_correo), 'fuente', v_fuente,
                              'otros', v_otros);
  end if;

  return jsonb_build_object('ok', true, 'correo', v_correo, 'fuente', v_fuente,
                            'tapado', kardex_pd_tapar(v_correo));
end;
$$;
revoke all on function kardex_pd__correo_resuelto(text) from public, anon, authenticated;

-- Lo que ve la pantalla: tapado, sin el correo entero (para decir a donde va
-- a salir no hace falta mostrarlo).
create or replace function kardex_pd_correo_de(p_proceso_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_ced text;
  v jsonb;
begin
  if not coalesce(kardex_pd_autorizado('ver'), false) then
    raise exception 'No tiene permiso para ver los datos de contacto de los procesos disciplinarios.'
      using errcode = 'insufficient_privilege';
  end if;
  select empleado_cedula into v_ced from kardex_procesos_disciplinarios where id = p_proceso_id;
  if not found then
    return jsonb_build_object('ok', false, 'motivo', 'proceso_no_existe');
  end if;
  v := kardex_pd__correo_resuelto(v_ced);
  return v - 'correo';
end;
$$;
revoke all on function kardex_pd_correo_de(uuid) from public, anon;
grant execute on function kardex_pd_correo_de(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Pegarle el Word a una notificacion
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
  if coalesce(p_ruta, '') !~ ('^notificaciones/' || v.proceso_id::text || '/[A-Za-z0-9._-]+\.docx$') then
    return jsonb_build_object('ok', false, 'motivo', 'ruta_invalida');
  end if;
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
  if v_nombre = '' or v_nombre !~* '\.docx$' or length(v_nombre) > 150 then
    v_nombre := 'citacion_descargos.docx';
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
-- 7. Mandar el correo
-- ---------------------------------------------------------------------------
-- El navegador manda el correo armado con dos marcas: {{LINK}} y {{VENCE}}.
-- Las reemplaza ACA la base, con el link y el vencimiento de esta
-- notificacion: asi el boton del correo no puede apuntar a otra parte.
--
-- Devuelve:
--   {ok:false, motivo}            no se registro nada (datos malos)
--   {ok:true, enviado:false, ...} se registro el intento fallido y por que
--   {ok:true, enviado:true, ...}  quedo en camino a Pabbly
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
                and estado in ('encolado', 'aceptado')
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
        when 'correo_invalido' then 'El correo de la persona esta mal escrito.'
        when 'correo_compartido' then 'Ese correo lo tiene otra persona activa: la citacion le llegaria a ella.'
        else 'No se pudo resolver el correo.' end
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
      'No esta el webhook de Pabbly en el Vault.'
    );
    return jsonb_build_object('ok', true, 'enviado', false, 'motivo', 'sin_webhook',
                              'destino_tapado', v_dest ->> 'tapado');
  end if;

  v_link := kardex_pd_url_base() || '?t=' || v.token;
  v_vence := to_char(v.token_expira_at at time zone 'America/Bogota', 'DD/MM/YYYY');
  v_html := replace(replace(p_html, '{{LINK}}', v_link), '{{VENCE}}', v_vence);
  v_texto := replace(replace(coalesce(p_texto, ''), '{{LINK}}', v_link), '{{VENCE}}', v_vence);

  -- Como el WhatsApp: si Pabbly falla, la notificacion ya creada no se cae.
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
        'empresa', 'COMBUSES S.A.'),
      timeout_milliseconds := 15000
    ) into v_req;

    insert into kardex_pd_notificacion_envios (
      notificacion_id, canal, destino, destino_fuente, estado, proveedor, request_id
    ) values (
      v.id, 'correo', v_dest ->> 'correo', v_dest ->> 'fuente', 'encolado', 'pabbly', v_req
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
-- 8. La descarga, desde el link publico
-- ---------------------------------------------------------------------------
-- Mismo candado que el documento: token vivo + cedula del destinatario.
create or replace function kardex_pd_publica_archivo(p_token text, p_cedula text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v kardex_pd_notificaciones;
  v_tok text := btrim(coalesce(p_token, ''));
  v_ced text := regexp_replace(coalesce(p_cedula, ''), '\D', '', 'g');
begin
  select * into v from kardex_pd_notificaciones where token = v_tok and v_tok <> '';

  if v.id is null or v.anulada_at is not null or v.token_expira_at < now() then
    return jsonb_build_object('ok', false, 'motivo', 'link_no_valido');
  end if;
  if v_ced = '' then
    return jsonb_build_object('ok', false, 'motivo', 'sin_cedula');
  end if;
  if v_ced <> regexp_replace(coalesce(v.destinatario_cedula, ''), '\D', '', 'g') then
    return jsonb_build_object('ok', false, 'motivo', 'no_es_su_documento');
  end if;
  if v.archivo_url is null then
    return jsonb_build_object('ok', false, 'motivo', 'sin_archivo');
  end if;
  if v.archivo_url_expira < now() then
    return jsonb_build_object('ok', false, 'motivo', 'archivo_vencido');
  end if;

  update kardex_pd_notificaciones
     set archivo_descargas = archivo_descargas + 1,
         archivo_primera_descarga_at = coalesce(archivo_primera_descarga_at, now()),
         archivo_ultima_descarga_at = now()
   where id = v.id;

  return jsonb_build_object('ok', true, 'url', v.archivo_url, 'nombre', v.archivo_nombre);
end;
$$;
revoke all on function kardex_pd_publica_archivo(text, text) from public;
grant execute on function kardex_pd_publica_archivo(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 9. El link publico dice si hay archivo para descargar
-- ---------------------------------------------------------------------------
-- La misma funcion de siempre, con dos llaves mas al final.
create or replace function kardex_pd_publica_identificar(p_token text, p_cedula text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v kardex_pd_notificaciones;
  v_tok text := btrim(coalesce(p_token, ''));
  v_ced text := regexp_replace(coalesce(p_cedula, ''), '\D', '', 'g');
begin
  select * into v from kardex_pd_notificaciones where token = v_tok and v_tok <> '';

  if v.id is null or v.anulada_at is not null or v.token_expira_at < now() then
    return jsonb_build_object('ok', false, 'motivo', 'link_no_valido');
  end if;
  if v_ced = '' then
    return jsonb_build_object('ok', false, 'motivo', 'sin_cedula');
  end if;
  if v_ced <> regexp_replace(coalesce(v.destinatario_cedula, ''), '\D', '', 'g') then
    return jsonb_build_object('ok', false, 'motivo', 'no_es_su_documento');
  end if;

  update kardex_pd_notificaciones
     set primer_ingreso_at = coalesce(primer_ingreso_at, now()),
         ultimo_ingreso_at = now(),
         ingresos = ingresos + 1
   where id = v.id;

  return jsonb_build_object(
    'ok', true, 'nombre', v.destinatario_nombre,
    'documento', v.documento, 'titulo', v.documento_titulo,
    'html', v.documento_html, 'huella', v.documento_huella,
    'firmada_at', v.firmada_at,
    'rechazada_at', v.rechazada_at, 'rechazo_motivo', v.rechazo_motivo,
    'tiene_archivo', (v.archivo_url is not null and v.archivo_url_expira >= now()),
    'archivo_nombre', v.archivo_nombre);
end;
$$;
revoke all on function kardex_pd_publica_identificar(text, text) from public;
grant execute on function kardex_pd_publica_identificar(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 10. La ficha: todos los envios (correo y WhatsApp) y las descargas
-- ---------------------------------------------------------------------------
-- Las llaves de antes siguen iguales (el ultimo envio, tapado); se agregan
-- `envios` con todos, y lo del archivo. destino_tapado ahora tapa tambien
-- correos.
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
                      'canal', ev.canal, 'estado', ev.estado, 'proveedor', ev.proveedor,
                      'destino_tapado', kardex_pd_tapar(ev.destino),
                      'destino_fuente', ev.destino_fuente, 'error', ev.error,
                      'created_at', ev.created_at) order by ev.created_at desc)
               from kardex_pd_notificacion_envios ev
              where ev.notificacion_id = n.id), '[]'::jsonb) as envios
      from kardex_pd_notificaciones n
      left join lateral (
        select * from kardex_pd_notificacion_envios ev
         where ev.notificacion_id = n.id
         order by ev.created_at desc limit 1
      ) e on true
     where n.proceso_id = p_proceso_id
       and kardex_pd_autorizado('ver')
  ) x;
$$;
revoke all on function kardex_pd_notificaciones_de(uuid) from public, anon;
grant execute on function kardex_pd_notificaciones_de(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 11. Revisar los envios: ahora tambien los de Pabbly
-- ---------------------------------------------------------------------------
-- Pabbly contesta {"status":"success","message":"Webhook received"} cuando
-- recibe. Eso dice que el correo quedo en manos de Pabbly, no que llego: el
-- estado queda en 'aceptado', nunca en 'entregado'. Lo de WATI sigue igual.
create or replace function kardex_pd_envios_refrescar(p_proceso_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_revisados integer := 0;
  v_aceptados integer := 0;
  v_fallidos integer := 0;
  r record;
  v_resp record;
  v_ok boolean;
begin
  if not coalesce(kardex_pd_autorizado('ver'), false) then
    raise exception 'No tiene permiso para revisar los envios.'
      using errcode = 'insufficient_privilege';
  end if;

  for r in
    select ev.id, ev.request_id, ev.proveedor, ev.created_at
      from kardex_pd_notificacion_envios ev
      join kardex_pd_notificaciones n on n.id = ev.notificacion_id
     where ev.estado = 'encolado'
       and ev.request_id is not null
       and (p_proceso_id is null or n.proceso_id = p_proceso_id)
     limit 200
  loop
    v_revisados := v_revisados + 1;

    select status_code, content into v_resp
      from net._http_response where id = r.request_id;

    -- Recien mandado: pg_net todavia no tiene la respuesta. No es un error.
    if not found and r.created_at > now() - interval '2 minutes' then
      continue;
    end if;

    if not found then
      update kardex_pd_notificacion_envios
         set revisado_at = now(),
             error = case when r.proveedor = 'pabbly'
                          then 'La respuesta de Pabbly ya no estaba guardada cuando se reviso.'
                          else 'La respuesta de WATI ya no estaba guardada cuando se reviso.' end
       where id = r.id;
      continue;
    end if;

    v_ok := v_resp.status_code = 200 and case
      when r.proveedor = 'pabbly' then coalesce(v_resp.content, '') ilike '%"status"%success%'
      else coalesce(v_resp.content, '') ilike '%"result"%true%' end;

    if v_ok then
      update kardex_pd_notificacion_envios
         set estado = 'aceptado', http_status = v_resp.status_code, revisado_at = now(), error = null
       where id = r.id;
      v_aceptados := v_aceptados + 1;
    else
      update kardex_pd_notificacion_envios
         set estado = 'fallido', http_status = v_resp.status_code,
             error = left(coalesce(v_resp.content, 'sin respuesta'), 300),
             revisado_at = now()
       where id = r.id;
      v_fallidos := v_fallidos + 1;
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'revisados', v_revisados,
                            'aceptados', v_aceptados, 'fallidos', v_fallidos);
end;
$$;
revoke all on function kardex_pd_envios_refrescar(uuid) from public, anon;
grant execute on function kardex_pd_envios_refrescar(uuid) to authenticated;

commit;

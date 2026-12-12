-- ============================================================================
-- Kardex / ERP Combuses -- Procesos disciplinarios: notificar por link
--
-- POR QUE
-- El modulo disciplinario no notificaba nada. Armaba la citacion en Word y la
-- firma se recogia en persona, en papel o en la pantalla del que la llevaba.
-- No existia el concepto de "notificado": ni la fecha, ni constancia de que
-- se mando, ni acuse de que llego. Lo que probaba la notificacion era la
-- memoria de quien la entrego.
--
-- Esto agrega la via electronica: se manda un link al celular, la persona
-- abre el documento, se identifica con su cedula y firma el recibido ahi
-- mismo. Lo que queda escrito es a quien se le mando, por donde, cuando lo
-- abrio, y la firma con la huella del documento exacto que vio.
--
-- EL DOCUMENTO SE CONGELA
-- documento_html guarda el documento tal como se le mostro, y
-- documento_huella su sha-256. Son dos razones:
--   1) Una firma vale por lo que se firmo. Si el link leyera el proceso en
--      vivo, cambiarle el motivo manana le cambiaria el documento a una
--      notificacion ya firmada -- y la firma quedaria amparando un texto que
--      la persona nunca vio.
--   2) La funcion publica no toca kardex_procesos_disciplinarios. No lo lee
--      ni necesita permiso sobre esa tabla: todo lo que el link muestra esta
--      aca. Un token filtrado no abre el expediente, abre un documento.
--
-- LO QUE EL LINK NO PUEDE HACER
-- No crea procesos, no los cambia, no cambia de estado el proceso, no ve
-- otros procesos de la persona ni los de nadie mas, y no decide nada. Solo
-- deja dos rastros: que se abrio y que se firmo (o que se nego a firmar).
--
-- EL CELULAR SE LEE DE LA AGENDA DEL BIOMETRICO
-- contactos_whatsapp es la agenda que mantiene el biometrico: la persona
-- confirmo ese numero cuando marco asistencia. Es el dato mas fresco que hay
-- y manda siempre. Cuando no esta ahi se cae al telefono de la hoja de vida
-- (employees.telefono), que cubre 97 personas mas pero puede estar viejo.
-- Ninguna tabla de celulares se crea aca -- se leen las que ya existen.
--
-- WHATSAPP SALE APAGADO, A PROPOSITO
-- El envio usa la misma via que ya funciona en esta base: el token de WATI en
-- el Vault y net.http_post, igual que notificar_comprobante_whatsapp. Lo que
-- falta no es codigo: es una plantilla aprobada por Meta. La unica aprobada
-- hoy ('comprobar') tiene el texto de un comprobante de asistencia y mandaria
-- un disparate en una citacion a descargos. Mientras no exista la plantilla,
-- kardex_pd_wati_activo() devuelve false: la notificacion y el link se crean
-- igual y se copian a mano al WhatsApp, que es como se usan los otros links
-- del ERP. El dia que Meta apruebe, se cambian dos funciones de una linea.
--
-- EL CORREO
-- Queda la estructura, no el envio: canal ya acepta 'correo' y los envios son
-- una tabla aparte, de varias filas por notificacion. Cuando se decida si es
-- Microsoft 365 con aplicacion registrada o SMTP, entra un canal mas sin
-- tocar nada de esto.
--
-- RIESGO ACEPTADO
-- Un link que llega por WhatsApp puede reenviarse. Por eso el mensaje no
-- cuenta de que se trata, el documento no se abre sin la cedula de su
-- destinatario, y el token vence. Quien tenga el link Y la cedula de la
-- persona ve ese documento: es el mismo riesgo del sobre que se entrega en
-- porteria, y menos que el de un PDF suelto en un correo compartido -- hay 5
-- correos que comparten 16 empleados.
--
-- Seguro de re-ejecutar.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. La notificacion
-- ---------------------------------------------------------------------------
create table if not exists kardex_pd_notificaciones (
  id uuid primary key default gen_random_uuid(),
  proceso_id uuid not null references kardex_procesos_disciplinarios(id) on delete cascade,

  -- Solo los dos documentos que tienen plazo: la citacion, porque la persona
  -- necesita tiempo para preparar su defensa, y la decision, porque desde que
  -- se notifica corre el termino del recurso de reposicion (RIT art. 106
  -- num. 9). El acta de descargos se firma en la diligencia, donde la persona
  -- ya esta presente.
  documento text not null check (documento in ('citacion', 'decision')),

  -- A quien, copiado el dia de la notificacion. Igual que en el proceso: es
  -- un documento que se firma, y si manana cambia de cargo el papel firmado
  -- tiene que seguir diciendo lo que decia.
  destinatario_nombre text,
  destinatario_cedula text not null,

  -- El documento congelado (ver el encabezado).
  documento_titulo text not null,
  documento_html text not null,
  documento_huella text not null,

  -- El link.
  token text not null unique,
  token_expira_at timestamptz not null,

  -- Rastro de apertura. No prueba que lo leyo, prueba que lo abrio -- que es
  -- mas de lo que hoy se puede probar de una notificacion en papel.
  primer_ingreso_at timestamptz,
  ultimo_ingreso_at timestamptz,
  ingresos integer not null default 0,

  -- El desenlace. La evidencia de la firma NO vive aca: vive en
  -- kardex_procesos_disc_firmas, que es la tabla que ya estaba hecha para eso
  -- (huella, hora del servidor, dispositivo, testigo). firma_id la enlaza.
  firma_id uuid references kardex_procesos_disc_firmas(id),
  firmada_at timestamptz,

  -- Negarse a firmar no invalida la notificacion, siempre que quede anotado
  -- (RIT art. 106 num. 10). Esto es esa anotacion, hecha por la persona.
  rechazada_at timestamptz,
  rechazo_motivo text,

  -- Apagar el link sin borrar nada: la notificacion se mando y eso no se
  -- deshace. Anular solo impide que se siga abriendo.
  anulada_at timestamptz,
  anulada_por_email text,

  creada_por_email text,
  creada_por_nombre text,
  created_at timestamptz not null default now(),

  -- Una citacion lleva el anexo de pruebas con las fotos incrustadas como
  -- data URI (igual que la impresa: el enlace del bucket expira). Seis fotos
  -- de celular rasterizadas pesan un par de megas en base64, asi que 400.000
  -- dejaba fuera justo las citaciones que mas falta hace notificar. El tope
  -- esta para que una citacion imposible de bajar por datos moviles no entre:
  -- esa se entrega en fisico, y la vista lo dice antes de intentarlo.
  constraint kardex_pd_notif_html_tamano
    check (length(documento_html) between 200 and 6000000)
);

comment on table kardex_pd_notificaciones is
  'Notificacion electronica de un documento disciplinario por link. Guarda el '
  'documento congelado que se le mostro y el rastro de apertura y firma.';

-- ---------------------------------------------------------------------------
-- 2. Los envios
-- ---------------------------------------------------------------------------
-- Tabla aparte y no columnas en la notificacion: una notificacion puede
-- salir por WhatsApp y por correo, reintentarse, y cada intento tiene su
-- propio estado. Con columnas, el segundo intento borra el rastro del
-- primero -- y el rastro del intento fallido es justo el que se necesita
-- cuando alguien dice que no le llego.
create table if not exists kardex_pd_notificacion_envios (
  id uuid primary key default gen_random_uuid(),
  notificacion_id uuid not null references kardex_pd_notificaciones(id) on delete cascade,

  canal text not null check (canal in ('whatsapp', 'correo')),

  -- El destino tal como se uso. Hace falta para poder responder "se mando a
  -- este numero" cuando la persona dice que ese no es su celular.
  destino text not null,
  destino_fuente text,              -- agenda | hoja_de_vida

  -- encolado: pg_net acepto el POST. aceptado: el proveedor respondio que si.
  -- entregado y leido quedan para cuando entre el webhook de WATI, que es lo
  -- unico que sabe si el telefono lo recibio.
  estado text not null check (estado in ('encolado', 'aceptado', 'entregado', 'leido', 'fallido')),
  proveedor text,                   -- wati | graph | smtp
  plantilla text,

  -- Para cruzar la respuesta: net._http_response.id.
  request_id bigint,
  http_status integer,
  error text,

  created_at timestamptz not null default now(),
  revisado_at timestamptz
);

comment on table kardex_pd_notificacion_envios is
  'Cada intento de entrega de una notificacion disciplinaria, con su estado.';

create index if not exists idx_pd_notif_proceso on kardex_pd_notificaciones (proceso_id);
create index if not exists idx_pd_notif_token on kardex_pd_notificaciones (token);
create index if not exists idx_pd_notif_cedula on kardex_pd_notificaciones (destinatario_cedula);
create index if not exists idx_pd_notif_envios_notif on kardex_pd_notificacion_envios (notificacion_id);
create index if not exists idx_pd_notif_envios_req on kardex_pd_notificacion_envios (request_id)
  where request_id is not null;

-- ---------------------------------------------------------------------------
-- 3. La firma recogida por el link
-- ---------------------------------------------------------------------------
-- kardex_procesos_disc_firmas guarda firma_url, "imagen de la firma en el
-- bucket". Por el link no se puede: el bucket 'procesos-disciplinarios' solo
-- lo escribe una cuenta autorizada (policy rw_procesos_disciplinarios) y
-- abrirselo a anon para esto seria abrirlo para todo. La firma viaja y se
-- guarda como PNG en texto, igual que en las sesiones de induccion.
alter table kardex_procesos_disc_firmas
  add column if not exists firma_png text;

alter table kardex_procesos_disc_firmas
  drop constraint if exists kardex_pd_firmas_png_tamano;
alter table kardex_procesos_disc_firmas
  add constraint kardex_pd_firmas_png_tamano
  check (length(coalesce(firma_png, '')) <= 300000);

-- Por donde entro la firma. Sin esto, una firma recogida por link y una
-- recogida en el mostrador se leen igual, y no es lo mismo: en la presencial
-- hay un operador que da fe, en la del link hay un token y una cedula.
alter table kardex_procesos_disc_firmas
  add column if not exists via text;
alter table kardex_procesos_disc_firmas
  drop constraint if exists kardex_pd_firmas_via_check;
alter table kardex_procesos_disc_firmas
  add constraint kardex_pd_firmas_via_check
  check (via is null or via in ('presencial', 'link'));

comment on column kardex_procesos_disc_firmas.firma_png is
  'La firma como PNG en texto (data URL). El link no puede escribir en el bucket.';
comment on column kardex_procesos_disc_firmas.via is
  'presencial = la recogio un operador con su sesion; link = la puso la persona desde su celular.';

-- ---------------------------------------------------------------------------
-- 4. RLS
-- ---------------------------------------------------------------------------
-- Mismo criterio que el resto del modulo: todo pregunta por
-- kardex_pd_autorizado(). Solo hay policies de SELECT. Escribir es siempre a
-- traves de las funciones de mas abajo, que validan el permiso y dejan el
-- rastro de quien lo hizo; una policy de insert permitiria crear una
-- notificacion con el documento que se quiera y sin rastro.
alter table kardex_pd_notificaciones enable row level security;
alter table kardex_pd_notificacion_envios enable row level security;

drop policy if exists kardex_pd_notificaciones_sel on kardex_pd_notificaciones;
create policy kardex_pd_notificaciones_sel on kardex_pd_notificaciones
  for select to authenticated using (kardex_pd_autorizado('ver'));

drop policy if exists kardex_pd_notificacion_envios_sel on kardex_pd_notificacion_envios;
create policy kardex_pd_notificacion_envios_sel on kardex_pd_notificacion_envios
  for select to authenticated using (kardex_pd_autorizado('ver'));

-- ---------------------------------------------------------------------------
-- 5. El token
-- ---------------------------------------------------------------------------
-- 32 hex = 122 bits de azar, igual que los demas links del ERP. Se arma con
-- gen_random_uuid y no con gen_random_bytes para no depender de en que schema
-- quedo pgcrypto.
create or replace function kardex_pd_token_nuevo()
returns text language sql volatile as $$
  select replace(gen_random_uuid()::text, '-', '');
$$;

revoke all on function kardex_pd_token_nuevo() from public, anon;

-- 30 dias. Mas que los 15 de una induccion: la citacion se abre a los pocos
-- dias, pero la decision tiene detras el termino del recurso de reposicion y
-- el expediente se revisa despues. Menos de 30 dejaria el link muerto antes
-- de que termine el proceso que documenta.
create or replace function kardex_pd_dias_token()
returns integer language sql immutable as $$ select 30; $$;

revoke all on function kardex_pd_dias_token() from public, anon;
grant execute on function kardex_pd_dias_token() to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Los dos interruptores de WhatsApp
-- ---------------------------------------------------------------------------
-- Mismo mecanismo que kardex_pd_marcha_blanca: una funcion de una linea que
-- se cambia sin tocar nada mas.
--
--   ENCENDER WHATSAPP  ->  select true
--
-- Encenderlo sin la plantilla aprobada no manda nada: WATI responde que la
-- plantilla no existe y el envio queda 'fallido'. Mientras esta apagado, el
-- link se crea igual y se copia a mano.
create or replace function kardex_pd_wati_activo()
returns boolean language sql immutable as $$ select false; $$;

revoke all on function kardex_pd_wati_activo() from public, anon;
grant execute on function kardex_pd_wati_activo() to authenticated;

-- El nombre de la plantilla aprobada en WATI y el numero desde el que sale.
-- El numero es el mismo de los comprobantes del biometrico: es la linea de
-- WhatsApp de la empresa, no un dato reservado.
create or replace function kardex_pd_wati_plantilla()
returns text language sql immutable as $$ select 'notificacion_disciplinaria'::text; $$;

create or replace function kardex_pd_wati_numero()
returns text language sql immutable as $$ select '573160235197'::text; $$;

revoke all on function kardex_pd_wati_plantilla() from public, anon;
revoke all on function kardex_pd_wati_numero() from public, anon;
grant execute on function kardex_pd_wati_plantilla() to authenticated;
grant execute on function kardex_pd_wati_numero() to authenticated;

-- La direccion del link. Vive en una funcion y no repartida por el codigo
-- para que el dia que el ERP cambie de dominio no queden links viejos
-- apuntando a ninguna parte.
create or replace function kardex_pd_url_base()
returns text language sql immutable as $$
  select 'https://desarrollocombuses.github.io/kardexcombuses/notificacion.html'::text;
$$;

revoke all on function kardex_pd_url_base() from public, anon;
grant execute on function kardex_pd_url_base() to authenticated;

-- ---------------------------------------------------------------------------
-- 7. De donde sale el celular
-- ---------------------------------------------------------------------------
-- La agenda del biometrico manda: ese numero lo confirmo la persona al marcar
-- asistencia. El telefono de la hoja de vida es el respaldo -- cubre 97
-- personas mas, pero en 20 casos dice otro numero que el de la agenda, y en
-- esos 20 el de la agenda es el que la persona uso de ultimas.
--
-- Devuelve un celular, que es dato personal: exige el permiso del modulo.
create or replace function kardex_pd_celular_de(p_cedula text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_ced text := regexp_replace(coalesce(p_cedula, ''), '\D', '', 'g');
  v_cel text;
begin
  if not coalesce(kardex_pd_autorizado('ver'), false) then
    raise exception 'No tiene permiso para ver los datos de contacto de los procesos disciplinarios.'
      using errcode = 'insufficient_privilege';
  end if;

  if v_ced = '' then
    return jsonb_build_object('ok', false, 'motivo', 'sin_cedula');
  end if;

  select c.celular into v_cel from contactos_whatsapp c where c.dni = v_ced;
  if coalesce(v_cel, '') ~ '^3[0-9]{9}$' then
    return jsonb_build_object('ok', true, 'celular', v_cel, 'fuente', 'agenda');
  end if;

  select regexp_replace(coalesce(e.telefono, ''), '\D', '', 'g') into v_cel
    from employees e
   where regexp_replace(coalesce(e.cedula, ''), '\D', '', 'g') = v_ced
     and e.activo = true
   order by e.created_at nulls last
   limit 1;
  if coalesce(v_cel, '') ~ '^3[0-9]{9}$' then
    return jsonb_build_object('ok', true, 'celular', v_cel, 'fuente', 'hoja_de_vida');
  end if;

  return jsonb_build_object('ok', false, 'motivo', 'sin_celular');
end;
$$;

revoke all on function kardex_pd_celular_de(text) from public, anon;
grant execute on function kardex_pd_celular_de(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. El guard, con la puerta de la firma por link
-- ---------------------------------------------------------------------------
-- kardex_pd_guard es un trigger de sentencia sobre las tres tablas del
-- modulo y exige kardex_pd_autorizado(). El trabajador que firma por link no
-- tiene cuenta en el ERP: llega como anon con un token. SECURITY DEFINER
-- salta RLS pero NO salta un trigger, asi que sin esta puerta su firma no
-- puede entrar a kardex_procesos_disc_firmas.
--
-- La puerta es un ajuste local a la transaccion que solo pone
-- kardex_pd_publica_firmar / _no_firmar, y SOLO abre el insert de una firma:
-- ni editar el proceso, ni borrar, ni tocar las pruebas.
--
-- Que mire tg_op y tg_table_name no es adorno. La primera version solo miraba
-- el ajuste, y la prueba de regresion encontro el agujero: set_config con
-- is_local dura hasta el final de la TRANSACCION, no hasta el final de la
-- funcion que lo puso. Dentro de una misma transaccion, cualquier escritura
-- posterior a una firma pasaba de largo -- se comprobo editando el motivo de
-- un proceso desde una cuenta sin permiso, y lo dejo. En PostgREST cada
-- peticion es su propia transaccion y el caso no se daba hoy, pero el dia que
-- algo encadene dos operaciones el guard se habria abierto sin que nadie lo
-- note. Ahora hay tres candados:
--   - la puerta solo vale para insertar en kardex_procesos_disc_firmas;
--   - la funcion que la abre la cierra en la linea siguiente al insert;
--   - RLS sigue encima: una cuenta con sesion pero sin permiso choca con la
--     policy de insert, que exige kardex_pd_autorizado.
create or replace function kardex_pd_guard()
returns trigger
language plpgsql
as $$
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

  if not coalesce(kardex_pd_autorizado(v_accion) or kardex_pd_autorizado('editar'), false) then
    raise exception 'Procesos disciplinarios esta en marcha blanca: solo la cuenta autorizada puede modificarlo.'
      using errcode = 'insufficient_privilege';
  end if;
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. Notificar
-- ---------------------------------------------------------------------------
-- El navegador manda el documento ya armado. Tiene que ser asi: el documento
-- lo construye js/documentos-disciplinarios.js con el texto que redacto el
-- area juridica, y rehacerlo en SQL seria tener el mismo documento escrito
-- dos veces y que se desincronicen -- ya paso con la funcion de los dias de
-- suspension, que la pantalla sabia leer y el documento no.
--
-- La huella la calcula el SERVIDOR sobre el HTML que guarda, no el navegador.
-- Una huella que manda el cliente no prueba nada: prueba lo que el cliente
-- quiso decir que mando.
create or replace function kardex_pd_notificar(
  p_proceso_id uuid,
  p_documento text,
  p_documento_titulo text,
  p_documento_html text,
  p_creada_por_nombre text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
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

  if coalesce(p_documento, '') not in ('citacion', 'decision') then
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
            case p_documento when 'citacion' then 'una citación a diligencia de descargos'
                             else 'una decisión disciplinaria' end),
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
$$;

revoke all on function kardex_pd_notificar(uuid, text, text, text, text) from public, anon;
grant execute on function kardex_pd_notificar(uuid, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 10. Ver las notificaciones de un proceso
-- ---------------------------------------------------------------------------
-- Sin el HTML: son varios KB por notificacion y la ficha no lo pinta. Para
-- verlo esta kardex_pd_notificacion_documento.
--
-- El celular va tapado. La ficha solo necesita decir "se mando al 3xx***4321"
-- para que Gestion Humana reconozca si es el numero correcto; mostrarlo
-- entero reparte un dato personal por la pantalla sin que haga falta.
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
           case when e.destino ~ '^3[0-9]{9}$'
                then left(e.destino, 3) || '***' || right(e.destino, 4)
                else e.destino end as destino_tapado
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

-- El documento exacto que se le mostro, con su huella. Es lo que se lleva al
-- expediente cuando hay que probar que se notifico.
create or replace function kardex_pd_notificacion_documento(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v kardex_pd_notificaciones;
begin
  if not coalesce(kardex_pd_autorizado('ver'), false) then
    raise exception 'No tiene permiso para ver los procesos disciplinarios.'
      using errcode = 'insufficient_privilege';
  end if;

  select * into v from kardex_pd_notificaciones where id = p_id;
  if v.id is null then
    return jsonb_build_object('ok', false, 'motivo', 'no_existe');
  end if;

  return jsonb_build_object(
    'ok', true, 'documento', v.documento, 'titulo', v.documento_titulo,
    'html', v.documento_html, 'huella', v.documento_huella,
    'destinatario', v.destinatario_nombre, 'created_at', v.created_at,
    'firmada_at', v.firmada_at, 'rechazada_at', v.rechazada_at,
    'rechazo_motivo', v.rechazo_motivo);
end;
$$;

revoke all on function kardex_pd_notificacion_documento(uuid) from public, anon;
grant execute on function kardex_pd_notificacion_documento(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 11. Apagar un link
-- ---------------------------------------------------------------------------
-- NO borra nada. La notificacion se mando y eso no se deshace; lo que se
-- apaga es la posibilidad de seguir abriendo el link. Una que ya se firmo no
-- se anula: eso borraria el valor de la firma.
create or replace function kardex_pd_notificacion_anular(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v kardex_pd_notificaciones;
begin
  if not coalesce(kardex_pd_autorizado('editar'), false) then
    raise exception 'No tiene permiso para anular notificaciones.'
      using errcode = 'insufficient_privilege';
  end if;

  select * into v from kardex_pd_notificaciones where id = p_id;
  if v.id is null then
    return jsonb_build_object('ok', false, 'motivo', 'no_existe');
  end if;
  if v.firmada_at is not null then
    return jsonb_build_object('ok', false, 'motivo', 'ya_firmada');
  end if;
  if v.anulada_at is not null then
    return jsonb_build_object('ok', false, 'motivo', 'ya_anulada');
  end if;

  update kardex_pd_notificaciones
     set anulada_at = now(),
         anulada_por_email = lower(coalesce(auth.jwt() ->> 'email', ''))
   where id = p_id;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function kardex_pd_notificacion_anular(uuid) from public, anon;
grant execute on function kardex_pd_notificacion_anular(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 12. Saber si WATI lo acepto
-- ---------------------------------------------------------------------------
-- net.http_post solo encola: devuelve un numero de peticion, no un resultado.
-- La respuesta aparece despues en net._http_response, que Supabase purga a
-- las pocas horas. Esta funcion la lee mientras esta y deja escrito lo que
-- dijo; si ya se purgo, lo deja anotado en vez de inventar un resultado.
--
-- 'aceptado' significa que WATI recibio el mensaje, no que el telefono lo
-- tenga. Para eso hace falta el webhook de WATI (Delivered / Read), que es
-- configuracion del portal y entra en los estados 'entregado' y 'leido' sin
-- tocar esta tabla.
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
begin
  if not coalesce(kardex_pd_autorizado('ver'), false) then
    raise exception 'No tiene permiso para revisar los envios.'
      using errcode = 'insufficient_privilege';
  end if;

  for r in
    select ev.id, ev.request_id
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

    if not found then
      update kardex_pd_notificacion_envios
         set revisado_at = now(),
             error = 'La respuesta de WATI ya no estaba guardada cuando se reviso.'
       where id = r.id;
    elsif v_resp.status_code = 200
      and coalesce(v_resp.content, '') ilike '%"result"%true%' then
      update kardex_pd_notificacion_envios
         set estado = 'aceptado', http_status = v_resp.status_code, revisado_at = now()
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

-- ---------------------------------------------------------------------------
-- 13. Las publicas: las unicas que puede llamar anon
-- ---------------------------------------------------------------------------
-- Las tres juntas son toda la superficie que queda expuesta. Ninguna lee
-- kardex_procesos_disciplinarios ni employees: solo la fila de
-- kardex_pd_notificaciones cuyo token traiga quien llama.
--
-- Lo que SI puede hacer quien tenga un token valido y la cedula correcta: ver
-- ese documento y firmarlo. Eso es el proposito. Lo que no puede: ver otro
-- documento, saber si una cedula existe en la empresa, ni cambiar el proceso.

-- Abrir el link. No dice de quien es ni de que se trata: solo que el link
-- sirve y que clase de documento espera. El nombre y el contenido salen
-- despues de la cedula.
create or replace function kardex_pd_publica_obtener(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v kardex_pd_notificaciones;
  v_tok text := btrim(coalesce(p_token, ''));
begin
  if v_tok = '' then
    return jsonb_build_object('ok', false, 'motivo', 'no_existe');
  end if;

  select * into v from kardex_pd_notificaciones where token = v_tok;

  if v.id is null then
    return jsonb_build_object('ok', false, 'motivo', 'no_existe');
  end if;
  if v.anulada_at is not null then
    return jsonb_build_object('ok', false, 'motivo', 'anulada');
  end if;
  if v.token_expira_at < now() then
    return jsonb_build_object('ok', false, 'motivo', 'vencida');
  end if;

  return jsonb_build_object('ok', true, 'documento', v.documento,
                            'vence_at', v.token_expira_at,
                            'firmada', v.firmada_at is not null,
                            'rechazada', v.rechazada_at is not null);
end;
$$;

revoke all on function kardex_pd_publica_obtener(text) from public, anon;
grant execute on function kardex_pd_publica_obtener(text) to anon, authenticated;

-- Identificarse. Solo responde por la cedula del destinatario de ESE
-- documento; a cualquier otra le dice que el documento no es suyo, sin decir
-- si esa cedula existe en la empresa ni de quien es el documento.
--
-- Deja el rastro de que lo abrio. Es lo que hoy no existe: de una citacion
-- en papel no se puede probar que la persona la tuvo en la mano.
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
    'rechazada_at', v.rechazada_at, 'rechazo_motivo', v.rechazo_motivo);
end;
$$;

revoke all on function kardex_pd_publica_identificar(text, text) from public, anon;
grant execute on function kardex_pd_publica_identificar(text, text) to anon, authenticated;

-- Firmar el recibido. Una sola vez: una firma que se puede reemplazar no
-- prueba nada. La evidencia va a kardex_procesos_disc_firmas con la huella
-- del documento que se mostro y la hora del SERVIDOR -- no la del telefono,
-- que el firmante puede cambiar.
create or replace function kardex_pd_publica_firmar(
  p_token text, p_cedula text, p_firma text, p_dispositivo text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v kardex_pd_notificaciones;
  v_tok text := btrim(coalesce(p_token, ''));
  v_ced text := regexp_replace(coalesce(p_cedula, ''), '\D', '', 'g');
  v_firma_id uuid;
begin
  select * into v from kardex_pd_notificaciones where token = v_tok and v_tok <> '';

  if v.id is null or v.anulada_at is not null or v.token_expira_at < now() then
    return jsonb_build_object('ok', false, 'motivo', 'link_no_valido');
  end if;
  if v_ced = '' or v_ced <> regexp_replace(coalesce(v.destinatario_cedula, ''), '\D', '', 'g') then
    return jsonb_build_object('ok', false, 'motivo', 'no_es_su_documento');
  end if;
  if v.firmada_at is not null then
    return jsonb_build_object('ok', false, 'motivo', 'ya_firmada', 'firmada_at', v.firmada_at);
  end if;
  if v.rechazada_at is not null then
    return jsonb_build_object('ok', false, 'motivo', 'ya_rechazada');
  end if;
  if coalesce(length(btrim(coalesce(p_firma, ''))), 0) < 100 then
    return jsonb_build_object('ok', false, 'motivo', 'sin_firma');
  end if;
  if length(p_firma) > 300000 then
    return jsonb_build_object('ok', false, 'motivo', 'firma_muy_grande');
  end if;

  -- La puerta del guard, local a esta transaccion (ver el punto 8).
  perform set_config('kardex.pd_firma_link', 'si', true);

  insert into kardex_procesos_disc_firmas (
    proceso_id, documento, estado, firma_png, documento_huella,
    firmante_nombre, firmante_cedula, dispositivo, via
  ) values (
    v.proceso_id, v.documento, 'firmo', p_firma, v.documento_huella,
    v.destinatario_nombre, v.destinatario_cedula,
    left(coalesce(nullif(btrim(coalesce(p_dispositivo, '')), ''), 'desconocido'), 300),
    'link'
  )
  returning id into v_firma_id;

  -- Cerrarla de inmediato: el ajuste vive hasta el final de la transaccion.
  perform set_config('kardex.pd_firma_link', '', true);

  update kardex_pd_notificaciones
     set firmada_at = now(), firma_id = v_firma_id,
         ultimo_ingreso_at = now()
   where id = v.id;

  return jsonb_build_object('ok', true, 'nombre', v.destinatario_nombre);
end;
$$;

revoke all on function kardex_pd_publica_firmar(text, text, text, text) from public, anon;
grant execute on function kardex_pd_publica_firmar(text, text, text, text) to anon, authenticated;

-- Negarse a firmar. El RIT (art. 106 num. 10) dice que la negativa no
-- invalida la notificacion siempre que quede la anotacion. Esta es esa
-- anotacion, puesta por la persona y no por quien la notifica -- que es mas
-- de lo que da el papel, donde la constancia de la negativa la escribe
-- justamente la otra parte.
create or replace function kardex_pd_publica_no_firmar(
  p_token text, p_cedula text, p_motivo text default null, p_dispositivo text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v kardex_pd_notificaciones;
  v_tok text := btrim(coalesce(p_token, ''));
  v_ced text := regexp_replace(coalesce(p_cedula, ''), '\D', '', 'g');
  v_firma_id uuid;
  v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
begin
  select * into v from kardex_pd_notificaciones where token = v_tok and v_tok <> '';

  if v.id is null or v.anulada_at is not null or v.token_expira_at < now() then
    return jsonb_build_object('ok', false, 'motivo', 'link_no_valido');
  end if;
  if v_ced = '' or v_ced <> regexp_replace(coalesce(v.destinatario_cedula, ''), '\D', '', 'g') then
    return jsonb_build_object('ok', false, 'motivo', 'no_es_su_documento');
  end if;
  if v.firmada_at is not null then
    return jsonb_build_object('ok', false, 'motivo', 'ya_firmada', 'firmada_at', v.firmada_at);
  end if;
  if v.rechazada_at is not null then
    return jsonb_build_object('ok', false, 'motivo', 'ya_rechazada');
  end if;

  perform set_config('kardex.pd_firma_link', 'si', true);

  insert into kardex_procesos_disc_firmas (
    proceso_id, documento, estado, motivo_no_firma, documento_huella,
    firmante_nombre, firmante_cedula, dispositivo, via
  ) values (
    v.proceso_id, v.documento, 'no_firmo', left(coalesce(v_motivo, 'No dio motivo.'), 1000),
    v.documento_huella, v.destinatario_nombre, v.destinatario_cedula,
    left(coalesce(nullif(btrim(coalesce(p_dispositivo, '')), ''), 'desconocido'), 300),
    'link'
  )
  returning id into v_firma_id;

  -- Cerrarla de inmediato: el ajuste vive hasta el final de la transaccion.
  perform set_config('kardex.pd_firma_link', '', true);

  update kardex_pd_notificaciones
     set rechazada_at = now(), rechazo_motivo = v_motivo, firma_id = v_firma_id,
         ultimo_ingreso_at = now()
   where id = v.id;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function kardex_pd_publica_no_firmar(text, text, text, text) from public, anon;
grant execute on function kardex_pd_publica_no_firmar(text, text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Para comprobar como quedo (con la llave publicable, no con el CLI):
--   kardex_pd_celular_de            -> 42501
--   kardex_pd_notificar             -> 42501
--   kardex_pd_notificaciones_de     -> 42501
--   kardex_pd_publica_obtener('x')  -> {"ok": false, "motivo": "no_existe"}
-- ---------------------------------------------------------------------------

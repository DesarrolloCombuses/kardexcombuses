-- ---------------------------------------------------------------------------
-- Descargos: cuestionario pregunta por pregunta, y el acta por link
--
-- POR QUE. La diligencia de descargos se guardaba en UN campo de texto libre
-- (`acta_descargos`). Eso tiene dos consecuencias que se ven en los datos:
--
--   - De los 298 cuestionarios escritos, 137 usan "R/", 93 escriben
--     "RESPUESTA", 43 "PREGUNTA" y 103 no marcan la respuesta de ninguna
--     forma. Cada quien lo escribe distinto, y lo que el trabajador contesto
--     a cada pregunta no se puede leer por separado ni contar.
--   - El art. 106 num. 2 del RIT da derecho a ser oido sobre CADA hecho. Con
--     un solo campo no hay forma de mostrar que se pregunto por todos.
--
-- Esta tabla guarda la pregunta y su respuesta, en orden. `acta_descargos`
-- NO se toca: los 298 que ya estan escritos siguen imprimiendose tal cual,
-- y el acta usa esta tabla solo cuando el proceso tiene preguntas aca. No se
-- migra nada automaticamente a proposito -- con cuatro convenciones
-- distintas, partir el texto viejo a ciegas pondria una respuesta debajo de
-- la pregunta equivocada, y eso en un acta firmada es peor que dejarla como
-- esta. La vista ofrece partirla, la muestra, y la guarda solo si quien la
-- escribio la aprueba.
--
-- Y SE HABILITA EL ACTA EN EL LINK. La notificacion por link ya existe
-- (v1.226.0) pero solo acepta 'citacion' y 'decision'. Falta justo el
-- documento en el que la firma del trabajador dice algo distinto de
-- "recibi": que lo que quedo escrito es lo que el declaro. Con el acta
-- habilitada, la persona abre el link con su cedula, lee pregunta por
-- pregunta y firma, y queda la hora del servidor, el aparato y la huella
-- del documento exacto que vio.
--
-- OJO CON LO QUE ESTO NO ES. Firmar el acta por link no es rendir
-- descargos por link: la diligencia del art. 106 es presencial y la
-- conduce quien dirige. El link sirve para la constancia de conformidad
-- con lo escrito, y para la firma cuando el trabajador se fue sin firmar.
-- El ERP no deja notificar el acta de un proceso en el que no se registro
-- que la persona comparecio.
--
-- La MISMA proteccion que las otras tablas del modulo: RLS con
-- kardex_pd_autorizado() y el trigger kardex_pd_guard().
-- ---------------------------------------------------------------------------

begin;

-- 1. El cuestionario -----------------------------------------------------

create table if not exists public.kardex_procesos_disc_preguntas (
  id uuid primary key default gen_random_uuid(),
  proceso_id uuid not null
    references public.kardex_procesos_disciplinarios(id) on delete cascade,
  orden integer not null default 0,
  pregunta text not null check (btrim(pregunta) <> ''),
  -- Nula a proposito: el cuestionario se puede preparar ANTES de la
  -- diligencia y llenarse en vivo. Una pregunta sin respuesta se imprime
  -- con la respuesta en blanco, que es exactamente lo que es.
  respuesta text,
  created_at timestamptz not null default now(),
  creado_por_email text
);

create index if not exists kardex_pd_preguntas_proceso_idx
  on public.kardex_procesos_disc_preguntas (proceso_id, orden);

alter table public.kardex_procesos_disc_preguntas enable row level security;

drop policy if exists kardex_pd_preguntas_sel on public.kardex_procesos_disc_preguntas;
drop policy if exists kardex_pd_preguntas_ins on public.kardex_procesos_disc_preguntas;
drop policy if exists kardex_pd_preguntas_upd on public.kardex_procesos_disc_preguntas;
drop policy if exists kardex_pd_preguntas_del on public.kardex_procesos_disc_preguntas;

create policy kardex_pd_preguntas_sel on public.kardex_procesos_disc_preguntas
  for select using (kardex_pd_autorizado('ver'));
create policy kardex_pd_preguntas_ins on public.kardex_procesos_disc_preguntas
  for insert with check (kardex_pd_autorizado('agregar') or kardex_pd_autorizado('editar'));
create policy kardex_pd_preguntas_upd on public.kardex_procesos_disc_preguntas
  for update using (kardex_pd_autorizado('editar')) with check (kardex_pd_autorizado('editar'));
create policy kardex_pd_preguntas_del on public.kardex_procesos_disc_preguntas
  for delete using (kardex_pd_autorizado('borrar') or kardex_pd_autorizado('editar'));

drop trigger if exists trg_pd_guard on public.kardex_procesos_disc_preguntas;
create trigger trg_pd_guard
  before insert or update or delete on public.kardex_procesos_disc_preguntas
  for each statement execute function public.kardex_pd_guard();

-- Las llaves publicas no tocan esta tabla (ver supabase_revoke_anon: en
-- Supabase hay que nombrar anon explicitamente, "public" no lo incluye).
revoke all on public.kardex_procesos_disc_preguntas from public, anon;
grant select, insert, update, delete
  on public.kardex_procesos_disc_preguntas to authenticated;

-- 2. El acta entra al link -----------------------------------------------
--
-- kardex_procesos_disc_firmas ya acepta 'descargos' desde el principio, y
-- kardex_pd_publica_firmar copia el documento de la notificacion tal cual:
-- lo unico que lo impedia era este check y el allowlist de la funcion.

alter table public.kardex_pd_notificaciones
  drop constraint if exists kardex_pd_notificaciones_documento_check;
alter table public.kardex_pd_notificaciones
  add constraint kardex_pd_notificaciones_documento_check
  check (documento in ('citacion', 'descargos', 'decision'));

-- 3. La funcion, con el acta en el allowlist ------------------------------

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

  if coalesce(p_documento, '') not in ('citacion', 'descargos', 'decision') then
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

commit;

-- ---------------------------------------------------------------------------
-- Para comprobar:
--   select count(*) from kardex_procesos_disc_preguntas;              -- 0
--   select pg_get_constraintdef(oid) from pg_constraint
--     where conname = 'kardex_pd_notificaciones_documento_check';
--     -> ... in ('citacion', 'descargos', 'decision')
--   -- y que el allowlist de la funcion quedo con los tres:
--   select position('descargos' in pg_get_functiondef(p.oid)) > 0
--     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public' and p.proname = 'kardex_pd_notificar';
-- ---------------------------------------------------------------------------

-- ============================================================================
-- Parque automotor: auditoria de cambios y cambio de interno
--
-- QUE RESUELVE
-- 1. Auditoria. Hasta hoy nadie podia saber quien cambio un vencimiento, quien
--    reemplazo un archivo o cuando un bus dejo de operar: flota_vehiculos y
--    flota_documentos no guardaban historia. Desde aqui, cada fila que se
--    crea, cambia o borra en esas dos tablas deja un renglon en
--    kardex_flota_auditoria con el antes y el despues de cada campo, quien lo
--    hizo y desde donde (ERP, Portal de Documentos, una funcion del servidor
--    o SQL directo).
--
--    Se hace con disparadores en la base, no desde el ERP, a proposito: estas
--    tablas son del "Portal de Documentos" (otra aplicacion del mismo
--    Supabase) y los coordinadores escriben ahi por su cuenta. Una auditoria
--    que solo viera lo que hace el ERP dejaria por fuera justo la mitad.
--
-- 2. Cambiar el interno, nunca la placa. Un interno pasa de un bus a otro
--    cuando el bus se reemplaza. La regla (la que ya seguian los 5 internos
--    repetidos que habia el 2026-12-28: 709, 708, 757, 30 y 192):
--      - el bus que tenia el interno queda DESVINCULADO y NO OPERANTE, con su
--        interno de entonces (es su historia: el Portal ya lo esconde porque
--        no opera, y el Fondo de siniestros prefiere al vinculado);
--      - el otro bus queda con el interno, VINCULADO y OPERANTE;
--      - nunca quedan dos vinculados con el mismo interno.
--    Todo en una sola operacion, kardex_flota_asignar_interno(), que pide el
--    permiso de EDITAR en Parque automotor (o admin). La placa no se cambia
--    nunca: es la llave del vehiculo y de sus documentos.
--
-- QUIEN VE QUE
--   - La auditoria la ve quien puede VER Parque automotor (y el admin; el
--     grupo GERENCIA la ve porque ve todos los modulos).
--   - Cambiar el interno lo puede quien puede EDITAR Parque automotor (y el
--     admin). Hoy: 4 cuentas con permiso suelto, mas los admin.
--
-- LO QUE NO SE TOCA
--   - Las policies del Portal sobre flota_vehiculos/flota_documentos (dejan
--     escribir a cualquier cuenta con sesion; es de esa aplicacion). Por eso
--     mismo la auditoria va en un disparador: registra aunque alguien escriba
--     por fuera del ERP.
--   - No se agrega un indice unico de "un vinculado por interno": no se sabe
--     en que orden escribe el Portal o quien haga cargas, y un indice asi les
--     haria fallar la escritura. La regla la cumple la funcion del ERP.
--
-- Seguro de re-ejecutar. OJO: el disparador de aqui lo reemplaza
-- sql/flota_auditoria_portal_usuario_2026-12-29.sql (dice que coordinador
-- del Portal hizo cada cambio). Si se vuelve a correr este, correr ese despues.
-- ============================================================================

begin;

-- Crear un disparador pide un bloqueo de escritura sobre las tablas del
-- Portal. Si estan ocupadas, mejor fallar a los 5 segundos que dejar al
-- Portal esperando detras.
set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 0. Comprobaciones: se detiene si las tablas no son las que se revisaron
-- ---------------------------------------------------------------------------
do $$
declare
  v_faltan text;
begin
  select string_agg(c, ', ') into v_faltan
    from unnest(array['placa', 'interno', 'vinculado', 'operante', 'ruta', 'nombre_ruta',
                      'marca', 'modelo', 'clase', 'fecha_ingreso', 'updated_at']) c
   where not exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'flota_vehiculos' and column_name = c);
  if v_faltan is not null then
    raise exception 'flota_vehiculos no tiene: %. No se aplico nada.', v_faltan;
  end if;

  select string_agg(c, ', ') into v_faltan
    from unnest(array['id', 'placa', 'tipo', 'fecha_vencimiento', 'storage_path']) c
   where not exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'flota_documentos' and column_name = c);
  if v_faltan is not null then
    raise exception 'flota_documentos no tiene: %. No se aplico nada.', v_faltan;
  end if;

  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.flota_vehiculos'::regclass and contype = 'p'
                    and pg_get_constraintdef(oid) = 'PRIMARY KEY (placa)') then
    raise exception 'La llave de flota_vehiculos ya no es la placa. No se aplico nada.';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. La tabla de auditoria
-- ---------------------------------------------------------------------------
create table if not exists public.kardex_flota_auditoria (
  id             bigint generated always as identity primary key,
  creado_en      timestamptz not null default now(),
  tabla          text not null check (tabla in ('flota_vehiculos', 'flota_documentos')),
  accion         text not null check (accion in ('INSERT', 'UPDATE', 'DELETE')),
  placa          text,
  documento_id   uuid,
  documento_tipo text,
  -- UPDATE: solo lo que cambio, {campo: {antes, despues}}. INSERT: la fila
  -- nueva. DELETE: la fila como estaba.
  cambios        jsonb not null,
  quien_email    text,
  -- authenticated: una persona con su sesion (el correo va en quien_email).
  -- service_role: una funcion del servidor. El 2026-12-28 solo dos escribian
  --   aqui: la del Portal (portal-rutas-documentos) y la del enlace del
  --   conductor (preoperacional-publico). Las dos usan la llave del
  --   servidor, asi que la base NO sabe que coordinador fue.
  -- Otro valor: el usuario de la conexion (SQL directo).
  quien_rol      text,
  -- Lo que mando el cliente: la pagina (sin lo que va despues del "?") o, si
  -- no hay, el x-client-info. Sirve para rastrear, no para mostrar.
  origen         text,
  motivo         text,
  -- Los cambios de un mismo cambio de interno llevan el mismo numero.
  operacion      uuid
);

create index if not exists kardex_flota_auditoria_placa_idx
  on public.kardex_flota_auditoria (placa, creado_en desc);
create index if not exists kardex_flota_auditoria_creado_idx
  on public.kardex_flota_auditoria (creado_en desc);

comment on table public.kardex_flota_auditoria is
  'Historia de flota_vehiculos y flota_documentos (Portal de Documentos). La escribe solo el disparador kardex_flota_auditar(); ver sql/flota_auditoria_interno_2026-12-28.sql.';

-- ---------------------------------------------------------------------------
-- 2. Quien ve y quien cambia
-- ---------------------------------------------------------------------------
create or replace function public.kardex_flota_audit_puede_ver()
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select coalesce(
    kardex_mi_rol_autorizado() = 'admin'
    or kardex_tiene_permiso('parque-automotor', 'ver'),
    false);
$function$;

create or replace function public.kardex_flota_interno_puede_cambiar()
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select coalesce(
    kardex_mi_rol_autorizado() = 'admin'
    or kardex_tiene_permiso('parque-automotor', 'editar'),
    false);
$function$;

revoke all on function public.kardex_flota_audit_puede_ver() from public, anon;
revoke all on function public.kardex_flota_interno_puede_cambiar() from public, anon;
grant execute on function public.kardex_flota_audit_puede_ver() to authenticated;
grant execute on function public.kardex_flota_interno_puede_cambiar() to authenticated;

-- Se lee, no se escribe: ni el ERP ni nadie con sesion escribe aqui. Solo el
-- disparador (security definer).
alter table public.kardex_flota_auditoria enable row level security;
revoke all on public.kardex_flota_auditoria from public, anon, authenticated;
grant select on public.kardex_flota_auditoria to authenticated;
do $$
begin
  execute format('revoke all on sequence %s from public, anon, authenticated',
                 pg_get_serial_sequence('public.kardex_flota_auditoria', 'id'));
end $$;

-- El (select ...) hace que el permiso se pregunte una vez por consulta, no
-- una vez por renglon.
drop policy if exists kardex_flota_auditoria_leer on public.kardex_flota_auditoria;
create policy kardex_flota_auditoria_leer on public.kardex_flota_auditoria
  for select to authenticated
  using ((select kardex_flota_audit_puede_ver()));

-- ---------------------------------------------------------------------------
-- 3. El disparador
-- ---------------------------------------------------------------------------
-- Si el registro falla, la escritura del Portal NO se cae: se deja un
-- WARNING y sigue. Romperle el guardado a otra aplicacion por un problema de
-- la auditoria del ERP seria peor que el renglon que falta.
create or replace function public.kardex_flota_auditar()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_antes jsonb;
  v_despues jsonb;
  v_cambios jsonb := '{}'::jsonb;
  v_campo text;
  v_headers jsonb;
  v_claims jsonb;
  v_origen text;
begin
  begin
    if tg_op in ('UPDATE', 'DELETE') then v_antes := to_jsonb(old); end if;
    if tg_op in ('INSERT', 'UPDATE') then v_despues := to_jsonb(new); end if;

    if tg_op = 'UPDATE' then
      -- updated_at no cuenta como cambio: lo ponen solo, y con el se
      -- llenaria la historia de renglones que no dicen nada.
      for v_campo in select jsonb_object_keys(v_despues) loop
        if v_campo <> 'updated_at' and (v_antes -> v_campo) is distinct from (v_despues -> v_campo) then
          v_cambios := v_cambios || jsonb_build_object(v_campo,
            jsonb_build_object('antes', v_antes -> v_campo, 'despues', v_despues -> v_campo));
        end if;
      end loop;
      if v_cambios = '{}'::jsonb then
        return null;
      end if;
    elsif tg_op = 'INSERT' then
      v_cambios := v_despues - 'created_at' - 'updated_at';
    else
      v_cambios := v_antes;
    end if;

    begin
      v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
    exception when others then
      v_headers := null;
    end;
    begin
      v_claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
    exception when others then
      v_claims := null;
    end;
    v_origen := split_part(coalesce(v_headers ->> 'referer', v_headers ->> 'origin', v_headers ->> 'x-client-info', ''), '?', 1);

    insert into kardex_flota_auditoria
      (tabla, accion, placa, documento_id, documento_tipo, cambios,
       quien_email, quien_rol, origen, motivo, operacion)
    values (
      tg_table_name, tg_op,
      coalesce(v_despues ->> 'placa', v_antes ->> 'placa'),
      case when tg_table_name = 'flota_documentos' then (coalesce(v_despues ->> 'id', v_antes ->> 'id'))::uuid end,
      case when tg_table_name = 'flota_documentos' then coalesce(v_despues ->> 'tipo', v_antes ->> 'tipo') end,
      v_cambios,
      lower(nullif(v_claims ->> 'email', '')),
      -- current_user aqui siempre seria el dueno de la funcion (security
      -- definer); session_user es quien se conecto.
      coalesce(nullif(v_claims ->> 'role', ''), session_user::text),
      left(nullif(v_origen, ''), 300),
      nullif(current_setting('kardex.flota_motivo', true), ''),
      nullif(current_setting('kardex.flota_operacion', true), '')::uuid
    );
  exception when others then
    raise warning 'kardex_flota_auditar: no se pudo registrar el cambio de % (%): %', tg_table_name, sqlstate, sqlerrm;
  end;
  return null;
end;
$function$;

revoke all on function public.kardex_flota_auditar() from public, anon, authenticated;

drop trigger if exists kardex_auditoria on public.flota_vehiculos;
create trigger kardex_auditoria
  after insert or update or delete on public.flota_vehiculos
  for each row execute function public.kardex_flota_auditar();

drop trigger if exists kardex_auditoria on public.flota_documentos;
create trigger kardex_auditoria
  after insert or update or delete on public.flota_documentos
  for each row execute function public.kardex_flota_auditar();

-- ---------------------------------------------------------------------------
-- 4. Cambiar el interno
-- ---------------------------------------------------------------------------
-- p_placa: el bus que queda con el interno. Si no esta en la flota, se
--   registra con p_vehiculo_nuevo ({marca, modelo, clase, ruta, nombre_ruta,
--   fecha_ingreso}). En los dos casos, si no tiene ruta, hereda la del bus
--   que tenia el interno.
-- p_interno: el interno que queda en esa placa.
-- p_motivo: obligatorio; queda en cada renglon de la auditoria.
create or replace function public.kardex_flota_asignar_interno(
  p_placa text,
  p_interno text,
  p_motivo text,
  p_vehiculo_nuevo jsonb default null
)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_placa text := upper(regexp_replace(coalesce(p_placa, ''), '[^A-Za-z0-9]', '', 'g'));
  v_interno text := btrim(coalesce(p_interno, ''));
  v_motivo text := btrim(coalesce(p_motivo, ''));
  v_veh flota_vehiculos%rowtype;
  v_existe boolean;
  v_libre text;
  v_desvinculados text[];
  v_ruta text;
  v_nombre_ruta text;
  v_op uuid := gen_random_uuid();
begin
  if not kardex_flota_interno_puede_cambiar() then
    raise exception 'Tu cuenta no tiene permiso para cambiar internos. Hace falta el permiso de editar en Parque automotor.'
      using errcode = '42501';
  end if;
  if v_placa !~ '^[A-Z]{3}[0-9]{3}$' then
    raise exception 'La placa "%" no es válida: van tres letras y tres números, por ejemplo TRN163.', coalesce(p_placa, '')
      using errcode = '22023';
  end if;
  if v_interno !~ '^[0-9]{1,5}$' then
    raise exception 'El interno va en números, por ejemplo 709.' using errcode = '22023';
  end if;
  -- "030" y "30" son el mismo interno: sin esto quedarian dos vinculados.
  v_interno := (v_interno::int)::text;
  if v_interno = '0' then
    raise exception 'El interno no puede ser 0.' using errcode = '22023';
  end if;
  if length(v_motivo) < 5 then
    raise exception 'Escribe el motivo del cambio: queda en la auditoría.' using errcode = '22023';
  end if;

  -- Dos personas a la vez no pueden dejar el mismo interno en dos placas: se
  -- hace fila por interno (aunque nadie lo tenga todavia, que es cuando un
  -- bloqueo de fila no alcanza).
  perform pg_advisory_xact_lock(hashtext('kardex_flota_interno:' || v_interno));
  perform 1 from flota_vehiculos
   where placa = v_placa or (btrim(interno) = v_interno and vinculado)
   for update;

  select * into v_veh from flota_vehiculos where placa = v_placa;
  v_existe := found;

  if v_existe and v_veh.vinculado and btrim(coalesce(v_veh.interno, '')) = v_interno then
    raise exception 'La placa % ya está vinculada con el interno %.', v_placa, v_interno using errcode = '22023';
  end if;
  if not v_existe and p_vehiculo_nuevo is null then
    raise exception 'La placa % no está en la flota. Para registrarla, llena los datos del vehículo nuevo.', v_placa
      using errcode = 'P0002';
  end if;

  -- El motivo y el numero de operacion los lee el disparador en cada fila.
  perform set_config('kardex.flota_motivo', left(v_motivo, 500), true);
  perform set_config('kardex.flota_operacion', v_op::text, true);

  -- 1. Quien tenga hoy el interno queda desvinculado y sin operar.
  with d as (
    update flota_vehiculos
       set vinculado = false, operante = false, updated_at = now()
     where btrim(interno) = v_interno and vinculado and placa <> v_placa
    returning placa, ruta, nombre_ruta
  )
  select array_agg(placa order by placa), min(ruta), min(nombre_ruta)
    into v_desvinculados, v_ruta, v_nombre_ruta
    from d;

  -- 2. La placa queda con el interno, vinculada y operando.
  if v_existe then
    -- Si estaba vinculada con otro interno, ese interno queda sin bus.
    if v_veh.vinculado and nullif(btrim(coalesce(v_veh.interno, '')), '') is not null then
      v_libre := btrim(v_veh.interno);
    end if;
    -- La ruta solo se llena si esta vacia: el Portal le muestra a cada
    -- coordinador los buses de su ruta, y uno sin ruta quedaria vinculado
    -- pero invisible. Si ya tiene una, se respeta.
    update flota_vehiculos
       set interno = v_interno, vinculado = true, operante = true, updated_at = now(),
           ruta = coalesce(nullif(btrim(ruta), ''), v_ruta),
           nombre_ruta = coalesce(nullif(btrim(nombre_ruta), ''), v_nombre_ruta)
     where placa = v_placa;
  else
    insert into flota_vehiculos (placa, interno, vinculado, operante, marca, modelo, clase, ruta, nombre_ruta, fecha_ingreso)
    values (
      v_placa, v_interno, true, true,
      nullif(btrim(p_vehiculo_nuevo ->> 'marca'), ''),
      nullif(btrim(p_vehiculo_nuevo ->> 'modelo'), ''),
      nullif(upper(btrim(p_vehiculo_nuevo ->> 'clase')), ''),
      coalesce(nullif(btrim(p_vehiculo_nuevo ->> 'ruta'), ''), v_ruta),
      coalesce(nullif(btrim(p_vehiculo_nuevo ->> 'nombre_ruta'), ''), v_nombre_ruta),
      nullif(p_vehiculo_nuevo ->> 'fecha_ingreso', '')::date
    );
  end if;

  -- set_config(..., true) dura toda la transaccion, no la funcion: sin esto,
  -- cualquier otra escritura que venga despues en la misma transaccion
  -- quedaria con este motivo.
  perform set_config('kardex.flota_motivo', '', true);
  perform set_config('kardex.flota_operacion', '', true);

  return jsonb_build_object(
    'placa', v_placa,
    'interno', v_interno,
    'nuevo', not v_existe,
    'desvinculados', coalesce(to_jsonb(v_desvinculados), '[]'::jsonb),
    'interno_sin_bus', v_libre,
    'operacion', v_op
  );
end;
$function$;

revoke all on function public.kardex_flota_asignar_interno(text, text, text, jsonb) from public, anon;
grant execute on function public.kardex_flota_asignar_interno(text, text, text, jsonb) to authenticated;

commit;

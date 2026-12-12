-- Sesion de induccion con link publico para firmar la asistencia.
--
-- Por que existe
-- --------------
-- La constancia de la induccion vivia en una planilla de papel, y por eso el
-- indicador 7 contaba cero aunque la induccion se dicte SIEMPRE a toda
-- persona que ingresa (ver sql/induccion_cargue_masivo_2026-12-04.sql). Esto
-- le da a Gestion Humana una tercera via, ademas del registro uno por uno y
-- del cargue en bloque: abrir una sesion, mandar UN link al grupo, y que cada
-- quien firme desde su celular.
--
-- Un link por SESION, no por persona
-- ----------------------------------
-- La entrevista de retiro (sql/entrevista_retiro_2026-12-02.sql) usa un token
-- por persona porque se manda a una sola. Aca se manda al grupo que acaba de
-- entrar, asi que generar veinte links y repartirlos uno por uno seria
-- convertir en trabajo lo que el link venia a quitar.
--
-- Lo que eso cuesta: quien tenga el link puede probar cedulas. Se acota asi:
--   - el link solo sirve para las personas que se metieron a ESA sesion, no
--     para el padron entero;
--   - obtener() no devuelve la lista de asistentes, solo los datos de la
--     sesion, asi que el link no es una forma de bajarse nombres;
--   - identificar() responde unicamente por una cedula que ya este en la
--     sesion, y devuelve el nombre para que la persona confirme que es ella;
--   - se firma una sola vez, y queda la hora;
--   - el token vence (ver kardex_induccion_dias_token).
-- La cedula hace de secreto, igual que en el perfil publico
-- (perfil_publico_guardar). Es el mismo criterio ya aceptado en el ERP.

-- 1. Las tablas -------------------------------------------------------------

create table if not exists kardex_induccion_sesion (
  id uuid primary key default gen_random_uuid(),
  fecha date not null,
  tema text not null default 'Inducción general de ingreso',
  lugar text,
  dictada_por text,

  token text not null unique,
  token_expira_at timestamptz not null,

  -- Cerrada = ya se volcaron las firmas a kardex_induccion. Una sesion
  -- cerrada no recibe mas firmas: si alguien no alcanzo, se abre otra. Dejar
  -- que siga recibiendo despues de volcada obligaria a volver a volcar y
  -- nadie se acordaria de hacerlo.
  cerrada_at timestamptz,
  cerrada_por_email text,

  creada_por_email text,
  creada_por_nombre text,
  created_at timestamptz not null default now(),

  constraint kardex_induccion_sesion_fecha_no_futura
    check (fecha <= current_date + 1)
);

comment on table kardex_induccion_sesion is
  'Sesion de induccion de ingreso. Se comparte un link con token y cada '
  'asistente firma; al cerrarla se crean las constancias en kardex_induccion.';

create table if not exists kardex_induccion_sesion_persona (
  sesion_id uuid not null references kardex_induccion_sesion(id) on delete cascade,
  employee_id uuid not null references employees(id) on delete cascade,

  -- Copiados al abrir la sesion, a proposito: la planilla de asistencia es un
  -- registro de lo que paso ese dia. Si la persona cambia de cargo despues,
  -- la constancia no puede cambiar con ella.
  nombre text not null,
  cedula text,
  cargo text,

  firma text,
  firmado_at timestamptz,

  primary key (sesion_id, employee_id),

  -- Esta columna la escribe el rol anon (con token valido). Una firma PNG de
  -- verdad no pasa de ~40 KB; el tope deja margen de sobra y cierra la puerta
  -- a que alguien use la fila como deposito.
  constraint kardex_induccion_sesion_firma_tamano
    check (length(coalesce(firma, '')) <= 300000)
);

comment on table kardex_induccion_sesion_persona is
  'Quien fue convocado a una sesion de induccion y su firma. El nombre, la '
  'cedula y el cargo se copian al abrir la sesion: es un registro del dia.';

create index if not exists idx_induccion_sesion_persona_empleado
  on kardex_induccion_sesion_persona (employee_id);
-- Para identificar() y firmar(): buscan por cedula normalizada dentro de una
-- sesion, que es la consulta que corre una vez por cada persona que firma.
create index if not exists idx_induccion_sesion_persona_cedula
  on kardex_induccion_sesion_persona (sesion_id, (regexp_replace(coalesce(cedula, ''), '\D', '', 'g')));
create index if not exists idx_induccion_sesion_token
  on kardex_induccion_sesion (token);

-- De que sesion salio la constancia. Deja el rastro completo: del porcentaje
-- del indicador 7 se puede llegar a la firma de la persona.
alter table kardex_induccion
  add column if not exists sesion_id uuid references kardex_induccion_sesion(id) on delete set null;

-- 2. RLS --------------------------------------------------------------------
-- Las dos tablas quedan cerradas. El rol anon NO tiene politica ninguna: su
-- unica puerta son las tres funciones publicas del final, que son security
-- definer y exigen el token.

alter table kardex_induccion_sesion enable row level security;
alter table kardex_induccion_sesion_persona enable row level security;

drop policy if exists induccion_sesion_ver on kardex_induccion_sesion;
create policy induccion_sesion_ver on kardex_induccion_sesion
  for select to authenticated using (kardex_capacitacion_puede_ver());

drop policy if exists induccion_sesion_persona_ver on kardex_induccion_sesion_persona;
create policy induccion_sesion_persona_ver on kardex_induccion_sesion_persona
  for select to authenticated using (kardex_capacitacion_puede_ver());

-- Sin policies de insert/update/delete a proposito: se escribe solo por las
-- funciones de abajo, que comprueban el permiso y dejan el rastro de quien
-- fue. Una policy de escritura abriria la tabla a cualquier select() suelto.

revoke all on kardex_induccion_sesion from anon;
revoke all on kardex_induccion_sesion_persona from anon;

-- 3. El token ---------------------------------------------------------------
-- Mismo criterio que la entrevista de retiro: 32 hex (122 bits) a partir de
-- gen_random_uuid(), para no depender del esquema donde quedo pgcrypto.
create or replace function kardex_induccion_token_nuevo()
returns text language sql volatile as $$
  select replace(gen_random_uuid()::text, '-', '');
$$;

revoke all on function kardex_induccion_token_nuevo() from public, anon;

-- 15 dias. Mas corto que los 30 de la entrevista de retiro porque una
-- induccion se firma el mismo dia o a los pocos dias; un link de asistencia
-- abierto un mes despues ya no esta registrando una asistencia.
create or replace function kardex_induccion_dias_token()
returns integer language sql immutable as $$ select 15; $$;

revoke all on function kardex_induccion_dias_token() from public, anon;
grant execute on function kardex_induccion_dias_token() to authenticated;

-- 4. Abrir la sesion --------------------------------------------------------
create or replace function kardex_induccion_sesion_crear(
  p_employee_ids uuid[],
  p_fecha date default null,
  p_tema text default null,
  p_lugar text default null,
  -- El nombre de quien abre lo manda el cliente, igual que
  -- kardex_induccion_guardar: la base solo conoce el correo del token.
  p_creada_por_nombre text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_token text;
  v_cuantos integer;
begin
  if not kardex_capacitacion_puede_editar() then
    raise exception 'Tu cuenta no tiene permiso para abrir sesiones de inducción'
      using errcode = '42501';
  end if;
  if p_employee_ids is null or array_length(p_employee_ids, 1) is null then
    raise exception 'No se puede abrir una sesión sin asistentes';
  end if;

  v_token := kardex_induccion_token_nuevo();

  insert into kardex_induccion_sesion (
    fecha, tema, lugar, dictada_por, token, token_expira_at,
    creada_por_email, creada_por_nombre
  ) values (
    coalesce(p_fecha, kardex_hoy_colombia()),
    coalesce(nullif(btrim(p_tema), ''), 'Inducción general de ingreso'),
    nullif(btrim(p_lugar), ''),
    kardex_capacitacion_quien_dicta(),
    v_token,
    now() + (kardex_induccion_dias_token() || ' days')::interval,
    nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'email', ''),
    nullif(btrim(coalesce(p_creada_por_nombre, '')), '')
  )
  returning id into v_id;

  -- El nombre/cedula/cargo se copian aca y no se leen despues: ver el
  -- comentario de la tabla.
  insert into kardex_induccion_sesion_persona (sesion_id, employee_id, nombre, cedula, cargo)
  select v_id, e.id, e.nombre, e.cedula, e.cargo
    from employees e
   where e.id = any (p_employee_ids);
  get diagnostics v_cuantos = row_count;

  return jsonb_build_object('id', v_id, 'token', v_token, 'asistentes', v_cuantos);
end;
$$;

revoke all on function kardex_induccion_sesion_crear(uuid[], date, text, text, text) from public, anon;
grant execute on function kardex_induccion_sesion_crear(uuid[], date, text, text, text) to authenticated;

-- 5. Listar las sesiones ----------------------------------------------------
create or replace function kardex_induccion_sesiones_listar(p_limite integer default 30)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(f order by f->>'fecha' desc, f->>'created_at' desc), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id', s.id, 'fecha', s.fecha, 'tema', s.tema, 'lugar', s.lugar,
      'dictada_por', s.dictada_por, 'token', s.token,
      'token_expira_at', s.token_expira_at, 'vencida', s.token_expira_at < now(),
      'cerrada_at', s.cerrada_at, 'created_at', s.created_at,
      'convocados', (select count(*) from kardex_induccion_sesion_persona p where p.sesion_id = s.id),
      'firmados', (select count(*) from kardex_induccion_sesion_persona p
                    where p.sesion_id = s.id and p.firmado_at is not null)
    ) as f
    from kardex_induccion_sesion s
    where kardex_capacitacion_puede_ver()
    order by s.fecha desc, s.created_at desc
    limit greatest(coalesce(p_limite, 30), 1)
  ) z;
$$;

revoke all on function kardex_induccion_sesiones_listar(integer) from public, anon;
grant execute on function kardex_induccion_sesiones_listar(integer) to authenticated;

-- Detalle: quien firmo y quien no. Sin la firma en si (son varios KB por
-- persona y la lista no la pinta); para verla esta kardex_induccion_firma_ver.
create or replace function kardex_induccion_sesion_detalle(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'employee_id', p.employee_id, 'nombre', p.nombre, 'cedula', p.cedula,
           'cargo', p.cargo, 'firmado_at', p.firmado_at,
           'firmo', p.firmado_at is not null
         ) order by p.nombre), '[]'::jsonb)
    from kardex_induccion_sesion_persona p
   where p.sesion_id = p_id and kardex_capacitacion_puede_ver();
$$;

revoke all on function kardex_induccion_sesion_detalle(uuid) from public, anon;
grant execute on function kardex_induccion_sesion_detalle(uuid) to authenticated;

create or replace function kardex_induccion_firma_ver(p_sesion_id uuid, p_employee_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select p.firma from kardex_induccion_sesion_persona p
   where p.sesion_id = p_sesion_id and p.employee_id = p_employee_id
     and kardex_capacitacion_puede_ver();
$$;

revoke all on function kardex_induccion_firma_ver(uuid, uuid) from public, anon;
grant execute on function kardex_induccion_firma_ver(uuid, uuid) to authenticated;

-- 6. Cerrar la sesion -> crear las constancias ------------------------------
-- Solo pasan los que FIRMARON. Quien no firmo no queda con constancia: para
-- eso estan el registro uno por uno y el cargue en bloque, que dejan dicho de
-- donde salio el dato. Volcar a quien no firmo convertiria una lista de
-- convocados en una lista de asistentes, que es exactamente lo que este
-- modulo existe para evitar.
create or replace function kardex_induccion_sesion_cerrar(p_id uuid, p_nombre text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sesion kardex_induccion_sesion;
  v_creadas integer;
  v_email text;
  v_nombre text;
begin
  if not kardex_capacitacion_puede_editar() then
    raise exception 'Tu cuenta no tiene permiso para cerrar sesiones de inducción'
      using errcode = '42501';
  end if;

  select * into v_sesion from kardex_induccion_sesion where id = p_id;
  if v_sesion.id is null then
    raise exception 'La sesión no existe';
  end if;
  if v_sesion.cerrada_at is not null then
    raise exception 'Esa sesión ya se cerró el %', v_sesion.cerrada_at::date;
  end if;

  v_email := nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'email', '');
  v_nombre := nullif(btrim(coalesce(p_nombre, '')), '');

  insert into kardex_induccion (
    employee_id, fecha, tema, dictada_por, observacion,
    registrado_por_email, registrado_por_nombre, sesion_id
  )
  select p.employee_id, v_sesion.fecha, v_sesion.tema, v_sesion.dictada_por,
         'Firmada por el asistente en el formulario de asistencia'
           || coalesce(' · ' || v_sesion.lugar, ''),
         v_email, v_nombre, v_sesion.id
    from kardex_induccion_sesion_persona p
   where p.sesion_id = p_id and p.firmado_at is not null
  -- Si ya tenia constancia no se pisa: la que esta puede traer la fecha real
  -- de una planilla de papel, y esta llegaria a sobreescribirla sin saberlo.
  on conflict (employee_id) do nothing;
  get diagnostics v_creadas = row_count;

  update kardex_induccion_sesion
     set cerrada_at = now(), cerrada_por_email = v_email
   where id = p_id;

  return jsonb_build_object(
    'creadas', v_creadas,
    'firmados', (select count(*) from kardex_induccion_sesion_persona
                  where sesion_id = p_id and firmado_at is not null),
    'convocados', (select count(*) from kardex_induccion_sesion_persona where sesion_id = p_id)
  );
end;
$$;

revoke all on function kardex_induccion_sesion_cerrar(uuid, text) from public, anon;
grant execute on function kardex_induccion_sesion_cerrar(uuid, text) to authenticated;

create or replace function kardex_induccion_sesion_eliminar(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not kardex_capacitacion_puede_borrar() then
    raise exception 'Tu cuenta no tiene permiso para borrar sesiones de inducción'
      using errcode = '42501';
  end if;
  -- Una sesion cerrada ya produjo constancias: borrarla dejaria filas en
  -- kardex_induccion apuntando a una sesion que no existe, o sea una
  -- constancia sin firma que la respalde.
  if exists (select 1 from kardex_induccion_sesion where id = p_id and cerrada_at is not null) then
    raise exception 'No se puede borrar una sesión que ya se cerró';
  end if;
  delete from kardex_induccion_sesion where id = p_id;
end;
$$;

revoke all on function kardex_induccion_sesion_eliminar(uuid) from public, anon;
grant execute on function kardex_induccion_sesion_eliminar(uuid) to authenticated;

-- 7. Las tres funciones publicas --------------------------------------------
-- Son las UNICAS que puede ejecutar el rol anon. Cada una exige el token.

-- Datos de la sesion para pintar el encabezado del formulario. NO devuelve
-- quien esta convocado: el link no es una forma de bajarse nombres.
create or replace function kardex_induccion_publica_obtener(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v kardex_induccion_sesion;
begin
  select * into v from kardex_induccion_sesion
   where token = btrim(coalesce(p_token, '')) and btrim(coalesce(p_token, '')) <> '';

  if v.id is null then
    return jsonb_build_object('ok', false, 'motivo', 'no_existe');
  end if;
  if v.cerrada_at is not null then
    return jsonb_build_object('ok', false, 'motivo', 'cerrada');
  end if;
  if v.token_expira_at < now() then
    return jsonb_build_object('ok', false, 'motivo', 'vencida');
  end if;

  return jsonb_build_object('ok', true, 'fecha', v.fecha, 'tema', v.tema,
                            'lugar', v.lugar, 'dictada_por', v.dictada_por);
end;
$$;

revoke all on function kardex_induccion_publica_obtener(text) from public, anon;
grant execute on function kardex_induccion_publica_obtener(text) to anon, authenticated;

-- Confirmar quien es. Responde solo por una cedula que ya este convocada a
-- ESA sesion; para cualquier otra dice que no esta en la lista, sin decir si
-- existe en la empresa.
create or replace function kardex_induccion_publica_identificar(p_token text, p_cedula text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sesion kardex_induccion_sesion;
  v_p kardex_induccion_sesion_persona;
  v_ced text;
begin
  select * into v_sesion from kardex_induccion_sesion
   where token = btrim(coalesce(p_token, '')) and btrim(coalesce(p_token, '')) <> '';
  if v_sesion.id is null or v_sesion.cerrada_at is not null or v_sesion.token_expira_at < now() then
    return jsonb_build_object('ok', false, 'motivo', 'sesion_no_valida');
  end if;

  v_ced := regexp_replace(coalesce(p_cedula, ''), '\D', '', 'g');
  if v_ced = '' then
    return jsonb_build_object('ok', false, 'motivo', 'sin_cedula');
  end if;

  select * into v_p from kardex_induccion_sesion_persona
   where sesion_id = v_sesion.id
     and regexp_replace(coalesce(cedula, ''), '\D', '', 'g') = v_ced;

  if v_p.employee_id is null then
    return jsonb_build_object('ok', false, 'motivo', 'no_convocado');
  end if;

  return jsonb_build_object('ok', true, 'nombre', v_p.nombre, 'cargo', v_p.cargo,
                            'ya_firmo', v_p.firmado_at is not null);
end;
$$;

revoke all on function kardex_induccion_publica_identificar(text, text) from public, anon;
grant execute on function kardex_induccion_publica_identificar(text, text) to anon, authenticated;

-- Firmar. Una sola vez: si ya hay firma no se reemplaza, porque una firma que
-- se puede sobreescribir no prueba nada.
create or replace function kardex_induccion_publica_firmar(
  p_token text, p_cedula text, p_firma text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sesion kardex_induccion_sesion;
  v_p kardex_induccion_sesion_persona;
  v_ced text;
begin
  select * into v_sesion from kardex_induccion_sesion
   where token = btrim(coalesce(p_token, '')) and btrim(coalesce(p_token, '')) <> '';
  if v_sesion.id is null or v_sesion.cerrada_at is not null or v_sesion.token_expira_at < now() then
    return jsonb_build_object('ok', false, 'motivo', 'sesion_no_valida');
  end if;

  if coalesce(length(btrim(coalesce(p_firma, ''))), 0) < 100 then
    return jsonb_build_object('ok', false, 'motivo', 'sin_firma');
  end if;
  if length(p_firma) > 300000 then
    return jsonb_build_object('ok', false, 'motivo', 'firma_muy_grande');
  end if;
  -- Que sea una imagen y no cualquier texto: la columna la escribe anon.
  if p_firma not like 'data:image/png;base64,%' then
    return jsonb_build_object('ok', false, 'motivo', 'firma_invalida');
  end if;

  v_ced := regexp_replace(coalesce(p_cedula, ''), '\D', '', 'g');

  select * into v_p from kardex_induccion_sesion_persona
   where sesion_id = v_sesion.id
     and regexp_replace(coalesce(cedula, ''), '\D', '', 'g') = v_ced;
  if v_p.employee_id is null then
    return jsonb_build_object('ok', false, 'motivo', 'no_convocado');
  end if;
  if v_p.firmado_at is not null then
    return jsonb_build_object('ok', false, 'motivo', 'ya_firmo', 'nombre', v_p.nombre);
  end if;

  update kardex_induccion_sesion_persona
     set firma = p_firma, firmado_at = now()
   where sesion_id = v_sesion.id and employee_id = v_p.employee_id
     and firmado_at is null;

  if not found then
    return jsonb_build_object('ok', false, 'motivo', 'ya_firmo', 'nombre', v_p.nombre);
  end if;

  return jsonb_build_object('ok', true, 'nombre', v_p.nombre);
end;
$$;

revoke all on function kardex_induccion_publica_firmar(text, text, text) from public, anon;
grant execute on function kardex_induccion_publica_firmar(text, text, text) to anon, authenticated;

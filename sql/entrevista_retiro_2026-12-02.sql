-- ---------------------------------------------------------------------------
-- Entrevista de retiro (documento "ENTREVISTA RETIRO COMBUSES")
-- ---------------------------------------------------------------------------
-- El indicador 1 dice CUANTA gente se va. Esta entrevista dice POR QUE, que es
-- lo unico que permite hacer algo al respecto. Hoy es un formato en Word que se
-- imprime, se llena a mano y se archiva: los motivos quedan en una carpeta y
-- nadie los puede sumar.
--
-- POR QUE UN TOKEN Y NO LA CEDULA
-- El link publico del perfil (sql/perfil_publico.sql) se abre escribiendo la
-- cedula, y para ese formulario esta bien: la persona solo ve y edita SUS
-- propios datos de contacto. Aqui no se puede hacer lo mismo. Estas respuestas
-- califican al jefe inmediato ("Trato recibido de su jefe inmediato o
-- coordinador") y opinan sobre la empresa. Una cedula no es un secreto -- esta
-- en la planilla, en la nomina, la conoce cualquier coordinador -- asi que un
-- portal que se abriera con la cedula dejaria que el jefe calificado leyera lo
-- que su exempleado dijo de el. Con eso el instrumento se cae solo: se corre la
-- voz y la siguiente persona contesta lo que conviene, no lo que piensa.
--
-- Por eso cada entrevista tiene su propio token aleatorio (122 bits), con
-- vencimiento, y que deja de servir para leer en el momento en que se contesta.
-- Quien tiene el link es quien lo recibio.
--
-- EL TOKEN SE GUARDA EN CLARO, A PROPOSITO
-- Guardarlo con hash seria mas estricto, pero entonces Gestion Humana no
-- podria volver a mostrar el link de alguien que dice "no me llego" -- solo
-- generar otro, invalidando el que esa persona quizas ya tenia abierto. Quien
-- puede leer esta tabla ya puede leer las respuestas, asi que el hash no
-- protegeria de nadie nuevo. Se prefiere poder reenviar.
--
-- EL FORMATO NO ES ANONIMO
-- El documento pide nombre, cedula y firma del colaborador. No se cambia eso
-- aqui: es el formato de la empresa. Pero vale saberlo al leer los promedios --
-- una encuesta firmada califica mas alto que una anonima, siempre.
--
-- DOS CAMINOS AL MISMO FORMULARIO (como el perfil publico)
--  1) 'link': se le manda el link y la persona contesta desde su celular.
--  2) 'presencial': la entrevista se hace cara a cara y el entrevistador la
--     registra desde el ERP. El documento lo pide -- tiene campo
--     "Entrevistador(a)" y su firma -- y es lo que de verdad pasa con la mayoria
--     de conductores.
-- ---------------------------------------------------------------------------

-- 1. El registro -----------------------------------------------------------
create table if not exists kardex_entrevista_retiro (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees(id) on delete cascade,

  -- Datos copiados al crear la entrevista, no leidos al vuelo. Mismo criterio
  -- que los informes disciplinarios (ver sql/informes_disciplinarios.sql): el
  -- documento que se imprime y se archiva tiene que decir lo mismo dentro de
  -- un año, aunque despues alguien corrija el cargo en la ficha.
  nombre text not null,
  cedula text,
  cargo text,
  -- "Ruta o zona de trabajo" en el documento; en el ERP eso es el area.
  ruta_zona text,
  base_afiliado text,
  fecha_ingreso date,
  fecha_retiro date not null,

  -- El proceso
  token text not null unique,
  token_expira_at timestamptz not null,
  estado text not null default 'pendiente'
    check (estado in ('pendiente', 'respondida')),
  medio text check (medio in ('link', 'presencial')),
  fecha_entrevista date,
  entrevistador text,

  -- 2. Motivo del retiro
  tipo_salida text,
  tipo_salida_otro text,
  razon_principal text,
  razon_principal_otro text,
  influyo text,
  pudo_hacer text,

  -- 5. Sus opiniones
  lo_mejor text,
  cambiaria text,
  recomendaria text check (recomendaria in ('Sí', 'No')),
  recomendaria_por_que text,
  volveria text check (volveria in ('Sí', 'No', 'Tal vez')),
  comentario text,

  -- 6. Cierre. La firma va como data URL (PNG en base64) y no como archivo en
  -- Storage para no tener que darle permiso de escritura al rol anon sobre un
  -- bucket. El perfil publico si lo necesita (sube una foto de verdad, grande);
  -- una firma pesa unos pocos KB y cabe en la fila. Menos superficie abierta.
  firma_colaborador text,
  firma_entrevistador text,

  respondida_at timestamptz,
  creada_por_email text,
  creada_por_nombre text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- Una entrevista por salida. No por empleado: a alguien se le puede
  -- recontratar y retirar otra vez, y esa segunda salida es otra entrevista.
  constraint kardex_entrevista_retiro_una_por_salida unique (employee_id, fecha_retiro),
  -- Respaldo flojo (la validacion fina va en las funciones, que si pueden
  -- preguntar la fecha de Colombia): un CHECK solo puede usar funciones
  -- inmutables, y current_date es UTC -- entre las 7pm y la medianoche de
  -- Colombia ya es mañana alla, de ahi el +1.
  constraint kardex_entrevista_retiro_fecha_no_futura
    check (fecha_entrevista is null or fecha_entrevista <= current_date + 1),
  -- Tope de tamaño: estas dos columnas las puede escribir el rol anon (con un
  -- token valido). Una firma PNG real no pasa de ~40 KB.
  constraint kardex_entrevista_retiro_firma_tamano
    check (length(coalesce(firma_colaborador, '')) <= 300000
       and length(coalesce(firma_entrevistador, '')) <= 300000)
);

create index if not exists idx_entrevista_retiro_empleado
  on kardex_entrevista_retiro (employee_id);
create index if not exists idx_entrevista_retiro_fecha
  on kardex_entrevista_retiro (fecha_retiro desc);

comment on table kardex_entrevista_retiro is
  'Entrevista de retiro por salida. Explica el POR QUE detras del indicador 1 '
  '(rotacion). Se contesta por link con token o se registra presencialmente.';

-- Las calificaciones de 1 a 5 (secciones 3 y 4) van en su propia tabla y no en
-- columnas: son un bloque homogeneo que SOLO se lee en conjunto (promedio por
-- aspecto), y asi agregar o quitar un aspecto del formato no es una migracion
-- de 11 columnas. Cual aspecto se pregunta lo decide
-- js/entrevista-retiro-campos.js; aqui solo se exige que el valor sea 1..5.
create table if not exists kardex_entrevista_retiro_calificacion (
  entrevista_id uuid not null
    references kardex_entrevista_retiro(id) on delete cascade,
  aspecto text not null,
  valor smallint not null check (valor between 1 and 5),
  primary key (entrevista_id, aspecto)
);

comment on table kardex_entrevista_retiro_calificacion is
  'Escala 1-5 por aspecto. Sin fila = la persona no respondio ese aspecto, que '
  'no es lo mismo que una mala calificacion: no entra al promedio.';

-- 2. Quien puede ----------------------------------------------------------
-- Mismo patron que el resto de Gestion Humana. NO se usa
-- kardex_es_gestion_humana(): esa deja entrar a cualquier fila de
-- kardex_authorized_users, viewer incluido.
--
-- Estas respuestas son mas delicadas que el resto del modulo de Personal:
-- quien lea esto ve a un exempleado calificando por nombre a su jefe. No se
-- cuelga del permiso de 'personal-rotacion' (como si hace capacitacion) a
-- proposito -- tener el tablero de rotacion no deberia dar acceso a esto.
create or replace function kardex_entrevista_retiro_puede_ver()
returns boolean language sql stable as $$
  select coalesce(
    kardex_mi_rol_autorizado() = 'admin'
    or kardex_mi_grupo() = 'GESTION HUMANA'
    or kardex_tiene_permiso('entrevistas-retiro', 'ver'),
    false);
$$;

create or replace function kardex_entrevista_retiro_puede_editar()
returns boolean language sql stable as $$
  select coalesce(
    kardex_mi_rol_autorizado() = 'admin'
    or kardex_mi_grupo() = 'GESTION HUMANA'
    or kardex_tiene_permiso('entrevistas-retiro', 'agregar')
    or kardex_tiene_permiso('entrevistas-retiro', 'editar'),
    false);
$$;

create or replace function kardex_entrevista_retiro_puede_borrar()
returns boolean language sql stable as $$
  select coalesce(
    kardex_mi_rol_autorizado() = 'admin'
    or kardex_mi_grupo() = 'GESTION HUMANA'
    or kardex_tiene_permiso('entrevistas-retiro', 'borrar'),
    false);
$$;

revoke all on function kardex_entrevista_retiro_puede_ver() from public, anon;
revoke all on function kardex_entrevista_retiro_puede_editar() from public, anon;
revoke all on function kardex_entrevista_retiro_puede_borrar() from public, anon;
grant execute on function kardex_entrevista_retiro_puede_ver() to authenticated;
grant execute on function kardex_entrevista_retiro_puede_editar() to authenticated;
grant execute on function kardex_entrevista_retiro_puede_borrar() to authenticated;

alter table public.kardex_entrevista_retiro enable row level security;
drop policy if exists kardex_entrevista_retiro_sel on public.kardex_entrevista_retiro;
create policy kardex_entrevista_retiro_sel on public.kardex_entrevista_retiro
  for select to authenticated using (kardex_entrevista_retiro_puede_ver());
drop policy if exists kardex_entrevista_retiro_ins on public.kardex_entrevista_retiro;
create policy kardex_entrevista_retiro_ins on public.kardex_entrevista_retiro
  for insert to authenticated with check (kardex_entrevista_retiro_puede_editar());
drop policy if exists kardex_entrevista_retiro_upd on public.kardex_entrevista_retiro;
create policy kardex_entrevista_retiro_upd on public.kardex_entrevista_retiro
  for update to authenticated
  using (kardex_entrevista_retiro_puede_editar())
  with check (kardex_entrevista_retiro_puede_editar());
drop policy if exists kardex_entrevista_retiro_del on public.kardex_entrevista_retiro;
create policy kardex_entrevista_retiro_del on public.kardex_entrevista_retiro
  for delete to authenticated using (kardex_entrevista_retiro_puede_borrar());

alter table public.kardex_entrevista_retiro_calificacion enable row level security;
drop policy if exists kardex_entrevista_retiro_cal_sel on public.kardex_entrevista_retiro_calificacion;
create policy kardex_entrevista_retiro_cal_sel on public.kardex_entrevista_retiro_calificacion
  for select to authenticated using (kardex_entrevista_retiro_puede_ver());
drop policy if exists kardex_entrevista_retiro_cal_ins on public.kardex_entrevista_retiro_calificacion;
create policy kardex_entrevista_retiro_cal_ins on public.kardex_entrevista_retiro_calificacion
  for insert to authenticated with check (kardex_entrevista_retiro_puede_editar());
drop policy if exists kardex_entrevista_retiro_cal_upd on public.kardex_entrevista_retiro_calificacion;
create policy kardex_entrevista_retiro_cal_upd on public.kardex_entrevista_retiro_calificacion
  for update to authenticated
  using (kardex_entrevista_retiro_puede_editar())
  with check (kardex_entrevista_retiro_puede_editar());
drop policy if exists kardex_entrevista_retiro_cal_del on public.kardex_entrevista_retiro_calificacion;
create policy kardex_entrevista_retiro_cal_del on public.kardex_entrevista_retiro_calificacion
  for delete to authenticated using (kardex_entrevista_retiro_puede_editar());

-- El rol anon NO toca estas tablas. Entra solo por las dos funciones
-- "publica_*" de abajo, que son security definer y exigen el token.
-- `revoke from public` por si solo no le quita nada a anon en Supabase: hay
-- que nombrarlo (ver sql/revoke_anon_*.sql).
revoke all on table public.kardex_entrevista_retiro from public, anon;
revoke all on table public.kardex_entrevista_retiro_calificacion from public, anon;
grant select, insert, update, delete on public.kardex_entrevista_retiro to authenticated;
grant select, insert, update, delete on public.kardex_entrevista_retiro_calificacion to authenticated;

-- El modulo nuevo entra a la lista blanca de permisos. Desde
-- sql/permisos_modulos_2026-12-01.sql esto es UN solo lugar.
create or replace function kardex_modulos_validos()
returns text[] language sql immutable as $$
  select array[
    'dashboard',
    'inventario', 'inventario-historico', 'nueva-prenda', 'estadisticas',
    'entrada', 'salida', 'historial', 'facturas',
    'aspirantes', 'empleados',
    'personal-cumpleanos', 'personal-alertas', 'personal-conductores',
    'personal-perfil', 'personal-rotacion',
    'permisos-vacaciones', 'incapacidades',
    'siniestros-transito', 'parque-automotor', 'alertas-vencimientos',
    'actividades',
    'fondo-siniestros', 'fondo-rendimientos', 'lineas-celulares',
    'informes-disciplinarios', 'procesos-disciplinarios',
    'procesos-disciplinarios-gh', 'procesos-disciplinarios-historico',
    'mantenimiento', 'informe-gestion',
    'organigrama', 'evaluaciones', 'planes-mejora',
    'capacitacion',
    'entrevistas-retiro'
  ];
$$;

-- 3. Helpers ---------------------------------------------------------------
-- La fecha de HOY en Colombia. La base corre en UTC y Colombia es UTC-5 sin
-- horario de verano, asi que entre las 7pm y la medianoche current_date ya
-- es mañana. Ese mismo error inflo el ausentismo de noviembre al 5,28%
-- cuando era 2,07% (ver supabase/functions/gh-ausentismo).
create or replace function kardex_hoy_colombia()
returns date language sql stable as $$
  select (now() at time zone 'America/Bogota')::date;
$$;

revoke all on function kardex_hoy_colombia() from public, anon;
grant execute on function kardex_hoy_colombia() to anon, authenticated;

-- Token de 32 caracteres hex (122 bits de aleatoriedad). Se arma con
-- gen_random_uuid() -- que ya se usa para todas las llaves primarias -- y no
-- con gen_random_bytes() para no depender de en que esquema quedo instalado
-- pgcrypto.
create or replace function kardex_entrevista_retiro_token_nuevo()
returns text language sql volatile as $$
  select replace(gen_random_uuid()::text, '-', '');
$$;

revoke all on function kardex_entrevista_retiro_token_nuevo() from public, anon;

-- Dias que vale el link. 30 dias: pasado un mes la entrevista ya no informa
-- de nada util, y un link que no caduca nunca es un link que queda abierto
-- para siempre.
create or replace function kardex_entrevista_retiro_dias_token()
returns integer language sql immutable as $$ select 30; $$;

revoke all on function kardex_entrevista_retiro_dias_token() from public, anon;
grant execute on function kardex_entrevista_retiro_dias_token() to authenticated;

-- 4. Crear la entrevista y su link ----------------------------------------
create or replace function kardex_entrevista_retiro_crear(
  p_employee_id uuid,
  p_entrevistador text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_emp record;
  v_id uuid;
  v_token text;
begin
  if not kardex_entrevista_retiro_puede_editar() then
    raise exception 'Tu cuenta no tiene permiso para abrir entrevistas de retiro'
      using errcode = '42501';
  end if;

  select e.id, e.nombre, e.cedula, e.cargo, e.area, e.activo, e.fecha_salida,
         ps.fecha_ingreso
    into v_emp
  from employees e
  left join perfil_sociodemografico ps on ps.employee_id = e.id
  where e.id = p_employee_id;

  if v_emp.id is null then
    raise exception 'No existe ese empleado';
  end if;

  -- Se exige la fecha de salida (es la llave de "una entrevista por salida"),
  -- pero NO se exige que ya este inactivo: la entrevista se suele hacer el
  -- ultimo dia, cuando la salida ya esta registrada pero la persona todavia
  -- figura activa.
  if v_emp.fecha_salida is null then
    raise exception 'Primero registra la fecha de salida de % en Empleados: la entrevista de retiro se archiva contra esa fecha', v_emp.nombre;
  end if;

  v_token := kardex_entrevista_retiro_token_nuevo();

  insert into kardex_entrevista_retiro (
    employee_id, nombre, cedula, cargo, ruta_zona, fecha_ingreso, fecha_retiro,
    token, token_expira_at, entrevistador,
    creada_por_email, creada_por_nombre
  ) values (
    v_emp.id, v_emp.nombre, v_emp.cedula, v_emp.cargo, v_emp.area,
    v_emp.fecha_ingreso, v_emp.fecha_salida,
    v_token,
    now() + (kardex_entrevista_retiro_dias_token() || ' days')::interval,
    nullif(btrim(coalesce(p_entrevistador, '')), ''),
    nullif(btrim(coalesce(current_setting('request.jwt.claims', true)::json->>'email', '')), ''),
    null
  )
  on conflict (employee_id, fecha_retiro) do nothing
  returning id into v_id;

  if v_id is null then
    raise exception '% ya tiene una entrevista abierta para esa fecha de salida. Buscala en la lista en vez de crear otra', v_emp.nombre;
  end if;

  return jsonb_build_object('id', v_id, 'token', v_token, 'nombre', v_emp.nombre);
end;
$$;

revoke all on function kardex_entrevista_retiro_crear(uuid, text) from public, anon;
grant execute on function kardex_entrevista_retiro_crear(uuid, text) to authenticated;

-- Renovar el token: sirve para reenviar a quien se le vencio el link. Genera
-- uno NUEVO, asi que el anterior deja de servir -- es lo correcto, pero hay
-- que decirselo a quien lo use (la pantalla lo advierte).
create or replace function kardex_entrevista_retiro_token_renovar(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token text;
  v_estado text;
begin
  if not kardex_entrevista_retiro_puede_editar() then
    raise exception 'Tu cuenta no tiene permiso para renovar el link'
      using errcode = '42501';
  end if;

  select estado into v_estado from kardex_entrevista_retiro where id = p_id;
  if v_estado is null then
    raise exception 'No existe esa entrevista';
  end if;
  if v_estado = 'respondida' then
    raise exception 'Esa entrevista ya fue contestada: el link no se renueva para no permitir que se reescriban las respuestas';
  end if;

  v_token := kardex_entrevista_retiro_token_nuevo();
  update kardex_entrevista_retiro
  set token = v_token,
      token_expira_at = now() + (kardex_entrevista_retiro_dias_token() || ' days')::interval,
      updated_at = now()
  where id = p_id;

  return jsonb_build_object('token', v_token);
end;
$$;

revoke all on function kardex_entrevista_retiro_token_renovar(uuid) from public, anon;
grant execute on function kardex_entrevista_retiro_token_renovar(uuid) to authenticated;

-- 5. El link publico (rol anon, sin login) --------------------------------
-- Devuelve lo MINIMO para que la persona sepa que el formulario es el suyo:
-- nombre, cargo y fechas. No devuelve la cedula, ni las respuestas si ya
-- contesto. Que no devuelva las respuestas es el punto: protege a quien
-- contesto de que alguien que vuelva a abrir el link lea lo que dijo.
create or replace function kardex_entrevista_retiro_publica_obtener(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v record;
begin
  select * into v from kardex_entrevista_retiro
  where token = btrim(coalesce(p_token, '')) and btrim(coalesce(p_token, '')) <> '';

  if v.id is null then
    return jsonb_build_object('ok', false, 'motivo', 'no_existe');
  end if;
  if v.estado = 'respondida' then
    return jsonb_build_object('ok', false, 'motivo', 'ya_respondida',
                              'nombre', v.nombre);
  end if;
  if v.token_expira_at < now() then
    return jsonb_build_object('ok', false, 'motivo', 'vencida',
                              'nombre', v.nombre);
  end if;

  return jsonb_build_object(
    'ok', true,
    'nombre', v.nombre,
    'cargo', v.cargo,
    'ruta_zona', v.ruta_zona,
    'fecha_ingreso', v.fecha_ingreso,
    'fecha_retiro', v.fecha_retiro
  );
end;
$$;

revoke all on function kardex_entrevista_retiro_publica_obtener(text) from public, anon;
grant execute on function kardex_entrevista_retiro_publica_obtener(text) to anon, authenticated;

-- Guardar desde el link. Una sola vez: solo corre si la entrevista esta
-- 'pendiente', y la deja 'respondida'. No hay forma de volver a escribir ni de
-- leer lo guardado con el mismo token.
create or replace function kardex_entrevista_retiro_publica_guardar(
  p_token text,
  p_datos jsonb,
  p_calificaciones jsonb default '{}'::jsonb,
  p_firma text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_estado text;
  v_expira timestamptz;
  v_clave text;
  v_valor text;
begin
  select id, estado, token_expira_at into v_id, v_estado, v_expira
  from kardex_entrevista_retiro
  where token = btrim(coalesce(p_token, '')) and btrim(coalesce(p_token, '')) <> '';

  if v_id is null then
    raise exception 'Este link no es valido';
  end if;
  if v_estado = 'respondida' then
    raise exception 'Esta entrevista ya fue enviada. Gracias.';
  end if;
  if v_expira < now() then
    raise exception 'Este link ya vencio. Pidele a Gestion Humana que te envie uno nuevo.';
  end if;

  -- Tope de tamaño en cada texto libre: el rol anon llega hasta aqui, y una
  -- respuesta larga de verdad no pasa de unos cuantos parrafos.
  if length(coalesce(p_datos->>'influyo', '')) > 5000
     or length(coalesce(p_datos->>'pudo_hacer', '')) > 5000
     or length(coalesce(p_datos->>'lo_mejor', '')) > 5000
     or length(coalesce(p_datos->>'cambiaria', '')) > 5000
     or length(coalesce(p_datos->>'recomendaria_por_que', '')) > 5000
     or length(coalesce(p_datos->>'comentario', '')) > 5000 then
    raise exception 'Alguna respuesta es demasiado larga (maximo 5000 caracteres)';
  end if;

  update kardex_entrevista_retiro set
    estado = 'respondida',
    medio = 'link',
    respondida_at = now(),
    fecha_entrevista = kardex_hoy_colombia(),
    tipo_salida = nullif(btrim(coalesce(p_datos->>'tipo_salida', '')), ''),
    tipo_salida_otro = nullif(btrim(coalesce(p_datos->>'tipo_salida_otro', '')), ''),
    razon_principal = nullif(btrim(coalesce(p_datos->>'razon_principal', '')), ''),
    razon_principal_otro = nullif(btrim(coalesce(p_datos->>'razon_principal_otro', '')), ''),
    influyo = nullif(btrim(coalesce(p_datos->>'influyo', '')), ''),
    pudo_hacer = nullif(btrim(coalesce(p_datos->>'pudo_hacer', '')), ''),
    lo_mejor = nullif(btrim(coalesce(p_datos->>'lo_mejor', '')), ''),
    cambiaria = nullif(btrim(coalesce(p_datos->>'cambiaria', '')), ''),
    recomendaria = nullif(btrim(coalesce(p_datos->>'recomendaria', '')), ''),
    recomendaria_por_que = nullif(btrim(coalesce(p_datos->>'recomendaria_por_que', '')), ''),
    volveria = nullif(btrim(coalesce(p_datos->>'volveria', '')), ''),
    comentario = nullif(btrim(coalesce(p_datos->>'comentario', '')), ''),
    firma_colaborador = nullif(btrim(coalesce(p_firma, '')), ''),
    updated_at = now()
  where id = v_id;

  delete from kardex_entrevista_retiro_calificacion where entrevista_id = v_id;
  for v_clave, v_valor in
    select key, value from jsonb_each_text(coalesce(p_calificaciones, '{}'::jsonb))
  loop
    -- Se ignoran los aspectos sin responder en vez de fallar: en el papel la
    -- persona simplemente deja la fila en blanco, y eso no invalida la hoja.
    if v_valor ~ '^[1-5]$' then
      insert into kardex_entrevista_retiro_calificacion (entrevista_id, aspecto, valor)
      values (v_id, left(v_clave, 60), v_valor::smallint)
      on conflict (entrevista_id, aspecto) do update set valor = excluded.valor;
    end if;
  end loop;
end;
$$;

revoke all on function kardex_entrevista_retiro_publica_guardar(text, jsonb, jsonb, text) from public, anon;
grant execute on function kardex_entrevista_retiro_publica_guardar(text, jsonb, jsonb, text) to anon, authenticated;

-- 6. Registro presencial (lo llena el entrevistador dentro del ERP) --------
create or replace function kardex_entrevista_retiro_presencial_guardar(
  p_id uuid,
  p_datos jsonb,
  p_calificaciones jsonb default '{}'::jsonb,
  p_entrevistador text default null,
  p_fecha_entrevista date default null,
  p_firma_colaborador text default null,
  p_firma_entrevistador text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_estado text;
  v_fecha date;
  v_clave text;
  v_valor text;
begin
  if not kardex_entrevista_retiro_puede_editar() then
    raise exception 'Tu cuenta no tiene permiso para registrar entrevistas de retiro'
      using errcode = '42501';
  end if;

  select estado into v_estado from kardex_entrevista_retiro where id = p_id;
  if v_estado is null then
    raise exception 'No existe esa entrevista';
  end if;

  v_fecha := coalesce(p_fecha_entrevista, kardex_hoy_colombia());
  if v_fecha > kardex_hoy_colombia() then
    raise exception 'La fecha de la entrevista no puede ser futura';
  end if;

  update kardex_entrevista_retiro set
    estado = 'respondida',
    medio = 'presencial',
    respondida_at = coalesce(respondida_at, now()),
    fecha_entrevista = v_fecha,
    entrevistador = coalesce(nullif(btrim(coalesce(p_entrevistador, '')), ''), entrevistador),
    tipo_salida = nullif(btrim(coalesce(p_datos->>'tipo_salida', '')), ''),
    tipo_salida_otro = nullif(btrim(coalesce(p_datos->>'tipo_salida_otro', '')), ''),
    razon_principal = nullif(btrim(coalesce(p_datos->>'razon_principal', '')), ''),
    razon_principal_otro = nullif(btrim(coalesce(p_datos->>'razon_principal_otro', '')), ''),
    influyo = nullif(btrim(coalesce(p_datos->>'influyo', '')), ''),
    pudo_hacer = nullif(btrim(coalesce(p_datos->>'pudo_hacer', '')), ''),
    lo_mejor = nullif(btrim(coalesce(p_datos->>'lo_mejor', '')), ''),
    cambiaria = nullif(btrim(coalesce(p_datos->>'cambiaria', '')), ''),
    recomendaria = nullif(btrim(coalesce(p_datos->>'recomendaria', '')), ''),
    recomendaria_por_que = nullif(btrim(coalesce(p_datos->>'recomendaria_por_que', '')), ''),
    volveria = nullif(btrim(coalesce(p_datos->>'volveria', '')), ''),
    comentario = nullif(btrim(coalesce(p_datos->>'comentario', '')), ''),
    -- coalesce: volver a guardar sin repintar la firma no la borra.
    firma_colaborador = coalesce(nullif(btrim(coalesce(p_firma_colaborador, '')), ''), firma_colaborador),
    firma_entrevistador = coalesce(nullif(btrim(coalesce(p_firma_entrevistador, '')), ''), firma_entrevistador),
    updated_at = now()
  where id = p_id;

  delete from kardex_entrevista_retiro_calificacion where entrevista_id = p_id;
  for v_clave, v_valor in
    select key, value from jsonb_each_text(coalesce(p_calificaciones, '{}'::jsonb))
  loop
    if v_valor ~ '^[1-5]$' then
      insert into kardex_entrevista_retiro_calificacion (entrevista_id, aspecto, valor)
      values (p_id, left(v_clave, 60), v_valor::smallint)
      on conflict (entrevista_id, aspecto) do update set valor = excluded.valor;
    end if;
  end loop;
end;
$$;

revoke all on function kardex_entrevista_retiro_presencial_guardar(uuid, jsonb, jsonb, text, date, text, text) from public, anon;
grant execute on function kardex_entrevista_retiro_presencial_guardar(uuid, jsonb, jsonb, text, date, text, text) to authenticated;

create or replace function kardex_entrevista_retiro_eliminar(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not kardex_entrevista_retiro_puede_borrar() then
    raise exception 'Tu cuenta no tiene permiso para borrar entrevistas de retiro'
      using errcode = '42501';
  end if;
  delete from kardex_entrevista_retiro where id = p_id;
end;
$$;

revoke all on function kardex_entrevista_retiro_eliminar(uuid) from public, anon;
grant execute on function kardex_entrevista_retiro_eliminar(uuid) to authenticated;

-- 7. Lo que ve Gestion Humana ---------------------------------------------
-- La lista NO devuelve el token: una lista se pinta en pantalla, se comparte y
-- se deja abierta. El link se pide aparte y de uno en uno (ver _obtener).
create or replace function kardex_entrevista_retiro_listar(p_meses integer default 12)
returns table (
  id uuid,
  employee_id uuid,
  nombre text,
  cedula text,
  cargo text,
  ruta_zona text,
  fecha_ingreso date,
  fecha_retiro date,
  estado text,
  medio text,
  fecha_entrevista date,
  entrevistador text,
  razon_principal text,
  motivo_registrado text,
  link_vencido boolean,
  tiene_firma boolean,
  promedio numeric
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not kardex_entrevista_retiro_puede_ver() then
    raise exception 'Tu cuenta no tiene permiso para ver entrevistas de retiro'
      using errcode = '42501';
  end if;

  return query
  select er.id, er.employee_id, er.nombre, er.cedula, er.cargo, er.ruta_zona,
         er.fecha_ingreso, er.fecha_retiro, er.estado, er.medio,
         er.fecha_entrevista, er.entrevistador, er.razon_principal,
         e.motivo_renuncia,
         (er.estado = 'pendiente' and er.token_expira_at < now()),
         (er.firma_colaborador is not null),
         (select round(avg(c.valor), 2)
            from kardex_entrevista_retiro_calificacion c
           where c.entrevista_id = er.id)
  from kardex_entrevista_retiro er
  join employees e on e.id = er.employee_id
  where er.fecha_retiro >= (kardex_hoy_colombia() - (p_meses || ' months')::interval)::date
  order by er.fecha_retiro desc, er.nombre;
end;
$$;

revoke all on function kardex_entrevista_retiro_listar(integer) from public, anon;
grant execute on function kardex_entrevista_retiro_listar(integer) to authenticated;

-- Detalle de UNA entrevista, con el token (para reenviar el link) y las
-- calificaciones.
create or replace function kardex_entrevista_retiro_obtener(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v record;
  v_cals jsonb;
begin
  if not kardex_entrevista_retiro_puede_ver() then
    raise exception 'Tu cuenta no tiene permiso para ver entrevistas de retiro'
      using errcode = '42501';
  end if;

  select * into v from kardex_entrevista_retiro where id = p_id;
  if v.id is null then
    raise exception 'No existe esa entrevista';
  end if;

  select coalesce(jsonb_object_agg(c.aspecto, c.valor), '{}'::jsonb) into v_cals
  from kardex_entrevista_retiro_calificacion c where c.entrevista_id = p_id;

  return jsonb_build_object(
    'id', v.id, 'employee_id', v.employee_id,
    'nombre', v.nombre, 'cedula', v.cedula, 'cargo', v.cargo,
    'ruta_zona', v.ruta_zona, 'base_afiliado', v.base_afiliado,
    'fecha_ingreso', v.fecha_ingreso, 'fecha_retiro', v.fecha_retiro,
    'estado', v.estado, 'medio', v.medio,
    'fecha_entrevista', v.fecha_entrevista, 'entrevistador', v.entrevistador,
    'token', v.token, 'token_expira_at', v.token_expira_at,
    'link_vencido', (v.estado = 'pendiente' and v.token_expira_at < now()),
    'tipo_salida', v.tipo_salida, 'tipo_salida_otro', v.tipo_salida_otro,
    'razon_principal', v.razon_principal, 'razon_principal_otro', v.razon_principal_otro,
    'influyo', v.influyo, 'pudo_hacer', v.pudo_hacer,
    'lo_mejor', v.lo_mejor, 'cambiaria', v.cambiaria,
    'recomendaria', v.recomendaria, 'recomendaria_por_que', v.recomendaria_por_que,
    'volveria', v.volveria, 'comentario', v.comentario,
    'firma_colaborador', v.firma_colaborador,
    'firma_entrevistador', v.firma_entrevistador,
    'respondida_at', v.respondida_at,
    'calificaciones', v_cals
  );
end;
$$;

revoke all on function kardex_entrevista_retiro_obtener(uuid) from public, anon;
grant execute on function kardex_entrevista_retiro_obtener(uuid) to authenticated;

-- Quien se retiro y NO tiene entrevista. Es la mitad que importa del proceso:
-- sin esto la pantalla solo mostraria las entrevistas que alguien se acordo de
-- abrir, y nunca las que faltan.
create or replace function kardex_entrevista_retiro_pendientes(p_meses integer default 12)
returns table (
  employee_id uuid,
  nombre text,
  cedula text,
  cargo text,
  area text,
  fecha_ingreso date,
  fecha_salida date,
  motivo_renuncia text,
  dias_desde_salida integer
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not kardex_entrevista_retiro_puede_ver() then
    raise exception 'Tu cuenta no tiene permiso para ver entrevistas de retiro'
      using errcode = '42501';
  end if;

  return query
  select e.id, e.nombre, e.cedula, e.cargo, e.area,
         ps.fecha_ingreso, e.fecha_salida, e.motivo_renuncia,
         (kardex_hoy_colombia() - e.fecha_salida)::integer
  from employees e
  left join perfil_sociodemografico ps on ps.employee_id = e.id
  where e.fecha_salida is not null
    and e.fecha_salida >= (kardex_hoy_colombia() - (p_meses || ' months')::interval)::date
    and not exists (
      select 1 from kardex_entrevista_retiro er
      where er.employee_id = e.id and er.fecha_retiro = e.fecha_salida
    )
  order by e.fecha_salida desc, e.nombre;
end;
$$;

revoke all on function kardex_entrevista_retiro_pendientes(integer) from public, anon;
grant execute on function kardex_entrevista_retiro_pendientes(integer) to authenticated;

-- 8. El resumen: para que sirve todo esto --------------------------------
-- Un jsonb y no varias funciones porque son cuatro formas distintas de la
-- misma pregunta y la pantalla las pinta juntas. Solo cuenta las
-- RESPONDIDAS: una entrevista abierta y sin contestar no dice nada de por que
-- se fue nadie.
create or replace function kardex_entrevista_retiro_resumen(p_meses integer default 12)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_desde date;
  v_retirados integer;
  v_creadas integer;
  v_respondidas integer;
  v_razones jsonb;
  v_aspectos jsonb;
  v_recomendaria jsonb;
  v_volveria jsonb;
begin
  if not kardex_entrevista_retiro_puede_ver() then
    raise exception 'Tu cuenta no tiene permiso para ver entrevistas de retiro'
      using errcode = '42501';
  end if;

  v_desde := (kardex_hoy_colombia() - (p_meses || ' months')::interval)::date;

  select count(*) into v_retirados from employees
  where fecha_salida is not null and fecha_salida >= v_desde;

  select count(*), count(*) filter (where estado = 'respondida')
    into v_creadas, v_respondidas
  from kardex_entrevista_retiro where fecha_retiro >= v_desde;

  select coalesce(jsonb_agg(x order by x->>'n' desc), '[]'::jsonb) into v_razones
  from (
    select jsonb_build_object('razon', coalesce(razon_principal, 'Sin responder'),
                              'n', count(*)) as x
    from kardex_entrevista_retiro
    where fecha_retiro >= v_desde and estado = 'respondida'
    group by coalesce(razon_principal, 'Sin responder')
  ) t;

  select coalesce(jsonb_agg(x order by (x->>'promedio')::numeric), '[]'::jsonb)
    into v_aspectos
  from (
    select jsonb_build_object('aspecto', c.aspecto,
                              'respuestas', count(*),
                              'promedio', round(avg(c.valor), 2)) as x
    from kardex_entrevista_retiro_calificacion c
    join kardex_entrevista_retiro er on er.id = c.entrevista_id
    where er.fecha_retiro >= v_desde and er.estado = 'respondida'
    group by c.aspecto
  ) t;

  select jsonb_build_object(
    'si', count(*) filter (where recomendaria = 'Sí'),
    'no', count(*) filter (where recomendaria = 'No'),
    'sin_responder', count(*) filter (where recomendaria is null)
  ) into v_recomendaria
  from kardex_entrevista_retiro
  where fecha_retiro >= v_desde and estado = 'respondida';

  select jsonb_build_object(
    'si', count(*) filter (where volveria = 'Sí'),
    'tal_vez', count(*) filter (where volveria = 'Tal vez'),
    'no', count(*) filter (where volveria = 'No'),
    'sin_responder', count(*) filter (where volveria is null)
  ) into v_volveria
  from kardex_entrevista_retiro
  where fecha_retiro >= v_desde and estado = 'respondida';

  return jsonb_build_object(
    'meses', p_meses,
    'desde', v_desde,
    'retirados', v_retirados,
    'creadas', v_creadas,
    'respondidas', v_respondidas,
    -- Cobertura real del proceso: cuantos de los que se fueron dejaron su
    -- entrevista contestada. Es el numero honesto, no "cuantas abrimos".
    'cobertura_pct', case when v_retirados = 0 then null
                          else round(100.0 * v_respondidas / v_retirados, 1) end,
    'razones', v_razones,
    'aspectos', v_aspectos,
    'recomendaria', v_recomendaria,
    'volveria', v_volveria
  );
end;
$$;

revoke all on function kardex_entrevista_retiro_resumen(integer) from public, anon;
grant execute on function kardex_entrevista_retiro_resumen(integer) to authenticated;

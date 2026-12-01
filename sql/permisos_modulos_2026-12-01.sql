-- ---------------------------------------------------------------------------
-- "violates check constraint kardex_permisos_usuario_modulo_check"
-- ---------------------------------------------------------------------------
-- Sintoma: en Usuarios -> Editar permisos, marcar cualquier casilla de
-- Organigrama, Evaluaciones de desempeño o Planes de mejora hacia fallar el
-- guardado entero con ese mensaje.
--
-- Causa: esos tres modulos se agregaron al catalogo de la pantalla
-- (js/views/usuarios.js, v1.175.0 a v1.177.0) y NUNCA se agregaron a la
-- lista blanca de la base. La pantalla ofrecia 34 modulos y la base aceptaba
-- 31.
--
-- Y habia un daño peor que el mensaje: guardar BORRA todas las filas del
-- empleado y despues inserta las nuevas, en dos llamadas separadas desde el
-- navegador. Si el insert se rechaza, el borrado ya ocurrio: la cuenta se
-- queda sin ningun permiso y el usuario solo ve un error en rojo. Por eso
-- aqui no se arregla solo la lista.
--
-- Tres cosas, entonces:
--   1. la lista de modulos pasa a vivir en UN solo lugar;
--   2. guardar permisos se vuelve una sola operacion, que o pasa entera o no
--      pasa;
--   3. escribir permisos deja de estar al alcance de los viewer.
-- ---------------------------------------------------------------------------

-- 1. La lista, en un solo lugar --------------------------------------------
-- Estaba repetida en cada migracion que agregaba un modulo (seis veces ya),
-- y el dia que se agrego una sin tocar la ultima copia, se desincronizo.
-- Ahora el check la lee de aqui: agregar un modulo es un `create or replace`
-- de esta funcion y nada mas.
--
-- Es IMMUTABLE porque un check no admite nada que no lo sea. Reemplazarla no
-- revalida las filas que ya estan, que es justo lo que se quiere al ampliar
-- la lista.
create or replace function kardex_modulos_validos()
returns text[]
language sql
immutable
as $$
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
    -- Los tres que faltaban. El Tablero de Gerencia NO va aqui a proposito:
    -- comparte el modulo 'personal-rotacion' (ver VISTA_USA_MODULO en
    -- js/permissions.js), asi que no tiene clave propia.
    'organigrama', 'evaluaciones', 'planes-mejora'
  ];
$$;
revoke all on function kardex_modulos_validos() from public, anon;
grant execute on function kardex_modulos_validos() to authenticated;

-- Antes de cambiar el check: que no haya quedado guardado un modulo que la
-- lista nueva no contemple. Si lo hubiera, el alter fallaria a mitad y es
-- mejor saber cual es.
do $$
declare v_fuera text;
begin
  select string_agg(distinct modulo, ', ') into v_fuera
  from kardex_permisos_usuario
  where modulo <> all (kardex_modulos_validos());
  if v_fuera is not null then
    raise exception 'Hay permisos guardados de modulos que no estan en kardex_modulos_validos(): %', v_fuera;
  end if;
end $$;

alter table kardex_permisos_usuario drop constraint if exists kardex_permisos_usuario_modulo_check;
alter table kardex_permisos_usuario add constraint kardex_permisos_usuario_modulo_check
  check (modulo = any (kardex_modulos_validos()));

-- 2. Guardar es una sola operacion -----------------------------------------
-- El navegador mandaba un delete y luego un insert. Son dos transacciones:
-- si la segunda falla, la primera ya borro. Aqui las dos van dentro de la
-- misma funcion, asi que o quedan las filas nuevas o se quedan las viejas.
--
-- Ademas valida el modulo ANTES de tocar nada y dice cual esta mal, en vez
-- de dejar que el check suelte su mensaje con el nombre de la restriccion.
create or replace function kardex_permisos_usuario_guardar(
  p_employee_id uuid,
  p_filas jsonb
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_malos text;
  v_n integer;
begin
  -- Dar permisos es administrar el acceso de otros: no basta con estar
  -- autorizado. kardex_is_authorized() deja pasar tambien a los viewer.
  if coalesce(kardex_mi_rol_autorizado(), '') <> 'admin' then
    raise exception 'Solo una cuenta admin puede cambiar los permisos de otra'
      using errcode = '42501';
  end if;

  if p_employee_id is null then
    raise exception 'Falta el empleado';
  end if;

  select string_agg(distinct f.modulo, ', ') into v_malos
  from jsonb_to_recordset(coalesce(p_filas, '[]'::jsonb))
       as f(modulo text, ver boolean, agregar boolean, editar boolean, borrar boolean)
  where f.modulo is null or f.modulo <> all (kardex_modulos_validos());

  if v_malos is not null then
    raise exception 'Modulo desconocido: %. Agregalo a kardex_modulos_validos() en la base antes de ofrecerlo en Usuarios.', v_malos;
  end if;

  delete from kardex_permisos_usuario where employee_id = p_employee_id;

  insert into kardex_permisos_usuario
    (employee_id, modulo, ver, agregar, editar, borrar, creado_por_email)
  select p_employee_id, f.modulo,
         coalesce(f.ver, false), coalesce(f.agregar, false),
         coalesce(f.editar, false), coalesce(f.borrar, false),
         v_email
  from jsonb_to_recordset(coalesce(p_filas, '[]'::jsonb))
       as f(modulo text, ver boolean, agregar boolean, editar boolean, borrar boolean)
  -- Una fila con los cuatro en false no es un permiso: es su ausencia.
  where coalesce(f.ver, false) or coalesce(f.agregar, false)
     or coalesce(f.editar, false) or coalesce(f.borrar, false);

  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function kardex_permisos_usuario_guardar(uuid, jsonb) from public, anon;
grant execute on function kardex_permisos_usuario_guardar(uuid, jsonb) to authenticated;

-- 3. Escribir permisos es cosa de admin ------------------------------------
-- La politica decia kardex_is_authorized(), que es "tiene fila en
-- kardex_authorized_users" -- viewer incluido. Un viewer no ve la pantalla
-- de Usuarios, pero la API no depende de la pantalla: podia escribir
-- directo y darse a si mismo cualquier modulo.
--
-- La lectura se deja a cualquier cuenta autorizada porque la pantalla de
-- Usuarios la necesita y no expone nada que un admin no vea igual; la
-- ESCRITURA pasa a ser solo de admin, y en la practica solo por la funcion
-- de arriba.
drop policy if exists admin_all on kardex_permisos_usuario;

create policy permisos_leer on kardex_permisos_usuario
  for select using (coalesce(kardex_is_authorized(), false));

create policy permisos_escribir on kardex_permisos_usuario
  for all
  using (coalesce(kardex_mi_rol_autorizado() = 'admin', false))
  with check (coalesce(kardex_mi_rol_autorizado() = 'admin', false));

-- 4. Verificacion -----------------------------------------------------------
do $$
declare
  v_total integer;
  v_faltan text;
begin
  select cardinality(kardex_modulos_validos()) into v_total;

  select string_agg(m, ', ') into v_faltan
  from unnest(array['organigrama', 'evaluaciones', 'planes-mejora']) m
  where m <> all (kardex_modulos_validos());
  if v_faltan is not null then
    raise exception 'Faltaron modulos en la lista: %', v_faltan;
  end if;

  if to_regprocedure('public.kardex_permisos_usuario_guardar(uuid, jsonb)') is null then
    raise exception 'No quedo creada la funcion de guardado';
  end if;

  raise notice 'Modulos validos: %. Guardado atomico y politicas listas.', v_total;
end $$;

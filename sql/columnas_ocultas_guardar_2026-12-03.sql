-- Las columnas ocultas por cuenta se guardaban con un DELETE y un INSERT
-- sueltos desde el navegador. Dos problemas, y el segundo es el grave.
--
-- 1) No era atomico. Si el INSERT se caia despues del DELETE -- se corta el
--    wifi, el token vence justo ahi -- la cuenta quedaba SIN ninguna columna
--    oculta, o sea viendo todo. El fallo abre datos en vez de cerrarlos, que
--    es la peor direccion para fallar.
--
-- 2) Borraba mas de lo que sabia reponer. La pantalla "Editar permisos" ofrece
--    7 campos (telefono, correo, salario, fecha de salida, motivo de renuncia,
--    contactos, hijos), pero el mecanismo real -- to_jsonb(e) - v_ocultos en
--    kardex_empleados_con_perfil -- puede ocultar CUALQUIER columna de
--    employees o de perfil_sociodemografico. Hoy hay una cuenta con 17 campos
--    ocultos, y 14 de ellos la pantalla no los muestra: raza, tipo de sangre,
--    grado de escolaridad, composicion familiar, tipo de vivienda, tallas,
--    turno, observaciones... Como el guardado borraba TODAS las filas del
--    empleado y reponia solo las 7 que la pantalla conoce, bastaba abrir
--    "Editar permisos" y pulsar Guardar -- sin tocar nada -- para destapar
--    raza y tipo de sangre.
--
-- Por eso la funcion recibe dos listas: p_campos, lo que hay que ocultar, y
-- p_gestionados, los campos que esa pantalla sabe manejar. Solo borra dentro
-- de p_gestionados. Lo que la pantalla no ofrece, no lo toca. Asi, el dia que
-- alguien agregue una columna por SQL y la pantalla no se actualice, el peor
-- caso es que no se pueda editar desde la interfaz -- no que se destape.
--
-- Y exige admin, igual que kardex_permisos_usuario_guardar, que es la
-- operacion hermana de la misma pantalla. Las dos deciden que ve otra cuenta;
-- no tiene sentido que una pida admin y la otra se conforme con estar
-- autorizado, que es lo que pasaba: kardex_is_authorized() deja pasar a los
-- viewer, asi que un viewer podia levantarle la restriccion a otra cuenta.

create or replace function public.kardex_columnas_ocultas_guardar(
  p_employee_id uuid,
  p_campos text[],
  p_gestionados text[]
) returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_malos text;
  v_n integer;
begin
  if coalesce(kardex_mi_rol_autorizado(), '') <> 'admin' then
    raise exception 'Solo una cuenta admin puede cambiar que columnas ve otra'
      using errcode = '42501';
  end if;

  if p_employee_id is null then
    raise exception 'Falta el empleado';
  end if;

  -- No se puede pedir ocultar algo que la pantalla dice no manejar: seria
  -- escribir una fila que ella misma no podria volver a quitar.
  select string_agg(distinct c, ', ') into v_malos
  from unnest(coalesce(p_campos, '{}')) as c
  where c <> all (coalesce(p_gestionados, '{}'));

  if v_malos is not null then
    raise exception 'Estos campos no estan entre los que la pantalla maneja: %', v_malos;
  end if;

  delete from kardex_columnas_ocultas_empleados
   where employee_id = p_employee_id
     and campo = any (coalesce(p_gestionados, '{}'));

  insert into kardex_columnas_ocultas_empleados (employee_id, campo, creado_por_email)
  select p_employee_id, c, v_email
    from unnest(coalesce(p_campos, '{}')) as c;

  get diagnostics v_n = row_count;
  return v_n;
end;
$function$;

revoke all on function public.kardex_columnas_ocultas_guardar(uuid, text[], text[]) from public, anon;
grant execute on function public.kardex_columnas_ocultas_guardar(uuid, text[], text[]) to authenticated;

-- Y se alinean las dos tablas de restriccion con la de permisos: leerlas
-- puede cualquier autorizado (la pantalla necesita mostrarlas), escribirlas
-- solo un admin.
drop policy if exists admin_all on public.kardex_columnas_ocultas_empleados;

create policy kardex_columnas_ocultas_sel on public.kardex_columnas_ocultas_empleados
  for select using (coalesce(kardex_is_authorized(), false));

create policy kardex_columnas_ocultas_mod on public.kardex_columnas_ocultas_empleados
  for all using (coalesce(kardex_mi_rol_autorizado() = 'admin', false))
          with check (coalesce(kardex_mi_rol_autorizado() = 'admin', false));

drop policy if exists admin_all on public.kardex_restriccion_activos_empleados;

create policy kardex_restriccion_activos_sel on public.kardex_restriccion_activos_empleados
  for select using (coalesce(kardex_is_authorized(), false));

create policy kardex_restriccion_activos_mod on public.kardex_restriccion_activos_empleados
  for all using (coalesce(kardex_mi_rol_autorizado() = 'admin', false))
          with check (coalesce(kardex_mi_rol_autorizado() = 'admin', false));

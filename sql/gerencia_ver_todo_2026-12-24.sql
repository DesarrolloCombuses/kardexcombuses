-- Grupo GERENCIA: la cuenta del Gerente ve todo el ERP y no cambia nada.
--
-- Hasta hoy los grupos eran 6 y solo GESTION HUMANA abria modulos; para que
-- alguien viera un modulo habia que marcarle "ver" a mano, modulo por modulo,
-- en Usuarios (37 casillas). GERENCIA da "ver" en los 37 de una vez y nada
-- mas: agregar, editar y borrar siguen saliendo solo de lo que la cuenta
-- tenga marcado a mano.
--
-- Como se hace: TODA la lectura del ERP termina en kardex_tiene_permiso(
-- modulo, 'ver') -- las policies de las tablas y los guardianes *_puede_ver()
-- lo llaman --, asi que basta con una rama ahi. Se revisaron las 80 tablas y
-- los 121 RPC que usa el navegador: ninguno lee por otro camino, salvo
-- estos, que GERENCIA a proposito NO ve:
--   * el diagnostico de las incapacidades (kardex_puede_ver_diagnostico():
--     solo admin y Gestion Humana; es un dato de salud);
--   * la configuracion de cuentas (Usuarios: grupos, permisos sueltos,
--     columnas ocultas), que es del admin.
--
-- Lo que habia que cerrar ANTES de repartir "ver": dos lugares donde "ver"
-- dejaba escribir.
--   1. 11 policies FOR ALL de storage.objects llevaban "ver" en el USING, y
--      en una policy FOR ALL el USING gobierna tambien UPDATE y DELETE: quien
--      solo podia ver un modulo podia borrar o pisar sus archivos (hojas de
--      vida, fotos, firmas, facturas, soportes, informes, procesos,
--      entrevistas) llamando la API de Storage a mano. Se parte cada una en
--      cuatro: leer = el USING de siempre; subir = el WITH CHECK de siempre;
--      cambiar y borrar = las DOS condiciones a la vez. Asi nadie gana nada:
--      quien hoy escribe sigue escribiendo, y quien solo ve, solo ve. El
--      navegador nunca borra ni reemplaza archivos en esos buckets (sube con
--      nombre nuevo y borra solo la fila), asi que ninguna pantalla cambia.
--   2. kardex_informes_disc_marcar_revisado() guardaba con "ver". Ese se deja
--      igual para todos salvo GERENCIA (ver el comentario adentro).
--   La otra funcion que escribe con "ver", kardex_pd_envios_refrescar(), se
--   deja: solo anota el resultado de un WhatsApp que ya salio, no cambia nada
--   del proceso.
--
-- Repetible: drop ... if exists antes de cada create, y create or replace en
-- las funciones (conservan sus grants).

begin;

-- Crear o borrar una policy pide un bloqueo exclusivo de storage.objects, que
-- es de todo el proyecto (no solo de Kardex). Si alguien la tiene ocupada, es
-- mejor fallar a los 5 segundos que quedarse en la fila con todas las apps
-- esperando detras de esta transaccion.
set local lock_timeout = '5s';

-- 1. El grupo ------------------------------------------------------------------

alter table kardex_empleado_grupos drop constraint if exists kardex_empleado_grupos_grupo_check;
alter table kardex_empleado_grupos add constraint kardex_empleado_grupos_grupo_check
  check (grupo = any (array[
    'CONTABILIDAD', 'DIRECCION ADMINISTRATIVA', 'OPERACIONES',
    'GESTION Y CONTROL DE FLOTA', 'GESTION HUMANA', 'DESARROLLO TECNOLOGICO',
    'GERENCIA'
  ]));

-- 2. "ver" en todos los modulos ---------------------------------------------------
--
-- Solo 'ver', y solo los modulos de kardex_modulos_validos() (los mismos 37
-- de la pantalla Usuarios). kardex_mi_grupo() se pregunta solo cuando la
-- cuenta no tiene el permiso escrito, que es el caso de siempre para 'ver'
-- fallido; las demas acciones no llegan a preguntarlo.

create or replace function public.kardex_tiene_permiso(p_modulo text, p_accion text)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select exists (
    select 1 from kardex_permisos_usuario pu
    where pu.employee_id = kardex_own_employee_id()
      and pu.modulo = p_modulo
      and case p_accion
        when 'ver' then pu.ver
        when 'agregar' then pu.agregar
        when 'editar' then pu.editar
        when 'borrar' then pu.borrar
        else false
      end
  )
  or (
    p_accion = 'ver'
    and p_modulo = any (kardex_modulos_validos())
    and coalesce(kardex_mi_grupo() = 'GERENCIA', false)
  );
$function$;

-- El navegador arma el menu y decide que botones mostrar con esta lista. Si
-- no supiera del grupo, el Gerente entraria a un ERP sin un solo enlace
-- aunque la base le dejara leer todo. Lo que la cuenta tenga escrito manda;
-- el grupo solo agrega 'ver'.

create or replace function public.kardex_mis_permisos_modulos()
 returns table(modulo text, ver boolean, agregar boolean, editar boolean, borrar boolean)
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  with propios as (
    select pu.modulo, pu.ver, pu.agregar, pu.editar, pu.borrar
      from kardex_permisos_usuario pu
     where pu.employee_id = kardex_own_employee_id()
  ),
  del_grupo as (
    select u.modulo
      from unnest(kardex_modulos_validos()) as u(modulo)
     where coalesce(kardex_mi_grupo() = 'GERENCIA', false)
  )
  select coalesce(p.modulo, g.modulo),
         coalesce(p.ver, false) or g.modulo is not null,
         coalesce(p.agregar, false),
         coalesce(p.editar, false),
         coalesce(p.borrar, false)
    from propios p
    full join del_grupo g on g.modulo = p.modulo;
$function$;

-- 3. Revisar un informe no es verlo -------------------------------------------------

CREATE OR REPLACE FUNCTION public.kardex_informes_disc_marcar_revisado(p_id uuid, p_revisado boolean DEFAULT true, p_nombre text DEFAULT NULL::text)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_correo text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_cuando timestamptz;
begin
  -- Revisar no es solo mirar: apaga el contador de pendientes de Gestion
  -- Humana. GERENCIA ve todo (kardex_tiene_permiso le da 'ver' en todos
  -- los modulos), pero no marca nada: si lo hiciera, Gestion Humana daria
  -- por revisado un informe que nadie de su area leyo.
  if not (kardex_es_gestion_humana()
          or (kardex_tiene_permiso('informes-disciplinarios', 'ver')
              and coalesce(kardex_mi_grupo(), '') <> 'GERENCIA')) then
    raise exception 'Tu cuenta no tiene permiso para revisar informes disciplinarios'
      using errcode = '42501';
  end if;

  if p_revisado then
    update kardex_informes_disciplinarios
       set revisado_en = now(),
           revisado_por_email = v_correo,
           revisado_por_nombre = nullif(btrim(coalesce(p_nombre, '')), ''),
           updated_at = now()
     where id = p_id
     returning revisado_en into v_cuando;
  else
    update kardex_informes_disciplinarios
       set revisado_en = null,
           revisado_por_email = null,
           revisado_por_nombre = null,
           updated_at = now()
     where id = p_id
     returning revisado_en into v_cuando;
  end if;

  if not found then
    raise exception 'No existe ese informe disciplinario';
  end if;

  return v_cuando;
end;
$function$;

-- 4. Storage: "ver" ya no deja borrar ni pisar archivos ---------------------------

-- permiso_rw_hojas_vida
drop policy if exists "permiso_rw_hojas_vida_leer" on storage.objects;
drop policy if exists "permiso_rw_hojas_vida_subir" on storage.objects;
drop policy if exists "permiso_rw_hojas_vida_cambiar" on storage.objects;
drop policy if exists "permiso_rw_hojas_vida_borrar" on storage.objects;
create policy "permiso_rw_hojas_vida_leer" on storage.objects
  for select to public
  using (((bucket_id = 'hojas-vida'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_tiene_permiso('aspirantes'::text, 'ver'::text) OR kardex_tiene_permiso('aspirantes'::text, 'agregar'::text))));
create policy "permiso_rw_hojas_vida_subir" on storage.objects
  for insert to public
  with check (((bucket_id = 'hojas-vida'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('aspirantes'::text, 'agregar'::text)));
create policy "permiso_rw_hojas_vida_cambiar" on storage.objects
  for update to public
  using ((((bucket_id = 'hojas-vida'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_tiene_permiso('aspirantes'::text, 'ver'::text) OR kardex_tiene_permiso('aspirantes'::text, 'agregar'::text)))) and (((bucket_id = 'hojas-vida'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('aspirantes'::text, 'agregar'::text))))
  with check (((bucket_id = 'hojas-vida'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('aspirantes'::text, 'agregar'::text)));
create policy "permiso_rw_hojas_vida_borrar" on storage.objects
  for delete to public
  using ((((bucket_id = 'hojas-vida'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_tiene_permiso('aspirantes'::text, 'ver'::text) OR kardex_tiene_permiso('aspirantes'::text, 'agregar'::text)))) and (((bucket_id = 'hojas-vida'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('aspirantes'::text, 'agregar'::text))));
drop policy if exists "permiso_rw_hojas_vida" on storage.objects;

-- permiso_rw_fotos_empleados
drop policy if exists "permiso_rw_fotos_empleados_leer" on storage.objects;
drop policy if exists "permiso_rw_fotos_empleados_subir" on storage.objects;
drop policy if exists "permiso_rw_fotos_empleados_cambiar" on storage.objects;
drop policy if exists "permiso_rw_fotos_empleados_borrar" on storage.objects;
create policy "permiso_rw_fotos_empleados_leer" on storage.objects
  for select to public
  using (((bucket_id = 'fotos-empleados'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_tiene_permiso('empleados'::text, 'ver'::text) OR kardex_tiene_permiso('empleados'::text, 'agregar'::text))));
create policy "permiso_rw_fotos_empleados_subir" on storage.objects
  for insert to public
  with check (((bucket_id = 'fotos-empleados'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('empleados'::text, 'agregar'::text)));
create policy "permiso_rw_fotos_empleados_cambiar" on storage.objects
  for update to public
  using ((((bucket_id = 'fotos-empleados'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_tiene_permiso('empleados'::text, 'ver'::text) OR kardex_tiene_permiso('empleados'::text, 'agregar'::text)))) and (((bucket_id = 'fotos-empleados'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('empleados'::text, 'agregar'::text))))
  with check (((bucket_id = 'fotos-empleados'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('empleados'::text, 'agregar'::text)));
create policy "permiso_rw_fotos_empleados_borrar" on storage.objects
  for delete to public
  using ((((bucket_id = 'fotos-empleados'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_tiene_permiso('empleados'::text, 'ver'::text) OR kardex_tiene_permiso('empleados'::text, 'agregar'::text)))) and (((bucket_id = 'fotos-empleados'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('empleados'::text, 'agregar'::text))));
drop policy if exists "permiso_rw_fotos_empleados" on storage.objects;

-- permiso_rw_firmas
drop policy if exists "permiso_rw_firmas_leer" on storage.objects;
drop policy if exists "permiso_rw_firmas_subir" on storage.objects;
drop policy if exists "permiso_rw_firmas_cambiar" on storage.objects;
drop policy if exists "permiso_rw_firmas_borrar" on storage.objects;
create policy "permiso_rw_firmas_leer" on storage.objects
  for select to public
  using (((bucket_id = 'firmas'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_tiene_permiso('salida'::text, 'agregar'::text) OR kardex_tiene_permiso('historial'::text, 'ver'::text))));
create policy "permiso_rw_firmas_subir" on storage.objects
  for insert to public
  with check (((bucket_id = 'firmas'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('salida'::text, 'agregar'::text)));
create policy "permiso_rw_firmas_cambiar" on storage.objects
  for update to public
  using ((((bucket_id = 'firmas'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_tiene_permiso('salida'::text, 'agregar'::text) OR kardex_tiene_permiso('historial'::text, 'ver'::text)))) and (((bucket_id = 'firmas'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('salida'::text, 'agregar'::text))))
  with check (((bucket_id = 'firmas'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('salida'::text, 'agregar'::text)));
create policy "permiso_rw_firmas_borrar" on storage.objects
  for delete to public
  using ((((bucket_id = 'firmas'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_tiene_permiso('salida'::text, 'agregar'::text) OR kardex_tiene_permiso('historial'::text, 'ver'::text)))) and (((bucket_id = 'firmas'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('salida'::text, 'agregar'::text))));
drop policy if exists "permiso_rw_firmas" on storage.objects;

-- permiso_rw_fotos_entrega
drop policy if exists "permiso_rw_fotos_entrega_leer" on storage.objects;
drop policy if exists "permiso_rw_fotos_entrega_subir" on storage.objects;
drop policy if exists "permiso_rw_fotos_entrega_cambiar" on storage.objects;
drop policy if exists "permiso_rw_fotos_entrega_borrar" on storage.objects;
create policy "permiso_rw_fotos_entrega_leer" on storage.objects
  for select to public
  using (((bucket_id = 'fotos-entrega'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_tiene_permiso('salida'::text, 'agregar'::text) OR kardex_tiene_permiso('historial'::text, 'ver'::text))));
create policy "permiso_rw_fotos_entrega_subir" on storage.objects
  for insert to public
  with check (((bucket_id = 'fotos-entrega'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('salida'::text, 'agregar'::text)));
create policy "permiso_rw_fotos_entrega_cambiar" on storage.objects
  for update to public
  using ((((bucket_id = 'fotos-entrega'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_tiene_permiso('salida'::text, 'agregar'::text) OR kardex_tiene_permiso('historial'::text, 'ver'::text)))) and (((bucket_id = 'fotos-entrega'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('salida'::text, 'agregar'::text))))
  with check (((bucket_id = 'fotos-entrega'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('salida'::text, 'agregar'::text)));
create policy "permiso_rw_fotos_entrega_borrar" on storage.objects
  for delete to public
  using ((((bucket_id = 'fotos-entrega'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_tiene_permiso('salida'::text, 'agregar'::text) OR kardex_tiene_permiso('historial'::text, 'ver'::text)))) and (((bucket_id = 'fotos-entrega'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('salida'::text, 'agregar'::text))));
drop policy if exists "permiso_rw_fotos_entrega" on storage.objects;

-- permiso_rw_facturas_bucket
drop policy if exists "permiso_rw_facturas_bucket_leer" on storage.objects;
drop policy if exists "permiso_rw_facturas_bucket_subir" on storage.objects;
drop policy if exists "permiso_rw_facturas_bucket_cambiar" on storage.objects;
drop policy if exists "permiso_rw_facturas_bucket_borrar" on storage.objects;
create policy "permiso_rw_facturas_bucket_leer" on storage.objects
  for select to public
  using (((bucket_id = 'facturas'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_tiene_permiso('facturas'::text, 'ver'::text) OR kardex_tiene_permiso('facturas'::text, 'agregar'::text))));
create policy "permiso_rw_facturas_bucket_subir" on storage.objects
  for insert to public
  with check (((bucket_id = 'facturas'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('facturas'::text, 'agregar'::text)));
create policy "permiso_rw_facturas_bucket_cambiar" on storage.objects
  for update to public
  using ((((bucket_id = 'facturas'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_tiene_permiso('facturas'::text, 'ver'::text) OR kardex_tiene_permiso('facturas'::text, 'agregar'::text)))) and (((bucket_id = 'facturas'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('facturas'::text, 'agregar'::text))))
  with check (((bucket_id = 'facturas'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('facturas'::text, 'agregar'::text)));
create policy "permiso_rw_facturas_bucket_borrar" on storage.objects
  for delete to public
  using ((((bucket_id = 'facturas'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_tiene_permiso('facturas'::text, 'ver'::text) OR kardex_tiene_permiso('facturas'::text, 'agregar'::text)))) and (((bucket_id = 'facturas'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('facturas'::text, 'agregar'::text))));
drop policy if exists "permiso_rw_facturas_bucket" on storage.objects;

-- permiso_rw_permisos_soportes
drop policy if exists "permiso_rw_permisos_soportes_leer" on storage.objects;
drop policy if exists "permiso_rw_permisos_soportes_subir" on storage.objects;
drop policy if exists "permiso_rw_permisos_soportes_cambiar" on storage.objects;
drop policy if exists "permiso_rw_permisos_soportes_borrar" on storage.objects;
create policy "permiso_rw_permisos_soportes_leer" on storage.objects
  for select to public
  using (((bucket_id = 'permisos-soportes'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('permisos-vacaciones'::text, 'ver'::text)));
create policy "permiso_rw_permisos_soportes_subir" on storage.objects
  for insert to public
  with check (((bucket_id = 'permisos-soportes'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('permisos-vacaciones'::text, 'agregar'::text)));
create policy "permiso_rw_permisos_soportes_cambiar" on storage.objects
  for update to public
  using ((((bucket_id = 'permisos-soportes'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('permisos-vacaciones'::text, 'ver'::text))) and (((bucket_id = 'permisos-soportes'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('permisos-vacaciones'::text, 'agregar'::text))))
  with check (((bucket_id = 'permisos-soportes'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('permisos-vacaciones'::text, 'agregar'::text)));
create policy "permiso_rw_permisos_soportes_borrar" on storage.objects
  for delete to public
  using ((((bucket_id = 'permisos-soportes'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('permisos-vacaciones'::text, 'ver'::text))) and (((bucket_id = 'permisos-soportes'::text) AND (auth.role() = 'authenticated'::text) AND kardex_tiene_permiso('permisos-vacaciones'::text, 'agregar'::text))));
drop policy if exists "permiso_rw_permisos_soportes" on storage.objects;

-- permiso_rw_firmas_actividades
drop policy if exists "permiso_rw_firmas_actividades_leer" on storage.objects;
drop policy if exists "permiso_rw_firmas_actividades_subir" on storage.objects;
drop policy if exists "permiso_rw_firmas_actividades_cambiar" on storage.objects;
drop policy if exists "permiso_rw_firmas_actividades_borrar" on storage.objects;
create policy "permiso_rw_firmas_actividades_leer" on storage.objects
  for select to public
  using (((bucket_id = 'firmas'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_es_gestion_humana() OR kardex_tiene_permiso('actividades'::text, 'agregar'::text) OR kardex_tiene_permiso('actividades'::text, 'ver'::text))));
create policy "permiso_rw_firmas_actividades_subir" on storage.objects
  for insert to public
  with check (((bucket_id = 'firmas'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_es_gestion_humana() OR kardex_tiene_permiso('actividades'::text, 'agregar'::text))));
create policy "permiso_rw_firmas_actividades_cambiar" on storage.objects
  for update to public
  using ((((bucket_id = 'firmas'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_es_gestion_humana() OR kardex_tiene_permiso('actividades'::text, 'agregar'::text) OR kardex_tiene_permiso('actividades'::text, 'ver'::text)))) and (((bucket_id = 'firmas'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_es_gestion_humana() OR kardex_tiene_permiso('actividades'::text, 'agregar'::text)))))
  with check (((bucket_id = 'firmas'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_es_gestion_humana() OR kardex_tiene_permiso('actividades'::text, 'agregar'::text))));
create policy "permiso_rw_firmas_actividades_borrar" on storage.objects
  for delete to public
  using ((((bucket_id = 'firmas'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_es_gestion_humana() OR kardex_tiene_permiso('actividades'::text, 'agregar'::text) OR kardex_tiene_permiso('actividades'::text, 'ver'::text)))) and (((bucket_id = 'firmas'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_es_gestion_humana() OR kardex_tiene_permiso('actividades'::text, 'agregar'::text)))));
drop policy if exists "permiso_rw_firmas_actividades" on storage.objects;

-- permiso_rw_fotos_entrega_actividades
drop policy if exists "permiso_rw_fotos_entrega_actividades_leer" on storage.objects;
drop policy if exists "permiso_rw_fotos_entrega_actividades_subir" on storage.objects;
drop policy if exists "permiso_rw_fotos_entrega_actividades_cambiar" on storage.objects;
drop policy if exists "permiso_rw_fotos_entrega_actividades_borrar" on storage.objects;
create policy "permiso_rw_fotos_entrega_actividades_leer" on storage.objects
  for select to public
  using (((bucket_id = 'fotos-entrega'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_es_gestion_humana() OR kardex_tiene_permiso('actividades'::text, 'agregar'::text) OR kardex_tiene_permiso('actividades'::text, 'ver'::text))));
create policy "permiso_rw_fotos_entrega_actividades_subir" on storage.objects
  for insert to public
  with check (((bucket_id = 'fotos-entrega'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_es_gestion_humana() OR kardex_tiene_permiso('actividades'::text, 'agregar'::text))));
create policy "permiso_rw_fotos_entrega_actividades_cambiar" on storage.objects
  for update to public
  using ((((bucket_id = 'fotos-entrega'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_es_gestion_humana() OR kardex_tiene_permiso('actividades'::text, 'agregar'::text) OR kardex_tiene_permiso('actividades'::text, 'ver'::text)))) and (((bucket_id = 'fotos-entrega'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_es_gestion_humana() OR kardex_tiene_permiso('actividades'::text, 'agregar'::text)))))
  with check (((bucket_id = 'fotos-entrega'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_es_gestion_humana() OR kardex_tiene_permiso('actividades'::text, 'agregar'::text))));
create policy "permiso_rw_fotos_entrega_actividades_borrar" on storage.objects
  for delete to public
  using ((((bucket_id = 'fotos-entrega'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_es_gestion_humana() OR kardex_tiene_permiso('actividades'::text, 'agregar'::text) OR kardex_tiene_permiso('actividades'::text, 'ver'::text)))) and (((bucket_id = 'fotos-entrega'::text) AND (auth.role() = 'authenticated'::text) AND (kardex_es_gestion_humana() OR kardex_tiene_permiso('actividades'::text, 'agregar'::text)))));
drop policy if exists "permiso_rw_fotos_entrega_actividades" on storage.objects;

-- rw_informes_disciplinarios
drop policy if exists "rw_informes_disciplinarios_leer" on storage.objects;
drop policy if exists "rw_informes_disciplinarios_subir" on storage.objects;
drop policy if exists "rw_informes_disciplinarios_cambiar" on storage.objects;
drop policy if exists "rw_informes_disciplinarios_borrar" on storage.objects;
create policy "rw_informes_disciplinarios_leer" on storage.objects
  for select to authenticated
  using (((bucket_id = 'informes-disciplinarios'::text) AND (kardex_es_gestion_humana() OR kardex_tiene_permiso('informes-disciplinarios'::text, 'ver'::text))));
create policy "rw_informes_disciplinarios_subir" on storage.objects
  for insert to authenticated
  with check (((bucket_id = 'informes-disciplinarios'::text) AND (kardex_es_gestion_humana() OR kardex_tiene_permiso('informes-disciplinarios'::text, 'agregar'::text) OR kardex_tiene_permiso('informes-disciplinarios'::text, 'editar'::text))));
create policy "rw_informes_disciplinarios_cambiar" on storage.objects
  for update to authenticated
  using ((((bucket_id = 'informes-disciplinarios'::text) AND (kardex_es_gestion_humana() OR kardex_tiene_permiso('informes-disciplinarios'::text, 'ver'::text)))) and (((bucket_id = 'informes-disciplinarios'::text) AND (kardex_es_gestion_humana() OR kardex_tiene_permiso('informes-disciplinarios'::text, 'agregar'::text) OR kardex_tiene_permiso('informes-disciplinarios'::text, 'editar'::text)))))
  with check (((bucket_id = 'informes-disciplinarios'::text) AND (kardex_es_gestion_humana() OR kardex_tiene_permiso('informes-disciplinarios'::text, 'agregar'::text) OR kardex_tiene_permiso('informes-disciplinarios'::text, 'editar'::text))));
create policy "rw_informes_disciplinarios_borrar" on storage.objects
  for delete to authenticated
  using ((((bucket_id = 'informes-disciplinarios'::text) AND (kardex_es_gestion_humana() OR kardex_tiene_permiso('informes-disciplinarios'::text, 'ver'::text)))) and (((bucket_id = 'informes-disciplinarios'::text) AND (kardex_es_gestion_humana() OR kardex_tiene_permiso('informes-disciplinarios'::text, 'agregar'::text) OR kardex_tiene_permiso('informes-disciplinarios'::text, 'editar'::text)))));
drop policy if exists "rw_informes_disciplinarios" on storage.objects;

-- rw_procesos_disciplinarios
drop policy if exists "rw_procesos_disciplinarios_leer" on storage.objects;
drop policy if exists "rw_procesos_disciplinarios_subir" on storage.objects;
drop policy if exists "rw_procesos_disciplinarios_cambiar" on storage.objects;
drop policy if exists "rw_procesos_disciplinarios_borrar" on storage.objects;
create policy "rw_procesos_disciplinarios_leer" on storage.objects
  for select to authenticated
  using (((bucket_id = 'procesos-disciplinarios'::text) AND kardex_pd_autorizado('ver'::text)));
create policy "rw_procesos_disciplinarios_subir" on storage.objects
  for insert to authenticated
  with check (((bucket_id = 'procesos-disciplinarios'::text) AND (kardex_pd_autorizado('agregar'::text) OR kardex_pd_autorizado('editar'::text))));
create policy "rw_procesos_disciplinarios_cambiar" on storage.objects
  for update to authenticated
  using ((((bucket_id = 'procesos-disciplinarios'::text) AND kardex_pd_autorizado('ver'::text))) and (((bucket_id = 'procesos-disciplinarios'::text) AND (kardex_pd_autorizado('agregar'::text) OR kardex_pd_autorizado('editar'::text)))))
  with check (((bucket_id = 'procesos-disciplinarios'::text) AND (kardex_pd_autorizado('agregar'::text) OR kardex_pd_autorizado('editar'::text))));
create policy "rw_procesos_disciplinarios_borrar" on storage.objects
  for delete to authenticated
  using ((((bucket_id = 'procesos-disciplinarios'::text) AND kardex_pd_autorizado('ver'::text))) and (((bucket_id = 'procesos-disciplinarios'::text) AND (kardex_pd_autorizado('agregar'::text) OR kardex_pd_autorizado('editar'::text)))));
drop policy if exists "rw_procesos_disciplinarios" on storage.objects;

-- rw_entrevistas_retiro
drop policy if exists "rw_entrevistas_retiro_leer" on storage.objects;
drop policy if exists "rw_entrevistas_retiro_subir" on storage.objects;
drop policy if exists "rw_entrevistas_retiro_cambiar" on storage.objects;
drop policy if exists "rw_entrevistas_retiro_borrar" on storage.objects;
create policy "rw_entrevistas_retiro_leer" on storage.objects
  for select to authenticated
  using (((bucket_id = 'entrevistas-retiro'::text) AND COALESCE(kardex_entrevista_retiro_puede_ver(), false)));
create policy "rw_entrevistas_retiro_subir" on storage.objects
  for insert to authenticated
  with check (((bucket_id = 'entrevistas-retiro'::text) AND COALESCE(kardex_entrevista_retiro_puede_editar(), false)));
create policy "rw_entrevistas_retiro_cambiar" on storage.objects
  for update to authenticated
  using ((((bucket_id = 'entrevistas-retiro'::text) AND COALESCE(kardex_entrevista_retiro_puede_ver(), false))) and (((bucket_id = 'entrevistas-retiro'::text) AND COALESCE(kardex_entrevista_retiro_puede_editar(), false))))
  with check (((bucket_id = 'entrevistas-retiro'::text) AND COALESCE(kardex_entrevista_retiro_puede_editar(), false)));
create policy "rw_entrevistas_retiro_borrar" on storage.objects
  for delete to authenticated
  using ((((bucket_id = 'entrevistas-retiro'::text) AND COALESCE(kardex_entrevista_retiro_puede_ver(), false))) and (((bucket_id = 'entrevistas-retiro'::text) AND COALESCE(kardex_entrevista_retiro_puede_editar(), false))));
drop policy if exists "rw_entrevistas_retiro" on storage.objects;

commit;

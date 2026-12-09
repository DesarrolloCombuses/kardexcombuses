-- Cierra el bucket legado pruebas-disciplinarias, que quedo fuera del parche
-- del 2026-12-03.
--
-- QUE FALTABA. sql/rls_disciplinarios_legados_2026-12-03.sql cerro las tres
-- tablas del programa viejo (procesos_disciplinarios, pd_pruebas, pd_config)
-- pero no su bucket. Sus cuatro policies pd_bucket_select / _insert / _update
-- / _delete pedian una sola cosa:
--
--     bucket_id = 'pruebas-disciplinarias'
--
-- para el rol authenticated. O sea: ninguna condicion. De las 48 cuentas de
-- auth.users solo 5 estan autorizadas en Kardex, asi que las otras 43 -- flota,
-- despachadores, auditores y el autoservicio de los propios empleados -- podian
-- leer, sobrescribir y BORRAR los 11 archivos de evidencia que guarda. El
-- borrado es lo peor: es evidencia de procesos disciplinarios reales, y quien
-- mas interes tiene en que desaparezca es justo quien tenia la llave.
--
-- Fue un olvido, no una decision: el archivo del 2026-12-03 ni lo menciona.
--
-- POR QUE SE PUEDE CERRAR SIN MIEDO. El ERP no usa este bucket: no hay una sola
-- mencion de 'pruebas-disciplinarias' en js/ (el modulo nuevo sube a
-- procesos-disciplinarios, que ya va por kardex_pd_autorizado). Y el programa
-- viejo no le escribe desde hace medio ano: sus 11 objetos son todos del 17 al
-- 19 de junio de 2026.
--
-- "TO AUTHENTICATED" ES OBLIGATORIO, no es adorno. Sin esa clausula Postgres
-- evalua la policy tambien para anon, que no puede ejecutar el guardian, y
-- entonces falla TODA lectura o subida anonima de Storage del proyecto, no solo
-- la de este bucket. Paso el 2026-12-03 con el bucket de entrevistas: la pagina
-- de ZCI, que comparte este Supabase, dejo de listar sus formularios. Ver el
-- comentario de sql/entrevista_retiro_escaneo_2026-12-03.sql.
--
-- Se usa el MISMO guardian de la tabla viva, kardex_pd_autorizado(), por la
-- misma razon que en el archivo del 2026-12-03: que no haya dos reglas
-- distintas sobre el mismo dato. Cada verbo pide su propio permiso de modulo,
-- igual que las policies de las tablas.
--
-- Los 11 archivos se dejan donde estan. Borrar evidencia no es trabajo de un
-- parche de permisos; si se confirma que el programa viejo esta apagado, el
-- paso siguiente es dar de baja el bucket junto con las tablas legadas.

begin;

drop policy if exists pd_bucket_select on storage.objects;
drop policy if exists pd_bucket_insert on storage.objects;
drop policy if exists pd_bucket_update on storage.objects;
drop policy if exists pd_bucket_delete on storage.objects;

create policy pd_bucket_select on storage.objects
  for select to authenticated using (
    bucket_id = 'pruebas-disciplinarias'
    and coalesce(kardex_pd_autorizado('ver'), false)
  );

create policy pd_bucket_insert on storage.objects
  for insert to authenticated with check (
    bucket_id = 'pruebas-disciplinarias'
    and coalesce(kardex_pd_autorizado('agregar'), false)
  );

create policy pd_bucket_update on storage.objects
  for update to authenticated using (
    bucket_id = 'pruebas-disciplinarias'
    and coalesce(kardex_pd_autorizado('editar'), false)
  ) with check (
    bucket_id = 'pruebas-disciplinarias'
    and coalesce(kardex_pd_autorizado('editar'), false)
  );

create policy pd_bucket_delete on storage.objects
  for delete to authenticated using (
    bucket_id = 'pruebas-disciplinarias'
    and coalesce(kardex_pd_autorizado('borrar'), false)
  );

commit;

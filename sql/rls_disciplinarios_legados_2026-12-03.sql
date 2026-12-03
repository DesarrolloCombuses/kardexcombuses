-- Cierra el acceso a las tres tablas disciplinarias legadas.
--
-- Las tres tenian una sola politica, "USING true" para el rol authenticated.
-- Eso no es un hueco teorico: este proyecto de Supabase lo comparten varias
-- aplicaciones, y de las 48 cuentas que existen en auth.users solo 5 estan
-- autorizadas en Kardex. Las otras 43 -- flota, despachadores, auditores,
-- cuentas de autoservicio de los propios empleados -- podian leer Y escribir
-- las 307 filas de procesos_disciplinarios, que traen cedula, nombre, celular
-- y correo de cada persona procesada.
--
-- Importa la diferencia con la tabla viva: kardex_procesos_disciplinarios (443
-- filas) ya estaba bien, detras de kardex_pd_autorizado(). La que quedo
-- abierta es la copia vieja, que nadie en el codigo de Kardex vuelve a leer
-- (no hay un solo from('procesos_disciplinarios') en js/). O sea: el riesgo
-- estaba en la tabla que ya no sirve para nada, que es justo donde no se mira.
--
-- Se les pone el MISMO guardian que a la tabla viva en lugar de uno propio,
-- para que no haya dos reglas distintas sobre el mismo dato. Y se dejan las
-- tablas en pie, con sus filas: borrar datos no es trabajo de un parche de
-- permisos. Si se confirma que ninguna otra aplicacion las consulta, el paso
-- siguiente es darlas de baja, y entonces este archivo sobra.
--
-- No se tocan los GRANT. El rol anon ya no ve nada por RLS: la llave publica
-- responde 200 con una lista vacia, comprobado.

begin;

-- procesos_disciplinarios ----------------------------------------------------
drop policy if exists app_authenticated_all on public.procesos_disciplinarios;

create policy procesos_disciplinarios_sel on public.procesos_disciplinarios
  for select using (kardex_pd_autorizado('ver'));

create policy procesos_disciplinarios_ins on public.procesos_disciplinarios
  for insert with check (kardex_pd_autorizado('agregar'));

create policy procesos_disciplinarios_upd on public.procesos_disciplinarios
  for update using (kardex_pd_autorizado('editar'))
            with check (kardex_pd_autorizado('editar'));

create policy procesos_disciplinarios_del on public.procesos_disciplinarios
  for delete using (kardex_pd_autorizado('borrar'));

-- pd_pruebas -----------------------------------------------------------------
-- Son las pruebas adjuntas de cada proceso: fotos, videos, actas. Mas sensible
-- que la fila, no menos.
drop policy if exists pd_pruebas_auth_all on public.pd_pruebas;

create policy pd_pruebas_sel on public.pd_pruebas
  for select using (kardex_pd_autorizado('ver'));

create policy pd_pruebas_ins on public.pd_pruebas
  for insert with check (kardex_pd_autorizado('agregar'));

create policy pd_pruebas_upd on public.pd_pruebas
  for update using (kardex_pd_autorizado('editar'))
            with check (kardex_pd_autorizado('editar'));

create policy pd_pruebas_del on public.pd_pruebas
  for delete using (kardex_pd_autorizado('borrar'));

-- pd_config ------------------------------------------------------------------
-- Esta esta vacia, pero se cierra igual: una tabla de configuracion abierta a
-- escritura es peor que una de datos, porque cambia como se comporta el resto.
drop policy if exists pd_config_auth_all on public.pd_config;

create policy pd_config_sel on public.pd_config
  for select using (kardex_pd_autorizado('ver'));

create policy pd_config_ins on public.pd_config
  for insert with check (kardex_pd_autorizado('editar'));

create policy pd_config_upd on public.pd_config
  for update using (kardex_pd_autorizado('editar'))
            with check (kardex_pd_autorizado('editar'));

create policy pd_config_del on public.pd_config
  for delete using (kardex_pd_autorizado('borrar'));

commit;

-- Unifica la ortografia de un cargo y borra el empleado de prueba.
--
-- 1) El cargo. Habia cuatro escrituras de lo que es el mismo puesto:
--
--      GESTOR DE SERVICIOS Y EMBARQUE            65  <- la buena
--      GESTOR DE SERVICIO Y EMBARQUE              2
--      GESTOR DE SERVICIOS Y EMBARQUEOPERATIVO    1  <- "OPERATIVO" pegado
--      GESTOR DE SERVICIO                        10
--
--    Se unifican las tres primeras. La cuarta NO se toca: "GESTOR DE SERVICIO"
--    a secas puede ser otro puesto y son 10 personas, no es algo que se decida
--    desde un parche de limpieza.
--
--    El organigrama no se entera: agrupa por patron ('GESTOR DE SERVICIO%'),
--    asi que las cuatro ya caian en la misma caja. Lo que si cambia es que
--    dejan de salir como tres cargos distintos en los conteos por cargo.
--
-- 2) El empleado de prueba ZZPR-DEMO, creado para ver la entrevista de retiro
--    por el link publico. Se borra con su entrevista y su token, que iba a
--    seguir funcionando desde internet hasta el 2 de enero. El borrado en
--    cascada se encarga: kardex_entrevista_retiro y su tabla de
--    calificaciones cuelgan con ON DELETE CASCADE.

begin;

update employees
   set cargo = 'GESTOR DE SERVICIOS Y EMBARQUE'
 where cargo in ('GESTOR DE SERVICIOS Y EMBARQUEOPERATIVO',
                 'GESTOR DE SERVICIO Y EMBARQUE');

delete from employees where cedula = 'ZZPR-DEMO';

commit;

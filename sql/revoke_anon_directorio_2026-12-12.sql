-- El directorio de empleados estaba abierto a cualquiera
-- ===========================================================================
--
-- QUE PASABA
-- kardex_directorio_empleados() es SECURITY DEFINER, no comprueba nada, y
-- devuelve todos los empleados activos con nombre, CEDULA, cargo y area.
-- Estaba concedida a `anon`, asi que con la llave publicable -- que vive en
-- js/config.js y es publica por diseño -- cualquiera podia descargar el
-- padron completo sin iniciar sesion. Medido el 2026-12-12: 375 filas, las
-- 375 con cedula.
--
-- POR QUE EXISTE LA FUNCION
-- Es legitima: en "Mis permisos" un empleado elige a quien lo reemplaza, y
-- para eso necesita una lista de nombres que getEmployees() no le da (esa
-- exige kardex_is_authorized()). El error no es la funcion: es el grant.
-- Quien usa esa pantalla SIEMPRE tiene sesion, asi que `authenticated`
-- basta y `anon` nunca hizo falta.
--
-- POR QUE NO SE LE QUITA LA CEDULA
-- La pantalla la usa para buscar y para distinguir homonimos
-- (js/views/mis-permisos.js, lineas 79, 85 y 106). Quitarla del resultado
-- romperia el buscador. Que un empleado con sesion vea la cedula de sus
-- compañeros es otra discusion, y no es la urgente.
--
-- COMO SE COMPRUEBA
-- Con la llave publicable, no con el CLI: el CLI entra con otro rol y
-- siempre podria. Tiene que responder 42501, no el dato.
--   curl -s -X POST "$URL/rest/v1/rpc/kardex_directorio_empleados" \
--        -H "apikey: $ANON" -H "Authorization: Bearer $ANON" \
--        -H "Content-Type: application/json" -d '{}'
-- ===========================================================================

revoke execute on function public.kardex_directorio_empleados() from public, anon;

-- De paso, dos auxiliares que se colaron con el SQL de rondas del mismo dia
-- y con el de la induccion: generan un token y devuelven un numero, no
-- revelan nada, pero no tienen por que estar al alcance de anon. El
-- encabezado de esos archivos dice "solo tres funciones por anon" y con
-- estas eran cinco.
revoke execute on function public.kardex_eval_ronda_token_nuevo() from public, anon;
revoke execute on function public.kardex_eval_ronda_dias_token() from public, anon;
revoke execute on function public.kardex_induccion_token_nuevo() from public, anon;
revoke execute on function public.kardex_induccion_dias_token() from public, anon;

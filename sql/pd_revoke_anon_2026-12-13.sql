-- Quitarle al rol anon los permisos de tabla sobre el expediente disciplinario.
--
-- Por que: la llave publica del navegador (la que va en js/config.js) usa el rol
-- anon. Sobre estas cuatro tablas anon tenia concedidos SELECT, INSERT, UPDATE,
-- DELETE y TRUNCATE. Hoy no se filtra nada porque la RLS las tapa, pero eso deja
-- el expediente colgando de una sola capa: basta una politica nueva mal puesta,
-- o un "enable RLS" que alguien apague, para que queden abiertas a Internet.
-- Con el grant quitado, la peticion muere antes de llegar a la RLS (42501).
--
-- Que NO se rompe: las paginas publicas (notificacion, induccion, evaluacion,
-- perfil, entrevista de retiro) no leen tablas; entran por RPC SECURITY DEFINER
-- cuyo dueno es postgres, que conserva todos sus permisos. El ERP entra como
-- authenticated, que tampoco se toca.
--
-- A proposito NO se tocan los default privileges del esquema public: este
-- proyecto de Supabase lo comparten otras aplicaciones de Combuses y cambiar
-- los valores por defecto les cambiaria el comportamiento a todas.
--
-- Para revertir (si algo dependia de esto y no lo vimos):
--   grant select, insert, update, delete, truncate, references, trigger
--     on public.kardex_pd_notificaciones,
--        public.kardex_procesos_disc_firmas,
--        public.kardex_pd_notificacion_envios,
--        public.kardex_procesos_disciplinarios
--     to anon;

begin;

-- "from public" por si acaso, pero el que de verdad hace falta nombrar es anon:
-- en Supabase anon tiene el grant propio, y revocarselo a PUBLIC no se lo quita.
revoke all on public.kardex_pd_notificaciones      from public, anon;
revoke all on public.kardex_procesos_disc_firmas   from public, anon;
revoke all on public.kardex_pd_notificacion_envios from public, anon;
revoke all on public.kardex_procesos_disciplinarios from public, anon;

-- Que quede constancia en los logs de lo que quedo, antes de confirmar.
do $$
declare
  n integer;
begin
  select count(*) into n
    from information_schema.role_table_grants
   where table_schema = 'public'
     and grantee = 'anon'
     and table_name in ('kardex_pd_notificaciones',
                        'kardex_procesos_disc_firmas',
                        'kardex_pd_notificacion_envios',
                        'kardex_procesos_disciplinarios');
  if n <> 0 then
    raise exception 'anon todavia conserva % permisos sobre el expediente disciplinario', n;
  end if;
  raise notice 'anon quedo sin permisos de tabla sobre las cuatro tablas del expediente';
end
$$;

commit;

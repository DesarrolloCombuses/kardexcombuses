-- ============================================================================
-- Parque automotor: la auditoria dice que coordinador hizo cada cambio del
-- Portal de Documentos
--
-- QUE RESUELVE
-- El Portal de Documentos guarda a traves de su funcion del servidor
-- (portal-rutas-documentos), con la llave del servidor. Para la base todos
-- esos cambios venian de "el servidor", sin persona: la auditoria del
-- 2026-12-28 (sql/flota_auditoria_interno_2026-12-28.sql) los mostraba como
-- "Portal de Documentos" a secas.
--
-- Desde el 2026-12-29 la funcion del Portal le manda a la base el usuario del
-- coordinador en el encabezado x-portal-usuario (el id de su sesion, que
-- Supabase ya verifico antes de dejarlo entrar a la funcion). El disparador lo
-- lee y guarda su correo (auth.users) y su nombre (portal_coordinadores).
--
-- POR QUE SOLO CON LA LLAVE DEL SERVIDOR
-- Ese encabezado lo puede poner cualquiera que llame a la API. Solo se le cree
-- cuando la escritura viene con la llave del servidor (role service_role),
-- que solo tienen las funciones del servidor. Si llega desde un navegador con
-- una sesion normal, se ignora y manda el correo de esa sesion.
--
-- Si el encabezado no viene (el enlace del conductor, preoperacional-publico,
-- no tiene usuario) o no es un id valido, el renglon se guarda igual, sin
-- persona, como antes.
--
-- Seguro de re-ejecutar. Reemplaza el disparador del archivo del 2026-12-28:
-- si se vuelve a correr ese, hay que correr este despues.
-- ============================================================================

begin;

set local lock_timeout = '5s';

do $$
begin
  if to_regclass('public.kardex_flota_auditoria') is null then
    raise exception 'Falta la auditoria: corre primero sql/flota_auditoria_interno_2026-12-28.sql. No se aplico nada.';
  end if;
  if (select count(*) from information_schema.columns
       where table_schema = 'public' and table_name = 'portal_coordinadores' and column_name in ('user_id', 'nombre')) <> 2 then
    raise exception 'portal_coordinadores ya no tiene user_id y nombre. No se aplico nada.';
  end if;
end $$;

-- El nombre se copia en el renglon (no se lee al mostrar): si el coordinador
-- se va o le cambian el nombre, la historia sigue diciendo quien fue.
alter table public.kardex_flota_auditoria add column if not exists quien_nombre text;

create or replace function public.kardex_flota_auditar()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_antes jsonb;
  v_despues jsonb;
  v_cambios jsonb := '{}'::jsonb;
  v_campo text;
  v_headers jsonb;
  v_claims jsonb;
  v_origen text;
  v_email text;
  v_nombre text;
  v_uid uuid;
begin
  begin
    if tg_op in ('UPDATE', 'DELETE') then v_antes := to_jsonb(old); end if;
    if tg_op in ('INSERT', 'UPDATE') then v_despues := to_jsonb(new); end if;

    if tg_op = 'UPDATE' then
      -- updated_at no cuenta como cambio: lo ponen solo, y con el se
      -- llenaria la historia de renglones que no dicen nada.
      for v_campo in select jsonb_object_keys(v_despues) loop
        if v_campo <> 'updated_at' and (v_antes -> v_campo) is distinct from (v_despues -> v_campo) then
          v_cambios := v_cambios || jsonb_build_object(v_campo,
            jsonb_build_object('antes', v_antes -> v_campo, 'despues', v_despues -> v_campo));
        end if;
      end loop;
      if v_cambios = '{}'::jsonb then
        return null;
      end if;
    elsif tg_op = 'INSERT' then
      v_cambios := v_despues - 'created_at' - 'updated_at';
    else
      v_cambios := v_antes;
    end if;

    begin
      v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
    exception when others then
      v_headers := null;
    end;
    begin
      v_claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
    exception when others then
      v_claims := null;
    end;
    v_origen := split_part(coalesce(v_headers ->> 'referer', v_headers ->> 'origin', v_headers ->> 'x-client-info', ''), '?', 1);
    v_email := lower(nullif(v_claims ->> 'email', ''));

    -- Quien esta detras de una funcion del servidor (ver el encabezado del
    -- archivo). Solo con la llave del servidor: en una sesion normal el
    -- encabezado lo pone quien quiera.
    if coalesce(v_claims ->> 'role', '') = 'service_role' then
      begin
        v_uid := nullif(btrim(v_headers ->> 'x-portal-usuario'), '')::uuid;
      exception when others then
        v_uid := null;
      end;
      if v_uid is not null then
        select lower(u.email) into v_email from auth.users u where u.id = v_uid;
        select nullif(btrim(c.nombre), '') into v_nombre
          from portal_coordinadores c where c.user_id = v_uid limit 1;
      end if;
    end if;

    insert into kardex_flota_auditoria
      (tabla, accion, placa, documento_id, documento_tipo, cambios,
       quien_email, quien_nombre, quien_rol, origen, motivo, operacion)
    values (
      tg_table_name, tg_op,
      coalesce(v_despues ->> 'placa', v_antes ->> 'placa'),
      case when tg_table_name = 'flota_documentos' then (coalesce(v_despues ->> 'id', v_antes ->> 'id'))::uuid end,
      case when tg_table_name = 'flota_documentos' then coalesce(v_despues ->> 'tipo', v_antes ->> 'tipo') end,
      v_cambios,
      v_email,
      v_nombre,
      -- current_user aqui siempre seria el dueno de la funcion (security
      -- definer); session_user es quien se conecto.
      coalesce(nullif(v_claims ->> 'role', ''), session_user::text),
      left(nullif(v_origen, ''), 300),
      nullif(current_setting('kardex.flota_motivo', true), ''),
      nullif(current_setting('kardex.flota_operacion', true), '')::uuid
    );
  exception when others then
    raise warning 'kardex_flota_auditar: no se pudo registrar el cambio de % (%): %', tg_table_name, sqlstate, sqlerrm;
  end;
  return null;
end;
$function$;

revoke all on function public.kardex_flota_auditar() from public, anon, authenticated;

commit;

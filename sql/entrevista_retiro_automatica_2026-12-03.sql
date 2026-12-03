-- Entrevista de retiro: que ARRANQUE SOLA al inactivar a alguien
-- =============================================================================
-- Hasta aqui la entrevista existia solo si alguien se acordaba de entrar al
-- modulo y darle "Abrir entrevista". Eso no es un proceso obligatorio, es un
-- recordatorio -- y la prueba esta a la vista: 259 personas retiradas en los
-- ultimos 12 meses, ninguna con entrevista.
--
-- Gestion Humana pidio que empiece cuando la persona se va a inactivar. Dos
-- piezas, y hacen falta las dos:
--
--   1) UN DISPARADOR EN LA TABLA employees. No basta con ponerlo en la
--      pantalla de Empleados: DB.updateEmployee escribe DIRECTO sobre la
--      tabla (no pasa por un RPC), y la fecha de salida tambien se puede
--      guardar desde el formulario de edicion completo, desde una carga
--      masiva o desde un arreglo por SQL. Lo unico que cubre todos esos
--      caminos a la vez es el disparador.
--
--   2) UNA CONSTANCIA DE QUE SE GESTIONO. Que la entrevista exista no
--      significa que alguien la haya hecho. Al registrar el retiro la
--      pantalla obliga a decir que se hizo con ella: se hizo presencial, se
--      le envio el link, o no se pudo (y por que). Queda firmado con cuenta
--      y hora.
--
-- QUE NO HACE: no bloquea el retiro. Se penso y se descarto -- de la fecha de
-- salida dependen nomina, el ausentismo y los indicadores de Gerencia, y
-- frenar su registro hasta que un exempleado conteste una encuesta seria peor
-- que el problema que resuelve. Lo obligatorio es que el proceso arranque y
-- que quede constancia de la decision, no que la respuesta exista.
--
-- LOS YA RETIRADOS NO SE TOCAN. Este disparador solo actua cuando la fecha de
-- salida se registra por primera vez y es reciente (ver _dias_retro). Si
-- actuara sobre cualquier fecha, el dia que alguien corrija datos historicos
-- se crearian cientos de entrevistas con links que nadie va a contestar, y la
-- cobertura quedaria enterrada por meses. Los 259 que ya se fueron siguen
-- saliendo en la mitad de arriba de la pantalla ("quien falta"), que es donde
-- se ven de verdad.

-- 1. Columnas nuevas ------------------------------------------------------
-- origen: para poder distinguir en pantalla la que se abrio sola de la que
-- alguien abrio a mano. Las que ya existian quedan como 'manual', que es lo
-- que fueron.
alter table kardex_entrevista_retiro
  add column if not exists origen text not null default 'manual'
    check (origen in ('manual', 'automatica'));

-- La constancia. Es independiente de "medio": medio dice como se CONTESTO al
-- final (lo escribe el guardado), gestion dice que se DECIDIO al momento del
-- retiro. Pueden no coincidir, y justamente esa diferencia es informacion:
-- "le envie el link" + sin respuesta a los 30 dias es un link que no sirvio.
alter table kardex_entrevista_retiro
  add column if not exists gestion text
    check (gestion in ('presencial', 'link_enviado', 'no_se_pudo'));
alter table kardex_entrevista_retiro
  add column if not exists gestion_motivo text;
alter table kardex_entrevista_retiro
  add column if not exists gestion_at timestamptz;
alter table kardex_entrevista_retiro
  add column if not exists gestion_por_email text;

-- Si se marco "no se pudo", el motivo es obligatorio: sin el, la opcion seria
-- un boton para saltarse el proceso sin dejar rastro, que es exactamente lo
-- que se quiere evitar.
alter table kardex_entrevista_retiro
  drop constraint if exists kardex_entrevista_retiro_motivo_si_no_se_pudo;
alter table kardex_entrevista_retiro
  add constraint kardex_entrevista_retiro_motivo_si_no_se_pudo
    check (gestion is distinct from 'no_se_pudo'
           or nullif(btrim(coalesce(gestion_motivo, '')), '') is not null);

comment on column kardex_entrevista_retiro.origen is
  'manual = alguien la abrio desde el modulo. automatica = la abrio el '
  'disparador al registrarse la fecha de salida.';
comment on column kardex_entrevista_retiro.gestion is
  'Que se decidio al registrar el retiro: presencial | link_enviado | '
  'no_se_pudo. NULL = nadie dejo constancia todavia.';

-- 2. Cuanto para atras actua el disparador --------------------------------
-- Un solo sitio donde cambiarlo. 30 dias: cubre de sobra el caso real (la
-- fecha de salida se registra el mismo dia o pocos dias despues) y deja
-- fuera las correcciones de datos viejos.
create or replace function kardex_entrevista_retiro_dias_retro()
returns integer language sql immutable as $$ select 30; $$;

-- 3. El disparador --------------------------------------------------------
-- security definer a proposito: tiene que poder escribir en
-- kardex_entrevista_retiro aunque quien actualice al empleado llegue por un
-- camino sin policy de insercion sobre esa tabla (una carga masiva, un
-- arreglo por SQL). Si dependiera de los permisos de quien dispara, el
-- proceso "obligatorio" se saltaria justo en los casos que no se ven.
create or replace function kardex_entrevista_retiro_al_retirar()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_fecha_ingreso date;
  v_email text;
  v_otra uuid;
begin
  -- a) Se deshizo el retiro (lo volvieron a activar, o fue un error).
  --    La entrevista sin contestar se borra: su link ya no debe llegarle a
  --    alguien que sigue trabajando. Una ya CONTESTADA no se toca -- eso
  --    paso de verdad y es un registro, no un pendiente.
  if OLD.fecha_salida is not null and NEW.fecha_salida is null then
    delete from kardex_entrevista_retiro
    where employee_id = NEW.id
      and fecha_retiro = OLD.fecha_salida
      and estado = 'pendiente';
    return NEW;
  end if;

  if NEW.fecha_salida is null then
    return NEW;
  end if;

  -- b) Corrigieron la fecha de salida. No se crea una segunda entrevista: se
  --    mueve la que esta esperando respuesta. La llave es (empleado, fecha),
  --    asi que solo se mueve si esa fecha esta libre.
  if OLD.fecha_salida is not null
     and OLD.fecha_salida is distinct from NEW.fecha_salida then
    select id into v_otra from kardex_entrevista_retiro
    where employee_id = NEW.id and fecha_retiro = NEW.fecha_salida;

    if v_otra is null then
      update kardex_entrevista_retiro
      set fecha_retiro = NEW.fecha_salida,
          updated_at = now()
      where employee_id = NEW.id
        and fecha_retiro = OLD.fecha_salida
        and estado = 'pendiente';
    end if;
    return NEW;
  end if;

  -- c) El caso que importa: se registra la salida por primera vez.
  if OLD.fecha_salida is not null then
    return NEW;
  end if;

  -- Solo retiros recientes (ver el encabezado: evita el diluvio al corregir
  -- datos historicos).
  if NEW.fecha_salida < kardex_hoy_colombia() - kardex_entrevista_retiro_dias_retro() then
    return NEW;
  end if;

  -- Ya hay una entrevista para esta salida (la abrieron a mano hace un rato,
  -- por ejemplo). No se duplica.
  if exists (
    select 1 from kardex_entrevista_retiro
    where employee_id = NEW.id and fecha_retiro = NEW.fecha_salida
  ) then
    return NEW;
  end if;

  select ps.fecha_ingreso into v_fecha_ingreso
  from perfil_sociodemografico ps where ps.employee_id = NEW.id;

  v_email := nullif(btrim(coalesce(
    current_setting('request.jwt.claims', true)::json->>'email', '')), '');

  insert into kardex_entrevista_retiro (
    employee_id, nombre, cedula, cargo, ruta_zona, fecha_ingreso, fecha_retiro,
    token, token_expira_at, origen, creada_por_email
  ) values (
    NEW.id, NEW.nombre, NEW.cedula, NEW.cargo, NEW.area,
    v_fecha_ingreso, NEW.fecha_salida,
    kardex_entrevista_retiro_token_nuevo(),
    now() + (kardex_entrevista_retiro_dias_token() || ' days')::interval,
    'automatica', v_email
  )
  -- Red de seguridad. El exists de arriba ya cubre el caso normal; esto evita
  -- que una carrera entre dos guardados simultaneos tumbe el retiro.
  on conflict (employee_id, fecha_retiro) do nothing;

  return NEW;
end;
$$;

-- "of fecha_salida" para no correr el disparador en cada edicion de ficha que
-- no tenga nada que ver con el retiro.
drop trigger if exists trg_entrevista_retiro_al_retirar on employees;
create trigger trg_entrevista_retiro_al_retirar
  after update of fecha_salida on employees
  for each row
  execute function kardex_entrevista_retiro_al_retirar();

comment on function kardex_entrevista_retiro_al_retirar() is
  'Abre la entrevista de retiro cuando se registra la fecha de salida. '
  'Cubre todos los caminos de escritura, no solo la pantalla de Empleados.';

-- 4. Dejar la constancia --------------------------------------------------
create or replace function kardex_entrevista_retiro_gestion_registrar(
  p_id uuid,
  p_gestion text,
  p_motivo text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_motivo text;
  v_nombre text;
begin
  if not kardex_entrevista_retiro_puede_editar() then
    raise exception 'Tu cuenta no tiene permiso para registrar la entrevista de retiro'
      using errcode = '42501';
  end if;

  if p_gestion is null or p_gestion not in ('presencial', 'link_enviado', 'no_se_pudo') then
    raise exception 'Hay que decir que se hizo con la entrevista: presencial, link_enviado o no_se_pudo';
  end if;

  v_motivo := nullif(btrim(coalesce(p_motivo, '')), '');
  if p_gestion = 'no_se_pudo' and v_motivo is null then
    raise exception 'Para marcar que no se pudo hacer la entrevista hay que escribir el motivo';
  end if;
  -- El motivo solo aplica a "no se pudo"; en los otros dos no se guarda basura.
  if p_gestion <> 'no_se_pudo' then
    v_motivo := null;
  end if;

  update kardex_entrevista_retiro
  set gestion = p_gestion,
      gestion_motivo = v_motivo,
      gestion_at = now(),
      gestion_por_email = nullif(btrim(coalesce(
        current_setting('request.jwt.claims', true)::json->>'email', '')), ''),
      updated_at = now()
  where id = p_id
  returning nombre into v_nombre;

  if v_nombre is null then
    raise exception 'No existe esa entrevista';
  end if;

  return jsonb_build_object('ok', true, 'nombre', v_nombre, 'gestion', p_gestion);
end;
$$;

revoke all on function kardex_entrevista_retiro_gestion_registrar(uuid, text, text)
  from public, anon;
grant execute on function kardex_entrevista_retiro_gestion_registrar(uuid, text, text)
  to authenticated;

-- 5. Buscar la entrevista de una salida -----------------------------------
-- La pantalla de Empleados acaba de guardar el retiro y necesita el link que
-- el disparador acaba de generar, pero no conoce el id de la entrevista. Esta
-- la busca por empleado y fecha. Devuelve el token: quien puede editar
-- entrevistas ya puede verlo en el modulo, no se abre nada nuevo.
create or replace function kardex_entrevista_retiro_de_salida(
  p_employee_id uuid,
  p_fecha_retiro date default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v jsonb;
begin
  if not kardex_entrevista_retiro_puede_ver() then
    raise exception 'Tu cuenta no tiene permiso para ver entrevistas de retiro'
      using errcode = '42501';
  end if;

  select jsonb_build_object(
    'id', er.id,
    'token', er.token,
    'nombre', er.nombre,
    'cargo', er.cargo,
    'fecha_retiro', er.fecha_retiro,
    'estado', er.estado,
    'origen', er.origen,
    'gestion', er.gestion,
    'gestion_motivo', er.gestion_motivo,
    'vencido', er.token_expira_at < now(),
    'expira', er.token_expira_at
  ) into v
  from kardex_entrevista_retiro er
  where er.employee_id = p_employee_id
    and (p_fecha_retiro is null or er.fecha_retiro = p_fecha_retiro)
  order by er.fecha_retiro desc
  limit 1;

  return coalesce(v, jsonb_build_object('id', null));
end;
$$;

revoke all on function kardex_entrevista_retiro_de_salida(uuid, date) from public, anon;
grant execute on function kardex_entrevista_retiro_de_salida(uuid, date) to authenticated;

-- 6. Que la lista y el detalle muestren la constancia ---------------------
drop function if exists kardex_entrevista_retiro_listar(integer);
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
  promedio numeric,
  origen text,
  gestion text,
  gestion_motivo text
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
         (coalesce(er.firma_colaborador, '') <> ''),
         (select round(avg(c.valor), 2) from kardex_entrevista_retiro_calificacion c
           where c.entrevista_id = er.id),
         er.origen, er.gestion, er.gestion_motivo
  from kardex_entrevista_retiro er
  left join employees e on e.id = er.employee_id
  where er.fecha_retiro >= (kardex_hoy_colombia() - (p_meses || ' months')::interval)::date
  order by er.fecha_retiro desc, er.nombre;
end;
$$;

revoke all on function kardex_entrevista_retiro_listar(integer) from public, anon;
grant execute on function kardex_entrevista_retiro_listar(integer) to authenticated;

-- 7. El resumen: cuantas se gestionaron de verdad -------------------------
-- Se agrega 'gestion' al resumen porque es la unica forma de ver el hueco del
-- proceso sin abrir cada ficha: cuantas se abrieron solas y nadie dijo nunca
-- que hizo con ellas.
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
  v_gestion jsonb;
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

  select jsonb_build_object(
    'presencial', count(*) filter (where gestion = 'presencial'),
    'link_enviado', count(*) filter (where gestion = 'link_enviado'),
    'no_se_pudo', count(*) filter (where gestion = 'no_se_pudo'),
    'sin_constancia', count(*) filter (where gestion is null),
    'automaticas', count(*) filter (where origen = 'automatica')
  ) into v_gestion
  from kardex_entrevista_retiro
  where fecha_retiro >= v_desde;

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
    'volveria', v_volveria,
    'gestion', v_gestion
  );
end;
$$;

revoke all on function kardex_entrevista_retiro_resumen(integer) from public, anon;
grant execute on function kardex_entrevista_retiro_resumen(integer) to authenticated;

-- 8. El detalle tambien --------------------------------------------------
-- Devuelve un jsonb, asi que agregarle claves no rompe a ningun consumidor.
-- Se reescribe completa (no hay forma de "agregarle una clave" a una funcion)
-- con las cuatro de la constancia al final.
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
    'calificaciones', v_cals,
    'origen', v.origen,
    'gestion', v.gestion,
    'gestion_motivo', v.gestion_motivo,
    'gestion_at', v.gestion_at,
    'gestion_por_email', v.gestion_por_email
  );
end;
$$;

revoke all on function kardex_entrevista_retiro_obtener(uuid) from public, anon;
grant execute on function kardex_entrevista_retiro_obtener(uuid) to authenticated;

notify pgrst, 'reload schema';

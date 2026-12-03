-- El campo "Ruta o zona de trabajo" de la entrevista de retiro copiaba el
-- AREA del empleado. Ahora toma la ruta, y solo cae al area si no hay ruta.
--
-- El numero que lo justifica: de los 376 activos, 74 no tienen ruta pero 166
-- no tienen area. Copiando el area, a 166 personas les salia el campo en
-- blanco; con la ruta por delante, le queda en blanco a 44 -- y a quien tiene
-- las dos, le sale la ruta, que es lo que la persona reconoce como su puesto.
-- En el link publico ese campo es lo primero que lee quien se esta retirando:
-- si no se reconoce ahi, lo razonable es que dude de que el link sea para el.
--
-- Se tocan las DOS funciones que escriben ruta_zona al crear la entrevista
-- -- el disparador automatico y el alta manual -- porque si solo se arregla
-- una, el valor depende de por donde entro la entrevista, que es justo el tipo
-- de diferencia que nadie encuentra despues.
--
-- Las otras tres funciones de entrevista que mencionan ruta_zona solo lo leen.
--
-- No hace falta rellenar lo ya creado: la unica entrevista que existe en
-- produccion es la del empleado de prueba, que se borra junto con esto.
--
-- Los cuerpos de abajo son las definiciones VIVAS sacadas de pg_proc con una
-- sola linea cambiada en cada una, no una reescritura: la firma viva no
-- siempre es la del .sql que la creo.

CREATE OR REPLACE FUNCTION public.kardex_entrevista_retiro_al_retirar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    NEW.id, NEW.nombre, NEW.cedula, NEW.cargo,
    coalesce(nullif(btrim(NEW.ruta), ''), NEW.area),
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
$function$;

CREATE OR REPLACE FUNCTION public.kardex_entrevista_retiro_crear(p_employee_id uuid, p_entrevistador text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_emp record;
  v_id uuid;
  v_token text;
begin
  if not kardex_entrevista_retiro_puede_editar() then
    raise exception 'Tu cuenta no tiene permiso para abrir entrevistas de retiro'
      using errcode = '42501';
  end if;

  select e.id, e.nombre, e.cedula, e.cargo, e.area, e.ruta, e.activo, e.fecha_salida,
         ps.fecha_ingreso
    into v_emp
  from employees e
  left join perfil_sociodemografico ps on ps.employee_id = e.id
  where e.id = p_employee_id;

  if v_emp.id is null then
    raise exception 'No existe ese empleado';
  end if;

  -- Se exige la fecha de salida (es la llave de "una entrevista por salida"),
  -- pero NO se exige que ya este inactivo: la entrevista se suele hacer el
  -- ultimo dia, cuando la salida ya esta registrada pero la persona todavia
  -- figura activa.
  if v_emp.fecha_salida is null then
    raise exception 'Primero registra la fecha de salida de % en Empleados: la entrevista de retiro se archiva contra esa fecha', v_emp.nombre;
  end if;

  v_token := kardex_entrevista_retiro_token_nuevo();

  insert into kardex_entrevista_retiro (
    employee_id, nombre, cedula, cargo, ruta_zona, fecha_ingreso, fecha_retiro,
    token, token_expira_at, entrevistador,
    creada_por_email, creada_por_nombre
  ) values (
    v_emp.id, v_emp.nombre, v_emp.cedula, v_emp.cargo,
    coalesce(nullif(btrim(v_emp.ruta), ''), v_emp.area),
    v_emp.fecha_ingreso, v_emp.fecha_salida,
    v_token,
    now() + (kardex_entrevista_retiro_dias_token() || ' days')::interval,
    nullif(btrim(coalesce(p_entrevistador, '')), ''),
    nullif(btrim(coalesce(current_setting('request.jwt.claims', true)::json->>'email', '')), ''),
    null
  )
  on conflict (employee_id, fecha_retiro) do nothing
  returning id into v_id;

  if v_id is null then
    raise exception '% ya tiene una entrevista abierta para esa fecha de salida. Buscala en la lista en vez de crear otra', v_emp.nombre;
  end if;

  return jsonb_build_object('id', v_id, 'token', v_token, 'nombre', v_emp.nombre);
end;
$function$;

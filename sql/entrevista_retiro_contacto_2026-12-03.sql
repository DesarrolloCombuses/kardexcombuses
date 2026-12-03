-- Entrevista de retiro: el telefono y el correo para poder mandar el link
-- ---------------------------------------------------------------------------
-- 2026-12-03
--
-- El link de la entrevista se le tiene que hacer llegar a alguien que ya no
-- trabaja aca. Hasta hoy la pantalla mostraba el link y tocaba copiarlo, abrir
-- WhatsApp, buscar a la persona y pegarlo. De los 261 que se retiraron en los
-- ultimos 12 meses, los 261 tienen telefono registrado y 259 tienen un numero
-- que parece celular, asi que el dato para hacerlo de un clic ya estaba; solo
-- no salia de la base.
--
-- Estas dos funciones son las VIVAS (pg_get_functiondef) con ese cambio
-- encima, no una reescritura: lo unico que cambia es que devuelven telefono y
-- email_personal. Ni la entrevista ni ninguna tabla guardan el telefono -- se
-- lee de employees en el momento, porque el unico uso es contactar hoy.
--
-- No afloja ningun permiso: las dos ya exigian
-- kardex_entrevista_retiro_puede_ver() / _puede_editar(), y quien pasa ese
-- filtro ya veia nombre y cedula de la misma persona.

CREATE OR REPLACE FUNCTION public.kardex_entrevista_retiro_obtener(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v record;
  v_cals jsonb;
  v_tel text;
  v_mail text;
begin
  if not kardex_entrevista_retiro_puede_ver() then
    raise exception 'Tu cuenta no tiene permiso para ver entrevistas de retiro'
      using errcode = '42501';
  end if;

  select * into v from kardex_entrevista_retiro where id = p_id;
  if v.id is null then
    raise exception 'No existe esa entrevista';
  end if;

  -- El telefono se lee de employees en vivo, no del retrato que guardo la
  -- entrevista al crearse: la entrevista guarda como se llamaba el cargo el
  -- dia de la salida (eso es historia y no debe cambiar), pero el telefono
  -- sirve para una sola cosa, mandarle el link hoy. Si la persona lo
  -- actualizo despues de salir, el bueno es el nuevo.
  select nullif(btrim(e.telefono), ''), nullif(btrim(e.email_personal), '')
    into v_tel, v_mail
  from employees e where e.id = v.employee_id;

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
    'gestion_por_email', v.gestion_por_email,
    'escaneo_path', v.escaneo_path,
    'escaneo_subido_at', v.escaneo_subido_at,
    'escaneo_subido_por', v.escaneo_subido_por,
    'telefono', v_tel,
    'email_personal', v_mail
  );
end;
$function$
;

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
         nullif(btrim(e.telefono), '') as telefono,
         nullif(btrim(e.email_personal), '') as email_personal,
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

  -- Devuelve tambien el contacto para que la pantalla pueda ofrecer
  -- "Enviar por WhatsApp" sin tener que volver a consultar.
  return jsonb_build_object('id', v_id, 'token', v_token, 'nombre', v_emp.nombre,
                            'telefono', v_emp.telefono,
                            'email_personal', v_emp.email_personal);
end;
$function$
;

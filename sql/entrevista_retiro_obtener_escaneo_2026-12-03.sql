-- Agrega el escaneo firmado a lo que devuelve el detalle de una entrevista.
-- El cuerpo es la definicion VIVA de pg_proc con tres claves mas al final del
-- jsonb_build_object, no una reescritura.
-- Ver sql/entrevista_retiro_escaneo_2026-12-03.sql.

CREATE OR REPLACE FUNCTION public.kardex_entrevista_retiro_obtener(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    'gestion_por_email', v.gestion_por_email,
    'escaneo_path', v.escaneo_path,
    'escaneo_subido_at', v.escaneo_subido_at,
    'escaneo_subido_por', v.escaneo_subido_por
  );
end;
$function$;

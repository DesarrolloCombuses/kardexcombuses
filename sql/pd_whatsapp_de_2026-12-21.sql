-- El celular para mandar la notificacion por WhatsApp, con las tres fuentes
-- encadenadas.
--
-- POR QUE TRES Y NO UNA. Medido el 2026-12-21 sobre los 480 procesos:
--
--   del expediente (kardex_procesos_disciplinarios.celular)   445
--   de la cascada viva (agenda del biometrico + hoja de vida) 271
--   los dos a la vez, con numero distinto                      40
--   solo lo tiene el expediente                               197
--   solo lo tiene la cascada                                   23
--
-- Ninguna fuente sola alcanza. El expediente cubre mas porque guarda el
-- numero del dia en que se abrio el proceso, y muchos procesos son de gente
-- que ya no esta activa (la cascada solo mira activos). La cascada, en
-- cambio, trae el numero que la persona confirmo al marcar en el biometrico,
-- que es el mas fresco de todos. Encadenadas cubren 468 de 480.
--
-- EL ORDEN IMPORTA: primero el mas fresco.
--   1. contactos_whatsapp  -- lo confirmo la persona al marcar asistencia
--   2. employees.telefono  -- la hoja de vida, puede estar vieja
--   3. el celular copiado en el expediente -- viejo, pero a veces el unico
--
-- Esta funcion NO crea ninguna tabla de celulares ni escribe en las que hay:
-- solo lee. La agenda del biometrico la mantiene la otra aplicacion.
--
-- Devuelve tambien `tapado` para poder decir a que numero se va a mandar sin
-- escribirlo completo en pantalla.

begin;

create or replace function public.kardex_pd_whatsapp_de(p_proceso_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_ced text;
  v_del_proceso text;
  v_cel text;
  v_fuente text;
begin
  if not coalesce(kardex_pd_autorizado('ver'), false) then
    raise exception 'No tiene permiso para ver los datos de contacto de los procesos disciplinarios.'
      using errcode = 'insufficient_privilege';
  end if;

  select regexp_replace(coalesce(pd.empleado_cedula, ''), '\D', '', 'g'),
         normalizar_celular_co(pd.celular)
    into v_ced, v_del_proceso
    from kardex_procesos_disciplinarios pd
   where pd.id = p_proceso_id;

  if not found then
    return jsonb_build_object('ok', false, 'motivo', 'proceso_no_existe');
  end if;

  -- 1. La agenda del biometrico: el numero que confirmo la propia persona.
  if v_ced <> '' then
    select normalizar_celular_co(c.celular) into v_cel
      from contactos_whatsapp c where c.dni = v_ced;
    if v_cel is not null then
      v_fuente := 'agenda';
    end if;
  end if;

  -- 2. La hoja de vida.
  if v_cel is null and v_ced <> '' then
    select normalizar_celular_co(e.telefono) into v_cel
      from employees e
     where regexp_replace(coalesce(e.cedula, ''), '\D', '', 'g') = v_ced
       and e.activo = true
     order by e.created_at nulls last
     limit 1;
    if v_cel is not null then
      v_fuente := 'hoja_de_vida';
    end if;
  end if;

  -- 3. El que quedo copiado en el expediente el dia que se abrio.
  if v_cel is null and v_del_proceso is not null then
    v_cel := v_del_proceso;
    v_fuente := 'expediente';
  end if;

  if v_cel is null then
    return jsonb_build_object('ok', false, 'motivo', 'sin_celular');
  end if;

  return jsonb_build_object(
    'ok', true,
    'celular', v_cel,
    'fuente', v_fuente,
    'tapado', left(v_cel, 3) || '***' || right(v_cel, 4),
    -- Si la cascada trae uno distinto al del expediente, quien manda el
    -- mensaje merece saberlo: puede ser que la persona cambio de numero.
    'difiere_del_expediente',
      (v_del_proceso is not null and v_del_proceso <> v_cel));
end;
$$;

comment on function public.kardex_pd_whatsapp_de(uuid) is
  'Celular para notificar un proceso: agenda del biometrico, luego hoja de '
  'vida, luego el copiado en el expediente. Solo lee.';

revoke all on function public.kardex_pd_whatsapp_de(uuid) from public, anon;
grant execute on function public.kardex_pd_whatsapp_de(uuid) to authenticated;

commit;

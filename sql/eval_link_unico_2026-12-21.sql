-- Un solo link de evaluación para todo el mes
-- ===========================================
--
-- EL PROBLEMA
-- Hasta hoy el token era la llave de UNA ronda: el link que abría la caja
-- "gerencia" solo servía para que el Gerente General evaluara a su gente. Como
-- en un mes hay una ronda por cada caja que evalúa (en diciembre: ocho), había
-- que repartir ocho links distintos y acertarle a cuál le toca a quién. Cuando
-- se cruzaban, la pantalla decía "Esa cédula no es la de quien evalúa en esta
-- ronda" — que es verdad, pero suena a que el sistema no encuentra a la
-- persona, y lo que pasó fue que le llegó el link de otro.
--
-- LO QUE CAMBIA
-- El token pasa a ser la llave del MES, no de una ronda. Al escribir la cédula
-- se busca en TODAS las rondas vivas de ese período y tipo en las que esa
-- cédula figure como evaluadora, y se le muestra toda su gente junta, venga de
-- la caja que venga. Así cualquier link del mes sirve para todo el mundo: en la
-- práctica, se reparte uno solo.
--
-- LO QUE NO CAMBIA
-- Quién puede evaluar a quién sigue saliendo de las mismas dos tablas
-- (kardex_evaluacion_ronda_evaluador y kardex_evaluacion_ronda_persona). Esto
-- no amplía el permiso de nadie: le muestra a cada quien lo que ya era suyo.
--
-- LO QUE SE AMPLÍA, Y HAY QUE SABERLO
-- El modelo de seguridad sigue siendo "token + cédula", y las cédulas no son
-- secretas. Antes, un link filtrado dejaba calificar (a nombre de otro) dentro
-- de UNA caja; ahora, dentro de cualquiera de las del mes. El token sigue
-- venciendo con la ronda y se puede cortar cerrando las rondas.
--
-- UNA PERSONA, UNA CASILLA
-- Si la misma persona apareciera convocada en dos rondas donde la MISMA cédula
-- evalúa, se muestra una sola vez: calificarla dos veces por el mismo evaluador
-- no significa nada y el índice único de kardex_evaluaciones no lo aceptaría.
-- El desempate es por caja, en orden alfabético, y es el mismo en las dos
-- funciones para que lo que se ve y lo que se guarda no puedan discrepar.

begin;

-- ---------------------------------------------------------------------------
-- 1. La portada del link: ya no anuncia un área
-- ---------------------------------------------------------------------------
-- Antes mostraba "Área: Gerente General" antes de que nadie escribiera nada, y
-- eso se lee al revés: parece el área de quien va a ser evaluado. Ahora dice
-- qué período es y cuántas áreas están abiertas; el área propia se muestra
-- después, cuando la persona ya se identificó.
create or replace function public.kardex_eval_publica_obtener(p_token text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_r kardex_evaluacion_ronda;
begin
  select * into v_r from kardex_evaluacion_ronda
   where token = nullif(btrim(coalesce(p_token, '')), '');
  if not found then
    return jsonb_build_object('ok', false, 'motivo', 'no_existe');
  end if;
  if v_r.cerrada_at is not null then
    return jsonb_build_object('ok', false, 'motivo', 'cerrada');
  end if;
  if v_r.token_expira_at < now() then
    return jsonb_build_object('ok', false, 'motivo', 'vencida');
  end if;
  return jsonb_build_object(
    'ok', true, 'tipo', v_r.tipo, 'periodo', v_r.periodo,
    -- Se deja la clave para no romper a quien todavía la lea, pero va en null:
    -- el link ya no es de un área.
    'caja_nombre', null,
    'areas_abiertas', (select count(*) from kardex_evaluacion_ronda r2
                        where r2.periodo = v_r.periodo and r2.tipo = v_r.tipo
                          and r2.cerrada_at is null and r2.token_expira_at > now()),
    'factores', (select coalesce(jsonb_agg(jsonb_build_object(
                          'codigo', f.codigo, 'nombre', f.nombre, 'peso', f.peso)
                        order by f.orden), '[]'::jsonb)
                   from kardex_evaluacion_factores f where f.tipo = v_r.tipo));
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Identificarse: se busca en todas las rondas vivas del mes
-- ---------------------------------------------------------------------------
create or replace function public.kardex_eval_publica_identificar(p_token text, p_cedula text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_r kardex_evaluacion_ronda;
  v_cedula text := regexp_replace(coalesce(p_cedula, ''), '\D', '', 'g');
  v_nombre text;
  v_cargo text;
  v_corte date;
  v_areas jsonb;
  v_rondas uuid[];
begin
  if v_cedula = '' then
    return jsonb_build_object('ok', false, 'motivo', 'sin_cedula');
  end if;

  -- El token solo dice de qué mes se trata. Tiene que seguir siendo de una
  -- ronda viva: un link vencido no abre el mes entero.
  select * into v_r from kardex_evaluacion_ronda
   where token = nullif(btrim(coalesce(p_token, '')), '');
  if not found or v_r.cerrada_at is not null or v_r.token_expira_at < now() then
    return jsonb_build_object('ok', false, 'motivo', 'ronda_no_valida');
  end if;

  -- Todas las rondas vivas de ese mes donde esta cédula evalúa. Va en un
  -- arreglo y no en una tabla temporal: estas funciones las llama `anon`, que
  -- no tiene por qué poder crear tablas, ni siquiera temporales.
  select array_agg(r.id order by r.caja) into v_rondas
    from kardex_evaluacion_ronda r
    join kardex_evaluacion_ronda_evaluador e on e.ronda_id = r.id
   where r.periodo = v_r.periodo and r.tipo = v_r.tipo
     and r.cerrada_at is null and r.token_expira_at > now()
     and regexp_replace(coalesce(e.cedula, ''), '\D', '', 'g') = v_cedula;

  if v_rondas is null then
    return jsonb_build_object('ok', false, 'motivo', 'no_autorizado');
  end if;

  -- El nombre con el que firma: el de la caja menor, el mismo desempate que
  -- usan la lista y el guardado.
  select e.nombre, e.cargo into v_nombre, v_cargo
    from kardex_evaluacion_ronda r
    join kardex_evaluacion_ronda_evaluador e on e.ronda_id = r.id
   where r.id = any(v_rondas)
     and regexp_replace(coalesce(e.cedula, ''), '\D', '', 'g') = v_cedula
   order by r.caja
   limit 1;

  update kardex_evaluacion_ronda_evaluador x
     set primer_ingreso_at = coalesce(x.primer_ingreso_at, now()),
         ultimo_ingreso_at = now()
   where x.ronda_id = any(v_rondas)
     and regexp_replace(coalesce(x.cedula, ''), '\D', '', 'g') = v_cedula;

  v_corte := least(
    (date_trunc('month', v_r.periodo) + interval '1 month - 1 day')::date,
    current_date);

  select coalesce(jsonb_agg(jsonb_build_object('caja', r.caja, 'nombre', r.caja_nombre)
                  order by r.caja_nombre), '[]'::jsonb)
    into v_areas
    from kardex_evaluacion_ronda r where r.id = any(v_rondas);

  return jsonb_build_object(
    'ok', true, 'nombre', v_nombre, 'cargo', v_cargo, 'areas', v_areas,
    'gente', (
      -- Una fila por persona, no por ronda: si dos cajas la evaluaran y esta
      -- misma cédula estuviera en las dos, calificarla dos veces no
      -- significaría nada. Se queda con la caja menor, igual que al guardar.
      with convocados as (
        select distinct on (p.employee_id)
               p.employee_id, p.nombre, p.cargo, r.caja, r.caja_nombre
          from kardex_evaluacion_ronda r
          join kardex_evaluacion_ronda_persona p on p.ronda_id = r.id
         where r.id = any(v_rondas)
         order by p.employee_id, r.caja
      )
      select coalesce(jsonb_agg(jsonb_build_object(
               'employee_id', c.employee_id, 'nombre', c.nombre, 'cargo', c.cargo,
               'caja', c.caja, 'caja_nombre', c.caja_nombre,
               'hecha', e.id is not null, 'total', e.total, 'concepto', e.concepto,
               'puntajes', (select coalesce(jsonb_object_agg(q.factor_codigo, q.puntaje), '{}'::jsonb)
                              from kardex_evaluacion_puntajes q where q.evaluacion_id = e.id),
               'fortalezas', e.fortalezas, 'por_mejorar', e.por_mejorar,
               'observaciones', e.observaciones,
               'fecha_ingreso', ps.fecha_ingreso,
               'antiguedad', kardex_antiguedad_texto(ps.fecha_ingreso, v_corte))
             order by (e.id is not null), c.caja_nombre, c.nombre), '[]'::jsonb)
        from convocados c
        left join perfil_sociodemografico ps on ps.employee_id = c.employee_id
        left join kardex_evaluaciones e
               on e.employee_id = c.employee_id and e.tipo = v_r.tipo
              and e.periodo = v_r.periodo and coalesce(e.evaluador_caja, c.caja) = c.caja));
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Calificar: la persona puede venir de cualquier ronda del mes que sea suya
-- ---------------------------------------------------------------------------
create or replace function public.kardex_eval_publica_calificar(
  p_token text, p_cedula text, p_employee_id uuid, p_puntajes jsonb,
  p_fortalezas text default null, p_por_mejorar text default null,
  p_observaciones text default null, p_recomendacion text default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_r kardex_evaluacion_ronda;
  v_cedula text := regexp_replace(coalesce(p_cedula, ''), '\D', '', 'g');
  v_nombre text;
  v_caja_ronda text;
  v_caja text;
  v_id uuid;
  v_total numeric;
  v_concepto text;
begin
  select * into v_r from kardex_evaluacion_ronda
   where token = nullif(btrim(coalesce(p_token, '')), '');
  if not found or v_r.cerrada_at is not null or v_r.token_expira_at < now() then
    return jsonb_build_object('ok', false, 'motivo', 'ronda_no_valida');
  end if;

  -- La persona tiene que estar convocada en una ronda viva del mismo mes en la
  -- que esta cédula evalúe. Sin esto, un link serviria para calificar a
  -- cualquiera de la empresa. El "order by r.caja" es el mismo desempate que
  -- usa identificar, para que se guarde en la casilla que se mostró.
  select r.caja, e.nombre into v_caja_ronda, v_nombre
    from kardex_evaluacion_ronda r
    join kardex_evaluacion_ronda_evaluador e on e.ronda_id = r.id
    join kardex_evaluacion_ronda_persona p on p.ronda_id = r.id
   where r.periodo = v_r.periodo and r.tipo = v_r.tipo
     and r.cerrada_at is null and r.token_expira_at > now()
     and regexp_replace(coalesce(e.cedula, ''), '\D', '', 'g') = v_cedula
     and p.employee_id = p_employee_id
   order by r.caja
   limit 1;

  if v_caja_ronda is null then
    -- Se distingue a proposito: no es lo mismo "tu no evaluas este mes" que
    -- "esa persona no es de tu gente", y el mensaje de la pantalla cambia.
    if not exists (
      select 1 from kardex_evaluacion_ronda r
        join kardex_evaluacion_ronda_evaluador e on e.ronda_id = r.id
       where r.periodo = v_r.periodo and r.tipo = v_r.tipo
         and r.cerrada_at is null and r.token_expira_at > now()
         and regexp_replace(coalesce(e.cedula, ''), '\D', '', 'g') = v_cedula)
    then
      return jsonb_build_object('ok', false, 'motivo', 'no_autorizado');
    end if;
    return jsonb_build_object('ok', false, 'motivo', 'no_es_de_tu_gente');
  end if;

  -- La casilla solo se guarda cuando la persona tiene varios evaluadores;
  -- con uno solo va en null, que es como lo espera el indice unico.
  select case when count(*) > 1 then v_caja_ronda else null end into v_caja
    from kardex_evaluadores_de(p_employee_id);

  begin
    v_id := kardex_evaluacion_escribir(
      p_employee_id, v_r.tipo, v_r.periodo, kardex_hoy_colombia(),
      p_puntajes, p_fortalezas, p_por_mejorar, p_observaciones, p_recomendacion,
      v_caja, null, v_nombre);
  exception when sqlstate '22023' then
    return jsonb_build_object('ok', false, 'motivo', 'datos_invalidos',
                              'detalle', sqlerrm);
  end;

  select e.total, e.concepto into v_total, v_concepto
    from kardex_evaluaciones e where e.id = v_id;

  return jsonb_build_object('ok', true, 'evaluacion_id', v_id,
                            'total', v_total, 'concepto', v_concepto);
end;
$$;

-- Las tres las llama gente SIN sesión: el grant de anon es a propósito.
revoke all on function public.kardex_eval_publica_obtener(text) from public;
revoke all on function public.kardex_eval_publica_identificar(text, text) from public;
revoke all on function public.kardex_eval_publica_calificar(text, text, uuid, jsonb, text, text, text, text) from public;
grant execute on function public.kardex_eval_publica_obtener(text) to anon, authenticated, service_role;
grant execute on function public.kardex_eval_publica_identificar(text, text) to anon, authenticated, service_role;
grant execute on function public.kardex_eval_publica_calificar(text, text, uuid, jsonb, text, text, text, text) to anon, authenticated, service_role;

commit;

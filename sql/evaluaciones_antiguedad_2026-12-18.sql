-- La antiguedad de cada colaborador, en la evaluacion de desempeno.
--
-- POR QUE. A quien lleva dos meses no se le pide lo mismo que a quien lleva
-- diez anos. Quien evalua necesita ese dato al lado del nombre, en el momento
-- de calificar, no ir a buscarlo al modulo de Empleados.
--
-- AL CIERRE DEL PERIODO, NO A HOY. Si se esta evaluando noviembre, la
-- antiguedad que importa es la que la persona tenia al cerrar noviembre. Por
-- eso el corte es `least(fin del periodo, hoy)`: el cierre del mes evaluado,
-- pero nunca una fecha futura, que inflaria la antiguedad del mes en curso.
--
-- 93 DE 374 ACTIVOS NO TIENEN FECHA DE INGRESO (medido el 2026-12-18) y no se
-- puede deducir: en la base solo esta `created_at`, que es el dia de la
-- migracion, no el dia en que entraron. A esos se les dice "sin registrar" en
-- vez de inventarles una antiguedad, que es justo lo que haria creer que el
-- dato existe. Se cargan desde Empleados o desde el modulo de fechas de
-- ingreso.

begin;

-- Texto corto y legible. Se calcula en el servidor y no en cada pantalla
-- para que la pantalla con cuenta y el link del jefe digan lo mismo.
create or replace function public.kardex_antiguedad_texto(
  p_ingreso date, p_corte date default null)
returns text
language sql
stable
as $fn$
  select case
    when p_ingreso is null then null
    -- Una fecha de ingreso posterior al corte no es antiguedad negativa:
    -- es que todavia no habia entrado en el periodo que se esta evaluando.
    when p_ingreso > coalesce(p_corte, current_date) then 'aun no habia ingresado'
    else (
      with d as (
        select age(coalesce(p_corte, current_date), p_ingreso) as a
      ),
      p as (
        select extract(year from a)::int as anios, extract(month from a)::int as meses from d
      )
      select case
        when anios = 0 and meses = 0 then 'menos de un mes'
        when anios = 0 then meses || (case when meses = 1 then ' mes' else ' meses' end)
        when meses = 0 then anios || (case when anios = 1 then ' año' else ' años' end)
        else anios || (case when anios = 1 then ' año' else ' años' end)
             || ' y ' || meses || (case when meses = 1 then ' mes' else ' meses' end)
      end
      from p)
  end;
$fn$;

-- No hereda el execute de PUBLIC: `create function` lo da por defecto y aca
-- no hace falta. La funcion es pura (no lee ninguna tabla), pero quien la
-- necesita es kardex_eval_publica_identificar, que es SECURITY DEFINER y la
-- llama como postgres, asi que anon no requiere el permiso.
revoke all on function public.kardex_antiguedad_texto(date, date) from public, anon;
grant execute on function public.kardex_antiguedad_texto(date, date)
  to authenticated, service_role;

comment on function public.kardex_antiguedad_texto(date, date) is
  'Antiguedad en texto al corte dado (por defecto hoy). null si no hay fecha '
  'de ingreso: el que llama decide como decir que el dato no esta.';

-- Cambia el RETURNS TABLE, asi que toca drop y volver a crear; el cuerpo es
-- el mismo de antes salvo `fecha_ingreso` y `antiguedad`, que se agregan al
-- final para no mover ninguna columna de sitio. Los grants se vuelven a dar
-- abajo, porque el drop se los lleva.
drop function if exists public.kardex_evaluaciones_del_mes(date);

create function public.kardex_evaluaciones_del_mes(p_periodo date)
returns table(employee_id uuid, nombre text, cargo text, caja text,
  evaluador_codigo text, evaluador_nombre text, evaluador_ocupado boolean,
  evaluadores integer, evaluador_caja text, evaluacion_id uuid,
  fecha_evaluacion date, total numeric, concepto text, en_plazo boolean,
  puntajes jsonb, fortalezas text, por_mejorar text, observaciones text,
  fecha_ingreso date, antiguedad text)
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_periodo date := date_trunc('month', p_periodo)::date;
  v_fin date := (v_periodo + interval '1 month - 1 day')::date;
  -- El corte de la antiguedad: el cierre del mes evaluado, pero nunca una
  -- fecha futura cuando se esta mirando el mes en curso.
  v_corte date := least(v_fin, current_date);
begin
  if not kardex_evaluaciones_puede_ver() then
    raise exception 'Tu cuenta no tiene permiso para ver las evaluaciones'
      using errcode = '42501';
  end if;

  return query
  with ocupacion as (
    -- Cuanta gente tiene cada caja hoy: sirve para decir si el evaluador
    -- existe o la caja esta vacia.
    select kardex_organigrama_caja_de_cargo(e.cargo) codigo, count(*)::int n
    from employees e where e.activo = true
    group by 1
  ),
  base as (
    -- A quien se le conoce la fecha de ingreso, solo se le exige desde su
    -- mes de ingreso. Al que no la tiene cargada se le cuenta: no se le
    -- regala el mes por un dato faltante.
    select e.id, e.nombre, e.cargo,
           kardex_organigrama_caja_de_cargo(e.cargo) as caja,
           ps.fecha_ingreso
    from employees e
    left join perfil_sociodemografico ps on ps.employee_id = e.id
    where e.activo = true
      and (ps.fecha_ingreso is null or ps.fecha_ingreso <= v_fin)
  ),
  casillas as (
    -- left join lateral y no join: quien no tiene evaluador no desaparece
    -- de la lista, sale con la casilla vacia. Esa evaluacion se debe igual
    -- y es justo la que hay que resolver.
    select b.id, b.nombre, b.cargo, b.caja, b.fecha_ingreso,
           s.evaluador_codigo,
           count(s.evaluador_codigo) over (partition by b.id)::int as evaluadores
    from base b
    left join lateral kardex_evaluadores_de(b.id) as s(evaluador_codigo) on true
  )
  select
    k.id,
    k.nombre,
    k.cargo,
    k.caja,
    k.evaluador_codigo,
    ev.nombre,
    coalesce(oc.n, 0) > 0,
    k.evaluadores,
    case when k.evaluadores > 1 then k.evaluador_codigo end,
    ee.id,
    ee.fecha_evaluacion,
    ee.total,
    ee.concepto,
    (ee.id is not null and ee.fecha_evaluacion <= v_fin),
    (select jsonb_object_agg(pp.factor_codigo, pp.puntaje)
     from kardex_evaluacion_puntajes pp where pp.evaluacion_id = ee.id),
    ee.fortalezas,
    ee.por_mejorar,
    ee.observaciones,
    k.fecha_ingreso,
    kardex_antiguedad_texto(k.fecha_ingreso, v_corte)
  from casillas k
  left join kardex_organigrama ev on ev.codigo = k.evaluador_codigo
  left join ocupacion oc on oc.codigo = k.evaluador_codigo
  left join kardex_evaluaciones ee
    on ee.employee_id = k.id
   and ee.tipo = 'mensual'
   and ee.periodo = v_periodo
   and coalesce(ee.evaluador_caja, '')
       = coalesce(case when k.evaluadores > 1 then k.evaluador_codigo end, '')
  order by ev.orden nulls last, k.nombre;
end;
$function$;

-- Los mismos de antes: anon NO entra, esta funcion es de la pantalla con cuenta.
revoke all on function public.kardex_evaluaciones_del_mes(date) from public, anon;
grant execute on function public.kardex_evaluaciones_del_mes(date)
  to authenticated, service_role;

-- El mismo dato en el link del jefe, que es donde se evalua de verdad: quien
-- entra por ahi no tiene cuenta en el ERP y no puede ir a mirar Empleados.
-- Solo se agregan `fecha_ingreso` y `antiguedad` a cada persona de la lista;
-- el resto del cuerpo queda igual.
--
-- La antiguedad se calcula contra `perfil_sociodemografico` y no contra la
-- foto de la ronda, porque kardex_evaluacion_ronda_persona guarda nombre,
-- cedula y cargo, no la fecha de ingreso.
create or replace function public.kardex_eval_publica_identificar(
  p_token text, p_cedula text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_r kardex_evaluacion_ronda;
  v_cedula text := regexp_replace(coalesce(p_cedula, ''), '\D', '', 'g');
  v_ev kardex_evaluacion_ronda_evaluador;
  v_corte date;
begin
  if v_cedula = '' then
    return jsonb_build_object('ok', false, 'motivo', 'sin_cedula');
  end if;

  select * into v_r from kardex_evaluacion_ronda
   where token = nullif(btrim(coalesce(p_token, '')), '');
  if not found or v_r.cerrada_at is not null or v_r.token_expira_at < now() then
    return jsonb_build_object('ok', false, 'motivo', 'ronda_no_valida');
  end if;

  select * into v_ev from kardex_evaluacion_ronda_evaluador x
   where x.ronda_id = v_r.id
     and regexp_replace(coalesce(x.cedula, ''), '\D', '', 'g') = v_cedula;
  if not found then
    return jsonb_build_object('ok', false, 'motivo', 'no_autorizado');
  end if;

  update kardex_evaluacion_ronda_evaluador
     set primer_ingreso_at = coalesce(primer_ingreso_at, now()),
         ultimo_ingreso_at = now()
   where ronda_id = v_r.id and employee_id = v_ev.employee_id;

  -- Cierre del periodo que se evalua, nunca futuro: igual que en la pantalla.
  v_corte := least(
    (date_trunc('month', v_r.periodo) + interval '1 month - 1 day')::date,
    current_date);

  return jsonb_build_object(
    'ok', true, 'nombre', v_ev.nombre, 'cargo', v_ev.cargo,
    'gente', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'employee_id', p.employee_id, 'nombre', p.nombre, 'cargo', p.cargo,
               'hecha', e.id is not null, 'total', e.total, 'concepto', e.concepto,
               'puntajes', (select coalesce(jsonb_object_agg(q.factor_codigo, q.puntaje), '{}'::jsonb)
                              from kardex_evaluacion_puntajes q where q.evaluacion_id = e.id),
               'fortalezas', e.fortalezas, 'por_mejorar', e.por_mejorar,
               'observaciones', e.observaciones,
               'fecha_ingreso', ps.fecha_ingreso,
               'antiguedad', kardex_antiguedad_texto(ps.fecha_ingreso, v_corte))
             order by (e.id is not null), p.nombre), '[]'::jsonb)
        from kardex_evaluacion_ronda_persona p
        left join perfil_sociodemografico ps on ps.employee_id = p.employee_id
        left join kardex_evaluaciones e
               on e.employee_id = p.employee_id and e.tipo = v_r.tipo
              and e.periodo = v_r.periodo and coalesce(e.evaluador_caja, v_r.caja) = v_r.caja
       where p.ronda_id = v_r.id));
end;
$function$;

-- Esta SI la ejecuta anon: es la del link, y quien entra no tiene cuenta.
grant execute on function public.kardex_eval_publica_identificar(text, text)
  to anon, authenticated, service_role;

commit;

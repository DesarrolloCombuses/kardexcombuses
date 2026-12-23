-- Contratos a termino fijo: el proceso nuevo de Gestion Humana (2026-12-23).
--
-- LO QUE CAMBIO EN LA EMPRESA
--   1. El preaviso de terminacion se entrega CON EL CONTRATO, al firmar. Asi
--      el contrato puede terminar en su fecha sin depender de que alguien se
--      acuerde de avisar 30 dias antes.
--   2. Cinco dias antes de que termine el periodo de prueba sale la alerta:
--      el lider evalua y con eso la persona sale o se queda.
--   3. La prorroga se decide cinco dias antes del vencimiento, con la
--      evaluacion del lider. Ya no hace falta evaluar 35 dias antes (30 del
--      preaviso + 5 de margen), porque el preaviso ya esta entregado.
--
-- LO QUE CAMBIA EN LA BASE
--   - kardex_contratos guarda la evaluacion del periodo de prueba (fecha,
--     resultado, quien la anoto). La anota Gestion Humana: los lideres no
--     tienen cuenta en el ERP.
--   - kardex_contrato_registrar_eval_prueba(): la unica via para anotarla.
--   - kardex_contratos_alertas(): devuelve esa evaluacion, y cuenta los dias
--     con la fecha de Bogota (antes usaba current_date, que es UTC: despues
--     de las 7 de la noche los plazos salian corridos un dia).
--   - kardex_contratos_indicador_evaluacion() (indicador 4): cuenta los DOS
--     seguimientos de cada contrato a termino fijo, el de la prueba y el de
--     la prorroga, y se mide desde diciembre de 2026.
--
-- La fecha interna de la prorroga sigue siendo un dato del contrato
-- (fecha_evaluacion_interna). Lo que cambia es lo que propone la pantalla:
-- 5 dias antes del vencimiento cuando el preaviso se entrego al firmar.
-- Ver js/contratos-alertas.js.

begin;

-- ---------------------------------------------------------------------------
-- 1. La evaluacion del periodo de prueba
-- ---------------------------------------------------------------------------
alter table public.kardex_contratos
  add column if not exists prueba_evaluada_en date,
  add column if not exists prueba_resultado text,
  add column if not exists prueba_evaluacion_por_email text,
  add column if not exists prueba_evaluacion_por_nombre text,
  add column if not exists prueba_evaluacion_observacion text;

alter table public.kardex_contratos
  drop constraint if exists kardex_contratos_prueba_resultado_chk,
  add constraint kardex_contratos_prueba_resultado_chk
    check (prueba_resultado is null or prueba_resultado in ('CONTINUAR', 'NO_CONTINUAR'));

-- Una evaluacion de prueba sin prueba no es de este contrato, y una sin
-- resultado no decide nada: el resultado es justamente lo que se pide.
alter table public.kardex_contratos
  drop constraint if exists kardex_contratos_prueba_eval_chk,
  add constraint kardex_contratos_prueba_eval_chk
    check (prueba_evaluada_en is null
           or (fin_periodo_prueba is not null
               and prueba_evaluada_en >= fecha_inicio
               and prueba_resultado is not null));

comment on column public.kardex_contratos.prueba_evaluada_en is
  'Fecha de la evaluacion del lider al final del periodo de prueba. En plazo si es a mas tardar fin_periodo_prueba.';
comment on column public.kardex_contratos.prueba_resultado is
  'CONTINUAR (se queda) o NO_CONTINUAR (sale).';

-- ---------------------------------------------------------------------------
-- 2. Anotar la evaluacion de prueba
-- ---------------------------------------------------------------------------
-- Igual que el preaviso y la evaluacion de prorroga: el correo de quien la
-- anota lo pone el servidor con la sesion, no el navegador.
create or replace function public.kardex_contrato_registrar_eval_prueba(
  p_id uuid,
  p_fecha date default null,
  p_resultado text default null,
  p_nombre text default null,
  p_observacion text default null)
returns date
language plpgsql
security definer
set search_path = public
as $$
declare
  v_correo text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_hoy date := (now() at time zone 'America/Bogota')::date;
  v_fecha date := coalesce(p_fecha, (now() at time zone 'America/Bogota')::date);
  v_inicio date;
  v_fin_prueba date;
begin
  if not kardex_contratos_puede_editar() then
    raise exception 'Tu cuenta no tiene permiso para registrar evaluaciones de contrato'
      using errcode = '42501';
  end if;

  if p_resultado is null or p_resultado not in ('CONTINUAR', 'NO_CONTINUAR') then
    raise exception 'Falta el resultado de la evaluacion: si la persona se queda o sale'
      using errcode = '22023';
  end if;

  select c.fecha_inicio, c.fin_periodo_prueba
    into v_inicio, v_fin_prueba
  from kardex_contratos c
  where c.id = p_id;

  if not found then
    raise exception 'No existe ese contrato' using errcode = 'P0002';
  end if;

  if v_fin_prueba is null then
    raise exception 'Este contrato no tiene periodo de prueba registrado'
      using errcode = '22023';
  end if;

  if v_fecha < v_inicio then
    raise exception 'La evaluacion no puede tener fecha anterior al inicio del contrato'
      using errcode = '22023';
  end if;

  -- Una evaluacion con fecha futura no se ha hecho: anotarla asi seria dar
  -- por cumplido un plazo que todavia corre.
  if v_fecha > v_hoy then
    raise exception 'La fecha de la evaluacion no puede ser posterior a hoy'
      using errcode = '22023';
  end if;

  update kardex_contratos
     set prueba_evaluada_en = v_fecha,
         prueba_resultado = p_resultado,
         prueba_evaluacion_por_email = v_correo,
         prueba_evaluacion_por_nombre = nullif(btrim(coalesce(p_nombre, '')), ''),
         prueba_evaluacion_observacion = nullif(btrim(coalesce(p_observacion, '')), ''),
         updated_at = now()
   where id = p_id;

  return v_fecha;
end;
$$;

revoke all on function public.kardex_contrato_registrar_eval_prueba(uuid, date, text, text, text) from public, anon;
grant execute on function public.kardex_contrato_registrar_eval_prueba(uuid, date, text, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Las alertas devuelven la evaluacion de prueba
-- ---------------------------------------------------------------------------
-- Cambia el RETURNS TABLE, asi que va drop + create, y el drop se lleva los
-- permisos: se vuelven a dar abajo. Las columnas nuevas van AL FINAL para
-- que nada de lo que ya las lee por nombre se entere.
drop function if exists public.kardex_contratos_alertas(integer);
create function public.kardex_contratos_alertas(p_dias_preaviso integer default 30)
returns table (
  id uuid,
  employee_id uuid,
  nombre text,
  cedula text,
  cargo text,
  area text,
  activo boolean,
  tipo text,
  fecha_inicio date,
  fecha_fin date,
  fin_periodo_prueba date,
  preaviso_entregado_en date,
  preaviso_entregado_por_nombre text,
  decision text,
  observaciones text,
  fecha_limite_preaviso date,
  dias_para_prueba integer,
  dias_para_preaviso integer,
  numero_contrato integer,
  duracion_dias integer,
  fecha_evaluacion_interna date,
  evaluacion_realizada_en date,
  evaluacion_recomendacion text,
  dias_para_evaluacion integer,
  prueba_evaluada_en date,
  prueba_resultado text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_hoy date := (now() at time zone 'America/Bogota')::date;
begin
  if not kardex_contratos_puede_ver() then
    raise exception 'Tu cuenta no tiene permiso para ver los contratos'
      using errcode = '42501';
  end if;

  return query
  with numerados as (
    select c.*,
           row_number() over (partition by c.employee_id
                              order by c.fecha_inicio, c.created_at)::integer as n
    from kardex_contratos c
  ), vigente as (
    select distinct on (v.employee_id) v.*
    from numerados v
    order by v.employee_id, v.fecha_inicio desc, v.created_at desc
  )
  select
    v.id,
    v.employee_id,
    e.nombre,
    e.cedula,
    e.cargo,
    e.area,
    e.activo,
    v.tipo,
    v.fecha_inicio,
    v.fecha_fin,
    v.fin_periodo_prueba,
    v.preaviso_entregado_en,
    v.preaviso_entregado_por_nombre,
    v.decision,
    v.observaciones,
    case when v.fecha_fin is null then null
         else v.fecha_fin - greatest(coalesce(p_dias_preaviso, 30), 0) end,
    case when v.fin_periodo_prueba is null then null
         else (v.fin_periodo_prueba - v_hoy)::integer end,
    case when v.fecha_fin is null then null
         else ((v.fecha_fin - greatest(coalesce(p_dias_preaviso, 30), 0)) - v_hoy)::integer end,
    v.n,
    case when v.fecha_fin is null then null else (v.fecha_fin - v.fecha_inicio)::integer end,
    v.fecha_evaluacion_interna,
    v.evaluacion_realizada_en,
    v.evaluacion_recomendacion,
    case when v.fecha_evaluacion_interna is null then null
         when v.evaluacion_realizada_en is not null then null
         else (v.fecha_evaluacion_interna - v_hoy)::integer end,
    v.prueba_evaluada_en,
    v.prueba_resultado
  from vigente v
  join employees e on e.id = v.employee_id;
end;
$$;

revoke all on function public.kardex_contratos_alertas(integer) from public, anon;
grant execute on function public.kardex_contratos_alertas(integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Indicador 4: los dos seguimientos de cada contrato a termino fijo
-- ---------------------------------------------------------------------------
--   prueba   -> plazo: el ultimo dia de la prueba (fin_periodo_prueba).
--               Pasado ese dia ya no se puede terminar alegando la prueba.
--   prorroga -> plazo: la fecha interna (fecha_evaluacion_interna), que con
--               el preaviso entregado al firmar es 5 dias antes del
--               vencimiento.
--
-- Cada seguimiento cae en el mes de su plazo, y solo se juzga cuando el
-- plazo ya paso (igual que en sql/indicadores_solo_lo_vencido_2026-12-22.sql):
-- lo que todavia tiene plazo no entra ni como cumplido ni como incumplido.
--
-- SE MIDE DESDE DICIEMBRE DE 2026. El proceso empezo ese mes; antes nadie
-- anotaba la evaluacion de prueba, y contar esos meses diria que se
-- incumplio un procedimiento que no existia. Sin el corte, cargar los
-- contratos vigentes desde el Excel de nomina llenaria octubre y noviembre
-- de incumplimientos.
--
-- Quien se fue ANTES del plazo sin que se le evaluara no tenia nada que
-- evaluar (renuncio en la prueba, por ejemplo) y no se cuenta.
--
-- Solo contratos a termino fijo: es el indicador de los contratos de 3 meses.
drop function if exists public.kardex_contratos_indicador_evaluacion(integer);
create function public.kardex_contratos_indicador_evaluacion(p_meses integer default 12)
returns table (
  mes date,
  debian integer,
  en_plazo integer,
  tarde integer,
  pendientes_vencidos integer,
  pendientes_por_vencer integer,
  pct numeric,
  mes_en_curso boolean,
  vencieron integer,          -- denominador del pct
  prueba_vencieron integer,
  prueba_en_plazo integer,
  prorroga_vencieron integer,
  prorroga_en_plazo integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_hoy date := (now() at time zone 'America/Bogota')::date;
  v_corte constant date := date '2026-12-01';
  v_desde date;
  v_hasta date;
begin
  if not kardex_contratos_puede_ver() then
    raise exception 'Tu cuenta no tiene permiso para ver los contratos'
      using errcode = '42501';
  end if;

  v_desde := greatest(v_corte,
    (date_trunc('month', v_hoy)
     - make_interval(months => greatest(coalesce(p_meses, 12), 1) - 1))::date);
  v_hasta := (date_trunc('month', v_hoy) + interval '1 month')::date;

  return query
  with puntos as (
    select 'prueba'::text as que, c.fin_periodo_prueba as plazo,
           c.prueba_evaluada_en as hecha, e.fecha_salida
    from kardex_contratos c
    join employees e on e.id = c.employee_id
    where c.tipo = 'FIJO' and c.fin_periodo_prueba is not null
    union all
    select 'prorroga'::text, c.fecha_evaluacion_interna,
           c.evaluacion_realizada_en, e.fecha_salida
    from kardex_contratos c
    join employees e on e.id = c.employee_id
    where c.tipo = 'FIJO' and c.fecha_evaluacion_interna is not null
  ), base as (
    select date_trunc('month', p.plazo)::date as mes,
           p.que,
           p.plazo,
           p.hecha,
           p.plazo < v_hoy as vencio,
           (p.hecha is not null and p.hecha <= p.plazo) as a_tiempo
    from puntos p
    where p.plazo >= v_desde
      and p.plazo < v_hasta
      and not (p.hecha is null and p.fecha_salida is not null and p.fecha_salida < p.plazo)
  )
  select
    b.mes,
    count(*)::integer,
    count(*) filter (where b.a_tiempo)::integer,
    count(*) filter (where b.hecha is not null and not b.a_tiempo)::integer,
    count(*) filter (where b.hecha is null and b.vencio)::integer,
    count(*) filter (where b.hecha is null and not b.vencio)::integer,
    round(100.0 * count(*) filter (where b.vencio and b.a_tiempo)
          / nullif(count(*) filter (where b.vencio), 0), 1),
    (b.mes = date_trunc('month', v_hoy)::date),
    count(*) filter (where b.vencio)::integer,
    count(*) filter (where b.vencio and b.que = 'prueba')::integer,
    count(*) filter (where b.vencio and b.que = 'prueba' and b.a_tiempo)::integer,
    count(*) filter (where b.vencio and b.que = 'prorroga')::integer,
    count(*) filter (where b.vencio and b.que = 'prorroga' and b.a_tiempo)::integer
  from base b
  group by b.mes
  order by b.mes;
end;
$$;

revoke all on function public.kardex_contratos_indicador_evaluacion(integer) from public, anon;
grant execute on function public.kardex_contratos_indicador_evaluacion(integer) to authenticated, service_role;

commit;

-- ============================================================================
-- Kardex / ERP Combuses -- Indicador 4 de Gestion Humana:
-- "Seguimiento a contratos de 3 meses"
--
-- QUE PIDE EL DOCUMENTO
--   Formula: contratos con fecha interna de evaluacion en el mes evaluados en
--   plazo / contratos que debian evaluarse en el mes * 100.  Meta 100%.
--   "Definir para cada contrato una fecha interna que permita tramitar la
--   decision oportunamente de continuidad o no del empleado."
--
-- POR QUE LA FECHA ES UN DATO Y NO UNA FORMULA
-- Igual que fecha_fin y fin_periodo_prueba en kardex_contratos: el plazo lo
-- pacta cada contrato y lo que manda es el papel firmado. La pantalla propone
-- una fecha al digitar el contrato, pero Gestion Humana la puede mover. Si
-- fuera una formula, cambiarla despues reescribiria la historia del indicador.
--
-- CUAL SE PROPONE Y POR QUE
-- La fecha que de verdad aprieta en un termino fijo no es el vencimiento: es
-- el LIMITE DEL PREAVISO (vencimiento - 30 dias de ley). Pasado ese dia el
-- contrato se prorroga solo. La evaluacion tiene que estar lista ANTES, con
-- margen para tramitar la decision y entregar el preaviso. La pantalla propone
-- el limite del preaviso menos 5 dias calendario; es un margen chico y
-- explicable, no una regla legal, y por eso se puede cambiar.
--
-- "EN PLAZO" ES evaluacion_realizada_en <= fecha_evaluacion_interna.
-- Evaluar tarde cuenta como incumplimiento, que es el punto del indicador:
-- una evaluacion despues del limite del preaviso ya no sirve para decidir.
--
-- OJO CON EL DENOMINADOR
-- Solo entran los contratos que TIENEN fecha interna. No se filtra por tipo
-- ni por duracion: el denominador se selecciona solo, porque la fecha se le
-- pone al contrato que hay que evaluar. Asi el indicador no depende de que
-- alguien recuerde que "3 meses" son 92 dias y no 90.
--
-- Seguro de re-ejecutar.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Las columnas
-- ---------------------------------------------------------------------------
alter table public.kardex_contratos
  add column if not exists fecha_evaluacion_interna date,
  add column if not exists evaluacion_realizada_en date,
  add column if not exists evaluacion_recomendacion text,
  add column if not exists evaluacion_por_email text,
  add column if not exists evaluacion_por_nombre text,
  add column if not exists evaluacion_observacion text;

comment on column public.kardex_contratos.fecha_evaluacion_interna is
  'Fecha interna en la que debe quedar emitida la evaluacion y la recomendacion de continuidad. Nula = a este contrato no se le exige (no cuenta en el indicador 4).';
comment on column public.kardex_contratos.evaluacion_realizada_en is
  'Fecha en que quedo emitida la evaluacion. Nula = sin evaluar. En plazo si es <= fecha_evaluacion_interna.';
comment on column public.kardex_contratos.evaluacion_recomendacion is
  'CONTINUAR o NO_CONTINUAR. Es la recomendacion de Gestion Humana, no la decision contractual: esa se registra como decision/preaviso.';

-- La recomendacion solo acepta los dos valores. Se crea aparte y con guarda
-- para que re-ejecutar no falle.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'kardex_contratos_evaluacion_recomendacion_chk'
  ) then
    alter table public.kardex_contratos
      add constraint kardex_contratos_evaluacion_recomendacion_chk
      check (evaluacion_recomendacion is null
             or evaluacion_recomendacion in ('CONTINUAR', 'NO_CONTINUAR'));
  end if;

  -- La fecha interna tiene que caer dentro del contrato: antes del inicio no
  -- es una evaluacion del contrato, y despues del vencimiento no sirve para
  -- decidir si se renueva.
  if not exists (
    select 1 from pg_constraint
    where conname = 'kardex_contratos_eval_interna_dentro_chk'
  ) then
    alter table public.kardex_contratos
      add constraint kardex_contratos_eval_interna_dentro_chk
      check (fecha_evaluacion_interna is null
             or (fecha_evaluacion_interna > fecha_inicio
                 and (fecha_fin is null or fecha_evaluacion_interna <= fecha_fin)));
  end if;

  -- Una evaluacion con fecha anterior al contrato se digito mal.
  if not exists (
    select 1 from pg_constraint
    where conname = 'kardex_contratos_eval_hecha_despues_chk'
  ) then
    alter table public.kardex_contratos
      add constraint kardex_contratos_eval_hecha_despues_chk
      check (evaluacion_realizada_en is null
             or evaluacion_realizada_en >= fecha_inicio);
  end if;

  -- No se puede tener una evaluacion hecha sin fecha interna contra la cual
  -- medirla: sin ella no hay "en plazo" ni "tarde", y el indicador no la ve.
  if not exists (
    select 1 from pg_constraint
    where conname = 'kardex_contratos_eval_necesita_interna_chk'
  ) then
    alter table public.kardex_contratos
      add constraint kardex_contratos_eval_necesita_interna_chk
      check (evaluacion_realizada_en is null
             or fecha_evaluacion_interna is not null);
  end if;
end $$;

-- El indicador agrupa por mes de la fecha interna.
create index if not exists idx_kardex_contratos_eval_interna
  on public.kardex_contratos (fecha_evaluacion_interna)
  where fecha_evaluacion_interna is not null;

-- ---------------------------------------------------------------------------
-- Registrar la evaluacion
-- ---------------------------------------------------------------------------
-- Va por funcion y no por update directo por lo mismo que el preaviso: el
-- correo de quien evaluo lo pone el SERVIDOR con la sesion. Es la marca que
-- responde "quien evaluo y cuando" si el dia de mañana se discute.
create or replace function kardex_contrato_registrar_evaluacion(
  p_id uuid,
  p_fecha date default null,
  p_recomendacion text default null,
  p_nombre text default null,
  p_observacion text default null
)
returns date
language plpgsql
security definer
set search_path = public
as $$
declare
  v_correo text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_fecha date;
  v_interna date;
begin
  if not kardex_contratos_puede_editar() then
    raise exception 'Tu cuenta no tiene permiso para registrar evaluaciones de contrato'
      using errcode = '42501';
  end if;

  if p_recomendacion is not null
     and p_recomendacion not in ('CONTINUAR', 'NO_CONTINUAR') then
    raise exception 'Recomendacion invalida: %', p_recomendacion;
  end if;

  select fecha_evaluacion_interna into v_interna
  from kardex_contratos where id = p_id;

  if not found then
    raise exception 'No existe ese contrato';
  end if;

  -- Sin fecha interna no hay contra que medir: se exige ponerla primero, para
  -- que no se pueda "evaluar en plazo" definiendo el plazo despues.
  if v_interna is null then
    raise exception 'Primero hay que definir la fecha interna de evaluacion de este contrato'
      using errcode = '22023';
  end if;

  update kardex_contratos
     set evaluacion_realizada_en = coalesce(p_fecha, current_date),
         evaluacion_recomendacion = coalesce(p_recomendacion, evaluacion_recomendacion),
         evaluacion_por_email = v_correo,
         evaluacion_por_nombre = nullif(btrim(coalesce(p_nombre, '')), ''),
         evaluacion_observacion = nullif(btrim(coalesce(p_observacion, '')), ''),
         updated_at = now()
   where id = p_id
   returning evaluacion_realizada_en into v_fecha;

  return v_fecha;
end;
$$;

revoke all on function kardex_contrato_registrar_evaluacion(uuid, date, text, text, text)
  from public, anon;
grant execute on function kardex_contrato_registrar_evaluacion(uuid, date, text, text, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- El indicador, por mes
-- ---------------------------------------------------------------------------
-- Se calcula en la base y no en el navegador porque el reloj del equipo de
-- quien mira no puede decidir si una evaluacion quedo en plazo.
--
-- El mes en curso se devuelve igual, con dos conteos extra para poder leerlo
-- sin mentir: 'pendientes_por_vencer' son los que todavia tienen plazo (no son
-- incumplimiento) y 'pendientes_vencidos' los que ya se pasaron sin evaluar.
-- El pct se calcula sobre el mes completo, como pide el documento.
create or replace function kardex_contratos_indicador_evaluacion(
  p_meses integer default 12
)
returns table (
  mes date,
  debian integer,
  en_plazo integer,
  tarde integer,
  pendientes_vencidos integer,
  pendientes_por_vencer integer,
  pct numeric,
  mes_en_curso boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not kardex_contratos_puede_ver() then
    raise exception 'Tu cuenta no tiene permiso para ver los contratos'
      using errcode = '42501';
  end if;

  return query
  with base as (
    select date_trunc('month', c.fecha_evaluacion_interna)::date as mes,
           c.fecha_evaluacion_interna as interna,
           c.evaluacion_realizada_en as hecha
    from kardex_contratos c
    where c.fecha_evaluacion_interna is not null
      and c.fecha_evaluacion_interna
          >= (date_trunc('month', current_date)
              - make_interval(months => greatest(coalesce(p_meses, 12), 1) - 1))::date
      and c.fecha_evaluacion_interna < (date_trunc('month', current_date)
                                        + interval '1 month')::date
  )
  select
    b.mes,
    count(*)::integer,
    count(*) filter (where b.hecha is not null and b.hecha <= b.interna)::integer,
    count(*) filter (where b.hecha is not null and b.hecha > b.interna)::integer,
    count(*) filter (where b.hecha is null and b.interna < current_date)::integer,
    count(*) filter (where b.hecha is null and b.interna >= current_date)::integer,
    round(100.0 * count(*) filter (where b.hecha is not null and b.hecha <= b.interna)
          / nullif(count(*), 0), 1),
    (b.mes = date_trunc('month', current_date)::date)
  from base b
  group by b.mes
  order by b.mes;
end;
$$;

revoke all on function kardex_contratos_indicador_evaluacion(integer) from public, anon;
grant execute on function kardex_contratos_indicador_evaluacion(integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Para comprobar que quedo:
--
--   select count(*) from kardex_contratos where fecha_evaluacion_interna is not null;
--   select * from kardex_contratos_indicador_evaluacion(12);  -- vacio, sin error
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- La pantalla de alertas tiene que ver el estado de la evaluacion
-- ---------------------------------------------------------------------------
-- Se recrea kardex_contratos_alertas con cuatro columnas mas. Cambia el tipo
-- de retorno, asi que toca soltarla primero. Se hace aqui y no en el archivo
-- de octubre para que ese quede como el modulo de contratos y este como el
-- indicador 4.
--
-- dias_para_evaluacion: cuantos dias faltan para la fecha interna. En
-- negativo, la fecha ya paso. Nulo cuando el contrato no tiene fecha interna
-- (no se le exige evaluacion) o cuando ya quedo evaluado.
drop function if exists kardex_contratos_alertas(integer);

create or replace function kardex_contratos_alertas(p_dias_preaviso integer default 30)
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
  dias_para_evaluacion integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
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
         else (v.fin_periodo_prueba - current_date)::integer end,
    case when v.fecha_fin is null then null
         else ((v.fecha_fin - greatest(coalesce(p_dias_preaviso, 30), 0)) - current_date)::integer end,
    v.n,
    case when v.fecha_fin is null then null else (v.fecha_fin - v.fecha_inicio)::integer end,
    v.fecha_evaluacion_interna,
    v.evaluacion_realizada_en,
    v.evaluacion_recomendacion,
    case when v.fecha_evaluacion_interna is null then null
         when v.evaluacion_realizada_en is not null then null
         else (v.fecha_evaluacion_interna - current_date)::integer end
  from vigente v
  join employees e on e.id = v.employee_id;
end;
$$;

revoke all on function kardex_contratos_alertas(integer) from public, anon;
grant execute on function kardex_contratos_alertas(integer) to authenticated;

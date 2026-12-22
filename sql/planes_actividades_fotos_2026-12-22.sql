-- ============================================================================
-- Kardex / ERP Combuses -- Indicador 5: las fotos de la actividad como evidencia
--
-- Complemento de sql/planes_mejora_2026-11-29.sql y de
-- sql/actividades_fotos_2026-10-13.sql. Correr DESPUES de los dos.
--
-- EL PROBLEMA
-- Los planes de diciembre de Gestion Humana son actividades: el compartir de
-- Navidad de los conductores de la ruta 700, la entrega de aguinaldos, las
-- dos sesiones de Liderazgo con proposito. La prueba de que se hicieron son
-- las FOTOS del evento, y el ERP ya tiene donde guardarlas: la galeria del
-- modulo Actividades (kardex_actividad_fotos, bucket privado
-- actividades-fotos). Lo que faltaba era el puente: una accion del plan no
-- sabia de que actividad era, y la evidencia del indicador 5 era un texto.
--
-- LO QUE HACE ESTE ARCHIVO
--   1. kardex_plan_acciones.actividad_id: la accion apunta a su actividad.
--   2. La primera foto de la actividad cierra la accion como CUMPLIDA, con
--      fecha de verificacion = la fecha de la actividad (el dia en que se
--      hizo; las fotos son de ese dia) y evidencia = las fotos. Si se quitan
--      TODAS las fotos, la accion vuelve a pendiente -- pero solo si la habian
--      cerrado las fotos: un cierre hecho a mano no se toca.
--   3. Si se corrige la fecha o el nombre de una accion pendiente, su
--      actividad se corrige igual (la fecha solo mientras no tenga fotos: con
--      fotos el evento ya ocurrio y su dia no se mueve).
--   4. Quien ve los planes ve las actividades y las fotos de SUS acciones, y
--      quien edita los planes puede subirlas, aunque no tenga el permiso del
--      modulo Actividades. Sin esto la pantalla de planes diria "0 fotos" a
--      quien solo no tiene permiso de verlas.
--   5. kardex_accion_guardar recibe p_con_fotos: al crear una accion que se
--      prueba con fotos, crea tambien su actividad y las enlaza.
--   6. kardex_plan_acciones_listar devuelve la actividad y cuantas fotos tiene.
--
-- Lo que NO cambia: la formula del indicador 5 (kardex_gh_indicador_planes).
-- Una accion cerrada por fotos es una accion cumplida con evidencia y con
-- fecha, y se cuenta exactamente igual que cualquier otra.
--
-- Seguro de re-ejecutar.
-- ============================================================================

alter table public.kardex_plan_acciones
  add column if not exists actividad_id uuid
    references public.kardex_actividades (id) on delete set null;

create index if not exists idx_kardex_acciones_actividad
  on public.kardex_plan_acciones (actividad_id)
  where actividad_id is not null;

comment on column public.kardex_plan_acciones.actividad_id is
  'Actividad (modulo Actividades) cuya galeria de fotos es la evidencia de esta accion. La primera foto la cierra como cumplida.';

-- ---------------------------------------------------------------------------
-- El cierre por fotos
-- ---------------------------------------------------------------------------
-- Una sola funcion decide, y la llaman los dos disparadores: el de las fotos
-- (se subio o se quito una) y el de las acciones (se enlazo una actividad que
-- ya tenia fotos). Sin permiso de ejecucion para nadie: solo la usan ellos.
create or replace function public.kardex_accion_sincronizar_fotos(p_actividad_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  -- La fecha de Colombia: a las 8 p. m. del 22, current_date del servidor ya
  -- es 23 y una actividad de manana se daria por ocurrida.
  v_hoy date := (now() at time zone 'America/Bogota')::date;
  v_fecha date;
  v_fotos integer;
  -- Texto fijo: es tambien la marca de que a la accion la cerraron las fotos
  -- y no una persona, y por eso solo esas se reabren al quitar las fotos.
  v_texto constant text := 'Fotos de la actividad (módulo Actividades)';
begin
  if p_actividad_id is null then
    return;
  end if;

  select a.fecha into v_fecha from kardex_actividades a where a.id = p_actividad_id;
  if v_fecha is null then
    return;
  end if;

  select count(*) into v_fotos from kardex_actividad_fotos f where f.actividad_id = p_actividad_id;

  if v_fotos > 0 and v_fecha <= v_hoy then
    -- Solo las pendientes: una accion ya cerrada a mano (o marcada como no
    -- cumplida) no la reescribe una foto.
    update kardex_plan_acciones set
      estado = 'cumplida',
      fecha_verificacion = v_fecha,
      evidencia = v_texto,
      cerrada_por_email = coalesce(nullif(lower(auth.jwt() ->> 'email'), ''), 'fotos de la actividad'),
      updated_at = now()
    where actividad_id = p_actividad_id
      and estado = 'pendiente';
  elsif v_fotos = 0 then
    update kardex_plan_acciones set
      estado = 'pendiente',
      fecha_verificacion = null,
      evidencia = null,
      evidencia_url = null,
      cerrada_por_email = null,
      updated_at = now()
    where actividad_id = p_actividad_id
      and estado = 'cumplida'
      and evidencia = v_texto;
  end if;
end;
$$;

revoke all on function public.kardex_accion_sincronizar_fotos(uuid) from public, anon, authenticated;

create or replace function public.kardex_actividad_fotos_cierre_tg()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    perform kardex_accion_sincronizar_fotos(old.actividad_id);
  else
    perform kardex_accion_sincronizar_fotos(new.actividad_id);
  end if;
  return null;
end;
$$;

revoke all on function public.kardex_actividad_fotos_cierre_tg() from public, anon, authenticated;

drop trigger if exists kardex_actividad_fotos_cierre on public.kardex_actividad_fotos;
create trigger kardex_actividad_fotos_cierre
  after insert or delete on public.kardex_actividad_fotos
  for each row execute function public.kardex_actividad_fotos_cierre_tg();

-- La accion y su actividad cuentan la misma cosa: si se corrige una, se
-- corrige la otra. La fecha solo mientras la actividad no tenga fotos.
create or replace function public.kardex_plan_acciones_actividad_tg()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_fotos integer;
begin
  if new.actividad_id is null then
    return null;
  end if;

  if tg_op = 'UPDATE' and new.actividad_id is not distinct from old.actividad_id then
    if new.descripcion is distinct from old.descripcion then
      update kardex_actividades set nombre = new.descripcion where id = new.actividad_id;
    end if;
    if new.fecha_compromiso is distinct from old.fecha_compromiso and new.estado = 'pendiente' then
      select count(*) into v_fotos from kardex_actividad_fotos where actividad_id = new.actividad_id;
      if v_fotos = 0 then
        update kardex_actividades set fecha = new.fecha_compromiso where id = new.actividad_id;
      end if;
    end if;
  end if;

  perform kardex_accion_sincronizar_fotos(new.actividad_id);
  return null;
end;
$$;

revoke all on function public.kardex_plan_acciones_actividad_tg() from public, anon, authenticated;

-- Solo estas columnas: el cierre por fotos actualiza estado, evidencia y
-- fecha de verificacion, y si el disparador escuchara esas se llamaria a si
-- mismo.
drop trigger if exists kardex_plan_acciones_actividad on public.kardex_plan_acciones;
create trigger kardex_plan_acciones_actividad
  after insert or update of actividad_id, descripcion, fecha_compromiso
  on public.kardex_plan_acciones
  for each row execute function public.kardex_plan_acciones_actividad_tg();

-- ---------------------------------------------------------------------------
-- Permisos: quien ve los planes ve las fotos de sus acciones
-- ---------------------------------------------------------------------------
-- Se suman a las politicas del modulo Actividades (las politicas permisivas
-- se combinan con OR), limitadas a las actividades que son evidencia de una
-- accion. No abren el resto del modulo.
drop policy if exists "planes_ver_actividades_vinculadas" on public.kardex_actividades;
create policy "planes_ver_actividades_vinculadas" on public.kardex_actividades
  for select to authenticated
  using (kardex_planes_puede_ver() and exists (
    select 1 from kardex_plan_acciones a where a.actividad_id = kardex_actividades.id));

drop policy if exists "planes_ver_fotos_vinculadas" on public.kardex_actividad_fotos;
create policy "planes_ver_fotos_vinculadas" on public.kardex_actividad_fotos
  for select to authenticated
  using (kardex_planes_puede_ver() and exists (
    select 1 from kardex_plan_acciones a where a.actividad_id = kardex_actividad_fotos.actividad_id));

drop policy if exists "planes_subir_fotos_vinculadas" on public.kardex_actividad_fotos;
create policy "planes_subir_fotos_vinculadas" on public.kardex_actividad_fotos
  for insert to authenticated
  with check (kardex_planes_puede_editar() and exists (
    select 1 from kardex_plan_acciones a where a.actividad_id = kardex_actividad_fotos.actividad_id));

-- ---------------------------------------------------------------------------
-- Guardar una accion: ahora puede nacer con su actividad
-- ---------------------------------------------------------------------------
-- Cambia la firma (p_con_fotos al final), asi que va drop + create: dejar
-- las dos versiones haria que PostgREST no supiera cual llamar.
drop function if exists public.kardex_accion_guardar(uuid, uuid, text, text, uuid, date, text);

create or replace function public.kardex_accion_guardar(
  p_id uuid default null,
  p_plan_id uuid default null,
  p_descripcion text default null,
  p_responsable text default null,
  p_employee_id uuid default null,
  p_fecha_compromiso date default null,
  p_observacion text default null,
  p_con_fotos boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_desc text := nullif(btrim(coalesce(p_descripcion, '')), '');
  v_correo text := nullif(lower(coalesce(auth.jwt() ->> 'email', '')), '');
  v_id uuid;
  v_actividad uuid;
begin
  if not kardex_planes_puede_editar() then
    raise exception 'Tu cuenta no tiene permiso para registrar acciones'
      using errcode = '42501';
  end if;
  if v_desc is null then
    raise exception 'La accion necesita una descripcion' using errcode = '22023';
  end if;
  if p_fecha_compromiso is null then
    raise exception 'La accion necesita una fecha de compromiso' using errcode = '22023';
  end if;

  if p_id is null then
    if p_plan_id is null then
      raise exception 'La accion tiene que pertenecer a un plan' using errcode = '22023';
    end if;
    insert into kardex_plan_acciones
      (plan_id, descripcion, responsable, employee_id, fecha_compromiso, observacion)
    values
      (p_plan_id, v_desc, nullif(btrim(coalesce(p_responsable, '')), ''),
       p_employee_id, p_fecha_compromiso, nullif(btrim(coalesce(p_observacion, '')), ''))
    returning id into v_id;
  else
    -- Corregir una accion NO mueve su fecha sin dejar rastro: para eso esta
    -- kardex_accion_reprogramar. Aqui la fecha solo se puede corregir
    -- mientras la accion siga pendiente.
    update kardex_plan_acciones set
      descripcion = v_desc,
      responsable = nullif(btrim(coalesce(p_responsable, '')), ''),
      employee_id = p_employee_id,
      fecha_compromiso = case when estado = 'pendiente' then p_fecha_compromiso else fecha_compromiso end,
      observacion = nullif(btrim(coalesce(p_observacion, '')), ''),
      updated_at = now()
    where id = p_id
    returning id into v_id;
    if v_id is null then
      raise exception 'Esa accion no existe' using errcode = '22023';
    end if;
  end if;

  -- La actividad se crea una sola vez: si la accion ya tiene la suya, no se
  -- crea otra. Desenlazar no se ofrece: la galeria es la evidencia.
  if coalesce(p_con_fotos, false) then
    select actividad_id into v_actividad from kardex_plan_acciones where id = v_id;
    if v_actividad is null then
      insert into kardex_actividades (nombre, descripcion, fecha, creado_por_email, creado_por_nombre)
      select a.descripcion, a.observacion, a.fecha_compromiso,
             coalesce(v_correo, 'planes de mejora'), 'Planes de mejora'
        from kardex_plan_acciones a where a.id = v_id
      returning id into v_actividad;
      update kardex_plan_acciones set actividad_id = v_actividad where id = v_id;
    end if;
  end if;

  return v_id;
end;
$$;

revoke all on function public.kardex_accion_guardar(uuid, uuid, text, text, uuid, date, text, boolean)
  from public, anon;
grant execute on function public.kardex_accion_guardar(uuid, uuid, text, text, uuid, date, text, boolean)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Listar las acciones de un plan: con su actividad y sus fotos
-- ---------------------------------------------------------------------------
drop function if exists public.kardex_plan_acciones_listar(uuid);

create or replace function public.kardex_plan_acciones_listar(p_plan_id uuid)
returns table(
  id uuid, plan_id uuid, descripcion text, responsable text, employee_id uuid,
  empleado_nombre text, fecha_compromiso date, fecha_verificacion date,
  evidencia text, evidencia_url text, estado text, veces_reprogramada integer,
  fecha_compromiso_original date, motivo_reprogramacion text, observacion text,
  dias integer, cuenta_en_el_indicador boolean,
  actividad_id uuid, actividad_nombre text, actividad_fecha date, fotos integer
)
language sql
stable
as $$
  select
    a.id, a.plan_id, a.descripcion, a.responsable, a.employee_id,
    e.nombre as empleado_nombre,
    a.fecha_compromiso, a.fecha_verificacion, a.evidencia, a.evidencia_url,
    a.estado, a.veces_reprogramada, a.fecha_compromiso_original,
    a.motivo_reprogramacion, a.observacion,
    (coalesce(a.fecha_verificacion, current_date) - a.fecha_compromiso)::integer as dias,
    (a.estado = 'cumplida'
      and nullif(btrim(coalesce(a.evidencia, '')), '') is not null
      and a.fecha_verificacion <= a.fecha_compromiso) as cuenta_en_el_indicador,
    a.actividad_id,
    act.nombre as actividad_nombre,
    act.fecha as actividad_fecha,
    case when a.actividad_id is null then null
         else (select count(*) from kardex_actividad_fotos f
                where f.actividad_id = a.actividad_id)::integer end as fotos
  from kardex_plan_acciones a
  left join employees e on e.id = a.employee_id
  left join kardex_actividades act on act.id = a.actividad_id
  where a.plan_id = p_plan_id
  order by a.fecha_compromiso, a.descripcion;
$$;

revoke all on function public.kardex_plan_acciones_listar(uuid) from public, anon;
grant execute on function public.kardex_plan_acciones_listar(uuid) to authenticated, service_role;

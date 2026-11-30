-- ============================================================================
-- Kardex / ERP Combuses -- Indicador 6: tiempo de cobertura de vacantes
--
-- QUE PIDE EL DOCUMENTO (Indicadores Mensuales GH CB, indicador 6)
--   Formula: suma de dias calendario entre aprobacion de la requisicion e
--            ingreso efectivo / vacantes cubiertas en el mes.
--   Meta inicial: <= 15 dias. Frecuencia mensual.
--   "Separar conductores, cargos operativos y administrativos. Reportar
--    tambien vacantes abiertas y su antiguedad para que el promedio no
--    oculte demoras."
--
-- POR QUE UNA TABLA NUEVA Y NO DOS COLUMNAS EN "aspirantes"
-- El indicador mide VACANTES, no candidatos, y las dos cosas no se
-- corresponden: una vacante existe desde que se aprueba la requisicion,
-- cuando todavia no hay a quien registrar como aspirante, y puede pasar por
-- varios candidatos antes de cerrarse. Ademas "aspirantes" hoy no es un
-- embudo: sus 78 filas estan TODAS en estado 'Contratado' y se registran el
-- mismo mes de la contratacion, asi que su created_at es la fecha de
-- ingreso, no la de la requisicion. Colgarle las fechas de la vacante
-- habria mezclado el registro de la contratacion con el de la vacante y
-- habria dejado el indicador midiendo cualquier cosa.
--
-- LO QUE ESTE INDICADOR NO VA A DECIR
--   * Solo cuenta las vacantes que alguien registre aqui. Una vacante que
--     se cubre sin pasar por esta tabla no entra al promedio ni aparece
--     como demora: el indicador mide el proceso registrado, no la realidad
--     completa. La pantalla lo advierte.
--   * No se puede reconstruir hacia atras. De las 78 contrataciones que ya
--     estan en el sistema no se sabe cuando se aprobo la requisicion, y no
--     se va a adivinar. Para los meses de agosto a noviembre de 2026 el
--     tablero sigue mostrando lo que Gestion Humana reporto a mano (ver
--     sql/gh_mediciones_reportadas_2026-11-29.sql); el valor medido lo
--     reemplaza solo cuando haya vacantes cerradas de verdad en el mes.
--   * El promedio de un mes con una sola vacante cubierta es esa vacante.
--     Por eso la lectura devuelve tambien el conteo.
--
-- Seguro de re-ejecutar.
-- ============================================================================

create table if not exists public.kardex_vacantes (
  id uuid primary key default gen_random_uuid(),

  cargo text not null,
  area text,

  -- Los tres ambitos que el documento manda separar. Se guarda explicito y
  -- no se deduce al leer: el cargo es texto libre y un clasificador que
  -- adivine mal archivaria la vacante en el ambito equivocado sin que nadie
  -- se diera cuenta. La pantalla lo propone, la persona lo confirma.
  ambito text not null
    check (ambito in ('conductores', 'operativos', 'administrativos')),

  -- Arranca el reloj. Es la fecha de la APROBACION de la requisicion, no la
  -- de la solicitud ni la del aviso de la vacante.
  fecha_aprobacion date not null,

  -- Para el reloj: el ingreso efectivo de la persona. Null mientras la
  -- vacante siga abierta.
  fecha_cobertura date,

  -- Quien la cubrio, si quedo registrado como aspirante. Opcional: el
  -- indicador no depende de este vinculo.
  aspirante_id uuid references public.aspirantes(id) on delete set null,

  -- 'anulada' es una vacante que se cerro sin cubrirse (se cayo la
  -- requisicion, se cubrio con un traslado interno). No entra al promedio
  -- ni sigue contando como demora abierta.
  estado text not null default 'abierta'
    check (estado in ('abierta', 'cubierta', 'anulada')),
  motivo_anulacion text,

  observaciones text,

  registrado_por_email text,
  cerrado_por_email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint kardex_vacantes_cargo_no_vacio
    check (btrim(cargo) <> ''),

  -- Una vacante cubierta tiene fecha de cobertura, y una que no esta
  -- cubierta no la tiene. Si no, el promedio del mes se calcularia sobre
  -- filas que no cerraron.
  constraint kardex_vacantes_cubierta_con_fecha check (
    (estado = 'cubierta' and fecha_cobertura is not null)
    or (estado <> 'cubierta' and fecha_cobertura is null)),

  -- Nadie entra antes de que se apruebe la requisicion. Sin esto el
  -- promedio podria salir en negativo por un dedazo en la fecha.
  constraint kardex_vacantes_cobertura_no_antes check (
    fecha_cobertura is null or fecha_cobertura >= fecha_aprobacion),

  -- Anular sin decir por que deja la vacante fuera del indicador sin dejar
  -- rastro de la razon.
  constraint kardex_vacantes_anulada_con_motivo check (
    estado <> 'anulada'
    or nullif(btrim(coalesce(motivo_anulacion, '')), '') is not null)
);

create index if not exists idx_kardex_vacantes_abiertas
  on public.kardex_vacantes (estado, fecha_aprobacion);

create index if not exists idx_kardex_vacantes_cobertura
  on public.kardex_vacantes (fecha_cobertura desc)
  where estado = 'cubierta';

comment on table public.kardex_vacantes is
  'Vacantes autorizadas: arranca el reloj la aprobacion de la requisicion y lo para el ingreso efectivo. Es la fuente del indicador 6 de Gestion Humana.';
comment on column public.kardex_vacantes.fecha_aprobacion is
  'Fecha de APROBACION de la requisicion, no de la solicitud. Es el dia 0 del indicador.';
comment on column public.kardex_vacantes.estado is
  'abierta = sin cubrir. cubierta = entro la persona. anulada = se cerro sin cubrirse, no entra al promedio.';

-- ---------------------------------------------------------------------------
-- Ambito sugerido a partir del cargo
-- ---------------------------------------------------------------------------
-- Solo PROPONE: lo que se guarda es lo que confirme la persona. Se mira el
-- cargo primero y el area despues, porque en los datos reales el area viene
-- rellena con cargos la mitad de las veces ('GESTOR DE MOVILIDAD',
-- 'AUXILIAR CONTABLE') y solo a veces con un area de verdad.
create or replace function kardex_vacante_ambito_sugerido(
  p_cargo text, p_area text default null)
returns text
language sql
immutable
as $$
  with t as (
    select translate(upper(btrim(coalesce(p_cargo, '') || ' ' || coalesce(p_area, ''))),
                     'ÁÉÍÓÚÜÑ', 'AEIOUUN') as s
  )
  select case
    when (select s from t) like '%CONDUCTOR%' then 'conductores'
    when (select s from t) ~ ('ADMINISTRATIV|CONTABLE|CONTABILIDAD|TECNOLOG|SISTEMAS|'
                              || 'TALENTO|GESTION HUMANA|NOMINA|TESORER|JURIDIC|'
                              || 'COMUNICACION|COMPRA|FACTURAC|ARCHIVO|RECEPCION|'
                              || 'CARTERA|SECRETARI')
      then 'administrativos'
    else 'operativos'
  end;
$$;

revoke all on function kardex_vacante_ambito_sugerido(text, text) from public, anon;
grant execute on function kardex_vacante_ambito_sugerido(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Quien ve y quien escribe
-- ---------------------------------------------------------------------------
-- NO se usa kardex_es_gestion_humana(): esa funcion es
-- `kardex_is_authorized() or kardex_mi_grupo() = 'GESTION HUMANA'`, y
-- kardex_is_authorized() da true para CUALQUIER cuenta de la tabla de
-- autorizados, incluidas las de rol viewer. Se pide el rol admin explicito,
-- el grupo, o el permiso del modulo.
--
-- Ver: el modulo de seleccion (donde se administran) o el de indicadores
-- (donde se leen), porque quien ve el tablero tiene que poder abrir el
-- detalle del indicador 6.
create or replace function kardex_vacantes_puede_ver()
returns boolean language sql stable as $$
  select coalesce(
    kardex_mi_rol_autorizado() = 'admin'
    or kardex_mi_grupo() = 'GESTION HUMANA'
    or kardex_tiene_permiso('aspirantes', 'ver')
    or kardex_tiene_permiso('personal-rotacion', 'ver'),
    false);
$$;

-- Escribir: solo desde seleccion. Quien unicamente consulta el tablero no
-- tiene por que mover las fechas que alimentan el indicador.
create or replace function kardex_vacantes_puede_editar()
returns boolean language sql stable as $$
  select coalesce(
    kardex_mi_rol_autorizado() = 'admin'
    or kardex_mi_grupo() = 'GESTION HUMANA'
    or kardex_tiene_permiso('aspirantes', 'agregar')
    or kardex_tiene_permiso('aspirantes', 'editar'),
    false);
$$;

create or replace function kardex_vacantes_puede_borrar()
returns boolean language sql stable as $$
  select coalesce(
    kardex_mi_rol_autorizado() = 'admin'
    or kardex_mi_grupo() = 'GESTION HUMANA'
    or kardex_tiene_permiso('aspirantes', 'borrar'),
    false);
$$;

revoke all on function kardex_vacantes_puede_ver() from public, anon;
revoke all on function kardex_vacantes_puede_editar() from public, anon;
revoke all on function kardex_vacantes_puede_borrar() from public, anon;
grant execute on function kardex_vacantes_puede_ver() to authenticated;
grant execute on function kardex_vacantes_puede_editar() to authenticated;
grant execute on function kardex_vacantes_puede_borrar() to authenticated;

alter table public.kardex_vacantes enable row level security;

drop policy if exists kardex_vacantes_sel on public.kardex_vacantes;
create policy kardex_vacantes_sel on public.kardex_vacantes
  for select to authenticated using (kardex_vacantes_puede_ver());

drop policy if exists kardex_vacantes_ins on public.kardex_vacantes;
create policy kardex_vacantes_ins on public.kardex_vacantes
  for insert to authenticated with check (kardex_vacantes_puede_editar());

drop policy if exists kardex_vacantes_upd on public.kardex_vacantes;
create policy kardex_vacantes_upd on public.kardex_vacantes
  for update to authenticated
  using (kardex_vacantes_puede_editar())
  with check (kardex_vacantes_puede_editar());

drop policy if exists kardex_vacantes_del on public.kardex_vacantes;
create policy kardex_vacantes_del on public.kardex_vacantes
  for delete to authenticated using (kardex_vacantes_puede_borrar());

revoke all on table public.kardex_vacantes from public, anon;
grant select, insert, update, delete on public.kardex_vacantes to authenticated;

-- ---------------------------------------------------------------------------
-- Registrar o corregir una vacante
-- ---------------------------------------------------------------------------
-- Va por funcion y no por insert directo para que el correo de quien la
-- registro lo ponga el SERVIDOR con la sesion: la fecha de aprobacion es el
-- dia 0 de un indicador que va a Gerencia, y tiene que poder responder
-- "quien puso esta fecha".
create or replace function kardex_vacante_guardar(
  p_id uuid default null,
  p_cargo text default null,
  p_area text default null,
  p_ambito text default null,
  p_fecha_aprobacion date default null,
  p_observaciones text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_correo text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_cargo text := nullif(btrim(coalesce(p_cargo, '')), '');
  v_ambito text := nullif(btrim(lower(coalesce(p_ambito, ''))), '');
  v_id uuid;
begin
  if not kardex_vacantes_puede_editar() then
    raise exception 'Tu cuenta no tiene permiso para registrar vacantes'
      using errcode = '42501';
  end if;

  if v_cargo is null then
    raise exception 'La vacante necesita el cargo' using errcode = '22023';
  end if;

  if p_fecha_aprobacion is null then
    raise exception 'La vacante necesita la fecha de aprobacion de la requisicion'
      using errcode = '22023';
  end if;

  -- Una requisicion aprobada en el futuro no existe todavia; seria un dia 0
  -- que corre hacia atras.
  if p_fecha_aprobacion > current_date then
    raise exception 'Esa fecha de aprobacion todavia no llega' using errcode = '22023';
  end if;

  if v_ambito is null then
    v_ambito := kardex_vacante_ambito_sugerido(v_cargo, p_area);
  end if;

  if p_id is null then
    insert into kardex_vacantes
      (cargo, area, ambito, fecha_aprobacion, observaciones, registrado_por_email)
    values
      (v_cargo, nullif(btrim(coalesce(p_area, '')), ''), v_ambito,
       p_fecha_aprobacion, nullif(btrim(coalesce(p_observaciones, '')), ''), v_correo)
    returning id into v_id;
  else
    -- Se permite corregir cargo, area, ambito y fecha incluso con la vacante
    -- ya cubierta: un dedazo en el dia 0 es justo lo que hay que poder
    -- arreglar. El estado no se toca aqui.
    update kardex_vacantes set
      cargo = v_cargo,
      area = nullif(btrim(coalesce(p_area, '')), ''),
      ambito = v_ambito,
      fecha_aprobacion = p_fecha_aprobacion,
      observaciones = nullif(btrim(coalesce(p_observaciones, '')), ''),
      updated_at = now()
    where id = p_id
    returning id into v_id;

    if v_id is null then
      raise exception 'Esa vacante no existe' using errcode = '22023';
    end if;
  end if;

  return v_id;
end;
$$;

revoke all on function kardex_vacante_guardar(uuid, text, text, text, date, text)
  from public, anon;
grant execute on function kardex_vacante_guardar(uuid, text, text, text, date, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Cubrir, anular o reabrir
-- ---------------------------------------------------------------------------
create or replace function kardex_vacante_cambiar_estado(
  p_id uuid,
  p_estado text,
  p_fecha_cobertura date default null,
  p_aspirante_id uuid default null,
  p_motivo text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_correo text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_estado text := nullif(btrim(lower(coalesce(p_estado, ''))), '');
  v_aprobacion date;
begin
  if not kardex_vacantes_puede_editar() then
    raise exception 'Tu cuenta no tiene permiso para mover vacantes'
      using errcode = '42501';
  end if;

  select fecha_aprobacion into v_aprobacion from kardex_vacantes where id = p_id;
  if v_aprobacion is null then
    raise exception 'Esa vacante no existe' using errcode = '22023';
  end if;

  if v_estado = 'cubierta' then
    if p_fecha_cobertura is null then
      raise exception 'Para cerrar la vacante falta la fecha de ingreso efectivo'
        using errcode = '22023';
    end if;
    -- Un ingreso que todavia no ocurrio no cierra la vacante: el mes se
    -- reportaria con un dia que nadie trabajo.
    if p_fecha_cobertura > current_date then
      raise exception 'Ese ingreso todavia no llega' using errcode = '22023';
    end if;
    if p_fecha_cobertura < v_aprobacion then
      raise exception 'El ingreso no puede ser anterior a la aprobacion de la requisicion'
        using errcode = '22023';
    end if;

    update kardex_vacantes set
      estado = 'cubierta',
      fecha_cobertura = p_fecha_cobertura,
      aspirante_id = p_aspirante_id,
      motivo_anulacion = null,
      observaciones = coalesce(nullif(btrim(coalesce(p_motivo, '')), ''), observaciones),
      cerrado_por_email = v_correo,
      updated_at = now()
    where id = p_id;

  elsif v_estado = 'anulada' then
    if nullif(btrim(coalesce(p_motivo, '')), '') is null then
      raise exception 'Para anular la vacante hay que decir por que'
        using errcode = '22023';
    end if;

    update kardex_vacantes set
      estado = 'anulada',
      fecha_cobertura = null,
      aspirante_id = null,
      motivo_anulacion = btrim(p_motivo),
      cerrado_por_email = v_correo,
      updated_at = now()
    where id = p_id;

  elsif v_estado = 'abierta' then
    update kardex_vacantes set
      estado = 'abierta',
      fecha_cobertura = null,
      aspirante_id = null,
      motivo_anulacion = null,
      cerrado_por_email = null,
      updated_at = now()
    where id = p_id;

  else
    raise exception 'Estado de vacante desconocido: %', coalesce(v_estado, '(vacio)')
      using errcode = '22023';
  end if;
end;
$$;

revoke all on function kardex_vacante_cambiar_estado(uuid, text, date, uuid, text)
  from public, anon;
grant execute on function kardex_vacante_cambiar_estado(uuid, text, date, uuid, text)
  to authenticated;

create or replace function kardex_vacante_eliminar(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not kardex_vacantes_puede_borrar() then
    raise exception 'Tu cuenta no tiene permiso para borrar vacantes'
      using errcode = '42501';
  end if;
  delete from kardex_vacantes where id = p_id;
end;
$$;

revoke all on function kardex_vacante_eliminar(uuid) from public, anon;
grant execute on function kardex_vacante_eliminar(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- El indicador: promedio de dias por mes y por ambito
-- ---------------------------------------------------------------------------
-- Devuelve una fila por (mes, ambito) y ademas una fila 'total' por mes, que
-- es la que va al tablero de Gerencia. El conteo viaja al lado del promedio
-- a proposito: "8 dias" con una sola vacante cubierta y "8 dias" con doce no
-- son el mismo dato, y el documento pide que el promedio no oculte nada.
--
-- security invoker: respeta el RLS de la tabla, asi que solo ve numeros
-- quien puede ver las vacantes.
create or replace function kardex_gh_indicador_cobertura(p_meses integer default 12)
returns table (
  mes date,
  ambito text,
  cubiertas integer,
  dias_suma integer,
  promedio numeric,
  mes_en_curso boolean
)
language sql
stable
as $$
  select
    g.mes,
    coalesce(g.ambito, 'total') as ambito,
    g.cubiertas,
    g.dias_suma,
    round(g.dias_suma::numeric / g.cubiertas, 1) as promedio,
    g.mes = date_trunc('month', current_date)::date as mes_en_curso
  from (
    select
      date_trunc('month', v.fecha_cobertura)::date as mes,
      v.ambito,
      count(*)::integer as cubiertas,
      sum(v.fecha_cobertura - v.fecha_aprobacion)::integer as dias_suma
    from kardex_vacantes v
    where v.estado = 'cubierta'
      and v.fecha_cobertura >= (date_trunc('month', current_date)
            - make_interval(months => greatest(coalesce(p_meses, 12), 1) - 1))::date
    group by grouping sets (
      (date_trunc('month', v.fecha_cobertura)::date, v.ambito),
      (date_trunc('month', v.fecha_cobertura)::date)
    )
  ) g
  order by g.mes desc, coalesce(g.ambito, 'total');
$$;

revoke all on function kardex_gh_indicador_cobertura(integer) from public, anon;
grant execute on function kardex_gh_indicador_cobertura(integer) to authenticated;

-- ---------------------------------------------------------------------------
-- La lista: lo abierto con su antiguedad, y lo cerrado reciente
-- ---------------------------------------------------------------------------
-- "dias" es lo que lleva corriendo el reloj: hasta hoy si sigue abierta,
-- hasta el ingreso si ya se cubrio. Es la antiguedad que pide el documento.
create or replace function kardex_vacantes_listar(
  p_meses integer default 6,
  p_incluir_cerradas boolean default true
)
returns table (
  id uuid,
  cargo text,
  area text,
  ambito text,
  fecha_aprobacion date,
  fecha_cobertura date,
  estado text,
  motivo_anulacion text,
  observaciones text,
  aspirante_id uuid,
  aspirante_nombre text,
  dias integer,
  registrado_por_email text,
  created_at timestamptz
)
language sql
stable
as $$
  select
    v.id, v.cargo, v.area, v.ambito,
    v.fecha_aprobacion, v.fecha_cobertura, v.estado,
    v.motivo_anulacion, v.observaciones,
    v.aspirante_id, a.nombre as aspirante_nombre,
    (coalesce(v.fecha_cobertura, current_date) - v.fecha_aprobacion)::integer as dias,
    v.registrado_por_email, v.created_at
  from kardex_vacantes v
  left join aspirantes a on a.id = v.aspirante_id
  where v.estado = 'abierta'
     or (coalesce(p_incluir_cerradas, true)
         and coalesce(v.fecha_cobertura, v.updated_at::date)
             >= (date_trunc('month', current_date)
                 - make_interval(months => greatest(coalesce(p_meses, 6), 1) - 1))::date)
  order by
    case v.estado when 'abierta' then 0 when 'cubierta' then 1 else 2 end,
    (coalesce(v.fecha_cobertura, current_date) - v.fecha_aprobacion) desc,
    v.fecha_aprobacion desc;
$$;

revoke all on function kardex_vacantes_listar(integer, boolean) from public, anon;
grant execute on function kardex_vacantes_listar(integer, boolean) to authenticated;

-- ============================================================================
-- Kardex / ERP Combuses -- Mediciones reportadas a mano de los indicadores
-- mensuales de Gestion Humana
--
-- QUE RESUELVE
-- De los 10 indicadores del documento "Indicadores Mensuales GH CB", hoy
-- cuatro no tienen de donde salir solos: 3 evaluaciones de desempeño,
-- 5 planes de mejora, 6 cobertura de vacantes y 7 capacitacion. Mientras no
-- exista la pantalla que capture cada evento, Gestion Humana SI sabe el
-- numero -- lo lleva por fuera. Esta tabla es donde lo pone, para que el
-- tablero de Gerencia deje de salir con la celda vacia.
--
-- NO ES UN PARCHE QUE TAPA EL HUECO
-- Cada fila dice de donde salio el numero. Cuando el ERP empiece a medir un
-- indicador de verdad, el valor medido MANDA sobre el reportado: la funcion
-- de lectura devuelve los dos y marca cual es cual. Asi el reportado no
-- "pisa" la medicion real ni se queda escondido como si fuera una.
--
-- POR QUE HAY MINIMO Y MAXIMO Y NO UN SOLO NUMERO
-- Gestion Humana reporto la cobertura de vacantes como RANGO: "agosto entre
-- 4 y 5 dias", "meses anteriores entre 15 y 25". Un rango no es un promedio.
-- Guardarlo como 4,5 inventa una precision que nadie midio, y despues nadie
-- se acuerda de que era aproximado. Por eso caben las dos formas:
--
--   * numerador / denominador  -> para los que son "12 de 15 en plazo".
--   * valor_min / valor_max    -> para los que vienen como rango.
--
-- El tablero muestra "3 a 5 dias" cuando es rango, y usa el punto medio solo
-- para la variacion, marcandola como aproximada.
--
-- Seguro de re-ejecutar.
-- ============================================================================

create table if not exists public.kardex_gh_mediciones (
  id uuid primary key default gen_random_uuid(),

  -- 1..10, el mismo numero del documento. No es llave foranea a
  -- kardex_ig_indicadores a proposito: ese catalogo es del SG-SST y del
  -- PESV, con su propio CHECK de sistema, y mezclarlos obligaria a tocarlo.
  indicador smallint not null check (indicador between 1 and 10),

  -- Siempre el dia 1: la medicion es del mes, no de un dia.
  mes date not null,

  -- Forma A: el conteo. El porcentaje lo calcula la lectura, no se digita.
  numerador numeric,
  denominador numeric,

  -- Forma B: el rango. valor_min = valor_max cuando es un solo numero.
  valor_min numeric,
  valor_max numeric,

  unidad text not null default 'porcentaje'
    check (unidad in ('porcentaje', 'dias', 'numero')),

  -- 'reportado': Gestion Humana lo tiene contado por fuera.
  -- 'estimado' : es un recuerdo o un rango grueso, no una cuenta.
  origen text not null default 'reportado'
    check (origen in ('reportado', 'estimado')),

  observacion text,

  registrado_por_email text,
  registrado_por_nombre text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- Un indicador tiene UNA medicion por mes. Si llega otra, corrige la que
  -- habia (ver el upsert), no se acumulan dos versiones del mismo mes.
  constraint kardex_gh_mediciones_unica unique (indicador, mes),

  constraint kardex_gh_mediciones_mes_dia1 check (mes = date_trunc('month', mes)::date),

  -- Tiene que venir de alguna de las dos formas, no de ninguna.
  constraint kardex_gh_mediciones_algun_dato check (
    (numerador is not null and denominador is not null)
    or (valor_min is not null and valor_max is not null)),

  -- Un denominador en cero no es "0%": es que no habia nada que medir, y eso
  -- se registra no poniendo la fila.
  constraint kardex_gh_mediciones_den_positivo check (
    denominador is null or denominador > 0),
  constraint kardex_gh_mediciones_num_cabe check (
    numerador is null or (numerador >= 0 and numerador <= denominador)),
  constraint kardex_gh_mediciones_rango_ordenado check (
    valor_min is null or valor_max is null or valor_min <= valor_max),
  constraint kardex_gh_mediciones_rango_no_negativo check (
    valor_min is null or valor_min >= 0)
);

create index if not exists idx_kardex_gh_mediciones_mes
  on public.kardex_gh_mediciones (mes desc, indicador);

comment on table public.kardex_gh_mediciones is
  'Mediciones que Gestion Humana reporta a mano para los indicadores mensuales que el ERP todavia no calcula solo. El valor medido por el sistema manda sobre estos.';
comment on column public.kardex_gh_mediciones.origen is
  'reportado = contado por fuera del ERP. estimado = rango o recuerdo, sin cuenta detras.';

-- ---------------------------------------------------------------------------
-- Quien ve y quien escribe
-- ---------------------------------------------------------------------------
-- NO se usa kardex_es_gestion_humana(): esa funcion deja entrar a cualquier
-- cuenta autorizada, viewer incluido (ver sql/contratos_laborales_2026-10-22
-- y sql/procesos_disc_guardian_2026-11-23). Se pide el rol admin explicito,
-- el grupo, o el permiso del modulo donde vive el tablero.
create or replace function kardex_gh_mediciones_puede_ver()
returns boolean language sql stable as $$
  select coalesce(
    kardex_mi_rol_autorizado() = 'admin'
    or kardex_mi_grupo() = 'GESTION HUMANA'
    or kardex_tiene_permiso('personal-rotacion', 'ver'),
    false);
$$;

create or replace function kardex_gh_mediciones_puede_editar()
returns boolean language sql stable as $$
  select coalesce(
    kardex_mi_rol_autorizado() = 'admin'
    or kardex_mi_grupo() = 'GESTION HUMANA'
    or kardex_tiene_permiso('personal-rotacion', 'agregar')
    or kardex_tiene_permiso('personal-rotacion', 'editar'),
    false);
$$;

revoke all on function kardex_gh_mediciones_puede_ver() from public, anon;
revoke all on function kardex_gh_mediciones_puede_editar() from public, anon;
grant execute on function kardex_gh_mediciones_puede_ver() to authenticated;
grant execute on function kardex_gh_mediciones_puede_editar() to authenticated;

alter table public.kardex_gh_mediciones enable row level security;

drop policy if exists kardex_gh_mediciones_sel on public.kardex_gh_mediciones;
create policy kardex_gh_mediciones_sel on public.kardex_gh_mediciones
  for select to authenticated using (kardex_gh_mediciones_puede_ver());

drop policy if exists kardex_gh_mediciones_ins on public.kardex_gh_mediciones;
create policy kardex_gh_mediciones_ins on public.kardex_gh_mediciones
  for insert to authenticated with check (kardex_gh_mediciones_puede_editar());

drop policy if exists kardex_gh_mediciones_upd on public.kardex_gh_mediciones;
create policy kardex_gh_mediciones_upd on public.kardex_gh_mediciones
  for update to authenticated
  using (kardex_gh_mediciones_puede_editar())
  with check (kardex_gh_mediciones_puede_editar());

drop policy if exists kardex_gh_mediciones_del on public.kardex_gh_mediciones;
create policy kardex_gh_mediciones_del on public.kardex_gh_mediciones
  for delete to authenticated using (kardex_gh_mediciones_puede_editar());

revoke all on table public.kardex_gh_mediciones from public, anon;
grant select, insert, update, delete on public.kardex_gh_mediciones to authenticated;

-- ---------------------------------------------------------------------------
-- Guardar una medicion
-- ---------------------------------------------------------------------------
-- Va por funcion y no por upsert directo para que el correo de quien la
-- registro lo ponga el SERVIDOR con la sesion: un numero que va a un informe
-- de Gerencia tiene que poder responder "quien lo puso".
create or replace function kardex_gh_medicion_guardar(
  p_indicador smallint,
  p_mes date,
  p_numerador numeric default null,
  p_denominador numeric default null,
  p_valor_min numeric default null,
  p_valor_max numeric default null,
  p_unidad text default 'porcentaje',
  p_origen text default 'reportado',
  p_observacion text default null,
  p_nombre text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_correo text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_id uuid;
  v_mes date := date_trunc('month', p_mes)::date;
begin
  if not kardex_gh_mediciones_puede_editar() then
    raise exception 'Tu cuenta no tiene permiso para registrar mediciones de indicadores'
      using errcode = '42501';
  end if;

  -- Un mes que todavia no termina no se puede reportar: el numero cambiaria
  -- despues y el informe ya habria salido con el anterior.
  if v_mes > date_trunc('month', current_date)::date then
    raise exception 'Ese mes todavia no llega' using errcode = '22023';
  end if;

  insert into kardex_gh_mediciones as m
    (indicador, mes, numerador, denominador, valor_min, valor_max,
     unidad, origen, observacion, registrado_por_email, registrado_por_nombre)
  values
    (p_indicador, v_mes, p_numerador, p_denominador, p_valor_min, p_valor_max,
     coalesce(p_unidad, 'porcentaje'), coalesce(p_origen, 'reportado'),
     nullif(btrim(coalesce(p_observacion, '')), ''), v_correo,
     nullif(btrim(coalesce(p_nombre, '')), ''))
  on conflict (indicador, mes) do update set
    numerador = excluded.numerador,
    denominador = excluded.denominador,
    valor_min = excluded.valor_min,
    valor_max = excluded.valor_max,
    unidad = excluded.unidad,
    origen = excluded.origen,
    observacion = excluded.observacion,
    registrado_por_email = excluded.registrado_por_email,
    registrado_por_nombre = excluded.registrado_por_nombre,
    updated_at = now()
  returning m.id into v_id;

  return v_id;
end;
$$;

revoke all on function kardex_gh_medicion_guardar(smallint, date, numeric, numeric,
  numeric, numeric, text, text, text, text) from public, anon;
grant execute on function kardex_gh_medicion_guardar(smallint, date, numeric, numeric,
  numeric, numeric, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Lo que lee el tablero
-- ---------------------------------------------------------------------------
-- Devuelve las mediciones reportadas de los ultimos p_meses, con el valor ya
-- resuelto y con "es_rango" para que la pantalla sepa si tiene que mostrar
-- "3 a 5 dias" en vez de "4 dias".
create or replace function kardex_gh_mediciones_listar(p_meses integer default 18)
returns table (
  indicador smallint,
  mes date,
  valor numeric,
  valor_min numeric,
  valor_max numeric,
  es_rango boolean,
  unidad text,
  origen text,
  observacion text
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not kardex_gh_mediciones_puede_ver() then
    raise exception 'Tu cuenta no tiene permiso para ver los indicadores'
      using errcode = '42501';
  end if;

  return query
  select
    m.indicador,
    m.mes,
    -- El valor unico: el porcentaje cuando hay conteo, y el punto medio
    -- cuando es rango. El punto medio es para poder comparar meses, NO para
    -- mostrarlo como si alguien lo hubiera medido: por eso va es_rango.
    case
      when m.numerador is not null and m.denominador is not null
        then round(100.0 * m.numerador / m.denominador, 1)
      else round((m.valor_min + m.valor_max) / 2.0, 1)
    end,
    m.valor_min,
    m.valor_max,
    (m.valor_min is not null and m.valor_max is not null and m.valor_min <> m.valor_max),
    m.unidad,
    m.origen,
    m.observacion
  from kardex_gh_mediciones m
  where m.mes >= (date_trunc('month', current_date)
                  - make_interval(months => greatest(coalesce(p_meses, 18), 1) - 1))::date
  order by m.mes desc, m.indicador;
end;
$$;

revoke all on function kardex_gh_mediciones_listar(integer) from public, anon;
grant execute on function kardex_gh_mediciones_listar(integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Para comprobar que quedo:
--
--   select * from kardex_gh_mediciones_listar(18);
-- ---------------------------------------------------------------------------

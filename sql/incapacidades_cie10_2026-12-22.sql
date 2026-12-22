-- ============================================================================
-- Kardex de Dotación -- Combuses SA
-- Incapacidades: Nómina registra, SST pone el diagnóstico con la CIE-10.
--
-- EL REPARTO
-- ----------
-- Nómina registra la incapacidad: la persona, el tipo (EG / AT / EL) y las
-- fechas. Nada más. SST completa después el diagnóstico, y lo escoge de la
-- CIE-10 oficial en vez de escribirlo: el código y el nombre del diagnóstico
-- salen del catálogo, no de lo que alguien teclee.
--
-- Por qué el catálogo y no texto libre: en el histórico (553 filas del sheet)
-- el diagnóstico se escribía a mano, y el mismo código aparece con nombres
-- distintos. Agrupar por diagnóstico -- lo que SST necesita para ver de qué se
-- incapacita la gente -- solo funciona si el nombre es siempre el mismo.
--
-- EL CATÁLOGO
-- -----------
-- Es la tabla de referencia «CIE10» del Ministerio de Salud (SISPRO), la misma
-- que usan las EPS en el certificado y en los RIPS. Códigos de 4 caracteres sin
-- punto; los de 3 se completan con X (R51X = cefalea). Es el mismo formato que
-- ya tiene el histórico.
--
-- Los datos NO van en este archivo: los baja de SISPRO scripts/cargar_cie10.py
-- y los deja en sql/import_cie10.sql. Así, cuando el Ministerio actualice la
-- tabla, se vuelve a correr el script y listo.
--
-- QUIÉN VE EL DIAGNÓSTICO
-- -----------------------
-- No cambia: admin o grupo GESTION HUMANA (kardex_puede_ver_diagnostico()). La
-- coordinación de SST está en ese grupo. Nómina, si su cuenta no es de ese
-- grupo, registra sin ver el diagnóstico de nadie -- y eso es lo que se busca.
-- Lo único que se le muestra a todos es si el diagnóstico YA ESTÁ PUESTO o
-- falta, que no dice nada de la salud de la persona.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. El catálogo
-- ---------------------------------------------------------------------------
create table if not exists kardex_cie10 (
  codigo            text primary key check (codigo ~ '^[A-Z][0-9]{2}[0-9X]$'),
  nombre            text not null,
  categoria_codigo  text,
  categoria         text,
  capitulo          text,
  -- A = aplica a los dos, F = solo mujeres, M = solo hombres. Es del catálogo
  -- del Ministerio; aquí solo se muestra, no se valida contra el empleado.
  sexo              text check (sexo in ('A', 'F', 'M')),
  -- Fecha de actualización que trae SISPRO para la tabla.
  fuente_actualizada date,
  cargado_en        timestamptz not null default now()
);

-- Sin policies: la única forma de leerlo es kardex_cie10_buscar(). No es un
-- dato sensible (es público), pero tampoco hay por qué abrir una tabla más al
-- API de un proyecto que comparten varias aplicaciones.
alter table kardex_cie10 enable row level security;
revoke all on table kardex_cie10 from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Normalizar un código
-- ---------------------------------------------------------------------------
-- Devuelve el código tal como está en el catálogo, o null si no existe.
-- Acepta lo que la gente escribe de verdad: «m54.5», «M54 5», «r51» (que en el
-- catálogo es R51X).
create or replace function kardex_cie10_normalizar(p_codigo text)
returns text
language sql stable security definer set search_path = public
as $$
  with c as (
    select regexp_replace(upper(coalesce(p_codigo, '')), '[^A-Z0-9]', '', 'g') as v
  )
  select coalesce(
    (select k.codigo from kardex_cie10 k, c where k.codigo = c.v),
    (select k.codigo from kardex_cie10 k, c where length(c.v) = 3 and k.codigo = c.v || 'X')
  );
$$;

revoke all on function kardex_cie10_normalizar(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Buscar en el catálogo
-- ---------------------------------------------------------------------------
-- Por código («M54», «m545») o por palabras («lumbago ciatica»). Las palabras
-- se buscan todas, en cualquier orden, sin importar tildes ni mayúsculas: el
-- catálogo del Ministerio viene en mayúsculas y casi sin tildes, y la gente
-- escribe «ciática».
create or replace function kardex_cie10_buscar(p_q text, p_limite integer default 30)
returns table (codigo text, nombre text, categoria text, capitulo text, sexo text)
language plpgsql stable security definer set search_path = public
as $$
declare
  v_q       text := translate(upper(trim(coalesce(p_q, ''))), 'ÁÉÍÓÚÜÑ', 'AEIOUUN');
  v_cod     text;
  v_palabras text[];
begin
  if not kardex_puede_ver_diagnostico() then
    raise exception 'Tu cuenta no puede poner diagnósticos.' using errcode = '42501';
  end if;
  if length(v_q) < 2 then
    return;
  end if;

  v_cod := regexp_replace(v_q, '[^A-Z0-9]', '', 'g');
  if v_cod !~ '^[A-Z][0-9]{0,2}[0-9X]?$' then
    v_cod := null;
  end if;
  v_palabras := array(
    select w from regexp_split_to_table(v_q, '[^A-Z0-9]+') w where length(w) >= 2);

  return query
  select k.codigo, k.nombre, k.categoria, k.capitulo, k.sexo
  from kardex_cie10 k
  where (v_cod is not null and k.codigo like v_cod || '%')
     or (cardinality(v_palabras) > 0 and not exists (
           select 1 from unnest(v_palabras) w
           where translate(k.nombre || ' ' || coalesce(k.categoria, ''), 'ÁÉÍÓÚÜÑ', 'AEIOUUN')
                 not like '%' || w || '%'))
  -- Primero el código exacto, luego los que empiezan por él, luego el
  -- diagnóstico que se llama EXACTAMENTE como lo escrito («cefalea» = R51X,
  -- no las doce cefaleas específicas del G44), luego los que empiezan por la
  -- primera palabra. Dentro de cada grupo, el nombre más corto primero: suele
  -- ser el general, que es el que más trae el certificado.
  order by
    case
      when v_cod is not null and k.codigo = v_cod then 0
      when v_cod is not null and k.codigo like v_cod || '%' then 1
      when translate(k.nombre, 'ÁÉÍÓÚÜÑ', 'AEIOUUN') = regexp_replace(v_q, '\s+', ' ', 'g') then 2
      when cardinality(v_palabras) > 0
           and translate(k.nombre, 'ÁÉÍÓÚÜÑ', 'AEIOUUN') like v_palabras[1] || '%' then 3
      else 4
    end,
    length(k.nombre),
    k.codigo
  limit least(greatest(coalesce(p_limite, 30), 1), 100);
end;
$$;

revoke all on function kardex_cie10_buscar(text, integer) from public, anon;
grant execute on function kardex_cie10_buscar(text, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Quién puso el diagnóstico y cuándo
-- ---------------------------------------------------------------------------
-- Aparte de creado_por / actualizado_por: Nómina registra y SST diagnostica,
-- y son dos personas distintas en dos momentos distintos.
alter table kardex_incapacidades add column if not exists diagnostico_por text;
alter table kardex_incapacidades add column if not exists diagnostico_en timestamptz;

-- ---------------------------------------------------------------------------
-- 5. Poner (o cambiar, o quitar) el diagnóstico
-- ---------------------------------------------------------------------------
-- Lo que hace SST. Toca SOLO el diagnóstico: quien diagnostica no tiene por
-- qué poder mover las fechas que puso Nómina, y así tampoco puede moverlas
-- sin querer.
create or replace function kardex_incapacidad_diagnostico(p_id bigint, p_codigo text)
returns jsonb
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_quien  text := coalesce(auth.jwt()->>'email', 'desconocido');
  v_cod    text;
  v_nombre text;
begin
  if not kardex_puede_ver_diagnostico() then
    raise exception 'Tu cuenta no puede poner diagnósticos. Lo hace SST o Gestión Humana.'
      using errcode = '42501';
  end if;
  perform 1 from kardex_incapacidades where id = p_id;
  if not found then
    raise exception 'Esa incapacidad ya no existe.' using errcode = 'P0002';
  end if;

  if nullif(trim(coalesce(p_codigo, '')), '') is null then
    update kardex_incapacidades set
      diagnostico_codigo = null, diagnostico_descripcion = null,
      diagnostico_por = v_quien, diagnostico_en = now()
    where id = p_id;
    return jsonb_build_object('id', p_id, 'codigo', null, 'descripcion', null);
  end if;

  v_cod := kardex_cie10_normalizar(p_codigo);
  if v_cod is null then
    raise exception 'El código % no está en la CIE-10 del Ministerio de Salud. Búscalo por el nombre del diagnóstico.', p_codigo
      using errcode = '22023';
  end if;
  select nombre into v_nombre from kardex_cie10 where codigo = v_cod;

  update kardex_incapacidades set
    diagnostico_codigo = v_cod, diagnostico_descripcion = v_nombre,
    diagnostico_por = v_quien, diagnostico_en = now()
  where id = p_id;
  return jsonb_build_object('id', p_id, 'codigo', v_cod, 'descripcion', v_nombre);
end;
$$;

revoke all on function kardex_incapacidad_diagnostico(bigint, text) from public, anon;
grant execute on function kardex_incapacidad_diagnostico(bigint, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Guardar: el diagnóstico también sale del catálogo
-- ---------------------------------------------------------------------------
-- Igual que antes en todo lo demás. Cambia el bloque del diagnóstico:
--
--  * Solo se toca si la cuenta puede verlo Y el formulario mandó la clave. Si
--    no la mandó, se conserva lo que había. (Antes, una cuenta de Gestión
--    Humana que guardara sin la clave lo borraba.)
--  * Si el código es el MISMO que ya tenía, se deja como está. Es lo que
--    permite seguir corrigiendo las fechas de una fila histórica cuyo código
--    no esté en el catálogo, sin obligar a rediagnosticarla.
--  * Si es otro, tiene que existir en la CIE-10, y el nombre lo pone el
--    catálogo. La descripción que mande el formulario ya no se usa.
create or replace function kardex_incapacidad_guardar(p_datos jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_id          bigint := nullif(p_datos->>'id', '')::bigint;
  v_cedula      text   := nullif(trim(p_datos->>'cedula'), '');
  v_tipo        text   := upper(nullif(trim(p_datos->>'tipo_evento'), ''));
  v_inicio      date   := nullif(p_datos->>'fecha_inicio', '')::date;
  v_fin         date   := nullif(p_datos->>'fecha_fin', '')::date;
  v_eps         text   := nullif(trim(p_datos->>'eps'), '');
  v_obs         text   := nullif(trim(p_datos->>'observaciones'), '');
  v_registro    date   := nullif(p_datos->>'fecha_registro', '')::date;
  v_dx_in       text;
  v_dx_cod      text;
  v_dx_desc     text;
  v_dx_por      text;
  v_dx_en       timestamptz;
  v_emp         record;
  v_dias        integer;
  v_fin_mes     date;
  v_dias_real   integer;
  v_quien       text   := coalesce(auth.jwt()->>'email', 'desconocido');
begin
  -- -- permiso ---------------------------------------------------------------
  if v_id is null then
    if not kardex_incapacidades_permiso('agregar') then
      raise exception 'Tu cuenta no tiene permiso para registrar incapacidades.'
        using errcode = '42501';
    end if;
  else
    if not kardex_incapacidades_permiso('editar') then
      raise exception 'Tu cuenta no tiene permiso para corregir incapacidades.'
        using errcode = '42501';
    end if;
    -- Lo que ya tenía, para poder conservarlo.
    select diagnostico_codigo, diagnostico_descripcion, diagnostico_por, diagnostico_en
      into v_dx_cod, v_dx_desc, v_dx_por, v_dx_en
    from kardex_incapacidades where id = v_id;
    if not found then
      raise exception 'Esa incapacidad ya no existe.' using errcode = 'P0002';
    end if;
  end if;

  -- -- validación ------------------------------------------------------------
  -- Se comprueba en el servidor y no solo en el formulario: el formulario es
  -- una comodidad, no una barrera -- cualquiera puede llamar a la API.
  if v_cedula is null then
    raise exception 'Falta la cédula de la persona.' using errcode = '22023';
  end if;

  -- `not found` y no `v_emp is null`: un registro compuesto da IS NULL
  -- cuando TODOS sus campos son nulos, así que un empleado real sin cargo ni
  -- área se tomaría por inexistente.
  select e.nombre, e.cargo, e.area into v_emp
  from employees e where e.cedula = v_cedula limit 1;
  if not found then
    raise exception 'La cédula % no está en Empleados. Cárgala primero allá.', v_cedula
      using errcode = '22023';
  end if;

  if v_tipo is null or v_tipo not in ('EG', 'AT', 'EL') then
    raise exception 'El tipo de evento tiene que ser EG, AT o EL.' using errcode = '22023';
  end if;
  if v_inicio is null or v_fin is null then
    raise exception 'Hacen falta la fecha de inicio y la de fin.' using errcode = '22023';
  end if;
  if v_fin < v_inicio then
    raise exception 'La fecha de fin no puede ser anterior a la de inicio.' using errcode = '22023';
  end if;

  -- -- el diagnóstico --------------------------------------------------------
  -- Quien no puede VERLO tampoco lo escribe: su formulario nunca lo recibió,
  -- así que tampoco lo manda, y se conserva el que había.
  if kardex_puede_ver_diagnostico() and p_datos ? 'diagnostico_codigo' then
    v_dx_in := nullif(trim(p_datos->>'diagnostico_codigo'), '');
    if v_dx_in is null then
      if v_dx_cod is not null then
        v_dx_por := v_quien;
        v_dx_en := now();
      end if;
      v_dx_cod := null;
      v_dx_desc := null;
    elsif v_dx_cod is not null and upper(v_dx_in) = upper(v_dx_cod) then
      null;  -- el mismo: se queda como estaba
    else
      v_dx_cod := kardex_cie10_normalizar(v_dx_in);
      if v_dx_cod is null then
        raise exception 'El código % no está en la CIE-10 del Ministerio de Salud. Búscalo por el nombre del diagnóstico.', v_dx_in
          using errcode = '22023';
      end if;
      select nombre into v_dx_desc from kardex_cie10 where codigo = v_dx_cod;
      v_dx_por := v_quien;
      v_dx_en := now();
    end if;
  end if;

  -- -- los días --------------------------------------------------------------
  -- Inclusivos: una incapacidad del 5 al 5 es un día, no cero.
  v_dias := (v_fin - v_inicio) + 1;
  -- Cuántos caen en el mes en que empieza y cuántos se pasan al siguiente.
  -- Es el corte que usa Gestión Humana para la nómina.
  v_fin_mes := (date_trunc('month', v_inicio) + interval '1 month - 1 day')::date;
  v_dias_real := (least(v_fin, v_fin_mes) - v_inicio) + 1;

  if v_id is null then
    insert into kardex_incapacidades (
      origen, sheet_key, cedula, nombre, cargo, area, tipo_evento, eps,
      fecha_inicio, fecha_fin, dias, dias_mes_real, dias_mes_siguiente,
      diagnostico_codigo, diagnostico_descripcion, diagnostico_por, diagnostico_en,
      fecha_registro, observaciones, datos, creado_por, creado_en)
    values (
      'KARDEX', null, v_cedula, v_emp.nombre, v_emp.cargo, v_emp.area, v_tipo, v_eps,
      v_inicio, v_fin, v_dias, v_dias_real, v_dias - v_dias_real,
      v_dx_cod, v_dx_desc, v_dx_por, v_dx_en,
      coalesce(v_registro, current_date), v_obs, '{}'::jsonb, v_quien, now())
    returning id into v_id;
  else
    update kardex_incapacidades set
      cedula = v_cedula, nombre = v_emp.nombre, cargo = v_emp.cargo, area = v_emp.area,
      tipo_evento = v_tipo, eps = v_eps,
      fecha_inicio = v_inicio, fecha_fin = v_fin,
      dias = v_dias, dias_mes_real = v_dias_real, dias_mes_siguiente = v_dias - v_dias_real,
      diagnostico_codigo = v_dx_cod, diagnostico_descripcion = v_dx_desc,
      diagnostico_por = v_dx_por, diagnostico_en = v_dx_en,
      fecha_registro = coalesce(v_registro, fecha_registro),
      observaciones = v_obs,
      actualizado_por = v_quien, actualizado_en = now()
    where id = v_id;
  end if;

  return jsonb_build_object('id', v_id, 'dias', v_dias);
end;
$$;

revoke all on function kardex_incapacidad_guardar(jsonb) from public, anon;
grant execute on function kardex_incapacidad_guardar(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Listar: si el diagnóstico falta (para todos) y de dónde salió (para SST)
-- ---------------------------------------------------------------------------
create or replace function kardex_incapacidades_listar(p_desde date default null, p_hasta date default null)
returns setof jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_diag boolean;
begin
  if not kardex_puede_ver_incapacidades() then
    raise exception 'Tu cuenta no tiene permiso para ver Incapacidades.'
      using errcode = '42501';
  end if;
  v_diag := kardex_puede_ver_diagnostico();

  return query
  select
    jsonb_build_object(
      'id', i.id,
      'origen', i.origen,
      'sheet_key', i.sheet_key,
      'cedula', i.cedula,
      'nombre', i.nombre,
      'cargo', i.cargo,
      'area', i.area,
      'tipo_evento', i.tipo_evento,
      'eps', i.eps,
      'fecha_inicio', i.fecha_inicio,
      'fecha_fin', i.fecha_fin,
      'dias', i.dias,
      'dias_mes_real', i.dias_mes_real,
      'dias_mes_siguiente', i.dias_mes_siguiente,
      'fecha_registro', i.fecha_registro,
      'observaciones', i.observaciones,
      'ruta', i.ruta,
      'interno', i.interno,
      'afiliado', i.afiliado,
      'adjunto', i.adjunto,
      'datos', i.datos,
      'creado_por', i.creado_por,
      'creado_en', i.creado_en,
      'actualizado_por', i.actualizado_por,
      'actualizado_en', i.actualizado_en,
      'en_nomina', exists (select 1 from employees e where e.cedula = i.cedula),
      'activo', exists (select 1 from employees e where e.cedula = i.cedula and e.activo),
      -- Que falta, no cuál es: eso lo puede saber cualquiera que vea la lista.
      'diagnostico_pendiente', nullif(trim(coalesce(i.diagnostico_codigo, '')), '') is null
    )
    || case when v_diag then jsonb_build_object(
         'diagnostico_codigo', i.diagnostico_codigo,
         'diagnostico_descripcion', i.diagnostico_descripcion,
         'diagnostico_por', i.diagnostico_por,
         'diagnostico_en', i.diagnostico_en,
         'diagnostico_en_catalogo', c.codigo is not null,
         'diagnostico_categoria', c.categoria,
         'diagnostico_capitulo', c.capitulo)
       else '{}'::jsonb end
  from kardex_incapacidades i
  left join kardex_cie10 c on c.codigo = i.diagnostico_codigo
  where (p_desde is null or i.fecha_inicio >= p_desde)
    and (p_hasta is null or i.fecha_inicio <= p_hasta)
  order by i.fecha_inicio desc nulls last, i.id desc;
end;
$$;

revoke all on function kardex_incapacidades_listar(date, date) from public, anon;
grant execute on function kardex_incapacidades_listar(date, date) to authenticated;

-- ============================================================================
-- Kardex / ERP Combuses -- Organigrama vivo
--
-- DE DONDE SALE
-- De dos documentos que Gerencia dejo en "indicadores gerencia":
--   * ORGANIGRAMA V2, version 02 del 29/10/2026 (pptx): las cajas, los
--     niveles por color y las lineas de autoridad.
--   * MATRIZ DE RESPONSABLES DE EVALUACION DE DESEMPENO (docx): quien evalua
--     a quien. Es la base del indicador 3.
--
-- POR QUE "padre" Y "evaluador" SON DOS COSAS
-- Casi siempre coinciden: a uno lo evalua su jefe. Pero los dos documentos
-- NO dicen lo mismo en un caso, y taparlo habria sido inventar: el
-- organigrama cuelga a la Coordinacion SST de Gestion Humana, y la matriz
-- dice que a la Coordinadora SST la evalua el Gerente General. Se guardan
-- las dos cosas: `padre` es la linea de autoridad que dibujo el
-- organigrama, `evaluador` solo se llena cuando la matriz manda algo
-- distinto. Null en `evaluador` significa "lo evalua su jefe directo".
--
-- POR QUE ESTA EN LA BASE Y NO EN EL CODIGO
-- Un organigrama cambia sin que nadie despliegue nada, y ademas el
-- indicador 3 necesita preguntarle al servidor quien evalua a quien. Si
-- viviera en un archivo .js, el calculo de ese indicador tendria que
-- confiar en lo que diga el navegador.
--
-- EL CONTEO ES DE VERDAD, NO UN NUMERO ESCRITO A MANO
-- Cada caja trae patrones para reconocer los cargos reales de `employees`.
-- Cada empleado activo cae en UNA sola caja: gana el patron mas especifico
-- (el mas largo que le coincida). Lo que no cae en ninguna no se reparte ni
-- se esconde -- sale en kardex_organigrama_sin_ubicar(), que es justo lo
-- que hay que revisar.
--
-- LO QUE ESTE CUADRO SI DICE Y LO QUE NO
-- Dice cuanta gente hay hoy en cada caja. No dice si esa gente deberia
-- estar ahi, ni cuantos puestos estan aprobados: una caja en cero es una
-- caja sin nadie, no necesariamente una vacante (para eso esta
-- kardex_vacantes).
--
-- Seguro de re-ejecutar.
-- ============================================================================

create table if not exists public.kardex_organigrama (
  codigo text primary key,
  nombre text not null,

  -- Linea de autoridad del organigrama dibujado.
  padre text references public.kardex_organigrama(codigo) on delete set null,

  -- Solo cuando la matriz de evaluacion manda algo distinto al jefe
  -- directo. Null = lo evalua su `padre`.
  evaluador text references public.kardex_organigrama(codigo) on delete set null,

  -- Los mismos niveles de las convenciones del organigrama.
  nivel text not null check (nivel in
    ('junta', 'direccion', 'coordinacion', 'liderazgo', 'operativo', 'asesor')),

  -- Orden de lectura entre hermanos.
  orden integer not null default 0,

  -- Patrones (ya en mayuscula y sin tildes) para reconocer los cargos
  -- reales de employees. Null = caja que no corresponde a ningun cargo de
  -- la planta (la Junta, los asesores externos).
  patrones text[],

  nota text,
  activo boolean not null default true,
  updated_at timestamptz not null default now(),

  constraint kardex_organigrama_no_es_su_propio_padre check (padre is null or padre <> codigo),
  constraint kardex_organigrama_nombre_no_vacio check (btrim(nombre) <> '')
);

create index if not exists idx_kardex_organigrama_padre
  on public.kardex_organigrama (padre, orden);

comment on table public.kardex_organigrama is
  'Organigrama V2 (29/10/2026) + matriz de responsables de evaluacion. El conteo de personas se calcula contra employees, no se guarda.';
comment on column public.kardex_organigrama.evaluador is
  'Solo cuando la matriz de evaluacion difiere del jefe directo. Null = lo evalua su padre.';
comment on column public.kardex_organigrama.patrones is
  'Patrones LIKE sobre el cargo en mayuscula y sin tildes. Gana el mas largo que coincida.';

-- ---------------------------------------------------------------------------
-- La estructura
-- ---------------------------------------------------------------------------
-- El archivo es la unica version de la verdad: si manana cambia el
-- organigrama, se cambia aqui y se vuelve a correr.
--
-- Va todo en UN solo insert, con los padres en el mismo lote que los hijos.
-- Se puede porque la llave foranea contra la propia tabla se comprueba al
-- final de la sentencia, no fila por fila. (Hacerlo en dos pasos con un CTE
-- que inserta y un update despues NO funciona: las dos partes de una misma
-- sentencia ven la misma foto de la tabla, asi que el update no veria lo que
-- acaba de insertar el CTE.)
insert into public.kardex_organigrama as o
  (codigo, nombre, padre, evaluador, nivel, orden, patrones, nota, activo, updated_at)
select d.codigo, d.nombre, d.padre, d.evaluador, d.nivel, d.orden,
       d.patrones, d.nota, true, now()
from (values
  ('junta', 'Junta Directiva', null, null, 'junta', 10, null::text[], null),
  -- `evaluador` va en null a proposito: a el lo evaluan los SEIS lideres de
  -- proceso, y eso no cabe en una columna. Esa relacion vive en
  -- kardex_organigrama_evaluadores (ver
  -- sql/evaluacion_gerente_lideres_proceso_2026-12-04.sql), que manda sobre
  -- esta columna y sobre `padre`. Re-correr este archivo no la toca.
  ('gerencia', 'Gerente General', 'junta', null, 'direccion', 20,
    array['GERENTE GENERAL%'], null),

  -- Operaciones. El organigrama dibujado deja ambiguo quien cuelga de quien
  -- en este bloque (las lineas no estan ancladas a las cajas); la matriz de
  -- evaluacion si lo dice, y es la que se siguio.
  ('operaciones', 'Dirección de Operaciones', 'gerencia', null, 'direccion', 30,
    array['DIRECTOR DE OPERACIONES%', 'DIRECTORA DE OPERACIONES%'], null),
  ('control-operativo', 'Líder de Control Operativo', 'operaciones', null, 'liderazgo', 31,
    array['LIDER DE CONTROL OPERATIVO%'], null),
  ('analista-flota', 'Analista de Gestión y Control de Flota', 'control-operativo', null, 'liderazgo', 32,
    array['ANALISTA DE GESTION Y CONTROL DE FLOTA%'], null),
  ('aux-flota', 'Auxiliares de Gestión y Control de Flota', 'analista-flota', null, 'operativo', 33,
    array['AUXILIAR DE GESTION Y CONTROL DE FLOTA%'],
    'El organigrama dibuja dos cajas (Auxiliar 1 y Auxiliar 2). Aqui van en una sola, como en la matriz de evaluacion, con la cuenta real.'),
  ('lider-servicios', 'Líder de Servicios', 'operaciones', null, 'liderazgo', 34,
    array['LIDER DE SERVICIOS%'], null),
  ('gestores-servicios', 'Gestores de Servicios', 'lider-servicios', null, 'operativo', 35,
    array['GESTOR DE SERVICIO%', 'GESTORA DE SERVICIO%'], null),
  ('jefe-ruta', 'Jefe de Ruta', 'lider-servicios', null, 'liderazgo', 36,
    array['JEFE DE RUTA%'], null),
  ('gestores-movilidad', 'Gestores de Movilidad', 'jefe-ruta', null, 'operativo', 37,
    array['GESTOR DE MOVILIDAD%', 'GESTORA DE MOVILIDAD%'], null),
  ('conductores', 'Conductores', 'jefe-ruta', null, 'operativo', 38,
    array['CONDUCTOR%'], null),

  ('desarrollo', 'Coordinación de Desarrollo Tecnológico', 'gerencia', null, 'coordinacion', 40,
    array['COORDINADOR DE DESARROLLO TECNOLOGICO%', 'COORDINADORA DE DESARROLLO TECNOLOGICO%'], null),

  ('administrativo', 'Coordinación Administrativa', 'gerencia', null, 'coordinacion', 50,
    array['COORDINADOR ADMINISTRATIVO%', 'COORDINADORA ADMINISTRATIVA%'], null),
  ('aux-administrativo', 'Auxiliar Administrativo', 'administrativo', null, 'liderazgo', 51,
    array['AUXILIAR ADMINISTRATIV%'], null),

  ('gestion-humana', 'Coordinación de Gestión Humana', 'gerencia', null, 'coordinacion', 60,
    array['COORDINADOR DE GESTION HUMANA%', 'COORDINADORA DE GESTION HUMANA%'], null),
  -- La excepcion: el organigrama la cuelga de Gestion Humana, la matriz dice
  -- que la evalua el Gerente General.
  ('sst', 'Coordinación SST', 'gestion-humana', 'gerencia', 'liderazgo', 61,
    array['COORDINADOR SST%', 'COORDINADORA SST%', 'COORDINADOR DE SST%', 'COORDINADORA DE SST%'],
    'El organigrama la cuelga de Gestion Humana; la matriz de evaluacion dice que la evalua el Gerente General. Confirmar cual manda.'),
  ('aux-vinculaciones', 'Auxiliar de Vinculaciones', 'gestion-humana', null, 'operativo', 62,
    array['AUXILIAR DE VINCULACIONES%'], null),
  ('practicante-gh', 'Practicante de Gestión Humana', 'gestion-humana', null, 'operativo', 63,
    array['PRACTICANTE DE GESTION HUMANA%', 'PRACTICANTE GESTION HUMANA%'], null),

  ('contabilidad', 'Coordinación de Contabilidad', 'gerencia', null, 'coordinacion', 70,
    array['DIRECTOR CONTABLE%', 'DIRECTORA CONTABLE%',
          'COORDINADOR DE CONTABILIDAD%', 'COORDINADORA DE CONTABILIDAD%'], null),
  ('analista-nomina', 'Analista de Nómina y Cartera', 'contabilidad', null, 'liderazgo', 71,
    array['ANALISTA DE NOMINA%'], null),
  ('aux-contable-senior', 'Auxiliares Contables Senior', 'contabilidad', null, 'liderazgo', 72,
    array['AUXILIAR CONTABLE SENIOR%'],
    'El organigrama dibuja Senior 1 y Senior 2 en cajas aparte; aqui van juntos, como en la matriz.'),
  ('aux-contable-junior', 'Auxiliar Contable Junior', 'contabilidad', null, 'liderazgo', 73,
    array['AUXILIAR CONTABLE JUNIOR%'], null),
  ('practicante-contable', 'Practicante Contable', 'contabilidad', null, 'operativo', 74,
    array['PRACTICANTE CONTABLE%'], null),

  -- Asesores: linea punteada en el organigrama. No son planta, por eso no
  -- tienen patrones y no cuentan personas.
  ('asesor-juridico', 'BRAVO · Asesoría Jurídica y Laboral', 'gerencia', null, 'asesor', 80, null, 'Asesor externo.'),
  ('asesor-sst', 'ASISGE · Asesoría externa SST', 'gerencia', null, 'asesor', 81, null, 'Asesor externo.'),
  ('afiliados', 'Afiliados', 'gerencia', null, 'asesor', 82, null, 'Linea punteada con la Gerencia.')
) as d(codigo, nombre, padre, evaluador, nivel, orden, patrones, nota)
on conflict (codigo) do update set
  nombre = excluded.nombre,
  padre = excluded.padre,
  evaluador = excluded.evaluador,
  nivel = excluded.nivel,
  orden = excluded.orden,
  patrones = excluded.patrones,
  nota = excluded.nota,
  activo = true,
  updated_at = now();

-- ---------------------------------------------------------------------------
-- Quien ve y quien edita
-- ---------------------------------------------------------------------------
-- NO se usa kardex_es_gestion_humana(): deja entrar a cualquier cuenta
-- autorizada, viewer incluido.
create or replace function kardex_organigrama_puede_ver()
returns boolean language sql stable as $$
  select coalesce(
    kardex_mi_rol_autorizado() in ('admin', 'viewer')
    or kardex_mi_grupo() = 'GESTION HUMANA'
    or kardex_tiene_permiso('organigrama', 'ver'),
    false);
$$;

-- Editar la estructura si cambia el organigrama. Es una decision de
-- Gerencia, no algo que se toque a diario.
create or replace function kardex_organigrama_puede_editar()
returns boolean language sql stable as $$
  select coalesce(
    kardex_mi_rol_autorizado() = 'admin'
    or kardex_mi_grupo() = 'GESTION HUMANA'
    or kardex_tiene_permiso('organigrama', 'editar'),
    false);
$$;

revoke all on function kardex_organigrama_puede_ver() from public, anon;
revoke all on function kardex_organigrama_puede_editar() from public, anon;
grant execute on function kardex_organigrama_puede_ver() to authenticated;
grant execute on function kardex_organigrama_puede_editar() to authenticated;

alter table public.kardex_organigrama enable row level security;

drop policy if exists kardex_organigrama_sel on public.kardex_organigrama;
create policy kardex_organigrama_sel on public.kardex_organigrama
  for select to authenticated using (kardex_organigrama_puede_ver());

drop policy if exists kardex_organigrama_ins on public.kardex_organigrama;
create policy kardex_organigrama_ins on public.kardex_organigrama
  for insert to authenticated with check (kardex_organigrama_puede_editar());

drop policy if exists kardex_organigrama_upd on public.kardex_organigrama;
create policy kardex_organigrama_upd on public.kardex_organigrama
  for update to authenticated
  using (kardex_organigrama_puede_editar())
  with check (kardex_organigrama_puede_editar());

drop policy if exists kardex_organigrama_del on public.kardex_organigrama;
create policy kardex_organigrama_del on public.kardex_organigrama
  for delete to authenticated using (kardex_organigrama_puede_editar());

revoke all on table public.kardex_organigrama from public, anon;
grant select, insert, update, delete on public.kardex_organigrama to authenticated;

-- ---------------------------------------------------------------------------
-- A que caja pertenece cada cargo
-- ---------------------------------------------------------------------------
-- Gana el patron mas largo que coincida, para que 'AUXILIAR CONTABLE SENIOR'
-- no se lo lleve una caja con un patron mas corto. Empate: el orden del
-- organigrama.
create or replace function kardex_organigrama_caja_de_cargo(p_cargo text)
returns text
language sql
stable
as $$
  with c as (
    select translate(upper(btrim(coalesce(p_cargo, ''))), 'ÁÉÍÓÚÜÑ', 'AEIOUUN') as cargo
  )
  select o.codigo
  from public.kardex_organigrama o
  where o.activo and o.patrones is not null
    and exists (select 1 from unnest(o.patrones) p where (select cargo from c) like p)
  order by
    (select max(length(p)) from unnest(o.patrones) p where (select cargo from c) like p) desc,
    o.orden
  limit 1;
$$;

revoke all on function kardex_organigrama_caja_de_cargo(text) from public, anon;
grant execute on function kardex_organigrama_caja_de_cargo(text) to authenticated;

-- ---------------------------------------------------------------------------
-- El organigrama con la planta de hoy
-- ---------------------------------------------------------------------------
-- security definer: la cuenta que mira el organigrama no tiene por que poder
-- leer `employees` fila por fila. Aqui solo salen conteos y nombres de cargo,
-- nunca una persona, y el guardian se comprueba de entrada.
create or replace function kardex_organigrama_listar()
returns table (
  codigo text,
  nombre text,
  padre text,
  nivel text,
  orden integer,
  evaluador_codigo text,
  evaluador_nombre text,
  personas integer,
  cargos text[],
  nota text
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not kardex_organigrama_puede_ver() then
    raise exception 'Tu cuenta no tiene permiso para ver el organigrama'
      using errcode = '42501';
  end if;

  return query
  with planta as (
    select e.cargo, count(*)::integer n,
           kardex_organigrama_caja_de_cargo(e.cargo) caja
    from employees e
    where e.activo = true
    group by e.cargo
  ),
  porCaja as (
    select p.caja,
           sum(p.n)::integer personas,
           array_agg(coalesce(nullif(btrim(p.cargo), ''), '(sin cargo)')
                     || ' (' || p.n || ')' order by p.n desc, p.cargo) cargos
    from planta p
    where p.caja is not null
    group by p.caja
  )
  select
    o.codigo, o.nombre, o.padre, o.nivel, o.orden,
    coalesce(o.evaluador, o.padre) as evaluador_codigo,
    ev.nombre as evaluador_nombre,
    coalesce(c.personas, 0) as personas,
    c.cargos,
    o.nota
  from kardex_organigrama o
  left join porCaja c on c.caja = o.codigo
  left join kardex_organigrama ev on ev.codigo = coalesce(o.evaluador, o.padre)
  where o.activo
  order by o.orden, o.nombre;
end;
$$;

revoke all on function kardex_organigrama_listar() from public, anon;
grant execute on function kardex_organigrama_listar() to authenticated;

-- ---------------------------------------------------------------------------
-- Lo que no cabe en ninguna caja
-- ---------------------------------------------------------------------------
-- No es un error del organigrama ni de la planta: es la lista de lo que hay
-- que revisar. Un cargo mal escrito ('GESTOR DE SERVICIOS Y EMBARQUEOPERATIVO')
-- sale aqui, y un cargo nuevo que todavia no tiene caja tambien.
create or replace function kardex_organigrama_sin_ubicar()
returns table (cargo text, personas integer)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not kardex_organigrama_puede_ver() then
    raise exception 'Tu cuenta no tiene permiso para ver el organigrama'
      using errcode = '42501';
  end if;

  return query
  select coalesce(nullif(btrim(e.cargo), ''), '(sin cargo)') as cargo,
         count(*)::integer as personas
  from employees e
  where e.activo = true
    and kardex_organigrama_caja_de_cargo(e.cargo) is null
  group by 1
  order by 2 desc, 1;
end;
$$;

revoke all on function kardex_organigrama_sin_ubicar() from public, anon;
grant execute on function kardex_organigrama_sin_ubicar() to authenticated;

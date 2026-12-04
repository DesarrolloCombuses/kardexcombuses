-- ============================================================================
-- Kardex / ERP Combuses -- Al Gerente General lo evaluan los lideres de proceso
--
-- DE DONDE SALE EL HUECO
-- La MATRIZ DE RESPONSABLES DE EVALUACION que dejo Gerencia NO tiene fila
-- para el Gerente General: su lista de evaluados empieza en Direccion de
-- Operaciones. Sin esa fila, el ERP lo resolvia por la linea de autoridad
-- -- su padre es la Junta Directiva -- y la Junta es una caja sin nadie en
-- nomina, porque una junta no esta en planta. Medido el 2026-11-29: de las
-- 4 evaluaciones "sin evaluador asignado", 1 era exactamente esta.
--
-- LA DECISION
-- El 2026-12-04 quedo definido que al Gerente General lo evaluan TODOS LOS
-- LIDERES DE PROCESO, y son los mismos seis a los que el evalua segun la
-- matriz: Direccion de Operaciones, Coordinacion Administrativa,
-- Coordinacion de Gestion Humana, Coordinacion de Contabilidad,
-- Coordinacion de Desarrollo Tecnologico y Coordinacion SST. La evaluacion
-- es reciproca.
--
-- POR QUE ESTO NO CABIA EN LA COLUMNA QUE YA HABIA
-- `kardex_organigrama.evaluador` es UNA caja. "Todos los lideres de
-- proceso" son seis, y no caben en una columna sin elegir a uno y callar a
-- los otros cinco -- que ademas es lo que haria el arbol por evaluador:
-- colgar al Gerente de uno de sus propios subordinados. Por eso la relacion
-- se saca a su propia tabla (kardex_organigrama_evaluadores). La columna
-- vieja sigue sirviendo para el caso normal -- una persona, un evaluador --
-- y la tabla manda cuando hay varios.
--
-- Y POR QUE SON SEIS EVALUACIONES AL MES, NO UNA
-- Cada lider registra y firma la suya. Si fuera una sola fila firmada por
-- cualquiera de ellos, el numero no distinguiria "lo evaluaron los seis" de
-- "lo evaluo uno", que es justo lo que la palabra "todos" afirma. Con seis
-- casillas, a cada lider le aparece en SU carga que le falta la del
-- Gerente, y el indicador 3 cuenta seis evaluaciones debidas.
--   El denominador del mes sube en CINCO por esta razon (medido el
--   2026-12-04: de 374 a 379). No es que se haya aflojado la meta: es que
--   antes faltaban cinco evaluaciones que si se deben.
--
-- LO QUE NO HACE
-- No promedia las seis en una nota unica dentro de la base: cada una queda
-- con su puntaje, su fecha y quien la firmo. El promedio es una lectura, y
-- esa la hace la pantalla.
--
-- Seguro de re-ejecutar.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Varios evaluadores para una misma caja
-- ---------------------------------------------------------------------------
-- Tabla aparte y no una columna `evaluadores text[]` en kardex_organigrama:
-- asi cada evaluador es una fila con llave foranea de verdad, y un codigo
-- mal escrito se cae al insertar en vez de aparecer como un evaluador
-- fantasma al leer.
create table if not exists public.kardex_organigrama_evaluadores (
  codigo text not null
    references public.kardex_organigrama(codigo) on delete cascade,
  evaluador_codigo text not null
    references public.kardex_organigrama(codigo) on delete cascade,
  primary key (codigo, evaluador_codigo),
  constraint kardex_org_eval_no_se_evalua_solo check (codigo <> evaluador_codigo)
);

comment on table public.kardex_organigrama_evaluadores is
  'Cajas evaluadas por VARIOS evaluadores. Manda sobre kardex_organigrama.evaluador/padre. Vacia para una caja = el caso normal, un solo evaluador.';

-- El orden de lectura no se guarda aqui: sale del `orden` de cada caja
-- evaluadora en kardex_organigrama, que es el del organigrama dibujado.

-- Al Gerente General lo evaluan los seis lideres de proceso. El delete de
-- lo que no esta en la lista es a proposito: si manana se quita una caja de
-- esta decision, re-correr el archivo la quita de verdad y no deja un
-- evaluador viejo cobrando evaluaciones que ya nadie debe.
delete from public.kardex_organigrama_evaluadores
where codigo = 'gerencia'
  and evaluador_codigo not in
    ('operaciones', 'administrativo', 'gestion-humana',
     'contabilidad', 'desarrollo', 'sst');

insert into public.kardex_organigrama_evaluadores (codigo, evaluador_codigo)
select 'gerencia', c
from unnest(array['operaciones', 'administrativo', 'gestion-humana',
                  'contabilidad', 'desarrollo', 'sst']) as c
on conflict do nothing;

alter table public.kardex_organigrama_evaluadores enable row level security;

drop policy if exists kardex_org_evaluadores_sel on public.kardex_organigrama_evaluadores;
create policy kardex_org_evaluadores_sel on public.kardex_organigrama_evaluadores
  for select to authenticated
  using (kardex_organigrama_puede_ver() or kardex_evaluaciones_puede_ver());

drop policy if exists kardex_org_evaluadores_all on public.kardex_organigrama_evaluadores;
create policy kardex_org_evaluadores_all on public.kardex_organigrama_evaluadores
  for all to authenticated
  using (kardex_organigrama_puede_editar())
  with check (kardex_organigrama_puede_editar());

revoke all on table public.kardex_organigrama_evaluadores from public, anon;
grant select, insert, update, delete on public.kardex_organigrama_evaluadores to authenticated;

-- ---------------------------------------------------------------------------
-- En que caja del organigrama esta la cuenta que mira
-- ---------------------------------------------------------------------------
-- Se saca a su propia funcion porque ahora hacen falta dos cosas distintas
-- con ella: saber si puedo evaluar a alguien, y saber cual de las casillas
-- de una evaluacion compartida es la mia.
create or replace function kardex_mi_caja_organigrama()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select kardex_organigrama_caja_de_cargo(e.cargo)
  from employees e
  where e.id = kardex_own_employee_id();
$$;

revoke all on function kardex_mi_caja_organigrama() from public, anon;
grant execute on function kardex_mi_caja_organigrama() to authenticated;

-- ---------------------------------------------------------------------------
-- Quien evalua a una persona (puede ser mas de uno)
-- ---------------------------------------------------------------------------
-- Reemplaza a kardex_evaluador_de(uuid), que devolvia UN codigo. Esa funcion
-- se borra al final del archivo a proposito: dejarla viva obligaria a que
-- eligiera uno de los seis y el codigo que la llamara creeria que ese es el
-- unico evaluador.
create or replace function kardex_evaluadores_de(p_employee_id uuid)
returns setof text
language sql
stable
security definer
set search_path = public
as $$
  with mi_caja as (
    select kardex_organigrama_caja_de_cargo(e.cargo) as codigo
    from employees e
    where e.id = p_employee_id
  )
  -- Cuando la caja tiene lista propia, manda la lista.
  select ev.evaluador_codigo
  from kardex_organigrama_evaluadores ev
  join kardex_organigrama o on o.codigo = ev.evaluador_codigo and o.activo
  where ev.codigo = (select codigo from mi_caja)

  union all

  -- Si no la tiene, el caso normal: lo que diga la matriz o, en su defecto,
  -- el jefe directo.
  select coalesce(o.evaluador, o.padre)
  from kardex_organigrama o
  where o.codigo = (select codigo from mi_caja)
    and coalesce(o.evaluador, o.padre) is not null
    and not exists (
      select 1 from kardex_organigrama_evaluadores ev
      where ev.codigo = o.codigo);
$$;

revoke all on function kardex_evaluadores_de(uuid) from public, anon;
grant execute on function kardex_evaluadores_de(uuid) to authenticated;

-- Si la cuenta que esta mirando ocupa ALGUNA de las cajas que evaluan a esa
-- persona. Con la lista de seis, los seis lideres pueden evaluar al Gerente
-- sin que haya que darle a ninguno permisos de Gestion Humana.
create or replace function kardex_soy_evaluador_de(p_employee_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from kardex_evaluadores_de(p_employee_id) c
    where c = kardex_mi_caja_organigrama());
$$;

revoke all on function kardex_soy_evaluador_de(uuid) from public, anon;
grant execute on function kardex_soy_evaluador_de(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Una evaluacion por casilla, no una por persona
-- ---------------------------------------------------------------------------
-- `evaluador_caja` dice DE QUE CASILLA es la evaluacion cuando la persona
-- tiene varios evaluadores. Queda null en el caso normal -- un solo
-- evaluador -- a proposito: guardarla ahi no aportaria nada y haria que un
-- cambio de organigrama dejara la evaluacion vieja sin pareja.
--
-- No lleva llave foranea contra kardex_organigrama, y eso tambien es a
-- proposito: es el registro de que casilla se lleno. Si manana esa caja
-- desaparece del organigrama, una evaluacion que ya se hizo no puede
-- cambiar ni borrarse por eso.
alter table public.kardex_evaluaciones
  add column if not exists evaluador_caja text;

comment on column public.kardex_evaluaciones.evaluador_caja is
  'Casilla de evaluador que llena esta evaluacion, cuando la persona tiene varios. Null = la persona tiene un solo evaluador.';

-- La restriccion vieja permitia una sola evaluacion por persona, tipo y
-- mes, asi que bloqueaba las seis del Gerente.
alter table public.kardex_evaluaciones
  drop constraint if exists kardex_evaluaciones_unica;

-- Con coalesce dentro del indice, las filas de casilla null siguen siendo
-- unicas: en Postgres dos NULL son distintos entre si, asi que un indice
-- sobre la columna cruda dejaria colar evaluaciones repetidas para las 373
-- personas de un solo evaluador, que es justo lo que la restriccion vieja
-- impedia.
create unique index if not exists kardex_evaluaciones_una_por_casilla
  on public.kardex_evaluaciones
  (employee_id, tipo, periodo, coalesce(evaluador_caja, ''));

-- ---------------------------------------------------------------------------
-- Guardar una evaluacion, diciendo de que casilla es
-- ---------------------------------------------------------------------------
-- Se borra la firma vieja antes de crear la nueva: con el parametro de mas
-- quedarian dos funciones del mismo nombre y la llamada con parametros
-- nombrados seria ambigua.
drop function if exists kardex_evaluacion_guardar(uuid, text, date, date, jsonb,
  text, text, text, text, text);

create or replace function kardex_evaluacion_guardar(
  p_employee_id uuid,
  p_tipo text,
  p_periodo date,
  p_fecha_evaluacion date default null,
  p_puntajes jsonb default '{}'::jsonb,
  p_fortalezas text default null,
  p_por_mejorar text default null,
  p_observaciones text default null,
  p_recomendacion text default null,
  p_nombre text default null,
  p_evaluador_caja text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_correo text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_tipo text := coalesce(nullif(btrim(lower(coalesce(p_tipo, ''))), ''), 'mensual');
  v_periodo date := date_trunc('month', p_periodo)::date;
  v_fecha date := coalesce(p_fecha_evaluacion, current_date);
  v_caja text := nullif(btrim(coalesce(p_evaluador_caja, '')), '');
  v_cuantos integer;
  v_faltan text;
  v_total numeric;
  v_id uuid;
begin
  if not kardex_evaluaciones_puede_editar(p_employee_id) then
    raise exception 'Tu cuenta no tiene permiso para evaluar a esa persona'
      using errcode = '42501';
  end if;

  if v_periodo > date_trunc('month', current_date)::date then
    raise exception 'Ese mes todavia no llega' using errcode = '22023';
  end if;
  if v_fecha > current_date then
    raise exception 'Esa fecha de evaluacion todavia no llega' using errcode = '22023';
  end if;

  select count(*) into v_cuantos from kardex_evaluadores_de(p_employee_id);

  if v_cuantos > 1 then
    if v_caja is null then
      raise exception 'A esa persona la evaluan % lideres: falta decir de cual de ellos es esta evaluacion', v_cuantos
        using errcode = '22023';
    end if;
    if not exists (select 1 from kardex_evaluadores_de(p_employee_id) c where c = v_caja) then
      raise exception 'Esa casilla no es de ninguno de los que evaluan a esa persona'
        using errcode = '22023';
    end if;
    -- Un lider solo puede firmar SU casilla: si pudiera llenar la de otro,
    -- la evaluacion quedaria con la firma de quien no la hizo. Gestion
    -- Humana y los admin si registran por cualquiera, que es como ya
    -- funciona todo el modulo.
    if not kardex_evaluaciones_puede_editar()
       and v_caja is distinct from kardex_mi_caja_organigrama() then
      raise exception 'Solo puedes registrar la evaluacion que te corresponde a ti'
        using errcode = '42501';
    end if;
  else
    v_caja := null;
  end if;

  -- Tienen que venir TODOS los factores del tipo. Guardar una evaluacion a
  -- medias daria un total que no es comparable con los demas.
  select string_agg(f.nombre, ', ' order by f.orden) into v_faltan
  from kardex_evaluacion_factores f
  where f.tipo = v_tipo
    and not (coalesce(p_puntajes, '{}'::jsonb) ? f.codigo);

  if v_faltan is not null then
    raise exception 'Faltan factores por calificar: %', v_faltan using errcode = '22023';
  end if;

  select round(sum((p_puntajes ->> f.codigo)::numeric * f.peso) / 100, 2)
    into v_total
  from kardex_evaluacion_factores f
  where f.tipo = v_tipo;

  insert into kardex_evaluaciones as e
    (employee_id, tipo, periodo, evaluador_caja, fecha_evaluacion, total, concepto,
     fortalezas, por_mejorar, observaciones, recomendacion,
     supera_prueba, evaluador_email, evaluador_nombre)
  values
    (p_employee_id, v_tipo, v_periodo, v_caja, v_fecha, v_total,
     kardex_evaluacion_concepto(v_total),
     nullif(btrim(coalesce(p_fortalezas, '')), ''),
     nullif(btrim(coalesce(p_por_mejorar, '')), ''),
     nullif(btrim(coalesce(p_observaciones, '')), ''),
     nullif(btrim(coalesce(p_recomendacion, '')), ''),
     case when v_tipo = 'periodo_prueba'
          then (p_recomendacion is distinct from 'no_supera') else null end,
     v_correo, nullif(btrim(coalesce(p_nombre, '')), ''))
  on conflict (employee_id, tipo, periodo, (coalesce(evaluador_caja, ''))) do update set
    fecha_evaluacion = excluded.fecha_evaluacion,
    total = excluded.total,
    concepto = excluded.concepto,
    fortalezas = excluded.fortalezas,
    por_mejorar = excluded.por_mejorar,
    observaciones = excluded.observaciones,
    recomendacion = excluded.recomendacion,
    supera_prueba = excluded.supera_prueba,
    evaluador_email = excluded.evaluador_email,
    evaluador_nombre = excluded.evaluador_nombre,
    updated_at = now()
  returning e.id into v_id;

  delete from kardex_evaluacion_puntajes where evaluacion_id = v_id;
  insert into kardex_evaluacion_puntajes (evaluacion_id, factor_codigo, puntaje)
  select v_id, f.codigo, (p_puntajes ->> f.codigo)::smallint
  from kardex_evaluacion_factores f
  where f.tipo = v_tipo;

  return v_id;
end;
$$;

revoke all on function kardex_evaluacion_guardar(uuid, text, date, date, jsonb,
  text, text, text, text, text, text) from public, anon;
grant execute on function kardex_evaluacion_guardar(uuid, text, date, date, jsonb,
  text, text, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Quien debe que, en un mes: ahora una fila por CASILLA
-- ---------------------------------------------------------------------------
-- Antes era una fila por empleado. Ahora es una fila por (empleado,
-- evaluador): las 373 personas de un solo evaluador siguen dando una fila
-- cada una, y el Gerente General da seis. `evaluadores` dice cuantas
-- casillas tiene la persona, y `evaluador_caja` es el valor que hay que
-- devolverle a kardex_evaluacion_guardar -- null cuando hay un solo
-- evaluador, para que ahi nada cambie.
drop function if exists kardex_evaluaciones_del_mes(date);
create or replace function kardex_evaluaciones_del_mes(p_periodo date)
returns table (
  employee_id uuid,
  nombre text,
  cargo text,
  caja text,
  evaluador_codigo text,
  evaluador_nombre text,
  evaluador_ocupado boolean,
  evaluadores integer,
  evaluador_caja text,
  evaluacion_id uuid,
  fecha_evaluacion date,
  total numeric,
  concepto text,
  en_plazo boolean,
  puntajes jsonb,
  fortalezas text,
  por_mejorar text,
  observaciones text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_periodo date := date_trunc('month', p_periodo)::date;
  v_fin date := (v_periodo + interval '1 month - 1 day')::date;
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
           kardex_organigrama_caja_de_cargo(e.cargo) as caja
    from employees e
    left join perfil_sociodemografico ps on ps.employee_id = e.id
    where e.activo = true
      and (ps.fecha_ingreso is null or ps.fecha_ingreso <= v_fin)
  ),
  casillas as (
    -- left join lateral y no join: quien no tiene evaluador no desaparece
    -- de la lista, sale con la casilla vacia. Esa evaluacion se debe igual
    -- y es justo la que hay que resolver.
    select b.id, b.nombre, b.cargo, b.caja,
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
    ee.observaciones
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
$$;

revoke all on function kardex_evaluaciones_del_mes(date) from public, anon;
grant execute on function kardex_evaluaciones_del_mes(date) to authenticated;

-- La carga de cada evaluador. Se vuelve a crear porque cambio el tipo de
-- kardex_evaluaciones_del_mes, de la que se lee, y porque `personas` ya no
-- cuenta personas distintas sino EVALUACIONES a su cargo: al Gerente lo
-- cuentan los seis lideres, uno cada uno.
drop function if exists kardex_evaluaciones_carga(date);
create or replace function kardex_evaluaciones_carga(p_periodo date)
returns table (
  evaluador_codigo text,
  evaluador_nombre text,
  evaluador_ocupado boolean,
  personas integer,
  hechas integer,
  en_plazo integer,
  faltan integer
)
language sql
stable
as $$
  select
    coalesce(d.evaluador_codigo, '(sin caja)') as evaluador_codigo,
    coalesce(d.evaluador_nombre, 'Sin evaluador asignado') as evaluador_nombre,
    bool_or(d.evaluador_ocupado) as evaluador_ocupado,
    count(*)::integer as personas,
    count(*) filter (where d.evaluacion_id is not null)::integer as hechas,
    count(*) filter (where d.en_plazo)::integer as en_plazo,
    count(*) filter (where d.evaluacion_id is null)::integer as faltan
  from kardex_evaluaciones_del_mes(p_periodo) d
  group by 1, 2
  order by 7 desc, 4 desc;
$$;

revoke all on function kardex_evaluaciones_carga(date) from public, anon;
grant execute on function kardex_evaluaciones_carga(date) to authenticated;

-- ---------------------------------------------------------------------------
-- El organigrama tiene que poder decir "lo evaluan varios"
-- ---------------------------------------------------------------------------
-- `evaluador_codigo` queda NULL en las cajas con varios evaluadores, y no
-- apuntando a uno de ellos. Si apuntara a uno, el arbol por evaluador
-- colgaria al Gerente General de su propio subordinado: un ciclo, y ademas
-- una afirmacion falsa. Con null, el Gerente queda como raiz de ese arbol
-- -- que es lo que es -- y los nombres de los seis viajan aparte.
drop function if exists kardex_organigrama_listar();
create or replace function kardex_organigrama_listar()
returns table (
  codigo text,
  nombre text,
  padre text,
  nivel text,
  orden integer,
  evaluador_codigo text,
  evaluador_nombre text,
  evaluadores_codigos text[],
  evaluadores_nombres text[],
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
  ),
  varios as (
    select x.codigo,
           array_agg(x.evaluador_codigo order by o2.orden) as codigos,
           array_agg(o2.nombre order by o2.orden) as nombres
    from kardex_organigrama_evaluadores x
    join kardex_organigrama o2 on o2.codigo = x.evaluador_codigo and o2.activo
    group by x.codigo
  )
  select
    o.codigo, o.nombre, o.padre, o.nivel, o.orden,
    case when vv.codigo is null then coalesce(o.evaluador, o.padre) end,
    case when vv.codigo is null then ev.nombre end,
    vv.codigos,
    vv.nombres,
    coalesce(c.personas, 0),
    c.cargos,
    o.nota
  from kardex_organigrama o
  left join porCaja c on c.caja = o.codigo
  left join varios vv on vv.codigo = o.codigo
  left join kardex_organigrama ev on ev.codigo = coalesce(o.evaluador, o.padre)
  where o.activo
  order by o.orden, o.nombre;
end;
$$;

revoke all on function kardex_organigrama_listar() from public, anon;
grant execute on function kardex_organigrama_listar() to authenticated;

-- ---------------------------------------------------------------------------
-- Se va la que devolvia un solo evaluador
-- ---------------------------------------------------------------------------
-- Al final y no al principio: hasta aqui ya no la llama nadie.
drop function if exists kardex_evaluador_de(uuid);

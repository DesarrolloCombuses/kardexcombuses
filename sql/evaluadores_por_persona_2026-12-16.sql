-- Quien evalua a UNA persona en concreto, cuando su cargo no alcanza a decirlo.
--
-- EL PROBLEMA. El ERP decide quien te evalua a partir de tu CARGO: cada caja
-- del organigrama tiene patrones (`AUXILIAR ADMINISTRATIV%`) y el cargo cae en
-- una de ellas. Eso funciona mientras el cargo distinga. No distingue cuando:
--
--   * Tres personas comparten el cargo `APRENDIZ` y cada una apoya a un area
--     distinta. El patron las mete a las tres en la misma caja o en ninguna.
--   * Dos personas comparten cargo y uno de los dos se traslada de area.
--   * Un cargo no tiene caja en el organigrama V2 (`SERVICIOS GENERALES`), asi
--     que la persona queda sin nadie que la evalue.
--
-- Hasta hoy esos casos quedaban SIN EVALUADOR, que es justo la evaluacion que
-- toca resolver y la que no se hace.
--
-- LA SOLUCION, y por que esta forma. El sistema ya tiene una excepcion de este
-- tipo: `kardex_organigrama_evaluadores` es la "lista propia" de una CAJA, y
-- manda sobre `evaluador`/`padre`. Lo que faltaba era el mismo concepto un
-- escalon mas abajo: la lista propia de una PERSONA. Queda asi:
--
--   1. Lista propia de la persona  (esta tabla)        <- manda
--   2. Lista propia de la caja     (kardex_organigrama_evaluadores)
--   3. El caso normal              (evaluador, o el padre)
--
-- Se eligio esto y NO corregir el cargo de cada quien, que era la otra salida:
-- el cargo es el dato contractual, sale en el certificado laboral y en los
-- documentos disciplinarios. Moverlo para acomodar el organigrama seria
-- ensuciar el dato maestro por una razon ajena a el.
--
-- Tampoco se crearon cajas nuevas: todos estos casos son sobre QUIEN EVALUA A
-- QUIEN, no sobre jerarquia. El organigrama no cambia.
--
-- SI LA CAJA EVALUADORA SE DESACTIVA. La fila propia deja de aplicar y la
-- persona vuelve al camino normal (el de su cargo). Si su cargo tampoco tiene
-- caja, queda sin evaluador, que es correcto: no hay a donde caer, y la
-- pantalla la muestra con la casilla vacia en vez de inventar un evaluador.
-- Con dos filas propias y una sola caja desactivada, queda la otra: no se
-- recae en el camino normal mientras le quede al menos un evaluador suyo.
-- Esto esta comprobado y conviene no romperlo.
--
-- LAS FILAS NO VAN EN ESTE ARCHIVO. Identificar a cada persona exige su nombre
-- o su cedula, y este repositorio es publico. Las asignaciones se aplican
-- directamente en produccion, como ya se hizo con el Jefe de Ruta el
-- 2026-11-29.

begin;

create table if not exists public.kardex_organigrama_persona_evaluador (
  employee_id      uuid not null references public.employees(id) on delete cascade,
  evaluador_codigo text not null references public.kardex_organigrama(codigo)
                     on update cascade on delete cascade,
  nota             text,
  updated_at       timestamptz not null default now(),
  primary key (employee_id, evaluador_codigo)
);

comment on table public.kardex_organigrama_persona_evaluador is
  'Excepcion por persona: quien la evalua cuando su cargo no lo dice. Manda '
  'sobre kardex_organigrama_evaluadores y sobre evaluador/padre de la caja.';

alter table public.kardex_organigrama_persona_evaluador enable row level security;

drop policy if exists kardex_org_persona_ev_sel on public.kardex_organigrama_persona_evaluador;
create policy kardex_org_persona_ev_sel
  on public.kardex_organigrama_persona_evaluador
  for select
  using (kardex_organigrama_puede_ver() or kardex_evaluaciones_puede_ver());

drop policy if exists kardex_org_persona_ev_all on public.kardex_organigrama_persona_evaluador;
create policy kardex_org_persona_ev_all
  on public.kardex_organigrama_persona_evaluador
  for all
  using (kardex_organigrama_puede_editar())
  with check (kardex_organigrama_puede_editar());

-- Mismos permisos que la tabla hermana: nada para anon. En Supabase hay que
-- nombrar a anon, porque el grant lo tiene propio y no heredado de PUBLIC.
revoke all on public.kardex_organigrama_persona_evaluador from public, anon;
grant select, insert, update, delete
  on public.kardex_organigrama_persona_evaluador to authenticated, service_role;

-- La lista propia de la persona se antepone a todo lo demas. El resto del
-- cuerpo queda igual que antes: lo unico nuevo es `propia` y los dos
-- `not exists (select 1 from propia)` que apagan los otros dos caminos.
--
-- Todo lo que muestra evaluaciones pasa por aqui -- kardex_evaluaciones_del_mes,
-- y de ahi las rondas con link y el indicador -- asi que no hay nada mas que
-- tocar.
create or replace function public.kardex_evaluadores_de(p_employee_id uuid)
returns setof text
language sql
stable
security definer
set search_path = public
as $fn$
  with mi_caja as (
    select kardex_organigrama_caja_de_cargo(e.cargo) as codigo
    from employees e
    where e.id = p_employee_id
  ),
  propia as (
    select pe.evaluador_codigo
    from kardex_organigrama_persona_evaluador pe
    join kardex_organigrama o on o.codigo = pe.evaluador_codigo and o.activo
    where pe.employee_id = p_employee_id
  )

  -- 1. Lo que se haya dicho de esta persona en concreto.
  select evaluador_codigo from propia

  union all

  -- 2. Si no hay nada suyo, la lista propia de su caja.
  select ev.evaluador_codigo
  from kardex_organigrama_evaluadores ev
  join kardex_organigrama o on o.codigo = ev.evaluador_codigo and o.activo
  where ev.codigo = (select codigo from mi_caja)
    and not exists (select 1 from propia)

  union all

  -- 3. Y si tampoco, el caso normal: lo que diga la matriz o, en su defecto,
  --    el jefe directo.
  select coalesce(o.evaluador, o.padre)
  from kardex_organigrama o
  where o.codigo = (select codigo from mi_caja)
    and coalesce(o.evaluador, o.padre) is not null
    and not exists (
      select 1 from kardex_organigrama_evaluadores ev
      where ev.codigo = o.codigo)
    and not exists (select 1 from propia);
$fn$;

-- A la Analista de Gestion y Control de Flota la evalua la Coordinacion de
-- Gestion y Control de Flota, que en el organigrama es la caja de Direccion de
-- Operaciones. Hasta hoy esa caja colgaba de `control-operativo` (Lider de
-- Control Operativo), que NO TIENE A NADIE: en la practica no la evaluaba
-- nadie. Se cambia el evaluador y se deja el padre quieto, que es como el
-- modulo guarda por separado el organigrama y la matriz de evaluacion.
update public.kardex_organigrama
   set evaluador = 'operaciones', updated_at = now()
 where codigo = 'analista-flota';

do $$
declare n integer;
begin
  select count(*) into n from public.kardex_organigrama
   where codigo = 'analista-flota' and evaluador = 'operaciones';
  if n <> 1 then raise exception 'la caja analista-flota no quedo apuntando a operaciones'; end if;
end
$$;

commit;

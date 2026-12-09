-- ---------------------------------------------------------------------------
-- Los hechos de la citacion, uno por falta
--
-- El formato aprobado (kit de Gestion Humana, formatos/estructura_citacion.md)
-- numera los hechos y pide UN HECHO POR CADA FALTA del art. 108, cada uno con
-- un titulo en negrita que empieza por "Presunto" o "Presunta" y termina con
-- la fecha, seguido del relato:
--
--   1. Presunto incumplimiento del protocolo de comunicacion (25/11/2026).
--      El 25 de noviembre de 2026, siendo las 12:28 horas, ...
--
-- El ERP tiene UN solo campo de hechos (`motivo`, texto libre) para todo el
-- proceso. Con varias faltas eso no se puede repartir sin inventar: quien
-- escribe la citacion es quien sabe que parte de los hechos corresponde a
-- que falta.
--
-- `motivo` NO se toca. Los 471 procesos importados siguen imprimiendo su
-- texto tal cual en los documentos que ya existen, y cuando un proceso no
-- tiene hechos en esta tabla la citacion en Word usa `motivo` como el relato
-- del unico hecho.
--
-- La MISMA proteccion que las otras tablas del modulo: RLS con
-- kardex_pd_autorizado() y el trigger kardex_pd_guard(), que comprueba
-- identidad y no solo RLS.
-- ---------------------------------------------------------------------------

begin;

create table if not exists public.kardex_procesos_disc_hechos (
  id uuid primary key default gen_random_uuid(),
  proceso_id uuid not null
    references public.kardex_procesos_disciplinarios(id) on delete cascade,
  orden integer not null default 0,
  -- El titulo va en negrita y numerado en el documento. El generador EXIGE
  -- que empiece por "Presunto " o "Presunta ": los hechos de una citacion
  -- son presuntos mientras no haya decision, y afirmarlos en indicativo es
  -- lo que despues sirve para pedir la nulidad de la sancion.
  titulo text not null check (titulo ~ '^Presunt[oa] '),
  texto text not null,
  -- Con que falta del art. 108 va este hecho. Nulo cuando el proceso no
  -- tiene faltas marcadas y el hecho se escribio suelto.
  falta_num integer check (falta_num between 1 and 999),
  created_at timestamptz not null default now(),
  creado_por_email text
);

create index if not exists kardex_pd_hechos_proceso_idx
  on public.kardex_procesos_disc_hechos (proceso_id);

alter table public.kardex_procesos_disc_hechos enable row level security;

drop policy if exists kardex_pd_hechos_sel on public.kardex_procesos_disc_hechos;
drop policy if exists kardex_pd_hechos_ins on public.kardex_procesos_disc_hechos;
drop policy if exists kardex_pd_hechos_upd on public.kardex_procesos_disc_hechos;
drop policy if exists kardex_pd_hechos_del on public.kardex_procesos_disc_hechos;

create policy kardex_pd_hechos_sel on public.kardex_procesos_disc_hechos
  for select using (kardex_pd_autorizado('ver'));
create policy kardex_pd_hechos_ins on public.kardex_procesos_disc_hechos
  for insert with check (kardex_pd_autorizado('agregar') or kardex_pd_autorizado('editar'));
create policy kardex_pd_hechos_upd on public.kardex_procesos_disc_hechos
  for update using (kardex_pd_autorizado('editar')) with check (kardex_pd_autorizado('editar'));
create policy kardex_pd_hechos_del on public.kardex_procesos_disc_hechos
  for delete using (kardex_pd_autorizado('borrar') or kardex_pd_autorizado('editar'));

drop trigger if exists trg_pd_guard on public.kardex_procesos_disc_hechos;
create trigger trg_pd_guard
  before insert or update or delete on public.kardex_procesos_disc_hechos
  for each statement execute function public.kardex_pd_guard();

-- Las llaves publicas no tocan esta tabla (ver supabase_revoke_anon: en
-- Supabase hay que nombrar anon explicitamente, "public" no lo incluye).
revoke all on public.kardex_procesos_disc_hechos from public, anon;
grant select, insert, update, delete
  on public.kardex_procesos_disc_hechos to authenticated;

commit;

-- ---------------------------------------------------------------------------
-- Para comprobar:
--   select count(*) from kardex_procesos_disc_hechos;          -- 0
--   insert into kardex_procesos_disc_hechos (proceso_id, titulo, texto)
--     values (gen_random_uuid(), 'Llego tarde', 'x');          -- debe fallar
--     -> viola el check: el titulo tiene que empezar por "Presunto/Presunta"
-- ---------------------------------------------------------------------------

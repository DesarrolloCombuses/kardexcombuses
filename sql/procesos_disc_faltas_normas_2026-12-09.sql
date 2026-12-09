-- Procesos disciplinarios: varias faltas, numerales elegidos uno a uno,
-- pruebas ordenadas con letra y enlace con el informe FO-GH-06.
--
-- De donde sale esto: Gestion Humana entrego el kit "citaciones a descargos"
-- con el formato aprobado de la citacion. Ese formato pide tres cosas que el
-- ERP no podia guardar:
--
--  1. VARIAS faltas del art. 108 por proceso. Hoy hay una sola columna
--     `falta` (texto) y `falta_numero`. Un mismo hecho suele encajar en mas
--     de una falta, y cada una tiene su propia escala de 1a/2a/3a/4a vez.
--
--  2. Los numerales UNO A UNO, no el articulo entero. Hoy la citacion
--     imprime los 27 numerales del art. 96 cuando aplican tres, porque el
--     catalogo del ERP son bloques de articulo completo que se pegan a un
--     campo de texto libre. El formato aprobado pide los numerales elegidos,
--     en el orden 96 -> 98 -> 100 -> 108 -> 112 -> CST.
--
--  3. Las pruebas como a), b), c), cada una con su descripcion, y el anexo
--     con las imagenes atadas a su letra. Hoy la tabla de pruebas solo
--     guarda el archivo y su nombre.
--
-- Y el kit dice que la prueba a) es SIEMPRE el informe disciplinario
-- FO-GH-06, que en el ERP es otro modulo sin ninguna conexion con el
-- proceso. Se agrega el enlace.
--
-- NADA DE ESTO BORRA LO QUE YA HAY. De los 471 procesos importados, 463
-- traen las normas como texto libre en `normas` y 57 traen `falta` como
-- texto: esas columnas se quedan y siguen imprimiendose igual. Lo nuevo
-- aplica a los procesos que se trabajen de aqui en adelante.
--
-- Las dos tablas nuevas llevan la MISMA proteccion que las que ya existen:
-- RLS con kardex_pd_autorizado() y el trigger kardex_pd_guard(), que es el
-- que comprueba identidad y no solo RLS.

begin;

-- ---------------------------------------------------------------------
-- 1. Las faltas del art. 108 de cada proceso
-- ---------------------------------------------------------------------
create table if not exists public.kardex_procesos_disc_faltas (
  id uuid primary key default gen_random_uuid(),
  proceso_id uuid not null
    references public.kardex_procesos_disciplinarios(id) on delete cascade,
  -- El numeral del art. 108 (1 a 122). El texto NO se guarda: vive en
  -- js/catalogo-faltas.js, que es la transcripcion del RIT. Guardar el texto
  -- aqui seria una segunda copia que se desactualiza sola.
  falta_num integer not null check (falta_num between 1 and 999),
  orden integer not null default 0,
  created_at timestamptz not null default now(),
  creado_por_email text,
  unique (proceso_id, falta_num)
);

create index if not exists kardex_pd_faltas_proceso_idx
  on public.kardex_procesos_disc_faltas (proceso_id);

-- ---------------------------------------------------------------------
-- 2. Los numerales elegidos, de cualquier articulo
-- ---------------------------------------------------------------------
create table if not exists public.kardex_procesos_disc_normas (
  id uuid primary key default gen_random_uuid(),
  proceso_id uuid not null
    references public.kardex_procesos_disciplinarios(id) on delete cascade,
  -- '96', '98', '100', '108', '112' o 'cst'. Texto y no un enum: el RIT
  -- puede ganar articulos y un enum obliga a una migracion para eso.
  articulo text not null,
  -- '9', '19' ... y en el CST '58.1', '62.a.2', '62.a.6'.
  num text not null,
  orden integer not null default 0,
  created_at timestamptz not null default now(),
  creado_por_email text,
  unique (proceso_id, articulo, num)
);

create index if not exists kardex_pd_normas_proceso_idx
  on public.kardex_procesos_disc_normas (proceso_id);

-- ---------------------------------------------------------------------
-- 3. Las pruebas, ordenadas y descritas
-- ---------------------------------------------------------------------
-- La letra NO se guarda: se calcula por `orden` al imprimir. Guardarla
-- obligaria a reescribir todas las filas cada vez que se borra una prueba
-- del medio, y bastaria un fallo a mitad para que el documento dijera "b)"
-- dos veces.
alter table public.kardex_procesos_disc_pruebas
  add column if not exists descripcion text,
  add column if not exists orden integer not null default 0;

-- ---------------------------------------------------------------------
-- 4. El enlace con el informe FO-GH-06
-- ---------------------------------------------------------------------
-- on delete set null y no cascade: si alguien borra el informe, el proceso
-- disciplinario NO se borra con el. Un expediente no desaparece porque se
-- borre el papel con el que empezo.
alter table public.kardex_procesos_disciplinarios
  add column if not exists informe_id uuid
    references public.kardex_informes_disciplinarios(id) on delete set null;

create index if not exists kardex_pd_informe_idx
  on public.kardex_procesos_disciplinarios (informe_id);

-- ---------------------------------------------------------------------
-- 5. La misma proteccion que las tablas que ya existen
-- ---------------------------------------------------------------------
alter table public.kardex_procesos_disc_faltas enable row level security;
alter table public.kardex_procesos_disc_normas enable row level security;

drop policy if exists kardex_pd_faltas_sel on public.kardex_procesos_disc_faltas;
drop policy if exists kardex_pd_faltas_ins on public.kardex_procesos_disc_faltas;
drop policy if exists kardex_pd_faltas_upd on public.kardex_procesos_disc_faltas;
drop policy if exists kardex_pd_faltas_del on public.kardex_procesos_disc_faltas;

create policy kardex_pd_faltas_sel on public.kardex_procesos_disc_faltas
  for select using (kardex_pd_autorizado('ver'));
create policy kardex_pd_faltas_ins on public.kardex_procesos_disc_faltas
  for insert with check (kardex_pd_autorizado('agregar') or kardex_pd_autorizado('editar'));
create policy kardex_pd_faltas_upd on public.kardex_procesos_disc_faltas
  for update using (kardex_pd_autorizado('editar')) with check (kardex_pd_autorizado('editar'));
create policy kardex_pd_faltas_del on public.kardex_procesos_disc_faltas
  for delete using (kardex_pd_autorizado('borrar') or kardex_pd_autorizado('editar'));

drop policy if exists kardex_pd_normas_sel on public.kardex_procesos_disc_normas;
drop policy if exists kardex_pd_normas_ins on public.kardex_procesos_disc_normas;
drop policy if exists kardex_pd_normas_upd on public.kardex_procesos_disc_normas;
drop policy if exists kardex_pd_normas_del on public.kardex_procesos_disc_normas;

create policy kardex_pd_normas_sel on public.kardex_procesos_disc_normas
  for select using (kardex_pd_autorizado('ver'));
create policy kardex_pd_normas_ins on public.kardex_procesos_disc_normas
  for insert with check (kardex_pd_autorizado('agregar') or kardex_pd_autorizado('editar'));
create policy kardex_pd_normas_upd on public.kardex_procesos_disc_normas
  for update using (kardex_pd_autorizado('editar')) with check (kardex_pd_autorizado('editar'));
create policy kardex_pd_normas_del on public.kardex_procesos_disc_normas
  for delete using (kardex_pd_autorizado('borrar') or kardex_pd_autorizado('editar'));

-- El guard de identidad, el mismo de las otras dos tablas. Sin esto, las
-- tablas nuevas serian la puerta de atras del modulo: RLS no comprueba
-- identidad, y el rol de servicio la salta.
drop trigger if exists trg_pd_guard on public.kardex_procesos_disc_faltas;
create trigger trg_pd_guard
  before insert or update or delete on public.kardex_procesos_disc_faltas
  for each statement execute function public.kardex_pd_guard();

drop trigger if exists trg_pd_guard on public.kardex_procesos_disc_normas;
create trigger trg_pd_guard
  before insert or update or delete on public.kardex_procesos_disc_normas
  for each statement execute function public.kardex_pd_guard();

-- Las llaves publicas no tocan estas tablas (ver supabase_revoke_anon: en
-- Supabase hay que nombrar anon explicitamente, "public" no lo incluye).
revoke all on public.kardex_procesos_disc_faltas from public, anon;
revoke all on public.kardex_procesos_disc_normas from public, anon;
grant select, insert, update, delete
  on public.kardex_procesos_disc_faltas,
     public.kardex_procesos_disc_normas
  to authenticated;

commit;

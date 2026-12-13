-- ============================================================================
-- ERP Combuses -- Apoyo para depurar el alta de conductores en Sonar
--
-- Sonar contesta "Parametros no válidos" (código 255) sin decir QUÉ parámetro,
-- y el envío lo hace una Edge Function, así que desde el ERP no hay forma de
-- ver qué se mandó ni qué contestó. Esta tabla guarda exactamente eso, solo
-- cuando el alta falla:
--   - 'alta'  : el XML que se envió (con el usuario y la contraseña TAPADOS:
--               las credenciales de Sonar no se guardan nunca) y la respuesta
--               cruda del servicio;
--   - 'molde' : un conductor que YA existe en esa misma flota, tal como lo
--               devuelve Sonar, para poder comparar campo por campo. Se le
--               tapan la cédula y el nombre, que para comparar no hacen falta.
--
-- No es un registro general de actividad: solo se escribe en el fallo, y la
-- lee únicamente un administrador del ERP.
--
-- Seguro de re-ejecutar.
-- ============================================================================

create table if not exists kardex_sonar_diagnostico (
  id uuid primary key default gen_random_uuid(),
  creado_at timestamptz not null default now(),
  employee_id uuid,
  cuenta text,
  fleet_id int,
  paso text not null check (paso in ('alta', 'molde')),
  enviado text,
  respuesta text,
  http_status int
);

create index if not exists kardex_sonar_diagnostico_creado_idx
  on kardex_sonar_diagnostico (creado_at desc);

alter table kardex_sonar_diagnostico enable row level security;

-- Lo escribe la Edge Function con la sesión de quien oprimió el botón, que
-- por eso tiene que ser administrador -- es el mismo permiso que ya exige el
-- barrido de Sonar.
drop policy if exists kardex_sonar_diagnostico_select on kardex_sonar_diagnostico;
create policy kardex_sonar_diagnostico_select on kardex_sonar_diagnostico
  for select to authenticated using (kardex_is_authorized());

drop policy if exists kardex_sonar_diagnostico_insert on kardex_sonar_diagnostico;
create policy kardex_sonar_diagnostico_insert on kardex_sonar_diagnostico
  for insert to authenticated with check (kardex_is_authorized());

-- `from public` NO le quita el acceso a anon: hay que nombrarla.
revoke all on table kardex_sonar_diagnostico from public, anon;
grant select, insert on table kardex_sonar_diagnostico to authenticated;

-- Añadido el mismo día: cuando el alta rebota sin decir qué parámetro, la
-- función prueba el envío quitando de a una cosa (ver la Edge Function). Esta
-- columna dice cuál de esos intentos es cada fila; la primera que Sonar
-- acepte señala el campo que estorbaba.
alter table kardex_sonar_diagnostico add column if not exists variante text;

-- Tercera clase de fila: 'lectura'. Antes de insistir con el alta, la función
-- le pregunta a Sonar qué flotas y qué móviles tiene de verdad esa cuenta
-- (GET_FleetList / GET_MobileList, las dos de solo lectura), porque un alta
-- puede estar rebotando por referirse a algo que allá no existe.
alter table kardex_sonar_diagnostico drop constraint if exists kardex_sonar_diagnostico_paso_check;
alter table kardex_sonar_diagnostico add constraint kardex_sonar_diagnostico_paso_check
  check (paso in ('alta', 'molde', 'lectura'));

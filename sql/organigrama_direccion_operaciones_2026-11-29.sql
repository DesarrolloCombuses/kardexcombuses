-- ---------------------------------------------------------------------------
-- La Direccion de Operaciones no estaba vacia: estaba mal escrita
-- ---------------------------------------------------------------------------
-- Gerencia confirmo el 2026-11-29 que la Direccion de Operaciones la cubre
-- hoy quien tiene el cargo de Coordinacion de Gestion y Control de Flota.
--
-- Por que la caja salia en cero: el titular anterior (DIRECTOR DE OPERACIONES
-- JUNIOR) esta inactivo, y la persona que lo reemplaza tiene en `cargo` el
-- texto 'ADMINISTRATIVO' -- un relleno -- mientras su cargo de verdad quedo
-- escrito en `area`. Ningun patron del organigrama podia alcanzarla, asi que
-- aparecia en "personas sin caja" y su caja aparecia en "cajas sin nadie".
-- Dos sintomas, un solo dato mal puesto.
--
-- Esto corrige las dos puntas:
--   1. la ficha, para que el cargo diga lo que la persona hace, y
--   2. el organigrama, para que la caja sepa reconocer ese cargo.
--
-- Sin nombres ni cedulas: este repositorio es publico y la correccion se
-- apunta por el cargo, no por la persona.
-- ---------------------------------------------------------------------------

-- 1. El cargo de relleno pasa a ser el cargo real -------------------------
-- Idempotente a proposito: despues de correrlo, `cargo` ya no es
-- 'ADMINISTRATIVO' y la segunda pasada no toca nada. No se limpia `area`
-- porque en esta base `area` repite el cargo en varias filas de jefatura
-- (la Coordinacion SST esta igual); unificarlas es otra conversacion.
update employees
set cargo = 'COORDINADOR DE GESTION Y CONTROL DE FLOTA'
where activo
  and btrim(upper(coalesce(cargo, ''))) = 'ADMINISTRATIVO'
  and btrim(upper(coalesce(area, ''))) = 'COORDINADOR DE GESTION Y CONTROL DE FLOTA';

-- 2. La caja aprende a reconocer ese cargo --------------------------------
-- Se conservan los patrones del titular anterior: el dia que se nombre un
-- director de operaciones, la caja lo recoge sin tocar nada. Los patrones
-- van en mayuscula y sin tildes porque kardex_organigrama_caja_de_cargo
-- normaliza el cargo antes de comparar.
--
-- La nota NO es decorativa: el organigrama V2 aprobado dice "Direccion de
-- Operaciones" y quien la ocupa tiene otro titulo. Uno de los dos documentos
-- hay que actualizarlo, y hasta que eso se decida la caja lo lleva escrito.
update kardex_organigrama
set patrones = array[
      'DIRECTOR DE OPERACIONES%',
      'DIRECTORA DE OPERACIONES%',
      'COORDINADOR DE GESTION Y CONTROL DE FLOTA%',
      'COORDINADORA DE GESTION Y CONTROL DE FLOTA%'
    ],
    nota = 'El organigrama V2 llama a esta caja Direccion de Operaciones, '
           || 'pero quien la cubre hoy tiene el cargo de Coordinacion de '
           || 'Gestion y Control de Flota. Definir cual de los dos nombres manda.'
where codigo = 'operaciones';

-- 3. Verificacion ----------------------------------------------------------
-- Que la caja quedo ocupada, que la persona dejo de estar suelta y que
-- ningun otro cargo se colo en la caja por el patron nuevo.
do $$
declare
  v_personas integer;
  v_cargos   text;
  v_sueltos  integer;
begin
  select coalesce(sum(n), 0), coalesce(string_agg(cargo, ' | '), '(ninguno)')
    into v_personas, v_cargos
  from (
    select e.cargo, count(*) n
    from employees e
    where e.activo and kardex_organigrama_caja_de_cargo(e.cargo) = 'operaciones'
    group by e.cargo
  ) t;

  select count(*) into v_sueltos
  from employees e
  where e.activo and kardex_organigrama_caja_de_cargo(e.cargo) is null;

  raise notice 'Direccion de Operaciones: % persona(s) -> %', v_personas, v_cargos;
  raise notice 'Personas activas sin caja: %', v_sueltos;

  if v_personas <> 1 then
    raise exception 'Se esperaba 1 persona en la Direccion de Operaciones, hay %', v_personas;
  end if;
end;
$$;

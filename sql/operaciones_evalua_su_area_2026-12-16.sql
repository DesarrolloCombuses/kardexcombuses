-- La Direccion de Operaciones evalua a toda su area, no solo al primer nivel.
--
-- COMO ESTABA. El organigrama encadenaba las evaluaciones por niveles: el
-- Jefe de Ruta evaluaba a los 298 conductores y a los 17 gestores de
-- movilidad, y el Lider de Servicios a los 26 gestores de servicio. La
-- Coordinacion de Gestion y Control de Flota -- la caja `operaciones`, que
-- es la Direccion de Operaciones -- solo evaluaba al primer nivel: los
-- cuatro Lideres de Servicios y la Analista de Flota.
--
-- POR QUE CAMBIA. Gerencia definio que esa Coordinacion responde por la
-- evaluacion de toda su area: lideres, conductores y gestores. Los niveles
-- intermedios siguen existiendo como jerarquia, pero no evaluan.
--
-- QUE NO CAMBIA. Solo se toca `evaluador`, nunca `padre`. El modulo guarda
-- por separado el organigrama (quien manda a quien) y la matriz de
-- evaluacion (quien evalua a quien), justamente para poder cambiar una sin
-- mover la otra, y la pantalla tiene un interruptor para ver cada arbol.
--
-- Los cuatro Lideres de Servicios ya los evaluaba esta Coordinacion, por su
-- `padre`, asi que no hay nada que cambiarles. Quedan fuera a proposito, por
-- decision del 2026-12-16, los siete Auxiliares de Gestion y Control de
-- Flota (los sigue evaluando la Analista) y el propio Jefe de Ruta (lo sigue
-- evaluando el Lider de Servicios).
--
-- EFECTO MEDIDO: la Coordinacion pasa de evaluar 6 personas a 347. Es una
-- carga alta, pero no es nueva en este sistema: el Jefe de Ruta ya cargaba
-- con 315, y la ronda con link existe precisamente para eso.

begin;

-- Si alguna de estas cajas tuviera lista propia de evaluadores, esa lista
-- mandaria sobre `evaluador` y el cambio no haria nada en silencio.
do $$
declare n integer;
begin
  select count(*) into n
    from kardex_organigrama_evaluadores
   where codigo in ('conductores','gestores-movilidad','gestores-servicios');
  if n <> 0 then
    raise exception 'alguna de las cajas tiene lista propia de evaluadores (%); '
                    'esa lista manda sobre evaluador y habria que tocarla a ella', n;
  end if;
end
$$;

update public.kardex_organigrama
   set evaluador = 'operaciones', updated_at = now()
 where codigo in ('conductores','gestores-movilidad','gestores-servicios');

do $$
declare n integer; carga integer;
begin
  select count(*) into n from kardex_organigrama
   where codigo in ('conductores','gestores-movilidad','gestores-servicios')
     and evaluador = 'operaciones';
  if n <> 3 then raise exception 'se esperaban 3 cajas apuntando a operaciones y quedaron %', n; end if;

  select count(*) into carga from employees e
   where e.activo and exists (select 1 from kardex_evaluadores_de(e.id) c where c = 'operaciones');
  raise notice 'la Direccion de Operaciones evalua ahora a % personas', carga;

  -- Nadie puede haberse quedado sin evaluador por este cambio.
  select count(*) into n from employees e
   where e.activo and not exists (select 1 from kardex_evaluadores_de(e.id));
  if n <> 0 then raise exception '% activos quedaron sin evaluador', n; end if;
end
$$;

commit;

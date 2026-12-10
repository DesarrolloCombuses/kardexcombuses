-- Quién firma los documentos disciplinarios
-- =========================================
--
-- Hasta hoy el ERP adivinaba quién firma: buscaba en Empleados un cargo que
-- dijera «procesos disciplinarios» y, si no encontraba ninguno, uno que
-- dijera «gestión humana» (ver _firmante en js/views/procesos-disciplinarios.js).
-- Adivinar funcionaba por casualidad: colgaba de que alguien, algún día,
-- hubiera escrito ese texto exacto en la casilla del cargo. Una persona con
-- otro título -- aunque sea la que de verdad cita a descargos -- no existía
-- para esa regla, y la citación salía firmada por quien no era. Eso no es un
-- detalle de pantalla: es un documento que se notifica y se firma.
--
-- Ahora se dice. Esta casilla marca a la persona cuya firma va en los
-- documentos disciplinarios, y Gestión Humana la mueve desde la ficha del
-- empleado el día que cambie, sin que nadie tenga que tocar el código ni
-- renombrar un cargo para que el sistema «entienda».
alter table employees
  add column if not exists firma_disciplinarios boolean not null default false;

comment on column employees.firma_disciplinarios is
  'Marca a la persona cuya firma va en los documentos disciplinarios '
  '(citacion a descargos, sancion, absolucion). Solo puede haber una '
  'marcada a la vez; lo garantiza el indice employees_firma_disciplinarios_unica. '
  'Si no hay ninguna, el ERP vuelve a buscar por cargo, como antes.';

-- Una sola, y que lo diga la base.
--
-- Con dos marcadas, el documento saldría firmado por la que el orden de la
-- consulta dejara primero: cambiaría de firmante sin que nadie lo decida y
-- sin que nada lo avise. La pantalla ya desmarca a la anterior al marcar a
-- alguien nuevo, pero eso es cortesía del navegador; esto es la garantía.
create unique index if not exists employees_firma_disciplinarios_unica
  on employees (firma_disciplinarios)
  where firma_disciplinarios;

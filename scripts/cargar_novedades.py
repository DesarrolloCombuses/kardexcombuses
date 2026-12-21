"""Carga el reporte de novedades de Buk en kardex_novedades (indicador 2).

QUÉ ES ESTO
    El ausentismo del tablero de Gerencia sale de las novedades de nómina
    -- incapacidades, licencias, permisos e inasistencias ya aprobadas --,
    no de los turnos sin marcación. Ver sql/novedades_ausentismo_2026-12-21.sql.

CÓMO SE USA
    1. En Buk: "Nuevo reporte de Novedades", rango desde el 2026-05-01 hasta
       el último día del mes que se quiere cerrar. Bajarlo en Excel.
    2. python scripts/cargar_novedades.py "C:\\ruta\\al\\archivo.xlsx"
    3. supabase db query --linked --file <el .sql que imprime>
    4. BORRAR ese .sql: lleva cédulas y nombres.

POR QUÉ GENERA UN .sql EN VEZ DE ESCRIBIR DIRECTO
    Para que lo que se va a escribir se pueda leer antes de escribirlo, y
    para no tener que meterle credenciales de la base a un script que lee un
    Excel. El .sql sale al lado del script; NO va al repositorio, que es
    público.

QUÉ PASA SI SE CARGA DOS VECES
    Nada: la llave es (cédula, fecha de inicio, tipo) y lo que ya está se
    actualiza en vez de duplicarse. Por eso el reporte se baja SIEMPRE desde
    el 2026-05-01: así una novedad corregida en Buk se corrige también acá.
"""

import openpyxl, re, io, os, sys
from datetime import date

if len(sys.argv) < 2:
    raise SystemExit("Uso: python scripts/cargar_novedades.py <archivo.xlsx>")
RUTA = sys.argv[1]
# El .sql sale AL LADO DEL EXCEL, nunca dentro del repositorio: lleva cédulas
# y nombres, y el repositorio es público. Que la salida caiga sola en una
# carpeta versionada es la clase de descuido que no avisa.
SALIDA = os.path.join(os.path.dirname(os.path.abspath(RUTA)), "carga_novedades.sql")

wb = openpyxl.load_workbook(RUTA, data_only=True)
ws = wb.worksheets[0]

# El rango del reporte viene en las filas 3 y 4 de la cabecera.
cab = {}
for f in ws.iter_rows(min_row=1, max_row=5, max_col=1, values_only=True):
    t = str(f[0] or '')
    m = re.search(r'Fecha (Desde|Hasta):\s*(\d{2})/(\d{2})/(\d{4})', t)
    if m:
        cab[m.group(1)] = f"{m.group(4)}-{m.group(3)}-{m.group(2)}"
if 'Desde' not in cab or 'Hasta' not in cab:
    raise SystemExit("No se pudo leer el rango del reporte en la cabecera")
print("rango del reporte:", cab['Desde'], "a", cab['Hasta'])

def q(v):
    if v is None or str(v).strip() == '':
        return 'null'
    return "'" + str(v).strip().replace("'", "''") + "'"

filas = []
for f in ws.iter_rows(min_row=7, values_only=True):
    if not f or not f[0]:
        continue
    ced = re.sub(r'\D', '', str(f[0]))
    ini = f[7]
    ini = ini.date() if hasattr(ini, 'date') else ini
    dias = int(float(f[5] or 0))
    if not ced or not ini or dias <= 0:
        continue
    filas.append((ced, str(f[1] or ''), str(f[9] or ''), f[10], f[2], f[3],
                  ini.isoformat(), dias, int(float(f[4] or 0)), f[6]))

print("filas a cargar:", len(filas))

with io.open(SALIDA, 'w', encoding='utf-8', newline='') as out:
    out.write("begin;\n")
    for (ced, nom, tipo, causa, cod, desc, ini, dias, rango, estado) in filas:
        out.write(
            "insert into kardex_novedades (cedula, employee_id, nombre, tipo, causa, "
            "codigo_tipo, descripcion, fecha_inicio, dias, dias_en_rango, estado, "
            "corte_desde, corte_hasta, fuente, cargado_por) values ("
            f"{q(ced)}, (select e.id from employees e where regexp_replace(coalesce(e.cedula,''),'\\D','','g') = {q(ced)} limit 1), "
            f"{q(nom)}, {q(tipo)}, {q(causa)}, {q(cod)}, {q(desc)}, '{ini}', {dias}, {rango}, {q(estado)}, "
            f"'{cab['Desde']}', '{cab['Hasta']}', 'buk-novedades', 'Carga inicial 2026-12-21')\n"
            "on conflict (cedula, fecha_inicio, tipo) do update set "
            "dias = excluded.dias, dias_en_rango = excluded.dias_en_rango, "
            "causa = excluded.causa, estado = excluded.estado, "
            "corte_desde = excluded.corte_desde, corte_hasta = excluded.corte_hasta, "
            "employee_id = excluded.employee_id, cargado_en = now();\n")
    out.write("select count(*)::text as filas_en_la_tabla, "
              "count(employee_id)::text as con_empleado_resuelto from kardex_novedades;\n")
    out.write("commit;\n")
print("SQL generado en", SALIDA)

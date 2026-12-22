"""Carga los accidentes de trabajo del libro de SST en kardex_accidentes (indicador 8).

QUÉ ES ESTO
    El indicador 8 del tablero de Gerencia sale de los accidentes
    registrados uno por uno. Este script lee la hoja CARACTERIZACION del
    libro "Indicadores SGSST" que ya lleva SST y la convierte en un .sql.
    Ver sql/accidentalidad_2026-12-21.sql y sql/accidentalidad_formato_sst_2026-12-22.sql.

CÓMO SE USA
    1. python scripts/cargar_accidentes.py "C:\\ruta\\Indicadores SGSST 2026.xlsx"
    2. Leer el .sql que imprime (sale AL LADO del Excel).
    3. supabase db query --linked --file <ese .sql>
    4. BORRAR ese .sql: lleva cédulas y nombres.

POR QUÉ GENERA UN .sql EN VEZ DE ESCRIBIR DIRECTO
    Para poder leer lo que se va a escribir antes de escribirlo, y para no
    meterle credenciales de la base a un script que lee un Excel. El .sql NO
    va al repositorio, que es público.

QUÉ PASA SI SE CARGA DOS VECES
    Nada: la llave es (cédula, fecha del accidente) y lo que ya está se
    actualiza en vez de duplicarse. Por eso se puede volver a correr cada vez
    que SST complete los días de incapacidad o cierre una investigación.

LO QUE EL SCRIPT NO HACE
    No inventa la cédula. Una fila sin cédula o sin fecha se salta y se
    reporta al final: cargarla con la persona en blanco la dejaría sin
    contarle a nadie, que es como está hoy el problema en Incapacidades.
"""

import openpyxl, io, os, sys, re
from datetime import date, datetime, time

if len(sys.argv) < 2:
    raise SystemExit("Uso: python scripts/cargar_accidentes.py <archivo.xlsx>")
RUTA = sys.argv[1]
# El .sql sale AL LADO DEL EXCEL, nunca dentro del repositorio: lleva cédulas
# y nombres, y el repositorio es público.
SALIDA = os.path.join(os.path.dirname(os.path.abspath(RUTA)), "carga_accidentes.sql")

HOJA = "CARACTERIZACION"
# read_only NO es por tamano: el libro de SST trae graficos cuyo XML openpyxl
# rechaza al abrirlo normal ("Unable to read workbook... invalid XML", por un
# pitchFamily fuera de rango en una fuente). En solo lectura no toca los
# dibujos y abre sin problema. Si algun dia hay que escribir en el libro, ese
# error va a reaparecer: no es el archivo, es el parser.
wb = openpyxl.load_workbook(RUTA, data_only=True, read_only=True)
if HOJA not in wb.sheetnames:
    raise SystemExit(
        f"El libro no tiene la hoja '{HOJA}'. Hojas que trae: {', '.join(wb.sheetnames)}")
ws = wb[HOJA]

# La fila 2 es el encabezado (la 1 es el título del cuadro). Se buscan las
# columnas POR NOMBRE y no por posición: SST reordena columnas entre versiones
# del libro, y leer por posición cargaría el cargo en el lugar del diagnóstico
# sin que nada falle.
filas = list(ws.iter_rows(min_row=2, values_only=True))
if not filas:
    raise SystemExit(f"La hoja '{HOJA}' está vacía.")
encabezado = [("" if c is None else str(c)).strip().upper() for c in filas[0]]


def columna(*claves, obligatoria=True):
    """Índice de la primera columna cuyo encabezado contenga todas las claves."""
    for i, nombre in enumerate(encabezado):
        if all(k in nombre for k in claves):
            return i
    if obligatoria:
        raise SystemExit(
            "No encuentro la columna " + " + ".join(claves)
            + ".\nEncabezados que leí: " + " | ".join(h for h in encabezado if h))
    return None


COL = {
    "fecha": columna("FECHA", "ACCIDENTE"),
    "cedula": columna("CEDULA"),
    "nombre": columna("NOMBRE"),
    "contrato": columna("TIPO", "CONTRATO", obligatoria=False),
    "cargo": columna("CARGO", obligatoria=False),
    "vinculacion": columna("VINCULACION", obligatoria=False),
    "tipo_evento": columna("TIPO DE EVENTO (AT", obligatoria=False),
    "area": columna("AREA", obligatoria=False) or columna("SECCI", obligatoria=False),
    "lugar": columna("LUGAR", obligatoria=False),
    "descripcion": columna("DESCRIPCION", obligatoria=False),
    "dias_perdidos": columna("DIAS PERDIDOS", obligatoria=False),
    "dias_cargados": columna("DIAS CARGADOS", obligatoria=False),
    "origen": columna("ORIGEN", obligatoria=False),
    "tipo_accidente": columna("TIPO", "EVENTO", obligatoria=False),
    "tipo_lesion": columna("TIPO DE LESION", obligatoria=False),
    "agente": columna("AGENTE", obligatoria=False),
    "parte": columna("PARTE DEL CUERPO", obligatoria=False),
    "investigado": columna("ACCIDENTE INVESTIGADO", obligatoria=False),
    "inv_arl": columna("INVESTIGACION ENVIADA", obligatoria=False),
    "causas_inm": columna("CAUSAS INMEDIATAS", obligatoria=False),
    "causas_bas": columna("CAUSAS BASICAS", obligatoria=False),
    "accion": columna("ACCION A IMPLEMENTAR", obligatoria=False),
    "fecha_ejec": columna("FECHA EJECUCION", obligatoria=False),
    "responsable": columna("RESPONSABLE", obligatoria=False),
    "fecha_seg": columna("FECHA SEGUIMIENTO", obligatoria=False),
    "plan": columna("PLAN DE ACCION EJECUTADO", obligatoria=False),
    "observaciones": columna("OBSERVACIONES", obligatoria=False),
    "evidencia": columna("EVIDENCIA", obligatoria=False),
}


def val(fila, clave):
    i = COL.get(clave)
    if i is None or i >= len(fila):
        return None
    v = fila[i]
    if v is None:
        return None
    if isinstance(v, str):
        v = v.strip()
        return v or None
    return v


def texto(fila, clave):
    v = val(fila, clave)
    return None if v is None else str(v).strip() or None


def a_fecha(v):
    if v is None:
        return None
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    s = str(v).strip()
    for patron, orden in (
        (r"^(\d{4})-(\d{2})-(\d{2})", (1, 2, 3)),
        (r"^(\d{1,2})/(\d{1,2})/(\d{4})", (3, 2, 1)),
    ):
        m = re.match(patron, s)
        if m:
            a, me, d = (int(m.group(i)) for i in orden)
            try:
                return date(a, me, d)
            except ValueError:
                return None
    return None


def a_entero(v):
    if v is None:
        return 0
    try:
        n = int(float(str(v).strip().replace(",", ".")))
    except (TypeError, ValueError):
        return 0
    return max(n, 0)


def a_bool(v):
    if v is None:
        return False
    return str(v).strip().upper() in ("SI", "SÍ", "S", "TRUE", "X", "1")


def sql_txt(v):
    if v is None:
        return "null"
    return "'" + str(v).replace("'", "''") + "'"


def sql_fecha(v):
    f = a_fecha(v)
    return "null" if f is None else f"date '{f.isoformat()}'"


hoy = date.today()
registros, saltadas, futuras = [], [], []
vistos = set()

for n, fila in enumerate(filas[1:], start=3):
    fecha = a_fecha(val(fila, "fecha"))
    cedula = texto(fila, "cedula")
    if cedula:
        # Las cédulas del libro vienen con saltos de línea y espacios pegados.
        cedula = re.sub(r"\D", "", cedula)
    if not fecha or not cedula:
        if any(c is not None and str(c).strip() for c in fila):
            saltadas.append((n, "sin fecha" if not fecha else "sin cédula"))
        continue
    if fecha > hoy:
        futuras.append((n, fecha))
        continue
    clave = (cedula, fecha)
    if clave in vistos:
        saltadas.append((n, "repetida en el archivo (misma persona y fecha)"))
        continue
    vistos.add(clave)

    # 'IT' solo si el archivo lo dice; cualquier otra cosa se trata como
    # accidente. Equivocarse hacia 'AT' cuenta de más, que se ve; hacia 'IT'
    # desaparecería del indicador sin que nadie lo note.
    crudo = (texto(fila, "tipo_evento") or "").upper()
    tipo_evento = "IT" if "IT" in crudo and "AT" not in crudo else "AT"

    descripcion = texto(fila, "descripcion")
    mortal = bool(descripcion and re.search(r"\bMORTAL|FALLEC|MUERT", descripcion.upper()))

    registros.append({
        "cedula": cedula,
        "nombre": texto(fila, "nombre") or "(sin nombre en el archivo)",
        "cargo": texto(fila, "cargo"),
        "area": texto(fila, "area"),
        "fecha": fecha,
        "tipo_evento": tipo_evento,
        "tipo_contrato": texto(fila, "contrato"),
        "tipo_vinculacion": texto(fila, "vinculacion"),
        "lugar": texto(fila, "lugar"),
        "descripcion": descripcion,
        "dias_perdidos": a_entero(val(fila, "dias_perdidos")),
        "dias_cargados": a_entero(val(fila, "dias_cargados")),
        "mortal": mortal,
        "origen_peligro": texto(fila, "origen"),
        "tipo_accidente": texto(fila, "tipo_accidente"),
        "tipo_lesion": texto(fila, "tipo_lesion"),
        "agente": texto(fila, "agente"),
        "parte_cuerpo": texto(fila, "parte"),
        "investigado": a_bool(val(fila, "investigado")),
        "investigacion_arl": a_bool(val(fila, "inv_arl")),
        "causas_inmediatas": texto(fila, "causas_inm"),
        "causas_basicas": texto(fila, "causas_bas"),
        "accion_implementar": texto(fila, "accion"),
        "fecha_ejecucion_esperada": val(fila, "fecha_ejec"),
        "responsable": texto(fila, "responsable"),
        "fecha_seguimiento": val(fila, "fecha_seg"),
        "plan_ejecutado": texto(fila, "plan"),
        "observaciones": texto(fila, "observaciones"),
        "evidencia": texto(fila, "evidencia"),
    })

if not registros:
    raise SystemExit("No encontré ninguna fila con cédula y fecha. No escribo nada.")

lineas = [
    "-- Generado por scripts/cargar_accidentes.py. LLEVA CEDULAS Y NOMBRES:",
    "-- no commitear, y borrarlo despues de correrlo.",
    "begin;",
    "",
]
for r in registros:
    lineas.append(
        "insert into kardex_accidentes (cedula, nombre, cargo, area, fecha_accidente,\n"
        "  tipo_evento, tipo_contrato, tipo_vinculacion, lugar, descripcion,\n"
        "  dias_perdidos, dias_cargados, mortal, origen_peligro, tipo_accidente,\n"
        "  tipo_lesion, agente, parte_cuerpo, investigado, investigacion_arl,\n"
        "  causas_inmediatas, causas_basicas, accion_implementar,\n"
        "  fecha_ejecucion_esperada, responsable, fecha_seguimiento, plan_ejecutado,\n"
        "  observaciones, evidencia, employee_id, registrado_por_nombre)\n"
        "values (" + ", ".join([
            sql_txt(r["cedula"]), sql_txt(r["nombre"]), sql_txt(r["cargo"]), sql_txt(r["area"]),
            f"date '{r['fecha'].isoformat()}'",
            sql_txt(r["tipo_evento"]), sql_txt(r["tipo_contrato"]), sql_txt(r["tipo_vinculacion"]),
            sql_txt(r["lugar"]), sql_txt(r["descripcion"]),
            str(r["dias_perdidos"]), str(r["dias_cargados"]), "true" if r["mortal"] else "false",
            sql_txt(r["origen_peligro"]), sql_txt(r["tipo_accidente"]),
            sql_txt(r["tipo_lesion"]), sql_txt(r["agente"]), sql_txt(r["parte_cuerpo"]),
            "true" if r["investigado"] else "false",
            "true" if r["investigacion_arl"] else "false",
            sql_txt(r["causas_inmediatas"]), sql_txt(r["causas_basicas"]),
            sql_txt(r["accion_implementar"]), sql_fecha(r["fecha_ejecucion_esperada"]),
            sql_txt(r["responsable"]), sql_fecha(r["fecha_seguimiento"]),
            sql_txt(r["plan_ejecutado"]), sql_txt(r["observaciones"]), sql_txt(r["evidencia"]),
        ]) + ",\n"
        "  (select id from employees where cedula = " + sql_txt(r["cedula"]) + " limit 1),\n"
        "  'Cargue del libro de SST')\n"
        "on conflict (cedula, fecha_accidente) do update set\n"
        "  nombre = excluded.nombre, cargo = excluded.cargo, area = excluded.area,\n"
        "  tipo_evento = excluded.tipo_evento, tipo_contrato = excluded.tipo_contrato,\n"
        "  tipo_vinculacion = excluded.tipo_vinculacion, lugar = excluded.lugar,\n"
        "  descripcion = excluded.descripcion, dias_perdidos = excluded.dias_perdidos,\n"
        "  dias_cargados = excluded.dias_cargados, mortal = excluded.mortal,\n"
        "  origen_peligro = excluded.origen_peligro, tipo_accidente = excluded.tipo_accidente,\n"
        "  tipo_lesion = excluded.tipo_lesion, agente = excluded.agente,\n"
        "  parte_cuerpo = excluded.parte_cuerpo, investigado = excluded.investigado,\n"
        "  investigacion_arl = excluded.investigacion_arl,\n"
        "  causas_inmediatas = excluded.causas_inmediatas,\n"
        "  causas_basicas = excluded.causas_basicas,\n"
        "  accion_implementar = excluded.accion_implementar,\n"
        "  fecha_ejecucion_esperada = excluded.fecha_ejecucion_esperada,\n"
        "  responsable = excluded.responsable, fecha_seguimiento = excluded.fecha_seguimiento,\n"
        "  plan_ejecutado = excluded.plan_ejecutado, observaciones = excluded.observaciones,\n"
        "  evidencia = excluded.evidencia, employee_id = excluded.employee_id,\n"
        "  actualizado_en = now();\n")

lineas.append("commit;")
io.open(SALIDA, "w", encoding="utf-8", newline="\n").write("\n".join(lineas))

# El resumen NO imprime cédulas ni nombres: se mira en consola y a veces se
# pega en un chat.
at = sum(1 for r in registros if r["tipo_evento"] == "AT")
print(f"Filas leídas de la hoja {HOJA}: {len(filas) - 1}")
print(f"Accidentes y eventos a cargar: {len(registros)}  ({at} AT, {len(registros) - at} IT)")
print(f"Días perdidos en total: {sum(r['dias_perdidos'] for r in registros)}")
print(f"Días cargados en total: {sum(r['dias_cargados'] for r in registros)}")
print(f"Marcados como mortales: {sum(1 for r in registros if r['mortal'])}")
if futuras:
    print(f"\nSALTADAS por fecha futura: {len(futuras)} (filas {[n for n, _ in futuras][:10]})")
if saltadas:
    print(f"\nSALTADAS: {len(saltadas)}")
    for n, por in saltadas[:15]:
        print(f"   fila {n}: {por}")
print(f"\nSQL escrito en: {SALIDA}")
print("Revisalo, corrélo con: supabase db query --linked --file <ruta>")
print("Y BORRALO despues: lleva cédulas y nombres.")

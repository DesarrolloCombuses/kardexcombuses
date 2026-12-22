"""Baja la CIE-10 oficial de SISPRO y genera la carga de kardex_cie10.

QUÉ ES ESTO
    El catálogo de diagnósticos de Incapacidades. SST no escribe el
    diagnóstico: lo escoge de aquí, y el nombre sale del catálogo. Ver
    sql/incapacidades_cie10_2026-12-22.sql.

DE DÓNDE SALE
    La tabla de referencia «CIE10» del Ministerio de Salud, publicada en
    SISPRO (estándar del Ministerio, la misma que usan las EPS y los RIPS):
    https://web.sispro.gov.co/WebPublico/Consultas/ConsultarDetalleReferenciaBasica.aspx?Code=CIE10

    El botón «Exportar a Excel» de esa página manda el archivo por correo, así
    que el script lee la tabla en pantalla, de a 2.000 filas por página (son
    unas 12.600: 7 páginas). Espera un par de segundos entre página y página.

CÓMO SE USA
    1. python scripts/cargar_cie10.py
    2. supabase db query --linked --file sql/import_cie10.sql
    Se puede volver a correr cuando el Ministerio actualice la tabla: lo que ya
    está se actualiza y lo nuevo se agrega. No se borra ningún código, porque
    puede haber incapacidades viejas que lo usen.

    Con --json RUTA lee una descarga guardada en vez de ir a SISPRO, y con
    --guardar RUTA deja guardada la descarga (para revisarla o repetir).

SOBRE LO QUE SE BAJA
    Es una página de internet: cada fila se valida antes de escribirla en el
    .sql (código con el formato del catálogo, textos sin caracteres de
    control, sexo A/F/M) y los textos se escapan. Si algo no cuadra, el script
    se detiene en vez de cargar a medias.
"""

import html
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime

URL = ("https://web.sispro.gov.co/WebPublico/Consultas/"
       "ConsultarDetalleReferenciaBasica.aspx?Code=CIE10")
CAMPO = "ctl00$cntContenido$"
PAGINADOR = CAMPO + "dpggrvTablaReferencia$"


def argumento(nombre):
    if nombre in sys.argv:
        i = sys.argv.index(nombre)
        if i + 1 < len(sys.argv):
            return sys.argv[i + 1]
        raise SystemExit(f"Falta la ruta después de {nombre}")
    return None


def ocultos(pagina):
    campos = {}
    for m in re.finditer(r'<input[^>]*type="hidden"[^>]*>', pagina):
        n = re.search(r'name="([^"]+)"', m.group(0))
        v = re.search(r'value="([^"]*)"', m.group(0))
        if n:
            campos[n.group(1)] = html.unescape(v.group(1)) if v else ""
    return campos


def formulario(pagina, tamano):
    c = ocultos(pagina)
    c[CAMPO + "txtBuscarCodigo"] = ""
    c[CAMPO + "txtBuscarNombre"] = ""
    c[CAMPO + "TxtEmail"] = ""
    c[PAGINADOR + "ddlPageSize"] = tamano
    return c


def celda(td):
    if 'type="checkbox"' in td:
        return "1" if "checked" in td else "0"
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", td))).strip()


def filas_de(pagina):
    m = re.search(r'<table[^>]*id="ctl00_cntContenido_grvTablaReferencia".*?</table>',
                  pagina, re.S)
    if not m:
        raise SystemExit("La página de SISPRO no trae la tabla: ¿cambió el sitio?")
    trs = re.findall(r"<tr[^>]*>(.*?)</tr>", m.group(0), re.S)
    cab = [celda(x) for x in re.findall(r"<th[^>]*>(.*?)</th>", trs[0], re.S)]
    filas = []
    for tr in trs[1:]:
        tds = re.findall(r"<td[^>]*>(.*?)</td>", tr, re.S)
        if len(tds) == len(cab):
            filas.append([celda(x) for x in tds])
    return cab, filas


def total_anunciado(pagina):
    m = re.search(r"Items\s*(?:<[^>]+>\s*)*([0-9][0-9.,]*)", pagina)
    return int(re.sub(r"[.,]", "", m.group(1))) if m else None


def bajar():
    abridor = urllib.request.build_opener(urllib.request.HTTPCookieProcessor())
    abridor.addheaders = [("User-Agent", "Mozilla/5.0 (cargador CIE-10)")]

    def pedir(datos=None):
        cuerpo = urllib.parse.urlencode(datos).encode() if datos else None
        return abridor.open(URL, data=cuerpo, timeout=180).read().decode("utf-8", "replace")

    pagina = pedir()
    total = total_anunciado(pagina)
    datos = formulario(pagina, "2000")
    datos["__EVENTTARGET"] = PAGINADOR + "ddlPageSize"
    pagina = pedir(datos)

    cabecera, todas = None, []
    for n in range(1, 20):
        cabecera, filas = filas_de(pagina)
        print(f"página {n}: {len(filas)} filas ({filas[0][1] if filas else '-'}"
              f" a {filas[-1][1] if filas else '-'})", flush=True)
        todas.extend(filas)
        if not filas or (total and len(todas) >= total) or len(filas) < 2000:
            break
        datos = formulario(pagina, "2000")
        datos["__EVENTTARGET"] = PAGINADOR + "imgNext"
        time.sleep(2)
        pagina = pedir(datos)
    if total and len(todas) != total:
        raise SystemExit(f"SISPRO anuncia {total} filas y se leyeron {len(todas)}: no se carga.")
    return {"cabecera": cabecera, "filas": todas, "bajado_en": datetime.now().isoformat()}


CONTROL = re.compile(r"[\x00-\x1f\x7f]")


def texto(v, maximo=400):
    v = (v or "").strip()
    if CONTROL.search(v) or len(v) > maximo:
        raise SystemExit(f"Texto raro en la descarga, no se carga: {v[:80]!r}")
    return v


def sql_texto(v):
    return "null" if v == "" else "'" + v.replace("'", "''") + "'"


def fecha_sispro(v):
    m = re.match(r"(\d{1,2})/(\d{1,2})/(\d{4})", v or "")
    return f"{m.group(3)}-{int(m.group(1)):02d}-{int(m.group(2)):02d}" if m else ""


def main():
    origen = argumento("--json")
    salida = argumento("--salida") or "sql/import_cie10.sql"
    descarga = json.load(open(origen, encoding="utf-8")) if origen else bajar()
    guardar = argumento("--guardar")
    if guardar:
        json.dump(descarga, open(guardar, "w", encoding="utf-8"), ensure_ascii=False)

    cab = descarga["cabecera"]
    ix = {c: i for i, c in enumerate(cab)}
    for c in ("Codigo", "Nombre", "Descripcion", "Habilitado", "Extra_V",
              "Extra_VI:Capitulo", "Extra_X:Sexo", "Fecha_Actualizacion"):
        if c not in ix:
            raise SystemExit(f"La tabla de SISPRO ya no trae la columna {c}: revisar el script.")

    vistos, valores = set(), []
    for f in descarga["filas"]:
        codigo = texto(f[ix["Codigo"]], 4).upper()
        if not re.fullmatch(r"[A-Z][0-9]{2}[0-9X]", codigo):
            raise SystemExit(f"Código con formato inesperado: {codigo!r}")
        if codigo in vistos:
            raise SystemExit(f"Código repetido en la descarga: {codigo}")
        vistos.add(codigo)
        if f[ix["Habilitado"]].upper() not in ("SI", "SÍ", "1"):
            continue
        nombre = texto(f[ix["Nombre"]])
        if not nombre:
            raise SystemExit(f"El código {codigo} viene sin nombre.")
        sexo = texto(f[ix["Extra_X:Sexo"]], 1).upper()
        if sexo not in ("A", "F", "M"):
            raise SystemExit(f"Sexo inesperado en {codigo}: {sexo!r}")
        categoria_codigo = texto(f[ix["Extra_VI:Capitulo"]], 4).upper()
        if categoria_codigo and not re.fullmatch(r"[A-Z][0-9]{2}", categoria_codigo):
            categoria_codigo = ""
        valores.append("(" + ", ".join([
            sql_texto(codigo),
            sql_texto(nombre),
            sql_texto(categoria_codigo),
            sql_texto(texto(f[ix["Descripcion"]])),
            sql_texto(texto(f[ix["Extra_V"]])),
            sql_texto(sexo),
            sql_texto(fecha_sispro(f[ix["Fecha_Actualizacion"]])),
        ]) + ")")

    if len(valores) < 10000:
        raise SystemExit(f"Solo {len(valores)} códigos habilitados: la descarga parece incompleta.")

    with open(salida, "w", encoding="utf-8", newline="\n") as s:
        s.write("-- CIE-10 de SISPRO (Ministerio de Salud). Generado por scripts/cargar_cie10.py\n")
        s.write(f"-- {len(valores)} códigos habilitados.\n")
        s.write("begin;\n")
        for i in range(0, len(valores), 1000):
            s.write("insert into kardex_cie10 (codigo, nombre, categoria_codigo, categoria,"
                    " capitulo, sexo, fuente_actualizada) values\n")
            s.write(",\n".join(valores[i:i + 1000]))
            s.write("\non conflict (codigo) do update set nombre = excluded.nombre,"
                    " categoria_codigo = excluded.categoria_codigo,"
                    " categoria = excluded.categoria, capitulo = excluded.capitulo,"
                    " sexo = excluded.sexo, fuente_actualizada = excluded.fuente_actualizada,"
                    " cargado_en = now();\n")
        s.write("commit;\n")
    print(f"{len(valores)} códigos -> {salida}")
    print(f"Siguiente: supabase db query --linked --file {salida}")


if __name__ == "__main__":
    main()

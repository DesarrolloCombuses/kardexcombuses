// Genera el cuerpo de una citación a descargos (.docx) a partir del JSON.
//
// Port literal de scripts/generar_citacion.js del kit de Gestión Humana
// (kit_citaciones_descargos). Los textos fijos, el orden de las secciones,
// las fuentes, los márgenes y las medidas del anexo son los del formato
// APROBADO: no se cambian aquí. Si el formato tiene que cambiar, cambia
// primero en el kit y este port lo sigue.
//
// Diferencia con el original: allá las evidencias se leen del disco con
// fs.readFileSync; acá llegan ya en memoria (`e.datos`), porque esto corre en
// una Edge Function y no hay disco donde buscarlas.
//
// Está en JavaScript plano y no en TypeScript a propósito: así el MISMO
// archivo corre en Deno (la función) y en Chrome (el arnés que lo compara
// contra el caso de referencia del kit). Un port que solo se puede probar
// copiándolo es un port que nadie prueba.
import {
  AlignmentType,
  BorderStyle,
  Document,
  ImageRun,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "npm:docx@9.5.0";

// Los binarios llegan como Uint8Array, no como Buffer: no hay readUInt32BE.
const u32 = (d, i) =>
  ((d[i] << 24) | (d[i + 1] << 16) | (d[i + 2] << 8) | d[i + 3]) >>> 0;
const u16 = (d, i) => (d[i] << 8) | d[i + 1];

const esPng = (d) => d.length > 24 && u32(d, 0) === 0x89504e47;
const extDe = (e) => (e.datos && esPng(e.datos) ? "png" : "jpg");

// Alto y ancho reales del archivo. Sin esto no se sabe si una captura es
// vertical (van de 3 por fila) u horizontal (va sola, a lo ancho).
function dims(e) {
  const data = e.datos;
  let w = e.ancho_px, h = e.alto_px;
  if (!(w && h) && esPng(data)) {
    w = u32(data, 16);
    h = u32(data, 20);
  }
  if (!(w && h) && data[0] === 0xff) { // JPEG: buscar marcador SOF
    for (let i = 2; i < data.length - 9;) {
      const m = data[i + 1], len = u16(data, i + 2);
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) {
        h = u16(data, i + 5);
        w = u16(data, i + 7);
        break;
      }
      i += 2 + len;
    }
  }
  return { w, h };
}

export async function generarCuerpo(D) {
  // Validación mínima (ver formatos/datos_citacion.schema.json del kit).
  const errores = [];
  for (
    const k of ["fecha_citacion", "trabajador", "fecha_descargos", "hora_descargos",
      "fecha_conocimiento", "origen_informe", "hechos", "normas", "pruebas", "firmante"]
  ) {
    const v = D[k];
    if (v === undefined || v === "" || (Array.isArray(v) && !v.length)) {
      errores.push(`Falta el campo "${k}"`);
    }
  }
  if (D.trabajador) {
    for (const k of ["nombre", "cedula", "cargo"]) {
      if (!D.trabajador[k]) errores.push(`Falta trabajador.${k}`);
    }
  }
  // El firmante NO tiene valor por defecto: el kit trae uno escrito, pero el
  // ERP resuelve por cargo quién firma hoy, y un nombre quemado acá seguiría
  // firmando citaciones cuando esa persona ya no esté.
  if (D.firmante && (!D.firmante.nombre || !D.firmante.cedula)) {
    errores.push("Falta firmante.nombre o firmante.cedula");
  }
  if (D.hora_descargos && !/^\d{1,2}:\d{2} (a\. m\.|p\. m\.)$/.test(D.hora_descargos)) {
    errores.push(`hora_descargos debe ser como "11:00 a. m." (recibido: "${D.hora_descargos}")`);
  }
  (D.hechos || []).forEach((h, i) => {
    if (!/^Presunt[oa] /.test(h.titulo || "")) {
      errores.push(`hechos[${i}].titulo debe empezar por "Presunto/Presunta"`);
    }
  });
  (D.evidencias || []).forEach((e, i) => {
    if (!e.datos || !e.datos.length) errores.push(`La evidencia ${e.archivo || i} llegó vacía`);
    if (!e.leyenda) errores.push(`La evidencia ${e.archivo || i} no trae leyenda`);
  });
  if (errores.length) throw new Error("Datos inválidos:\n - " + errores.join("\n - "));

  const F = "Arial", S = 22;
  const run = (t, o = {}) =>
    new TextRun({ text: t, font: F, size: S, bold: o.bold, highlight: o.hl ? "yellow" : undefined });
  const p = (parts, o = {}) =>
    new Paragraph({
      alignment: o.align || AlignmentType.JUSTIFIED,
      spacing: { after: o.after ?? 160, before: o.before ?? 0, line: 264 },
      indent: o.indent ? { left: o.indent } : undefined,
      keepNext: o.keepNext,
      pageBreakBefore: o.pageBreakBefore,
      children: (Array.isArray(parts) ? parts : [parts]).map((t) =>
        typeof t === "string" ? run(t, { bold: o.bold }) : t
      ),
    });
  const L = AlignmentType.LEFT;
  const item = (n, t) => p([run(n + " ", { bold: true }), run(t)], { indent: 360, after: 80 });
  const head = (t) => p(t, { bold: true, before: 200, after: 100, keepNext: true });

  const T = D.trabajador;
  const body = [
    p(`Medellín, ${D.fecha_citacion}`, { after: 240 }),
    p([run(`${T.tratamiento || "Señor(a)"} `), run(T.nombre.toUpperCase(), { bold: true })], { after: 60, align: L }),
    p(`C.C. ${T.cedula}`, { after: 60, align: L }),
    p(`Cargo: ${T.cargo}`, { after: 60, align: L }),
    p(`Ciudad: ${T.ciudad || "Medellín"}`, { after: 240, align: L }),
    p("ASUNTO: CITACIÓN A DILIGENCIA DE DESCARGOS", { bold: true, after: 240 }),
    p([
      run("Con el fin de dar cumplimiento al artículo 115 del Código Sustantivo del Trabajo y al artículo 106 del Reglamento Interno de Trabajo de COMBUSES S.A., se le informa la apertura de proceso disciplinario y se le cita a diligencia de descargos para el día "),
      run(`${D.fecha_descargos} a las ${D.hora_descargos}`, { bold: true }),
      run(` en ${D.lugar || "las instalaciones de COMBUSES S.A., ante la Coordinación de Gestión Humana"}, con el fin de que rinda su versión sobre los hechos que fueron puestos en conocimiento de la empresa el pasado ${D.fecha_conocimiento}, ${D.origen_informe}, de la siguiente manera:`),
    ]),
    ...D.hechos.map((h, i) => p([run(`${i + 1}. ${h.titulo}. `, { bold: true }), run(h.texto)])),
    p(`Estas conductas presuntamente transgreden el Reglamento Interno de Trabajo, ${D.incluir_manual === false ? "el contrato de trabajo y" : "el contrato de trabajo, el manual de funciones y"} el Código Sustantivo del Trabajo, en los siguientes artículos:`, { before: 120 }),
    head(D.incluir_manual === false ? "CONTRATO DE TRABAJO" : "CONTRATO DE TRABAJO Y MANUAL DE FUNCIONES"),
    ...(D.contrato && D.contrato.length
      ? D.contrato.map((t) => p(t))
      : [p([run(D.incluir_manual === false
        ? "[Gestión Humana: insertar aquí la cláusula de objeto y las obligaciones del contrato de trabajo del trabajador.]"
        : "[Gestión Humana: insertar aquí la cláusula de objeto y las obligaciones del contrato de trabajo, y las funciones del cargo según el manual de funciones / perfil del cargo.]",
        { hl: true })])]),
  ];

  for (const bloque of D.normas) {
    body.push(head(bloque.titulo));
    for (const sec of bloque.secciones) {
      if (sec.capitulo) body.push(p(sec.capitulo, { bold: true, after: 60, keepNext: true }));
      if (sec.encabezado) body.push(p(sec.encabezado, { bold: true, after: 80, keepNext: true }));
      for (const it of sec.items || []) body.push(item(it.num, it.texto));
    }
    if (bloque.nota) body.push(p(bloque.nota, { before: 120 }));
  }

  body.push(head("PRUEBAS"));
  body.push(p("La empresa cuenta con las siguientes pruebas, que se le ponen de presente para que ejerza su derecho a la defensa" + (D.evidencias?.length ? " (se adjuntan como anexo):" : ":"), { keepNext: true }));
  D.pruebas.forEach((t, i) => body.push(item(String.fromCharCode(97 + i) + ")", t)));
  if (D.hay_video || (D.evidencias || []).some((e) => e.tipo === "video")) {
    body.push(p("Las pruebas en video se encuentran a su disposición en la Coordinación de Gestión Humana de COMBUSES S.A., en su formato original, para que pueda consultarlas antes de la diligencia de descargos. En el anexo se incluyen fotogramas de referencia.", { before: 120 }));
  }
  body.push(p("De conformidad con el artículo 106 del Reglamento Interno de Trabajo, usted cuenta con cinco (5) días hábiles, contados a partir del recibo de la presente citación, para controvertir las pruebas o allegar las que considere pertinentes y conducentes para esclarecer los hechos, las cuales serán practicadas en la diligencia de descargos.", { before: 160 }));
  body.push(p("Recuerde que puede presentarse a la diligencia con dos personas, quienes actuarán como testigos de los descargos, los cuales tienen el fin único de observar el cumplimiento de las garantías constitucionales y legales en el proceso disciplinario que actualmente se tramita. Los mismos no tendrán ni voz ni voto en la diligencia, salvo que vayan a rendir testimonio como pruebas para su defensa."));
  body.push(p("La no comparecencia a los descargos constituye la renuncia a rendir las declaraciones sobre lo sucedido por parte del trabajador, entendiéndose así la renuncia a su derecho a la defensa.", { keepNext: true }));
  body.push(p("", { after: 200, keepNext: true }));

  const nb = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
  const noB = { top: nb, bottom: nb, left: nb, right: nb, insideHorizontal: nb, insideVertical: nb };
  const cB = { top: nb, bottom: nb, left: nb, right: nb };
  const cell = (lines, w) =>
    new TableCell({
      width: { size: w, type: WidthType.DXA },
      borders: cB,
      // Un renglon puede venir ya armado como Paragraph -- la firma
      // escaneada -- en vez de como texto.
      children: lines.map((l) => (typeof l === "string" ? p(l, { align: L, after: 40 }) : l)),
    });
  const Fm = D.firmante;

  // El espacio que va encima de la raya: la firma escaneada si la hay, y si
  // no los renglones en blanco de siempre para firmarla a mano.
  //
  // Esto se aparta del kit a proposito, y es el unico sitio donde pasa: en
  // el kit la raya sale siempre vacia. Pero los demas documentos
  // disciplinarios del ERP ya salen con la firma estampada, y que la
  // citacion fuera la unica que no obligaba a imprimirla, firmarla y
  // escanearla para algo que el sistema ya sabe hacer. El nombre y la
  // cedula debajo no se tocan: siguen siendo los del formato aprobado.
  const espacioFirma = () => {
    const f = Fm.firma;
    if (!f || !f.datos || !f.datos.length) return ["", "", ""];
    const { w, h } = dims(f);
    // La raya mide 190 pt. La firma se mete dentro de ese ancho y no pasa de
    // 48 pt de alto, que es lo que cabe sin empujar el nombre a otra pagina.
    const k = Math.min(170 / (w || 170), 48 / (h || 48));
    return [
      "",
      new Paragraph({
        alignment: L,
        spacing: { after: 0 },
        children: [
          new ImageRun({
            type: extDe(f),
            data: f.datos,
            transformation: {
              width: Math.round((w || 170) * k),
              height: Math.round((h || 48) * k),
            },
          }),
        ],
      }),
    ];
  };
  body.push(
    new Table({
      width: { size: 9026, type: WidthType.DXA },
      columnWidths: [4513, 4513],
      borders: noB,
      rows: [
        new TableRow({
          cantSplit: true,
          children: [
            cell(["Atentamente,", ...espacioFirma(), "______________________________", `NOMBRE: ${Fm.nombre.toUpperCase()}`, `C.C. ${Fm.cedula}`], 4513),
            cell(["Recibí:", "", "", "", "______________________________", `NOMBRE: ${T.nombre.toUpperCase()}`, `C.C. ${T.cedula}`, "Fecha de recibido: ____________"], 4513),
          ],
        }),
      ],
    }),
  );

  if (D.evidencias?.length) {
    body.push(p("ANEXO – EVIDENCIAS DEL INFORME DISCIPLINARIO", { bold: true, align: AlignmentType.CENTER, after: 200, pageBreakBefore: true }));
    const W = 3008, MAXW = 140, MAXH = 303;
    const imgCell = (e) => {
      if (!e) return new TableCell({ width: { size: W, type: WidthType.DXA }, borders: cB, children: [p("")] });
      const data = e.datos;
      const ext = extDe(e);
      let w = e.ancho_px, h = e.alto_px;
      if (!(w && h) && ext === "png") {
        w = u32(data, 16);
        h = u32(data, 20);
      }
      if (!(w && h)) { w = 738; h = 1600; } // captura de celular típica
      const k = Math.min(MAXW / w, MAXH / h);
      return new TableCell({
        width: { size: W, type: WidthType.DXA },
        borders: cB,
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [new ImageRun({ type: ext, data, transformation: { width: Math.round(w * k), height: Math.round(h * k) } })],
          }),
          p(e.leyenda, { align: AlignmentType.CENTER, after: 200 }),
        ],
      });
    };
    // Se respeta el orden de las pruebas. Capturas verticales (celular): de 3
    // por fila. Horizontales (ancho/alto > 1.2) y páginas de PDF
    // (grande: true): una por fila.
    for (const e of D.evidencias) {
      const { w, h } = dims(e);
      e.ancho_px = w;
      e.alto_px = h;
    }
    const nAnchas = D.evidencias.filter((e) => e.ancho_px / e.alto_px > 1.2).length;
    let grupo = [];
    const vaciarGrupo = () => {
      if (!grupo.length) return;
      const rows = [];
      for (let i = 0; i < grupo.length; i += 3) {
        rows.push(new TableRow({ cantSplit: true, children: [0, 1, 2].map((j) => imgCell(grupo[i + j])) }));
      }
      body.push(new Table({ width: { size: 9024, type: WidthType.DXA }, columnWidths: [W, W, W], borders: noB, rows }));
      body.push(p("", { after: 120 }));
      grupo = [];
    };
    for (const e of D.evidencias) {
      const ancha = e.ancho_px / e.alto_px > 1.2;
      if (!ancha && !e.grande) { grupo.push(e); continue; }
      vaciarGrupo();
      const ext = extDe(e);
      const [mw, mh] = e.grande && !ancha ? [480, 640] : [600, nAnchas > 1 ? 330 : 420];
      const k = Math.min(mw / e.ancho_px, mh / e.alto_px);
      body.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        keepNext: true,
        spacing: { after: 60 },
        children: [new ImageRun({ type: ext, data: e.datos, transformation: { width: Math.round(e.ancho_px * k), height: Math.round(e.alto_px * k) } })],
      }));
      body.push(p(e.leyenda, { align: AlignmentType.CENTER, after: 240 }));
    }
    vaciarGrupo();
  }

  const doc = new Document({
    styles: { default: { document: { run: { font: F, size: S } } } },
    sections: [{ properties: { page: { size: { width: 12240, height: 15840 } } }, children: body }],
  });
  const blob = await Packer.toBlob(doc);
  return new Uint8Array(await blob.arrayBuffer());
}

// Inserta el cuerpo generado (.docx) dentro de la Hoja Membrete de COMBUSES S.A.
//
// Port literal de scripts/merge_membrete.js del kit de Gestión Humana
// (kit_citaciones_descargos). No cambiar el XML ni los márgenes sin que el
// kit cambie primero: el formato del documento es el aprobado y cualquier
// diferencia aquí sale impresa en una citación.
//
// La única diferencia con el original es que aquí los binarios son
// Uint8Array y no Buffer de Node: en Deno no hay nodebuffer.
import JSZip from "npm:jszip@3.10.1";

// Márgenes en twips: dejan libre el logo superior y la franja azul inferior
// del membrete. Si el texto se corre, es esto.
const MARGENES =
  '<w:pgMar w:top="1900" w:right="1440" w:bottom="2200" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>';

export async function unirConMembrete(cuerpoBuf, membreteBuf) {
  const g = await JSZip.loadAsync(cuerpoBuf);
  const m = await JSZip.loadAsync(membreteBuf);

  const gdoc = await g.file("word/document.xml").async("string");
  const grels = await g.file("word/_rels/document.xml.rels").async("string");
  let mdoc = await m.file("word/document.xml").async("string");
  let mrels = await m.file("word/_rels/document.xml.rels").async("string");
  let ct = await m.file("[Content_Types].xml").async("string");

  let body = gdoc.match(/<w:body>([\s\S]*)<\/w:body>/)[1];
  body = body.replace(/<w:sectPr[\s\S]*?<\/w:sectPr>\s*$/, "");

  // Copiar imágenes del cuerpo con ids nuevos
  let nxt = Math.max(
    ...[...mrels.matchAll(/Id="rId(\d+)"/g)].map((x) => +x[1]),
  ) + 100;
  let nuevas = "";
  for (const rel of grels.match(/<Relationship [^>]*\/>/g) || []) {
    if (!rel.includes('/image"')) continue;
    const rid = rel.match(/Id="([^"]+)"/)[1];
    const target = rel.match(/Target="([^"]+)"/)[1];
    if (!body.includes(`r:embed="${rid}"`)) continue;
    const ext = target.slice(target.lastIndexOf("."));
    const nid = `rId${nxt++}`;
    const name = `media/ev_${nid}${ext}`;
    m.file("word/" + name, await g.file("word/" + target).async("uint8array"));
    nuevas +=
      `<Relationship Id="${nid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${name}"/>`;
    body = body.split(`r:embed="${rid}"`).join(`r:embed="X${nid}"`);
  }
  body = body.split('r:embed="XrId').join('r:embed="rId');
  mrels = mrels.replace("</Relationships>", nuevas + "</Relationships>");

  const sect = mdoc.match(/<w:sectPr[\s\S]*?<\/w:sectPr>/)[0]
    .replace(/<w:pgMar [^>]*\/>/, MARGENES);
  mdoc = mdoc.replace(
    /<w:body>[\s\S]*<\/w:body>/,
    () => `<w:body>${body}${sect}</w:body>`,
  );

  for (
    const [ext, mime] of [
      ["png", "image/png"],
      ["jpeg", "image/jpeg"],
      ["jpg", "image/jpeg"],
    ]
  ) {
    if (!ct.includes(`Extension="${ext}"`)) {
      ct = ct.replace(
        /(<Types[^>]*>)/,
        `$1<Default Extension="${ext}" ContentType="${mime}"/>`,
      );
    }
  }

  m.file("word/document.xml", mdoc);
  m.file("word/_rels/document.xml.rels", mrels);
  m.file("[Content_Types].xml", ct);
  return await m.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

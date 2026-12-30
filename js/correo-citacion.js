// El correo de la citacion a descargos.
//
// DE DONDE SALE EL TEXTO
// La citacion oficial es el Word (kit de Gestion Humana, Edge Function
// kardex-citacion-docx). Ese Word sale del ERP con un parrafo en amarillo --
// las clausulas del contrato -- que Gestion Humana completa a mano en Word.
// O sea: el documento que vale es el que Gestion Humana SUBE ya revisado, no
// el que genera el ERP. Por eso el correo no se arma con las plantillas de
// js/documentos-disciplinarios.js (otro texto, del programa anterior: si el
// correo dijera una cosa y el Word descargado otra, la persona tendria dos
// citaciones distintas). Se arma leyendo ESE Word: el mismo texto, palabra
// por palabra, que la persona descarga con el boton.
//
// POR QUE EL CORREO VA SIN IMAGENES
// Gmail no muestra imagenes incrustadas (data:) y recorta los mensajes de
// mas de ~100 KB. El correo lleva el texto completo de la citacion y la
// lista de pruebas; las fotos del anexo van en el Word, que se descarga con
// el boton. La pagina del link (notificacion.html) si las muestra: ahi no
// hay ese limite.
//
// Sin dependencias: el .docx es un zip y se lee con DecompressionStream, que
// tienen todos los navegadores donde corre el ERP.
//
// DESDE v1.272.0, EL PDF
// Lo que se manda es el PDF que quien envía leyó completo en Kardex (el de
// Office 365, o el que exportó de Word y subió). El correo se arma con el
// texto de ESE PDF, leído con pdf.js: leerPdf() y verificarPdf(). pdf.js se
// carga del CDN solo cuando hace falta (cargarPdfJs).

const CorreoCitacion = (() => {
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';

  const VERDE = '#0f8a4f';
  const VERDE_OSC = '#0c6e3f';
  const TEXTO = '#1d2622';
  const SUAVE = '#5b6b63';
  const BORDE = '#d5dfd9';
  const FONDO = '#eef2f0';
  const FUENTE = 'Arial,Helvetica,sans-serif';

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

  // ---- El zip ----------------------------------------------------------
  // Solo lo necesario para un .docx: directorio central, metodo 0 (sin
  // comprimir) y 8 (deflate). Un .docx de Word o de la libreria docx no usa
  // ZIP64 ni cifrado; si llega uno asi, se dice que no se pudo leer.
  async function _inflar(u8) {
    const flujo = new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(flujo).arrayBuffer());
  }

  function _leerZip(buf) {
    const u8 = new Uint8Array(buf);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let fin = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 66000); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { fin = i; break; }
    }
    if (fin < 0) throw new Error('el archivo no es un Word (.docx) válido');
    const total = dv.getUint16(fin + 10, true);
    let pos = dv.getUint32(fin + 16, true);
    const entradas = new Map();
    const dec = new TextDecoder('utf-8');
    for (let k = 0; k < total; k++) {
      if (dv.getUint32(pos, true) !== 0x02014b50) throw new Error('el Word está dañado');
      const metodo = dv.getUint16(pos + 10, true);
      const tamComp = dv.getUint32(pos + 20, true);
      const largoNombre = dv.getUint16(pos + 28, true);
      const largoExtra = dv.getUint16(pos + 30, true);
      const largoComent = dv.getUint16(pos + 32, true);
      const local = dv.getUint32(pos + 42, true);
      const nombre = dec.decode(u8.subarray(pos + 46, pos + 46 + largoNombre));
      entradas.set(nombre, { metodo, tamComp, local });
      pos += 46 + largoNombre + largoExtra + largoComent;
    }
    return {
      nombres: [...entradas.keys()],
      async leer(nombre) {
        const e = entradas.get(nombre);
        if (!e) return null;
        if (dv.getUint32(e.local, true) !== 0x04034b50) throw new Error('el Word está dañado');
        const ini = e.local + 30 + dv.getUint16(e.local + 26, true) + dv.getUint16(e.local + 28, true);
        const datos = u8.subarray(ini, ini + e.tamComp);
        if (e.metodo === 0) return datos;
        if (e.metodo === 8) return _inflar(datos);
        throw new Error('el Word usa una compresión que no se puede leer');
      },
    };
  }

  // ---- Imagenes (solo para la pagina del link) ---------------------------
  const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp' };

  // Se re-codifican a JPEG de 1100 px de lado: una foto de celular del anexo
  // pesa 3 MB y la pagina se abre por datos moviles.
  async function _imagenLiviana(u8, ext, maxLado) {
    const blob = new Blob([u8], { type: MIME[ext] || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = () => reject(new Error('imagen ilegible'));
        i.src = url;
      });
      const k = Math.min(1, maxLado / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const lienzo = document.createElement('canvas');
      lienzo.width = Math.max(1, Math.round(img.naturalWidth * k));
      lienzo.height = Math.max(1, Math.round(img.naturalHeight * k));
      const ctx = lienzo.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, lienzo.width, lienzo.height);
      ctx.drawImage(img, 0, 0, lienzo.width, lienzo.height);
      return lienzo.toDataURL('image/jpeg', 0.72);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  // ---- Word -> HTML --------------------------------------------------------
  const _hijos = (el, local) => [...el.childNodes].filter((n) => n.nodeType === 1
    && n.namespaceURI === W && (!local || n.localName === local));
  const _hijo = (el, local) => _hijos(el, local)[0] || null;
  const _val = (el) => (el ? (el.getAttributeNS(W, 'val') || el.getAttribute('w:val') || '') : '');
  const _activo = (el) => !!el && !['0', 'false', 'off'].includes(_val(el).toLowerCase());

  const ALINEA = { both: 'justify', distribute: 'justify', center: 'center', right: 'right', end: 'right' };

  // Devuelve { html, texto, amarillos, imagenes, textoPlano }.
  //   imagenes: false -> se cuentan pero no se ponen (el correo)
  //   imagenes: true  -> van como data URI livianas (la pagina del link)
  async function leerDocx(archivo, { imagenes = false, maxLado = 1100 } = {}) {
    const buf = archivo instanceof ArrayBuffer ? archivo
      : (archivo && archivo.arrayBuffer ? await archivo.arrayBuffer() : archivo);
    const zip = _leerZip(buf);
    const xmlDoc = await zip.leer('word/document.xml');
    if (!xmlDoc) throw new Error('el archivo no es un Word (.docx): no tiene el documento adentro');
    const dec = new TextDecoder('utf-8');
    const doc = new DOMParser().parseFromString(dec.decode(xmlDoc), 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('el Word está dañado');

    // Relaciones: de r:embed a la ruta de la imagen dentro del zip.
    const rels = new Map();
    const xmlRels = await zip.leer('word/_rels/document.xml.rels');
    if (xmlRels) {
      const d = new DOMParser().parseFromString(dec.decode(xmlRels), 'application/xml');
      [...d.getElementsByTagName('Relationship')].forEach((r) => {
        const t = r.getAttribute('Target') || '';
        rels.set(r.getAttribute('Id'), t.startsWith('/') ? t.slice(1) : 'word/' + t.replace(/^\.\//, ''));
      });
    }

    const cuenta = { amarillos: 0, imagenes: 0 };
    const plano = [];

    async function imagen(nodo) {
      cuenta.imagenes += 1;
      if (!imagenes) return '';
      const blip = nodo.getElementsByTagNameNS(A, 'blip')[0];
      const id = blip ? (blip.getAttributeNS(R, 'embed') || blip.getAttribute('r:embed')) : '';
      const ruta = rels.get(id);
      if (!ruta) return '';
      try {
        const u8 = await zip.leer(ruta);
        if (!u8) return '';
        const ext = (ruta.split('.').pop() || '').toLowerCase();
        const src = await _imagenLiviana(u8, ext, maxLado);
        return `<img src="${src}" alt="" style="max-width:100%;height:auto;border:1px solid ${BORDE};margin:4px 0">`;
      } catch {
        return '';
      }
    }

    async function corrida(r) {
      const rPr = _hijo(r, 'rPr');
      const negrita = rPr && _activo(_hijo(rPr, 'b'));
      const cursiva = rPr && _activo(_hijo(rPr, 'i'));
      const subr = rPr && _hijo(rPr, 'u') && _val(_hijo(rPr, 'u')) !== 'none';
      const hl = rPr && _hijo(rPr, 'highlight') && _val(_hijo(rPr, 'highlight')) !== 'none';
      let html = '';
      let txt = '';
      for (const n of [...r.childNodes]) {
        if (n.nodeType !== 1) continue;
        if (n.namespaceURI === W && n.localName === 't') {
          html += esc(n.textContent); txt += n.textContent;
        } else if (n.namespaceURI === W && n.localName === 'tab') {
          html += ' '; txt += ' ';
        } else if (n.namespaceURI === W && (n.localName === 'br' || n.localName === 'cr')) {
          if ((n.getAttributeNS(W, 'type') || n.getAttribute('w:type')) !== 'page') { html += '<br>'; txt += '\n'; }
        } else if (n.localName === 'drawing' || n.localName === 'pict') {
          html += await imagen(n);
        }
      }
      if (!html) return { html: '', txt: '' };
      if (hl && txt.trim()) {
        cuenta.amarillos += 1;
        html = `<span style="background:#fff3a0">${html}</span>`;
      }
      if (subr) html = `<u>${html}</u>`;
      if (cursiva) html = `<em>${html}</em>`;
      if (negrita) html = `<strong>${html}</strong>`;
      return { html, txt };
    }

    async function parrafo(p, enCelda) {
      const pPr = _hijo(p, 'pPr');
      const alinea = ALINEA[_val(pPr && _hijo(pPr, 'jc'))] || 'left';
      const salto = pPr && _activo(_hijo(pPr, 'pageBreakBefore'));
      let html = '';
      let txt = '';
      const recorrer = async (el) => {
        for (const n of _hijos(el)) {
          if (n.localName === 'r') {
            const c = await corrida(n); html += c.html; txt += c.txt;
          } else if (['hyperlink', 'ins', 'smartTag', 'fldSimple', 'sdt', 'sdtContent'].includes(n.localName)) {
            await recorrer(n);
          }
        }
      };
      await recorrer(p);
      const linea = salto ? `<div style="border-top:1px dashed #b9c6bf;margin:22px 0 16px"></div>` : '';
      if (!html.replace(/<br>/g, '').trim()) {
        return { html: linea + (enCelda || !imagenes ? '' : '<div style="height:8px"></div>'), txt: '' };
      }
      plano.push(txt);
      return {
        html: `${linea}<p style="margin:0 0 10px;text-align:${alinea}">${html}</p>`,
        txt,
      };
    }

    async function tabla(tbl) {
      const filas = [];
      const txtFilas = [];
      for (const tr of _hijos(tbl, 'tr')) {
        const celdas = _hijos(tr, 'tc');
        const ancho = Math.floor(100 / Math.max(1, celdas.length));
        const tds = [];
        for (const tc of celdas) {
          const c = await bloque(tc, true);
          if (c.txt.trim()) txtFilas.push(c.txt);
          tds.push(`<td valign="top" width="${ancho}%" style="vertical-align:top;padding:0 10px 0 0;width:${ancho}%">${c.html}</td>`);
        }
        filas.push(`<tr>${tds.join('')}</tr>`);
      }
      return {
        html: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;table-layout:fixed;margin:8px 0 12px;font-family:${FUENTE};font-size:14px;line-height:1.5;color:${TEXTO}">${filas.join('')}</table>`,
        txt: txtFilas.join('\n\n'),
      };
    }

    async function bloque(el, enCelda) {
      let html = '';
      const txts = [];
      for (const n of _hijos(el)) {
        let r = null;
        if (n.localName === 'p') r = await parrafo(n, enCelda);
        else if (n.localName === 'tbl') r = await tabla(n);
        else if (n.localName === 'sdt') {
          const c = _hijo(n, 'sdtContent');
          if (c) r = await bloque(c, enCelda);
        }
        if (r) { html += r.html; if (r.txt) txts.push(r.txt); }
      }
      return { html, txt: txts.join('\n') };
    }

    const body = doc.getElementsByTagNameNS(W, 'body')[0];
    if (!body) throw new Error('el Word no tiene contenido');
    const r = await bloque(body, false);
    return {
      html: r.html,
      texto: r.txt,
      amarillos: cuenta.amarillos,
      imagenes: cuenta.imagenes,
      textoPlano: plano.join('\n'),
    };
  }

  // ---- Que el Word sea el de ESTA persona y este listo ------------------
  // Devuelve la lista de problemas; vacia = se puede mandar. Se mira lo que
  // mas facil se equivoca al subir un archivo: subir el de otro proceso, o el
  // borrador que todavia tiene el parrafo amarillo.
  function verificar(leido, { cedula, nombre } = {}) {
    const problemas = [];
    const plano = String(leido && leido.textoPlano || '');
    const normal = plano.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
    if (!/CITACION A (DILIGENCIA DE )?DESCARGOS/.test(normal)) {
      problemas.push('El archivo no parece una citación a descargos: no dice «CITACIÓN A DILIGENCIA DE DESCARGOS».');
    }
    if (leido && leido.amarillos > 0) {
      problemas.push(`Al Word le ${leido.amarillos === 1 ? 'queda 1 parte' : `quedan ${leido.amarillos} partes`} en amarillo `
        + '(lo que hay que completar, como las cláusulas del contrato). Complétalas en Word, quita el resaltado y vuelve a subirlo.');
    }
    const ced = String(cedula || '').replace(/\D/g, '');
    const digitos = plano.replace(/\D/g, ' ').split(/\s+/).join('');
    const conCedula = ced.length >= 5 && (digitos.includes(ced) || plano.replace(/[.\s]/g, '').includes(ced));
    const palabras = String(nombre || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
      .split(/\s+/).filter((w) => w.length >= 3);
    const conNombre = palabras.length >= 2 && palabras.every((w) => normal.includes(w));
    if (!conCedula && !conNombre) {
      problemas.push('El Word no tiene la cédula ni el nombre de esta persona. Revisa que sea la citación de este proceso.');
    }
    return problemas;
  }

  // ---- El correo -----------------------------------------------------------
  const ASUNTO = 'Citación a diligencia de descargos – COMBUSES S.A.';

  function _boton(link, texto) {
    return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 auto"><tr>`
      + `<td align="center" bgcolor="${VERDE}" style="border-radius:6px;background:${VERDE}">`
      + `<a href="${esc(link)}" target="_blank" rel="noopener" style="display:inline-block;padding:13px 26px;`
      + `font-family:${FUENTE};font-size:15px;font-weight:bold;line-height:1.2;color:#ffffff;text-decoration:none;border-radius:6px">`
      + `${esc(texto)}</a></td></tr></table>`;
  }

  // cuerpoHtml / cuerpoTexto: lo que devolvio leerDocx({ imagenes: false })
  // o leerPdf().
  // cita: "lunes 7 de diciembre de 2026 a las 4:00 p. m." (opcional).
  // anexo: si el documento trae el anexo de pruebas. Antes se deducia de
  // `imagenes` (cuantas imagenes tenia el Word), y la firma escaneada contaba
  // como una: el correo decia que habia fotos de pruebas en una citacion que
  // no tenia ninguna.
  function armar({ nombre, cuerpoHtml, cuerpoTexto, link, vence, cita, imagenes = 0, anexo }) {
    const quien = String(nombre || '').trim() || 'trabajador(a)';
    const hayAnexo = anexo === undefined ? imagenes > 1 : !!anexo;
    const notaAnexo = hayAnexo
      ? `<tr><td style="padding:0 28px 18px;font-family:${FUENTE};font-size:13px;line-height:1.5;color:${SUAVE}">`
        + `<div style="background:#f6f8f7;border:1px solid ${BORDE};border-radius:6px;padding:10px 14px">`
        + 'Las imágenes del anexo (fotos y capturas de las pruebas) están en el documento que descarga con el botón.'
        + '</div></td></tr>'
      : '';
    const filaCita = cita
      ? `<tr><td style="padding:0 28px 18px;font-family:${FUENTE};font-size:14px;line-height:1.5;color:${TEXTO}">`
        + `<div style="border-left:4px solid ${VERDE};background:#e6f6ec;padding:10px 14px;border-radius:0 6px 6px 0">`
        + `<strong>Diligencia de descargos:</strong> ${esc(cita)}, en las instalaciones de COMBUSES S.A.</div></td></tr>`
      : '';

    const html = `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(ASUNTO)}</title></head>
<body style="margin:0;padding:0;background:${FONDO}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">Su citación a diligencia de descargos. Para descargarla le pedimos su número de cédula.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${FONDO}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:640px;background:#ffffff;border:1px solid ${BORDE};border-radius:8px">
<tr><td style="padding:20px 28px 16px;border-bottom:3px solid ${VERDE};font-family:${FUENTE}">
<div style="font-size:18px;font-weight:bold;letter-spacing:0.5px;color:${VERDE_OSC}">COMBUSES S.A.</div>
<div style="font-size:13px;color:${SUAVE};margin-top:2px">Gestión Humana</div>
</td></tr>
<tr><td style="padding:24px 28px 6px;font-family:${FUENTE};font-size:15px;line-height:1.55;color:${TEXTO}">
<p style="margin:0 0 12px">Señor(a) <strong>${esc(quien)}</strong>:</p>
<p style="margin:0 0 12px">Gestión Humana de COMBUSES S.A. le envía la <strong>citación a diligencia de descargos</strong>. El texto completo está más abajo, en este mismo correo.</p>
<p style="margin:0 0 18px">Con el botón descarga el documento oficial y firma el recibido.</p>
</td></tr>
${filaCita}
<tr><td align="center" style="padding:0 28px 8px">${_boton(link, 'Descargar la citación')}</td></tr>
<tr><td align="center" style="padding:6px 28px 22px;font-family:${FUENTE};font-size:13px;line-height:1.5;color:${SUAVE}">Le pediremos su número de cédula.${vence ? ` El enlace vence el ${esc(vence)}.` : ''}</td></tr>
<tr><td style="padding:0 28px"><div style="border-top:1px solid ${BORDE};font-size:0;line-height:0">&nbsp;</div></td></tr>
<tr><td style="padding:22px 28px 8px;font-family:${FUENTE};font-size:14px;line-height:1.5;color:${TEXTO}">
${cuerpoHtml || ''}
</td></tr>
${notaAnexo}
<tr><td align="center" style="padding:6px 28px 26px">${_boton(link, 'Descargar la citación')}</td></tr>
<tr><td style="padding:16px 28px;background:#f6f8f7;border-top:1px solid ${BORDE};border-radius:0 0 8px 8px;font-family:${FUENTE};font-size:12px;line-height:1.5;color:#6b7a73">
Si usted no es ${esc(quien)}, no abra el enlace y avise a Gestión Humana de COMBUSES S.A.<br>
Este correo lo envió el sistema de Gestión Humana de COMBUSES S.A.
</td></tr>
</table>
</td></tr></table>
</body></html>`;

    const texto = [
      `Señor(a) ${quien}:`,
      '',
      'Gestión Humana de COMBUSES S.A. le envía la citación a diligencia de descargos.',
      cita ? `Diligencia de descargos: ${cita}, en las instalaciones de COMBUSES S.A.` : '',
      '',
      'Descargue el documento oficial y firme el recibido en este enlace (le pediremos su número de cédula):',
      link,
      vence ? `El enlace vence el ${vence}.` : '',
      '',
      '----------------------------------------',
      cuerpoTexto || '',
      '----------------------------------------',
      hayAnexo ? 'Las imágenes del anexo están en el documento que descarga con el enlace.' : '',
      '',
      `Si usted no es ${quien}, no abra el enlace y avise a Gestión Humana de COMBUSES S.A.`,
    ].filter((l, i, arr) => !(l === '' && arr[i - 1] === '')).join('\n');

    return { asunto: ASUNTO, html, texto };
  }

  // La pagina del link: el mismo texto, con las imagenes del anexo.
  function paginaHtml(titulo, cuerpoConImagenes) {
    return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${esc(titulo)}</title>`
      + `<style>body{margin:0;padding:18px;font-family:${FUENTE};font-size:14px;line-height:1.5;color:${TEXTO};background:#fff}`
      + `.doc{max-width:18cm;margin:0 auto}img{max-width:100%;height:auto}</style></head>`
      + `<body><div class="doc">${cuerpoConImagenes}</div></body></html>`;
  }

  // ---- El PDF (v1.272.0) ---------------------------------------------------
  const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/';
  let _cargaPdfJs = null;

  function cargarPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (_cargaPdfJs) return _cargaPdfJs;
    _cargaPdfJs = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = `${PDFJS}pdf.min.js`;
      s.onload = () => {
        if (!window.pdfjsLib) {
          _cargaPdfJs = null;
          reject(new Error('el lector de PDF no se cargó bien; recarga la página'));
          return;
        }
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = `${PDFJS}pdf.worker.min.js`;
        resolve(window.pdfjsLib);
      };
      s.onerror = () => {
        _cargaPdfJs = null;
        s.remove();
        reject(new Error('no se pudo cargar el lector de PDF (revisa la conexión a internet)'));
      };
      document.head.appendChild(s);
    });
    return _cargaPdfJs;
  }

  // Las márgenes de la hoja membrete (supabase/functions/kardex-citacion-docx/
  // membrete.js): 1900 twips arriba y 2200 abajo, o sea 95 y 110 puntos. Lo
  // que cae ahí es el membrete (encabezado y franja del pie), no la citación.
  const MARGEN_ARRIBA = 95;
  const MARGEN_ABAJO = 110;

  // Une los pedazos de texto de un renglón. pdf.js entrega el texto en
  // trozos (a veces palabra por palabra en un párrafo justificado), con su
  // posición: el espacio entre dos trozos se deduce de la distancia.
  function _renglon(items) {
    items.sort((a, b) => a.x - b.x);
    let s = '';
    let finAnt = null;
    for (const it of items) {
      if (finAnt !== null && s && !/\s$/.test(s) && !/^\s/.test(it.str)
          && it.x - finAnt > it.alto * 0.12) {
        s += ' ';
      }
      s += it.str;
      finAnt = it.x + it.ancho;
    }
    return s.replace(/\s+/g, ' ').trim();
  }

  // paginas: [{ alto, ancho, items: [{ str, x, y, ancho, alto }] }]
  // Devuelve los párrafos del cuerpo, en orden, sin el membrete. Exportado
  // para medirlo sin pdf.js.
  function _parrafos(paginas) {
    const renglones = [];
    paginas.forEach((pg, ip) => {
      const arriba = pg.alto - MARGEN_ARRIBA + 3;
      const abajo = MARGEN_ABAJO - 3;
      const dentro = pg.items.filter((it) => it.str && it.str.trim() && it.y <= arriba && it.y >= abajo);
      dentro.sort((a, b) => (b.y - a.y) || (a.x - b.x));
      const grupos = [];
      for (const it of dentro) {
        const g = grupos[grupos.length - 1];
        if (g && Math.abs(g.y - it.y) <= 2.5) g.items.push(it);
        else grupos.push({ y: it.y, items: [it] });
      }
      grupos.forEach((g) => {
        renglones.push({
          pagina: ip, y: g.y, items: g.items,
          x0: Math.min(...g.items.map((i) => i.x)),
          alto: Math.max(...g.items.map((i) => i.alto || 0)) || 11,
          mitad: (pg.ancho || 612) / 2,
        });
      });
    });

    // El paso normal entre renglones de un mismo párrafo: el más frecuente.
    const pasos = {};
    for (let i = 1; i < renglones.length; i++) {
      if (renglones[i].pagina !== renglones[i - 1].pagina) continue;
      const d = Math.round((renglones[i - 1].y - renglones[i].y) * 2) / 2;
      if (d > 0) pasos[d] = (pasos[d] || 0) + 1;
    }
    const paso = Number(Object.keys(pasos).sort((a, b) => pasos[b] - pasos[a])[0]) || 14;

    const parrafos = [];
    let actual = null;
    let firma = false;
    let corte = 0;
    const cerrar = () => {
      if (actual && actual.texto) parrafos.push(actual);
      actual = null;
    };
    for (let i = 0; i < renglones.length; i++) {
      const r = renglones[i];
      const ant = renglones[i - 1];
      // Desde la firma, solo la columna de quien firma: la tabla de firmas
      // tiene dos columnas y juntas se leerían revueltas. El "Recibí" lo
      // firma la persona en papel o por el link.
      let items = r.items;
      if (firma) items = items.filter((it) => it.x < corte);
      let texto = _renglon(items.slice());
      const normal = texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
      if (/^ANEXO\b/.test(normal)) break; // las fotos van en el PDF
      if (!firma && /^ATENTAMENTE/.test(normal)) {
        firma = true;
        // El corte entre columnas sale de este mismo renglón: donde empieza
        // «Recibí». La mitad de la hoja no sirve: con las márgenes del
        // membrete la segunda columna arranca un poco antes (x≈303 de 612).
        const orden = r.items.slice().sort((a, b) => a.x - b.x);
        const fin0 = orden[0].x + (orden[0].ancho || 0);
        const segunda = orden.find((it) => it.x > fin0 + 30);
        corte = segunda ? segunda.x - 1 : r.mitad - 20;
        texto = _renglon(r.items.filter((it) => it.x < corte));
      }
      if (!texto || /^_+$/.test(texto.replace(/\s/g, ''))) continue;

      let nuevo = !actual || firma;
      if (!nuevo) {
        if (r.pagina !== ant.pagina) {
          nuevo = /[.:]$/.test(actual.texto);
        } else {
          nuevo = (ant.y - r.y) > paso + 1.8;
        }
      }
      if (!nuevo && /^(\d{1,3}[.-]|[a-z]\))\s/.test(texto) && r.x0 - (actual.x0 || 0) > -1) {
        // Un numeral o una prueba (1. / 36- / a)) empieza su propio párrafo
        // aunque el espacio sea poco, o ninguno si lo anterior ya cerró la
        // frase (un PDF exportado sin espacio entre párrafos).
        nuevo = (ant.y - r.y) > paso + 0.8 || /[.:;]$/.test(actual.texto);
      }
      if (nuevo) {
        cerrar();
        actual = { texto, x0: r.x0 };
      } else {
        actual.texto = /-$/.test(actual.texto) && /^[a-záéíóúñ]/.test(texto)
          ? actual.texto + texto : `${actual.texto} ${texto}`;
      }
    }
    cerrar();
    return parrafos.map((x) => x.texto);
  }

  function _esTitulo(t) {
    return t.length <= 95 && /[A-ZÁÉÍÓÚÑ]/.test(t) && !/[a-záéíóúñ]/.test(t);
  }

  // Devuelve { html, texto, textoPlano, parrafos, paginas, anexo, doc }.
  // `doc` es el documento de pdf.js, para dibujar las páginas.
  async function leerPdf(archivo) {
    const lib = await cargarPdfJs();
    const buf = archivo instanceof ArrayBuffer ? archivo : await archivo.arrayBuffer();
    // pdf.js se queda con el buffer que recibe: se le da una copia.
    let doc;
    try {
      doc = await lib.getDocument({ data: new Uint8Array(buf.slice(0)) }).promise;
    } catch (err) {
      throw new Error(/password/i.test(String(err && err.name))
        ? 'el PDF tiene contraseña; guárdalo sin contraseña y vuelve a subirlo'
        : 'el archivo no es un PDF que se pueda abrir');
    }
    const paginas = [];
    const todo = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const pg = await doc.getPage(i);
      const tc = await pg.getTextContent();
      const [x0, y0, x1, y1] = pg.view;
      const items = tc.items.filter((it) => typeof it.str === 'string').map((it) => ({
        str: it.str,
        x: it.transform[4] - x0,
        y: it.transform[5] - y0,
        ancho: it.width || 0,
        alto: it.height || Math.hypot(it.transform[2], it.transform[3]) || 11,
      }));
      todo.push(items.map((it) => it.str).join(' '));
      paginas.push({ alto: y1 - y0, ancho: x1 - x0, items });
    }
    const parrafos = _parrafos(paginas);
    const textoPlano = todo.join('\n');
    const normal = textoPlano.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
    const html = parrafos.map((t) => (_esTitulo(t)
      ? `<p style="margin:14px 0 8px;font-weight:bold">${esc(t)}</p>`
      : `<p style="margin:0 0 10px;text-align:${t.length > 90 ? 'justify' : 'left'}">${esc(t)}</p>`)).join('');
    return {
      html,
      texto: parrafos.join('\n\n'),
      textoPlano,
      parrafos,
      paginas: doc.numPages,
      anexo: /ANEXO\s*[–-]\s*EVIDENCIAS/.test(normal),
      amarillos: 0,
      doc,
    };
  }

  // Que el PDF sea la citación de ESTA persona, terminada y con texto.
  function verificarPdf(leido, quien = {}) {
    const plano = String(leido && leido.textoPlano || '');
    if (plano.replace(/\s/g, '').length < 200) {
      return ['El PDF no tiene texto: parece escaneado o una foto del documento. Así no se puede '
        + 'armar el correo ni comprobar que sea la citación de esta persona. Expórtalo desde Word '
        + '(Archivo › Exportar › Crear PDF) y súbelo de nuevo.'];
    }
    const problemas = verificar({ textoPlano: plano, amarillos: 0 }, quien)
      .map((x) => x.replace('El Word no tiene', 'El PDF no tiene'));
    if (/\[\s*Gesti[oó]n Humana\s*:\s*insertar/i.test(plano)) {
      problemas.push('Al PDF le falta completar las cláusulas del contrato: todavía dice '
        + '«[Gestión Humana: insertar aquí…]». Escríbelas en la sección «Contrato de trabajo» y '
        + 'vuelve a generar el PDF.');
    }
    return problemas;
  }

  // Las páginas del PDF como imágenes, para la página del link: así la
  // persona ve EXACTAMENTE el documento que se le mandó, con membrete y
  // firma. Devuelve el HTML de las imágenes.
  async function paginasComoHtml(doc, { ancho = 1100, calidad = 0.72 } = {}) {
    const partes = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const pg = await doc.getPage(i);
      const v1 = pg.getViewport({ scale: 1 });
      const vp = pg.getViewport({ scale: ancho / v1.width });
      const lienzo = document.createElement('canvas');
      lienzo.width = Math.round(vp.width);
      lienzo.height = Math.round(vp.height);
      const ctx = lienzo.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, lienzo.width, lienzo.height);
      await pg.render({ canvasContext: ctx, viewport: vp }).promise;
      const src = lienzo.toDataURL('image/jpeg', calidad);
      lienzo.width = 0;
      lienzo.height = 0;
      partes.push(`<img src="${src}" alt="Página ${i} de ${doc.numPages} de la citación" `
        + `style="display:block;width:100%;height:auto;border:1px solid ${BORDE};margin:0 0 14px">`);
    }
    return partes.join('');
  }

  return {
    leerDocx, verificar, armar, paginaHtml, ASUNTO, _leerZip,
    cargarPdfJs, leerPdf, verificarPdf, paginasComoHtml, _parrafos, _renglon,
  };
})();

window.CorreoCitacion = CorreoCitacion;

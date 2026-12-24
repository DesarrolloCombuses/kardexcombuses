// El informe técnico disciplinario (formato FO-GH-06) como hoja.
//
// Lo usan dos sitios y tiene que ser el MISMO documento en los dos:
//  - la vista de Informes, que lo abre en una ventana para imprimirlo o
//    bajarlo en PDF (js/views/informes-disciplinarios.js);
//  - la citación a descargos en Word, que lo cita como prueba a) y pone la
//    hoja entera en el anexo (js/citacion-word.js).
//
// Por qué la citación lleva la hoja y no solo el nombre. Hasta la v1.264.0
// el Word decía «a) Informe técnico disciplinario, formato FO-GH-06» y nada
// más, y Gestión Humana sacaba una captura de pantalla del informe y la
// subía como prueba: «INF TEC.png» en 11 de los 21 procesos con informe
// abiertos en diciembre de 2026, «Screenshot…» en otros 5. El informe salía
// dos veces -- a) nombrado, b) la captura --, y la captura, como imagen
// vertical, entraba al anexo de a tres por fila: unos 3,7 cm de ancho, que
// en una hoja entera no se leen. Las fotos del informe no llegaban al Word.
//
// El cuerpo de hoja() es el que tenía _generarDocumento en la vista de
// Informes, movido tal cual, con un solo cambio (v1.265.0): la caja de la
// evidencia era white-space: pre-wrap ENTERA, así que imprimía la sangría y
// los saltos de línea de la plantilla -- el texto salía corrido a la
// derecha y entre cada foto y su nombre quedaba medio palmo en blanco. Con
// una foto el informe ya no cabía en una hoja. Ahora solo el texto que
// escribió la persona conserva sus saltos de línea.
//
// Si la imagen del anexo saliera de otro HTML parecido, la citación
// pondría de presente un documento que no es el que se firmó.

const InformeFOGH06 = (() => {
  // Las fotos del informe viven en su propio bucket, no en el de procesos.
  const BUCKET = 'informes-disciplinarios';
  const IMG_EXT = ['jpg', 'jpeg', 'png', 'gif', 'webp'];

  // html2canvas, el mismo que usa html2pdf para el «Descargar PDF» del
  // informe. Se carga solo al generar una citación con informe: el resto
  // del ERP no lo necesita. El service worker deja pasar directo lo que
  // viene de otro dominio, así que no queda una copia vieja en el caché.
  const H2C_URL = 'https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js';
  const H2C_LIMITE_MS = 20000;

  // La hoja carta como la mide el navegador: 96 px por pulgada.
  const ANCHO_CSS = 816; // 8.5 in
  const ALTO_CSS = 1056; // 11 in
  // El padding de arriba y de abajo de .page en las plantillas. Una hoja de
  // la 2.ª en adelante se dibuja con ese mismo margen arriba, y a ninguna se
  // le deja escribir en el de abajo.
  const MARGEN_CSS = 28;
  // Ninguna hoja más baja que esto. La última casi nunca llena la carta (a
  // veces son solo las firmas), y dibujarla entera gastaba una página del
  // Word casi en blanco: se recorta a lo que tiene. Pero por debajo de 700
  // px, con 816 de ancho, pasa de 1,2 de ancho por alto, y cuerpo.js la
  // trataría como foto horizontal -- a 600 px y no a 480 --, más grande que
  // las otras hojas del mismo informe.
  const MIN_ALTO_CSS = 700;
  // 1600 px de alto la hoja carta, que es el lado largo con que van las
  // fotos del anexo (LADO_MAX en js/citacion-word.js). El Word la pone a
  // 480 px de docx, 12,7 cm de ancho: unos 250 ppp.
  const ESCALA = 1600 / ALTO_CSS;
  // JPEG y no PNG: la hoja lleva fotos adentro, y en PNG una sola hoja con
  // una foto de celular pasa del mega. A 0,9 el texto sale limpio.
  const CALIDAD = 0.9;

  function esImagen(nombreOPath) {
    const ext = String(nombreOPath || '').split('.').pop().toLowerCase();
    return IMG_EXT.includes(ext);
  }

  // Por componentes y no new Date(iso): Colombia es UTC-5 y una fecha ISO
  // suelta se interpreta como medianoche UTC, que acá es el día anterior.
  // Es la misma cuenta de disFormatFecha en la vista de Informes.
  function fecha(iso) {
    if (!iso) return '—';
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
    if (!y || !m || !d) return '—';
    return new Date(y, m - 1, d).toLocaleDateString('es-CO');
  }

  function cuantasFotos(informe) {
    return ((informe && informe.archivos) || [])
      .filter((a) => esImagen(a.archivo_nombre || a.archivo_url)).length;
  }

  // Las fotos se incrustan en la hoja (no solo su nombre): la evidencia es
  // media razón de ser del informe, y un documento que diga "ver foto
  // adjunta" sin la foto no sirve de nada al entregarlo.
  //
  // Van como data URI y NO como enlace al bucket. El enlace firmado expira
  // en una hora -- el documento se quedaba sin fotos al reabrirlo -- y
  // html2canvas deja en blanco la imagen que viene de otro dominio. Ver
  // imagenComoDataUri en js/documento-imprimible.js.
  //
  // Una foto que no se pudo leer no bota el informe: se nombra entre los
  // anexos y el documento sale con las demás. `avance(hechas, total)` es
  // para el letrero de espera de quien llama.
  async function prepararEvidencias(informe, avance) {
    const adjuntos = informe.archivos || [];
    const imagenes = [];
    const otros = [];
    const fallaron = [];
    const total = cuantasFotos(informe);
    let hechas = 0;
    for (const a of adjuntos) {
      if (!esImagen(a.archivo_nombre || a.archivo_url)) {
        otros.push(a);
        continue;
      }
      if (avance) avance(hechas, total);
      try {
        const url = await DB.getSignedUrl(BUCKET, a.archivo_url);
        imagenes.push({ src: await imagenComoDataUri(url), nombre: a.archivo_nombre });
      } catch {
        otros.push(a);
        fallaron.push(a.archivo_nombre || a.archivo_url);
      }
      hechas += 1;
    }
    return { imagenes, otros, fallaron };
  }

  // La hoja, lista para paginaImprimible(): { titulo, estilos, cuerpoHtml,
  // archivo }. Es pura: las fotos y el logo ya vienen como data URI.
  function hoja(informe, { imagenes = [], otros = [], fallaron = [], logoUri = null } = {}) {
    const caja = (texto) => `<div class="caja">${texto ? escapeHtml(texto) : ''}</div>`;

    const evidenciaHtml = `
      <div class="caja caja-evidencia">
        ${informe.evidencia ? `<div class="evidencia-texto">${escapeHtml(informe.evidencia)}</div>` : ''}
        ${imagenes.length ? `<div class="evidencias">${imagenes.map((i) => `
          <figure>
            <img src="${i.src}" alt="Evidencia" />
            ${i.nombre ? `<figcaption>${escapeHtml(i.nombre)}</figcaption>` : ''}
          </figure>`).join('')}</div>` : ''}
        ${otros.length ? `<p class="otros-adjuntos"><b>Otros anexos:</b> ${otros.map((a) => escapeHtml(a.archivo_nombre || a.archivo_url)).join(', ')}</p>` : ''}
        ${fallaron.length ? `<p class="otros-adjuntos"><b>Sin incrustar:</b> ${fallaron.map((n) => escapeHtml(n)).join(', ')} — abre el informe en el ERP para verlas.</p>` : ''}
      </div>`;

    const cuerpoHtml = `
  <table>
    <tr class="doc-header">
      <td class="brand-cell">
        <div class="brand">${LogoEmpresa.marcaHtml(logoUri)}</div>
      </td>
      <td class="title-cell">FORMATO INFORME TÉCNICO DISCIPLINARIO</td>
      <td class="meta-cell">
        <b>Código:</b> FO-GH-06<br>
        <b>Versión:</b> 1<br>
        <b>Fecha:</b> 09/02/2026
      </td>
    </tr>
  </table>

  <h2 class="punto">1. DATOS DEL CASO</h2>
  <table class="datos">
    <tr>
      <td class="label-cell">Fecha de Entrega</td><td class="value-cell">${fecha(informe.fecha_entrega)}</td>
      <td class="label-cell">Fecha de los hechos</td><td class="value-cell">${fecha(informe.fecha_hechos)}</td>
    </tr>
    <tr>
      <td class="label-cell">Lugar de los hechos</td><td class="value-cell">${escapeHtml(informe.lugar_hechos || '')}</td>
      <td class="label-cell">Tipo de novedad</td><td class="value-cell">${escapeHtml(informe.tipo_novedad || '')}</td>
    </tr>
    <tr>
      <td class="label-cell">Nombre</td><td class="value-cell">${escapeHtml(informe.empleado_nombre)}</td>
      <td class="label-cell">Cédula</td><td class="value-cell">${escapeHtml(informe.empleado_cedula)}</td>
    </tr>
    <tr>
      <td class="label-cell">Área</td><td class="value-cell">${escapeHtml(informe.empleado_area || '')}</td>
      <td class="label-cell">Cargo</td><td class="value-cell">${escapeHtml(informe.empleado_cargo || '')}</td>
    </tr>
  </table>

  <h2 class="punto">2. DESCRIPCIÓN DE LOS HECHOS</h2>
  ${caja(informe.descripcion_hechos)}

  <h2 class="punto">3. EVIDENCIA</h2>
  ${evidenciaHtml}

  <h2 class="punto">4. OBSERVACIONES Y/O COMPROMISOS</h2>
  ${caja(informe.observaciones)}

  <h2 class="punto">6. FIRMAS</h2>
  <table class="firmas">
    <tr>
      <th>Firma del colaborador</th>
      <th>Firma de quien recibe</th>
    </tr>
    <tr class="espacio-firma"><td></td><td></td></tr>
    <tr>
      <td>
        Nombre: ${escapeHtml(informe.empleado_nombre)}<br><br>
        Cédula: ${escapeHtml(informe.empleado_cedula)}
      </td>
      <td>
        Nombre: ${escapeHtml(informe.recibe_nombre || '______________________________')}<br><br>
        Cargo: ${escapeHtml(informe.recibe_cargo || '_______________________________')}
      </td>
    </tr>
  </table>
`;

    const estilos = `
  .page { padding: 28px 32px; font-size: 12.5px; line-height: 1.55; }
  table { width: 100%; border-collapse: collapse; }
  .doc-header td { border: 1.6px solid #000; padding: 10px 12px; vertical-align: middle; }
  .doc-header .brand-cell { width: 24%; }
  .doc-header .brand { display: flex; align-items: center; gap: 8px; font-weight: 800; font-size: 17px; color: #0a1930; }
  .doc-header .brand svg { flex: none; }
  /* max-width: sin el, la celda del logo crece con la imagen y deja al
     titulo del formato sin ancho (ver el mismo estilo en empleados.js). */
  .doc-header .brand .logo-img { max-height: 48px; max-width: 100%; object-fit: contain; }
  .doc-header .title-cell { text-align: center; font-weight: 800; font-size: 14px; letter-spacing: 0.02em; }
  .doc-header .meta-cell { width: 22%; font-size: 11.5px; line-height: 1.5; }
  .punto { font-size: 12.5px; font-weight: 800; margin: 20px 0 6px; letter-spacing: 0.02em; }
  .datos td { border: 1px solid #000; padding: 7px 9px; }
  .datos .label-cell { width: 18%; font-weight: 700; background: #f3f4f6; }
  .datos .value-cell { width: 32%; }
  .caja { border: 1px solid #000; padding: 10px 12px; min-height: 96px; white-space: pre-wrap; }
  /* La caja de la evidencia lleva HTML de la plantilla adentro (fotos,
     anexos); con pre-wrap se imprimian su sangria y sus saltos de linea.
     Solo el texto que escribio la persona conserva los suyos. */
  .caja-evidencia { white-space: normal; }
  .evidencia-texto { white-space: pre-wrap; }
  .evidencias { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 10px; }
  /* break-inside: una foto cortada por la mitad entre dos hojas no sirve
     como evidencia. Con varias fotos el PDF las baja enteras a la hoja
     siguiente en vez de partirlas. */
  .evidencias figure { margin: 0; width: 46%; break-inside: avoid; page-break-inside: avoid; }
  .evidencias img { width: 100%; border: 1px solid #94a3b8; display: block; }
  .evidencias figcaption { font-size: 10.5px; color: #334; margin-top: 3px; word-break: break-all; }
  .otros-adjuntos { margin: 10px 0 0; font-size: 11.5px; }
  .firmas td, .firmas th { border: 1px solid #000; padding: 8px 10px; width: 50%; vertical-align: top; }
  .firmas th { background: #f3f4f6; font-weight: 700; text-align: center; }
  .firmas .espacio-firma td { height: 78px; }
`;

    return {
      titulo: `Informe disciplinario — ${informe.empleado_nombre}`,
      estilos,
      cuerpoHtml,
      archivo: `informe-disciplinario-${slugArchivo(informe.empleado_nombre)}-${(informe.fecha_hechos || '').slice(0, 10)}.pdf`,
    };
  }

  // ---- La hoja como imagen, para el anexo de la citación ----------------

  let cargaH2c = null;
  function html2canvasListo() {
    if (window.html2canvas) return Promise.resolve(window.html2canvas);
    if (!cargaH2c) {
      cargaH2c = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = H2C_URL;
        s.async = true;
        let reloj = null;
        const fallo = (err) => {
          clearTimeout(reloj);
          // Sin esto, una carga que falló una vez (se cayó el internet) se
          // quedaba fallando hasta recargar la página.
          cargaH2c = null;
          s.remove();
          reject(err);
        };
        reloj = setTimeout(() => fallo(new Error('el dibujante de la hoja tardó demasiado en cargar')), H2C_LIMITE_MS);
        s.onload = () => {
          clearTimeout(reloj);
          if (window.html2canvas) resolve(window.html2canvas);
          else fallo(new Error('el dibujante de la hoja cargó vacío'));
        };
        s.onerror = () => fallo(new Error('no se pudo cargar el dibujante de la hoja (¿hay internet?)'));
        document.head.appendChild(s);
      });
    }
    return cargaH2c;
  }

  function imagenesCargadas(doc) {
    const pendientes = Array.from(doc.images || [])
      .filter((img) => !img.complete)
      .map((img) => new Promise((listo) => {
        img.addEventListener('load', listo, { once: true });
        img.addEventListener('error', listo, { once: true });
      }));
    const fuentes = doc.fonts && doc.fonts.ready ? doc.fonts.ready.catch(() => null) : null;
    return Promise.all(pendientes.concat(fuentes ? [fuentes] : []));
  }

  // Dónde se puede partir la hoja cuando no cabe en una. html2canvas dibuja
  // TODO de corrido, y partir ese lienzo cada 11 pulgadas cortaba renglones
  // y fotos por la mitad -- una foto partida entre dos hojas no sirve como
  // evidencia. Se buscan los bloques que no se pueden partir (filas de
  // tabla, fotos, títulos con el comienzo de lo que sigue, cada renglón de
  // texto) y el corte se sube hasta el primer espacio libre.
  //
  // Devuelve [{ desde, hasta, arriba }] en px CSS: el tramo de la hoja larga
  // y a qué altura va en la hoja carta.
  function tramos(pagina, alto) {
    const doc = pagina.ownerDocument;
    const base = pagina.getBoundingClientRect().top;
    const bloques = [];
    const meter = (r) => { if (r.height > 0) bloques.push([r.top - base, r.bottom - base]); };
    pagina.querySelectorAll('tr, figure, h2, p').forEach((el) => meter(el.getBoundingClientRect()));
    pagina.querySelectorAll('h2').forEach((h) => {
      const sig = h.nextElementSibling;
      if (!sig) return;
      const a = h.getBoundingClientRect();
      const b = sig.getBoundingClientRect();
      bloques.push([a.top - base, Math.min(b.bottom, b.top + 60) - base]);
    });
    const recorrido = doc.createTreeWalker(pagina, NodeFilter.SHOW_TEXT);
    const rango = doc.createRange();
    while (recorrido.nextNode()) {
      const n = recorrido.currentNode;
      if (!n.textContent.trim()) continue;
      rango.selectNodeContents(n);
      Array.from(rango.getClientRects()).forEach(meter);
    }

    const salida = [];
    let desde = 0;
    let arriba = 0;
    for (let vuelta = 0; vuelta < 50; vuelta += 1) {
      if (arriba + (alto - desde) <= ALTO_CSS + 1) {
        salida.push({ desde, hasta: alto, arriba });
        return salida;
      }
      const limite = desde + (ALTO_CSS - arriba - MARGEN_CSS);
      let corte = limite;
      let movido = true;
      while (movido) {
        movido = false;
        for (const [a, b] of bloques) {
          if (a > desde + 1 && a < corte - 0.5 && b > corte + 0.5) {
            corte = a;
            movido = true;
          }
        }
      }
      // Un bloque más alto que la hoja entera no tiene dónde partirse:
      // se parte donde toque, que es mejor que una hoja en blanco.
      if (corte <= desde + 40) corte = limite;
      salida.push({ desde, hasta: corte, arriba });
      desde = corte;
      arriba = MARGEN_CSS;
    }
    salida.push({ desde, hasta: alto, arriba });
    return salida;
  }

  // La hoja del informe como imágenes, una por hoja carta: una sin fotos,
  // dos con fotos (las firmas pasan a la segunda, igual que en el PDF del
  // módulo de Informes). Todas del mismo ancho y a la misma escala; el alto
  // es el de lo que tiene cada una, sin el blanco de abajo.
  // Devuelve { hojas: [{ blob, ancho_px, alto_px }], fallaron } --
  // fallaron son las fotos que no se pudieron incrustar.
  // Lanza si no se pudo dibujar: quien llama decide qué hacer sin la hoja.
  async function comoImagenes(informe, { avance } = {}) {
    // Primero el dibujante: si no carga, no vale la pena bajar las fotos.
    const h2c = await html2canvasListo();
    const ev = await prepararEvidencias(informe, avance);
    let logoUri = null;
    try {
      if (typeof LogoEmpresa !== 'undefined') logoUri = await LogoEmpresa.dataUri();
    } catch {
      logoUri = null;
    }
    // acciones: false es la hoja de la vista previa: sin botones, sin
    // html2pdf, fondo blanco y la hoja a todo el ancho del marco.
    const html = paginaImprimible(Object.assign(hoja(informe, Object.assign({}, ev, { logoUri })), { acciones: false }));

    const marco = document.createElement('iframe');
    marco.setAttribute('aria-hidden', 'true');
    marco.tabIndex = -1;
    marco.style.cssText = `position:fixed;left:-${ANCHO_CSS * 3}px;top:0;width:${ANCHO_CSS}px;height:${ALTO_CSS}px;border:0;`;
    document.body.appendChild(marco);
    try {
      const d = marco.contentDocument;
      d.open();
      d.write(html);
      d.close();
      await imagenesCargadas(d);
      const pagina = d.querySelector('.page');
      if (!pagina) throw new Error('la hoja del informe salió vacía');
      const caja = pagina.getBoundingClientRect();
      // Hasta donde llega lo escrito, más el margen de abajo. La .page mide
      // por lo menos 11 pulgadas (min-height), y ese relleno no es contenido.
      const fin = Array.from(pagina.children)
        .reduce((m, el) => Math.max(m, el.getBoundingClientRect().bottom - caja.top), 0) + MARGEN_CSS;
      const alto = Math.ceil(Math.min(caja.height, fin));
      marco.style.height = `${Math.max(Math.ceil(caja.height), ALTO_CSS)}px`;
      const partes = tramos(pagina, alto);
      const lienzo = await h2c(pagina, {
        scale: ESCALA,
        backgroundColor: '#ffffff',
        logging: false,
        windowWidth: ANCHO_CSS,
        windowHeight: Math.max(Math.ceil(caja.height), ALTO_CSS),
      });
      const k = lienzo.width / ANCHO_CSS;
      const hojas = [];
      for (let i = 0; i < partes.length; i += 1) {
        const t = partes[i];
        const ultima = i === partes.length - 1;
        // La última ya trae su margen de abajo (va hasta `fin`); a las demás
        // se les deja el mismo debajo del corte.
        const lleno = t.arriba + (t.hasta - t.desde) + (ultima ? 0 : MARGEN_CSS);
        const altoHoja = Math.min(ALTO_CSS, Math.max(MIN_ALTO_CSS, lleno));
        const c = document.createElement('canvas');
        c.width = Math.round(ANCHO_CSS * k);
        c.height = Math.round(altoHoja * k);
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, c.width, c.height);
        const sy = Math.round(t.desde * k);
        const sh = Math.min(lienzo.height - sy, Math.round((t.hasta - t.desde) * k));
        if (sh > 0) ctx.drawImage(lienzo, 0, sy, lienzo.width, sh, 0, Math.round(t.arriba * k), c.width, sh);
        const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', CALIDAD));
        if (!blob) throw new Error('el navegador no pudo exportar la hoja');
        hojas.push({ blob, ancho_px: c.width, alto_px: c.height });
      }
      return { hojas, fallaron: ev.fallaron };
    } finally {
      marco.remove();
    }
  }

  return { BUCKET, esImagen, cuantasFotos, prepararEvidencias, hoja, comoImagenes, _tramos: tramos };
})();

window.InformeFOGH06 = InformeFOGH06;

// La citación a descargos en Word, con la hoja membrete.
//
// El documento NO se arma acá. Lo arma la Edge Function kardex-citacion-docx,
// que es el port del generador del kit de Gestión Humana. El kit es tajante:
// la citación, en Word y en PDF, se produce únicamente con su generador, y
// prohíbe rehacerla con HTML, jsPDF, html2pdf o cualquier otra librería,
// «incluso para la vista previa». Y tiene razón: imprimir HTML nunca va a dar
// el documento aprobado -- le faltan el membrete, las márgenes y la
// tipografía, que es justo lo que Gestión Humana reportó como malo.
//
// Lo que le toca al navegador es lo que el kit llama «el programa»: armar el
// JSON (eso lo hace js/datos-citacion.js) y preparar las evidencias.
//
// POR QUÉ LAS EVIDENCIAS VAN DENTRO DE LA PETICIÓN. La función no usa la
// service_role key, así que no puede bajar del bucket nada que la cuenta no
// pueda bajar por sí misma. Y además hay que reducirlas: una foto de celular
// pesa 4 MB, el tope de la función son 24 MB entre todas, y una imagen de
// 4000 px incrustada a 500 px es peso que nadie ve.

const CitacionWord = (() => {
  const FUNCION = 'kardex-citacion-docx';
  const BUCKET = 'procesos-disciplinarios';
  // Las firmas viven en otro bucket, el mismo del certificado laboral.
  const BUCKET_FIRMAS = 'firmas';

  // 1600 px en el lado largo. La hoja carta útil son unos 17 cm; a 200 ppp
  // eso es 1340 px, así que 1600 deja margen para una captura que se imprima
  // a lo ancho y no se note.
  const LADO_MAX = 1600;
  const CALIDAD = 0.85;

  const EXT_IMAGEN = /\.(png|jpe?g|gif|bmp|webp|heic|heif)$/i;

  function mensajeError(err) {
    const m = (err && (err.message || err.error_description)) || String(err || '');
    return m || 'error desconocido';
  }

  // ---- La imagen, reducida ------------------------------------------------
  //
  // Se reduce con canvas y se exporta en JPEG, salvo cuando la original es
  // PNG y cabe sin reducir: una captura de pantalla en PNG pasada a JPEG
  // sale con el texto sucio, y las capturas de WhatsApp son la evidencia más
  // frecuente.
  async function _reducir(blob, nombre) {
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = () => reject(new Error('el navegador no pudo abrir la imagen'));
        i.src = url;
      });
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (!w || !h) throw new Error('la imagen no tiene tamaño');

      const escala = Math.min(1, LADO_MAX / Math.max(w, h));
      const esPng = /\.png$/i.test(nombre || '') || blob.type === 'image/png';
      if (escala === 1 && esPng) {
        return {
          base64: await _base64(blob), ancho_px: w, alto_px: h, bytes: blob.size,
        };
      }
      const cw = Math.max(1, Math.round(w * escala));
      const ch = Math.max(1, Math.round(h * escala));
      const lienzo = document.createElement('canvas');
      lienzo.width = cw;
      lienzo.height = ch;
      const ctx = lienzo.getContext('2d');
      // Fondo blanco: un PNG con transparencia pasado a JPEG sale con el
      // fondo negro, y una captura con esquinas redondeadas se vería con
      // cuatro manchas negras en el documento.
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cw, ch);
      ctx.drawImage(img, 0, 0, cw, ch);
      const reducida = await new Promise((resolve) => {
        lienzo.toBlob((b) => resolve(b), 'image/jpeg', CALIDAD);
      });
      if (!reducida) throw new Error('el navegador no pudo reducir la imagen');
      return {
        base64: await _base64(reducida), ancho_px: cw, alto_px: ch, bytes: reducida.size,
      };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  // Base64 sin el prefijo "data:...;base64,". Se lee con FileReader y no
  // recorriendo los bytes: con una foto de 4 MB, armar la cadena a mano en
  // un bucle congela la pestaña varios segundos.
  function _base64(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => {
        const s = String(fr.result || '');
        const i = s.indexOf(',');
        resolve(i >= 0 ? s.slice(i + 1) : s);
      };
      fr.onerror = () => reject(new Error('no se pudo leer el archivo'));
      fr.readAsDataURL(blob);
    });
  }

  // ---- Las evidencias del anexo ------------------------------------------
  //
  // `pruebas` es la lista que devuelve DatosCitacion.armar(), ya con su letra
  // y su prueba_id. Se bajan solo las que son archivo y son imagen.
  //
  // Los PDF y los videos TODAVÍA NO van al anexo: el kit los convierte con
  // Poppler y FFmpeg, que no existen en el navegador, y hacerlo con pdf.js y
  // <video> es un trabajo aparte. Se dicen en voz alta: la prueba sigue
  // nombrada en la lista, y el párrafo de que el video está a disposición en
  // Gestión Humana sale igual (lo pone datos-citacion.js con hay_video).
  async function evidenciasDe(pruebas, proceso) {
    const avisos = [];
    const evidencias = [];
    const porId = {};
    ((proceso && proceso.pruebas) || []).forEach((x) => { porId[x.id] = x; });

    const sinAnexo = [];
    for (const pr of (pruebas || [])) {
      if (!pr.prueba_id) continue;
      const fila = porId[pr.prueba_id];
      if (!fila || !fila.archivo_url) continue;
      const nombre = fila.archivo_nombre || fila.archivo_url;
      if (!EXT_IMAGEN.test(nombre)) {
        sinAnexo.push(`${pr.letra}) ${nombre}`);
        continue;
      }
      try {
        const blob = await DB.descargarDeBucket(BUCKET, fila.archivo_url);
        const img = await _reducir(blob, nombre);
        evidencias.push({
          prueba_id: pr.prueba_id,
          tipo: 'imagen',
          archivo: nombre,
          leyenda: (pr.texto || nombre).replace(/\.$/, ''),
          base64: img.base64,
          ancho_px: img.ancho_px,
          alto_px: img.alto_px,
        });
      } catch (err) {
        avisos.push(`La prueba ${pr.letra}) «${nombre}» no se pudo preparar para el `
          + `anexo (${mensajeError(err)}), así que el documento la nombra pero no la muestra.`);
      }
    }
    if (sinAnexo.length) {
      avisos.push('Estas pruebas quedan nombradas en la citación pero NO salen en el '
        + `anexo, porque todavía no se convierten en imágenes: ${sinAnexo.join(', ')}. `
        + 'Imprímelas o captúralas y adjúntalas como foto si necesitas que se vean.');
    }
    return { evidencias, avisos };
  }

  // ---- La prueba a): el informe FO-GH-06 ---------------------------------
  //
  // La hoja entera, con sus fotos adentro, dibujada con el mismo generador
  // que la imprime en el módulo de Informes (js/informe-fogh06.js). Va como
  // PÁGINA (grande: true): una por fila y a casi todo el ancho, el trato que
  // el kit les da a las hojas de un PDF. Como foto suelta entraba de a tres
  // por fila, a unos 3,7 cm, y una hoja entera a ese tamaño no se lee.
  // Como página sale a 480 px de docx: 12,7 cm de ancho.
  //
  // Si no se puede dibujar (sin internet para el dibujante, una hoja que el
  // navegador no exportó), la citación no se cae: van por lo menos las fotos
  // del informe con la letra a), y un aviso dice que falta la hoja.
  const BUCKET_INFORMES = 'informes-disciplinarios';
  const LEYENDA_INFORME = 'Informe técnico disciplinario, formato FO-GH-06';

  async function evidenciasDelInforme(informe, progreso) {
    const avisos = [];
    const id = window.DatosCitacion ? window.DatosCitacion.PRUEBA_INFORME : 'informe';
    if (!informe) return { evidencias: [], avisos };
    let motivo = '';
    if (window.InformeFOGH06) {
      try {
        if (progreso) progreso('Dibujando el informe técnico…');
        const { hojas, fallaron } = await window.InformeFOGH06.comoImagenes(informe);
        const evidencias = [];
        for (let i = 0; i < hojas.length; i += 1) {
          const h = hojas[i];
          const varias = hojas.length > 1;
          evidencias.push({
            prueba_id: id,
            tipo: 'imagen',
            grande: true,
            archivo: `informe-FO-GH-06${varias ? `-hoja-${i + 1}` : ''}.jpg`,
            leyenda: LEYENDA_INFORME + (varias ? ` (hoja ${i + 1} de ${hojas.length})` : ''),
            base64: await _base64(h.blob),
            ancho_px: h.ancho_px,
            alto_px: h.alto_px,
          });
        }
        if (fallaron.length) {
          avisos.push('En la hoja del informe técnico (prueba a) no se pudieron '
            + `incrustar estas fotos: ${fallaron.join(', ')}. La hoja las nombra como `
            + '«Sin incrustar»; ábrelas en el informe y llévalas a la diligencia.');
        }
        return { evidencias, avisos };
      } catch (err) {
        motivo = mensajeError(err);
      }
    } else {
      motivo = 'no se cargó el generador del informe; recarga la página';
    }

    // Sin la hoja: por lo menos sus fotos, con la letra a).
    const evidencias = [];
    const fotos = (informe.archivos || [])
      .filter((a) => EXT_IMAGEN.test(a.archivo_nombre || a.archivo_url || ''));
    for (const a of fotos) {
      const nombre = a.archivo_nombre || a.archivo_url;
      try {
        const blob = await DB.descargarDeBucket(BUCKET_INFORMES, a.archivo_url);
        const img = await _reducir(blob, nombre);
        evidencias.push({
          prueba_id: id,
          tipo: 'imagen',
          archivo: nombre,
          leyenda: `Evidencia del ${LEYENDA_INFORME.charAt(0).toLowerCase()}${LEYENDA_INFORME.slice(1)}`,
          base64: img.base64,
          ancho_px: img.ancho_px,
          alto_px: img.alto_px,
        });
      } catch {
        // Ya va el aviso de abajo: la hoja tampoco salió.
      }
    }
    avisos.push(`La hoja del informe técnico (prueba a) no se pudo dibujar para el anexo (${motivo}). `
      + 'La citación lo nombra'
      + (evidencias.length ? ` y lleva ${evidencias.length === 1 ? 'su foto' : `sus ${evidencias.length} fotos`}` : '')
      + ', pero no muestra la hoja. Vuelve a generarla; si sigue igual, imprime el '
      + 'informe desde el módulo de Informes y llévalo a la diligencia.');
    return { evidencias, avisos };
  }

  // ---- La firma de quien firma --------------------------------------------
  //
  // El PNG de la ficha ya viene limpio y recortado (js/firma-imagen.js le
  // quita el fondo al guardarlo), así que no hay nada que reducir: se manda
  // tal cual y la función lo escala al ancho de la raya.
  //
  // Si falla, el documento sale igual con la raya en blanco y se avisa. Una
  // citación sin firma se firma a mano; una citación que no sale no sirve
  // para nada.
  async function firmaDe(firmante) {
    if (!firmante || !firmante.firma_url) return { firma: null, avisos: [] };
    try {
      const blob = await DB.descargarDeBucket(BUCKET_FIRMAS, firmante.firma_url);
      return { firma: { base64: await _base64(blob) }, avisos: [] };
    } catch (err) {
      return {
        firma: null,
        avisos: [`No se pudo traer la firma de ${firmante.nombre || 'quien firma'} `
          + `(${mensajeError(err)}): el documento sale con la raya en blanco para `
          + 'firmarlo a mano.'],
      };
    }
  }

  // ---- La llamada a la función -------------------------------------------
  //
  // Con fetch y no con supabaseClient.functions.invoke(): invoke mira el
  // Content-Type de la respuesta y, como el del .docx no es ninguno de los
  // que conoce, lo devuelve como TEXTO -- y un .docx leído como texto es un
  // archivo corrupto que Word abre en blanco.
  async function _llamar(cuerpo) {
    const { data: sesion } = await window.supabaseClient.auth.getSession();
    const token = sesion?.session?.access_token;
    if (!token) throw new Error('la sesión se venció; vuelve a entrar');

    const cfg = window.APP_CONFIG || {};
    if (!cfg.SUPABASE_URL) throw new Error('falta la configuración del proyecto');
    const r = await fetch(`${cfg.SUPABASE_URL}/functions/v1/${FUNCION}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: cfg.SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(cuerpo),
    });
    if (!r.ok) {
      // La función contesta los errores en JSON, con el motivo escrito y, a
      // veces, un código (office365_no_configurado) que la pantalla usa para
      // ofrecer el camino a mano.
      let motivo = `la función respondió ${r.status}`;
      let codigo = null;
      try {
        const j = await r.json();
        if (j && j.message) motivo = j.message;
        if (j && j.codigo) codigo = j.codigo;
      } catch {
        /* no era JSON: se queda el código */
      }
      const e = new Error(motivo);
      e.codigo = codigo;
      e.status = r.status;
      throw e;
    }
    return r;
  }

  // formato: 'docx' (el Word aprobado) o 'pdf' (ese mismo Word convertido por
  // Office 365). Devuelve { blob, nombre }.
  async function pedir(datos, formato = 'docx') {
    const r = await _llamar({ datos, formato });
    const blob = await r.blob();
    if (!blob || blob.size < 1000) {
      throw new Error('la función devolvió un archivo vacío');
    }
    if (formato === 'pdf') {
      const cabeza = new Uint8Array(await blob.slice(0, 5).arrayBuffer());
      if (String.fromCharCode(...cabeza) !== '%PDF-') {
        throw new Error('la función no devolvió un PDF');
      }
    }
    return { blob, nombre: _nombreDe(r.headers.get('Content-Disposition'), formato) };
  }

  async function _pedirDocx(datos) {
    return pedir(datos, 'docx');
  }

  // ¿Está configurada la conversión con Office 365? Si la consulta falla se
  // contesta que no: el camino a mano (Word -> PDF -> subir) sirve siempre.
  async function office365Disponible() {
    try {
      const r = await _llamar({ consulta: 'office365' });
      const j = await r.json();
      return !!(j && j.office365);
    } catch {
      return false;
    }
  }

  function _nombreDe(disposicion, formato = 'docx') {
    const m = String(disposicion || '').match(/filename="([^"]+)"/);
    return m ? m[1] : `citacion.${formato === 'pdf' ? 'pdf' : 'docx'}`;
  }

  function _descargar(blob, nombre) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Se revoca tarde: revocarlo en el mismo tick le quita el archivo a la
    // descarga que acaba de empezar.
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  // ---- Lo que se llama desde la pantalla ---------------------------------
  //
  // preparar() arma los datos completos -- con las evidencias del anexo y
  // la firma -- sin pedir el documento. Es lo que usa el editor de la
  // citación (js/citacion-envio.js) para mostrarlos y dejarlos corregir.
  // Devuelve { datos, avisos, pruebas }.
  async function preparar(proceso, opciones = {}) {
    if (!window.DatosCitacion) {
      throw new Error('no está cargado el armador de los datos de la citación');
    }
    const primero = window.DatosCitacion.armar(proceso, opciones);
    // El informe primero: es la prueba a), y el anexo va en el orden de
    // las pruebas.
    let evidencias = [];
    let avisosEv = [];
    if (!opciones.sinEvidencias) {
      const delInforme = await evidenciasDelInforme(opciones.informe, opciones.progreso);
      const delProceso = await evidenciasDe(primero.pruebas, proceso);
      evidencias = delInforme.evidencias.concat(delProceso.evidencias);
      avisosEv = delInforme.avisos.concat(delProceso.avisos);
    }
    const { firma, avisos: avisosFirma } = await firmaDe(opciones.firmante);

    // Se vuelve a armar CON las evidencias: las leyendas del anexo llevan la
    // letra de su prueba, y esa letra la pone el armador.
    const { datos, avisos, pruebas } = window.DatosCitacion.armar(
      proceso, Object.assign({}, opciones, { evidencias, firmaImagen: firma }),
    );
    return { datos, avisos: avisos.concat(avisosEv).concat(avisosFirma), pruebas };
  }

  // Devuelve { ok, nombre, avisos }. NO abre ventanas ni pinta nada: la
  // pantalla decide cómo mostrar los avisos, y así esto se puede medir.
  async function generar(proceso, opciones = {}) {
    const { datos, avisos } = await preparar(proceso, opciones);
    const { blob, nombre } = await _pedirDocx(datos);
    _descargar(blob, nombre);
    return {
      ok: true,
      nombre,
      avisos,
      datos,
    };
  }

  return {
    generar, preparar, pedir, office365Disponible,
    evidenciasDe, evidenciasDelInforme, firmaDe, mensajeError,
    _reducir, _base64, _nombreDe, _descargar,
  };
})();

window.CitacionWord = CitacionWord;

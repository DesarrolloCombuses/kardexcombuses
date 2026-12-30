// Link público para notificar un documento disciplinario. Lo abre la persona
// desde su celular, sin usuario ni contraseña: lee el documento y firma el
// recibido ahí mismo.
//
// EL DOCUMENTO VA EN UN IFRAME AISLADO, Y NO ES ADORNO
// El HTML lo armó el ERP con los datos del expediente (el motivo, las normas,
// las pruebas: texto que alguien escribió a mano en un formulario). Pegarlo
// con innerHTML en esta página sería dejar que ese texto corra como código si
// alguna vez se escapa del escape. En el iframe va con sandbox y SIN
// allow-scripts, así que se ve y no se ejecuta. allow-same-origin está puesto
// únicamente para poder medirle el alto -- sin él, el documento queda dentro
// de una caja de altura fija y en un celular eso es un documento ilegible.
// Las dos juntas (same-origin Y scripts) sí serían un agujero; esa
// combinación no se usa acá.
//
// EL AJUSTE DE LETRA TAMPOCO CAMBIA EL DOCUMENTO
// El documento trae el CSS con el que se imprime en papel (18 cm de ancho,
// márgenes de hoja). En una pantalla de 390 px eso sale cortado, así que se
// le añade una hoja de estilo DESPUÉS de cargarlo, desde el DOM, y no
// metiéndola dentro del HTML: lo que se guardó y lo que tiene huella sigue
// siendo exactamente el documento, y lo que cambia es cómo se ve -- lo mismo
// que pasa entre una hoja impresa y la misma hoja en pantalla.
//
// Nada de lo que se comprueba acá es la seguridad: el servidor vuelve a
// validar el token, la cédula y la doble firma.

const NotificacionPublica = {
  _token: null,
  _cedula: null,
  _firma: null,
  _html: null,
  _titulo: null,
  _enviando: false,

  async iniciar() {
    document.getElementById('nt-year').textContent = new Date().getFullYear();
    this._token = new URLSearchParams(window.location.search).get('t');

    if (!this._token) {
      return this._aviso('Link incompleto',
        'Este link no trae el código del documento. Pídele a Gestión Humana que te lo reenvíe completo.');
    }

    let info;
    try {
      info = await DB.pdPublicaObtener(this._token);
    } catch (err) {
      return this._aviso('No pudimos abrir el documento',
        'Revisa tu conexión e intenta de nuevo. Si sigue igual, avísale a Gestión Humana. (' + err.message + ')');
    }

    if (!info || !info.ok) {
      if (info && info.motivo === 'vencida') {
        return this._aviso('Este link ya venció',
          'Los links de notificación duran 30 días. Pídele a Gestión Humana que te envíe uno nuevo '
          + 'o que te entregue el documento en físico.');
      }
      if (info && info.motivo === 'anulada') {
        return this._aviso('Este link ya no sirve',
          'Gestión Humana lo reemplazó, probablemente porque corrigió el documento. '
          + 'Busca el mensaje más reciente que te enviaron, o pídeles el nuevo.');
      }
      return this._aviso('Este link no es válido',
        'Puede estar mal copiado. Revisa que lo hayas pegado completo, o pídele a Gestión Humana que te lo reenvíe.');
    }

    // Antes de la cédula solo se dice QUÉ clase de documento es. Ni de quién
    // es, ni qué dice.
    document.getElementById('nt-cedula-titulo').textContent = {
      decision: 'Tienes una decisión de Gestión Humana',
      descargos: 'Tienes un acta para revisar y firmar',
      recordatorio: 'Recordatorio de una cita con Gestión Humana',
    }[info.documento] || 'Tienes una citación de Gestión Humana';
    this._documento = info.documento || '';
    this._textoDeLaFirma();
    this._mostrar('nt-paso-cedula');

    document.getElementById('nt-form-cedula').addEventListener('submit', (e) => {
      e.preventDefault();
      this._identificar();
    });
    document.getElementById('nt-form-firma').addEventListener('submit', (e) => {
      e.preventDefault();
      this._firmar();
    });
    document.getElementById('nt-form-motivo').addEventListener('submit', (e) => {
      e.preventDefault();
      this._noFirmar();
    });
    document.getElementById('nt-firma-limpiar').addEventListener('click', () => {
      if (this._firma) this._firma.clear();
    });
    document.getElementById('nt-no-firmo').addEventListener('click', () => {
      document.getElementById('nt-form-firma').classList.add('hidden');
      document.getElementById('nt-form-motivo').classList.remove('hidden');
      document.getElementById('nt-motivo-texto').focus();
    });
    document.getElementById('nt-motivo-volver').addEventListener('click', () => {
      document.getElementById('nt-form-motivo').classList.add('hidden');
      document.getElementById('nt-form-firma').classList.remove('hidden');
    });
    document.getElementById('nt-guardar-copia').addEventListener('click', () => this._guardarCopia());
    document.getElementById('nt-descargar-word').addEventListener('click', () => this._descargarWord());
  },

  // QUE DICE LA FIRMA, QUE NO ES LO MISMO EN LOS TRES DOCUMENTOS
  //
  // En la citación y en la decisión la firma es un recibido: el RIT (art.
  // 106 num. 10) solo pide constancia de que le llegó. En el acta de
  // descargos la firma dice otra cosa -- que lo escrito es lo que declaró --
  // y de eso depende que el acta sirva de prueba. Decirle "firma el
  // recibido" sobre un acta sería pedirle que firme una cosa llamándola
  // otra, y es justo lo que después sirve para tumbar la sanción.
  //
  // El texto es de este archivo, no de la base: nada de lo que escriba
  // Gestión Humana llega a este innerHTML.
  _textoDeLaFirma() {
    const aviso = document.getElementById('nt-aviso-legal');
    const boton = document.getElementById('nt-firmar-texto');
    if (!aviso || !boton) return;
    // En el recordatorio la firma no es un recibido de la notificacion --
    // esa ya se hizo con la citacion -- sino la constancia de que la persona
    // vio el recordatorio. Llamarlo "recibido" aqui sugeriria que este
    // documento es el que la notifica, y no lo es.
    if (this._documento === 'recordatorio') {
      aviso.innerHTML = 'Esto es solo un recordatorio de tu cita: <strong>no reemplaza la citación</strong> '
        + 'que ya recibiste. Al firmar queda constancia de que viste el día y la hora. '
        + 'Si no vas a poder asistir, dilo con el botón de abajo y escribe por qué.';
      boton.textContent = 'Ya quedé enterado';
      // En un recordatorio "no quiero firmar" no es lo que la persona va a
      // querer decir: lo que tiene que poder decir es que no va a poder ir.
      const noFirmo = document.getElementById('nt-no-firmo-texto');
      const pregunta = document.getElementById('nt-motivo-pregunta');
      if (noFirmo) noFirmo.textContent = 'No voy a poder asistir';
      if (pregunta) pregunta.textContent = '¿Por qué no vas a poder asistir?';
      return;
    }
    if (this._documento === 'descargos') {
      aviso.innerHTML = 'Tu firma dice que <strong>lo que quedó escrito es lo que tú declaraste</strong> '
        + 'en la diligencia. No significa que estés de acuerdo con que la empresa te sancione. '
        + 'Si algo no es lo que dijiste, <strong>no lo firmes</strong>: usa el botón de abajo y escribe '
        + 'qué está mal. Queda escrito y Gestión Humana tiene que revisarlo.';
      boton.textContent = 'Firmar el acta';
      return;
    }
    aviso.innerHTML = 'Tu firma solo dice que <strong>recibiste</strong> este documento y que lo '
      + 'leíste. No significa que estés de acuerdo con lo que dice. Si no quieres '
      + 'firmar, puedes decirlo con el botón de abajo: la notificación vale igual '
      + 'y queda escrito que te negaste y por qué.';
    boton.textContent = 'Firmar el recibido';
  },

  _aviso(titulo, texto) {
    document.getElementById('nt-aviso-titulo').textContent = titulo;
    document.getElementById('nt-aviso-texto').textContent = texto;
    this._mostrar('nt-aviso');
  },

  _mostrar(id) {
    ['nt-cargando', 'nt-aviso', 'nt-paso-cedula', 'nt-paso-doc', 'nt-gracias']
      .forEach((x) => document.getElementById(x).classList.toggle('hidden', x !== id));
  },

  async _identificar() {
    const campo = document.getElementById('nt-cedula');
    const msg = document.getElementById('nt-msg-cedula');
    const cedula = campo.value.trim();
    if (!cedula) {
      msg.className = 'form-msg error';
      msg.textContent = 'Escribe tu número de cédula.';
      return;
    }

    const boton = document.getElementById('nt-abrir');
    boton.disabled = true;
    msg.className = 'form-msg';
    msg.textContent = 'Abriendo…';

    let r;
    try {
      r = await DB.pdPublicaIdentificar(this._token, cedula);
    } catch (err) {
      boton.disabled = false;
      msg.className = 'form-msg error';
      msg.textContent = 'No pudimos consultar. Revisa tu conexión e intenta de nuevo.';
      return;
    }
    boton.disabled = false;

    if (!r || !r.ok) {
      msg.className = 'form-msg error';
      if (r && r.motivo === 'no_es_su_documento') {
        // No se dice de quién es el documento ni si esa cédula existe en la
        // empresa: solo que no es la del destinatario de ESTE documento.
        msg.textContent = 'Ese número no corresponde a la persona a quien va dirigido este documento. '
          + 'Revisa que lo hayas escrito bien.';
      } else if (r && r.motivo === 'link_no_valido') {
        return this._aviso('Este link ya no sirve',
          'Venció o Gestión Humana lo reemplazó mientras lo abrías. Pídeles el nuevo.');
      } else {
        msg.textContent = 'Escribe tu número de cédula.';
      }
      return;
    }

    msg.textContent = '';
    this._cedula = cedula;
    this._html = r.html;
    this._titulo = r.titulo || 'Documento';

    document.getElementById('nt-doc-titulo').textContent = this._titulo;
    document.getElementById('nt-yo').innerHTML =
      `<strong>${this._esc(r.nombre || '')}</strong>`
      + `<small>Cédula ${this._esc(cedula)}</small>`;

    this._mostrar('nt-paso-doc');
    this._pintarDocumento(r.html);
    // Solo la citación que salió por correo trae el archivo: el PDF desde
    // v1.272.0, el Word antes. Se muestra también después de firmar: es el
    // documento que la persona tiene que conservar.
    document.getElementById('nt-descarga').classList.toggle('hidden', !r.tiene_archivo);
    const esPdf = /\.pdf$/i.test(r.archivo_nombre || '');
    this._tipoArchivo = esPdf ? 'el PDF' : 'el Word';
    document.querySelector('#nt-descargar-word span').textContent =
      `Descargar la citación (${esPdf ? 'PDF' : 'Word'})`;
    document.querySelector('#nt-descarga .nt-descarga-ayuda').textContent = esPdf
      ? 'Es el documento oficial, en PDF. En el celular se abre con el navegador o con cualquier lector de PDF.'
      : 'Es el documento oficial. Para abrirlo en el celular sirve Word, Google Docs o una aplicación parecida.';
    document.getElementById('nt-msg-descarga').textContent = '';
    this._cerrada = !!(r.firmada_at || r.rechazada_at);

    // Si ya firmó o ya se negó, se muestra el documento pero no se vuelve a
    // pedir la firma: una firma que se puede repetir no prueba nada.
    const ya = document.getElementById('nt-ya');
    const bloque = document.getElementById('nt-bloque-firma');
    if (r.firmada_at) {
      ya.textContent = ({
        descargos: 'Ya firmaste esta acta el ',
        recordatorio: 'Ya dijiste que quedaste enterado de la cita, el ',
      }[this._documento] || 'Ya firmaste el recibido de este documento el ')
        + this._fechaHora(r.firmada_at) + '. No hay que hacer nada más.';
      ya.classList.remove('hidden');
      bloque.classList.add('hidden');
      return;
    }
    if (r.rechazada_at) {
      ya.textContent = 'El ' + this._fechaHora(r.rechazada_at)
        + ' dijiste que no querías firmar, y quedó anotado. '
        + 'La notificación vale igual; el documento queda acá para que lo consultes.';
      ya.classList.remove('hidden');
      bloque.classList.add('hidden');
      return;
    }

    ya.classList.add('hidden');
    bloque.classList.remove('hidden');
    document.getElementById('nt-form-motivo').classList.add('hidden');
    document.getElementById('nt-form-firma').classList.remove('hidden');

    // El lienzo se crea DESPUÉS de mostrar la tarjeta: un canvas
    // dimensionado mientras su contenedor está en display:none queda de 0
    // píxeles y la firma no se ve.
    if (!this._firma) this._firma = new SignaturePad(document.getElementById('nt-firma-canvas'));
    this._firma.resize();
    this._firma.clear();
  },

  // Ver el encabezado de este archivo: sandbox sin allow-scripts.
  _pintarDocumento(html) {
    const marco = document.getElementById('nt-doc-marco');
    marco.innerHTML = '';
    const marcoIframe = document.createElement('iframe');
    marcoIframe.setAttribute('sandbox', 'allow-same-origin');
    marcoIframe.setAttribute('title', this._titulo || 'Documento');
    marcoIframe.srcdoc = html;
    marcoIframe.addEventListener('load', () => this._ajustarDocumento(marcoIframe));
    marco.appendChild(marcoIframe);
  },

  _ajustarDocumento(marcoIframe) {
    let doc;
    try {
      doc = marcoIframe.contentDocument;
    } catch (err) {
      doc = null;   // sin acceso se queda con el alto mínimo del CSS
    }
    if (!doc || !doc.body) return;

    const estilo = doc.createElement('style');
    estilo.textContent = [
      'html,body{margin:0!important;padding:0!important;background:#fff}',
      'body{font-size:12.5pt!important;line-height:1.5!important;padding:14px 13px 20px!important}',
      '.doc-wrap{max-width:none!important;padding:0!important}',
      'img{max-width:100%!important;height:auto!important}',
      'table{width:100%!important;table-layout:fixed}',
      'td,th{word-break:break-word}',
      '*{max-width:100%!important}',
    ].join('');
    doc.head ? doc.head.appendChild(estilo) : doc.body.appendChild(estilo);

    // Dos pasadas: la primera tras aplicar el estilo, la segunda cuando ya
    // cargaron las imágenes (la firma del jefe, el membrete), que es lo que
    // cambia el alto de verdad.
    const medir = () => {
      const alto = Math.max(doc.body.scrollHeight, doc.documentElement.scrollHeight || 0);
      if (alto > 0) marcoIframe.style.height = (alto + 8) + 'px';
    };
    medir();
    setTimeout(medir, 350);
    try {
      Array.from(doc.images || []).forEach((img) => {
        if (!img.complete) img.addEventListener('load', medir);
      });
    } catch (err) {
      /* si no se pueden recorrer las imágenes, queda el alto de la primera medida */
    }
  },

  // Que la persona se quede con el documento. Se descarga como archivo y no
  // se abre en otra pestaña: un archivo descargado no ejecuta nada.
  _guardarCopia() {
    if (!this._html) return;
    const nombre = (this._titulo || 'documento')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '').toLowerCase() || 'documento';
    const blob = new Blob([this._html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nombre + '.html';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  },

  // El documento oficial (PDF o Word). El link firmado lo da el servidor solo con el token Y la
  // cédula, y cuenta la descarga. Se baja como archivo (el servidor lo manda
  // como adjunto): no se abre nada dentro de esta página.
  async _descargarWord() {
    if (this._bajando || !this._cedula) return;
    const msg = document.getElementById('nt-msg-descarga');
    const boton = document.getElementById('nt-descargar-word');
    this._bajando = true;
    boton.disabled = true;
    msg.className = 'form-msg';
    msg.textContent = 'Preparando la descarga…';
    try {
      let r;
      try {
        r = await DB.pdPublicaArchivo(this._token, this._cedula);
      } catch (err) {
        msg.className = 'form-msg error';
        msg.textContent = 'No pudimos preparar la descarga. Revisa tu conexión e intenta de nuevo.';
        return;
      }
      if (!r || !r.ok) {
        if (r && r.motivo === 'link_no_valido') {
          this._aviso('Este link ya no sirve',
            'Venció o Gestión Humana lo reemplazó. Busca el mensaje más reciente que te enviaron, o pídeles el nuevo.');
          return;
        }
        msg.className = 'form-msg error';
        msg.textContent = r && r.motivo === 'archivo_vencido'
          ? `${this._tipoArchivo === 'el PDF' ? 'El PDF' : 'El Word'} ya no está disponible para descargar. `
            + 'Pídele a Gestión Humana que te lo envíe de nuevo o que te lo entregue en físico. '
            + 'El documento sigue acá abajo para leerlo.'
          : 'Este documento no tiene un archivo para descargar. Puedes leerlo acá abajo y guardar una copia.';
        return;
      }
      // Solo un link firmado del almacenamiento de la empresa: lo que no sea
      // eso no se abre, venga de donde venga.
      if (!/^https:\/\/[a-z0-9]+\.supabase\.co\/storage\/v1\/object\/sign\//.test(String(r.url || ''))) {
        msg.className = 'form-msg error';
        msg.textContent = 'No pudimos preparar la descarga. Avísale a Gestión Humana.';
        return;
      }
      const a = document.createElement('a');
      a.href = r.url;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      msg.className = 'form-msg success';
      msg.textContent = 'Listo: busca el archivo en las descargas de tu celular.'
        + (this._cerrada ? '' : ' Después firma el recibido aquí abajo.');
    } finally {
      this._bajando = false;
      boton.disabled = false;
    }
  },

  async _firmar() {
    if (this._enviando) return;
    const msg = document.getElementById('nt-msg-firma');

    if (!this._firma || this._firma.isEmpty()) {
      msg.className = 'form-msg error';
      msg.textContent = 'Falta tu firma: dibújala en el recuadro con el dedo.';
      return;
    }

    this._enviando = true;
    const boton = document.getElementById('nt-firmar');
    boton.disabled = true;
    msg.className = 'form-msg';
    msg.textContent = 'Enviando…';

    let r;
    try {
      r = await DB.pdPublicaFirmar(this._token, this._cedula,
        this._firma.toDataURL(), this._dispositivo());
    } catch (err) {
      this._enviando = false;
      boton.disabled = false;
      msg.className = 'form-msg error';
      msg.textContent = 'No pudimos guardar tu firma. Revisa tu conexión e intenta de nuevo.';
      return;
    }
    this._enviando = false;
    boton.disabled = false;

    if (!r || !r.ok) {
      if (r && r.motivo === 'ya_firmada') {
        return this._gracias('Ya estaba firmado',
          'Este documento ya tenía tu firma. No hay que hacer nada más.');
      }
      if (r && r.motivo === 'ya_rechazada') {
        return this._gracias('Ya habías respondido',
          'Quedó anotado que no quisiste firmar. La notificación vale igual.');
      }
      if (r && r.motivo === 'link_no_valido') {
        return this._aviso('Este link ya no sirve',
          'Venció o Gestión Humana lo reemplazó mientras firmabas. Avísales para que te manden el nuevo.');
      }
      msg.className = 'form-msg error';
      msg.textContent = r && r.motivo === 'sin_firma'
        ? 'Falta tu firma: dibújala en el recuadro con el dedo.'
        : 'No pudimos guardar tu firma. Intenta de nuevo.';
      return;
    }

    this._gracias('Firmado',
      'Gracias, ' + String(r.nombre || '').split(' ').slice(-2).join(' ').trim()
      + '. Quedó registrado que recibiste este documento. Puedes guardar una copia '
      + 'volviendo a abrir el link con tu cédula.');
  },

  async _noFirmar() {
    if (this._enviando) return;
    const msg = document.getElementById('nt-msg-motivo');
    const motivo = document.getElementById('nt-motivo-texto').value.trim();

    this._enviando = true;
    const boton = document.getElementById('nt-motivo-enviar');
    boton.disabled = true;
    msg.className = 'form-msg';
    msg.textContent = 'Enviando…';

    let r;
    try {
      r = await DB.pdPublicaNoFirmar(this._token, this._cedula, motivo || null, this._dispositivo());
    } catch (err) {
      this._enviando = false;
      boton.disabled = false;
      msg.className = 'form-msg error';
      msg.textContent = 'No pudimos guardar tu respuesta. Revisa tu conexión e intenta de nuevo.';
      return;
    }
    this._enviando = false;
    boton.disabled = false;

    if (!r || !r.ok) {
      if (r && r.motivo === 'ya_firmada') {
        return this._gracias('Ya estaba firmado',
          'Este documento ya tenía tu firma, así que no se registró la negativa.');
      }
      if (r && r.motivo === 'ya_rechazada') {
        return this._gracias('Ya habías respondido',
          'Quedó anotado que no quisiste firmar.');
      }
      if (r && r.motivo === 'link_no_valido') {
        return this._aviso('Este link ya no sirve',
          'Venció o Gestión Humana lo reemplazó. Avísales.');
      }
      msg.className = 'form-msg error';
      msg.textContent = 'No pudimos guardar tu respuesta. Intenta de nuevo.';
      return;
    }

    // En el acta la negativa no es un "vale igual": si dice que el acta no
    // refleja lo que declaró, eso es una objecion al contenido y Gestion
    // Humana tiene que resolverla antes de decidir. Prometerle que "vale
    // igual" seria decirle que su objecion no cambia nada.
    // En el recordatorio no se le puede prometer que la cita se mueve: eso
    // lo decide Gestion Humana. Decirle "quedo anotado" a secas lo dejaria
    // creyendo que ya no tiene que ir, y la inasistencia tiene las
    // consecuencias que dice la citacion.
    this._gracias('Quedó anotado', {
      descargos: 'Registramos que no firmaste el acta y lo que escribiste. Tus palabras quedan en el '
        + 'expediente, y Gestión Humana tiene que revisar lo que señalaste antes de decidir.',
      recordatorio: 'Registramos lo que escribiste y Gestión Humana lo va a ver. Ojo: esto NO '
        + 'cambia por sí solo la fecha de la diligencia. Mientras no te avisen que se movió, '
        + 'la cita sigue en pie el día y la hora que dice la citación.',
    }[this._documento]
      || 'Registramos que no quisiste firmar y lo que escribiste. La notificación vale igual: '
        + 'el documento se entiende recibido, y tu razón queda en el expediente con tus palabras.');
  },

  _gracias(titulo, texto) {
    document.getElementById('nt-gracias-titulo').textContent = titulo;
    document.getElementById('nt-gracias-texto').textContent = texto;
    this._mostrar('nt-gracias');
  },

  // Para la evidencia de la firma. No es identificación, es contexto: sirve
  // para describir desde qué aparato se firmó.
  _dispositivo() {
    try {
      return String(navigator.userAgent || '').slice(0, 290);
    } catch (err) {
      return 'desconocido';
    }
  },

  _fechaHora(ts) {
    if (!ts) return '—';
    const d = new Date(ts);
    if (isNaN(d.getTime())) return '—';
    try {
      return new Intl.DateTimeFormat('es-CO', {
        timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', year: 'numeric',
        hour: 'numeric', minute: '2-digit', hour12: true,
      }).format(d).replace(',', '');
    } catch (err) {
      return d.toISOString().slice(0, 10);
    }
  },

  _esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  },
};

document.addEventListener('DOMContentLoaded', () => NotificacionPublica.iniciar());

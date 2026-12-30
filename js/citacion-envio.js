// Revisar, corregir y enviar la citación a descargos (v1.272.0).
//
// POR QUÉ EXISTE
// Antes de enviarle una citación a una persona, quien la manda tiene que
// verla COMPLETA y poder corregirla sin salir del programa. Antes no se
// podía: el Word del ERP salía con las cláusulas del contrato en amarillo, se
// completaba a mano en Word, y lo que se mandaba nunca se había leído en
// Kardex.
//
// EL RECORRIDO
//   1. Revisar y corregir. Kardex arma la citación con los datos del proceso
//      (js/datos-citacion.js) y la muestra por secciones, igual que el
//      documento: encabezado, diligencia, cómo se enteró la empresa, hechos,
//      contrato, normas, pruebas y leyendas del anexo. Todo eso se edita.
//      Los párrafos legales fijos (art. 115, los cinco días hábiles, los
//      testigos, la no comparecencia) no: son los del formato aprobado.
//   2. Leer el PDF. El documento lo sigue armando el generador aprobado (la
//      Edge Function kardex-citacion-docx, con el membrete y la firma) y lo
//      convierte a PDF Office 365. Mientras Office 365 no esté configurado:
//      se descarga el Word, se exporta a PDF desde Word y se sube. En los dos
//      casos el PDF se muestra página por página, y no se puede enviar sin
//      haber llegado a la última y marcado que se leyó completo.
//   3. Enviar. Ese mismo PDF sale por correo (Pabbly + Office 365, con el
//      texto del PDF en el cuerpo y el link para firmar el recibido) y por
//      WhatsApp (directo a WATI, con el PDF adjunto). La pantalla dice a qué
//      correo y a qué número salió, y sigue el estado de cada uno.
//
// POR QUÉ NO HAY VISTA PREVIA EN HTML
// El kit de Gestión Humana prohíbe producir la citación con HTML o con una
// librería de PDF «incluso para la vista previa»: saldría otro documento.
// Acá lo que se lee es el PDF de verdad, dibujado con pdf.js.
//
// EL BORRADOR
// Lo que se corrige se guarda en sessionStorage, por proceso: sobrevive a
// cerrar esta ventana o recargar la página, y se borra al cerrar la pestaña o
// al enviar. No en localStorage: es el texto de una citación, con el nombre y
// la cédula de la persona. Las cláusulas del contrato sí se recuerdan por
// cargo en localStorage (no son de nadie: son las del contrato del cargo).

const CitacionEnvio = (() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
  const F = () => window.FechasProceso;
  const D = () => window.DatosCitacion;

  const TOPE_PDF = 25 * 1024 * 1024;
  const NOMBRE_PDF = 'Citacion_a_descargos_COMBUSES.pdf';
  const PARRAFOS_FIJOS = 'Los párrafos legales —el del artículo 115 del Código Sustantivo del Trabajo, '
    + 'los cinco días hábiles para controvertir las pruebas, los dos testigos y la no comparecencia— '
    + 'son los del formato aprobado y no se editan.';

  const claveBorrador = (id) => `kardex.citacion.borrador.${id}`;
  const normCargo = (c) => String(c || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const claveContrato = (cargo) => `kardex.citacion.contrato.${normCargo(cargo) || 'sin-cargo'}`;
  const fmtCel = (c) => String(c || '').replace(/^(\d{3})(\d{3})(\d{4})$/, '$1 $2 $3');
  const claveEvidencia = (e) => `${e.prueba_id || ''}|${e.archivo || ''}`;
  const sinLetra = (s) => String(s || '').replace(/^\s*[a-z]\)\s*/i, '').trim();
  const iso10 = (v) => String(v || '').slice(0, 10);
  const hhmm = (v) => {
    const m = String(v || '').match(/^(\d{1,2}):(\d{2})/);
    return m ? `${m[1].padStart(2, '0')}:${m[2]}` : '';
  };

  // ---- Del armado a lo que se edita, y de vuelta ---------------------------

  // base: lo que devolvió CitacionWord.preparar(): { datos, avisos, pruebas }.
  // El estado guarda las fechas en AAAA-MM-DD y la hora en HH:MM, que es lo
  // que entienden los campos de fecha y hora; el texto largo ("viernes 8 de
  // enero de 2027") se vuelve a sacar al generar.
  function estadoDesde(base, proceso, informe) {
    const d = base.datos;
    const p = proceso || {};
    const leyendas = {};
    (d.evidencias || []).forEach((e) => { leyendas[claveEvidencia(e)] = sinLetra(e.leyenda); });
    return {
      fechaCarta: F() ? F().hoy() : new Date().toISOString().slice(0, 10),
      trabajador: Object.assign({}, d.trabajador),
      diligencia: iso10(p.fecha_citacion),
      hora: hhmm(p.hora_citacion),
      lugar: d.lugar || '',
      conocimiento: iso10(p.fecha_conocimiento || (informe && informe.fecha_entrega)),
      origen_informe: d.origen_informe || '',
      hechos: (d.hechos || []).map((h) => ({ titulo: h.titulo || '', texto: h.texto || '' })),
      incluir_manual: !!d.incluir_manual,
      contrato: (d.contrato || []).slice(),
      normas: JSON.parse(JSON.stringify(d.normas || [])),
      pruebas: (base.pruebas || []).map((x) => ({ texto: x.texto || '', prueba_id: x.prueba_id || null })),
      leyendas,
    };
  }

  // Lo que va a la Edge Function: la misma forma que arma DatosCitacion.
  function datosDesde(est, base) {
    const d = base.datos;
    const f = F();
    const C = D();
    const pruebas = est.pruebas.filter((x) => String(x.texto || '').trim());
    const letraDe = {};
    pruebas.forEach((x, i) => { if (x.prueba_id) letraDe[x.prueba_id] = String.fromCharCode(97 + i); });
    const orden = {};
    pruebas.forEach((x, i) => { if (x.prueba_id && orden[x.prueba_id] === undefined) orden[x.prueba_id] = i; });
    // El anexo va en el orden de las pruebas, y cada foto con la letra de la
    // suya: si se reordenan las pruebas, las letras del anexo se mueven con
    // ellas.
    const evidencias = (d.evidencias || [])
      .map((e, i) => ({ e, i }))
      .sort((a, b) => ((orden[a.e.prueba_id] ?? 999) - (orden[b.e.prueba_id] ?? 999)) || (a.i - b.i))
      .map(({ e }) => {
        const leyenda = (est.leyendas[claveEvidencia(e)] ?? sinLetra(e.leyenda)).trim();
        const letra = letraDe[e.prueba_id];
        return Object.assign({}, e, { leyenda: letra ? `${letra}) ${leyenda}` : leyenda });
      });
    const t = est.trabajador;
    return {
      fecha_citacion: f ? f.textoCorto(est.fechaCarta) : est.fechaCarta,
      trabajador: {
        tratamiento: t.tratamiento || 'Señor(a)',
        nombre: String(t.nombre || '').trim(),
        cedula: C ? C.cedulaConPuntos(t.cedula) : String(t.cedula || '').trim(),
        cargo: String(t.cargo || '').trim(),
        ciudad: String(t.ciudad || '').trim() || 'Medellín',
      },
      fecha_descargos: f ? f.texto(est.diligencia) : est.diligencia,
      hora_descargos: C ? C.horaColombiana(est.hora) : est.hora,
      lugar: String(est.lugar || '').trim(),
      fecha_conocimiento: f ? f.textoCorto(est.conocimiento) : est.conocimiento,
      origen_informe: String(est.origen_informe || '').trim(),
      incluir_manual: !!est.incluir_manual,
      hechos: est.hechos
        .map((h) => ({ titulo: String(h.titulo || '').trim().replace(/\.+$/, ''), texto: String(h.texto || '').trim() }))
        .filter((h) => h.titulo || h.texto),
      contrato: est.contrato.map((x) => String(x || '').trim()).filter(Boolean),
      normas: est.normas.map((b) => {
        const secciones = (b.secciones || []).map((s) => {
          const items = (s.items || [])
            .map((it) => ({ num: String(it.num || '').trim(), texto: String(it.texto || '').trim() }))
            .filter((it) => it.texto);
          const sec = { encabezado: String(s.encabezado || '').trim(), items };
          if (String(s.capitulo || '').trim()) sec.capitulo = String(s.capitulo).trim();
          return sec;
        }).filter((s) => s.items.length || s.encabezado);
        const out = { titulo: b.titulo, secciones };
        if (String(b.nota || '').trim()) out.nota = String(b.nota).trim();
        return out;
      }).filter((b) => b.secciones.some((s) => s.items.length)),
      pruebas: pruebas.map((x) => {
        const s = String(x.texto).trim();
        return /[.!?]$/.test(s) ? s : `${s}.`;
      }),
      evidencias,
      hay_video: !!d.hay_video,
      firmante: d.firmante,
    };
  }

  // errores: no se puede generar. avisos: se puede, pero hay que mirarlo.
  function validar(est, base) {
    const errores = [];
    const avisos = [];
    const f = F();
    const t = est.trabajador || {};
    const hoy = f ? f.hoy() : new Date().toISOString().slice(0, 10);
    if (!String(t.nombre || '').trim()) errores.push({ campo: 'trabajador.nombre', msg: 'Falta el nombre del trabajador.' });
    const ced = String(t.cedula || '').replace(/\D/g, '');
    if (ced.length < 5) errores.push({ campo: 'trabajador.cedula', msg: 'Falta la cédula del trabajador, o está incompleta.' });
    if (!String(t.cargo || '').trim()) errores.push({ campo: 'trabajador.cargo', msg: 'Falta el cargo del trabajador.' });
    if (!est.fechaCarta) errores.push({ campo: 'fechaCarta', msg: 'Falta la fecha de la carta.' });
    if (!est.diligencia) {
      errores.push({ campo: 'diligencia', msg: 'Falta la fecha de la diligencia de descargos.' });
    } else if (est.diligencia < hoy) {
      errores.push({ campo: 'diligencia', msg: 'La fecha de la diligencia ya pasó: la citación mandaría a la persona a una reunión que no existe.' });
    }
    if (!hhmm(est.hora)) errores.push({ campo: 'hora', msg: 'Falta la hora de la diligencia.' });
    if (!String(est.lugar || '').trim()) errores.push({ campo: 'lugar', msg: 'Falta el lugar de la diligencia.' });
    if (!est.conocimiento) errores.push({ campo: 'conocimiento', msg: 'Falta la fecha en que la empresa se enteró de los hechos.' });
    if (!String(est.origen_informe || '').trim()) errores.push({ campo: 'origen_informe', msg: 'Falta decir cómo se enteró la empresa.' });

    const hechos = est.hechos.filter((h) => String(h.titulo || '').trim() || String(h.texto || '').trim());
    if (!hechos.length) errores.push({ campo: 'hechos', msg: 'No hay ningún hecho: la citación saldría sin contar qué pasó.' });
    est.hechos.forEach((h, i) => {
      const ti = String(h.titulo || '').trim();
      const tx = String(h.texto || '').trim();
      if (!ti && !tx) return;
      if (!ti) errores.push({ campo: `hechos.${i}.titulo`, msg: `Al hecho ${i + 1} le falta el título.` });
      else if (!/^Presunt[oa] /.test(ti)) {
        errores.push({ campo: `hechos.${i}.titulo`, msg: `El título del hecho ${i + 1} tiene que empezar por «Presunto» o «Presunta»: antes de la decisión nada está probado.` });
      }
      if (!tx) errores.push({ campo: `hechos.${i}.texto`, msg: `Al hecho ${i + 1} le falta el relato.` });
    });

    const contrato = est.contrato.map((x) => String(x || '').trim()).filter(Boolean);
    if (!contrato.length) {
      errores.push({ campo: 'contrato', msg: 'Faltan las cláusulas del contrato de trabajo (y las funciones del cargo, si van). Sin ellas el documento sale con un párrafo para completar.' });
    } else if (contrato.some((x) => /\[\s*Gesti[oó]n Humana/i.test(x))) {
      errores.push({ campo: 'contrato', msg: 'En el contrato quedó el texto «[Gestión Humana: insertar…]». Cámbialo por las cláusulas de verdad.' });
    }
    const numerales = est.normas.reduce((n, b) => n + (b.secciones || [])
      .reduce((m, s) => m + (s.items || []).filter((it) => String(it.texto || '').trim()).length, 0), 0);
    if (!numerales) errores.push({ campo: 'normas', msg: 'No hay ningún numeral del reglamento ni del Código: la citación no diría qué se le imputa.' });
    if (!est.pruebas.some((x) => String(x.texto || '').trim())) {
      errores.push({ campo: 'pruebas', msg: 'No hay ninguna prueba: sin pruebas de presente no hay derecho de defensa que ejercer.' });
    }
    const fm = base && base.datos && base.datos.firmante;
    if (!fm || !fm.nombre || !fm.cedula) {
      errores.push({ campo: 'firmante', msg: 'No hay quién firme (o le falta la cédula). Se marca en Empleados → la ficha de quien firma → «Firma los documentos disciplinarios».' });
    } else if (!fm.firma) {
      avisos.push(`${fm.nombre} no tiene la firma cargada en Empleados: el documento sale con la raya en blanco.`);
    }

    if (f && est.conocimiento && est.fechaCarta) {
      const pz = f.plazos(est.conocimiento, est.fechaCarta);
      if (pz && !pz.entrega_a_tiempo) {
        avisos.push(`La citación sale fuera del plazo del art. 106 del RIT: el límite para entregarla era el ${pz.limite_entrega_citacion_texto}.`);
      }
      if (pz && est.diligencia && est.diligencia < pz.primer_dia_descargos) {
        avisos.push('La diligencia queda antes de que se le venzan al trabajador los cinco días hábiles para '
          + `aportar pruebas. El primer día posible es el ${pz.primer_dia_descargos_texto}.`);
      }
    }
    if (ced.length >= 5 && D() && !/^\d{1,3}(\.\d{3})+$/.test(D().cedulaConPuntos(t.cedula))) {
      avisos.push('La cédula no tiene la forma que espera el documento. Revísala.');
    }
    return { errores, avisos };
  }

  // ---- Borrador y cláusulas recordadas -------------------------------------
  function leerBorrador(id) {
    try {
      const j = JSON.parse(sessionStorage.getItem(claveBorrador(id)) || 'null');
      return j && j.estado ? j : null;
    } catch {
      return null;
    }
  }
  function guardarBorrador(id, est) {
    try {
      sessionStorage.setItem(claveBorrador(id), JSON.stringify({ guardado: Date.now(), estado: est }));
    } catch { /* sin espacio: se sigue sin borrador */ }
  }
  function borrarBorrador(id) {
    try { sessionStorage.removeItem(claveBorrador(id)); } catch { /* nada */ }
  }
  function contratoRecordado(cargo) {
    try {
      const j = JSON.parse(localStorage.getItem(claveContrato(cargo)) || 'null');
      return j && Array.isArray(j.parrafos) && j.parrafos.length ? j : null;
    } catch {
      return null;
    }
  }
  function recordarContrato(cargo, parrafos, incluirManual) {
    try {
      localStorage.setItem(claveContrato(cargo), JSON.stringify({
        parrafos, incluir_manual: !!incluirManual, guardado: Date.now(),
      }));
    } catch { /* nada */ }
  }

  // Un borrador viejo no puede perder una prueba que tiene fotos en el
  // anexo: la foto saldría sin su letra.
  function fusionar(borrador, nuevo) {
    const est = Object.assign({}, nuevo, borrador);
    const ids = new Set(est.pruebas.map((x) => x.prueba_id).filter(Boolean));
    nuevo.pruebas.forEach((x) => { if (x.prueba_id && !ids.has(x.prueba_id)) est.pruebas.push(x); });
    est.leyendas = Object.assign({}, nuevo.leyendas, borrador.leyendas || {});
    est.fechaCarta = nuevo.fechaCarta; // la carta es de hoy, no del día del borrador
    return est;
  }

  // ---- La pantalla ---------------------------------------------------------

  // opciones: { proceso, vista, informe, firmante, reincidencia, alTerminar }
  // `vista` es ProcesosDisciplinariosView: de ahí salen los textos de por
  // qué no hay correo y el recuadro de la fecha, para que digan lo mismo que
  // la ficha.
  async function abrir(opciones) {
    const p = opciones.proceso;
    const vista = opciones.vista;
    if (!window.CitacionWord || !window.CorreoCitacion || !D() || !F()) {
      alert('No cargó una parte del programa que arma la citación. Recarga la página (Ctrl+F5) e intenta de nuevo.');
      return;
    }
    if (document.querySelector('.ce-fondo')) return;

    const ui = montar(p);
    ui.ocupado('Armando la citación con los datos del proceso…');

    let base;
    const dest = { correo: null, wa: null };
    let office365 = false;
    try {
      const [b, c, w, o] = await Promise.all([
        CitacionWord.preparar(p, {
          informe: opciones.informe,
          firmante: opciones.firmante,
          reincidencia: opciones.reincidencia,
          progreso: (t) => ui.ocupado(t),
        }),
        DB.getCorreoProceso(p.id).catch((err) => ({ ok: false, motivo: 'error', detalle: err })),
        DB.getWhatsappProceso(p.id).catch((err) => ({ ok: false, motivo: 'error', detalle: err })),
        CitacionWord.office365Disponible(),
        CorreoCitacion.cargarPdfJs().catch(() => null),
      ]);
      base = b;
      dest.correo = c;
      dest.wa = w;
      office365 = o;
    } catch (err) {
      ui.cerrar();
      alert('No se pudo armar la citación: ' + CitacionWord.mensajeError(err));
      return;
    }

    let est = estadoDesde(base, p, opciones.informe);
    const avisosInicio = base.avisos.filter((a) => !/amarillo|resaltado en amarillo|Señor\(a\)|tratamiento/i.test(a)
      && !/no está en el ERP|no están en el ERP/i.test(a));
    let notaContrato = '';
    const borrador = leerBorrador(p.id);
    if (borrador && confirm('Hay una citación de este proceso que empezaste a corregir '
      + `(${new Date(borrador.guardado).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' })}). `
      + '¿Sigues con esa?\n\nAceptar: seguir con lo que corregiste.\nCancelar: empezar de nuevo con los datos del proceso.')) {
      est = fusionar(borrador.estado, est);
    } else {
      borrarBorrador(p.id);
      if (!est.contrato.length) {
        const rec = contratoRecordado(p.empleado_cargo || est.trabajador.cargo);
        if (rec) {
          est.contrato = rec.parrafos.slice();
          est.incluir_manual = !!rec.incluir_manual;
          notaContrato = 'Se llenó con las cláusulas de la última citación que se envió para este mismo cargo. Revísalas: el contrato de esta persona puede decir otra cosa.';
        }
      }
    }

    const ctx = {
      p, vista, base, dest, office365, est, notaContrato, avisosInicio,
      version: 0, pdf: null, enviando: false, ui, opciones,
    };
    ui.ctx = ctx;
    ui.libre();
    pintarPaso1(ctx);
  }

  function montar(p) {
    const fondo = document.createElement('div');
    fondo.className = 'ce-fondo';
    fondo.setAttribute('role', 'dialog');
    fondo.setAttribute('aria-modal', 'true');
    fondo.setAttribute('aria-labelledby', 'ce-titulo');
    fondo.innerHTML = `<div class="ce-caja">
      <header class="ce-cab">
        <div class="ce-cab-txt">
          <h3 id="ce-titulo">Citación a descargos</h3>
          <p class="ce-quien">${esc(p.empleado_nombre || '')}</p>
        </div>
        <ol class="ce-pasos" aria-label="Pasos">
          <li data-paso="1" aria-current="step">Revisar y corregir</li>
          <li data-paso="2">Leer el PDF completo</li>
          <li data-paso="3">Enviar</li>
        </ol>
        <button type="button" class="ce-cerrar" aria-label="Cerrar" title="Cerrar (lo corregido queda guardado)">×</button>
      </header>
      <div class="ce-estado hidden" role="status" aria-live="polite"><span class="ce-giro" aria-hidden="true"></span><span class="ce-estado-txt"></span></div>
      <div class="ce-cuerpo"></div>
      <footer class="ce-pie"></footer>
      <input type="file" class="hidden ce-input-pdf" accept=".pdf,application/pdf" />
    </div>`;
    const ui = {
      fondo,
      cuerpo: fondo.querySelector('.ce-cuerpo'),
      pie: fondo.querySelector('.ce-pie'),
      inputPdf: fondo.querySelector('.ce-input-pdf'),
      ctx: null,
      ocupado(msg) {
        const e = fondo.querySelector('.ce-estado');
        e.classList.remove('hidden');
        e.querySelector('.ce-estado-txt').textContent = msg;
        fondo.querySelectorAll('.ce-pie button, .ce-cuerpo button').forEach((b) => {
          if (!b.disabled) { b.disabled = true; b.dataset.ceBloq = '1'; }
        });
      },
      libre() {
        fondo.querySelector('.ce-estado').classList.add('hidden');
        fondo.querySelectorAll('[data-ce-bloq]').forEach((b) => { b.disabled = false; delete b.dataset.ceBloq; });
      },
      paso(n) {
        fondo.querySelectorAll('.ce-pasos li').forEach((li) => {
          if (Number(li.dataset.paso) === n) li.setAttribute('aria-current', 'step');
          else li.removeAttribute('aria-current');
          li.classList.toggle('hecho', Number(li.dataset.paso) < n);
        });
      },
      cerrar() {
        document.removeEventListener('keydown', tecla, true);
        if (ui.ctx && ui.ctx.observador) ui.ctx.observador.disconnect();
        if (ui.ctx && ui.ctx.seguir) clearTimeout(ui.ctx.seguir);
        fondo.remove();
        document.body.classList.remove('ce-abierto');
      },
    };
    const intentarCerrar = () => {
      if (ui.ctx && ui.ctx.enviando) return;
      ui.cerrar();
      if (ui.ctx && ui.ctx.enviado && ui.ctx.opciones.alTerminar) ui.ctx.opciones.alTerminar();
    };
    const tecla = (ev) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        intentarCerrar();
      }
    };
    document.addEventListener('keydown', tecla, true);
    fondo.querySelector('.ce-cerrar').addEventListener('click', intentarCerrar);
    document.body.appendChild(fondo);
    document.body.classList.add('ce-abierto');
    return ui;
  }

  // ---- Paso 1: el formulario -----------------------------------------------

  const campo = (ruta, valor, { tipo = 'text', etiqueta, ayuda, filas, min, ancho, lista } = {}) => {
    const id = `ce-${ruta.replace(/\./g, '-')}`;
    let control;
    if (tipo === 'area') {
      const r = filas || Math.min(14, Math.max(2, Math.ceil(String(valor || '').length / 95) + 1));
      control = `<textarea id="${id}" data-ruta="${esc(ruta)}" rows="${r}">${esc(valor)}</textarea>`;
    } else if (tipo === 'select') {
      control = `<select id="${id}" data-ruta="${esc(ruta)}">${lista.map((o) => `<option${o === valor ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    } else {
      control = `<input id="${id}" type="${tipo}" data-ruta="${esc(ruta)}" value="${esc(valor)}"${min ? ` min="${esc(min)}"` : ''}${ancho ? ` style="max-width:${ancho}"` : ''} />`;
    }
    return `<label class="ce-campo" for="${id}"><span class="ce-etq">${esc(etiqueta)}</span>${control}${ayuda ? `<span class="ce-ayuda" id="${id}-ayuda">${ayuda}</span>` : ''}</label>`;
  };

  const boton = (accion, texto, datos = {}, clase = 'btn-secondary btn-sm', extra = '') => `<button type="button" class="${clase}" data-accion="${accion}"${Object.entries(datos).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('')}${extra}>${texto}</button>`;

  function htmlPlazo(est) {
    const f = F();
    if (!f || !est.conocimiento || !est.fechaCarta) return 'Pon la fecha en que la empresa se enteró para ver el primer día posible.';
    const pz = f.plazos(est.conocimiento, est.fechaCarta);
    if (!pz) return '';
    const antes = est.diligencia && est.diligencia < pz.primer_dia_descargos;
    return `Primer día posible según el art. 106: <strong>${esc(pz.primer_dia_descargos_texto)}</strong>.`
      + (antes ? ' <span class="ce-mal">La fecha elegida queda antes.</span>' : '')
      + (pz.entrega_a_tiempo ? '' : ` <span class="ce-mal">El plazo para entregar la citación venció el ${esc(pz.limite_entrega_citacion_texto)}.</span>`);
  }

  function pintarPaso1(ctx, { errores = [] } = {}) {
    const { est, base, ui } = ctx;
    ui.paso(1);
    const f = F();
    const t = est.trabajador;
    const fm = base.datos.firmante || {};
    const evid = base.datos.evidencias || [];
    const conEvidencia = new Set(evid.map((e) => e.prueba_id).filter(Boolean));
    const scroll = ui.cuerpo.scrollTop;
    const pdfViejo = ctx.pdf && ctx.pdf.version !== ctx.version;

    const hechos = est.hechos.map((h, i) => `<div class="ce-item">
        <div class="ce-item-cab"><strong>Hecho ${i + 1}</strong>
          <span class="ce-item-acc">${boton('subir', '↑', { lista: 'hechos', i }, 'btn-secondary btn-sm', i === 0 ? ' disabled' : '')}${boton('bajar', '↓', { lista: 'hechos', i }, 'btn-secondary btn-sm', i === est.hechos.length - 1 ? ' disabled' : '')}${boton('quitar', 'Quitar', { lista: 'hechos', i })}</span></div>
        ${campo(`hechos.${i}.titulo`, h.titulo, { etiqueta: 'Título', ayuda: 'Empieza por «Presunto» o «Presunta», con la fecha entre paréntesis.' })}
        ${campo(`hechos.${i}.texto`, h.texto, { tipo: 'area', etiqueta: 'Qué pasó (en condicional o con «presuntamente»)' })}
      </div>`).join('');

    const contrato = est.contrato.map((x, i) => `<div class="ce-item ce-item-fila">
        ${campo(`contrato.${i}`, x, { tipo: 'area', etiqueta: `Párrafo ${i + 1}` })}
        ${boton('quitar', 'Quitar', { lista: 'contrato', i })}
      </div>`).join('');

    const normas = est.normas.map((b, bi) => `<div class="ce-bloque">
        <h5>${esc(b.titulo)}</h5>
        ${(b.secciones || []).map((s, si) => `<div class="ce-seccion">
          ${s.capitulo !== undefined ? campo(`normas.${bi}.secciones.${si}.capitulo`, s.capitulo, { etiqueta: 'Capítulo (opcional)' }) : ''}
          ${campo(`normas.${bi}.secciones.${si}.encabezado`, s.encabezado, { etiqueta: 'Artículo' })}
          ${(s.items || []).map((it, ii) => `<div class="ce-numeral">
            ${campo(`normas.${bi}.secciones.${si}.items.${ii}.num`, it.num, { etiqueta: 'N.º', ancho: '5.5rem' })}
            ${campo(`normas.${bi}.secciones.${si}.items.${ii}.texto`, it.texto, { tipo: 'area', etiqueta: 'Texto literal' })}
            ${boton('quitar-numeral', 'Quitar', { b: bi, s: si, i: ii })}
          </div>`).join('')}
          <div class="ce-acc-linea">${boton('agregar-numeral', '+ Numeral', { b: bi, s: si })}${boton('quitar-seccion', 'Quitar el artículo', { b: bi, s: si })}</div>
        </div>`).join('')}
        <div class="ce-acc-linea">${boton('agregar-seccion', '+ Artículo', { b: bi })}</div>
        ${campo(`normas.${bi}.nota`, b.nota || '', { tipo: 'area', etiqueta: 'Nota al final del bloque (opcional)', filas: 2 })}
      </div>`).join('');

    const pruebas = est.pruebas.map((x, i) => {
      const fija = x.prueba_id && conEvidencia.has(x.prueba_id);
      return `<div class="ce-item ce-item-fila">
        <span class="ce-letra">${String.fromCharCode(97 + i)})</span>
        ${campo(`pruebas.${i}.texto`, x.texto, { tipo: 'area', etiqueta: fija ? 'Prueba (tiene fotos en el anexo)' : 'Prueba', filas: 2 })}
        <span class="ce-item-acc">${boton('subir', '↑', { lista: 'pruebas', i }, 'btn-secondary btn-sm', i === 0 ? ' disabled' : '')}${boton('bajar', '↓', { lista: 'pruebas', i }, 'btn-secondary btn-sm', i === est.pruebas.length - 1 ? ' disabled' : '')}${boton('quitar', 'Quitar', { lista: 'pruebas', i }, 'btn-secondary btn-sm', fija ? ' disabled title="Tiene fotos en el anexo: se quita en la ficha del proceso (Pruebas → Quitar)"' : '')}</span>
      </div>`;
    }).join('');

    const leyendas = evid.length ? `<div class="ce-anexo">${evid.map((e) => {
      const k = claveEvidencia(e);
      const mime = /\.png$/i.test(e.archivo || '') ? 'image/png' : 'image/jpeg';
      return `<div class="ce-foto">
        ${e.base64 ? `<img alt="" src="data:${mime};base64,${e.base64}" />` : '<span class="ce-sinfoto">sin vista</span>'}
        <label class="ce-campo"><span class="ce-etq">Leyenda</span><input type="text" data-ruta="leyendas" data-clave="${esc(k)}" value="${esc(est.leyendas[k] ?? sinLetra(e.leyenda))}" /></label>
      </div>`;
    }).join('')}</div>` : '<p class="muted">Esta citación no lleva fotos en el anexo.</p>';

    const errHtml = errores.length ? `<div class="ce-errores" role="alert"><strong>Antes de ver el PDF hay que corregir:</strong><ul>${errores.map((e) => `<li><a href="#" data-ir="${esc(e.campo)}">${esc(e.msg)}</a></li>`).join('')}</ul></div>` : '';

    ui.cuerpo.innerHTML = `<div class="ce-form">
      ${errHtml}
      ${pdfViejo ? '<p class="ce-aviso">Cambiaste la citación después de sacar el PDF: hay que volver a sacarlo antes de enviar.</p>' : ''}
      ${ctx.avisosInicio.length ? `<details class="ce-avisos-ini"><summary>${ctx.avisosInicio.length === 1 ? '1 cosa para revisar' : `${ctx.avisosInicio.length} cosas para revisar`} antes de enviar</summary><ul>${ctx.avisosInicio.map((a) => `<li>${esc(a)}</li>`).join('')}</ul></details>` : ''}

      <section class="ce-sec" id="ce-sec-encabezado"><h4>Encabezado</h4>
        <div class="ce-rejilla">
          ${campo('fechaCarta', est.fechaCarta, { tipo: 'date', etiqueta: 'Fecha de la carta', ayuda: `Sale «Medellín, ${esc(f.textoCorto(est.fechaCarta) || '…')}».` })}
          ${campo('trabajador.tratamiento', t.tratamiento || 'Señor(a)', { tipo: 'select', etiqueta: 'Tratamiento', lista: [...new Set(['Señor(a)', 'Señor', 'Señora', t.tratamiento || 'Señor(a)'])], ayuda: 'El ERP no guarda el sexo de la persona.' })}
          ${campo('trabajador.nombre', t.nombre, { etiqueta: 'Nombre del trabajador' })}
          ${campo('trabajador.cedula', t.cedula, { etiqueta: 'Cédula' })}
          ${campo('trabajador.cargo', t.cargo, { etiqueta: 'Cargo' })}
          ${campo('trabajador.ciudad', t.ciudad, { etiqueta: 'Ciudad' })}
        </div>
      </section>

      <section class="ce-sec" id="ce-sec-diligencia"><h4>Diligencia de descargos</h4>
        <div class="ce-rejilla">
          ${campo('diligencia', est.diligencia, { tipo: 'date', etiqueta: 'Fecha', min: f.hoy() })}
          ${campo('hora', est.hora, { tipo: 'time', etiqueta: 'Hora' })}
        </div>
        <p class="ce-ayuda" id="ce-plazo">${htmlPlazo(est)}</p>
        ${campo('lugar', est.lugar, { tipo: 'area', etiqueta: 'Lugar', filas: 2, ayuda: 'Sigue a «…a las 11:00 a. m. en …».' })}
        <p class="ce-ayuda">Si cambias la fecha o la hora, al enviar también se cambian en el proceso: la agenda y los recordatorios dicen lo mismo que la citación.</p>
      </section>

      <section class="ce-sec" id="ce-sec-conocimiento"><h4>Cómo se enteró la empresa</h4>
        <div class="ce-rejilla">${campo('conocimiento', est.conocimiento, { tipo: 'date', etiqueta: 'Fecha en que se enteró' })}</div>
        ${campo('origen_informe', est.origen_informe, { tipo: 'area', etiqueta: 'Por qué medio', filas: 2, ayuda: 'Sigue a «…puestos en conocimiento de la empresa el pasado [fecha], …».' })}
      </section>

      <section class="ce-sec" id="ce-sec-hechos"><h4>Hechos</h4>${hechos}
        <div class="ce-acc-linea">${boton('agregar-hecho', '+ Agregar un hecho')}</div>
      </section>

      <section class="ce-sec" id="ce-sec-contrato"><h4>Contrato de trabajo</h4>
        ${ctx.notaContrato ? `<p class="ce-aviso">${esc(ctx.notaContrato)}</p>` : ''}
        <label class="ce-check"><input type="checkbox" data-ruta="incluir_manual"${est.incluir_manual ? ' checked' : ''} /> Incluir el manual de funciones (el título pasa a «CONTRATO DE TRABAJO Y MANUAL DE FUNCIONES»)</label>
        ${contrato || '<p class="ce-aviso">Escribe las cláusulas de objeto y obligaciones del contrato de esta persona (y las funciones del cargo, si incluyes el manual). Es lo único que el programa no sabe.</p>'}
        <div class="ce-acc-linea">${boton('agregar-contrato', '+ Agregar un párrafo')}</div>
      </section>

      <section class="ce-sec" id="ce-sec-normas"><h4>Normas que presuntamente se transgreden</h4>
        <p class="ce-ayuda">El texto de cada numeral va literal, como está en el Reglamento o en el Código.</p>
        ${normas}
      </section>

      <section class="ce-sec" id="ce-sec-pruebas"><h4>Pruebas</h4>${pruebas}
        <div class="ce-acc-linea">${boton('agregar-prueba', '+ Agregar una prueba')}</div>
        <h5 class="ce-sub">Leyendas del anexo</h5>
        <p class="ce-ayuda">Cada foto sale con la letra de su prueba; la letra la pone el programa.</p>
        ${leyendas}
      </section>

      <section class="ce-sec" id="ce-sec-firma"><h4>Quién firma</h4>
        <p>${fm.nombre ? `${esc(fm.nombre)} · C.C. ${esc(fm.cedula || 'sin cédula')} · ${fm.firma ? 'con la firma escaneada' : '<span class="ce-mal">sin firma cargada (sale la raya en blanco)</span>'}` : '<span class="ce-mal">No hay quién firme.</span>'}</p>
        <p class="ce-ayuda">Se cambia en Empleados. ${esc(PARRAFOS_FIJOS)}</p>
      </section>
    </div>`;
    ui.cuerpo.scrollTop = scroll;

    pintarPie1(ctx);
    enganchar1(ctx);
  }

  function pintarPie1(ctx) {
    const { ui, office365 } = ctx;
    const pdfListo = ctx.pdf && ctx.pdf.version === ctx.version;
    ui.pie.innerHTML = `
      <span class="ce-pie-nota">${office365
        ? 'Lo corregido queda guardado aunque cierres esta ventana.'
        : 'Sin Office 365 todavía: descarga el Word, ábrelo en Word y guárdalo como PDF (Archivo › Exportar › Crear PDF). Después súbelo aquí.'}</span>
      ${boton('rearmar', 'Empezar de nuevo', {}, 'btn-secondary', ' title="Vuelve a armarla con los datos del proceso; se pierde lo corregido"')}
      ${boton('word', 'Descargar Word', {}, 'btn-secondary')}
      ${boton('subir-pdf', office365 ? 'Subir un PDF propio' : 'Subir el PDF', {}, office365 ? 'btn-secondary' : 'btn-primary')}
      ${office365 ? boton('ver-pdf', 'Ver la citación en PDF →', {}, 'btn-primary') : ''}
      ${pdfListo ? boton('ir-paso2', 'Seguir con el PDF →', {}, 'btn-primary') : ''}`;
  }

  // Pone un valor del formulario en el estado. Las rutas son como
  // "hechos.0.titulo" o "normas.1.secciones.0.items.2.texto".
  function asignar(est, ruta, valor) {
    const partes = ruta.split('.');
    let o = est;
    for (let i = 0; i < partes.length - 1; i++) o = o[/^\d+$/.test(partes[i]) ? Number(partes[i]) : partes[i]];
    const ult = partes[partes.length - 1];
    o[/^\d+$/.test(ult) ? Number(ult) : ult] = valor;
  }

  function enganchar1(ctx) {
    const { ui, est, p } = ctx;
    let espera = null;
    const cambio = (ev) => {
      const el = ev.target;
      if (!el.dataset || !el.dataset.ruta) return;
      if (el.dataset.ruta === 'leyendas') est.leyendas[el.dataset.clave] = el.value;
      else asignar(est, el.dataset.ruta, el.type === 'checkbox' ? el.checked : el.value);
      ctx.version += 1;
      clearTimeout(espera);
      espera = setTimeout(() => guardarBorrador(p.id, est), 350);
      if (['diligencia', 'conocimiento', 'fechaCarta'].includes(el.dataset.ruta)) {
        const pz = document.getElementById('ce-plazo');
        if (pz) pz.innerHTML = htmlPlazo(est);
        const ay = document.getElementById('ce-fechaCarta-ayuda');
        if (ay) ay.textContent = `Sale «Medellín, ${F().textoCorto(est.fechaCarta) || '…'}».`;
      }
    };
    ui.cuerpo.oninput = cambio;
    ui.cuerpo.onchange = cambio;
    ui.cuerpo.onclick = (ev) => {
      const ir = ev.target.closest('[data-ir]');
      if (ir) {
        ev.preventDefault();
        irA(ui, ir.dataset.ir);
        return;
      }
      const b = ev.target.closest('[data-accion]');
      if (!b || b.disabled) return;
      if (accionFormulario(ctx, b)) {
        ctx.version += 1;
        guardarBorrador(p.id, est);
        pintarPaso1(ctx);
      }
    };
    ui.pie.onclick = (ev) => {
      const b = ev.target.closest('[data-accion]');
      if (!b || b.disabled) return;
      const a = b.dataset.accion;
      if (a === 'subir-pdf') {
        // Dentro del clic, sin nada en medio: si no, el navegador no abre
        // la ventana de elegir archivo.
        ui.inputPdf.value = '';
        ui.inputPdf.click();
        return;
      }
      if (a === 'rearmar') {
        if (!confirm('Se vuelve a armar la citación con los datos del proceso y se pierde todo lo que corregiste aquí. ¿Seguir?')) return;
        borrarBorrador(p.id);
        ctx.est = estadoDesde(ctx.base, p, ctx.opciones.informe);
        ctx.notaContrato = '';
        ctx.version += 1;
        pintarPaso1(ctx);
        return;
      }
      if (a === 'ir-paso2') { pintarPaso2(ctx); return; }
      if (a === 'word' || a === 'ver-pdf') {
        const { errores } = validar(est, ctx.base);
        if (errores.length) {
          pintarPaso1(ctx, { errores });
          ui.cuerpo.scrollTop = 0;
          return;
        }
        if (a === 'word') descargarWord(ctx);
        else generarPdf(ctx);
      }
    };
    ui.inputPdf.onchange = () => {
      const archivo = ui.inputPdf.files && ui.inputPdf.files[0];
      ui.inputPdf.value = '';
      if (archivo) cargarPdf(ctx, archivo, 'subido');
    };
    const primero = ui.cuerpo.querySelector('.ce-errores a, input, textarea');
    if (primero && !ui.cuerpo.contains(document.activeElement)) primero.focus({ preventScroll: true });
  }

  function irA(ui, ruta) {
    const sec = ruta.split('.')[0];
    const el = ui.cuerpo.querySelector(`[data-ruta="${ruta}"]`)
      || ui.cuerpo.querySelector(`[data-ruta^="${sec}."]`)
      || ui.cuerpo.querySelector(`#ce-sec-${{ trabajador: 'encabezado', fechaCarta: 'encabezado', diligencia: 'diligencia', hora: 'diligencia', lugar: 'diligencia', conocimiento: 'conocimiento', origen_informe: 'conocimiento', firmante: 'firma' }[sec] || sec}`);
    if (!el) return;
    el.scrollIntoView({ block: 'center' });
    if (el.focus) el.focus({ preventScroll: true });
  }

  // Devuelve true si cambió la estructura (hay que volver a pintar).
  function accionFormulario(ctx, b) {
    const est = ctx.est;
    const a = b.dataset.accion;
    const i = Number(b.dataset.i);
    const lista = b.dataset.lista ? est[b.dataset.lista] : null;
    switch (a) {
      case 'subir':
        if (i > 0) [lista[i - 1], lista[i]] = [lista[i], lista[i - 1]];
        return true;
      case 'bajar':
        if (i < lista.length - 1) [lista[i + 1], lista[i]] = [lista[i], lista[i + 1]];
        return true;
      case 'quitar': {
        const vacio = b.dataset.lista === 'contrato' ? !String(lista[i] || '').trim()
          : b.dataset.lista === 'hechos' ? !String(lista[i].titulo || '').trim() && !String(lista[i].texto || '').trim()
            : !String(lista[i].texto || '').trim();
        if (!vacio && !confirm('¿Quitar esto de la citación?')) return false;
        lista.splice(i, 1);
        return true;
      }
      case 'agregar-hecho':
        est.hechos.push({ titulo: 'Presunto ', texto: '' });
        return true;
      case 'agregar-contrato':
        est.contrato.push('');
        return true;
      case 'agregar-prueba':
        est.pruebas.push({ texto: '', prueba_id: null });
        return true;
      case 'agregar-numeral':
        est.normas[Number(b.dataset.b)].secciones[Number(b.dataset.s)].items.push({ num: '', texto: '' });
        return true;
      case 'quitar-numeral': {
        const items = est.normas[Number(b.dataset.b)].secciones[Number(b.dataset.s)].items;
        if (String(items[i].texto || '').trim() && !confirm('¿Quitar este numeral de la citación?')) return false;
        items.splice(i, 1);
        return true;
      }
      case 'agregar-seccion':
        est.normas[Number(b.dataset.b)].secciones.push({ encabezado: '', items: [{ num: '', texto: '' }] });
        return true;
      case 'quitar-seccion': {
        const secs = est.normas[Number(b.dataset.b)].secciones;
        if (!confirm('¿Quitar este artículo, con todos sus numerales?')) return false;
        secs.splice(Number(b.dataset.s), 1);
        return true;
      }
      default:
        return false;
    }
  }

  async function descargarWord(ctx) {
    const { ui } = ctx;
    ui.ocupado('Armando el Word con el membrete…');
    try {
      const { blob, nombre } = await CitacionWord.pedir(datosDesde(ctx.est, ctx.base), 'docx');
      CitacionWord._descargar(blob, nombre);
      ui.libre();
      if (!ctx.office365) {
        alert('Listo, el Word se descargó.\n\n1. Ábrelo en Word y revísalo.\n2. Guárdalo como PDF: Archivo › Exportar › Crear PDF.\n3. Vuelve aquí y súbelo con «Subir el PDF».\n\nSi lo corriges en Word, lo que se envía es lo que diga el PDF.');
      }
    } catch (err) {
      ui.libre();
      alert('No se pudo armar el Word: ' + CitacionWord.mensajeError(err));
    }
  }

  async function generarPdf(ctx) {
    const { ui } = ctx;
    ui.ocupado('Armando la citación y convirtiéndola a PDF con Office 365…');
    let r;
    try {
      r = await CitacionWord.pedir(datosDesde(ctx.est, ctx.base), 'pdf');
    } catch (err) {
      ui.libre();
      if (err && err.codigo === 'office365_no_configurado') {
        ctx.office365 = false;
        pintarPie1(ctx);
        alert('La conversión con Office 365 todavía no está configurada. Descarga el Word, guárdalo como PDF desde Word y súbelo.');
        return;
      }
      alert('No se pudo sacar el PDF: ' + CitacionWord.mensajeError(err)
        + '\n\nPuedes descargar el Word, guardarlo como PDF desde Word y subirlo.');
      return;
    }
    await cargarPdf(ctx, r.blob, 'office365');
  }

  async function cargarPdf(ctx, archivo, origen) {
    const { ui, p } = ctx;
    if (origen === 'subido') {
      if (!/\.pdf$/i.test(archivo.name || '') && archivo.type !== 'application/pdf') {
        alert('Tiene que ser un PDF. Si tienes el Word, ábrelo en Word y guárdalo como PDF (Archivo › Exportar › Crear PDF).');
        return;
      }
      if (archivo.size > TOPE_PDF) {
        alert(`El PDF pesa ${pdPeso(archivo.size)} y el tope es 25 MB. En Word, comprime las imágenes (Archivo › Comprimir imágenes) y vuelve a exportarlo.`);
        return;
      }
    }
    ui.ocupado('Leyendo el PDF…');
    let leido;
    try {
      leido = await CorreoCitacion.leerPdf(archivo);
    } catch (err) {
      ui.libre();
      alert('No se pudo leer el PDF: ' + CitacionWord.mensajeError(err));
      return;
    }
    const problemas = CorreoCitacion.verificarPdf(leido, {
      cedula: ctx.est.trabajador.cedula || p.empleado_cedula,
      nombre: ctx.est.trabajador.nombre || p.empleado_nombre,
    });
    if (ctx.pdf && ctx.pdf.leido && ctx.pdf.leido.doc && ctx.pdf.leido.doc !== leido.doc) {
      try { ctx.pdf.leido.doc.destroy(); } catch { /* nada */ }
    }
    ctx.pdf = {
      blob: archivo, leido, origen, problemas, version: ctx.version,
      nombre: archivo.name || NOMBRE_PDF,
    };
    ui.libre();
    pintarPaso2(ctx);
  }

  // ---- Paso 2: leer el PDF completo ----------------------------------------

  function lineaCorreo(ctx) {
    const d = ctx.dest.correo;
    if (d && d.ok) {
      return { ok: true, html: `<strong>${esc(d.tapado)}</strong> <span class="muted">(${d.fuente === 'expediente' ? 'el correo que quedó en el expediente' : 'el de la hoja de vida'})</span>` };
    }
    const porque = d && d.motivo === 'error'
      ? 'No se pudo averiguar el correo de la persona.'
      : ctx.vista._porQueNoCorreo(d);
    return { ok: false, html: `<span class="ce-mal">No sale: ${esc(porque)}</span>` };
  }

  function lineaWhatsapp(ctx) {
    const w = ctx.dest.wa;
    if (w && w.ok && /^3\d{9}$/.test(String(w.celular || ''))) {
      const fuente = { agenda: 'el que confirmó al marcar en el biométrico', hoja_de_vida: 'el de la hoja de vida; puede estar viejo', expediente: 'el que quedó en el expediente; puede estar viejo' }[w.fuente] || '';
      return {
        ok: true,
        html: `<strong>${esc(fmtCel(w.celular))}</strong> <span class="muted">(${esc(fuente)})</span>`
          + (w.difiere_del_expediente ? '<br><span class="muted">Es distinto al número que quedó en el expediente.</span>' : '')
          + '<br><span class="muted">Le llega el PDF adjunto.</span>',
      };
    }
    const porque = w && w.motivo === 'sin_celular'
      ? 'no tiene celular ni en la agenda del biométrico, ni en la hoja de vida, ni en el expediente.'
      : (w && w.motivo === 'error' && /42501|permiso/i.test(String((w.detalle && w.detalle.message) || w.detalle || ''))
        ? 'tu cuenta no puede ver los datos de contacto.' : 'no se pudo averiguar el número.');
    return { ok: false, html: `<span class="ce-mal">No sale: ${esc(porque)}</span>` };
  }

  // Lo que hay que decir antes de enviar, y lo que no deja enviar.
  function revisarEnvio(ctx) {
    const bloqueos = (ctx.pdf.problemas || []).slice();
    const avisos = validar(ctx.est, ctx.base).avisos.slice();
    const f = F();
    const procesoCita = Object.assign({}, ctx.p, { fecha_citacion: ctx.est.diligencia, hora_citacion: ctx.est.hora });
    const cita = ctx.vista._citaDelCorreo(procesoCita, { textoPlano: `${ctx.pdf.leido.texto}\n${ctx.pdf.leido.textoPlano}` }, avisos);
    if (cita.pasada) bloqueos.push(`La diligencia es el ${cita.fecha}, que ya pasó.`);
    const notifs = ctx.vista._notifs || [];
    const firmada = notifs.find((n) => n.documento === 'citacion' && n.firmada_at);
    if (firmada) {
      avisos.push(`Esta persona ya firmó el recibido de una citación (${pdFechaHoraBogota(firmada.firmada_at)}). Envía esta solo si es una citación nueva o corregida.`);
    }
    const viva = notifs.find((n) => n.documento === 'citacion' && !n.firmada_at && !n.rechazada_at && !n.anulada_at && !n.vencida);
    if (viva) avisos.push('Ya hay un link de una citación sin firmar. Al enviar se apaga y queda solo el de esta.');
    if (ctx.pdf.origen === 'subido' && f && ctx.est.diligencia
        && !`${ctx.pdf.leido.texto}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ')
          .includes(String(f.textoCorto(ctx.est.diligencia)).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase())) {
      avisos.push('El PDF que subiste no dice la misma fecha de la diligencia que el formulario. Lo que se envía es el PDF.');
    }
    const c = lineaCorreo(ctx);
    const w = lineaWhatsapp(ctx);
    if (!c.ok && !w.ok) bloqueos.push('No hay ni correo ni WhatsApp para mandarla. Entrégala en físico, o carga el correo o el celular en Empleados.');
    return { bloqueos, avisos, cita: cita.cita, correo: c, wa: w };
  }

  async function pintarPaso2(ctx) {
    const { ui, pdf } = ctx;
    ui.paso(2);
    const rev = revisarEnvio(ctx);
    ctx.revision = rev;
    ctx.llegoAlFinal = false;
    const n = pdf.leido.paginas;
    ui.cuerpo.onclick = null;
    ui.cuerpo.oninput = null;
    ui.cuerpo.onchange = null;
    ui.cuerpo.innerHTML = `<div class="ce-lector">
      <div class="ce-paginas" tabindex="0" aria-label="La citación en PDF, ${n} ${n === 1 ? 'página' : 'páginas'}"></div>
      <aside class="ce-lado">
        <h4>Así sale</h4>
        <dl class="ce-destinos">
          <div><dt>Correo</dt><dd>${rev.correo.html}</dd></div>
          <div><dt>WhatsApp</dt><dd>${rev.wa.html}</dd></div>
          <div><dt>PDF</dt><dd>${n} ${n === 1 ? 'página' : 'páginas'} · ${esc(pdPeso(pdf.blob.size))} · ${pdf.origen === 'office365' ? 'hecho por Office 365 con lo que corregiste' : 'el que subiste'}</dd></div>
        </dl>
        ${rev.bloqueos.length ? `<div class="ce-errores" role="alert"><strong>Así no se puede enviar:</strong><ul>${rev.bloqueos.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
        ${rev.avisos.length ? `<ul class="ce-avisos">${rev.avisos.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
        <p class="ce-progreso" aria-live="polite">Vas en la página <span class="ce-pag-actual">1</span> de ${n}.</p>
        <label class="ce-check ce-leido"><input type="checkbox" class="ce-leido-check" disabled /> Leí la citación completa, de la primera a la última página.</label>
        <p class="ce-ayuda ce-leido-ayuda">Baja hasta la última página para poder marcarla.</p>
      </aside>
    </div>`;

    ui.pie.innerHTML = `
      ${boton('volver', '← Volver a corregir', {}, 'btn-secondary')}
      ${boton('descargar-pdf', 'Descargar este PDF', {}, 'btn-secondary')}
      <span class="ce-pie-nota"></span>
      ${boton('enviar', 'Enviar la citación', {}, 'btn-primary', ' disabled')}`;
    const check = ui.cuerpo.querySelector('.ce-leido-check');
    const btnEnviar = ui.pie.querySelector('[data-accion="enviar"]');
    const actualizar = () => {
      btnEnviar.disabled = !(check.checked && !rev.bloqueos.length);
      btnEnviar.title = rev.bloqueos.length ? 'Hay algo que no deja enviar: mira la lista de la derecha'
        : !check.checked ? 'Marca primero que leíste la citación completa' : '';
    };
    check.addEventListener('change', actualizar);
    actualizar();
    ui.pie.onclick = (ev) => {
      const b = ev.target.closest('[data-accion]');
      if (!b || b.disabled) return;
      if (b.dataset.accion === 'volver') {
        if (ctx.observador) ctx.observador.disconnect();
        pintarPaso1(ctx);
      } else if (b.dataset.accion === 'descargar-pdf') {
        CitacionWord._descargar(pdf.blob, pdf.origen === 'office365' ? NOMBRE_PDF : (pdf.nombre || NOMBRE_PDF));
      } else if (b.dataset.accion === 'enviar') {
        enviar(ctx);
      }
    };

    await dibujarPaginas(ctx, ui.cuerpo.querySelector('.ce-paginas'), () => {
      ctx.llegoAlFinal = true;
      check.disabled = false;
      const ay = ui.cuerpo.querySelector('.ce-leido-ayuda');
      if (ay) ay.textContent = rev.bloqueos.length ? '' : 'Ya puedes marcarla y enviar.';
    });
  }

  async function dibujarPaginas(ctx, caja, alFinal) {
    const doc = ctx.pdf.leido.doc;
    const ancho = Math.max(320, Math.min(860, caja.clientWidth - 28));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const lienzos = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const pg = await doc.getPage(i);
      const v1 = pg.getViewport({ scale: 1 });
      const esc1 = ancho / v1.width;
      const vp = pg.getViewport({ scale: esc1 * dpr });
      const hoja = document.createElement('div');
      hoja.className = 'ce-hoja';
      hoja.dataset.pagina = String(i);
      const lienzo = document.createElement('canvas');
      lienzo.width = Math.round(vp.width);
      lienzo.height = Math.round(vp.height);
      lienzo.style.width = `${Math.round(v1.width * esc1)}px`;
      lienzo.style.height = `${Math.round(v1.height * esc1)}px`;
      lienzo.setAttribute('role', 'img');
      lienzo.setAttribute('aria-label', `Página ${i} de ${doc.numPages}`);
      hoja.appendChild(lienzo);
      const num = document.createElement('span');
      num.className = 'ce-hoja-num';
      num.textContent = `Página ${i} de ${doc.numPages}`;
      hoja.appendChild(num);
      caja.appendChild(hoja);
      if (!caja.isConnected) return;
      await pg.render({ canvasContext: lienzo.getContext('2d'), viewport: vp }).promise;
      lienzos.push(hoja);
    }
    const actual = ctx.ui.cuerpo.querySelector('.ce-pag-actual');
    if (ctx.observador) ctx.observador.disconnect();
    ctx.observador = new IntersectionObserver((entradas) => {
      entradas.forEach((e) => {
        if (e.isIntersecting && actual && e.intersectionRatio > 0.3) actual.textContent = e.target.dataset.pagina;
      });
    }, { root: caja, threshold: [0.3, 0.6] });
    lienzos.forEach((h) => ctx.observador.observe(h));
    // «Leí hasta el final» es haber bajado hasta el final, no que la última
    // hoja asome: con un recuadro bajo (portátil chico, celular) una hoja
    // carta nunca llega a verse en un 30 %, y la casilla no se habilitaría.
    // Si el documento cabe entero, no hay nada que bajar.
    const alFondo = () => caja.scrollTop + caja.clientHeight >= caja.scrollHeight - 60;
    const revisar = () => {
      if (ctx.llegoAlFinal || !caja.isConnected) return;
      if (alFondo()) {
        caja.removeEventListener('scroll', revisar);
        alFinal();
      }
    };
    caja.addEventListener('scroll', revisar, { passive: true });
    revisar();
  }

  // ---- Paso 3: enviar ------------------------------------------------------

  async function enviar(ctx) {
    const { ui, p, vista, pdf, est, revision: rev } = ctx;
    if (ctx.enviando) return;
    const cambios = {};
    if (est.diligencia !== iso10(p.fecha_citacion)) cambios.fecha_citacion = est.diligencia;
    if (est.hora !== hhmm(p.hora_citacion)) cambios.hora_citacion = est.hora;
    if (est.conocimiento && est.conocimiento !== iso10(p.fecha_conocimiento)) cambios.fecha_conocimiento = est.conocimiento;
    const lineas = [];
    if (rev.correo.ok) lineas.push(`• Por correo a ${ctx.dest.correo.tapado}`);
    if (rev.wa.ok) lineas.push(`• Por WhatsApp al ${fmtCel(ctx.dest.wa.celular)}, con el PDF adjunto`);
    const textoCambios = [];
    if (cambios.fecha_citacion || cambios.hora_citacion) {
      textoCambios.push(`La diligencia queda en el proceso para el ${F().texto(est.diligencia)} a las ${D().horaColombiana(est.hora)}`.replace(/\.?$/, '.'));
    }
    if (cambios.fecha_conocimiento) textoCambios.push(`La fecha en que se enteró la empresa queda en el proceso como ${F().textoCorto(est.conocimiento)}.`);
    if (!confirm(`¿Enviar la citación a ${est.trabajador.nombre || p.empleado_nombre}?\n\n${lineas.join('\n')}`
      + (textoCambios.length ? `\n\n${textoCambios.join('\n')}` : '')
      + '\n\nLo que se envía no se puede recoger.')) return;

    ctx.enviando = true;
    ui.fondo.querySelector('.ce-cerrar').disabled = true;
    const fallar = (msg) => {
      ctx.enviando = false;
      ui.fondo.querySelector('.ce-cerrar').disabled = false;
      ui.libre();
      alert(msg);
    };

    // 1. Las fechas, en el proceso.
    if (Object.keys(cambios).length) {
      ui.ocupado('Guardando las fechas en el proceso…');
      try {
        await DB.guardarProcesoDisciplinario(cambios, p.id);
        Object.assign(p, cambios);
      } catch (err) {
        fallar('No se pudieron cambiar las fechas en el proceso: ' + pdMensajeError(err) + '\n\nNo se envió nada.');
        return;
      }
    }

    // 2. La página del link: las hojas del PDF como imágenes, para que la
    //    persona vea exactamente el documento que se le mandó.
    ui.ocupado('Preparando la página del link…');
    let pagina;
    try {
      let hojas = await CorreoCitacion.paginasComoHtml(pdf.leido.doc);
      if (hojas.length > vista._TOPE_DOC) hojas = await CorreoCitacion.paginasComoHtml(pdf.leido.doc, { ancho: 850, calidad: 0.6 });
      pagina = hojas.length <= vista._TOPE_DOC
        ? CorreoCitacion.paginaHtml(vista._TITULO_CORREO, hojas)
        : CorreoCitacion.paginaHtml(vista._TITULO_CORREO, pdf.leido.html
          + '<p style="margin-top:16px;color:#4a5a53"><em>El documento completo, con el membrete y las imágenes, se descarga con el botón «Descargar la citación».</em></p>');
    } catch (err) {
      fallar('No se pudo preparar la página del link: ' + CitacionWord.mensajeError(err) + '\n\nNo se envió nada.');
      return;
    }

    // 3. El PDF al bucket ANTES de crear la notificación.
    ui.ocupado('Subiendo el PDF…');
    let ruta; let url; let huella; let expira; let buf;
    try {
      buf = await pdf.blob.arrayBuffer();
      huella = await vista._huellaArchivo(buf);
      const idArchivo = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      ruta = await DB.subirCitacionNotificacion(p.id, idArchivo, new Blob([buf], { type: 'application/pdf' }), 'pdf');
      expira = new Date(Date.now() + vista._DIAS_ARCHIVO * 86400000).toISOString();
      url = await DB.firmarCitacionNotificacion(ruta, vista._DIAS_ARCHIVO * 86400, NOMBRE_PDF);
    } catch (err) {
      fallar((/42501|permiso|row-level|security|403/i.test(String(err.message || err))
        ? 'Tu cuenta no tiene permiso para subir archivos a los procesos disciplinarios.'
        : 'No se pudo subir el PDF: ' + pdMensajeError(err)) + '\n\nNo se envió nada.');
      return;
    }

    // 4. La notificación (el link). Apaga la citación anterior sin firmar.
    ui.ocupado('Creando el link para firmar el recibido…');
    let r;
    try {
      r = await DB.notificarProcesoDisciplinario(p.id, 'citacion', vista._TITULO_CORREO, pagina);
    } catch (err) {
      fallar(/42501|permiso/i.test(String(err.message || err))
        ? 'Tu cuenta no tiene permiso para notificar procesos disciplinarios. Pídele a Gestión Humana que te lo habilite en Usuarios.'
        : 'No se pudo crear el link: ' + pdMensajeError(err) + '\n\nNo se envió nada.');
      return;
    }
    if (!r || !r.ok) {
      fallar(({
        documento_vacio: 'El documento salió vacío.',
        proceso_no_existe: 'El proceso ya no existe. Recarga la pantalla.',
        sin_cedula: 'Este proceso no tiene la cédula de la persona, y sin ella el link no se puede abrir.',
      }[r && r.motivo] || 'No se pudo crear el link.') + '\n\nNo se envió nada.');
      return;
    }

    // 5. El PDF, pegado a esa notificación.
    ui.ocupado('Guardando el PDF en el link…');
    let a;
    try {
      a = await DB.adjuntarArchivoNotificacion(r.id, { ruta, nombre: NOMBRE_PDF, url, expira, huella, bytes: buf.byteLength });
    } catch (err) {
      a = { ok: false, motivo: pdMensajeError(err) };
    }
    if (!a || !a.ok) {
      fallar(`El link quedó creado pero no se le pudo pegar el PDF (${(a && a.motivo) || 'sin detalle'}), así que NO se envió nada.\n\nVuelve a intentarlo: se apaga ese link y se hace uno nuevo.`);
      return;
    }

    // 6. El correo. {{LINK}} y {{VENCE}} los pone la base.
    const res = { notificacion: r.id, correo: null, wa: null };
    if (rev.correo.ok) {
      ui.ocupado('Enviando el correo…');
      const correo = CorreoCitacion.armar({
        nombre: est.trabajador.nombre || p.empleado_nombre,
        cuerpoHtml: pdf.leido.html, cuerpoTexto: pdf.leido.texto,
        link: '{{LINK}}', vence: '{{VENCE}}', cita: rev.cita, anexo: pdf.leido.anexo,
      });
      try {
        res.correo = await DB.notificarCorreoProceso(r.id, correo.asunto, correo.html, correo.texto);
      } catch (err) {
        res.correo = { ok: false, motivo: 'excepcion', detalle: pdMensajeError(err) };
      }
    }

    // 7. El WhatsApp con el PDF.
    if (rev.wa.ok) {
      ui.ocupado('Enviando el WhatsApp…');
      try {
        res.wa = await DB.notificarWhatsappDocumento(r.id);
      } catch (err) {
        res.wa = { ok: false, motivo: 'excepcion', detalle: pdMensajeError(err) };
      }
    }

    // Lo que ya salió no se repite: el borrador se va, y las cláusulas del
    // contrato quedan para la próxima citación del mismo cargo.
    borrarBorrador(p.id);
    recordarContrato(p.empleado_cargo || est.trabajador.cargo, est.contrato.map((x) => String(x || '').trim()).filter(Boolean), est.incluir_manual);
    ctx.enviando = false;
    ctx.enviado = true;
    ui.fondo.querySelector('.ce-cerrar').disabled = false;
    ui.libre();
    pintarPaso3(ctx, res);
  }

  function textoResultado(canal, x, ctx) {
    if (canal === 'correo') {
      if (!ctx.revision.correo.ok) {
        const d = ctx.dest.correo;
        return { clase: 'mal', txt: 'No se mandó por correo. ' + (d && d.motivo && d.motivo !== 'error'
          ? ctx.vista._porQueNoCorreo(d) : 'No se pudo averiguar el correo de la persona.') };
      }
      if (x && x.ok && x.enviado) return { clase: 'espera', txt: `El correo salió hacia ${x.destino_tapado}.` };
      if (x && x.ok && ['sin_correo', 'correo_invalido', 'correo_compartido'].includes(x.motivo)) {
        return { clase: 'mal', txt: `El correo NO salió. ${ctx.vista._porQueNoCorreo(x)}` };
      }
      const porque = {
        sin_webhook: 'falta el webhook de Pabbly en la base',
        error_envio: 'falló al salir hacia Pabbly',
        ya_enviado_recien: 'ya salió un correo de esta citación hace menos de dos minutos',
      }[x && x.motivo] || (x && x.detalle) || (x && x.motivo) || 'sin detalle';
      return { clase: 'mal', txt: `El correo NO salió: ${porque}.` };
    }
    if (!ctx.revision.wa.ok) {
      const d = ctx.dest.wa;
      return { clase: 'mal', txt: 'No se mandó por WhatsApp: ' + (d && d.motivo === 'sin_celular'
        ? 'la persona no tiene celular ni en la agenda del biométrico, ni en la hoja de vida, ni en el expediente. Cárgaselo en Empleados.'
        : 'no se pudo averiguar el celular de la persona.') };
    }
    if (x && x.ok && x.enviado) return { clase: 'espera', txt: `El WhatsApp salió hacia el ${fmtCel(x.numero)}, con el PDF.` };
    const porque = {
      sin_celular: 'la persona no tiene celular',
      sin_credenciales: 'faltan las credenciales de WATI en la base',
      error_envio: 'falló al salir hacia WATI',
      sin_pdf: 'el link no tiene el PDF',
      ya_enviado_recien: 'ya salió un WhatsApp de esta citación hace menos de dos minutos',
    }[x && x.motivo] || (x && x.detalle) || (x && x.motivo) || 'sin detalle';
    return { clase: 'mal', txt: `El WhatsApp NO salió: ${porque}.` };
  }

  function pintarPaso3(ctx, res) {
    const { ui, vista } = ctx;
    ui.paso(3);
    if (ctx.observador) ctx.observador.disconnect();
    const c = textoResultado('correo', res.correo, ctx);
    const w = textoResultado('wa', res.wa, ctx);
    ui.cuerpo.innerHTML = `<div class="ce-final">
      <h4>Citación enviada a ${esc(ctx.est.trabajador.nombre || ctx.p.empleado_nombre)}</h4>
      <ul class="ce-resultados">
        <li class="${c.clase}">${esc(c.txt)}</li>
        <li class="${w.clase}">${esc(w.txt)}</li>
      </ul>
      <h5>Qué pasó después</h5>
      <div class="ce-seguimiento" aria-live="polite"><p class="muted">Preguntando a WATI y a Pabbly…</p></div>
      <p class="ce-ayuda">Esto se sigue revisando solo cada dos minutos, y queda en la ficha del proceso, en «Notificación por link». Que el correo llegó a la bandeja no lo confirma nadie; lo que sí queda es si abre el link, si descarga el PDF y si firma.</p>
    </div>`;
    ui.pie.innerHTML = `<span class="ce-pie-nota"></span>${boton('cerrar', 'Cerrar', {}, 'btn-primary')}`;
    ui.pie.onclick = (ev) => {
      if (ev.target.closest('[data-accion="cerrar"]')) {
        ui.cerrar();
        if (ctx.opciones.alTerminar) ctx.opciones.alTerminar();
      }
    };
    let vueltas = 0;
    const seguir = async () => {
      vueltas += 1;
      try {
        await DB.refrescarEnviosProceso(ctx.p.id);
        const lista = await DB.getNotificacionesProceso(ctx.p.id);
        const n = (lista || []).find((x) => x.id === res.notificacion);
        const caja = ui.cuerpo.querySelector('.ce-seguimiento');
        if (!caja) return;
        const vistos = new Set();
        const lineas = [];
        ((n && n.envios) || []).forEach((e) => {
          if (vistos.has(e.canal)) return;
          vistos.add(e.canal);
          lineas.push(vista._etiquetaUnEnvio(e));
        });
        caja.innerHTML = lineas.length ? lineas.join('') : '<p class="muted">Todavía no hay respuesta.</p>';
        const abiertos = ((n && n.envios) || []).filter((e) => ['encolado', 'aceptado'].includes(e.estado)
          || (e.canal === 'whatsapp' && ['enviado'].includes(e.estado)));
        if (!abiertos.length || vueltas >= 15) return;
      } catch {
        if (vueltas >= 15) return;
      }
      ctx.seguir = setTimeout(seguir, vueltas < 3 ? 4000 : 8000);
    };
    ctx.seguir = setTimeout(seguir, 2500);
  }

  return {
    abrir,
    estadoDesde, datosDesde, validar, fusionar,
    _normCargo: normCargo, _fmtCel: fmtCel,
  };
})();

window.CitacionEnvio = CitacionEnvio;

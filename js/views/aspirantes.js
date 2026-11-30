// Áreas administrativas fijas para clasificar la vacante -- se muestran
// siempre como sugerencia (además de las áreas que ya traen los empleados
// activos), porque el campo "área" de Empleados históricamente se usa más
// como cargo ("CONDUCTORES RUTA URBANA", "GESTOR DE SERVICIOS Y EMBARQUE",
// etc.) que como una categoría limpia, y estas 5 no aparecían solas.
const AREAS_VACANTE_FIJAS = ['CONTABILIDAD', 'GERENCIA', 'GESTION Y CONTROL DE FLOTA', 'GESTION HUMANA', 'NOMINA'];

// Esta función recibe tanto fechas puras ("2026-01-01", ej. fecha_salida)
// como timestamps completos (ej. created_at). Ojo con new Date("2026-01-01")
// a secas: lo interpreta como medianoche UTC, que en Colombia (UTC-5)
// muestra el día anterior -- forzar hora local con T00:00:00 evita ese
// corrimiento, pero solo cuando no hay hora ya incluida (ver mismo fix en
// empleados.js para fechas puras).
function formatFechaAspirante(iso) {
  if (!iso) return '—';
  const conHora = iso.includes('T') ? iso : `${iso}T00:00:00`;
  return new Date(conHora).toLocaleDateString('es-CO');
}

function formatFechaHoraAspirante(iso) {
  return iso ? new Date(iso).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
}

// "Firma" de un nombre: mismas palabras sin importar el orden. Debe
// coincidir exactamente con firmaNombre() en js/views/empleados.js -- ahí
// está el porqué (detectar duplicados como "MEDINA URREGO X" vs "X MEDINA
// URREGO" con cédula distinta, que fue como se generaron ~174 empleados
// duplicados en una carga masiva anterior).
function firmaNombreAspirante(nombre) {
  return String(nombre || '')
    .toUpperCase()
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .filter(Boolean)
    .sort()
    .join('|');
}

// Mismo criterio que descripcionEstadoEmpleado() en js/views/empleados.js --
// deja claro si es un reingreso real (inactivo, con fecha y motivo de
// salida) en vez de solo decir "inactivo" a secas.
function descripcionEstadoEmpleadoAspirante(h) {
  if (h.activo) return 'activo';
  let desc = 'inactivo';
  if (h.fecha_salida) desc += ` desde el ${formatFechaAspirante(h.fecha_salida)}`;
  if (h.motivo_renuncia) desc += ` (motivo: ${h.motivo_renuncia})`;
  return desc;
}

Router.register('aspirantes', {
  title: 'Selección de personal',

  async onEnter() {
    if (!this._bound) {
      document.getElementById('aspirante-form').addEventListener('submit', (e) => this._submit(e));
      document.getElementById('aspirante-hoja-input').addEventListener('change', () => this._updateHojaLabel());
      ['aspirantes-search', 'aspirantes-filtro-fecha-desde', 'aspirantes-filtro-fecha-hasta'].forEach((id) => {
        document.getElementById(id).addEventListener('input', () => this._render());
      });
      ['aspirantes-filtro-estado', 'aspirantes-filtro-cargo', 'aspirantes-filtro-area'].forEach((id) => {
        document.getElementById(id).addEventListener('change', () => this._render());
      });
      document.getElementById('aspirantes-filtros-limpiar').addEventListener('click', () => this._limpiarFiltros());

      document.getElementById('vac-form').addEventListener('submit', (e) => this._submitVacante(e));
      document.getElementById('vac-cancelar').addEventListener('click', () => this._limpiarFormVacante());
      // El ámbito se propone al salir del cargo, no en cada tecla: es una
      // consulta al servidor.
      document.getElementById('vac-cargo').addEventListener('change', () => this._sugerirAmbito());
      document.getElementById('vac-tbody').addEventListener('click', (e) => this._clickVacantes(e));

      this._bound = true;
    }
    await this._load();
  },

  _updateHojaLabel() {
    const input = document.getElementById('aspirante-hoja-input');
    const label = document.getElementById('aspirante-hoja-label');
    label.textContent = input.files[0] ? input.files[0].name : 'Adjuntar hoja de vida (PDF o foto)';
  },

  async _load() {
    const [aspirantes, empleados] = await Promise.all([DB.getAspirantes(), DB.getEmployees({ onlyActive: true })]);
    this._aspirantes = aspirantes;
    this._llenarSugerencias(empleados);
    this._llenarFiltros(aspirantes);
    this._pintarStats(aspirantes);
    this._render();
    // Sin await: consulta otra tabla y no tiene por qué retrasar el pintado
    // de los aspirantes, que es lo que se viene a ver.
    this._cargarVacantes();
  },

  // Sugiere el cargo/área que ya existen en Empleados (datalist: autocompleta
  // pero sigue dejando escribir uno nuevo, por si se está contratando para
  // un cargo/área que todavía no existe en la planta).
  _llenarSugerencias(empleados) {
    const llenar = (id, valores) => {
      const opciones = [...new Set(valores.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
      document.getElementById(id).innerHTML = opciones.map((v) => `<option value="${v}"></option>`).join('');
    };
    llenar('aspirante-cargo-list', empleados.map((e) => e.cargo));
    llenar('aspirante-area-list', [...AREAS_VACANTE_FIJAS, ...empleados.map((e) => e.area)]);
  },

  // Los filtros de Cargo/Área se llenan con lo que realmente aparece entre
  // los aspirantes registrados (no una lista fija), preservando la
  // selección previa si sigue existiendo -- mismo patrón que Empleados.
  _llenarFiltros(aspirantes) {
    const llenarSelect = (id, valores) => {
      const sel = document.getElementById(id);
      const actual = sel.value;
      const opciones = [...new Set(valores.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
      sel.innerHTML = `<option value="">${sel.dataset.todos}</option>` + opciones.map((v) => `<option value="${v}">${v}</option>`).join('');
      if (opciones.includes(actual)) sel.value = actual;
    };
    llenarSelect('aspirantes-filtro-cargo', aspirantes.map((a) => a.cargo_aspirado));
    llenarSelect('aspirantes-filtro-area', aspirantes.map((a) => a.area_aspirada));
  },

  _limpiarFiltros() {
    document.getElementById('aspirantes-search').value = '';
    document.getElementById('aspirantes-filtro-estado').value = '';
    document.getElementById('aspirantes-filtro-cargo').value = '';
    document.getElementById('aspirantes-filtro-area').value = '';
    document.getElementById('aspirantes-filtro-fecha-desde').value = '';
    document.getElementById('aspirantes-filtro-fecha-hasta').value = '';
    this._render();
  },

  // Tarjetas de resumen arriba de todo -- "Registrados este mes" es la
  // estadística más simple y útil sobre la fecha de registro sin tener que
  // abrir un reporte aparte.
  _pintarStats(aspirantes) {
    const hoy = new Date();
    const inicioMes = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
    const esteMes = aspirantes.filter((a) => (a.created_at || '').slice(0, 7) === inicioMes).length;
    document.getElementById('aspirantes-stat-proceso').textContent = aspirantes.filter((a) => a.estado === 'En proceso').length;
    document.getElementById('aspirantes-stat-contratados').textContent = aspirantes.filter((a) => a.estado === 'Contratado').length;
    document.getElementById('aspirantes-stat-descartados').textContent = aspirantes.filter((a) => a.estado === 'Descartado').length;
    document.getElementById('aspirantes-stat-mes').textContent = esteMes;
  },

  _iniciales(nombre) {
    const partes = (nombre || '').trim().split(/\s+/);
    return ((partes[0]?.[0] || '') + (partes[1]?.[0] || '')).toUpperCase();
  },

  _render() {
    const q = document.getElementById('aspirantes-search').value.trim().toLowerCase();
    const estado = document.getElementById('aspirantes-filtro-estado').value;
    const cargo = document.getElementById('aspirantes-filtro-cargo').value;
    const area = document.getElementById('aspirantes-filtro-area').value;
    const fechaDesde = document.getElementById('aspirantes-filtro-fecha-desde').value;
    const fechaHasta = document.getElementById('aspirantes-filtro-fecha-hasta').value;

    let filtrados = this._aspirantes;
    if (estado) filtrados = filtrados.filter((a) => a.estado === estado);
    if (cargo) filtrados = filtrados.filter((a) => a.cargo_aspirado === cargo);
    if (area) filtrados = filtrados.filter((a) => a.area_aspirada === area);
    if (fechaDesde) filtrados = filtrados.filter((a) => (a.created_at || '').slice(0, 10) >= fechaDesde);
    if (fechaHasta) filtrados = filtrados.filter((a) => (a.created_at || '').slice(0, 10) <= fechaHasta);
    if (q) filtrados = filtrados.filter((a) => a.nombre.toLowerCase().includes(q) || (a.cedula || '').includes(q));

    const total = this._aspirantes.length;
    document.getElementById('aspirantes-contador').textContent =
      filtrados.length === total ? `${total} aspirante(s)` : `Mostrando ${filtrados.length} de ${total} aspirante(s)`;

    const lista = document.getElementById('aspirantes-lista');
    if (filtrados.length === 0) {
      lista.innerHTML = '<p class="empty-note">Sin resultados con estos filtros.</p>';
      return;
    }

    lista.innerHTML = filtrados.map((a) => {
      const estadoTag = a.estado === 'Contratado' ? 'completo' : a.estado === 'Descartado' ? 'descartado' : 'pendiente';
      const meta = [
        `CC ${a.cedula}`,
        a.cargo_aspirado || 'Sin cargo',
        a.area_aspirada,
        `Registrado ${formatFechaAspirante(a.created_at)}`,
      ].filter(Boolean).join(' · ');
      return `
        <div class="person-row ${a.estado === 'Descartado' ? 'inactivo' : ''}">
          <span class="person-avatar">${this._iniciales(a.nombre)}</span>
          <div class="person-info">
            <div class="person-name">${a.nombre}</div>
            <div class="person-meta"><span>${meta}</span></div>
          </div>
          <span class="tag ${estadoTag}">${a.estado}</span>
          <button type="button" class="btn-secondary" data-detalle="${a.id}">Ver detalle</button>
        </div>
      `;
    }).join('');

    lista.querySelectorAll('[data-detalle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const a = this._aspirantes.find((x) => x.id === btn.dataset.detalle);
        if (a) this._verDetalle(a);
      });
    });
  },

  // Ficha completa del aspirante en un modal (mismo patrón que el detalle de
  // Empleados): acá viven todos los datos y todas las acciones posibles
  // según en qué punto del proceso esté, en vez de amontonarlas en la fila.
  _verDetalle(a) {
    const estadoTag = a.estado === 'Contratado' ? 'completo' : a.estado === 'Descartado' ? 'descartado' : 'pendiente';

    let acciones;
    if (a.employee_id) {
      const perfilAprobado = a.employees?.perfil_aprobado_at;
      const perfilBadge = perfilAprobado
        ? `<span class="tag completo" title="Aprobado por ${a.employees.perfil_aprobado_por || '—'}">Perfil aprobado</span>`
        : '<span class="tag pendiente">Perfil pendiente de aprobación</span>';
      const perfilBtn = perfilAprobado
        ? `<button type="button" class="btn-secondary" id="aspirante-quitar-aprobacion">Quitar aprobación</button>`
        : `<button type="button" class="btn-secondary" id="aspirante-aprobar-perfil">Aprobar perfil</button>`;
      acciones = `
        ${perfilBadge}
        <button type="button" class="btn-secondary" id="aspirante-link">Ver link de perfil</button>
        ${perfilBtn}
        <button type="button" class="btn-secondary" id="aspirante-deshacer-seleccion">Deshacer selección</button>
        <button type="button" class="btn-secondary" id="aspirante-descartar" style="color:var(--danger-text)">Descartar</button>
      `;
    } else if (a.estado === 'Descartado') {
      acciones = `<button type="button" class="btn-secondary" id="aspirante-reabrir">Reabrir</button>`;
    } else {
      acciones = `
        <button type="button" class="btn-secondary" id="aspirante-seleccionar">Seleccionar candidato</button>
        <button type="button" class="btn-secondary" id="aspirante-descartar" style="color:var(--danger-text)">Descartar</button>
      `;
    }

    document.getElementById('modal-body').innerHTML = `
      <div class="detalle-header">
        <span class="person-avatar detalle-avatar">${this._iniciales(a.nombre)}</span>
        <div class="detalle-header-info">
          <div class="detalle-nombre">${a.nombre}</div>
          <div class="detalle-sub">CC ${a.cedula}${a.telefono ? ' · ' + a.telefono : ''}</div>
        </div>
        <div class="detalle-tags"><span class="tag ${estadoTag}">${a.estado}</span></div>
      </div>

      <div class="detalle-facts">
        <div class="detalle-fact">
          <div class="detalle-fact-value">${a.cargo_aspirado || '—'}</div>
          <div class="detalle-fact-label">Cargo al que aspira</div>
        </div>
        <div class="detalle-fact">
          <div class="detalle-fact-value">${a.area_aspirada || '—'}</div>
          <div class="detalle-fact-label">Área</div>
        </div>
        <div class="detalle-fact">
          <div class="detalle-fact-value">${formatFechaHoraAspirante(a.created_at)}</div>
          <div class="detalle-fact-label">Fecha de registro</div>
        </div>
      </div>

      <div class="modal-section">
        <h3 class="modal-section-title">Hoja de vida</h3>
        ${a.hoja_vida_url
          ? `<button type="button" class="btn-secondary" id="aspirante-ver-hoja">Ver hoja de vida</button>`
          : '<p class="muted">Sin archivo adjunto.</p>'}
      </div>

      ${a.observaciones ? `
        <div class="modal-section">
          <h3 class="modal-section-title">Observaciones</h3>
          <p class="prose-p">${a.observaciones}</p>
        </div>
      ` : ''}

      <div class="modal-section">
        <h3 class="modal-section-title">Acciones</h3>
        <div style="display:flex; gap:0.6rem; flex-wrap:wrap; align-items:center">
          ${acciones}
        </div>
      </div>

      <button type="button" id="aspirante-eliminar" class="btn-secondary" style="margin-top:1.2rem; color:var(--danger-text)">Eliminar aspirante</button>
    `;
    document.getElementById('modal-box').classList.add('modal-wide');
    document.getElementById('modal-backdrop').classList.remove('hidden');

    const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
    on('aspirante-ver-hoja', () => this._verHoja(a));
    on('aspirante-seleccionar', () => this._seleccionar(a.id));
    on('aspirante-descartar', () => this._descartar(a.id));
    on('aspirante-reabrir', () => this._cambiarEstado(a.id, 'En proceso'));
    on('aspirante-link', () => this._verLink(a.id));
    on('aspirante-deshacer-seleccion', () => this._deshacerSeleccion(a.id));
    on('aspirante-aprobar-perfil', () => this._aprobarPerfil(a.id));
    on('aspirante-quitar-aprobacion', () => this._quitarAprobacionPerfil(a.id));
    on('aspirante-eliminar', () => this._eliminar(a.id));
  },

  // Mismo visor compartido (imagen inline / PDF en iframe) que ya usa
  // Facturas para su archivo adjunto -- incluida la deducción del tipo por
  // extensión, que uploadToBucket agrega sola al subir.
  async _verHoja(aspirante) {
    try {
      const url = await DB.getSignedUrl('hojas-vida', aspirante.hoja_vida_url);
      const ext = (aspirante.hoja_vida_url.split('.').pop() || '').toLowerCase();
      const esImagen = ['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext);
      const esPdf = ext === 'pdf';

      const visor = esImagen
        ? `<img src="${url}" alt="Hoja de vida de ${aspirante.nombre}" style="max-width:100%;display:block;margin:0 auto;border-radius:var(--radius-sm)">`
        : esPdf
          ? `<iframe src="${url}" title="Hoja de vida de ${aspirante.nombre}" style="width:100%;height:70vh;border:1px solid var(--slate-200);border-radius:var(--radius-sm)"></iframe>`
          : `<p class="muted">No se puede previsualizar este tipo de archivo — ábrelo en una pestaña nueva.</p>`;

      document.getElementById('modal-body').innerHTML = `
        <div class="modal-header">
          <span class="modal-header-fecha">Hoja de vida — ${aspirante.nombre}</span>
        </div>
        <div class="modal-section">${visor}</div>
        <div class="modal-section" style="text-align:right">
          <a href="${url}" target="_blank" rel="noopener" class="btn-secondary">Abrir en pestaña nueva ↗</a>
        </div>
      `;
      document.getElementById('modal-box').classList.add('modal-wide');
      document.getElementById('modal-backdrop').classList.remove('hidden');
    } catch (err) {
      alert('No se pudo abrir el archivo: ' + err.message);
    }
  },

  async _cambiarEstado(id, estado) {
    Loading.show('Guardando…');
    try {
      await DB.updateAspiranteEstado(id, estado);
      await this._load();
    } catch (err) {
      alert('No se pudo actualizar el estado: ' + err.message);
    } finally {
      Loading.hide();
    }
  },

  // Seleccionar = marcar Contratado + crear el empleado, en un solo paso. Al
  // terminar deja listo el link de perfil público (en un modal, no un
  // alert() -- en el celular un alert() con una URL larga la corta en
  // varias líneas y no se puede seleccionar bien para copiarla).
  //
  // Esto NO es la aprobación final: "seleccionar" es elegir a este
  // candidato para el cargo y dejarle el link para que llene sus datos.
  // "Aprobar perfil" (más abajo) es lo que hace Gestión Humana después,
  // cuando ya diligenció todo y lo revisaron.
  async _seleccionar(id) {
    const aspirante = this._aspirantes.find((a) => a.id === id);
    if (!aspirante) return;

    // La cédula solo tiene que ser única ENTRE ACTIVOS (ver
    // employees_cedula_activo_unique en schema.sql) -- así que puede haber
    // historial inactivo con esta misma cédula (reingreso: alguien que ya
    // trabajó acá) y aun así se crea un empleado NUEVO, sin tocar ese
    // historial. Solo se bloquea si hay un ACTIVO con la misma cédula --
    // eso sí sería un choque real, probable error de digitación.
    Loading.show('Verificando cédula…');
    let coincidencias;
    try {
      coincidencias = await DB.buscarEmpleadosPorCedula(aspirante.cedula);
    } catch (err) {
      Loading.hide();
      alert('No se pudo verificar la cédula: ' + err.message);
      return;
    }
    Loading.hide();

    const activoExistente = coincidencias.find((e) => e.activo);
    if (activoExistente) {
      alert(`Ya existe un empleado ACTIVO con la cédula ${aspirante.cedula} (${activoExistente.nombre}). Revisa si la cédula está bien digitada antes de continuar -- no se puede seleccionar mientras ese registro siga activo.`);
      return;
    }

    if (coincidencias.length) {
      const masReciente = coincidencias[0];
      const continuar = confirm(
        `Ya existe un registro de "${masReciente.nombre}" con la cédula ${aspirante.cedula}, marcado como inactivo` +
        (masReciente.fecha_salida ? ` (salió el ${formatFechaAspirante(masReciente.fecha_salida)}${masReciente.motivo_renuncia ? ', motivo: ' + masReciente.motivo_renuncia : ''})` : '') +
        `.\n\n¿Es esta misma persona que vuelve a la empresa (reingreso)? Si confirmas, se crea un registro NUEVO de empleado -- el historial anterior se queda intacto, sin modificarlo.`
      );
      if (!continuar) {
        alert('No se seleccionó al candidato. Si la cédula está mal escrita, corrígela en su ficha de aspirante antes de reintentar.');
        return;
      }
    }

    // Aviso por nombre igual con OTRA cédula -- distinto del chequeo de
    // arriba (que busca la MISMA cédula). Es la misma causa que generó los
    // ~174 empleados duplicados de la carga masiva: alguien que ya trabajó
    // acá vuelve a postularse, y si su cédula quedó digitada distinta en
    // esta postulación, el chequeo por cédula no lo detecta. Solo avisa, no
    // bloquea -- puede haber homónimos reales.
    Loading.show('Verificando nombre…');
    let empleadosExistentes;
    try {
      empleadosExistentes = await DB.getEmployees({ onlyActive: false });
    } catch (err) {
      empleadosExistentes = [];
    }
    Loading.hide();
    const firma = firmaNombreAspirante(aspirante.nombre);
    const homonimos = empleadosExistentes.filter(
      (emp) => emp.cedula !== aspirante.cedula && firmaNombreAspirante(emp.nombre) === firma
    );
    if (homonimos.length) {
      const detalle = homonimos
        .map((h) => `- ${h.nombre} (CC ${h.cedula}, ${descripcionEstadoEmpleadoAspirante(h)})`)
        .join('\n');
      const continuarNombre = confirm(
        `Ya existe un empleado con el mismo nombre pero cédula distinta:\n\n${detalle}\n\n` +
        `¿Es una persona DISTINTA (puede pasar con nombres comunes)? Si en realidad es la misma persona que vuelve a la empresa (reingreso), cancela y corrige la cédula del aspirante antes de seleccionar -- seleccionar así crea un registro duplicado.`
      );
      if (!continuarNombre) {
        alert('No se seleccionó al candidato. Corrige la cédula en su ficha de aspirante antes de reintentar.');
        return;
      }
    }

    if (!confirm(`¿Seleccionar a ${aspirante.nombre} y crear su registro de empleado?`)) return;
    Loading.show('Creando empleado…');
    try {
      const empleado = await DB.seleccionarAspirante(aspirante);
      await this._load();
      this._mostrarLinkModal(aspirante.nombre, this._linkPerfil(empleado.id));
    } catch (err) {
      alert('No se pudo seleccionar: ' + err.message);
    } finally {
      Loading.hide();
    }
  },

  _linkPerfil(employeeId) {
    const url = new URL('perfil-publico.html', window.location.href);
    url.searchParams.set('id', employeeId);
    return url.toString();
  },

  async _copiarTexto(texto) {
    try {
      await navigator.clipboard.writeText(texto);
      return true;
    } catch {
      return false;
    }
  },

  _verLink(id) {
    const a = this._aspirantes.find((x) => x.id === id);
    if (!a || !a.employee_id) return;
    this._mostrarLinkModal(a.nombre, this._linkPerfil(a.employee_id));
  },

  // Modal compartido de la app: el link queda en un input seleccionable
  // (se puede copiar a mano aunque falle el portapapeles) + un botón que
  // copia directo, y en el celular un botón "Compartir…" que abre el menú
  // nativo (WhatsApp, correo, etc. -- lo que tenga instalado el equipo).
  _mostrarLinkModal(nombre, url) {
    const puedeCompartir = typeof navigator.share === 'function';
    document.getElementById('modal-body').innerHTML = `
      <div class="modal-header">
        <span class="modal-header-fecha">Link de perfil — ${nombre}</span>
      </div>
      <div class="modal-section">
        <p class="prose-p">Envíale este link a ${nombre} (WhatsApp, correo, etc.). Con su cédula podrá completar sus datos básicos, sin usuario ni contraseña.</p>
        <input type="text" id="pp-link-input" value="${url}" readonly />
        <div style="display:flex; gap:0.6rem; margin-top:0.75rem; flex-wrap:wrap">
          <button type="button" class="btn-secondary" id="pp-link-copiar">Copiar link</button>
          ${puedeCompartir ? '<button type="button" class="btn-secondary" id="pp-link-compartir">Compartir…</button>' : ''}
        </div>
        <p id="pp-link-msg" class="form-msg"></p>
      </div>
    `;
    document.getElementById('modal-backdrop').classList.remove('hidden');

    const input = document.getElementById('pp-link-input');
    input.addEventListener('click', () => input.select());
    input.focus();
    input.select();

    document.getElementById('pp-link-copiar').addEventListener('click', async () => {
      const ok = await this._copiarTexto(url);
      const msg = document.getElementById('pp-link-msg');
      msg.textContent = ok
        ? 'Copiado al portapapeles.'
        : 'No se pudo copiar automáticamente. El texto ya quedó seleccionado: cópialo con el teclado o el menú de tu navegador.';
      msg.className = ok ? 'form-msg success' : 'form-msg error';
      if (!ok) { input.focus(); input.select(); }
    });

    const shareBtn = document.getElementById('pp-link-compartir');
    if (shareBtn) {
      shareBtn.addEventListener('click', () => {
        navigator.share({ title: 'Completa tus datos — ERP Combuses', text: `Hola ${nombre}, completa tus datos aquí:`, url }).catch(() => {});
      });
    }
  },

  async _deshacerSeleccion(id) {
    const aspirante = this._aspirantes.find((a) => a.id === id);
    if (!aspirante) return;
    if (!confirm(
      `¿Deshacer la selección de ${aspirante.nombre}?\n\n` +
      `Esto elimina el registro que se creó en Empleados (y lo que ya se le haya cargado ahí: perfil, foto, contactos). ` +
      `El aspirante vuelve a quedar "En proceso".`
    )) return;
    Loading.show('Deshaciendo…');
    try {
      await DB.revertirAprobacion(aspirante, 'En proceso');
      await this._load();
    } catch (err) {
      alert('No se pudo deshacer: ' + err.message);
    } finally {
      Loading.hide();
    }
  },

  // Descartar sirve en cualquier punto del proceso: si todavía no se había
  // seleccionado, solo cambia el estado; si ya se había convertido en
  // empleado (puede pasar: no se presentó, cambió de idea, etc.) también
  // borra ese registro de Empleados para no dejarlo dando vueltas como
  // activo.
  async _descartar(id) {
    const aspirante = this._aspirantes.find((a) => a.id === id);
    if (!aspirante) return;
    const advertencia = aspirante.employee_id
      ? `¿Descartar a ${aspirante.nombre}?\n\nComo ya estaba seleccionado, esto también elimina el registro que se creó en Empleados (perfil, foto, contactos incluidos).`
      : `¿Descartar a ${aspirante.nombre}?`;
    if (!confirm(advertencia)) return;
    Loading.show('Descartando…');
    try {
      if (aspirante.employee_id) {
        await DB.revertirAprobacion(aspirante, 'Descartado');
      } else {
        await DB.updateAspiranteEstado(id, 'Descartado');
      }
      await this._load();
    } catch (err) {
      alert('No se pudo descartar: ' + err.message);
    } finally {
      Loading.hide();
    }
  },

  // Aprobación final del perfil (Gestión Humana): distinta de "seleccionar"
  // -- el empleado ya existe y ya llenó su parte por el link público; esto
  // solo dice "revisado y aprobado", queda quién y cuándo, y el link
  // público se lo muestra a la persona.
  async _aprobarPerfil(id) {
    const aspirante = this._aspirantes.find((a) => a.id === id);
    if (!aspirante || !aspirante.employee_id) return;
    if (!confirm(`¿Aprobar el perfil de ${aspirante.nombre}?`)) return;
    Loading.show('Aprobando…');
    try {
      await DB.aprobarPerfilEmpleado(aspirante.employee_id);
      await this._load();
    } catch (err) {
      alert('No se pudo aprobar el perfil: ' + err.message);
    } finally {
      Loading.hide();
    }
  },

  async _quitarAprobacionPerfil(id) {
    const aspirante = this._aspirantes.find((a) => a.id === id);
    if (!aspirante || !aspirante.employee_id) return;
    if (!confirm(`¿Quitar la aprobación del perfil de ${aspirante.nombre}?`)) return;
    Loading.show('Guardando…');
    try {
      await DB.quitarAprobacionPerfil(aspirante.employee_id);
      await this._load();
    } catch (err) {
      alert('No se pudo quitar la aprobación: ' + err.message);
    } finally {
      Loading.hide();
    }
  },

  async _eliminar(id) {
    if (!confirm('¿Eliminar este aspirante? Esta acción no se puede deshacer.')) return;
    Loading.show('Eliminando…');
    try {
      await DB.deleteAspirante(id);
      await this._load();
    } catch (err) {
      alert('No se pudo eliminar: ' + err.message);
    } finally {
      Loading.hide();
    }
  },

  async _submit(e) {
    e.preventDefault();
    const msg = document.getElementById('aspirante-msg');
    msg.textContent = '';
    msg.className = 'form-msg';

    const nombre = document.getElementById('aspirante-nombre').value.trim();
    const cedula = document.getElementById('aspirante-cedula').value.trim();
    const telefono = document.getElementById('aspirante-telefono').value.trim() || null;
    const cargoAspirado = document.getElementById('aspirante-cargo').value.trim() || null;
    const areaAspirada = document.getElementById('aspirante-area').value.trim() || null;
    const hojaVidaFile = document.getElementById('aspirante-hoja-input').files[0] || null;
    const observaciones = document.getElementById('aspirante-observaciones').value.trim() || null;

    if (!nombre || !cedula) {
      msg.textContent = 'Nombre y cédula son obligatorios.';
      msg.className = 'form-msg error';
      return;
    }

    const submitBtn = e.target.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    msg.textContent = 'Guardando…';
    Loading.show('Guardando…');

    try {
      await DB.createAspirante({ nombre, cedula, telefono, cargoAspirado, areaAspirada, hojaVidaFile, observaciones });
      msg.textContent = 'Aspirante registrado correctamente.';
      msg.className = 'form-msg success';
      document.getElementById('aspirante-form').reset();
      this._updateHojaLabel();
      await this._load();
    } catch (err) {
      msg.textContent = 'No se pudo guardar: ' + err.message;
      msg.className = 'form-msg error';
    } finally {
      submitBtn.disabled = false;
      Loading.hide();
    }
  },

  // ---- Vacantes autorizadas (indicador 6) -------------------------------
  //
  // Por qué una lista aparte de los aspirantes: una vacante existe desde que
  // se aprueba la requisición, cuando todavía no hay a quién registrar como
  // aspirante, y puede pasar por varios candidatos antes de cerrarse. Las
  // dos fechas de aquí son el reloj del indicador 6 de Gestión Humana (ver
  // sql/vacantes_cobertura_2026-11-29.sql).

  _puedeEditarVacantes() {
    if (window.APP_ROLE === 'admin') return true;
    if (window.APP_GRUPO === 'GESTION HUMANA') return true;
    const p = (window.APP_PERMISOS_MODULOS || {}).aspirantes;
    return !!(p && (p.agregar || p.editar));
  },

  _puedeBorrarVacantes() {
    if (window.APP_ROLE === 'admin') return true;
    if (window.APP_GRUPO === 'GESTION HUMANA') return true;
    const p = (window.APP_PERMISOS_MODULOS || {}).aspirantes;
    return !!(p && p.borrar);
  },

  async _cargarVacantes() {
    const msg = document.getElementById('vac-msg');
    const tbody = document.getElementById('vac-tbody');
    if (!msg || !tbody) return;

    try {
      this._vacantes = await DB.getVacantes(6, true);
    } catch (err) {
      const texto = String((err && err.message) || err || '');
      if (/42501|permiso/i.test(texto)) {
        msg.textContent = 'Tu cuenta no tiene permiso para ver las vacantes.';
      } else if (/does not exist|not find|PGRST202|PGRST205/i.test(texto)) {
        msg.textContent = 'Falta correr sql/vacantes_cobertura_2026-11-29.sql en la base de datos.';
      } else {
        msg.textContent = 'No se pudieron consultar las vacantes: ' + texto;
      }
      msg.className = 'form-msg error';
      tbody.innerHTML = '';
      document.getElementById('vac-form').classList.add('hidden');
      return;
    }
    this._pintarVacantes();
  },

  _pintarVacantes() {
    const msg = document.getElementById('vac-msg');
    const tbody = document.getElementById('vac-tbody');
    const form = document.getElementById('vac-form');
    const puede = this._puedeEditarVacantes();
    form.classList.toggle('hidden', !puede);

    const filas = this._vacantes || [];
    const abiertas = filas.filter((v) => v.estado === 'abierta');

    const ETIQUETA = {
      conductores: 'Conductores',
      operativos: 'Operativos',
      administrativos: 'Administrativos',
    };
    const esc = (v) => String(v === null || v === undefined ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    tbody.innerHTML = filas.map((v) => {
      const dias = Number(v.dias) || 0;
      // Una abierta que ya pasó la meta se marca: es la demora que el
      // promedio del mes todavía no ve, porque esa vacante no ha cerrado.
      const tagEstado = v.estado === 'abierta'
        ? `<span class="tag ${dias > 15 ? 'pendiente' : 'activo'}">Abierta</span>`
        : v.estado === 'cubierta'
          ? '<span class="tag completo">Cubierta</span>'
          : '<span class="tag descartado">Anulada</span>';

      const acciones = !puede ? '' : (v.estado === 'abierta'
        ? `<button type="button" class="btn-secondary" data-vac-cubrir="${v.id}">Cubrir</button>
           <button type="button" class="btn-secondary" data-vac-anular="${v.id}">Anular</button>
           <button type="button" class="btn-secondary" data-vac-editar="${v.id}">Editar</button>`
        : `${v.estado === 'cubierta'
            ? `<button type="button" class="btn-secondary" data-vac-cubrir="${v.id}">Corregir ingreso</button>` : ''}
           <button type="button" class="btn-secondary" data-vac-editar="${v.id}">Editar</button>
           <button type="button" class="btn-secondary" data-vac-reabrir="${v.id}">Reabrir</button>`)
        + (this._puedeBorrarVacantes()
          ? ` <button type="button" class="btn-secondary" data-vac-borrar="${v.id}">Borrar</button>` : '');

      const detalle = [v.area, v.aspirante_nombre ? `cubrió ${v.aspirante_nombre}` : '', v.motivo_anulacion]
        .filter(Boolean).map(esc).join(' · ');

      return `
      <tr>
        <td>${esc(v.cargo)}${detalle ? `<br><span class="muted">${detalle}</span>` : ''}</td>
        <td>${esc(ETIQUETA[v.ambito] || v.ambito)}</td>
        <td>${formatFechaAspirante(v.fecha_aprobacion)}</td>
        <td>${v.fecha_cobertura ? formatFechaAspirante(v.fecha_cobertura) : '<span class="muted">—</span>'}</td>
        <td>${v.estado === 'anulada' ? '<span class="muted">—</span>' : `${dias}`}</td>
        <td>${tagEstado}</td>
        <td style="white-space:nowrap">${acciones}</td>
      </tr>`;
    }).join('');

    if (!filas.length) {
      msg.textContent = puede
        ? 'Todavía no hay vacantes registradas. Registra la primera cuando se apruebe una requisición: '
          + 'con esa fecha y la del ingreso, el indicador 6 se calcula solo.'
        : 'Todavía no hay vacantes registradas.';
      msg.className = 'form-msg';
    } else {
      msg.className = 'form-msg hidden';
    }

    const nota = document.getElementById('vac-nota');
    const vencidas = abiertas.filter((v) => (Number(v.dias) || 0) > 15).length;
    nota.textContent = filas.length
      ? `${abiertas.length} ${abiertas.length === 1 ? 'vacante abierta' : 'vacantes abiertas'}`
        + (vencidas
          ? `, ${vencidas} ${vencidas === 1 ? 'de ellas ya pasó' : 'de ellas ya pasaron'} de 15 días`
          : '')
        + '. Se listan todas las abiertas y las cerradas de los últimos 6 meses. '
        + 'Anular es para la vacante que se cerró sin cubrirse (se cayó la requisición, '
        + 'se cubrió con un traslado interno): no entra al promedio ni sigue contando como demora.'
      : '';
  },

  // El ámbito lo propone el servidor con la misma función que usa el
  // indicador, para que la pantalla y el cálculo clasifiquen igual. Solo
  // propone: lo que se guarda es lo que quede en el select.
  async _sugerirAmbito() {
    const cargo = document.getElementById('vac-cargo').value.trim();
    if (!cargo) return;
    try {
      const ambito = await DB.sugerirAmbitoVacante(cargo, document.getElementById('vac-area').value.trim() || null);
      if (ambito) document.getElementById('vac-ambito').value = ambito;
    } catch {
      // Si falla, el select se queda como esté: no vale la pena molestar por
      // una sugerencia.
    }
  },

  _limpiarFormVacante() {
    document.getElementById('vac-form').reset();
    delete document.getElementById('vac-form').dataset.editando;
    document.getElementById('vac-guardar').textContent = 'Registrar vacante';
    document.getElementById('vac-cancelar').classList.add('hidden');
    document.getElementById('vac-form-msg').textContent = '';
    document.getElementById('vac-form-msg').className = 'form-msg';
  },

  _editarVacante(id) {
    const v = (this._vacantes || []).find((x) => x.id === id);
    if (!v) return;
    document.getElementById('vac-cargo').value = v.cargo || '';
    document.getElementById('vac-area').value = v.area || '';
    document.getElementById('vac-ambito').value = v.ambito || 'operativos';
    document.getElementById('vac-fecha').value = v.fecha_aprobacion || '';
    document.getElementById('vac-obs').value = v.observaciones || '';
    document.getElementById('vac-form').dataset.editando = id;
    document.getElementById('vac-guardar').textContent = 'Guardar cambios';
    document.getElementById('vac-cancelar').classList.remove('hidden');
    document.getElementById('vac-cargo').focus();
  },

  async _submitVacante(e) {
    e.preventDefault();
    const msg = document.getElementById('vac-form-msg');
    const cargo = document.getElementById('vac-cargo').value.trim();
    const fecha = document.getElementById('vac-fecha').value;

    if (!cargo || !fecha) {
      msg.textContent = 'El cargo y la fecha de aprobación de la requisición son obligatorios.';
      msg.className = 'form-msg error';
      return;
    }

    const btn = document.getElementById('vac-guardar');
    btn.disabled = true;
    Loading.show('Guardando…');
    try {
      await DB.guardarVacante({
        id: document.getElementById('vac-form').dataset.editando || null,
        cargo,
        area: document.getElementById('vac-area').value.trim() || null,
        ambito: document.getElementById('vac-ambito').value,
        fechaAprobacion: fecha,
        observaciones: document.getElementById('vac-obs').value.trim() || null,
      });
      this._limpiarFormVacante();
      await this._cargarVacantes();
      msg.textContent = 'Vacante guardada.';
      msg.className = 'form-msg success';
    } catch (err) {
      msg.textContent = this._errorVacante(err);
      msg.className = 'form-msg error';
    } finally {
      btn.disabled = false;
      Loading.hide();
    }
  },

  // Los mensajes que levanta la base dicen qué pasó, pero vienen con el
  // ruido de PostgREST. Se traducen a lo que hay que hacer.
  _errorVacante(err) {
    const t = String((err && err.message) || err || '');
    if (/42501|permiso/i.test(t)) return 'Tu cuenta no tiene permiso para mover vacantes.';
    if (/kardex_vacantes_cubierta_con_fecha/.test(t)) return 'Una vacante cubierta necesita la fecha de ingreso.';
    if (/kardex_vacantes_cobertura_no_antes/.test(t)) return 'El ingreso no puede ser anterior a la aprobación de la requisición.';
    if (/kardex_vacantes_anulada_con_motivo/.test(t)) return 'Para anular la vacante hay que decir por qué.';
    if (/kardex_vacantes_cargo_no_vacio/.test(t)) return 'La vacante necesita el cargo.';
    if (/kardex_vacantes_ambito_check|ambito/.test(t) && /check/i.test(t)) return 'Ese ámbito no es válido.';
    // Los raise del servidor ya vienen en español; se devuelve el texto sin
    // el prefijo técnico.
    return t.replace(/^.*?:\s*/, '') || 'No se pudo guardar.';
  },

  // Cerrar la vacante: la fecha de ingreso efectivo y, si quedó registrado,
  // quién la cubrió. El vínculo con el aspirante es opcional -- el indicador
  // no depende de él.
  _abrirCubrirVacante(id) {
    const v = (this._vacantes || []).find((x) => x.id === id);
    if (!v) return;
    const esc = (s) => String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    // Solo los aspirantes contratados: la vacante la cierra quien entró.
    const contratados = (this._aspirantes || [])
      .filter((a) => a.estado === 'Contratado')
      .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
      .slice(0, 60);

    const hoy = new Date();
    const hoyIso = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;

    document.getElementById('modal-body').innerHTML = `
      <div class="modal-header">
        <span class="modal-header-fecha">Cubrir vacante — ${esc(v.cargo)}</span>
      </div>
      <div class="modal-section">
        <p class="prose-p">Requisición aprobada el ${formatFechaAspirante(v.fecha_aprobacion)}.
        Lleva ${Number(v.dias) || 0} día(s) abierta.</p>
        <form class="form" id="vac-cubrir-form">
          <label>Fecha de ingreso efectivo <span class="req-star">*</span>
            <input type="date" id="vac-cubrir-fecha" min="${esc(v.fecha_aprobacion)}" max="${hoyIso}" required />
          </label>
          <label>Quién la cubrió
            <select id="vac-cubrir-aspirante">
              <option value="">Sin registrar aquí</option>
              ${contratados.map((a) => `<option value="${esc(a.id)}">${esc(a.nombre)}${a.cargo_aspirado ? ` — ${esc(a.cargo_aspirado)}` : ''}</option>`).join('')}
            </select>
          </label>
          <label>Observación<input type="text" id="vac-cubrir-obs" placeholder="Opcional" /></label>
          <div>
            <button type="submit">Cerrar la vacante</button>
            <p id="vac-cubrir-msg" class="form-msg"></p>
          </div>
        </form>
      </div>
    `;
    document.getElementById('modal-backdrop').classList.remove('hidden');

    document.getElementById('vac-cubrir-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const msg = document.getElementById('vac-cubrir-msg');
      const fecha = document.getElementById('vac-cubrir-fecha').value;
      if (!fecha) {
        msg.textContent = 'Falta la fecha de ingreso efectivo.';
        msg.className = 'form-msg error';
        return;
      }
      Loading.show('Guardando…');
      try {
        await DB.cambiarEstadoVacante({
          id,
          estado: 'cubierta',
          fechaCobertura: fecha,
          aspiranteId: document.getElementById('vac-cubrir-aspirante').value || null,
          motivo: document.getElementById('vac-cubrir-obs').value.trim() || null,
        });
        document.getElementById('modal-backdrop').classList.add('hidden');
        await this._cargarVacantes();
      } catch (err) {
        msg.textContent = this._errorVacante(err);
        msg.className = 'form-msg error';
      } finally {
        Loading.hide();
      }
    });
  },

  async _moverVacante(id, estado, motivo = null) {
    Loading.show('Guardando…');
    try {
      await DB.cambiarEstadoVacante({ id, estado, motivo });
      await this._cargarVacantes();
    } catch (err) {
      alert(this._errorVacante(err));
    } finally {
      Loading.hide();
    }
  },

  async _borrarVacante(id) {
    const v = (this._vacantes || []).find((x) => x.id === id);
    if (!v) return;
    if (!confirm(`¿Borrar la vacante de ${v.cargo}?\n\nBorrarla la saca del indicador 6 para siempre. `
      + 'Si se cerró sin cubrirse, lo correcto es anularla: así queda el registro de que existió.')) return;
    Loading.show('Borrando…');
    try {
      await DB.eliminarVacante(id);
      await this._cargarVacantes();
    } catch (err) {
      alert(this._errorVacante(err));
    } finally {
      Loading.hide();
    }
  },

  _clickVacantes(e) {
    const btn = e.target.closest('button[data-vac-cubrir], button[data-vac-anular], '
      + 'button[data-vac-editar], button[data-vac-reabrir], button[data-vac-borrar]');
    if (!btn) return;
    const d = btn.dataset;
    if (d.vacCubrir) return this._abrirCubrirVacante(d.vacCubrir);
    if (d.vacEditar) return this._editarVacante(d.vacEditar);
    if (d.vacBorrar) return this._borrarVacante(d.vacBorrar);
    if (d.vacReabrir) return this._moverVacante(d.vacReabrir, 'abierta');
    if (d.vacAnular) {
      const motivo = prompt('¿Por qué se cierra la vacante sin cubrirla?\n\n'
        + '(Se cayó la requisición, se cubrió con un traslado interno, etc.)');
      if (motivo === null) return;
      if (!motivo.trim()) {
        alert('Para anular la vacante hay que decir por qué.');
        return;
      }
      return this._moverVacante(d.vacAnular, 'anulada', motivo.trim());
    }
    return undefined;
  },
});

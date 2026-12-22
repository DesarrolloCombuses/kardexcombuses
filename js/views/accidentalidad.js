// Accidentalidad laboral (indicador 8).
//
// Ver sql/accidentalidad_2026-12-21.sql. Se registra UN accidente por fila,
// con la persona, y los índices del mes salen solos. Antes el indicador 8 no
// tenía fuente: la única candidata eran los registros marcados "AT" en
// Incapacidades, y de los 9 accidentes de 2026 solo tenía 4 -- solo ve los que
// generaron incapacidad y que además alguien registró. Medir con eso daría un
// indicador bajo por omisión, que es peor que no medirlo.
//
// Las tres fórmulas son las de la planilla de SST:
//   Frecuencia = accidentes del mes / planta del mes x 100
//   Severidad  = (días perdidos + días cargados del mes) / planta x 100
//   Proporción de mortales = mortales del año / accidentes del año x 100
//
// Los días perdidos se reparten día a día desde la fecha del accidente, así
// que un mes puede tener severidad alta sin ningún accidente nuevo: son los
// días de una incapacidad que viene de atrás. No es un error de la pantalla.

function acEscapeHtml(v) {
  return String(v === null || v === undefined ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function acReq(texto) {
  return `<span>${texto} <span class="req-star">*</span></span>`;
}

// new Date("2026-01-01") a secas se interpreta como medianoche UTC y en
// Colombia (UTC-5) muestra el día anterior.
function acFecha(iso) {
  if (!iso) return '—';
  const conHora = String(iso).includes('T') ? iso : `${iso}T00:00:00`;
  return new Date(conHora).toLocaleDateString('es-CO');
}

function acMesLargo(clave) {
  if (!clave) return '';
  const [a, m] = String(clave).slice(0, 7).split('-').map(Number);
  const d = new Date(a, m - 1, 1);
  const t = d.toLocaleDateString('es-CO', { month: 'long', year: 'numeric' });
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function acHoyIso() {
  const h = new Date();
  return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}-${String(h.getDate()).padStart(2, '0')}`;
}

function acNum(v, dec = 2) {
  if (v === null || v === undefined) return '—';
  return Number(v).toFixed(dec).replace('.', ',');
}

// Los <datalist> con los catálogos de la norma. Van dentro del formulario,
// no sueltos en app.html, porque el formulario se pinta y se borra con el
// modal: un datalist que viva afuera queda huérfano cuando el modal se cierra.
function acDatalists() {
  const lista = (id, valores) => `<datalist id="${id}">`
    + valores.map((v) => `<option value="${acEscapeHtml(v)}"></option>`).join('')
    + '</datalist>';
  return lista('acl-cat-accidente', typeof AC_TIPOS_ACCIDENTE !== 'undefined' ? AC_TIPOS_ACCIDENTE : [])
    + lista('acl-cat-lesion', typeof AC_TIPOS_LESION !== 'undefined' ? AC_TIPOS_LESION : [])
    + lista('acl-cat-agente', typeof AC_AGENTES !== 'undefined' ? AC_AGENTES : [])
    + lista('acl-cat-parte', typeof AC_PARTES_CUERPO !== 'undefined' ? AC_PARTES_CUERPO : []);
}

Router.register('accidentalidad', {
  title: 'Accidentalidad laboral',

  async onEnter() {
    if (!this._bound) {
      document.getElementById('acl-nuevo').addEventListener('click', () => this._abrir(null));
      document.getElementById('acl-lista').addEventListener('click', (e) => this._click(e));
      document.getElementById('acl-anio').addEventListener('change', () => this._pintar());
      this._bound = true;
    }
    await this._load();
  },

  _puede(accion) {
    if (window.APP_ROLE === 'admin') return true;
    if (window.APP_GRUPO === 'GESTION HUMANA') return true;
    const p = (window.APP_PERMISOS_MODULOS || {})['accidentalidad'];
    return !!(p && p[accion]);
  },

  async _load() {
    const msg = document.getElementById('acl-msg');
    msg.className = 'form-msg';
    msg.textContent = 'Cargando accidentes…';
    try {
      const [accidentes, indicador] = await Promise.all([
        DB.getAccidentes(),
        DB.getIndicadorAccidentalidad(12),
      ]);
      this._accidentes = accidentes;
      this._indicador = indicador;
    } catch (err) {
      const texto = String((err && err.message) || err || '');
      if (/42501|permiso/i.test(texto)) {
        msg.textContent = 'Tu cuenta no tiene permiso para ver la accidentalidad.';
      } else if (/does not exist|not find|PGRST202|PGRST205/i.test(texto)) {
        msg.textContent = 'Falta correr sql/accidentalidad_2026-12-21.sql en la base de datos.';
      } else {
        msg.textContent = 'No se pudieron cargar los accidentes: ' + texto;
      }
      msg.className = 'form-msg error';
      document.getElementById('acl-lista').innerHTML = '';
      return;
    }

    // El padrón se usa para el buscador de personas del formulario. Si no se
    // puede leer, el resto de la pantalla igual sirve: solo no se podrá
    // registrar uno nuevo.
    try {
      this._empleados = await DB.getEmployees({ onlyActive: false });
    } catch {
      this._empleados = [];
    }

    document.getElementById('acl-nuevo').classList.toggle('hidden', !this._puede('agregar'));
    this._montarAnios();
    this._pintar();
  },

  _montarAnios() {
    const sel = document.getElementById('acl-anio');
    const previo = sel.value;
    const anios = [...new Set((this._accidentes || [])
      .map((a) => String(a.fecha_accidente).slice(0, 4)))].sort().reverse();
    const esteAnio = acHoyIso().slice(0, 4);
    if (!anios.includes(esteAnio)) anios.unshift(esteAnio);
    sel.innerHTML = anios.map((a) => `<option value="${a}">${a}</option>`).join('');
    sel.value = anios.includes(previo) ? previo : anios[0];
  },

  _pintar() {
    const anio = document.getElementById('acl-anio').value;
    const msg = document.getElementById('acl-msg');
    const delAnio = (this._accidentes || [])
      .filter((a) => String(a.fecha_accidente).slice(0, 4) === anio);

    // ---- Los números de arriba: SOLO los accidentes ----
    // Un incidente no tuvo lesionado. Contarlo acá inflaría todo y haría que
    // registrar lo que casi pasa saliera caro, que es justo lo contrario de
    // lo que se busca.
    const soloAT = delAnio.filter((a) => (a.tipo_evento || 'AT') === 'AT');
    const incidentes = delAnio.length - soloAT.length;
    const mortales = soloAT.filter((a) => a.mortal).length;
    const diasPerdidos = soloAT.reduce((s, a) => s + (a.dias_perdidos || 0), 0);
    const diasCargados = soloAT.reduce((s, a) => s + (a.dias_cargados || 0), 0);
    document.getElementById('acl-kpi-accidentes').textContent = soloAT.length;
    document.getElementById('acl-kpi-accidentes-label').textContent = incidentes
      ? `Accidentes del año (+ ${incidentes} incidente${incidentes === 1 ? '' : 's'})`
      : 'Accidentes del año';
    document.getElementById('acl-kpi-mortales').textContent = mortales;
    document.getElementById('acl-kpi-dias').textContent = diasPerdidos + diasCargados;
    document.getElementById('acl-kpi-dias-label').textContent =
      `Días perdidos + cargados (${diasPerdidos} + ${diasCargados})`;

    // La proporción de mortales es del AÑO, no del mes: el denominador son
    // todos los accidentes del año.
    document.getElementById('acl-kpi-mortales-pct').textContent = soloAT.length
      ? acNum(mortales * 100 / soloAT.length, 1) + '%' : '—';

    // ---- La tabla por mes ----
    const porMes = (this._indicador || []).filter((m) => m.mes.slice(0, 4) === anio);
    const tbodyMes = document.getElementById('acl-meses-tbody');
    if (!porMes.length) {
      tbodyMes.innerHTML = '<tr><td colspan="7" class="muted">Sin meses en este año.</td></tr>';
    } else {
      tbodyMes.innerHTML = porMes.map((m) => {
        // Un mes con días pero sin accidentes NO es un error: son los días de
        // una incapacidad que empezó antes. Decirlo acá evita la pregunta.
        const arrastre = m.accidentes === 0 && m.dias_perdidos > 0
          ? ' <span class="muted">(de un accidente anterior)</span>' : '';
        // Los meses anteriores al primer accidente cargado se apagan: ahí un
        // cero no significa "no hubo", significa "nadie registraba". Si se
        // mostrara como 0,00% el indicador 8 lo leería como meta cumplida.
        if (m.sin_registro) {
          return `
        <tr class="fila-apagada">
          <td>${acEscapeHtml(acMesLargo(m.mes))}</td>
          <td colspan="5" class="muted">Sin registro todavía — es anterior al primer accidente cargado</td>
          <td class="muted">—</td>
        </tr>`;
        }
        return `
        <tr>
          <td>${acEscapeHtml(acMesLargo(m.mes))}${m.parcial
            ? ' <span class="muted">(mes en curso)</span>' : ''}</td>
          <td>${m.accidentes}</td>
          <td>${m.mortales ? `<span class="tag pendiente">${m.mortales}</span>` : '<span class="muted">0</span>'}</td>
          <td>${m.dias_perdidos}${arrastre}</td>
          <td>${m.dias_cargados || '<span class="muted">0</span>'}</td>
          <td>${acNum(m.planta, 1)}</td>
          <td>${m.frecuencia === null ? '—' : acNum(m.frecuencia) + '%'}
              / ${m.severidad === null ? '—' : acNum(m.severidad) + '%'}</td>
        </tr>`;
      }).join('');
    }

    // ---- El detalle, uno por accidente ----
    const puedeEditar = this._puede('editar');
    const puedeBorrar = this._puede('borrar');
    const lista = document.getElementById('acl-lista');
    if (!delAnio.length) {
      lista.innerHTML = '';
      msg.className = 'form-msg';
      msg.textContent = this._puede('agregar')
        ? `Todavía no hay accidentes registrados en ${anio}. El botón de arriba registra el primero.`
        : `Todavía no hay accidentes registrados en ${anio}.`;
      return;
    }
    msg.className = 'form-msg hidden';
    msg.textContent = '';

    const ordenados = [...delAnio].sort((a, b) =>
      String(b.fecha_accidente).localeCompare(String(a.fecha_accidente)));

    lista.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Fecha</th><th>Persona</th><th>Cargo</th>
              <th>Lesión</th><th>Días perdidos</th><th>Días cargados</th>
              <th>ARL</th><th>Investigado</th><th></th>
            </tr>
          </thead>
          <tbody>
            ${ordenados.map((a) => `
              <tr>
                <td>${acEscapeHtml(acFecha(a.fecha_accidente))}${a.mortal
                  ? ' <span class="tag pendiente">MORTAL</span>' : ''}${(a.tipo_evento || 'AT') === 'IT'
                  ? ' <span class="muted">(incidente, no cuenta)</span>' : ''}</td>
                <td>${acEscapeHtml(a.nombre || '—')}</td>
                <td>${acEscapeHtml(a.cargo || '—')}</td>
                <td>${acEscapeHtml([a.parte_cuerpo, a.tipo_lesion].filter(Boolean).join(' · ') || '—')}</td>
                <td>${a.dias_perdidos || 0}</td>
                <td>${a.dias_cargados || 0}</td>
                <td>${a.reportado_arl
                  ? '<span class="tag activo">Sí</span>'
                  : '<span class="tag pendiente">No</span>'}</td>
                <td>${a.investigado
                  ? '<span class="tag activo">Sí</span>'
                  : '<span class="tag pendiente">No</span>'}</td>
                <td>
                  ${puedeEditar ? `<button type="button" class="btn-link" data-ac-editar="${acEscapeHtml(a.id)}">Editar</button>` : ''}
                  ${puedeBorrar ? `<button type="button" class="btn-link" data-ac-borrar="${acEscapeHtml(a.id)}">Borrar</button>` : ''}
                </td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
  },

  _click(e) {
    const editar = e.target.closest('[data-ac-editar]');
    if (editar) { this._abrir(editar.dataset.acEditar); return; }
    const borrar = e.target.closest('[data-ac-borrar]');
    if (borrar) { this._borrar(borrar.dataset.acBorrar); }
  },

  _cerrarModal() {
    document.getElementById('modal-backdrop').classList.add('hidden');
  },

  _abrir(id) {
    const a = id ? (this._accidentes || []).find((x) => String(x.id) === String(id)) : null;
    const esNuevo = !a;

    document.getElementById('modal-body').innerHTML = `
      <div class="detalle-header">
        <div class="detalle-header-info">
          <div class="detalle-nombre">${esNuevo ? 'Registrar accidente de trabajo' : 'Corregir accidente'}</div>
          <div class="detalle-sub">${esNuevo
            ? 'Los índices del mes se recalculan solos cuando se guarda.'
            : `${acEscapeHtml(a.nombre || '')} · ${acEscapeHtml(acFecha(a.fecha_accidente))}`}</div>
        </div>
      </div>

      <div class="modal-section">
        <form class="form" id="acl-form">
          <label>${acReq('Persona')}
            <div class="combobox" id="acl-combobox">
              <input type="text" id="acl-persona-buscar" autocomplete="off"
                     placeholder="Buscar por nombre o cédula…"
                     value="${esNuevo ? '' : acEscapeHtml((a.nombre || '') + ' — CC ' + (a.cedula || ''))}" />
              <input type="hidden" id="acl-persona-cedula" value="${esNuevo ? '' : acEscapeHtml(a.cedula || '')}" />
              <ul class="combobox-list hidden" id="acl-persona-lista"></ul>
            </div>
          </label>

          <div class="form-row">
            <label>${acReq('Tipo de evento')}
              <select id="acl-f-tipo-evento">
                <option value="AT"${esNuevo || (a.tipo_evento || 'AT') === 'AT' ? ' selected' : ''}>AT — accidente de trabajo (cuenta en el indicador)</option>
                <option value="IT"${!esNuevo && a.tipo_evento === 'IT' ? ' selected' : ''}>IT — incidente (no cuenta, pero queda registrado)</option>
              </select>
            </label>
            <label>Origen del peligro o riesgo
              <input type="text" id="acl-f-origen" value="${esNuevo ? '' : acEscapeHtml(a.origen_peligro || '')}" />
            </label>
          </div>

          <div class="form-row">
            <label>${acReq('Fecha del accidente')}
              <input type="date" id="acl-f-fecha" max="${acHoyIso()}"
                     value="${esNuevo ? '' : acEscapeHtml(String(a.fecha_accidente).slice(0, 10))}" />
            </label>
            <label>Hora
              <input type="time" id="acl-f-hora"
                     value="${esNuevo || !a.hora ? '' : acEscapeHtml(String(a.hora).slice(0, 5))}" />
            </label>
          </div>

          <label>Lugar
            <input type="text" id="acl-f-lugar" placeholder="Ej: patio de maniobras, ruta 12…"
                   value="${esNuevo ? '' : acEscapeHtml(a.lugar || '')}" />
          </label>

          <label>¿Qué pasó?
            <textarea id="acl-f-descripcion" rows="3">${esNuevo ? '' : acEscapeHtml(a.descripcion || '')}</textarea>
          </label>

          <div class="form-row">
            <label>Tipo de accidente
              <input type="text" id="acl-f-tipo-accidente" list="acl-cat-accidente"
                     value="${esNuevo ? '' : acEscapeHtml(a.tipo_accidente || '')}" />
            </label>
            <label>Agente del accidente
              <input type="text" id="acl-f-agente" list="acl-cat-agente"
                     value="${esNuevo ? '' : acEscapeHtml(a.agente || '')}" />
            </label>
          </div>

          <div class="form-row">
            <label>Parte del cuerpo
              <input type="text" id="acl-f-parte" list="acl-cat-parte"
                     value="${esNuevo ? '' : acEscapeHtml(a.parte_cuerpo || '')}" />
            </label>
            <label>Tipo de lesión
              <input type="text" id="acl-f-lesion" list="acl-cat-lesion"
                     value="${esNuevo ? '' : acEscapeHtml(a.tipo_lesion || '')}" />
            </label>
          </div>
          ${acDatalists()}

          <div class="form-row">
            <label>Días de incapacidad
              <input type="number" id="acl-f-perdidos" min="0" max="3650" step="1"
                     value="${esNuevo ? '0' : Number(a.dias_perdidos || 0)}" />
            </label>
            <label>Días cargados
              <input type="number" id="acl-f-cargados" min="0" step="1"
                     value="${esNuevo ? '0' : Number(a.dias_cargados || 0)}" />
            </label>
          </div>
          <p class="empty-note">Los <strong>días de incapacidad</strong> son los que la persona
            no trabajó, y se reparten en el calendario desde la fecha del accidente: una
            incapacidad larga le suma días también a los meses siguientes. Los <strong>días
            cargados</strong> son la penalización de la norma por muerte o pérdida de capacidad
            laboral — si no hubo ninguna de las dos, van en cero.</p>

          <div class="form-row">
            <label class="check-inline">
              <input type="checkbox" id="acl-f-mortal" ${!esNuevo && a.mortal ? 'checked' : ''} />
              Accidente mortal
            </label>
            <label class="check-inline">
              <input type="checkbox" id="acl-f-arl" ${!esNuevo && a.reportado_arl ? 'checked' : ''} />
              Reportado a la ARL
            </label>
          </div>

          <label>Fecha de reporte a la ARL
            <input type="date" id="acl-f-fecha-arl" max="${acHoyIso()}"
                   value="${esNuevo || !a.fecha_reporte_arl ? '' : acEscapeHtml(String(a.fecha_reporte_arl).slice(0, 10))}" />
          </label>

          <div class="section-heading" style="margin-top:1rem"><h3>Investigación</h3></div>
          <p class="empty-note">Esta parte no entra en el indicador, pero es la que hace que SST
            pueda dejar su planilla: si el ERP no la tiene, tocaría llevar las dos.</p>

          <div class="form-row">
            <label class="check-inline">
              <input type="checkbox" id="acl-f-investigado" ${!esNuevo && a.investigado ? 'checked' : ''} />
              Accidente investigado
            </label>
            <label class="check-inline">
              <input type="checkbox" id="acl-f-inv-arl" ${!esNuevo && a.investigacion_arl ? 'checked' : ''} />
              Investigación enviada a la ARL
            </label>
          </div>

          <div class="form-row">
            <label>Causas inmediatas
              <textarea id="acl-f-causas-inm" rows="2">${esNuevo ? '' : acEscapeHtml(a.causas_inmediatas || '')}</textarea>
            </label>
            <label>Causas básicas
              <textarea id="acl-f-causas-bas" rows="2">${esNuevo ? '' : acEscapeHtml(a.causas_basicas || '')}</textarea>
            </label>
          </div>

          <label>Acción a implementar
            <textarea id="acl-f-accion" rows="2">${esNuevo ? '' : acEscapeHtml(a.accion_implementar || '')}</textarea>
          </label>

          <div class="form-row">
            <label>Responsable
              <input type="text" id="acl-f-responsable" value="${esNuevo ? '' : acEscapeHtml(a.responsable || '')}" />
            </label>
            <label>Fecha de ejecución esperada
              <input type="date" id="acl-f-fecha-ejec"
                     value="${esNuevo || !a.fecha_ejecucion_esperada ? '' : acEscapeHtml(String(a.fecha_ejecucion_esperada).slice(0, 10))}" />
            </label>
          </div>

          <div class="form-row">
            <label>Fecha de seguimiento
              <input type="date" id="acl-f-fecha-seg"
                     value="${esNuevo || !a.fecha_seguimiento ? '' : acEscapeHtml(String(a.fecha_seguimiento).slice(0, 10))}" />
            </label>
            <label>Plan de acción ejecutado
              <input type="text" id="acl-f-plan" placeholder="SI / NO / PARCIAL"
                     value="${esNuevo ? '' : acEscapeHtml(a.plan_ejecutado || '')}" />
            </label>
          </div>

          <label>Observaciones
            <textarea id="acl-f-observaciones" rows="2">${esNuevo ? '' : acEscapeHtml(a.observaciones || '')}</textarea>
          </label>

          <p class="form-msg hidden" id="acl-form-msg"></p>
          <div class="form-actions">
            <button type="submit">${esNuevo ? 'Registrar' : 'Guardar'}</button>
            <button type="button" class="btn-secondary" id="acl-cancelar">Cancelar</button>
          </div>
        </form>
      </div>`;

    document.getElementById('modal-backdrop').classList.remove('hidden');
    this._montarCombobox();
    document.getElementById('acl-cancelar').addEventListener('click', () => this._cerrarModal());
    document.getElementById('acl-form').addEventListener('submit', (e) => {
      e.preventDefault();
      this._guardar(esNuevo ? null : a.id);
    });
  },

  _montarCombobox() {
    const buscar = document.getElementById('acl-persona-buscar');
    const oculto = document.getElementById('acl-persona-cedula');
    const lista = document.getElementById('acl-persona-lista');
    const MAX = 40;

    const pintar = () => {
      const q = buscar.value.trim().toLowerCase();
      if (!q) { lista.classList.add('hidden'); return; }
      const encontrados = (this._empleados || []).filter((e) =>
        String(e.nombre || '').toLowerCase().includes(q)
        || String(e.cedula || '').includes(q)).slice(0, MAX);
      lista.innerHTML = encontrados.length
        ? encontrados.map((e) => `<li data-cedula="${acEscapeHtml(e.cedula)}">${acEscapeHtml(e.nombre)} — CC ${acEscapeHtml(e.cedula)}</li>`).join('')
        : '<li class="combobox-empty">Nadie coincide</li>';
      lista.classList.remove('hidden');
      lista.querySelectorAll('[data-cedula]').forEach((li) => {
        li.addEventListener('click', () => {
          const emp = (this._empleados || []).find((e) => String(e.cedula) === li.dataset.cedula);
          if (!emp) return;
          oculto.value = emp.cedula;
          buscar.value = emp.nombre + ' — CC ' + emp.cedula;
          lista.classList.add('hidden');
        });
      });
    };
    // Se borra la cédula elegida en cuanto se vuelve a escribir: si no, el
    // texto diría una persona y se guardaría otra.
    buscar.addEventListener('input', () => { oculto.value = ''; pintar(); });
  },

  async _guardar(id) {
    const msg = document.getElementById('acl-form-msg');
    const cedula = document.getElementById('acl-persona-cedula').value.trim();
    const fecha = document.getElementById('acl-f-fecha').value;
    const perdidos = Number(document.getElementById('acl-f-perdidos').value || 0);
    const cargados = Number(document.getElementById('acl-f-cargados').value || 0);
    const mortal = document.getElementById('acl-f-mortal').checked;
    const arl = document.getElementById('acl-f-arl').checked;
    const fechaArl = document.getElementById('acl-f-fecha-arl').value;

    const fallar = (texto) => {
      msg.textContent = texto;
      msg.className = 'form-msg error';
    };

    if (!cedula) return fallar('Elige la persona de la lista: no basta con escribir el nombre.');
    if (!fecha) return fallar('Falta la fecha del accidente.');
    if (fecha > acHoyIso()) return fallar('La fecha del accidente no puede ser futura.');
    if (!Number.isFinite(perdidos) || perdidos < 0) return fallar('Los días de incapacidad no pueden ser negativos.');
    if (!Number.isFinite(cargados) || cargados < 0) return fallar('Los días cargados no pueden ser negativos.');
    if (fechaArl && fechaArl < fecha) return fallar('El reporte a la ARL no puede ser anterior al accidente.');
    // Un mortal sin días cargados casi siempre es un olvido: la norma los
    // cuenta y sin ellos la severidad del mes sale baja justo cuando pasó lo
    // más grave. Se avisa, no se bloquea: la tabla de días la fija SST.
    if (mortal && cargados === 0
        && !confirm('Marcaste el accidente como mortal pero dejaste los días cargados en cero.\n\n'
          + 'La severidad del mes va a salir baja justo cuando pasó lo más grave.\n\n¿Guardar así?')) {
      return undefined;
    }

    const emp = (this._empleados || []).find((e) => String(e.cedula) === cedula);
    const datos = {
      cedula,
      nombre: emp ? emp.nombre : '',
      cargo: emp ? (emp.cargo || null) : null,
      area: emp ? (emp.area || null) : null,
      employee_id: emp ? emp.id : null,
      fecha_accidente: fecha,
      hora: document.getElementById('acl-f-hora').value || null,
      lugar: document.getElementById('acl-f-lugar').value.trim() || null,
      descripcion: document.getElementById('acl-f-descripcion').value.trim() || null,
      parte_cuerpo: document.getElementById('acl-f-parte').value.trim() || null,
      tipo_lesion: document.getElementById('acl-f-lesion').value.trim() || null,
      tipo_evento: document.getElementById('acl-f-tipo-evento').value,
      tipo_accidente: document.getElementById('acl-f-tipo-accidente').value.trim() || null,
      agente: document.getElementById('acl-f-agente').value.trim() || null,
      origen_peligro: document.getElementById('acl-f-origen').value.trim() || null,
      investigado: document.getElementById('acl-f-investigado').checked,
      investigacion_arl: document.getElementById('acl-f-inv-arl').checked,
      causas_inmediatas: document.getElementById('acl-f-causas-inm').value.trim() || null,
      causas_basicas: document.getElementById('acl-f-causas-bas').value.trim() || null,
      accion_implementar: document.getElementById('acl-f-accion').value.trim() || null,
      responsable: document.getElementById('acl-f-responsable').value.trim() || null,
      fecha_ejecucion_esperada: document.getElementById('acl-f-fecha-ejec').value || null,
      fecha_seguimiento: document.getElementById('acl-f-fecha-seg').value || null,
      plan_ejecutado: document.getElementById('acl-f-plan').value.trim() || null,
      mortal,
      dias_perdidos: perdidos,
      dias_cargados: cargados,
      reportado_arl: arl,
      fecha_reporte_arl: fechaArl || null,
      observaciones: document.getElementById('acl-f-observaciones').value.trim() || null,
    };

    msg.textContent = 'Guardando…';
    msg.className = 'form-msg';
    try {
      await DB.guardarAccidente(id, datos);
    } catch (err) {
      const texto = String((err && err.message) || err || '');
      if (/kardex_accidentes_unico|duplicate key/i.test(texto)) {
        return fallar('Esa persona ya tiene un accidente registrado en esa fecha. '
          + 'Si es el mismo, córrelo desde la lista en vez de registrarlo otra vez.');
      }
      if (/42501|permiso|policy/i.test(texto)) {
        return fallar('Tu cuenta no tiene permiso para guardar accidentes.');
      }
      return fallar('No se pudo guardar: ' + texto);
    }
    this._cerrarModal();
    await this._load();
    return undefined;
  },

  async _borrar(id) {
    const a = (this._accidentes || []).find((x) => String(x.id) === String(id));
    if (!a) return;
    if (!confirm(`¿Borrar el accidente de ${a.nombre || 'esta persona'} del ${acFecha(a.fecha_accidente)}?\n\n`
      + 'Los índices del mes se vuelven a calcular sin él.')) return;
    try {
      await DB.borrarAccidente(id);
    } catch (err) {
      const msg = document.getElementById('acl-msg');
      msg.textContent = 'No se pudo borrar: ' + String((err && err.message) || err || '');
      msg.className = 'form-msg error';
      return;
    }
    await this._load();
  },
});

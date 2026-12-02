// Capacitación de ingreso — indicador 7.
//
// Gerencia confirmó el 2026-12-02 cómo está organizado el programa: toda
// persona que ingresa queda capacitada. Así que el indicador no es
// "ejecutadas sobre programadas" y no hay un plan anual que cargar.
//
// EL DENOMINADOR NO SE DIGITA
// Son los ingresos del mes, que el ERP ya conoce por la fecha de ingreso del
// perfil sociodemográfico — la misma que alimenta los indicadores 1 y 9. Por
// eso esta pantalla NO es un formulario donde alguien escribe "entraron 22 y
// capacité 21": es la lista de quién entró, con lo que falta marcado. Un
// número que se escribe a mano se puede acomodar; una lista de nombres, no.
//
// LA CONSTANCIA ESTÁ EN PAPEL
// Hoy la asistencia se firma en una planilla y se archiva. En papel no se
// puede contar, y de ahí sale el indicador en blanco. Esta pantalla es el
// registro: una fila por persona, con la fecha en que se le dio.
//
// POR QUÉ NO HAY "CUMPLE / NO CUMPLE" POR PLAZO
// El documento no fija en cuántos días debe darse la inducción, y ponerle un
// plazo acá sería decidir por Gestión Humana. Se cuenta capacitados sobre
// ingresos, y se muestran los DÍAS que pasaron entre el ingreso y la
// inducción. Con esa serie a la vista, el plazo se puede fijar después con
// datos en la mano.

const CAP_MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio',
  'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

function capEscapeHtml(v) {
  return String(v === null || v === undefined ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function capMesLargo(key) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(key || ''));
  if (!m) return '—';
  return `${CAP_MESES[Number(m[2]) - 1]} de ${m[1]}`;
}

function capFechaCorta(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '—';
}

// La fecha de hoy en Colombia. toISOString() es UTC y cinco horas antes de
// medianoche ya devuelve el día siguiente: con eso, el tope del campo de
// fecha dejaría registrar un día que todavía no ha pasado y el servidor lo
// rechazaría con un error que no se entiende.
function capHoy() {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
  } catch (e) {
    return new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);
  }
}

function capDias(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '';
  if (v === 0) return 'el mismo día';
  return `${v} ${v === 1 ? 'día' : 'días'} después`;
}

Router.register('capacitacion', {
  title: 'Capacitación de ingreso',

  async onEnter() {
    if (!this._bound) {
      document.getElementById('cap-buscar').addEventListener('input', () => this._pintar());
      document.getElementById('cap-solo-pendientes').addEventListener('change', () => this._pintar());
      document.getElementById('cap-lista').addEventListener('click', (e) => {
        const reg = e.target.closest('[data-cap-registrar]');
        if (reg) { this._abrir(reg.dataset.capRegistrar); return; }
        const qui = e.target.closest('[data-cap-quitar]');
        if (qui) this._quitar(qui.dataset.capQuitar);
      });
      this._bound = true;
    }
    await this._load();
  },

  async _load() {
    const msg = document.getElementById('cap-msg');
    try {
      const [gente, indicador, cobertura] = await Promise.all([
        DB.getCapacitacionIngresos(12),
        DB.getIndicadorCapacitacion(12),
        DB.getCapacitacionSinFecha(),
      ]);
      this._gente = gente;
      this._indicador = indicador;
      this._cobertura = cobertura;
    } catch (err) {
      const texto = String((err && err.message) || err || '');
      if (/42501|permiso/i.test(texto)) {
        msg.textContent = 'Tu cuenta no tiene permiso para ver las capacitaciones.';
      } else if (/does not exist|not find|PGRST202|PGRST205/i.test(texto)) {
        msg.textContent = 'Falta correr sql/capacitacion_ingreso_2026-12-02.sql en la base de datos.';
      } else {
        msg.textContent = 'No se pudo cargar: ' + texto;
      }
      msg.className = 'form-msg error';
      return;
    }
    msg.className = 'form-msg hidden';
    this._pintar();
  },

  _puedeEditar() {
    if (window.APP_ROLE === 'admin') return true;
    if (window.APP_GRUPO === 'GESTION HUMANA') return true;
    const p = (window.APP_PERMISOS_MODULOS || {})['capacitacion'];
    return !!(p && (p.agregar || p.editar));
  },

  _pintar() {
    const gente = this._gente || [];
    const total = gente.length;
    const hechos = gente.filter((g) => g.capacitado).length;
    const dias = gente.filter((g) => g.capacitado && Number.isFinite(Number(g.dias)))
      .map((g) => Number(g.dias));

    document.getElementById('cap-kpi-ingresos').textContent = total;
    document.getElementById('cap-kpi-capacitados').textContent = hechos;
    document.getElementById('cap-kpi-pendientes').textContent = total - hechos;
    document.getElementById('cap-kpi-dias').textContent = dias.length
      ? (dias.reduce((s, d) => s + d, 0) / dias.length).toFixed(1).replace('.', ',')
      : '—';

    // La cobertura va en rojo y arriba, como en el indicador 2: a quien no
    // tiene fecha de ingreso no se le puede exigir la inducción, no entra en
    // ningún mes y por tanto no baja el porcentaje. Un 100% sobre la mitad
    // de la gente no es un 100%.
    const cob = document.getElementById('cap-cobertura');
    const sin = Number(this._cobertura?.activos_sin_fecha) || 0;
    const act = Number(this._cobertura?.activos) || 0;
    if (sin > 0 && act > 0) {
      cob.textContent = `${sin} de ${act} empleados activos (${Math.round((sin / act) * 100)}%) `
        + 'no tienen fecha de ingreso en su perfil sociodemográfico: no caen en ningún mes, '
        + 'así que no entran en este indicador ni lo bajan. Completar esas fechas es lo que lo vuelve confiable.';
      cob.classList.remove('hidden');
    } else {
      cob.classList.add('hidden');
    }

    const busca = (document.getElementById('cap-buscar').value || '').trim().toLowerCase();
    const soloPend = document.getElementById('cap-solo-pendientes').checked;
    const visibles = gente.filter((g) => {
      if (soloPend && g.capacitado) return false;
      if (!busca) return true;
      return `${g.nombre || ''} ${g.cedula || ''} ${g.cargo || ''}`.toLowerCase().includes(busca);
    });

    // Agrupados por mes de ingreso, que es como se reporta el indicador.
    const porMes = new Map();
    visibles.forEach((g) => {
      if (!porMes.has(g.mes)) porMes.set(g.mes, []);
      porMes.get(g.mes).push(g);
    });

    const puede = this._puedeEditar();
    const lista = document.getElementById('cap-lista');
    if (!porMes.size) {
      lista.innerHTML = '<p class="empty-note">No hay ingresos que coincidan con el filtro.</p>';
    } else {
      lista.innerHTML = [...porMes.entries()].map(([mes, filas]) => {
        const hechosMes = filas.filter((f) => f.capacitado).length;
        return `
        <div class="panel-card chart-card" style="margin-bottom:1rem">
          <div class="section-heading" style="display:flex; align-items:center; gap:0.75rem; flex-wrap:wrap">
            <h2>${capEscapeHtml(capMesLargo(mes))}</h2>
            <span class="tag ${hechosMes === filas.length ? 'activo' : 'pendiente'}" style="margin-left:auto">
              ${hechosMes} de ${filas.length}
            </span>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr>
                <th>Persona</th><th>Ingresó</th><th>Capacitación</th><th></th>
              </tr></thead>
              <tbody>${filas.map((f) => this._fila(f, puede)).join('')}</tbody>
            </table>
          </div>
        </div>`;
      }).join('');
    }

    this._pintarIndicador();
  },

  _fila(f, puede) {
    const estado = f.capacitado
      ? `<span class="tag activo">${capEscapeHtml(capFechaCorta(f.fecha_capacitacion))}</span>
         <span class="muted" style="margin-left:0.4rem">${capEscapeHtml(capDias(f.dias))}</span>`
      : '<span class="tag pendiente">Pendiente</span>';
    const detalle = [f.tema, f.dictada_por].filter(Boolean).map(capEscapeHtml).join(' · ');

    return `<tr>
      <td data-label="Persona">
        <strong>${capEscapeHtml(f.nombre)}</strong>
        <div class="muted" style="font-size:0.78rem">
          ${capEscapeHtml(f.cargo || 'Sin cargo')}${f.activo ? '' : ' · ya no está'}
        </div>
      </td>
      <td data-label="Ingresó">${capEscapeHtml(capFechaCorta(f.fecha_ingreso))}</td>
      <td data-label="Capacitación">
        ${estado}
        ${detalle ? `<div class="muted" style="font-size:0.78rem">${detalle}</div>` : ''}
      </td>
      <td style="white-space:nowrap">
        ${puede ? `<button type="button" class="btn-secondary btn-sm" data-cap-registrar="${capEscapeHtml(f.employee_id)}">
          ${f.capacitado ? 'Corregir' : 'Registrar'}
        </button>` : ''}
        ${puede && f.capacitado ? `<button type="button" class="btn-secondary btn-sm" data-cap-quitar="${capEscapeHtml(f.employee_id)}">Quitar</button>` : ''}
      </td>
    </tr>`;
  },

  _pintarIndicador() {
    const tbody = document.getElementById('cap-ind-tbody');
    const filas = this._indicador || [];
    tbody.innerHTML = filas.length
      ? [...filas].reverse().map((f) => {
        const pct = f.pct === null || f.pct === undefined ? null : Number(f.pct);
        const ok = pct !== null && pct >= 95;
        return `<tr>
          <td>${capEscapeHtml(capMesLargo(f.mes))}${f.mes_en_curso ? ' <span class="muted">(en curso)</span>' : ''}</td>
          <td>${f.ingresaron}</td>
          <td>${f.capacitados}</td>
          <td>${f.pendientes}</td>
          <td>${f.dias_promedio === null || f.dias_promedio === undefined ? '—' : String(f.dias_promedio).replace('.', ',')}</td>
          <td>${pct === null ? '<span class="muted">—</span>'
            : `<span class="tag ${ok ? 'activo' : 'pendiente'}">${pct.toFixed(2).replace('.', ',')}%</span>`}</td>
        </tr>`;
      }).join('')
      : '<tr><td colspan="6" class="muted">Todavía no hay ingresos registrados en el período.</td></tr>';
  },

  _abrir(employeeId) {
    const f = (this._gente || []).find((g) => g.employee_id === employeeId);
    if (!f) return;
    const hoy = capHoy();

    document.getElementById('modal-body').innerHTML = `
      <h3>${f.capacitado ? 'Corregir' : 'Registrar'} la capacitación</h3>
      <p class="muted" style="margin:0 0 0.9rem">
        ${capEscapeHtml(f.nombre)} · ingresó el ${capEscapeHtml(capFechaCorta(f.fecha_ingreso))}
      </p>
      <form id="cap-form" class="form">
        <label>Fecha de la capacitación <span class="req-star">*</span>
          <input type="date" id="cap-f-fecha" required
                 min="${capEscapeHtml(f.fecha_ingreso || '')}" max="${capEscapeHtml(hoy)}"
                 value="${capEscapeHtml(f.fecha_capacitacion || hoy)}" />
        </label>
        <label>Tema
          <input type="text" id="cap-f-tema" maxlength="120"
                 value="${capEscapeHtml(f.tema || 'Inducción general')}" />
        </label>
        <label>Quién la dictó
          <input type="text" id="cap-f-dicta" maxlength="120"
                 value="${capEscapeHtml(f.dictada_por || '')}" />
        </label>
        <label>Observación
          <textarea id="cap-f-obs" rows="2" maxlength="500">${capEscapeHtml(f.observacion || '')}</textarea>
        </label>
        <p class="empty-note" id="cap-f-aviso"></p>
        <p class="form-msg hidden" id="cap-f-msg"></p>
        <div class="form-actions">
          <button type="button" class="btn-secondary" id="cap-f-cancelar">Cancelar</button>
          <button type="submit" class="btn-primary" id="cap-f-guardar">Guardar</button>
        </div>
      </form>`;
    document.getElementById('modal-backdrop').classList.remove('hidden');

    const cerrar = () => document.getElementById('modal-backdrop').classList.add('hidden');
    document.getElementById('cap-f-cancelar').addEventListener('click', cerrar);

    // Cuántos días después del ingreso, mientras se escribe: es el dato que
    // después permitirá fijar un plazo, así que se ve al registrar.
    const fecha = document.getElementById('cap-f-fecha');
    const aviso = document.getElementById('cap-f-aviso');
    const recalcular = () => {
      if (!fecha.value || !f.fecha_ingreso) { aviso.textContent = ''; return; }
      const d = Math.round(
        (new Date(fecha.value + 'T00:00:00') - new Date(f.fecha_ingreso + 'T00:00:00')) / 86400000);
      aviso.textContent = d < 0 ? 'Esa fecha es anterior al ingreso.' : `Capacitado ${capDias(d)} del ingreso.`;
    };
    fecha.addEventListener('change', recalcular);
    recalcular();

    document.getElementById('cap-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const msg = document.getElementById('cap-f-msg');
      const btn = document.getElementById('cap-f-guardar');
      btn.disabled = true;
      try {
        await DB.guardarInduccion({
          employeeId: employeeId,
          fecha: fecha.value,
          tema: document.getElementById('cap-f-tema').value,
          dictadaPor: document.getElementById('cap-f-dicta').value,
          observacion: document.getElementById('cap-f-obs').value,
        });
        cerrar();
        await this._load();
      } catch (err) {
        msg.textContent = 'No se pudo guardar: ' + ((err && err.message) || err);
        msg.className = 'form-msg error';
        btn.disabled = false;
      }
    });
  },

  async _quitar(employeeId) {
    const f = (this._gente || []).find((g) => g.employee_id === employeeId);
    if (!f) return;
    if (!window.confirm(`¿Quitar el registro de capacitación de ${f.nombre}?\n\n`
      + 'Vuelve a quedar como pendiente y el indicador del mes baja.')) return;
    try {
      await DB.eliminarInduccion(employeeId);
      await this._load();
    } catch (err) {
      const msg = document.getElementById('cap-msg');
      msg.textContent = 'No se pudo quitar: ' + ((err && err.message) || err);
      msg.className = 'form-msg error';
    }
  },
});

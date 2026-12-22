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

// EL CARGUE EN BLOQUE
// Gestión Humana confirmó el 2026-12-04 que la inducción la dicta SST y que
// se le hizo a toda persona que ingresó. Eso vuelve 261 formularios en un
// solo acto, pero obliga a ser exacto en QUÉ se está afirmando: se conoce el
// hecho (quedó capacitada), no el día. El cargue escribe la fecha de ingreso
// y marca la fila, y las filas marcadas no entran al promedio de días —
// si entraran, el indicador diría "0,0 días" y ese número nadie lo midió.
// Ver sql/induccion_cargue_masivo_2026-12-04.sql.

// La observación que queda escrita en las filas del cargue. Dice de dónde
// salió la fila, que es justo lo que alguien necesita saber al leerla seis
// meses después. Es la misma para todos porque el hecho es el mismo para
// todos: variarla a propósito sólo serviría para que un cargue en bloque
// pasara por digitación individual.
const CAP_OBS_BLOQUE = 'Registrado en bloque: la inducción la dicta SST a toda persona '
  + 'que ingresa. La constancia individual es la planilla firmada que reposa en el '
  + 'archivo físico; la fecha mostrada es la de ingreso, no la de la planilla.';

const CAP_TEMA_POR_DEFECTO = 'Inducción general';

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

// Una marca de tiempo del servidor (firmado_at) viene en UTC. Recortarle los
// diez primeros caracteres da el día equivocado para todo lo que pase después
// de las 7 p.m. en Colombia, que es cuando allá ya es otro día en UTC pero no
// aquí. La firma de una inducción de la tarde no puede aparecer fechada al día
// siguiente, así que la fecha y la hora se piden en la zona del país.
function capFechaHoraBogota(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  if (isNaN(d.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat('es-CO', {
      timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', year: 'numeric',
      hour: 'numeric', minute: '2-digit', hour12: true,
    }).format(d).replace(',', '');
  } catch (e) {
    return capFechaCorta(new Date(d.getTime() - 5 * 3600 * 1000).toISOString());
  }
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
      document.getElementById('cap-bloque').addEventListener('click', () => this._abrirBloque());
      document.getElementById('cap-planilla').addEventListener('click', () => this._imprimirPlanilla());
      document.getElementById('cap-sesion-nueva').addEventListener('click', () => this._abrirSesionNueva());
      this._bound = true;
    }
    await this._load();
  },

  async _load() {
    const msg = document.getElementById('cap-msg');
    try {
      const [gente, indicador, cobertura, dicta, sesiones] = await Promise.all([
        DB.getCapacitacionIngresos(12),
        DB.getIndicadorCapacitacion(12),
        DB.getCapacitacionSinFecha(),
        // Si falla, el campo sale vacío y se escribe a mano: no vale la pena
        // tumbar la pantalla por el valor por defecto de un campo.
        DB.getQuienDictaInduccion().catch(() => ''),
        // Si falla, la tarjeta de sesiones no se pinta y el resto de la
        // pantalla sigue sirviendo: el listado de quien tiene constancia no
        // depende de que existan sesiones.
        DB.getSesionesInduccion().catch(() => null),
      ]);
      this._gente = gente;
      this._indicador = indicador;
      this._cobertura = cobertura;
      this._quienDicta = dicta || '';
      this._sesiones = sesiones;
    } catch (err) {
      const texto = String((err && err.message) || err || '');
      if (/42501|permiso/i.test(texto)) {
        msg.textContent = 'Tu cuenta no tiene permiso para ver las capacitaciones.';
      } else if (/does not exist|not find|PGRST202|PGRST205/i.test(texto)) {
        msg.textContent = 'Falta correr sql/capacitacion_ingreso_2026-12-02.sql y '
          + 'sql/induccion_cargue_masivo_2026-12-04.sql en la base de datos.';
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
    // El promedio de días se calcula SOLO sobre los registros individuales.
    // En los cargados en bloque la fecha es la de ingreso, así que su 0 no es
    // una medición sino la consecuencia de no conocer el día.
    const enBloque = gente.filter((g) => g.capacitado && g.cargue_masivo).length;
    const dias = gente
      .filter((g) => g.capacitado && !g.cargue_masivo && Number.isFinite(Number(g.dias)))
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

    // Un promedio sobre 4 personas no se lee igual que sobre 261. Decir sobre
    // cuántas se calculó cuesta una línea y evita que se cite como si fuera
    // el promedio del mes completo.
    const notaDias = document.getElementById('cap-nota-dias');
    if (notaDias) {
      if (enBloque > 0) {
        notaDias.textContent = `${enBloque} de los ${hechos} registros se cargaron en bloque: `
          + 'ahí la fecha es la de ingreso, no la de la planilla firmada, así que no entran en el '
          + 'promedio de días. '
          + (dias.length
            ? `El promedio está calculado sobre ${dias.length} ${dias.length === 1 ? 'persona' : 'personas'} con fecha real.`
            : 'Todavía no hay ninguna inducción con fecha real, así que no hay promedio que mostrar.');
        notaDias.classList.remove('hidden');
      } else {
        notaDias.classList.add('hidden');
      }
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

    // El cargue en bloque opera sobre LO QUE ESTÁ A LA VISTA y pendiente, no
    // sobre un filtro que el servidor adivine: si alguien busca "conductor" y
    // oprime el botón, se registra lo que está viendo y nada más.
    this._pendientesVisibles = visibles.filter((g) => !g.capacitado);
    const btn = document.getElementById('cap-bloque');
    if (btn) {
      const n = this._pendientesVisibles.length;
      btn.classList.toggle('hidden', !puede);
      btn.disabled = n === 0;
      btn.textContent = n === 0
        ? 'Todos tienen constancia'
        : `Registrar en bloque (${n})`;
    }

    // La planilla se puede imprimir sin permiso de edición: es una hoja en
    // blanco para que la firmen, no un registro. Lo que exige permiso es
    // guardar la constancia después.
    const btnSesion = document.getElementById('cap-sesion-nueva');
    if (btnSesion) {
      const n = this._pendientesVisibles.length;
      // Abrir una sesion ESCRIBE (crea la sesion y convoca), asi que a
      // diferencia de la planilla si exige permiso de edicion.
      btnSesion.classList.toggle('hidden', !puede || n === 0);
      btnSesion.textContent = `Abrir sesión con link (${n})`;
    }
    this._pintarSesiones();

    const btnPlanilla = document.getElementById('cap-planilla');
    if (btnPlanilla) {
      const n = this._pendientesVisibles.length;
      btnPlanilla.disabled = n === 0;
      btnPlanilla.textContent = n === 0
        ? 'Nadie por firmar'
        : `Imprimir planilla de asistencia (${n})`;
    }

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
    // En una fila cargada en bloque no se dice "el mismo día": eso sería
    // afirmar algo que no se sabe. Se dice de dónde salió la fila.
    const estado = f.capacitado
      ? `<span class="tag activo">${capEscapeHtml(capFechaCorta(f.fecha_capacitacion))}</span>
         ${f.cargue_masivo
            ? '<span class="tag inactivo-tag" style="margin-left:0.4rem" title="La fecha es la de ingreso. La fecha real está en la planilla firmada.">en bloque</span>'
            : `<span class="muted" style="margin-left:0.4rem">${capEscapeHtml(capDias(f.dias))}</span>`}`
      : '<span class="tag pendiente">Sin constancia</span>';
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
          <td>${f.pendientes}${
            // Los que entraron hoy no están atrasados: la inducción vence el
            // día de ingreso y la constancia la crea el sistema a la 1 a. m.
            // Con sql/indicadores_solo_lo_vencido_2026-12-22.sql no entran al
            // porcentaje hasta mañana; sin ese arreglo no llega la columna.
            Number(f.por_vencer) > 0
              ? ` <span class="muted" style="font-size:0.78rem">(${f.por_vencer} de hoy, se cuentan desde mañana)</span>`
              : ''}</td>
          <td>${f.dias_promedio === null || f.dias_promedio === undefined
            ? '<span class="muted" title="Ninguna inducción de ese mes tiene fecha real: todas vienen del cargue en bloque.">—</span>'
            : `${String(f.dias_promedio).replace('.', ',')}${
                Number(f.dias_base) && Number(f.dias_base) < Number(f.capacitados)
                  ? ` <span class="muted" style="font-size:0.78rem">(de ${f.dias_base})</span>` : ''}`}</td>
          <td>${pct === null ? '<span class="muted">—</span>'
            : `<span class="tag ${ok ? 'activo' : 'pendiente'}">${pct.toFixed(2).replace('.', ',')}%</span>`}</td>
        </tr>`;
      }).join('')
      : '<tr><td colspan="6" class="muted">Todavía no hay ingresos registrados en el período.</td></tr>';

    // Cuántos de los capacitados del período salieron del cargue en bloque.
    // El porcentaje de cumplimiento sí los cuenta -- el hecho que mide es el
    // que se conoce -- pero quien lea el cuadro merece saberlo.
    const nota = document.getElementById('cap-ind-bloque');
    if (nota) {
      const bloque = filas.reduce((s, f) => s + (Number(f.en_bloque) || 0), 0);
      const hechos = filas.reduce((s, f) => s + (Number(f.capacitados) || 0), 0);
      if (bloque > 0) {
        nota.textContent = `De los ${hechos} capacitados del período, ${bloque} se registraron en `
          + 'bloque a partir del programa de inducción (toda persona que ingresa queda capacitada). '
          + 'El cumplimiento los cuenta, porque el hecho que mide es si quedó capacitada. La columna '
          + 'de días sólo promedia las inducciones con fecha real, y entre paréntesis dice sobre '
          + 'cuántas personas se calculó.';
        nota.classList.remove('hidden');
      } else {
        nota.classList.add('hidden');
      }
    }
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
      ${f.cargue_masivo ? `<p class="empty-note" style="margin:0 0 0.9rem">
        Esta fila viene del cargue en bloque: la fecha que tiene es la de ingreso, no la de la
        planilla. Si pones acá la fecha de la planilla firmada, deja de estar marcada y vuelve a
        contar para el promedio de días.
      </p>` : ''}
      <form id="cap-form" class="form">
        <label>Fecha de la capacitación <span class="req-star">*</span>
          <input type="date" id="cap-f-fecha" required
                 min="${capEscapeHtml(f.fecha_ingreso || '')}" max="${capEscapeHtml(hoy)}"
                 value="${capEscapeHtml(f.fecha_capacitacion || hoy)}" />
        </label>
        <label>Tema
          <input type="text" id="cap-f-tema" maxlength="120"
                 value="${capEscapeHtml(f.tema || CAP_TEMA_POR_DEFECTO)}" />
        </label>
        <label>Quién la dictó
          <input type="text" id="cap-f-dicta" maxlength="120"
                 value="${capEscapeHtml(f.dictada_por || this._quienDicta || '')}" />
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

  // El cargue en bloque. El modal no pregunta "¿seguro?": dice exactamente
  // qué va a quedar escrito y en cuántas personas, porque eso es lo que
  // alguien necesita para decidir. Los tres campos quedan editables: el
  // texto por defecto es el honesto, no el único posible.
  _abrirBloque() {
    const pend = this._pendientesVisibles || [];
    if (!pend.length) return;
    if (!this._puedeEditar()) return;

    const fechas = pend.map((p) => p.fecha_ingreso).filter(Boolean).sort();
    const rango = fechas.length
      ? `${capFechaCorta(fechas[0])} y ${capFechaCorta(fechas[fechas.length - 1])}`
      : '—';
    const sinFecha = pend.filter((p) => !p.fecha_ingreso).length;

    document.getElementById('modal-body').innerHTML = `
      <h3>Registrar la inducción en bloque</h3>
      <p class="muted" style="margin:0 0 0.9rem">
        ${pend.length} ${pend.length === 1 ? 'persona' : 'personas'} que hoy están sin constancia en la
        lista, con ingresos entre el ${capEscapeHtml(rango)}.
      </p>
      <p class="empty-note" style="margin:0 0 0.9rem">
        A cada una se le escribe <strong>su propia fecha de ingreso</strong> como fecha de la
        inducción, porque es la única fecha que se conoce: la del día exacto está en la planilla
        firmada, en papel. Por eso las filas quedan <strong>marcadas como cargue en bloque</strong> y
        no entran en el promedio de días — si entraran, el indicador diría «0,0 días» y ese número
        nadie lo midió. El porcentaje de cumplimiento sí las cuenta.
        A quien ya tenga la inducción registrada no se le toca nada.
        ${sinFecha ? `<br><br>${sinFecha} de las seleccionadas no tiene fecha de ingreso y quedará por fuera.` : ''}
      </p>
      <form id="cap-bq-form" class="form">
        <label>Tema
          <input type="text" id="cap-bq-tema" maxlength="120"
                 value="${capEscapeHtml(CAP_TEMA_POR_DEFECTO)}" />
        </label>
        <label>Quién la dictó
          <input type="text" id="cap-bq-dicta" maxlength="120"
                 value="${capEscapeHtml(this._quienDicta || '')}"
                 placeholder="Coordinación de SST" />
        </label>
        <label>Observación
          <textarea id="cap-bq-obs" rows="4" maxlength="500">${capEscapeHtml(CAP_OBS_BLOQUE)}</textarea>
        </label>
        <p class="form-msg hidden" id="cap-bq-msg"></p>
        <div class="form-actions">
          <button type="button" class="btn-secondary" id="cap-bq-cancelar">Cancelar</button>
          <button type="submit" class="btn-primary" id="cap-bq-guardar">
            Registrar ${pend.length}
          </button>
        </div>
      </form>`;
    document.getElementById('modal-backdrop').classList.remove('hidden');

    const cerrar = () => document.getElementById('modal-backdrop').classList.add('hidden');
    document.getElementById('cap-bq-cancelar').addEventListener('click', cerrar);

    document.getElementById('cap-bq-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const msg = document.getElementById('cap-bq-msg');
      const btn = document.getElementById('cap-bq-guardar');
      btn.disabled = true;
      btn.textContent = 'Registrando…';
      try {
        const r = await DB.cargarInduccionMasiva({
          employeeIds: pend.map((x) => x.employee_id),
          tema: document.getElementById('cap-bq-tema').value,
          dictadaPor: document.getElementById('cap-bq-dicta').value,
          observacion: document.getElementById('cap-bq-obs').value,
        });
        cerrar();
        await this._load();
        // Se informa lo que el SERVIDOR dice que escribió, no lo que se le
        // pidió: si algo quedó por fuera, se ve.
        const partes = [`Quedaron registradas ${r.insertados} inducciones.`];
        if (Number(r.ya_tenian)) {
          partes.push(`${r.ya_tenian} ya la tenían registrada y no se tocaron.`);
        }
        if (Number(r.sin_fecha)) {
          partes.push(`${r.sin_fecha} quedaron por fuera porque no tienen fecha de ingreso.`);
        }
        const aviso = document.getElementById('cap-msg');
        aviso.textContent = partes.join(' ');
        aviso.className = 'form-msg success';
      } catch (err) {
        msg.textContent = 'No se pudo registrar: ' + ((err && err.message) || err);
        msg.className = 'form-msg error';
        btn.disabled = false;
        btn.textContent = `Registrar ${pend.length}`;
      }
    });
  },

  // ---- Sesiones con link ----------------------------------------------------
  //
  // Un link por SESION y no por persona: se le manda al grupo que acaba de
  // entrar, y generar veinte links para repartirlos uno por uno seria volver
  // trabajo lo que el link venia a quitar. El porque de esa decision, y lo que
  // cuesta, estan en el encabezado de sql/induccion_sesion_2026-12-12.sql.

  _urlSesion(token) {
    return new URL('induccion.html?t=' + encodeURIComponent(token), window.location.href).href;
  },

  _pintarSesiones() {
    const card = document.getElementById('cap-sesiones-card');
    if (!card) return;
    const ses = this._sesiones;
    // null = la consulta fallo (p.ej. falta correr el SQL). Vacio = no hay
    // sesiones todavia. No son lo mismo y no se pintan igual.
    if (!ses || !ses.length) {
      card.classList.add('hidden');
      return;
    }
    card.classList.remove('hidden');
    const puede = this._puedeEditar();
    document.getElementById('cap-sesiones-lista').innerHTML = ses.map((x) => {
      const firmados = Number(x.firmados) || 0;
      const convocados = Number(x.convocados) || 0;
      const cerrada = !!x.cerrada_at;
      const estado = cerrada
        ? '<span class="tag activo">Cerrada</span>'
        : (x.vencida ? '<span class="tag pendiente">Link vencido</span>'
                     : '<span class="tag novedad">Abierta</span>');
      return `<div class="panel-card" style="margin-bottom:0.75rem; padding:0.9rem 1rem">
        <div style="display:flex; align-items:center; gap:0.6rem; flex-wrap:wrap">
          <strong>${capEscapeHtml(capFechaCorta(x.fecha))}</strong>
          <span class="muted">${capEscapeHtml(x.tema || '')}</span>
          ${estado}
          <span style="margin-left:auto" class="muted">Firmaron ${firmados} de ${convocados}</span>
        </div>
        ${x.lugar ? `<div class="muted" style="font-size:0.8rem; margin-top:0.2rem">${capEscapeHtml(x.lugar)}</div>` : ''}
        <div style="display:flex; gap:0.4rem; flex-wrap:wrap; margin-top:0.6rem">
          ${cerrada || x.vencida ? '' : `<button type="button" class="btn-secondary btn-sm" data-ses-copiar="${capEscapeHtml(x.token)}">Copiar link</button>`}
          <button type="button" class="btn-secondary btn-sm" data-ses-ver="${capEscapeHtml(x.id)}">Ver quién firmó</button>
          ${puede && !cerrada ? `<button type="button" class="btn-primary btn-sm" data-ses-cerrar="${capEscapeHtml(x.id)}" data-ses-firmados="${firmados}">Cerrar y registrar (${firmados})</button>` : ''}
        </div>
      </div>`;
    }).join('');

    const lista = document.getElementById('cap-sesiones-lista');
    lista.querySelectorAll('[data-ses-copiar]').forEach((b) =>
      b.addEventListener('click', () => this._copiarLink(b.dataset.sesCopiar, b)));
    lista.querySelectorAll('[data-ses-ver]').forEach((b) =>
      b.addEventListener('click', () => this._verSesion(b.dataset.sesVer)));
    lista.querySelectorAll('[data-ses-cerrar]').forEach((b) =>
      b.addEventListener('click', () => this._cerrarSesion(b.dataset.sesCerrar, Number(b.dataset.sesFirmados))));
  },

  async _copiarLink(token, boton) {
    const url = this._urlSesion(token);
    try {
      await navigator.clipboard.writeText(url);
      const antes = boton.textContent;
      boton.textContent = 'Copiado';
      setTimeout(() => { boton.textContent = antes; }, 1800);
    } catch {
      // El portapapeles no esta disponible en http sin candado ni si el
      // navegador lo bloquea. Que se pueda copiar a mano es mejor que un
      // boton que no hace nada.
      window.prompt('Copia este link y mándalo al grupo:', url);
    }
  },

  _abrirSesionNueva() {
    const gente = this._pendientesVisibles || [];
    if (!gente.length) return;
    const iso = capHoy();

    document.getElementById('modal-body').innerHTML = `
      <h3>Abrir sesión con link</h3>
      <p class="muted" style="margin:0 0 0.9rem">
        Se convoca a ${gente.length} ${gente.length === 1 ? 'persona' : 'personas'}: las que están
        a la vista y sin constancia. Solo ellas podrán firmar con el link.
      </p>
      <p class="empty-note" style="margin:0 0 0.9rem">
        El link dura <strong>15 días</strong> y se comparte una sola vez con todo el grupo. Al
        <strong>cerrar</strong> la sesión se crean las constancias de quienes firmaron; quien no
        firme no queda con constancia.
      </p>
      <form id="cap-se-form" class="form">
        <label>Fecha de la inducción
          <input type="date" id="cap-se-fecha" value="${iso}" max="${iso}" required />
        </label>
        <label>Tema
          <input type="text" id="cap-se-tema" maxlength="120" value="${capEscapeHtml(CAP_TEMA_POR_DEFECTO)}" />
        </label>
        <label>Lugar (opcional)
          <input type="text" id="cap-se-lugar" maxlength="120" placeholder="Sala de capacitación" />
        </label>
        <p class="form-msg hidden" id="cap-se-msg"></p>
        <div class="form-actions">
          <button type="button" class="btn-secondary" id="cap-se-cancelar">Cancelar</button>
          <button type="submit" class="btn-primary" id="cap-se-crear">Abrir y obtener el link</button>
        </div>
      </form>`;
    document.getElementById('modal-backdrop').classList.remove('hidden');

    const cerrar = () => document.getElementById('modal-backdrop').classList.add('hidden');
    document.getElementById('cap-se-cancelar').addEventListener('click', cerrar);

    document.getElementById('cap-se-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const msg = document.getElementById('cap-se-msg');
      const btn = document.getElementById('cap-se-crear');
      btn.disabled = true;
      btn.textContent = 'Abriendo…';
      try {
        const r = await DB.crearSesionInduccion(gente.map((g) => g.employee_id), {
          fecha: document.getElementById('cap-se-fecha').value || null,
          tema: document.getElementById('cap-se-tema').value,
          lugar: document.getElementById('cap-se-lugar').value,
        });
        this._mostrarLinkNuevo(r);
        await this._load();
      } catch (err) {
        btn.disabled = false;
        btn.textContent = 'Abrir y obtener el link';
        msg.className = 'form-msg error';
        msg.textContent = /42501|permiso/i.test(String(err.message || err))
          ? 'Tu cuenta no tiene permiso para abrir sesiones de inducción.'
          : 'No se pudo abrir la sesión: ' + err.message;
      }
    });
  },

  // El link se muestra en el mismo modal y NO se cierra solo: si se cerrara,
  // habría que ir a buscarlo a la lista justo cuando la persona lo acaba de
  // pedir para mandarlo.
  _mostrarLinkNuevo(r) {
    const url = this._urlSesion(r.token);
    document.getElementById('modal-body').innerHTML = `
      <h3>Sesión abierta</h3>
      <p class="muted" style="margin:0 0 0.9rem">
        Quedaron convocadas ${r.asistentes} ${Number(r.asistentes) === 1 ? 'persona' : 'personas'}.
        Manda este link al grupo; cada quien escribe su cédula y firma.
      </p>
      <label>Link para compartir
        <input type="text" id="cap-se-url" readonly value="${capEscapeHtml(url)}" />
      </label>
      <div class="form-actions">
        <button type="button" class="btn-secondary" id="cap-se-listo">Listo</button>
        <button type="button" class="btn-primary" id="cap-se-copiar">Copiar link</button>
      </div>`;
    document.getElementById('cap-se-listo').addEventListener('click', () =>
      document.getElementById('modal-backdrop').classList.add('hidden'));
    document.getElementById('cap-se-copiar').addEventListener('click', (e) =>
      this._copiarLink(r.token, e.currentTarget));
    const campo = document.getElementById('cap-se-url');
    campo.focus();
    campo.select();
  },

  async _verSesion(id) {
    let filas;
    try {
      filas = await DB.getSesionInduccionDetalle(id);
    } catch (err) {
      alert('No se pudo consultar: ' + err.message);
      return;
    }
    const firmaron = filas.filter((f) => f.firmo);
    const faltan = filas.filter((f) => !f.firmo);
    const fila = (f) => `<tr><td>${capEscapeHtml(f.nombre)}</td><td>${capEscapeHtml(f.cargo || '')}</td>
      <td>${f.firmo ? `<span class="tag activo">${capEscapeHtml(capFechaHoraBogota(f.firmado_at))}</span>`
                    : '<span class="tag pendiente">Sin firmar</span>'}</td></tr>`;
    document.getElementById('modal-body').innerHTML = `
      <h3>Quién firmó</h3>
      <p class="muted" style="margin:0 0 0.9rem">
        ${firmaron.length} de ${filas.length} ${filas.length === 1 ? 'convocado' : 'convocados'}.
        ${faltan.length ? 'Al cerrar la sesión, los que no firmaron no quedan con constancia.' : ''}
      </p>
      <div class="table-wrap"><table><thead><tr><th>Persona</th><th>Cargo</th><th>Firma</th></tr></thead>
      <tbody>${filas.map(fila).join('')}</tbody></table></div>
      <div class="form-actions">
        <button type="button" class="btn-secondary" id="cap-se-ver-cerrar">Cerrar</button>
      </div>`;
    document.getElementById('modal-backdrop').classList.remove('hidden');
    document.getElementById('cap-se-ver-cerrar').addEventListener('click', () =>
      document.getElementById('modal-backdrop').classList.add('hidden'));
  },

  async _cerrarSesion(id, firmados) {
    const aviso = firmados === 0
      ? 'Nadie ha firmado todavía. Si la cierras no se crea ninguna constancia y el link deja de servir. ¿Seguro?'
      : `Se van a crear ${firmados} ${firmados === 1 ? 'constancia' : 'constancias'} con los que firmaron. `
        + 'Después de cerrar, el link deja de recibir firmas y esto no se puede deshacer. ¿Seguro?';
    if (!confirm(aviso)) return;
    try {
      const r = await DB.cerrarSesionInduccion(id);
      await this._load();
      const msg = document.getElementById('cap-msg');
      // Lo que el SERVIDOR dice que escribió, no lo que se le pidió.
      const partes = [`Se crearon ${r.creadas} ${Number(r.creadas) === 1 ? 'constancia' : 'constancias'}.`];
      const sinFirmar = Number(r.convocados) - Number(r.firmados);
      if (sinFirmar > 0) partes.push(`${sinFirmar} no firmaron y quedaron sin constancia.`);
      if (Number(r.firmados) > Number(r.creadas)) {
        partes.push(`${Number(r.firmados) - Number(r.creadas)} ya tenían constancia y no se tocaron.`);
      }
      msg.textContent = partes.join(' ');
      msg.className = 'form-msg';
    } catch (err) {
      alert('No se pudo cerrar: ' + err.message);
    }
  },

  // ---- Planilla de asistencia ----------------------------------------------
  //
  // La constancia de la inducción vive hoy en una hoja firmada en papel, y por
  // eso el indicador 7 no podía contar nada. Esta planilla la genera el ERP con
  // la gente ya escrita: nadie tiene que copiar veinte nombres y cédulas a
  // mano, y la hoja que se firma es exactamente la lista que el indicador está
  // esperando.
  //
  // Sale con los que están A LA VISTA y sin constancia, el mismo criterio del
  // cargue en bloque: si alguien filtra un mes y oprime imprimir, sale ese mes
  // y nada más.
  //
  // El código del formato va EN BLANCO a propósito. Inventar un "FO-GH-xx" que
  // nadie aprobó, en un registro del sistema de gestión, es justo lo que una
  // auditoría busca; lo escribe SG-SST con el suyo.
  async _imprimirPlanilla() {
    const gente = this._pendientesVisibles || [];
    if (!gente.length) {
      alert('No hay a quién ponerle en la planilla: todos los que están a la vista ya tienen constancia.');
      return;
    }
    const ventana = window.open('', '_blank');
    if (!ventana) {
      alert('El navegador bloqueó la ventana. Permite las ventanas emergentes e intenta de nuevo.');
      return;
    }
    // Si el logo no se puede leer, marcaHtml() devuelve el SVG de respaldo: la
    // planilla sale igual, que es lo que importa cuando hay gente esperando
    // para firmar.
    const logoUri = await LogoEmpresa.dataUri().catch(() => null);
    const hoja = (filas, nro, total) => `
      <table>
        <tr class="doc-header">
          <td class="brand-cell"><div class="brand">${LogoEmpresa.marcaHtml(logoUri)}</div></td>
          <td class="title-cell">REGISTRO DE ASISTENCIA<br><small>INDUCCIÓN DE INGRESO</small></td>
          <td class="meta-cell">
            <b>Código:</b> ______<br>
            <b>Versión:</b> ______<br>
            <b>Hoja:</b> ${nro} de ${total}
          </td>
        </tr>
      </table>
      <table class="datos">
        <tr>
          <td><b>Tema:</b> Inducción general de ingreso</td>
          <td><b>Fecha:</b> ____ / ____ / ________</td>
        </tr>
        <tr>
          <td><b>Dicta:</b> ${capEscapeHtml(this._quienDicta || '____________________________')}</td>
          <td><b>Hora:</b> ______ a ______</td>
        </tr>
        <tr>
          <td colspan="2"><b>Lugar:</b> _______________________________________________</td>
        </tr>
      </table>
      <table class="asist">
        <thead>
          <tr><th class="c-n">#</th><th>Nombre</th><th class="c-ced">Cédula</th>
              <th class="c-cargo">Cargo</th><th class="c-firma">Firma</th></tr>
        </thead>
        <tbody>${filas}</tbody>
      </table>
      <table class="cierre">
        <tr>
          <td><b>Firma de quien dicta</b><br><br><br>________________________________</td>
          <td><b>Observaciones</b><br><br><br>________________________________</td>
        </tr>
      </table>`;

    // Una hoja de carta aguanta 18 filas con la de firma cómoda. Cada hoja
    // repite el membrete y los datos de la sesión: una hoja suelta de un
    // registro de asistencia tiene que valer por sí sola.
    const POR_HOJA = 18;
    const hojas = [];
    for (let i = 0; i < gente.length; i += POR_HOJA) hojas.push(gente.slice(i, i + POR_HOJA));
    const cuerpoHtml = hojas.map((grupo, h) => {
      const filas = grupo.map((g, i) => `<tr>
          <td class="c-n">${h * POR_HOJA + i + 1}</td>
          <td>${capEscapeHtml(g.nombre || '')}</td>
          <td class="c-ced">${capEscapeHtml(g.cedula || '')}</td>
          <td class="c-cargo">${capEscapeHtml(g.cargo || '')}</td>
          <td class="c-firma"></td>
        </tr>`).join('');
      return (h ? '<div class="salto"></div>' : '') + hoja(filas, h + 1, hojas.length);
    }).join('');

    ventana.document.open();
    ventana.document.write(paginaImprimible({
      titulo: 'Registro de asistencia - inducción de ingreso',
      archivo: 'asistencia-induccion',
      estilos: `
        .page { padding: 0.45in 0.5in; font-size: 11pt; }
        body { font-family: Arial, Helvetica, sans-serif; color: #111; }
        table { width: 100%; border-collapse: collapse; }
        .doc-header td { border: 1.6px solid #000; padding: 10px 12px; vertical-align: middle; }
        .doc-header .brand-cell { width: 24%; }
        .doc-header .brand { display: flex; align-items: center; gap: 8px; font-weight: 800; font-size: 17px; color: #0a1930; }
        .doc-header .brand .logo-img { max-height: 48px; max-width: 100%; object-fit: contain; }
        .doc-header .title-cell { text-align: center; font-weight: 800; font-size: 14pt; letter-spacing: 0.02em; }
        .doc-header .title-cell small { font-size: 10pt; font-weight: 700; letter-spacing: 0; }
        .doc-header .meta-cell { width: 20%; font-size: 9pt; line-height: 1.7; }
        .datos { margin-top: 10px; }
        .datos td { border: 1px solid #000; padding: 7px 10px; font-size: 10pt; width: 50%; }
        .asist { margin-top: 12px; }
        .asist th, .asist td { border: 1px solid #000; padding: 6px 8px; font-size: 9.5pt; text-align: left; }
        .asist th { background: #1f3864; color: #fff; font-size: 9pt; }
        /* La fila de firma necesita alto real: una firma no cabe en 14 px. */
        .asist td { height: 30px; }
        .asist .c-n { width: 5%; text-align: center; }
        .asist .c-ced { width: 15%; }
        .asist .c-cargo { width: 22%; font-size: 8.5pt; }
        .asist .c-firma { width: 26%; }
        .cierre { margin-top: 16px; }
        .cierre td { border: 1px solid #000; padding: 8px 10px; font-size: 10pt; width: 50%; vertical-align: top; }
        .salto { break-before: page; page-break-before: always; height: 0; }`,
      cuerpoHtml,
    }));
    ventana.document.close();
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

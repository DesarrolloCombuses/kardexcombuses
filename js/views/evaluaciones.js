// Evaluación de desempeño mensual (indicador 3).
//
// Ver sql/evaluaciones_desempeno_2026-11-29.sql. Gerencia confirmó el
// 2026-11-29 que se evalúa a todo el mundo todos los meses, así que el
// calendario no se digita: cada empleado activo debe una evaluación por mes
// y el plazo es el último día de ese mes.
//
// La pantalla se organiza POR EVALUADOR y no como una lista plana de 373
// personas. Con una meta de cientos de evaluaciones, una lista plana dice
// "faltan 350" y no dice a quién reclamarle; agrupada por evaluador, cada
// líder ve exactamente su parte.
//
// Los factores y sus pesos los manda el servidor (kardex_evaluacion_factores).
// El total que se muestra mientras se califica es una ayuda; el que queda
// guardado lo calcula la base con esos mismos pesos.
//
// CASI TODOS TIENEN UN EVALUADOR, PERO NO TODOS
// Al Gerente General lo evalúan los seis líderes de proceso (decisión del
// 2026-12-04, ver sql/evaluacion_gerente_lideres_proceso_2026-12-04.sql), así
// que su mes son seis evaluaciones, una por líder, y aparece en las seis
// tarjetas. El servidor manda una fila por casilla y dice en `evaluador_caja`
// de cuál es cada una; la pantalla la devuelve tal cual al guardar. Por eso
// el botón lleva la casilla además del empleado: buscar solo por empleado
// abriría siempre la primera de las seis.

const EV_ESCALA = [
  { v: 5, t: 'Excelente' },
  { v: 4, t: 'Superior' },
  { v: 3, t: 'Cumple' },
  { v: 2, t: 'Requiere mejora' },
  { v: 1, t: 'Deficiente' },
];

function evEscapeHtml(v) {
  return String(v === null || v === undefined ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function evFecha(iso) {
  if (!iso) return '—';
  const conHora = String(iso).includes('T') ? iso : `${iso}T00:00:00`;
  return new Date(conHora).toLocaleDateString('es-CO');
}

function evMesLargo(key) {
  const [a, m] = String(key).slice(0, 7).split('-').map(Number);
  const t = new Date(a, m - 1, 1).toLocaleDateString('es-CO', { month: 'long', year: 'numeric' });
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function evNumero(v) {
  return v === null || v === undefined ? '—' : Number(v).toFixed(1).replace('.', ',');
}

// La antigüedad la calcula el servidor (kardex_antiguedad_texto), al cierre
// del mes evaluado y no a hoy: si se está evaluando noviembre, la que importa
// es la que la persona tenía al cerrar noviembre.
//
// Cuando no hay fecha de ingreso se dice QUÉ falta, no "—": son 93 de 374
// activos, el dato no se puede deducir de ningún lado (`created_at` es el día
// de la migración) y se carga desde Empleados. Un guion haría pensar que la
// persona acaba de entrar.
function evAntiguedad(g) {
  if (!g || !g.fecha_ingreso || !g.antiguedad) return '<span class="muted">sin fecha de ingreso</span>';
  return `${evEscapeHtml(g.antiguedad || '')} en la empresa`;
}

Router.register('evaluaciones', {
  title: 'Evaluaciones de desempeño',

  async onEnter() {
    if (!this._bound) {
      document.getElementById('ev-mes').addEventListener('change', () => this._load());
      document.getElementById('ev-buscar').addEventListener('input', () => this._pintar());
      document.getElementById('ev-lista').addEventListener('click', (e) => this._click(e));
      // La franja del link del mes vive FUERA de ev-lista, así que necesita su
      // propio oyente: sin esto el botón de copiar no hace absolutamente nada
      // y no avisa de nada -- el clic simplemente se pierde.
      document.getElementById('ev-link-mes').addEventListener('click', (e) => this._click(e));
      this._montarMeses();
      this._bound = true;
    }
    await this._load();
  },

  _montarMeses() {
    const sel = document.getElementById('ev-mes');
    const hoy = new Date();
    const meses = [];
    for (let i = 0; i < 12; i++) {
      const d = new Date(hoy.getFullYear(), hoy.getMonth() - i, 1);
      meses.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    }
    sel.innerHTML = meses.map((m) => `<option value="${m}">${evEscapeHtml(evMesLargo(m))}</option>`).join('');
    sel.value = meses[0];
  },

  async _load() {
    const msg = document.getElementById('ev-msg');
    const periodo = `${document.getElementById('ev-mes').value}-01`;
    msg.textContent = 'Cargando evaluaciones…';
    msg.className = 'form-msg';

    try {
      const [gente, carga, factores, rondas] = await Promise.all([
        DB.getEvaluacionesDelMes(periodo),
        DB.getCargaEvaluaciones(periodo),
        this._factores ? Promise.resolve(this._factores) : DB.getFactoresEvaluacion('mensual'),
        // Si falla, la pantalla sigue sirviendo sin la franja del link: el
        // listado de evaluaciones no depende de que existan rondas.
        DB.getRondasEvaluacion().catch(() => null),
      ]);
      this._gente = gente;
      this._carga = carga;
      this._factores = factores;
      this._rondas = rondas;
      this._periodoActual = periodo;
    } catch (err) {
      const texto = String((err && err.message) || err || '');
      if (/42501|permiso/i.test(texto)) {
        msg.textContent = 'Tu cuenta no tiene permiso para ver las evaluaciones.';
      } else if (/does not exist|not find|PGRST202|PGRST205/i.test(texto)) {
        msg.textContent = 'Falta correr sql/evaluaciones_desempeno_2026-11-29.sql en la base de datos.';
      } else {
        msg.textContent = 'No se pudieron cargar las evaluaciones: ' + texto;
      }
      msg.className = 'form-msg error';
      document.getElementById('ev-lista').innerHTML = '';
      return;
    }
    this._pintar();
  },

  _puedeEvaluar() {
    if (window.APP_ROLE === 'admin') return true;
    if (window.APP_GRUPO === 'GESTION HUMANA') return true;
    const p = (window.APP_PERMISOS_MODULOS || {}).evaluaciones;
    return !!(p && (p.agregar || p.editar));
  },

  _pintar() {
    const msg = document.getElementById('ev-msg');
    const busca = document.getElementById('ev-buscar').value.trim().toLowerCase();
    const gente = this._gente || [];
    const mesKey = document.getElementById('ev-mes').value;
    const esteMes = mesKey === new Date().toISOString().slice(0, 7);

    const debian = gente.length;
    const enPlazo = gente.filter((g) => g.en_plazo).length;
    const hechas = gente.filter((g) => g.evaluacion_id).length;
    const sinEvaluador = gente.filter((g) => !g.evaluador_codigo || !g.evaluador_ocupado).length;
    const pct = debian ? (enPlazo * 100) / debian : null;

    document.getElementById('ev-kpi-debian').textContent = debian;
    document.getElementById('ev-kpi-faltan').textContent = debian - hechas;
    document.getElementById('ev-kpi-sin-evaluador').textContent = sinEvaluador;
    document.getElementById('ev-kpi-pct').textContent = pct === null ? '—' : `${evNumero(pct)}%`;
    // Un porcentaje bajo en el mes en curso no es incumplimiento todavía: el
    // plazo es el último día del mes. La etiqueta lo dice, porque el número
    // solo no distingue "no lo hicieron" de "todavía tienen tiempo".
    document.getElementById('ev-kpi-pct-label').textContent = esteMes
      ? 'Cumplimiento · el plazo cierra a fin de mes'
      : 'Cumplimiento (meta 100%)';

    const aviso = document.getElementById('ev-aviso');
    aviso.innerHTML = sinEvaluador
      ? `<strong>${sinEvaluador} ${sinEvaluador === 1 ? 'persona' : 'personas'} sin evaluador asignado.</strong> `
        + 'O su cargo no corresponde a ninguna caja del organigrama, o la caja que debería evaluarlas '
        + 'no tiene a nadie. Esas evaluaciones se cuentan como pendientes porque se deben igual, '
        + 'pero hoy no hay a quién pedírselas.'
      : '';

    this._pintarLinkDelMes(this._puedeEvaluar());

    if (!debian) {
      msg.textContent = 'No hay empleados activos que deban evaluación en este mes.';
      msg.className = 'form-msg';
      document.getElementById('ev-lista').innerHTML = '';
      return;
    }
    msg.className = 'form-msg hidden';

    const puede = this._puedeEvaluar();
    const porEvaluador = new Map();
    gente.forEach((g) => {
      const k = g.evaluador_codigo || '(sin caja)';
      if (!porEvaluador.has(k)) {
        porEvaluador.set(k, {
          codigo: k,
          nombre: g.evaluador_nombre || 'Sin evaluador asignado',
          ocupado: !!g.evaluador_ocupado,
          gente: [],
        });
      }
      porEvaluador.get(k).gente.push(g);
    });

    const grupos = [...porEvaluador.values()]
      .map((grupo) => {
        const filtrada = busca
          ? grupo.gente.filter((g) => `${g.nombre} ${g.cargo || ''}`.toLowerCase().includes(busca))
          : grupo.gente;
        return { ...grupo, visibles: filtrada };
      })
      .filter((grupo) => grupo.visibles.length)
      .sort((a, b) => b.gente.length - a.gente.length);

    document.getElementById('ev-lista').innerHTML = grupos.length
      ? grupos.map((grupo) => this._tarjetaEvaluador(grupo, puede, busca)).join('')
      : '<p class="empty-note">Nadie coincide con la búsqueda.</p>';

    // Las personas y las evaluaciones ya no son el mismo número: a quien lo
    // evalúan varios líderes se le debe una por líder. Decirlo evita que
    // "379 evaluaciones" se lea como "379 personas".
    const personas = new Set(gente.map((g) => g.employee_id)).size;
    const deMas = debian - personas;

    document.getElementById('ev-nota').textContent =
      'Indicador 3 = evaluaciones con vencimiento en el mes completadas en plazo ÷ evaluaciones que vencían en el mes. '
      + (deMas > 0
        ? `${personas} personas activas deben ${debian} evaluaciones: al Gerente General lo evalúan los líderes de proceso, `
          + 'y cada uno registra la suya. '
        : '')
      + 'El plazo de la evaluación de un mes es el último día de ese mes. '
      + 'El denominador son los empleados activos hoy: de quien ya salió no se vuelve a preguntar si lo evaluaron. '
      + 'La evaluación de período de prueba no se cuenta aquí — esa la mide el indicador 4, y contarla dos veces inflaría los dos.';
  },

  _tarjetaEvaluador(grupo, puede, busca) {
    const hechas = grupo.gente.filter((g) => g.evaluacion_id).length;
    const faltan = grupo.gente.length - hechas;
    const abierto = busca || grupo.gente.length <= 12;

    const filas = grupo.visibles.map((g) => {
      const estado = !g.evaluacion_id
        ? '<span class="tag pendiente">Sin evaluar</span>'
        : g.en_plazo
          ? '<span class="tag activo">En plazo</span>'
          : '<span class="tag pendiente">Tarde</span>';
      // El concepto del documento: por debajo de 3,0 el resultado pide
      // correctivo, y entre 3,0 y 3,4 pide plan de mejora. Se marca, porque
      // ese es el enlace con el indicador 5.
      const total = g.total === null || g.total === undefined ? null : Number(g.total);
      const concepto = g.concepto
        ? `<br><span class="muted">${evEscapeHtml(g.concepto)}</span>` : '';
      // Cuando a alguien lo evalúan varios, la fila dice que esta es UNA de
      // esas evaluaciones y de quién. Sin esa marca, ver al Gerente General
      // en seis tarjetas parecería un dato repetido.
      const varios = Number(g.evaluadores) > 1
        ? `<br><span class="tag inactivo-tag" title="A esta persona la evalúan ${Number(g.evaluadores)} líderes de proceso. Esta es la evaluación que le corresponde a ${evEscapeHtml(grupo.nombre)}; las otras están en las tarjetas de los demás.">una de ${Number(g.evaluadores)} evaluaciones</span>`
        : '';
      return `
      <tr>
        <td>${evEscapeHtml(g.nombre)}<br><span class="muted">${evEscapeHtml(g.cargo || 'Sin cargo')}</span>
            <br><span class="muted">${evAntiguedad(g)}</span>${varios}</td>
        <td>${total === null ? '<span class="muted">—</span>' : `<strong>${evNumero(total)}</strong>`}${concepto}</td>
        <td>${g.fecha_evaluacion ? evFecha(g.fecha_evaluacion) : '<span class="muted">—</span>'}</td>
        <td>${estado}</td>
        <td style="white-space:nowrap">${puede
          ? `<button type="button" class="btn-secondary" data-ev-evaluar="${g.employee_id}" data-ev-caja="${evEscapeHtml(g.evaluador_caja || '')}">${g.evaluacion_id ? 'Corregir' : 'Evaluar'}</button>`
          : ''}</td>
      </tr>`;
    }).join('');

    const alerta = !grupo.ocupado
      ? '<p class="empty-note" style="color:var(--danger-text)"><strong>Esta caja no tiene a nadie hoy.</strong> '
        + 'Las evaluaciones se siguen debiendo, pero no hay quién las haga.</p>'
      : '';

    return `
    <details class="panel-card chart-card" style="margin-bottom:1rem"${abierto ? ' open' : ''}>
      <summary style="cursor:pointer; list-style:none">
        <div class="section-heading" style="display:flex;align-items:center;gap:0.75rem;flex-wrap:wrap;margin-bottom:0">
          <svg class="ev-chevron" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M7.5 4.5l6 5.5-6 5.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
          <h2 style="flex:1;min-width:12rem">${evEscapeHtml(grupo.nombre)}</h2>
          <span class="muted">${grupo.gente.length} ${grupo.gente.length === 1 ? 'persona' : 'personas'}</span>
          <span class="tag ${faltan ? 'pendiente' : 'activo'}">${hechas} de ${grupo.gente.length} evaluadas</span>
        </div>
      </summary>
      ${this._franjaRonda(grupo, puede)}
      ${alerta}
      <div class="table-wrap">
        <table>
          <thead>
            <tr><th>Persona</th><th>Resultado</th><th>Evaluada</th><th>Estado</th><th></th></tr>
          </thead>
          <tbody>${filas}</tbody>
        </table>
      </div>
      ${grupo.visibles.length < grupo.gente.length
        ? `<p class="empty-note">Mostrando ${grupo.visibles.length} de ${grupo.gente.length} por la búsqueda.</p>` : ''}
    </details>`;
  },

  // ---- El link del mes -------------------------------------------------
  //
  // El link es uno solo para todo el mes: quien entra se identifica con la
  // cédula y el servidor busca en TODAS las áreas abiertas de ese mes a
  // quién le toca calificar. Por eso la franja de copiarlo va arriba y una
  // sola vez, no una por tarjeta: tener ocho botones "Copiar link" hacía
  // creer que había ocho links distintos, y mandar el equivocado era lo más
  // fácil del mundo -- el jefe abría, ponía su cédula y le decía que no
  // aparecía nadie, aunque sí tuviera gente por evaluar en otra área.

  _rondasVivas() {
    return (this._rondas || []).filter((r) => r.periodo === this._periodoActual
      && !r.cerrada_at && !r.vencida);
  },

  _pintarLinkDelMes(puede) {
    const caja = document.getElementById('ev-link-mes');
    if (!caja) return;
    if (!puede) { caja.innerHTML = ''; return; }

    const vivas = this._rondasVivas();
    const mes = this._mesLargoActual();
    if (!vivas.length) {
      caja.innerHTML = `<div class="ev-link-mes sin-link">
        <div class="ev-link-mes-texto">
          <strong>Todavía no hay link para ${evEscapeHtml(mes)}</strong>
          <span>Convoca abajo las áreas que deban evaluar este mes. Con la primera
          nace el link, y es el mismo para todas las que convoques después.</span>
        </div>
      </div>`;
      return;
    }

    // Cualquiera de los tokens vivos del mes sirve igual; se ofrece el de la
    // primera área convocada para no tener que elegir.
    const token = vivas[0].token;
    const hechas = vivas.reduce((t, r) => t + Number(r.hechas || 0), 0);
    const personas = vivas.reduce((t, r) => t + Number(r.personas || 0), 0);
    const areas = vivas.length === 1
      ? '1 área convocada'
      : `${vivas.length} áreas convocadas`;

    caja.innerHTML = `<div class="ev-link-mes">
      <div class="ev-link-mes-texto">
        <strong>El link de ${evEscapeHtml(mes)}</strong>
        <span>Es uno solo y sirve para cualquiera de las jefaturas convocadas:
        cada quien entra con su cédula y ve únicamente a la gente que le toca.
        No hay que repartir un link distinto por área.</span>
        <span>${areas} · ${hechas} de ${personas}
        ${personas === 1 ? 'evaluación hecha' : 'evaluaciones hechas'} por este link.</span>
      </div>
      <div class="ev-link-mes-acciones">
        <button type="button" class="btn-primary btn-sm" data-ev-copiar="${evEscapeHtml(token)}">Copiar el link del mes</button>
      </div>
    </div>`;
  },

  // ---- Convocar un área -------------------------------------------------
  //
  // Convocar sí es por caja: define a quién le pide el sistema la
  // evaluación, y acá es donde se ve de qué caja se trata y a cuánta gente
  // le toca. Lo que ya no vive en la tarjeta es el link.

  _franjaRonda(grupo, puede) {
    if (!puede) return '';
    // '(sin caja)' es el cajón de quien no tiene evaluador asignado. No hay
    // a quién mandarle un link: eso se arregla en el organigrama.
    if (!grupo.codigo || grupo.codigo === '(sin caja)') return '';
    // Mismo filtro de "viva" que la franja de arriba, para que no haya dos
    // definiciones de lo mismo y se puedan desfasar.
    const r = this._rondasVivas().find((x) => x.caja === grupo.codigo);
    if (r) {
      // La palabra "link" NO vuelve a aparecer acá. El link es uno solo y está
      // arriba; nombrarlo una vez por tarjeta es justo lo que hacía creer que
      // había uno por área. Lo que la tarjeta dice es si la jefatura está
      // convocada y cómo va.
      return `<p class="empty-note" style="display:flex;align-items:center;gap:0.6rem;flex-wrap:wrap">
        <span>Convocada: ${Number(r.hechas)} de ${Number(r.personas)} evaluadas.
        ${r.entro ? 'Ya entró a evaluar.' : 'Todavía no ha entrado.'}</span>
        <button type="button" class="btn-secondary btn-sm" data-ev-cerrar-ronda="${evEscapeHtml(r.id)}">Quitar la convocatoria</button>
      </p>`;
    }
    if (!grupo.ocupado) {
      // Sin titular no hay a quién mandarle nada, y la ronda se abriría sin
      // nadie que pudiera entrar.
      return '<p class="empty-note">Esta caja no tiene titular, así que todavía no se puede convocar.</p>';
    }
    return `<p class="empty-note" style="display:flex;align-items:center;gap:0.6rem;flex-wrap:wrap">
      <span>¿No tiene cuenta en el ERP? Convócala y podrá evaluar desde el celular.</span>
      <button type="button" class="btn-primary btn-sm" data-ev-abrir-ronda="${evEscapeHtml(grupo.codigo)}">Convocar esta área</button>
    </p>`;
  },

  _urlRonda(token) {
    return new URL('evaluacion.html?t=' + encodeURIComponent(token), window.location.href).href;
  },

  async _copiarLinkRonda(token, boton) {
    const url = this._urlRonda(token);
    try {
      await navigator.clipboard.writeText(url);
      const antes = boton.textContent;
      boton.textContent = 'Copiado';
      setTimeout(() => { boton.textContent = antes; }, 1800);
    } catch {
      window.prompt('Copia el link del mes y mándaselo a quien evalúa:', url);
    }
  },

  async _abrirRonda(caja) {
    const cuantos = (this._gente || []).filter((g) => (g.evaluador_codigo || '') === caja).length;
    const hayLink = this._rondasVivas().length > 0;
    if (!confirm(`Se va a convocar a esta jefatura para que evalúe a ${cuantos} `
        + `${cuantos === 1 ? 'persona' : 'personas'} de ${this._mesLargoActual()}. `
        + (hayLink
          ? 'Entra con el mismo link del mes que ya está abierto: no hay que mandarle otro. '
          : 'Con esto nace el link del mes, que después sirve para las demás áreas que convoques. ')
        + 'El link dura 15 días. ¿Seguir?')) return;
    const msg = document.getElementById('ev-msg');
    try {
      const r = await DB.abrirRondaEvaluacion(caja, { periodo: this._periodoActual });
      await this._load();
      // El link se muestra de una vez: si solo se recargara la pantalla,
      // habría que ir a buscarlo justo cuando se acaba de pedir.
      const url = this._urlRonda(r.token);
      try {
        await navigator.clipboard.writeText(url);
        msg.textContent = `Área convocada (${r.personas} `
          + `${Number(r.personas) === 1 ? 'persona' : 'personas'}) y link del mes copiado. `
          + 'Es el mismo para todas las áreas convocadas: mándaselo a quien evalúa.';
      } catch {
        window.prompt('Área convocada. Este es el link del mes, cópialo y mándaselo a quien evalúa:', url);
        msg.textContent = `Área convocada: ${r.personas} personas.`;
      }
      msg.className = 'form-msg';
    } catch (err) {
      msg.className = 'form-msg error';
      msg.textContent = /42501|permiso/i.test(String(err.message || err))
        ? 'Tu cuenta no tiene permiso para abrir rondas de evaluación.'
        : 'No se pudo abrir el link: ' + err.message;
    }
  },

  async _cerrarRonda(id) {
    // Cerrar saca del link a ESTA área, no a todas: el link del mes sigue
    // sirviendo para las otras que queden convocadas. Si es la última, el
    // link se queda sin nada que mostrar.
    const ultima = this._rondasVivas().length <= 1;
    if (!confirm('Esta jefatura deja de poder evaluar con el link del mes. '
        + (ultima
          ? 'Es la última área convocada, así que el link se queda sin nada que mostrar. '
          : 'Las demás áreas convocadas siguen entrando con el mismo link. ')
        + 'Lo que ya evaluó NO se borra. ¿Seguro?')) return;
    const msg = document.getElementById('ev-msg');
    try {
      const r = await DB.cerrarRondaEvaluacion(id);
      await this._load();
      msg.className = 'form-msg';
      msg.textContent = Number(r.faltaron) > 0
        ? `Área sacada del link. Quedaron ${r.faltaron} sin evaluar; se pueden registrar desde acá.`
        : 'Área sacada del link. No faltó nadie.';
    } catch (err) {
      msg.className = 'form-msg error';
      msg.textContent = 'No se pudo cerrar: ' + err.message;
    }
  },

  _mesLargoActual() {
    const m = /^(\d{4})-(\d{2})/.exec(String(this._periodoActual || ''));
    if (!m) return 'este mes';
    const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio',
                   'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
    return `${meses[Number(m[2]) - 1]} de ${m[1]}`;
  },

  _click(e) {
    const abrir = e.target.closest('button[data-ev-abrir-ronda]');
    if (abrir) { this._abrirRonda(abrir.dataset.evAbrirRonda); return; }
    const copiar = e.target.closest('button[data-ev-copiar]');
    if (copiar) { this._copiarLinkRonda(copiar.dataset.evCopiar, copiar); return; }
    const cerrar = e.target.closest('button[data-ev-cerrar-ronda]');
    if (cerrar) { this._cerrarRonda(cerrar.dataset.evCerrarRonda); return; }
    const btn = e.target.closest('button[data-ev-evaluar]');
    if (!btn) return;
    this._abrirEvaluar(btn.dataset.evEvaluar, btn.dataset.evCaja || '');
  },

  _abrirEvaluar(employeeId, caja) {
    // La casilla hace parte de la identidad de la fila: con un solo
    // evaluador viene vacía y hay una sola, pero con varios hay una por
    // líder y buscar solo por empleado abriría la de otro.
    const g = (this._gente || []).find((x) => x.employee_id === employeeId
      && (x.evaluador_caja || '') === (caja || ''));
    if (!g) return;
    const factores = this._factores || [];
    const periodo = document.getElementById('ev-mes').value;
    const hoy = new Date();
    const hoyIso = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
    // El último día del mes evaluado: después de esa fecha, la evaluación
    // es tarde y así se lo dice el modal antes de guardar.
    const [pa, pm] = periodo.split('-').map(Number);
    const finMes = new Date(pa, pm, 0);
    const finIso = `${finMes.getFullYear()}-${String(finMes.getMonth() + 1).padStart(2, '0')}-${String(finMes.getDate()).padStart(2, '0')}`;

    document.getElementById('modal-box').classList.add('modal-wide');
    document.getElementById('modal-body').innerHTML = `
      <div class="detalle-header">
        <div class="detalle-header-info">
          <div class="detalle-nombre">${evEscapeHtml(g.nombre)}</div>
          <div class="detalle-sub">${evEscapeHtml(g.cargo || 'Sin cargo')} · ${evAntiguedad(g)} · Evaluación de ${evEscapeHtml(evMesLargo(periodo))}${
            Number(g.evaluadores) > 1
              ? ` · la que hace ${evEscapeHtml(g.evaluador_nombre || 'este líder')}`
              : ''}</div>
        </div>
      </div>
      <div class="modal-section">
        ${Number(g.evaluadores) > 1
          ? `<p class="empty-note">A esta persona la evalúan ${Number(g.evaluadores)} líderes de proceso.
             Lo que se guarde aquí queda como la evaluación de
             <strong>${evEscapeHtml(g.evaluador_nombre || 'este líder')}</strong> y no toca las otras
             ${Number(g.evaluadores) - 1}: cada líder registra la suya desde su propia tarjeta.</p>`
          : ''}
        <form class="form" id="ev-form">
          <table class="ev-factores">
            <thead><tr><th>Factor</th><th>Peso</th><th>Calificación</th></tr></thead>
            <tbody>
              ${factores.map((f) => `
                <tr>
                  <td>${evEscapeHtml(f.nombre)}</td>
                  <td class="muted">${Number(f.peso)}%</td>
                  <td>
                    <select data-factor="${evEscapeHtml(f.codigo)}" data-peso="${Number(f.peso)}">
                      <option value="">—</option>
                      ${EV_ESCALA.map((o) => `<option value="${o.v}">${o.v} · ${o.t}</option>`).join('')}
                    </select>
                  </td>
                </tr>`).join('')}
            </tbody>
          </table>

          <p class="empty-note" id="ev-total">Califica los ${factores.length} factores para ver el resultado.</p>

          <div class="form-row">
            <label>Fecha de la evaluación <span class="req-star">*</span>
              <input type="date" id="ev-fecha" value="${evEscapeHtml(g.fecha_evaluacion || hoyIso)}" max="${hoyIso}" required />
            </label>
          </div>
          <p class="empty-note" id="ev-aviso-plazo"></p>

          <label>Fortalezas
            <input type="text" id="ev-fortalezas" value="${evEscapeHtml(g.fortalezas || '')}" placeholder="Opcional" />
          </label>
          <label>Aspectos por mejorar
            <input type="text" id="ev-mejorar" value="${evEscapeHtml(g.por_mejorar || '')}" placeholder="Opcional" />
          </label>
          <label>Observaciones
            <input type="text" id="ev-obs" value="${evEscapeHtml(g.observaciones || '')}" placeholder="Opcional" />
          </label>

          <div>
            <button type="submit">Guardar evaluación</button>
            <p id="ev-form-msg" class="form-msg"></p>
          </div>
        </form>
      </div>`;
    document.getElementById('modal-backdrop').classList.remove('hidden');

    const selects = [...document.querySelectorAll('#ev-form select[data-factor]')];
    // Si ya estaba evaluada, el modal abre con lo que había: corregir un
    // factor no puede obligar a volver a calificar los seis.
    const previos = g.puntajes || {};
    selects.forEach((s) => {
      const v = previos[s.dataset.factor];
      if (v !== undefined && v !== null) s.value = String(v);
    });
    const totalP = document.getElementById('ev-total');
    const avisoPlazo = document.getElementById('ev-aviso-plazo');
    const fechaInput = document.getElementById('ev-fecha');

    const recalcular = () => {
      const valores = selects.map((s) => ({ v: Number(s.value), peso: Number(s.dataset.peso) }));
      if (valores.some((x) => !x.v)) {
        totalP.textContent = `Califica los ${factores.length} factores para ver el resultado.`;
        totalP.style.color = '';
        return;
      }
      const total = valores.reduce((s, x) => s + x.v * x.peso, 0) / 100;
      // Las mismas bandas del documento. El total que queda guardado lo
      // vuelve a calcular el servidor con los mismos pesos: esto es solo
      // para que quien califica vea en qué va.
      const concepto = total >= 4.5 ? 'Excelente'
        : total >= 4.0 ? 'Sobresaliente'
        : total >= 3.5 ? 'Satisfactorio'
        : total >= 3.0 ? 'Plan de mejora'
        : 'Correctivo disciplinario o plan de acompañamiento';
      totalP.textContent = `Resultado: ${evNumero(total)} — ${concepto}`;
      totalP.style.color = total < 3.5 ? 'var(--danger-text)' : '';
    };
    selects.forEach((s) => s.addEventListener('change', recalcular));
    recalcular();

    const revisarPlazo = () => {
      avisoPlazo.textContent = fechaInput.value && fechaInput.value > finIso
        ? `Ojo: ${evMesLargo(periodo)} se cerró el ${evFecha(finIso)}. Guardar con esta fecha deja la evaluación como hecha TARDE, y no cuenta para el indicador 3.`
        : '';
      avisoPlazo.style.color = avisoPlazo.textContent ? 'var(--danger-text)' : '';
    };
    fechaInput.addEventListener('change', revisarPlazo);
    revisarPlazo();

    document.getElementById('ev-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const msg = document.getElementById('ev-form-msg');
      const puntajes = {};
      let falta = false;
      selects.forEach((s) => {
        if (!s.value) { falta = true; return; }
        puntajes[s.dataset.factor] = Number(s.value);
      });
      if (falta) {
        msg.textContent = 'Hay que calificar todos los factores: un total a medias no se puede comparar con los demás.';
        msg.className = 'form-msg error';
        return;
      }
      Loading.show('Guardando…');
      try {
        await DB.guardarEvaluacion({
          employeeId: employeeId,
          tipo: 'mensual',
          periodo: `${periodo}-01`,
          fechaEvaluacion: fechaInput.value || null,
          puntajes,
          fortalezas: document.getElementById('ev-fortalezas').value.trim() || null,
          porMejorar: document.getElementById('ev-mejorar').value.trim() || null,
          observaciones: document.getElementById('ev-obs').value.trim() || null,
          evaluadorCaja: g.evaluador_caja || null,
        });
        document.getElementById('modal-backdrop').classList.add('hidden');
        await this._load();
      } catch (err) {
        const t = String((err && err.message) || err || '');
        msg.textContent = /42501|permiso/i.test(t)
          ? 'Tu cuenta no tiene permiso para evaluar a esa persona.'
          : t.replace(/^.*?:\s*/, '') || 'No se pudo guardar.';
        msg.className = 'form-msg error';
      } finally {
        Loading.hide();
      }
    });
  },
});

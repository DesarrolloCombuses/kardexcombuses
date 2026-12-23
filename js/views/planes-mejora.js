// Planes de mejora de desempeño (indicador 5).
//
// Ver sql/planes_mejora_2026-11-29.sql. Dos niveles: el PLAN es el objetivo
// del mes y la ACCIÓN es lo que alguien tiene que hacer, con fecha y
// evidencia. El indicador se mide sobre las acciones, nunca sobre los
// planes: un plan no vence, lo que vence es cada acción.
//
// La regla que manda en toda esta pantalla: una acción solo cuenta como
// cumplida si se cerró EN PLAZO y CON EVIDENCIA. Está en la fórmula del
// documento y la exigen tanto la función como un CHECK de la tabla, así que
// la pantalla no es el único sitio donde se cuida.

function pmEscapeHtml(v) {
  return String(v === null || v === undefined ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Ojo con new Date("2026-01-01") a secas: lo interpreta como medianoche UTC
// y en Colombia (UTC-5) muestra el día anterior.
function pmFecha(iso) {
  if (!iso) return '—';
  const conHora = String(iso).includes('T') ? iso : `${iso}T00:00:00`;
  return new Date(conHora).toLocaleDateString('es-CO');
}

function pmMesLargo(iso) {
  if (!iso) return '';
  const [a, m] = String(iso).slice(0, 7).split('-').map(Number);
  const d = new Date(a, m - 1, 1);
  const t = d.toLocaleDateString('es-CO', { month: 'long', year: 'numeric' });
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function pmHoyIso() {
  const h = new Date();
  return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}-${String(h.getDate()).padStart(2, '0')}`;
}

function pmMensajeFotos(err) {
  const m = String((err && err.message) || err || '');
  if (/permission denied|row-level security|policy|Unauthorized|42501/i.test(m)) {
    return 'Tu cuenta no tiene permiso para subir fotos a esta actividad.';
  }
  return m || 'No se pudo completar.';
}

Router.register('planes-mejora', {
  title: 'Planes de mejora',

  async onEnter() {
    if (!this._bound) {
      document.getElementById('pm-mes').addEventListener('change', () => this._pintar());
      document.getElementById('pm-nuevo').addEventListener('click', () => this._abrirPlan(null));
      document.getElementById('pm-lista').addEventListener('click', (e) => this._click(e));
      this._bound = true;
    }
    await this._load();
  },

  _puedeEditar() {
    if (window.APP_ROLE === 'admin') return true;
    if (window.APP_GRUPO === 'GESTION HUMANA') return true;
    const p = (window.APP_PERMISOS_MODULOS || {})['planes-mejora'];
    return !!(p && (p.agregar || p.editar));
  },

  _puedeBorrar() {
    if (window.APP_ROLE === 'admin') return true;
    if (window.APP_GRUPO === 'GESTION HUMANA') return true;
    const p = (window.APP_PERMISOS_MODULOS || {})['planes-mejora'];
    return !!(p && p.borrar);
  },

  async _load() {
    const msg = document.getElementById('pm-msg');
    try {
      const [planes, indicador] = await Promise.all([
        DB.getPlanesMejora(12),
        DB.getIndicadorPlanes(12),
      ]);
      this._planes = planes;
      this._indicador = indicador;
    } catch (err) {
      const texto = String((err && err.message) || err || '');
      if (/42501|permiso/i.test(texto)) {
        msg.textContent = 'Tu cuenta no tiene permiso para ver los planes de mejora.';
      } else if (/does not exist|not find|PGRST202|PGRST205/i.test(texto)) {
        msg.textContent = 'Falta correr sql/planes_mejora_2026-11-29.sql en la base de datos.';
      } else {
        msg.textContent = 'No se pudieron cargar los planes: ' + texto;
      }
      msg.className = 'form-msg error';
      document.getElementById('pm-lista').innerHTML = '';
      return;
    }

    // Las acciones de cada plan se piden de a uno: son pocas por plan y así
    // la pantalla no depende de una consulta gigante.
    this._acciones = {};
    await Promise.all(this._planes.map(async (p) => {
      try {
        this._acciones[p.id] = await DB.getAccionesPlan(p.id);
      } catch {
        this._acciones[p.id] = [];
      }
    }));

    this._montarMeses();
    this._pintar();
  },

  _montarMeses() {
    const sel = document.getElementById('pm-mes');
    const previo = sel.value;
    const meses = [...new Set(this._planes.map((p) => String(p.mes).slice(0, 7)))]
      .sort().reverse();
    // El mes actual siempre está en la lista aunque todavía no tenga planes:
    // es donde se va a crear el primero.
    const hoy = pmHoyIso().slice(0, 7);
    if (!meses.includes(hoy)) meses.unshift(hoy);
    sel.innerHTML = meses.map((m) => `<option value="${m}">${pmEscapeHtml(pmMesLargo(m))}</option>`).join('');
    sel.value = meses.includes(previo) ? previo : meses[0];
  },

  _pintar() {
    const mes = document.getElementById('pm-mes').value;
    const msg = document.getElementById('pm-msg');
    const puede = this._puedeEditar();
    document.getElementById('pm-nuevo').classList.toggle('hidden', !puede);

    const delMes = (this._planes || []).filter((p) => String(p.mes).slice(0, 7) === mes);
    const ind = (this._indicador || []).find((f) => String(f.mes).slice(0, 7) === mes);

    const todasAcciones = delMes.flatMap((p) => this._acciones[p.id] || []);
    const hoy = pmHoyIso();
    const vencidas = todasAcciones.filter(
      (a) => a.estado === 'pendiente' && String(a.fecha_compromiso) < hoy).length;
    const reprogramadas = todasAcciones.filter(
      (a) => (Number(a.veces_reprogramada) || 0) > 0).length;

    document.getElementById('pm-kpi-planes').textContent = delMes.length;
    document.getElementById('pm-kpi-vencidas').textContent = vencidas;
    document.getElementById('pm-kpi-reprogramadas').textContent = reprogramadas;
    document.getElementById('pm-kpi-cumplimiento').textContent =
      ind && ind.pct !== null && ind.pct !== undefined
        ? `${Number(ind.pct).toFixed(1).replace('.', ',')}%` : '—';
    // Un 0% en el mes en curso casi nunca es un incumplimiento: es que
    // todavía no ha vencido nada. Se dice en la etiqueta, porque el número
    // solo no lo distingue de un 0% de verdad.
    const porVencer = ind ? (Number(ind.pendientes_por_vencer) || 0) : 0;
    document.getElementById('pm-kpi-cumplimiento-label').textContent =
      ind && ind.mes_en_curso && porVencer
        ? `Cumplimiento del mes · ${porVencer} con plazo por delante`
        : 'Cumplimiento del mes (meta ≥ 90%)';

    if (!delMes.length) {
      msg.textContent = puede
        ? 'No hay planes registrados para este mes. Crea el primero con "Nuevo plan".'
        : 'No hay planes registrados para este mes.';
      msg.className = 'form-msg';
      document.getElementById('pm-lista').innerHTML = '';
      document.getElementById('pm-nota').textContent = '';
      return;
    }
    msg.className = 'form-msg hidden';

    document.getElementById('pm-lista').innerHTML =
      delMes.map((p) => this._tarjetaPlan(p, puede)).join('');

    const curso = ind && ind.mes_en_curso;
    document.getElementById('pm-nota').textContent =
      'Indicador 5 = acciones que vencían en el mes cerradas en plazo y con evidencia ÷ acciones que vencían en el mes. '
      + 'Cerrar una acción después de su fecha de compromiso cuenta como incumplimiento, y marcarla cumplida sin evidencia no cuenta. '
      + 'Reprogramar mueve la acción al mes nuevo: por eso se cuenta aparte, para que un 100% logrado moviendo fechas no se lea como un 100% limpio. '
      + 'Las acciones que se prueban con fotos quedan cumplidas con la primera foto de su actividad, en la fecha de la actividad.'
      + (curso ? ' El mes en curso todavía tiene acciones con plazo por delante, así que su porcentaje va a cambiar.' : '');
  },

  _tarjetaPlan(p, puede) {
    const acciones = this._acciones[p.id] || [];
    const hoy = pmHoyIso();
    const cuentan = acciones.filter((a) => a.cuenta_en_el_indicador).length;

    const filas = acciones.length
      ? acciones.map((a) => this._filaAccion(a, hoy, puede)).join('')
      : `<tr><td colspan="6" class="muted">Este plan todavía no tiene acciones.
           Sin acciones no entra al indicador: lo que se mide son las acciones.</td></tr>`;

    const estadoTag = p.estado === 'cerrado'
      ? '<span class="tag completo">Cerrado</span>'
      : p.estado === 'anulado'
        ? '<span class="tag descartado">Anulado</span>'
        : '<span class="tag pendiente">Abierto</span>';

    return `
    <div class="panel-card chart-card" style="margin-bottom:1rem">
      <div class="section-heading" style="display:flex;align-items:flex-start;gap:0.75rem;flex-wrap:wrap">
        <h2 style="flex:1;min-width:14rem">${pmEscapeHtml(p.nombre)}</h2>
        ${estadoTag}
        ${puede ? `<button type="button" class="btn-secondary" data-pm-editar-plan="${p.id}">Editar</button>
          <button type="button" class="btn-secondary" data-pm-nueva-accion="${p.id}">Agregar acción</button>` : ''}
        ${this._puedeBorrar() ? `<button type="button" class="btn-secondary" data-pm-borrar-plan="${p.id}">Borrar</button>` : ''}
      </div>

      ${p.objetivo ? `<p class="empty-note">${pmEscapeHtml(p.objetivo)}</p>` : ''}
      <p class="empty-note">
        ${p.responsable ? `<strong>Responsable:</strong> ${pmEscapeHtml(p.responsable)}. ` : ''}
        ${p.indicador ? `<strong>Indicador del plan:</strong> ${pmEscapeHtml(p.indicador)}. ` : ''}
        ${p.meta ? `<strong>Meta:</strong> ${pmEscapeHtml(p.meta)}.` : ''}
      </p>
      <p class="empty-note">
        ${acciones.length} ${acciones.length === 1 ? 'acción' : 'acciones'} ·
        ${cuentan} ${cuentan === 1 ? 'cuenta' : 'cuentan'} para el indicador
        ${Number(p.vencidas) ? ` · <strong>${p.vencidas} vencida${Number(p.vencidas) === 1 ? '' : 's'} sin cerrar</strong>` : ''}
      </p>

      <div class="table-wrap">
        <table class="tabla-acciones">
          <thead>
            <tr>
              <th>Acción</th>
              <th>Participantes y detalle</th>
              <th>Fecha</th>
              <th>Cerrada</th>
              <th>Estado</th>
              <th></th>
            </tr>
          </thead>
          <tbody>${filas}</tbody>
        </table>
      </div>
      ${p.observaciones ? `<p class="empty-note">${pmEscapeHtml(p.observaciones)}</p>` : ''}
    </div>`;
  },

  _filaAccion(a, hoy, puede) {
    const vencida = a.estado === 'pendiente' && String(a.fecha_compromiso) < hoy;
    // Tres estados que no son lo mismo y por eso no comparten etiqueta:
    // cumplida y contada, cumplida pero fuera de plazo o sin evidencia, y
    // sin cerrar. La segunda es la que se pierde si solo se dice "cumplida".
    let tag;
    if (a.estado === 'cumplida') {
      tag = a.cuenta_en_el_indicador
        ? '<span class="tag activo">Cumplida en plazo</span>'
        : `<span class="tag pendiente">Cumplida, no cuenta</span>`;
    } else if (a.estado === 'no_cumplida') {
      tag = '<span class="tag descartado">No cumplida</span>';
    } else {
      tag = vencida
        ? '<span class="tag pendiente">Vencida</span>'
        : '<span class="tag">Pendiente</span>';
    }

    const motivoNoCuenta = (a.estado === 'cumplida' && !a.cuenta_en_el_indicador)
      ? (!a.evidencia ? '<br><span class="muted">No cuenta: sin evidencia</span>'
                      : '<br><span class="muted">No cuenta: se cerró después de la fecha</span>')
      : '';

    const repro = Number(a.veces_reprogramada) || 0;
    const conFotos = !!a.actividad_id;
    const nFotos = Number(a.fotos) || 0;
    // Cada dato en su renglón y en su columna: todo seguido en una línea
    // ensanchaba la tabla y dejaba los botones detrás de un scroll.
    const detalle = [
      a.observacion ? pmEscapeHtml(a.observacion) : '',
      a.empleado_nombre ? `Compromiso de ${pmEscapeHtml(a.empleado_nombre)}` : '',
      a.evidencia ? `Evidencia: ${pmEscapeHtml(a.evidencia)}` : '',
      repro ? `Reprogramada ${repro} ${repro === 1 ? 'vez' : 'veces'}`
        + (a.fecha_compromiso_original ? ` (era ${pmFecha(a.fecha_compromiso_original)})` : '') : '',
    ].filter(Boolean).join('<br>');

    // La acción que se prueba con fotos dice cuántas tiene: la que dice "Sin
    // fotos" es justo la que hay que ir a completar.
    const fotosEstado = conFotos
      ? `<span class="pm-detalle">${nFotos ? `${nFotos} foto${nFotos === 1 ? '' : 's'}` : 'Sin fotos todavía'}</span>`
      : '';

    // El botón de fotos lo ve también quien solo consulta: la evidencia es
    // justo lo que Gerencia quiere poder abrir. Sin fotos y con permiso de
    // editar va en verde, porque es lo único que le falta a esa acción.
    const btnFotos = !conFotos ? ''
      : (puede && !nFotos && a.estado === 'pendiente'
        ? `<button type="button" class="btn-sm" data-pm-fotos="${a.id}">Subir fotos</button>`
        : `<button type="button" class="btn-secondary btn-sm" data-pm-fotos="${a.id}">Fotos (${nFotos})</button>`);
    const botones = [btnFotos];
    if (puede) {
      if (a.estado === 'pendiente') {
        botones.push(`<button type="button" class="btn-secondary btn-sm" data-pm-cerrar="${a.id}">Cerrar</button>`,
          `<button type="button" class="btn-secondary btn-sm" data-pm-reprogramar="${a.id}">Aplazar</button>`,
          `<button type="button" class="btn-secondary btn-sm" data-pm-editar-accion="${a.id}">Editar</button>`);
      } else {
        botones.push(`<button type="button" class="btn-secondary btn-sm" data-pm-cerrar="${a.id}">Corregir</button>`,
          `<button type="button" class="btn-secondary btn-sm" data-pm-reabrir="${a.id}">Reabrir</button>`);
      }
    }
    if (this._puedeBorrar()) {
      botones.push(`<button type="button" class="btn-secondary btn-sm" data-pm-borrar-accion="${a.id}">Borrar</button>`);
    }
    const acciones = botones.filter(Boolean).join('');

    return `
    <tr>
      <td data-label="Acción"><div>
        <span class="pm-accion-nombre">${pmEscapeHtml(a.descripcion)}</span>
        ${a.responsable ? `<span class="pm-detalle">${pmEscapeHtml(a.responsable)}</span>` : ''}
      </div></td>
      <td data-label="Participantes y detalle"><div>${detalle ? `<span class="pm-detalle">${detalle}</span>` : '<span class="muted">—</span>'}</div></td>
      <td data-label="Fecha">${pmFecha(a.fecha_compromiso)}</td>
      <td data-label="Cerrada">${a.fecha_verificacion ? pmFecha(a.fecha_verificacion) : '<span class="muted">—</span>'}</td>
      <td data-label="Estado"><div>${tag}${motivoNoCuenta}${fotosEstado}</div></td>
      <td>${acciones ? `<div class="pm-botones">${acciones}</div>` : ''}</td>
    </tr>`;
  },

  _accionPorId(id) {
    for (const k of Object.keys(this._acciones || {})) {
      const f = (this._acciones[k] || []).find((a) => a.id === id);
      if (f) return f;
    }
    return null;
  },

  _click(e) {
    const btn = e.target.closest('button[data-pm-editar-plan], button[data-pm-nueva-accion],'
      + 'button[data-pm-borrar-plan], button[data-pm-cerrar], button[data-pm-reprogramar],'
      + 'button[data-pm-editar-accion], button[data-pm-reabrir], button[data-pm-borrar-accion],'
      + 'button[data-pm-fotos]');
    if (!btn) return;
    const d = btn.dataset;
    if (d.pmEditarPlan) return this._abrirPlan(d.pmEditarPlan);
    if (d.pmNuevaAccion) return this._abrirAccion(d.pmNuevaAccion, null);
    if (d.pmBorrarPlan) return this._borrarPlan(d.pmBorrarPlan);
    if (d.pmCerrar) return this._abrirCerrar(d.pmCerrar);
    if (d.pmReprogramar) return this._reprogramar(d.pmReprogramar);
    if (d.pmEditarAccion) {
      const a = this._accionPorId(d.pmEditarAccion);
      return a ? this._abrirAccion(a.plan_id, a) : undefined;
    }
    if (d.pmReabrir) return this._mover(d.pmReabrir, 'pendiente');
    if (d.pmBorrarAccion) return this._borrarAccion(d.pmBorrarAccion);
    if (d.pmFotos) return this._abrirFotos(d.pmFotos);
    return undefined;
  },

  _cerrarModal() {
    document.getElementById('modal-backdrop').classList.add('hidden');
    document.getElementById('modal-box').classList.remove('modal-wide');
  },

  // ---- Fotos de la actividad ----------------------------------------------
  // Las fotos viven en la galería del módulo Actividades (una sola copia):
  // aquí se ven y se suben sin salir del plan. La primera foto deja la
  // acción cumplida en la fecha de la actividad -- lo hace la base de datos,
  // no esta pantalla (sql/planes_actividades_fotos_2026-12-22.sql).
  async _abrirFotos(id, aviso = null, inicio = 0) {
    const a = this._accionPorId(id);
    if (!a || !a.actividad_id) return;
    const puede = this._puedeEditar();
    const fechaAct = a.actividad_fecha || a.fecha_compromiso;
    const futura = String(fechaAct) > pmHoyIso();
    const nFotos = Number(a.fotos) || 0;

    let estado;
    if (a.estado === 'cumplida' && a.cuenta_en_el_indicador) {
      estado = `Cumplida en plazo el ${pmFecha(a.fecha_verificacion)}: estas fotos son su evidencia.`;
    } else if (a.estado === 'cumplida') {
      estado = 'Cumplida, pero no cuenta para el indicador (se cerró después de su fecha).';
    } else if (a.estado === 'no_cumplida') {
      estado = 'Cerrada como no cumplida.';
    } else if (futura) {
      estado = `La actividad es el ${pmFecha(fechaAct)}. Las fotos que se suban desde ese día la dejan cumplida.`;
    } else if (nFotos) {
      // Pasa cuando alguien la reabrió a mano, o cuando las fotos se subieron
      // antes del día de la actividad: el cierre solo se revisa al subir o
      // quitar una foto. Decir "con la primera foto queda cumplida" aquí
      // sería falso, porque ya tiene fotos y sigue pendiente.
      estado = `Pendiente, aunque ya tiene ${nFotos === 1 ? 'una foto' : `${nFotos} fotos`}: se reabrió a mano, `
        + `o las fotos se subieron antes del ${pmFecha(fechaAct)}. Al subir o quitar una foto se cierra sola `
        + `como cumplida el ${pmFecha(fechaAct)}; también se puede cerrar con «Cerrar».`;
    } else {
      estado = `Pendiente: con la primera foto queda cumplida el ${pmFecha(fechaAct)}, que es la fecha de la actividad.`;
    }

    document.getElementById('modal-box').classList.add('modal-wide');
    document.getElementById('modal-body').innerHTML = `
      <div class="modal-header">
        <span class="modal-header-fecha">Fotos de la actividad</span>
      </div>
      <div class="modal-section">
        <p class="prose-p"><strong>${pmEscapeHtml(a.descripcion)}</strong> · ${pmFecha(fechaAct)}</p>
        ${a.observacion ? `<p class="empty-note">${pmEscapeHtml(a.observacion)}</p>` : ''}
        <p class="empty-note">${estado}</p>
        ${puede ? `
        <label class="file-picker" for="pm-fotos-input">
          <svg viewBox="0 0 20 20" fill="none"><path d="M3.5 14.5V5.5a1 1 0 011-1h11a1 1 0 011 1v9a1 1 0 01-1 1h-11a1 1 0 01-1-1z" stroke="currentColor" stroke-width="1.5"/><path d="M3.5 12.5l3.2-3a1 1 0 011.3 0l3 2.8M12 10.6l1.4-1.2a1 1 0 011.3 0l1.8 1.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12.6" cy="7.6" r="1.1" stroke="currentColor" stroke-width="1.3"/></svg>
          Agregar fotos
        </label>
        <input type="file" id="pm-fotos-input" accept="image/*" multiple class="hidden" />` : ''}
        <p id="pm-fotos-msg" class="form-msg${aviso ? ` ${aviso.tipo}` : ''}">${aviso ? pmEscapeHtml(aviso.texto) : ''}</p>
        <div id="pm-fotos-galeria" class="pm-fotos-carrusel"><p class="empty-note">Cargando las fotos…</p></div>
        <p class="empty-note">Son las mismas fotos de la actividad en el módulo Actividades.</p>
      </div>`;
    document.getElementById('modal-backdrop').classList.remove('hidden');

    const input = document.getElementById('pm-fotos-input');
    if (input) input.addEventListener('change', (e) => this._subirFotos(a, e));
    await this._pintarFotos(a, inicio);
  },

  // Quitar una foto lo permite la base a quien puede borrar en el módulo
  // Actividades (sql/actividades_fotos_2026-10-13.sql): admin, Gestión
  // Humana o el permiso "borrar" de Actividades. El botón sigue esa misma
  // regla, para no ofrecerle a nadie algo que la base le va a negar.
  _puedeQuitarFotos() {
    if (window.APP_ROLE === 'admin') return true;
    if (window.APP_GRUPO === 'GESTION HUMANA') return true;
    const p = (window.APP_PERMISOS_MODULOS || {}).actividades;
    return !!(p && p.borrar);
  },

  async _pintarFotos(a, inicio = 0) {
    const caja = document.getElementById('pm-fotos-galeria');
    if (!caja) return;
    try {
      const fotos = await DB.getFotosActividad(a.actividad_id);
      this._fotosAbiertas = fotos;
      const urls = fotos.length
        ? await DB.getSignedUrls('actividades-fotos', fotos.map((f) => f.storage_path))
        : {};
      // El modal pudo cerrarse, o abrirse con otra acción, mientras cargaba.
      if (!caja.isConnected) return;
      const fechaAct = a.actividad_fecha || a.fecha_compromiso;
      CarruselFotos.montar(caja, {
        fotos: fotos.map((f) => ({ id: f.id, url: urls[f.storage_path] || '', descripcion: f.descripcion || '' })),
        titulo: a.descripcion,
        inicio,
        onQuitar: this._puedeQuitarFotos() ? (foto, i) => this._quitarFoto(a, foto, i) : null,
        // Lo que le pasa a la acción, dicho antes de quitar: el disparador de
        // la base la cierra o la reabre según las fotos que queden.
        avisoQuitar: (foto, total) => {
          if (total === 1) {
            return a.estado === 'cumplida' && a.evidencia === 'Fotos de la actividad (módulo Actividades)'
              ? 'Es la única: la acción vuelve a quedar pendiente.'
              : 'Es la única foto de la actividad.';
          }
          if (a.estado === 'pendiente' && String(fechaAct) <= pmHoyIso()) {
            const quedan = total - 1;
            return `Con ${quedan === 1 ? 'la que queda' : `las ${quedan} que quedan`}, la acción queda cumplida el ${pmFecha(fechaAct)}.`;
          }
          return '';
        },
      });
    } catch (err) {
      caja.innerHTML = `<p class="empty-note">${pmEscapeHtml(pmMensajeFotos(err))}</p>`;
    }
  },

  // Quita la foto y vuelve a abrir el carrusel en la misma posición (la
  // siguiente foto ocupa su lugar). Se recargan los planes porque la base
  // pudo cerrar o reabrir la acción al quitarla, y el aviso dice cuál de las
  // dos pasó. Si falla, el error sube al carrusel, que lo muestra.
  async _quitarFoto(a, foto, i) {
    const antes = a.estado;
    Loading.show('Quitando la foto…');
    try {
      await DB.quitarFotoActividad(foto.id);
    } catch (err) {
      Loading.hide();
      throw new Error(pmMensajeFotos(err));
    }
    try {
      await this._load();
    } finally {
      Loading.hide();
    }
    const ahora = this._accionPorId(a.id);
    let texto = 'Foto quitada.';
    if (ahora && ahora.estado !== antes) {
      if (ahora.estado === 'cumplida') {
        texto = `Foto quitada. La acción quedó cumplida el ${pmFecha(ahora.fecha_verificacion)}, con las fotos que quedan como evidencia.`;
      } else if (ahora.estado === 'pendiente') {
        texto = 'Foto quitada. Era la única: la acción volvió a quedar pendiente.';
      }
    }
    await this._abrirFotos(a.id, { tipo: 'success', texto }, i);
  },

  async _subirFotos(a, e) {
    const archivos = [...(e.target.files || [])];
    e.target.value = '';
    if (!archivos.length) return;
    const base = (this._fotosAbiertas || []).length;
    let subidas = 0;
    let aviso;
    Loading.show(`Subiendo 1 de ${archivos.length}…`);
    try {
      // De a una, como en Actividades: si la quinta falla, las cuatro
      // anteriores quedan guardadas.
      for (const file of archivos) {
        Loading.setMessage(`Subiendo ${subidas + 1} de ${archivos.length}…`);
        await DB.subirFotoActividad({ actividadId: a.actividad_id, file, orden: base + subidas });
        subidas += 1;
      }
      aviso = { tipo: 'success', texto: `${subidas} foto(s) agregada(s).` };
    } catch (err) {
      aviso = {
        tipo: 'error',
        texto: subidas
          ? `Se subieron ${subidas} de ${archivos.length}. La siguiente falló: ${pmMensajeFotos(err)}`
          : pmMensajeFotos(err),
      };
    } finally {
      Loading.hide();
    }
    // La primera foto pudo cerrar la acción: se recarga el plan para que la
    // fila y el porcentaje del mes lo digan, y se vuelve a abrir la galería
    // en la primera de las fotos que se acaban de subir.
    await this._load();
    await this._abrirFotos(a.id, aviso, subidas ? base : 0);
  },

  _abrirPlan(id) {
    const p = id ? (this._planes || []).find((x) => x.id === id) : null;
    const mes = document.getElementById('pm-mes').value;
    // En el modal sí se ofrece el mes entrante: un plan se define antes de
    // que empiece el mes. En el filtro de arriba no, para no dejar siempre
    // un mes vacío a la vista.
    const hoy = new Date();
    const sig = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 1);
    const sigKey = `${sig.getFullYear()}-${String(sig.getMonth() + 1).padStart(2, '0')}`;
    const meses = [...new Set([sigKey,
      ...[...document.getElementById('pm-mes').options].map((o) => o.value)])]
      .sort().reverse();

    document.getElementById('modal-body').innerHTML = `
      <div class="modal-header">
        <span class="modal-header-fecha">${p ? 'Editar plan' : 'Nuevo plan de mejora'}</span>
      </div>
      <div class="modal-section">
        <form class="form" id="pm-plan-form">
          <label>Nombre del plan <span class="req-star">*</span>
            <input type="text" id="pm-p-nombre" value="${pmEscapeHtml(p ? p.nombre : '')}" required />
          </label>
          <label>Objetivo
            <textarea id="pm-p-objetivo" rows="2">${pmEscapeHtml(p ? (p.objetivo || '') : '')}</textarea>
          </label>
          <div class="form-row">
            <label>Indicador del plan
              <input type="text" id="pm-p-indicador" value="${pmEscapeHtml(p ? (p.indicador || '') : '')}"
                placeholder="Vacantes cubiertas / Vacantes solicitadas" />
            </label>
            <label>Meta
              <input type="text" id="pm-p-meta" value="${pmEscapeHtml(p ? (p.meta || '') : '')}" placeholder="100%" />
            </label>
          </div>
          <div class="form-row">
            <label>Responsable
              <input type="text" id="pm-p-responsable" value="${pmEscapeHtml(p ? (p.responsable || '') : '')}" />
            </label>
            <label>Mes
              <select id="pm-p-mes">
                ${meses.map((m) => `<option value="${m}"${(p ? String(p.mes).slice(0, 7) : mes) === m ? ' selected' : ''}>${pmEscapeHtml(pmMesLargo(m))}</option>`).join('')}
              </select>
            </label>
          </div>
          <label>De dónde sale
            <select id="pm-p-origen">
              <option value="mensual">Del plan mensual de Gerencia</option>
              <option value="evaluacion">De una evaluación de desempeño</option>
              <option value="disciplinario">De un proceso disciplinario</option>
              <option value="otro">Otro</option>
            </select>
          </label>
          <label>Observaciones
            <input type="text" id="pm-p-obs" value="${pmEscapeHtml(p ? (p.observaciones || '') : '')}" placeholder="Opcional" />
          </label>
          <div>
            <button type="submit">${p ? 'Guardar cambios' : 'Crear plan'}</button>
            <p id="pm-p-msg" class="form-msg"></p>
          </div>
        </form>
      </div>`;
    document.getElementById('modal-backdrop').classList.remove('hidden');
    if (p) document.getElementById('pm-p-origen').value = p.origen || 'mensual';

    document.getElementById('pm-plan-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const msg = document.getElementById('pm-p-msg');
      const nombre = document.getElementById('pm-p-nombre').value.trim();
      if (!nombre) {
        msg.textContent = 'El plan necesita un nombre.';
        msg.className = 'form-msg error';
        return;
      }
      Loading.show('Guardando…');
      try {
        await DB.guardarPlanMejora({
          id: p ? p.id : null,
          nombre,
          objetivo: document.getElementById('pm-p-objetivo').value.trim() || null,
          indicador: document.getElementById('pm-p-indicador').value.trim() || null,
          meta: document.getElementById('pm-p-meta').value.trim() || null,
          responsable: document.getElementById('pm-p-responsable').value.trim() || null,
          mes: `${document.getElementById('pm-p-mes').value}-01`,
          origen: document.getElementById('pm-p-origen').value,
          observaciones: document.getElementById('pm-p-obs').value.trim() || null,
        });
        this._cerrarModal();
        await this._load();
      } catch (err) {
        msg.textContent = this._error(err);
        msg.className = 'form-msg error';
      } finally {
        Loading.hide();
      }
    });
  },

  _abrirAccion(planId, a) {
    const plan = (this._planes || []).find((x) => x.id === planId);
    document.getElementById('modal-body').innerHTML = `
      <div class="modal-header">
        <span class="modal-header-fecha">${a ? 'Editar acción' : 'Nueva acción'}${plan ? ` — ${pmEscapeHtml(plan.nombre)}` : ''}</span>
      </div>
      <div class="modal-section">
        <form class="form" id="pm-accion-form">
          <label>Qué hay que hacer <span class="req-star">*</span>
            <input type="text" id="pm-a-desc" value="${pmEscapeHtml(a ? a.descripcion : '')}" required />
          </label>
          <div class="form-row">
            <label>Responsable
              <input type="text" id="pm-a-resp" value="${pmEscapeHtml(a ? (a.responsable || '') : '')}" />
            </label>
            <label>Fecha de compromiso <span class="req-star">*</span>
              <input type="date" id="pm-a-fecha" value="${pmEscapeHtml(a ? (a.fecha_compromiso || '') : '')}" required />
            </label>
          </div>
          <label>Observación
            <input type="text" id="pm-a-obs" value="${pmEscapeHtml(a ? (a.observacion || '') : '')}" placeholder="Opcional" />
          </label>
          ${a && a.actividad_id
            ? `<p class="empty-note">Se prueba con las fotos de la actividad «${pmEscapeHtml(a.actividad_nombre || a.descripcion)}» del módulo Actividades. Si corriges aquí el nombre o la fecha, la actividad se corrige igual.</p>`
            : `<label class="checkbox-label">
                 <input type="checkbox" id="pm-a-fotos" />
                 Se prueba con fotos: crea también la actividad en el módulo Actividades, para subirle las fotos
               </label>`}
          ${a && a.estado !== 'pendiente'
            ? '<p class="empty-note">La fecha de compromiso no se puede cambiar aquí porque la acción ya está cerrada: reábrela, o usa "Reprogramar" si se corrió el plazo.</p>'
            : ''}
          <div>
            <button type="submit">${a ? 'Guardar cambios' : 'Agregar acción'}</button>
            <p id="pm-a-msg" class="form-msg"></p>
          </div>
        </form>
      </div>`;
    document.getElementById('modal-backdrop').classList.remove('hidden');

    document.getElementById('pm-accion-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const msg = document.getElementById('pm-a-msg');
      const desc = document.getElementById('pm-a-desc').value.trim();
      const fecha = document.getElementById('pm-a-fecha').value;
      if (!desc || !fecha) {
        msg.textContent = 'La acción necesita qué hay que hacer y para cuándo.';
        msg.className = 'form-msg error';
        return;
      }
      Loading.show('Guardando…');
      try {
        await DB.guardarAccionPlan({
          id: a ? a.id : null,
          planId,
          descripcion: desc,
          responsable: document.getElementById('pm-a-resp').value.trim() || null,
          fechaCompromiso: fecha,
          observacion: document.getElementById('pm-a-obs').value.trim() || null,
          conFotos: !!(document.getElementById('pm-a-fotos') || {}).checked,
        });
        this._cerrarModal();
        await this._load();
      } catch (err) {
        msg.textContent = this._error(err);
        msg.className = 'form-msg error';
      } finally {
        Loading.hide();
      }
    });
  },

  _abrirCerrar(id) {
    const a = this._accionPorId(id);
    if (!a) return;
    const hoy = pmHoyIso();

    document.getElementById('modal-body').innerHTML = `
      <div class="modal-header">
        <span class="modal-header-fecha">Cerrar acción</span>
      </div>
      <div class="modal-section">
        <p class="prose-p">${pmEscapeHtml(a.descripcion)}</p>
        <p class="empty-note">Vencía el ${pmFecha(a.fecha_compromiso)}.
          Cerrarla después de esa fecha, o sin evidencia, la deja por fuera del indicador.</p>
        <form class="form" id="pm-cerrar-form">
          <label>Resultado
            <select id="pm-c-estado">
              <option value="cumplida">Se cumplió</option>
              <option value="no_cumplida">No se cumplió</option>
            </select>
          </label>
          <div class="form-row">
            <label>Fecha de verificación <span class="req-star">*</span>
              <input type="date" id="pm-c-fecha" value="${hoy}" max="${hoy}" required />
            </label>
          </div>
          <label>Evidencia <span class="req-star" id="pm-c-ev-req">*</span>
            <input type="text" id="pm-c-evidencia" value="${pmEscapeHtml(a.evidencia || '')}"
              placeholder="Acta firmada del 12/11, correo a coordinadores, contrato…" />
          </label>
          <label>Enlace a la evidencia
            <input type="url" id="pm-c-url" value="${pmEscapeHtml(a.evidencia_url || '')}" placeholder="Opcional" />
          </label>
          <label>Observación
            <input type="text" id="pm-c-obs" placeholder="Opcional" />
          </label>
          <div>
            <button type="submit">Cerrar la acción</button>
            <p id="pm-c-msg" class="form-msg"></p>
          </div>
        </form>
      </div>`;
    document.getElementById('modal-backdrop').classList.remove('hidden');

    const estadoSel = document.getElementById('pm-c-estado');
    // Si ya estaba cerrada, el modal abre con el resultado que tenía: esto
    // también es el "Corregir cierre".
    estadoSel.value = a.estado === 'no_cumplida' ? 'no_cumplida' : 'cumplida';

    // La evidencia solo es obligatoria para dar algo por cumplido: a un
    // incumplimiento no se le exige papel. Se esconde el asterisco, no se
    // reescribe la etiqueta -- reescribirla destruiría el campo de adentro.
    const req = document.getElementById('pm-c-ev-req');
    const sincronizar = () => {
      req.classList.toggle('hidden', estadoSel.value !== 'cumplida');
    };
    estadoSel.addEventListener('change', sincronizar);
    sincronizar();

    document.getElementById('pm-cerrar-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const msg = document.getElementById('pm-c-msg');
      const estado = estadoSel.value;
      const evidencia = document.getElementById('pm-c-evidencia').value.trim();
      if (estado === 'cumplida' && !evidencia) {
        msg.textContent = 'Para darla por cumplida hay que decir con qué evidencia.';
        msg.className = 'form-msg error';
        return;
      }
      Loading.show('Guardando…');
      try {
        await DB.cerrarAccionPlan({
          id,
          estado,
          fechaVerificacion: document.getElementById('pm-c-fecha').value || null,
          evidencia: evidencia || null,
          evidenciaUrl: document.getElementById('pm-c-url').value.trim() || null,
          observacion: document.getElementById('pm-c-obs').value.trim() || null,
        });
        this._cerrarModal();
        await this._load();
      } catch (err) {
        msg.textContent = this._error(err);
        msg.className = 'form-msg error';
      } finally {
        Loading.hide();
      }
    });
  },

  async _reprogramar(id) {
    const a = this._accionPorId(id);
    if (!a) return;
    const nueva = prompt(`Nueva fecha de compromiso (aaaa-mm-dd).\n\n`
      + `Hoy vence el ${a.fecha_compromiso}. Mover la fecha saca esta acción del mes `
      + `en el que vencía, así que la reprogramación queda contada.`);
    if (nueva === null) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nueva.trim())) {
      alert('La fecha va en formato aaaa-mm-dd.');
      return;
    }
    const motivo = prompt('¿Por qué se reprograma?');
    if (motivo === null) return;
    if (!motivo.trim()) {
      alert('Reprogramar exige decir por qué.');
      return;
    }
    Loading.show('Guardando…');
    try {
      await DB.reprogramarAccionPlan({ id, nuevaFecha: nueva.trim(), motivo: motivo.trim() });
      await this._load();
    } catch (err) {
      alert(this._error(err));
    } finally {
      Loading.hide();
    }
  },

  async _mover(id, estado) {
    Loading.show('Guardando…');
    try {
      await DB.cerrarAccionPlan({ id, estado });
      await this._load();
    } catch (err) {
      alert(this._error(err));
    } finally {
      Loading.hide();
    }
  },

  // ---- Borrar ---------------------------------------------------------------
  // Borrar no tiene vuelta atrás: kardex_plan_eliminar y kardex_accion_eliminar
  // hacen un DELETE y no queda copia en ninguna parte. El 23/12/2026 se borró
  // una acción ya cumplida con fotos y hubo que reconstruirla a mano. Por eso
  // la pregunta no es el confirm() del navegador: ese deja "Aceptar"
  // seleccionado (un Enter borra) y no dice qué se pierde. Esta abre con
  // "No, dejarla" seleccionado y cuenta qué pasa con el indicador y las fotos.
  _confirmarBorrado({ titulo, nombre, datos, consecuencias, botonSi, botonNo }) {
    return new Promise((resolve) => {
      const backdrop = document.getElementById('modal-backdrop');
      const cerrarX = document.getElementById('modal-close');
      document.getElementById('modal-box').classList.remove('modal-wide');
      document.getElementById('modal-body').innerHTML = `
        <div class="modal-header">
          <span class="modal-header-fecha" id="pm-borrar-titulo">${pmEscapeHtml(titulo)}</span>
        </div>
        <div class="modal-section">
          <p class="prose-p"><strong>${pmEscapeHtml(nombre)}</strong></p>
          ${datos ? `<p class="empty-note">${pmEscapeHtml(datos)}</p>` : ''}
          <ul class="pm-borrar-lista">${consecuencias.map((c) => `<li>${c}</li>`).join('')}</ul>
          <p class="pm-borrar-aviso">Borrar no se puede deshacer: el ERP no guarda copia de lo que se borra.</p>
          <div class="pm-borrar-botones">
            <button type="button" class="btn-secondary" id="pm-borrar-no">${pmEscapeHtml(botonNo)}</button>
            <button type="button" class="pm-btn-borrar" id="pm-borrar-si">${pmEscapeHtml(botonSi)}</button>
          </div>
        </div>`;

      // Cualquier salida que no sea el botón rojo es un "no": la X, el clic
      // fuera del cuadro y Escape. Los listeners se quitan al contestar para
      // no quedar pegados al modal compartido, que lo usan otras pantallas.
      let contestada = false;
      const contestar = (si) => {
        if (contestada) return;
        contestada = true;
        cerrarX.removeEventListener('click', alCerrar);
        backdrop.removeEventListener('click', alFondo);
        document.removeEventListener('keydown', alTecla, true);
        this._cerrarModal();
        resolve(si);
      };
      const alCerrar = () => contestar(false);
      const alFondo = (e) => { if (e.target === backdrop) contestar(false); };
      const alTecla = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); contestar(false); }
      };
      cerrarX.addEventListener('click', alCerrar);
      backdrop.addEventListener('click', alFondo);
      document.addEventListener('keydown', alTecla, true);
      document.getElementById('pm-borrar-no').addEventListener('click', () => contestar(false));
      document.getElementById('pm-borrar-si').addEventListener('click', () => contestar(true));

      backdrop.classList.remove('hidden');
      document.getElementById('pm-borrar-no').focus();
    });
  },

  async _borrarPlan(id) {
    const p = (this._planes || []).find((x) => x.id === id);
    if (!p) return;
    const acciones = this._acciones[id] || [];
    const n = acciones.length;
    const cumplidas = acciones.filter((a) => a.estado === 'cumplida').length;
    const conFotos = acciones.filter((a) => a.actividad_id && Number(a.fotos)).length;
    const consecuencias = [];
    if (n === 1) {
      consecuencias.push('Se borra también su <strong>única acción</strong>'
        + (cumplidas ? ', que está cumplida' : '')
        + ', y con ella lo que aportaba al indicador 5 en el mes en que vencía.');
    } else if (n) {
      consecuencias.push(`Se borran también sus <strong>${n} acciones</strong>`
        + (cumplidas === 1 ? ', una de ellas cumplida' : cumplidas ? `, ${cumplidas} de ellas cumplidas` : '')
        + ', y con ellas lo que aportaban al indicador 5 en los meses en que vencían.');
    } else {
      consecuencias.push('No tiene acciones: borrarlo no cambia el indicador 5.');
    }
    if (conFotos) {
      consecuencias.push('Las fotos no se borran: quedan en las actividades del módulo Actividades.');
    }
    const si = await this._confirmarBorrado({
      titulo: '¿Borrar este plan?',
      nombre: p.nombre,
      datos: `Plan de ${pmMesLargo(p.mes).toLowerCase()} · `
        + (n === 0 ? 'sin acciones' : n === 1 ? '1 acción' : `${n} acciones`),
      consecuencias,
      botonNo: 'No, dejarlo',
      botonSi: n === 0 ? 'Sí, borrar el plan'
        : n === 1 ? 'Sí, borrar el plan y su acción' : `Sí, borrar el plan y sus ${n} acciones`,
    });
    if (!si) return;
    Loading.show('Borrando…');
    try {
      await DB.eliminarPlanMejora(id);
      await this._load();
    } catch (err) {
      alert(this._error(err));
    } finally {
      Loading.hide();
    }
  },

  async _borrarAccion(id) {
    const a = this._accionPorId(id);
    if (!a) return;
    const plan = (this._planes || []).find((x) => x.id === a.plan_id);
    const mes = pmMesLargo(a.fecha_compromiso).toLowerCase();
    const nFotos = Number(a.fotos) || 0;
    const consecuencias = [];
    if (a.estado === 'cumplida' && a.cuenta_en_el_indicador) {
      consecuencias.push(`Está <strong>cumplida en plazo</strong>: el indicador 5 de ${mes} pierde ese cumplimiento.`);
    } else if (a.estado === 'cumplida') {
      consecuencias.push(`Está cumplida, pero no cuenta (fuera de plazo o sin evidencia): si se borra, el indicador 5 de ${mes} se ve mejor de lo que fue.`);
    } else if (a.estado === 'no_cumplida') {
      consecuencias.push(`Está cerrada como no cumplida: si se borra, el indicador 5 de ${mes} se ve mejor de lo que fue.`);
    } else {
      consecuencias.push(`Sale del indicador 5 de ${mes}. Si no se va a hacer, lo correcto es cerrarla como «No se cumplió»: así queda el registro.`);
    }
    if (a.actividad_id && nFotos) {
      consecuencias.push(nFotos === 1
        ? 'Su foto no se borra: queda en la actividad del módulo Actividades.'
        : `Sus ${nFotos} fotos no se borran: quedan en la actividad del módulo Actividades.`);
    }
    const estado = a.estado === 'cumplida' ? 'cumplida'
      : a.estado === 'no_cumplida' ? 'no cumplida' : 'pendiente';
    const si = await this._confirmarBorrado({
      titulo: '¿Borrar esta acción?',
      nombre: a.descripcion,
      datos: [plan ? `Plan «${plan.nombre}»` : '', `fecha ${pmFecha(a.fecha_compromiso)}`, estado]
        .filter(Boolean).join(' · '),
      consecuencias,
      botonNo: 'No, dejarla',
      botonSi: 'Sí, borrar la acción',
    });
    if (!si) return;
    Loading.show('Borrando…');
    try {
      await DB.eliminarAccionPlan(id);
      await this._load();
    } catch (err) {
      alert(this._error(err));
    } finally {
      Loading.hide();
    }
  },

  _error(err) {
    const t = String((err && err.message) || err || '');
    if (/42501|permiso/i.test(t)) return 'Tu cuenta no tiene permiso para esta acción.';
    if (/kardex_acciones_cumplida_completa/.test(t)) return 'Una acción cumplida necesita fecha de verificación y evidencia.';
    if (/kardex_acciones_reprogramada_con_motivo/.test(t)) return 'Reprogramar exige decir por qué.';
    if (/kardex_acciones_descripcion_no_vacia/.test(t)) return 'La acción necesita una descripción.';
    if (/kardex_planes_nombre_no_vacio/.test(t)) return 'El plan necesita un nombre.';
    return t.replace(/^.*?:\s*/, '') || 'No se pudo guardar.';
  },
});

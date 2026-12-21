// Link público para que un líder evalúe a su gente, sin usuario ni contraseña.
//
// El token identifica a la RONDA (tipo + periodo + caja del organigrama), no
// a una persona: ver el encabezado de sql/evaluacion_ronda_link_2026-12-12.sql.
// Por eso hay un primer paso en el que el líder dice su cédula; solo los
// titulares de esa caja pueden entrar.
//
// Cada evaluación se envía por separado y queda escrita de una vez. No hay
// borrador ni "guardar todo al final": con 300 personas por calificar, nadie
// termina de una sentada y un borrador en el navegador se perdería al primer
// cierre de pestaña.
//
// Nada de lo que se comprueba acá es la seguridad: el servidor vuelve a
// validar token, titular y que la persona sea de esa ronda.

const EvaluacionPublica = {
  _token: null,
  _areas: [],
  _cedula: null,
  _info: null,
  _gente: [],
  _actual: null,
  _puntajes: {},
  _enviando: false,

  async iniciar() {
    document.getElementById('ev-year').textContent = new Date().getFullYear();
    this._token = new URLSearchParams(window.location.search).get('t');

    if (!this._token) {
      return this._aviso('Link incompleto',
        'Este link no trae el código de la evaluación. Pídele a Gestión Humana que te lo reenvíe completo.');
    }

    let info;
    try {
      info = await DB.evalPublicaObtener(this._token);
    } catch (err) {
      return this._aviso('No pudimos abrir el formulario',
        'Revisa tu conexión e intenta de nuevo. Si sigue igual, avísale a Gestión Humana. (' + err.message + ')');
    }

    if (!info || !info.ok) {
      if (info && info.motivo === 'cerrada') {
        return this._aviso('Esta evaluación ya se cerró',
          'Gestión Humana cerró esta ronda y el formulario no recibe más calificaciones. '
          + 'Si te faltó alguien, avísale.');
      }
      if (info && info.motivo === 'vencida') {
        return this._aviso('Este link ya venció',
          'Los links de evaluación duran 15 días. Pídele a Gestión Humana que te envíe uno nuevo.');
      }
      return this._aviso('Este link no es válido',
        'Puede estar mal copiado. Revisa que lo hayas pegado completo, o pídele a Gestión Humana que te lo reenvíe.');
    }

    this._info = info;
    this._pintarRonda(info);
    this._mostrar('ev-paso-cedula');

    document.getElementById('ev-form-cedula').addEventListener('submit', (e) => {
      e.preventDefault();
      this._identificar();
    });
    document.getElementById('ev-no-soy').addEventListener('click', () => {
      this._cedula = null;
      document.getElementById('ev-cedula').value = '';
      this._mostrar('ev-paso-cedula');
    });
    document.getElementById('ev-volver').addEventListener('click', () => this._mostrar('ev-paso-lista'));
    document.getElementById('ev-form').addEventListener('submit', (e) => {
      e.preventDefault();
      this._guardar();
    });
  },

  _aviso(titulo, texto) {
    document.getElementById('ev-aviso-titulo').textContent = titulo;
    document.getElementById('ev-aviso-texto').textContent = texto;
    this._mostrar('ev-aviso');
  },

  _mostrar(id) {
    ['ev-cargando', 'ev-aviso', 'ev-paso-cedula', 'ev-paso-lista', 'ev-paso-form']
      .forEach((x) => document.getElementById(x).classList.toggle('hidden', x !== id));
  },

  _mesLargo(iso) {
    const m = /^(\d{4})-(\d{2})/.exec(String(iso || ''));
    if (!m) return '—';
    const meses = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio',
                   'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
    return `${meses[Number(m[2]) - 1]} de ${m[1]}`;
  },

  _pintarRonda(info) {
    const tipos = {
      mensual: 'Evaluación mensual',
      periodo_prueba: 'Evaluación de período de prueba',
      semestral: 'Evaluación semestral',
      satisfaccion: 'Encuesta de satisfacción',
    };
    const filas = [
      ['Tipo', tipos[info.tipo] || info.tipo],
      ['Período', this._mesLargo(info.periodo)],
      // Acá NO va el área. El link es del mes y sirve para todo el que evalúe:
      // anunciarle un área a alguien que todavía no se ha identificado se lee
      // al revés -- parece el área de quien va a ser evaluado -- y fue justo
      // eso lo que hizo creer que el sistema "no encontraba a la persona". El
      // área propia se muestra después, al identificarse.
    ].filter(([, v]) => v);
    document.getElementById('ev-sesion').innerHTML = filas
      .map(([k, v]) => `<div><dt>${this._esc(k)}</dt><dd>${this._esc(v)}</dd></div>`).join('');
  },

  async _identificar() {
    const campo = document.getElementById('ev-cedula');
    const msg = document.getElementById('ev-msg-cedula');
    const cedula = campo.value.trim();
    if (!cedula) return;

    const boton = document.getElementById('ev-buscar');
    boton.disabled = true;
    msg.className = 'form-msg';
    msg.textContent = 'Buscando…';

    let r;
    try {
      r = await DB.evalPublicaIdentificar(this._token, cedula);
    } catch (err) {
      boton.disabled = false;
      msg.className = 'form-msg error';
      msg.textContent = 'No pudimos consultar. Revisa tu conexión e intenta de nuevo.';
      return;
    }
    boton.disabled = false;

    if (!r || !r.ok) {
      if (r && r.motivo === 'ronda_no_valida') {
        return this._aviso('Esta evaluación ya no recibe calificaciones',
          'La ronda se cerró o el link venció mientras llenabas el formulario. Avísale a Gestión Humana.');
      }
      msg.className = 'form-msg error';
      // No se dice si la cédula existe en la empresa: solo si a esa cédula le
      // toca evaluar este mes, que es lo único que este link tiene que saber.
      msg.textContent = (r && r.motivo === 'no_autorizado')
        ? 'Con esa cédula no aparece nadie por evaluar este mes. Revisa que la hayas escrito bien; '
          + 'si está bien, avísale a Gestión Humana.'
        : 'Escribe tu número de cédula.';
      return;
    }

    msg.textContent = '';
    msg.className = 'form-msg hidden';
    this._cedula = cedula;
    this._gente = r.gente || [];
    this._areas = r.areas || [];
    // Con una sola área no se nombra: es obvia. Con varias sí, porque la lista
    // de abajo mezcla gente de todas y hay que saber de dónde sale cada quien.
    const deDonde = this._areas.length > 1
      ? ` · Evalúas en ${this._areas.length} áreas: ${this._areas.map((a) => a.nombre).join(', ')}`
      : '';
    document.getElementById('ev-yo').innerHTML =
      `<strong>${this._esc(r.nombre)}</strong>`
      + `<span>${this._esc((r.cargo || '') + deDonde)}</span>`;
    this._pintarLista();
    this._mostrar('ev-paso-lista');
  },

  _pintarLista() {
    const varias = (this._areas || []).length > 1;
    const hechas = this._gente.filter((g) => g.hecha).length;
    const total = this._gente.length;
    document.getElementById('ev-avance-relleno').style.width =
      total ? `${Math.round((hechas / total) * 100)}%` : '0';
    document.getElementById('ev-avance-texto').textContent =
      total === hechas
        ? `Listo: evaluaste a las ${total} personas.`
        : `Llevas ${hechas} de ${total}. Te faltan ${total - hechas}.`;

    document.getElementById('ev-lista').innerHTML = this._gente.map((g, i) => `
      <button type="button" class="ev-persona" data-ev-i="${i}">
        <span class="ev-persona-txt">
          <strong>${this._esc(g.nombre)}</strong>
          <span>${this._esc(g.cargo || '')} · ${this._esc(this._antiguedad(g))}`
      + `${varias && g.caja_nombre ? ' · ' + this._esc(g.caja_nombre) : ''}`
      + `${g.hecha ? ' · ' + this._esc(g.concepto || '') : ''}</span>
        </span>
        <span class="ev-persona-nota">${g.hecha ? this._esc(g.total) : '—'}</span>
      </button>`).join('');

    document.getElementById('ev-lista').querySelectorAll('[data-ev-i]').forEach((b) =>
      b.addEventListener('click', () => this._abrirPersona(Number(b.dataset.evI))));
  },

  // Texto plano: se usa en la lista y en la cabecera del formulario, que es
  // textContent. La calcula el servidor al cierre del mes evaluado.
  // Sin fecha de ingreso se dice qué falta: quien evalúa por link no tiene
  // cuenta en el ERP y no puede ir a cargarla, pero sí avisar a quien sí.
  _antiguedad(g) {
    if (!g) return '';
    if (!g.fecha_ingreso || !g.antiguedad) return 'sin fecha de ingreso';
    return `${g.antiguedad} en la empresa`;
  },

  _abrirPersona(i) {
    const g = this._gente[i];
    if (!g) return;
    this._actual = g;
    // Si ya estaba evaluada, se reabre con lo que tenía: corregir es
    // volver a enviarla, no empezar de cero.
    this._puntajes = Object.assign({}, g.puntajes || {});

    document.getElementById('ev-form-nombre').textContent = g.nombre;
    document.getElementById('ev-form-cargo').textContent =
      `${g.cargo || ''} · ${this._antiguedad(g)}`
      + (g.hecha ? ' · Ya la evaluaste, puedes corregirla' : '');
    document.getElementById('ev-fortalezas').value = g.fortalezas || '';
    document.getElementById('ev-por-mejorar').value = g.por_mejorar || '';
    document.getElementById('ev-observaciones').value = g.observaciones || '';
    const msg = document.getElementById('ev-msg-form');
    msg.textContent = '';
    msg.className = 'form-msg hidden';

    document.getElementById('ev-factores').innerHTML = (this._info.factores || []).map((f) => `
      <div class="ev-factor" data-ev-factor="${this._esc(f.codigo)}">
        <p class="ev-factor-nombre"><strong>${this._esc(f.nombre)}</strong><span>${this._esc(f.peso)}%</span></p>
        <div class="ev-escala">
          ${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-ev-p="${n}"
             aria-pressed="${String(this._puntajes[f.codigo]) === String(n)}">${n}</button>`).join('')}
        </div>
      </div>`).join('')
      + '<p class="ev-leyenda">1 = muy bajo · 3 = aceptable · 5 = excelente</p>';

    document.getElementById('ev-factores').querySelectorAll('[data-ev-factor]').forEach((div) => {
      const codigo = div.dataset.evFactor;
      div.querySelectorAll('[data-ev-p]').forEach((b) => b.addEventListener('click', () => {
        this._puntajes[codigo] = Number(b.dataset.evP);
        div.querySelectorAll('[data-ev-p]').forEach((o) =>
          o.setAttribute('aria-pressed', String(o === b)));
      }));
    });

    document.getElementById('ev-enviar').textContent =
      g.hecha ? 'Guardar la corrección' : 'Guardar la evaluación';
    this._mostrar('ev-paso-form');
    window.scrollTo(0, 0);
  },

  async _guardar() {
    if (this._enviando || !this._actual) return;
    const msg = document.getElementById('ev-msg-form');

    // Se comprueba acá para no gastar un viaje al servidor, pero el servidor
    // lo vuelve a comprobar: una evaluación a medias da un total que no es
    // comparable con las demás.
    const faltan = (this._info.factores || [])
      .filter((f) => this._puntajes[f.codigo] === undefined)
      .map((f) => f.nombre);
    if (faltan.length) {
      msg.className = 'form-msg error';
      msg.textContent = 'Te falta calificar: ' + faltan.join(', ') + '.';
      return;
    }

    this._enviando = true;
    const boton = document.getElementById('ev-enviar');
    const antes = boton.textContent;
    boton.disabled = true;
    msg.className = 'form-msg';
    msg.textContent = 'Guardando…';

    let r;
    try {
      r = await DB.evalPublicaCalificar(this._token, this._cedula, this._actual.employee_id,
        this._puntajes, {
          fortalezas: document.getElementById('ev-fortalezas').value,
          porMejorar: document.getElementById('ev-por-mejorar').value,
          observaciones: document.getElementById('ev-observaciones').value,
        });
    } catch (err) {
      this._enviando = false;
      boton.disabled = false;
      boton.textContent = antes;
      msg.className = 'form-msg error';
      msg.textContent = 'No se pudo guardar. Revisa tu conexión e intenta de nuevo.';
      return;
    }
    this._enviando = false;
    boton.disabled = false;
    boton.textContent = antes;

    if (!r || !r.ok) {
      if (r && r.motivo === 'ronda_no_valida') {
        return this._aviso('Esta evaluación ya no recibe calificaciones',
          'La ronda se cerró o el link venció mientras calificabas. Avísale a Gestión Humana.');
      }
      msg.className = 'form-msg error';
      msg.textContent = (r && r.motivo === 'no_es_de_tu_gente')
        ? 'Esa persona ya no está en tu lista. Vuelve atrás y abre la lista de nuevo.'
        : ((r && r.detalle) || 'No se pudo guardar la evaluación. Inténtalo de nuevo.');
      return;
    }

    // Se actualiza la lista en memoria con lo que el SERVIDOR calculó, no
    // con lo que creíamos: el total y el concepto los pone él.
    this._actual.hecha = true;
    this._actual.total = r.total;
    this._actual.concepto = r.concepto;
    this._actual.puntajes = Object.assign({}, this._puntajes);
    this._actual.fortalezas = document.getElementById('ev-fortalezas').value || null;
    this._actual.por_mejorar = document.getElementById('ev-por-mejorar').value || null;
    this._actual.observaciones = document.getElementById('ev-observaciones').value || null;

    this._pintarLista();
    this._mostrar('ev-paso-lista');
    window.scrollTo(0, 0);
  },

  _esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  },
};

document.addEventListener('DOMContentLoaded', () => EvaluacionPublica.iniciar());

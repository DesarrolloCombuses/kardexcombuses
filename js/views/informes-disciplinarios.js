// Informe técnico disciplinario -- formato FO-GH-06 de Gestión Humana.
//
// Antes se llenaba a mano en Word: se buscaba a la persona en otra parte, se
// copiaban nombre/cédula/área/cargo al encabezado y el archivo quedaba suelto
// en una carpeta. Acá se elige el empleado del buscador, esos cuatro datos
// salen de su ficha, la evidencia se adjunta en el mismo registro y el
// formato imprimible se genera desde la app.
//
// Ver sql/informes_disciplinarios_2026-09-29.sql.

// Sugerencias para "Tipo de novedad" -- el campo es de texto libre a
// propósito: en el Word también lo era, y no hay todavía una lista oficial de
// tipos. El datalist solo empuja a que se escriban igual entre informes (para
// que el filtro sirva), sin bloquear un caso que no esté previsto.
// El «tipo de novedad» del FO-GH-06 es una falta del Art. 108 del Reglamento
// Interno, no una categoría suelta. Antes era texto libre con diez sugerencias
// inventadas ('Incumplimiento de horario'...), que no coincidían con ningún
// numeral y obligaban a volver a decidir la falta al abrir el proceso.
//
// Se guarda con el mismo formato que usa el proceso disciplinario para su
// columna `falta`: «N. descripción». Así los dos módulos hablan igual y el
// número se puede leer de vuelta.
// Para buscar faltas: minúsculas y sin tildes, que nadie escribe «protección»
// con tilde en un buscador.
function disNormalizar(s) {
  return String(s || '').toLowerCase().normalize('NFD')
    .replace(/[̀-ͯ]/g, '').trim();
}

function disFaltaTexto(n) {
  const f = (window.CATALOGO_FALTAS || []).find((x) => x.n === Number(n));
  return f ? `${f.n}. ${f.d}` : '';
}

// Devuelve el número de falta de un texto guardado, o null si viene de antes
// del cambio (texto libre, que no empieza por un número del catálogo).
function disFaltaNumero(texto) {
  const m = /^\s*(\d{1,3})\s*\./.exec(String(texto || ''));
  if (!m) return null;
  const n = Number(m[1]);
  return (window.CATALOGO_FALTAS || []).some((x) => x.n === n) ? n : null;
}

const DIS_IMG_EXT = ['jpg', 'jpeg', 'png', 'gif', 'webp'];

function disFormatFecha(iso) {
  // Por componentes y no new Date(iso): Colombia es UTC-5 y una fecha ISO
  // suelta se interpreta como medianoche UTC, que acá es el día anterior.
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return '—';
  return new Date(y, m - 1, d).toLocaleDateString('es-CO');
}

// ---- Fechas con nombre ----------------------------------------------------
//
// Cada informe tiene CUATRO fechas y la lista solo enseñaba una ("Hechos"):
// los del biométrico se generan a las 7:00 del día SIGUIENTE a los hechos, el
// turno 2 empieza un día y termina al otro, y el que está por gestionar se
// confirma solo a los 3 días de registrado sin que ninguna pantalla dijera
// cuándo. Con una sola fecha sin rótulo, quien lee "22/12" en un informe que
// apareció el 23 no sabe si es el día del retardo, el del registro o un plazo.
// Ahora cada fecha va con su nombre y con el día de la semana.
//
// Todo se calcula con el día de Colombia, igual que la base
// ("at time zone 'America/Bogota'"): con toISOString(), a partir de las 7 de
// la noche ya era "mañana" en UTC.
const DIS_DIAS_CORTOS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const DIS_DIAS_LARGOS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const DIS_MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
  'septiembre', 'octubre', 'noviembre', 'diciembre'];

// AAAA-MM-DD del día de Colombia en que cae un instante (timestamptz).
function disDiaBogota(ts) {
  const d = ts instanceof Date ? ts : new Date(ts);
  if (!ts || Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d);
}

function disHoraBogota(ts) {
  const d = new Date(ts);
  if (!ts || Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: 'numeric', minute: '2-digit' });
}

function disFechaDe(iso) {
  const [y, m, d] = String(iso || '').slice(0, 10).split('-').map(Number);
  return y && m && d ? new Date(y, m - 1, d) : null;
}

function disIso(fecha) {
  return `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, '0')}-${String(fecha.getDate()).padStart(2, '0')}`;
}

function disSumarDias(iso, n) {
  const f = disFechaDe(iso);
  return f ? disIso(new Date(f.getFullYear(), f.getMonth(), f.getDate() + n)) : '';
}

function disDiasEntre(desde, hasta) {
  const a = disFechaDe(desde);
  const b = disFechaDe(hasta);
  return a && b ? Math.round((b - a) / 86400000) : null;
}

// "lun 22/12/2026"
function disFechaCorta(iso) {
  const f = disFechaDe(iso);
  return f ? `${DIS_DIAS_CORTOS[f.getDay()]} ${f.toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric' })}` : '—';
}

// "Lunes 22 de diciembre de 2026"
function disFechaLarga(iso) {
  const f = disFechaDe(iso);
  return f ? `${DIS_DIAS_LARGOS[f.getDay()]} ${f.getDate()} de ${DIS_MESES[f.getMonth()]} de ${f.getFullYear()}` : '—';
}

// "hoy", "ayer", "hace 5 días", "mañana", "en 3 días". Vacío si no hay fecha.
function disRelativo(iso, hoy) {
  const n = disDiasEntre(hoy, iso);
  if (n === null) return '';
  if (n === 0) return 'hoy';
  if (n === -1) return 'ayer';
  if (n === 1) return 'mañana';
  return n < 0 ? `hace ${-n} días` : `en ${n} días`;
}

// "3:00 p. m." de un "2026-12-22T15:00" del biométrico (hora local, sin zona).
function disHoraDeTexto(texto) {
  const m = /T(\d{2}):(\d{2})/.exec(String(texto || ''));
  if (!m) return '';
  return new Date(2000, 0, 1, Number(m[1]), Number(m[2]))
    .toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });
}

function disEsImagen(nombreOPath) {
  const ext = String(nombreOPath || '').split('.').pop().toLowerCase();
  return DIS_IMG_EXT.includes(ext);
}

// Las vistas no esconden los botones de escritura (ninguna del repo lo hace:
// quien manda es la RLS del servidor). Pero el error crudo de Postgres --
// "new row violates row-level security policy" -- no le dice nada a quien lo
// lee, así que acá se traduce al único motivo real por el que aparece.
function disMensajeError(err) {
  const texto = err?.message || '';
  if (/row-level security|violates row/i.test(texto)) {
    return 'Tu cuenta no tiene permiso para esta acción en Informes disciplinarios. Pídele a Gestión Humana que te lo habilite en Usuarios.';
  }
  return texto || 'Error desconocido.';
}

Router.register('informes-disciplinarios', {
  title: 'Informes disciplinarios',

  // null y no undefined: se manda tal cual como p_id del RPC, y undefined se
  // pierde al serializar el JSON en vez de llegar como "es nuevo".
  _editandoId: null,
  _editandoEmployeeId: null,

  async onEnter() {
    if (!this._bound) {
      document.getElementById('dis-form').addEventListener('submit', (e) => this._submit(e));
      document.getElementById('dis-archivos-input').addEventListener('change', () => this._sumarArchivosElegidos());
      document.getElementById('dis-cancelar-edicion').addEventListener('click', () => this._salirDeEdicion());
      this._f = this._filtroVacio();
      document.getElementById('dis-search').addEventListener('input', () => this._render());
      // Un solo oyente para todos los botones de filtro: se repintan en cada
      // _render() (cambian los números), así que no se les puede colgar uno
      // a cada uno.
      document.getElementById('dis-filtros').addEventListener('click', (e) => {
        const chip = e.target.closest('.dis-chip');
        if (chip && !chip.disabled) this._elegirChip(chip.dataset.grupo, chip.dataset.valor);
      });
      // Escribir una fecha a mano es un rango propio: apaga el botón de fecha.
      ['dis-filtro-desde', 'dis-filtro-hasta'].forEach((id) => {
        document.getElementById(id).addEventListener('change', () => {
          this._f.desde = document.getElementById('dis-filtro-desde').value;
          this._f.hasta = document.getElementById('dis-filtro-hasta').value;
          this._f.fecha = (this._f.desde || this._f.hasta) ? 'rango' : '';
          this._render();
        });
      });
      document.querySelectorAll('[data-dis-card]').forEach((card) => {
        card.addEventListener('click', () => this._filtrarDesdeTarjeta(card.dataset.disCard));
        card.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            this._filtrarDesdeTarjeta(card.dataset.disCard);
          }
        });
      });
      document.getElementById('dis-filtros-limpiar').addEventListener('click', () => this._limpiarFiltros());
      this._setupComboboxFalta();
      this._bound = true;
    }
    await this._load();
    await this._atenderEnlaceProfundo();
  },

  // ---- Entrar desde la ficha de la persona ------------------------------
  //
  // Quien va a registrarle un informe a alguien llega buscando a la PERSONA,
  // no el módulo. Desde la ficha de Empleados (sección Disciplinario) se
  // llega acá con la persona ya puesta (?cedula=…) o con un informe suyo
  // abierto (?ver=…). El router parte el hash en el "?" (ver js/router.js),
  // así que la vista se monta normal.
  async _atenderEnlaceProfundo() {
    const hash = location.hash;
    const ver = /[?&]ver=([^&]+)/.exec(hash);
    const cedula = /[?&]cedula=([^&]+)/.exec(hash);
    if (!ver && !cedula) return;
    // Se limpia el hash ANTES de actuar, para que volver a esta pantalla
    // después no reabra sola la misma ficha. Cambiar el hash a la misma
    // vista no la vuelve a montar: el router corta cuando current ya es esta.
    location.hash = '#/informes-disciplinarios';

    if (ver) {
      const id = decodeURIComponent(ver[1]);
      const informe = (this._informes || []).find((x) => x.id === id);
      if (informe) this._verDetalle(informe);
      return;
    }
    this._preseleccionarEmpleado(decodeURIComponent(cedula[1]));
  },

  // Pone a la persona en el buscador del formulario y lo abre. El formulario
  // vive dentro de un <details> cerrado: dejar la persona puesta en un
  // formulario invisible es lo mismo que no haberla puesto.
  _preseleccionarEmpleado(cedula) {
    const detalle = document.getElementById('dis-registrar-detalle');
    if (detalle) detalle.open = true;
    // El formulario se vacía ANTES de llenarlo. Es el mismo DOM que quedó de
    // la última vez: si no se limpia y la cédula nueva no se puede resolver,
    // el campo se queda con la persona ANTERIOR mientras el mensaje habla de
    // otra -- y así se le registra un informe a quien no era. Llegar por este
    // enlace es siempre un informe NUEVO, así que vaciar es lo correcto.
    this._salirDeEdicion();
    const search = document.getElementById('dis-empleado-input');
    const hidden = document.getElementById('dis-empleado-id');
    const msg = document.getElementById('dis-msg');
    // El buscador solo lista empleados ACTIVOS (ver _load). A un retirado no
    // se le puede armar el informe acá, y hay que decirlo: dejar el campo
    // vacío sin explicación se lee como que el enlace no sirvió.
    const empleado = (this._empleados || []).find((e) => e.cedula === cedula);
    if (!empleado) {
      if (msg) {
        msg.className = 'form-msg error';
        msg.textContent = 'Esa persona no aparece entre los empleados activos, '
          + 'así que no se le puede registrar un informe nuevo. Si ya está '
          + 'retirada, el informe de los hechos debió quedar registrado antes '
          + 'de la salida.';
      }
      return;
    }
    hidden.value = empleado.id;
    search.value = `${empleado.nombre} — CC ${empleado.cedula}`;
    this._pintarDatosEmpleado(empleado);
    if (detalle) detalle.scrollIntoView({ behavior: 'smooth', block: 'start' });
  },

  async _load() {
    const [informes, empleados] = await Promise.all([
      DB.getInformesDisciplinarios(),
      DB.getEmployees({ onlyActive: true }),
    ]);
    this._informes = informes;
    this._empleados = empleados;
    // Los procesos son otro módulo con otro permiso, igual que los informes
    // lo son para aquel (ver _load de js/views/procesos-disciplinarios.js).
    // Se traen solo para saber CUÁL informe ya abrió proceso: un informe sin
    // proceso es trabajo pendiente, y hasta ahora esta pantalla no lo sabía
    // -- de los 471 procesos migrados no había uno enlazado a su informe.
    // Si esta cuenta no los puede leer, la pantalla funciona igual y no
    // afirma nada sobre procesos.
    try {
      this._procesos = await DB.getProcesosDisciplinarios();
    } catch {
      this._procesos = null;
    }
    this._setupCombobox();
    this._pintarStats();
    this._prellenarQuienRecibe();
    this._render();
  },

  // El nombre de quien recibe el informe casi siempre es quien lo está
  // registrando -- se propone, pero se deja editable (a veces lo recibe el
  // jefe directo y no quien digita).
  async _prellenarQuienRecibe() {
    const input = document.getElementById('dis-recibe-nombre');
    if (input.value.trim() || input.dataset.prellenado) return;
    try {
      const nombre = await DB.getMyDisplayName();
      this._miNombre = nombre || null;
      if (nombre && !input.value.trim()) {
        input.value = nombre;
        input.dataset.prellenado = '1';
      }
    } catch {
      // Sin nombre de sesión el campo se queda vacío: es opcional.
    }
  },

  // ---- Buscador de empleado ---------------------------------------------

  _setupCombobox() {
    const search = document.getElementById('dis-empleado-input');
    const hidden = document.getElementById('dis-empleado-id');
    const list = document.getElementById('dis-empleado-list');
    const MAX_RESULTADOS = 40;

    const renderLista = (query) => {
      const q = query.trim().toLowerCase();
      const matches = q
        ? this._empleados.filter((e) => e.nombre.toLowerCase().includes(q) || (e.cedula || '').includes(q))
        : this._empleados;
      if (matches.length === 0) {
        list.innerHTML = '<li class="combobox-empty">Sin resultados.</li>';
      } else {
        const visibles = matches.slice(0, MAX_RESULTADOS);
        list.innerHTML = visibles
          .map((e) => `<li data-id="${e.id}">${escapeHtml(e.nombre)} <span class="combobox-cedula">· CC ${escapeHtml(e.cedula)}</span></li>`)
          .join('');
        if (matches.length > visibles.length) {
          list.innerHTML += `<li class="combobox-empty">Y ${matches.length - visibles.length} más… sigue escribiendo para acotar.</li>`;
        }
      }
      list.classList.remove('hidden');
    };

    if (search.dataset.comboboxBound) return;
    search.dataset.comboboxBound = '1';

    search.addEventListener('focus', () => { search.select(); renderLista(search.value); });
    search.addEventListener('input', () => {
      hidden.value = '';
      this._pintarDatosEmpleado(null);
      renderLista(search.value);
    });
    search.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const primero = list.querySelector('li[data-id]');
      if (primero) primero.click();
    });
    search.addEventListener('blur', () => setTimeout(() => list.classList.add('hidden'), 150));
    list.addEventListener('click', (e) => {
      const li = e.target.closest('li[data-id]');
      if (!li) return;
      const empleado = this._empleados.find((emp) => emp.id === li.dataset.id);
      if (!empleado) return;
      hidden.value = empleado.id;
      search.value = `${empleado.nombre} — CC ${empleado.cedula}`;
      list.classList.add('hidden');
      this._pintarDatosEmpleado(empleado);
    });
  },

  // El punto 1 del formato (Datos del caso) no se digita: se muestra tal como
  // está en la ficha, para que quien llena el informe vea con qué datos va a
  // quedar el documento antes de guardarlo.
  _pintarDatosEmpleado(empleado) {
    const caja = document.getElementById('dis-datos-empleado');
    if (!empleado) {
      caja.classList.add('hidden');
      caja.innerHTML = '';
      return;
    }
    const falta = [];
    if (!empleado.area) falta.push('área');
    if (!empleado.cargo) falta.push('cargo');
    caja.innerHTML = `
      <div class="detalle-facts">
        <div class="detalle-fact"><div class="detalle-fact-value">${escapeHtml(empleado.nombre)}</div><div class="detalle-fact-label">Nombre</div></div>
        <div class="detalle-fact"><div class="detalle-fact-value">${escapeHtml(empleado.cedula)}</div><div class="detalle-fact-label">Cédula</div></div>
        <div class="detalle-fact"><div class="detalle-fact-value">${escapeHtml(empleado.area || '—')}</div><div class="detalle-fact-label">Área</div></div>
        <div class="detalle-fact"><div class="detalle-fact-value">${escapeHtml(empleado.cargo || '—')}</div><div class="detalle-fact-label">Cargo</div></div>
      </div>
      ${falta.length
        ? `<p class="form-msg error" style="margin:0.4rem 0 0">A esta persona le falta ${falta.join(' y ')} en su ficha de Empleados — el informe va a salir con ese espacio vacío. Complétalo allá antes de imprimirlo.</p>`
        : ''}
    `;
    caja.classList.remove('hidden');
  },

  // ---- KPIs y filtros ---------------------------------------------------

  _pintarStats() {
    const informes = this._informes || [];
    // El mes de Colombia: con toISOString() el último día del mes, desde las
    // 7 de la noche, "este mes" ya era el siguiente y la tarjeta daba 0.
    const mesActual = this._hoy().slice(0, 7);
    const porEmpleado = new Map();
    informes.forEach((i) => porEmpleado.set(i.employee_id, (porEmpleado.get(i.employee_id) || 0) + 1));

    document.getElementById('dis-stat-total').textContent = informes.length;
    document.getElementById('dis-stat-mes').textContent =
      informes.filter((i) => (i.fecha_hechos || '').slice(0, 7) === mesActual).length;
    document.getElementById('dis-stat-empleados').textContent = porEmpleado.size;
    document.getElementById('dis-stat-reincidentes').textContent =
      [...porEmpleado.values()].filter((n) => n >= 2).length;
    document.getElementById('dis-stat-pendientes').textContent =
      informes.filter((i) => !i.revisado_en).length;
  },

  // ---- Buscador de falta del Art. 108 -----------------------------------

  // Son 122 faltas y muchas pasan de 200 caracteres. En un select nativo eso
  // se corta a mitad de frase y no hay forma de buscar: hay que bajar por la
  // lista entera leyendo trozos. Aquí se busca por número o por palabras
  // («velocidad», «uniforme», «recaudo»), sin que estorben las tildes, y la
  // falta elegida se enseña ENTERA debajo.
  _setupComboboxFalta() {
    const search = document.getElementById('dis-tipo-input');
    const hidden = document.getElementById('dis-tipo');
    const list = document.getElementById('dis-tipo-list');
    const MAX_RESULTADOS = 30;

    const renderLista = (query) => {
      const q = disNormalizar(query);
      const faltas = window.CATALOGO_FALTAS || [];
      // Las palabras sueltas se exigen TODAS, en cualquier orden: «exceso
      // velocidad» tiene que encontrar la falta aunque diga «superando los
      // límites de velocidad».
      const palabras = q.split(/\s+/).filter(Boolean);
      const heno = (f) => disNormalizar(`${f.n}. ${f.d}`);
      let matches = palabras.length
        ? faltas.filter((f) => palabras.every((p) => heno(f).includes(p)))
        : faltas;

      // Si exigiendo TODAS las palabras no sale nada, se buscan las que
      // tengan alguna, las que más primero. Quien busca escribe la frase que
      // usa a diario («exceso de velocidad») y el Reglamento dice otra
      // («superando los límites de velocidad»): exigirlas todas deja la
      // lista en blanco y parece que la falta no existe.
      let aproximado = false;
      if (!matches.length && palabras.length > 1) {
        matches = faltas
          .map((f) => ({ f, puntos: palabras.filter((p) => heno(f).includes(p)).length }))
          .filter((x) => x.puntos > 0)
          .sort((a, b) => b.puntos - a.puntos || a.f.n - b.f.n)
          .map((x) => x.f);
        aproximado = matches.length > 0;
      }

      if (!matches.length) {
        list.innerHTML = '<li class="combobox-empty">Ninguna falta del Art. 108 dice eso. Prueba con otra palabra.</li>';
      } else {
        if (aproximado) {
          list.innerHTML = '<li class="combobox-empty">Ninguna falta las dice todas. Estas dicen alguna:</li>';
        } else {
          list.innerHTML = '';
        }
        const visibles = matches.slice(0, MAX_RESULTADOS);
        list.innerHTML += visibles
          .map((f) => `<li data-falta="${f.n}"><span class="dis-falta-n">${f.n}</span>${escapeHtml(f.d)}`
            + `<span class="dis-falta-sancion">1.ª vez: ${escapeHtml(f.s[0] || '—')}</span></li>`)
          .join('');
        if (matches.length > visibles.length) {
          list.innerHTML += `<li class="combobox-empty">Y ${matches.length - visibles.length} más… sigue escribiendo para acotar.</li>`;
        }
      }
      list.classList.remove('hidden');
    };

    if (search.dataset.comboboxBound) return;
    search.dataset.comboboxBound = '1';

    search.addEventListener('focus', () => { search.select(); renderLista(search.value); });
    search.addEventListener('input', () => {
      // Mientras se escribe no hay falta elegida: si no se vuelve a escoger,
      // el informe se guarda sin tipo antes que con uno que nadie confirmó.
      hidden.value = '';
      this._tipoLibre = null;
      this._pintarFaltaElegida(null);
      renderLista(search.value);
    });
    search.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const primero = list.querySelector('li[data-falta]');
      if (primero) primero.click();
    });
    search.addEventListener('blur', () => setTimeout(() => list.classList.add('hidden'), 150));
    list.addEventListener('click', (e) => {
      const li = e.target.closest('li[data-falta]');
      if (!li) return;
      hidden.value = li.dataset.falta;
      this._tipoLibre = null;
      search.value = '';
      list.classList.add('hidden');
      this._pintarFaltaElegida(Number(li.dataset.falta));
    });
  },

  // La falta elegida, con su número, su texto completo y la escala de
  // sanciones. Lo segundo importa: quien llena el informe está decidiendo de
  // hecho a qué escala queda expuesta la persona, y hasta ahora eso solo se
  // veía al abrir el proceso disciplinario.
  _pintarFaltaElegida(n) {
    const caja = document.getElementById('dis-tipo-elegida');
    const buscador = document.getElementById('dis-tipo-input');
    if (!n && !this._tipoLibre) {
      caja.classList.add('hidden');
      caja.innerHTML = '';
      buscador.classList.remove('hidden');
      return;
    }

    if (this._tipoLibre) {
      caja.innerHTML = `<div class="dis-falta-cuerpo">
          <p class="dis-falta-texto">${escapeHtml(this._tipoLibre)}</p>
          <p class="dis-falta-aviso">Registrado antes de que el campo fuera el catálogo del Reglamento.
            Se conserva tal cual; si eliges una falta, la reemplaza.</p>
        </div>
        <button type="button" class="btn-secondary" id="dis-falta-cambiar">Cambiar</button>`;
      caja.classList.remove('hidden');
      buscador.classList.add('hidden');
      document.getElementById('dis-falta-cambiar').addEventListener('click', () => this._limpiarFalta());
      return;
    }

    const f = (window.CATALOGO_FALTAS || []).find((x) => x.n === Number(n));
    if (!f) { caja.classList.add('hidden'); caja.innerHTML = ''; return; }
    const escala = ['1.ª vez', '2.ª vez', '3.ª vez', '4.ª vez']
      .map((et, i) => (f.s[i] ? `<li><span>${et}</span>${escapeHtml(f.s[i])}</li>` : ''))
      .join('');
    caja.innerHTML = `<div class="dis-falta-cuerpo">
        <p class="dis-falta-texto"><span class="dis-falta-n">${f.n}</span>${escapeHtml(f.d)}</p>
        <ul class="dis-falta-escala">${escala}</ul>
      </div>
      <button type="button" class="btn-secondary" id="dis-falta-cambiar">Cambiar</button>`;
    caja.classList.remove('hidden');
    buscador.classList.add('hidden');
    document.getElementById('dis-falta-cambiar').addEventListener('click', () => this._limpiarFalta());
  },

  _limpiarFalta() {
    document.getElementById('dis-tipo').value = '';
    this._tipoLibre = null;
    this._pintarFaltaElegida(null);
    const buscador = document.getElementById('dis-tipo-input');
    buscador.value = '';
    buscador.focus();
  },

  // Deja el buscador en la falta que tenga el informe.
  //
  // Los informes anteriores al cambio traen texto libre ('INCUMPLIMIENTO DE
  // HORARIO'), que no es ninguna falta del catálogo. Si se ignorara, al
  // guardar se borraría un dato que alguien escribió. Por eso se conserva
  // aparte y se enseña marcado, hasta que alguien elija una falta de verdad.
  _ponerTipo(texto) {
    document.getElementById('dis-tipo').value = '';
    document.getElementById('dis-tipo-input').value = '';
    this._tipoLibre = null;

    const n = disFaltaNumero(texto);
    if (n) {
      document.getElementById('dis-tipo').value = String(n);
      this._pintarFaltaElegida(n);
      return;
    }
    if (texto && String(texto).trim()) {
      this._tipoLibre = String(texto).trim();
      document.getElementById('dis-tipo').value = 'texto-libre';
      this._pintarFaltaElegida(null);
      return;
    }
    this._pintarFaltaElegida(null);
  },

  // Lo que se va a guardar en tipo_novedad: la falta elegida con su número, o
  // el texto viejo intacto si el informe venía de antes y no se tocó.
  _tipoElegido() {
    const v = document.getElementById('dis-tipo').value;
    if (v === 'texto-libre') return this._tipoLibre || null;
    return disFaltaTexto(v) || null;
  },

  // ---- Filtros a la vista -----------------------------------------------
  //
  // Antes eran cuatro selectores y dos casillas de fecha en una fila: para
  // saber qué había que mirar había que abrir cada selector. Ahora cada filtro
  // es una fila de botones con el número de informes que quedan si se elige,
  // así que la pantalla dice de entrada dónde está el trabajo ("Por gestionar
  // 31", "Ayer 8") y un botón en 0 se apaga en vez de llevar a una lista vacía.
  //
  // Un botón por grupo (fecha, revisión, origen, biométrico, personas, tipo):
  // dentro de un grupo se elige uno, y los grupos se suman entre sí. El número
  // de cada botón cuenta con los OTROS grupos ya aplicados -- si ya se eligió
  // "Ayer", "Sin revisar" dice cuántos sin revisar hay de ayer, no del año.

  _filtroVacio() {
    return { fecha: '', desde: '', hasta: '', revision: '', origen: '', gestion: '', personas: '', tipo: '' };
  },

  // El día de hoy en Colombia. `_hoyFijo` existe solo para las pruebas.
  _hoy() {
    return this._hoyFijo || disDiaBogota(new Date());
  },

  // Los botones de fecha, con el rango exacto que cubre cada uno. Hoy y Ayer
  // llevan la fecha escrita: "Ayer" a secas, leído en un informe que llegó
  // de madrugada, es justo la duda que esto quiere quitar.
  _chipsFecha() {
    const hoy = this._hoy();
    const ayer = disSumarDias(hoy, -1);
    const primeroMes = `${hoy.slice(0, 7)}-01`;
    // El mes entero, no hasta hoy: así el botón da lo mismo que la tarjeta
    // «Este mes», que cuenta por el mes de los hechos.
    const finMes = disSumarDias(`${disSumarDias(primeroMes, 31).slice(0, 7)}-01`, -1);
    const ultimoAnterior = disSumarDias(primeroMes, -1);
    const primeroAnterior = `${ultimoAnterior.slice(0, 7)}-01`;
    const nombreMes = (iso) => {
      const n = DIS_MESES[Number(iso.slice(5, 7)) - 1];
      return n.charAt(0).toUpperCase() + n.slice(1);
    };
    const corta = (iso) => disFechaCorta(iso).replace(/\/\d{4}$/, '');
    return [
      { v: 'hoy', label: `Hoy, ${corta(hoy)}`, desde: hoy, hasta: hoy },
      { v: 'ayer', label: `Ayer, ${corta(ayer)}`, desde: ayer, hasta: ayer },
      { v: '7d', label: 'Últimos 7 días', desde: disSumarDias(hoy, -6), hasta: hoy },
      { v: 'mes', label: nombreMes(hoy), desde: primeroMes, hasta: finMes },
      { v: 'mes_ant', label: nombreMes(primeroAnterior), desde: primeroAnterior, hasta: ultimoAnterior },
    ];
  },

  _rangoFecha(f) {
    if (f.fecha === 'rango') return { desde: f.desde || '', hasta: f.hasta || '' };
    const c = this._chipsFecha().find((x) => x.v === f.fecha);
    return c ? { desde: c.desde, hasta: c.hasta } : { desde: '', hasta: '' };
  },

  // Si el informe pasa UN grupo de filtros.
  _pasaGrupo(i, grupo, f) {
    switch (grupo) {
      case 'fecha': {
        const r = this._rangoFecha(f);
        const d = i.fecha_hechos || '';
        return (!r.desde || d >= r.desde) && (!r.hasta || d <= r.hasta);
      }
      case 'revision':
        if (f.revision === 'pendientes') return !i.revisado_en;
        if (f.revision === 'revisados') return !!i.revisado_en;
        return true;
      case 'origen':
        if (f.origen === 'auto') return i.origen === 'biometrico';
        if (f.origen === 'manual') return i.origen !== 'biometrico';
        return true;
      case 'gestion':
        return !f.gestion || (i.origen === 'biometrico' && i.gestion_estado === f.gestion);
      case 'personas':
        return f.personas !== 'reincidentes' || (this._conteo.get(i.employee_id) || 0) >= 2;
      case 'tipo':
        return !f.tipo || i.tipo_novedad === f.tipo;
      case 'q': {
        const q = (f.q || '').trim().toLowerCase();
        return !q
          || (i.empleado_nombre || '').toLowerCase().includes(q)
          || (i.empleado_cedula || '').includes(q)
          || (i.tipo_novedad || '').toLowerCase().includes(q);
      }
      default:
        return true;
    }
  },

  _GRUPOS: ['q', 'fecha', 'revision', 'origen', 'gestion', 'personas', 'tipo'],

  // Si pasa todos los grupos menos `salvo` (para contar los botones de ese
  // grupo con los demás ya aplicados).
  _pasa(i, f, salvo = null) {
    return this._GRUPOS.every((g) => g === salvo || this._pasaGrupo(i, g, f));
  },

  _elegirChip(grupo, valor) {
    // Tocar el botón que ya está puesto lo quita: es lo que se espera de un
    // botón encendido, y ahorra ir a buscar "Todos".
    const nuevo = this._f[grupo] === valor ? '' : valor;
    this._f[grupo] = nuevo;
    if (grupo === 'fecha') {
      // El rango del botón se escribe en las casillas: así se ve qué días
      // cubre "Últimos 7 días" sin tener que adivinarlo.
      const r = this._rangoFecha(this._f);
      this._f.desde = r.desde;
      this._f.hasta = r.hasta;
      document.getElementById('dis-filtro-desde').value = r.desde;
      document.getElementById('dis-filtro-hasta').value = r.hasta;
    }
    this._render();
  },

  // Las tarjetas de arriba son atajos a su filtro. Tocar la que ya está
  // encendida la apaga; "Informes registrados" limpia todo.
  _filtrarDesdeTarjeta(cual) {
    if (cual === 'todos') {
      this._limpiarFiltros();
    } else if (cual === 'mes') {
      this._elegirChip('fecha', 'mes');
    } else if (cual === 'reincidentes') {
      this._elegirChip('personas', 'reincidentes');
    } else if (cual === 'pendientes') {
      this._elegirChip('revision', 'pendientes');
    }
    const destino = document.getElementById('dis-filtros');
    if (destino && destino.scrollIntoView) {
      const quieto = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      destino.scrollIntoView({ behavior: quieto ? 'auto' : 'smooth', block: 'start' });
    }
  },

  _limpiarFiltros() {
    this._f = this._filtroVacio();
    document.getElementById('dis-search').value = '';
    document.getElementById('dis-filtro-desde').value = '';
    document.getElementById('dis-filtro-hasta').value = '';
    this._render();
  },

  // "1. Retardo injustificado en el inicio de labores" -> "1 · Retardo
  // injustificado en el inicio de labores". El texto entero va en el title:
  // hay faltas de 200 caracteres y el botón las corta con puntos suspensivos.
  _tipoCorto(t) {
    return String(t || '').replace(/^\s*(\d{1,3})\.\s*/, '$1 · ');
  },

  _pintarFiltros(f, informes) {
    const chip = (grupo, valor, label, n, titulo = '') => {
      const activo = (f[grupo] || '') === valor;
      // Un botón en 0 se apaga, salvo que esté puesto: hay que poder quitarlo.
      const apagado = !activo && valor !== '' && n === 0;
      return `<button type="button" class="dis-chip${activo ? ' activo' : ''}" data-grupo="${grupo}"`
        + ` data-valor="${escapeHtml(valor)}" aria-pressed="${activo}"${apagado ? ' disabled' : ''}`
        + `${titulo ? ` title="${escapeHtml(titulo)}"` : ''}>`
        + `<span class="dis-chip-txt">${escapeHtml(label)}</span>`
        + `<span class="dis-chip-n">${n}</span></button>`;
    };
    const grupo = (g, opciones, todos = 'Todos') => {
      const base = informes.filter((i) => this._pasa(i, f, g));
      const contar = (v) => base.filter((i) => this._pasaGrupo(i, g, { ...f, [g]: v })).length;
      return chip(g, '', todos, base.length)
        + opciones.map((o) => chip(g, o.v, o.label, contar(o.v), o.titulo)).join('');
    };

    const fechas = this._chipsFecha().map((c) => ({
      ...c,
      titulo: c.desde === c.hasta
        ? `Hechos del ${disFechaLarga(c.desde)}`
        : `Hechos del ${disFechaCorta(c.desde)} al ${disFechaCorta(c.hasta)}`,
    }));
    document.getElementById('dis-chips-fecha').innerHTML = grupo('fecha', fechas, 'Todas');
    document.getElementById('dis-chips-revision').innerHTML = grupo('revision', [
      { v: 'pendientes', label: 'Sin revisar' },
      { v: 'revisados', label: 'Revisados' },
    ]);
    document.getElementById('dis-chips-origen').innerHTML = grupo('origen', [
      { v: 'auto', label: 'Del biométrico', titulo: 'Los generó solo el biométrico de asistencia' },
      { v: 'manual', label: 'Registrados a mano' },
    ]);
    document.getElementById('dis-chips-gestion').innerHTML = grupo('gestion', [
      { v: 'pendiente', label: 'Por gestionar', titulo: 'Nadie los ha confirmado ni justificado en el biométrico' },
      { v: 'confirmado', label: 'Confirmados', titulo: 'Cuentan para el proceso por acumulación (incluye los que se confirmaron solos)' },
      { v: 'justificado', label: 'Justificados', titulo: 'No cuentan' },
    ]);
    // Sin informes del biométrico el grupo no tiene nada que filtrar.
    const hayAuto = informes.some((i) => i.origen === 'biometrico');
    document.getElementById('dis-chips-gestion').closest('.dis-filtro-grupo').classList.toggle('hidden', !hayAuto);
    document.getElementById('dis-chips-personas').innerHTML = grupo('personas', [
      { v: 'reincidentes', label: 'Con 2 o más informes' },
    ], 'Todas');

    // Los tipos salen de lo registrado, no del catálogo entero: no tiene
    // sentido ofrecer 122 faltas cuando se usan unas pocas. Los más usados
    // primero.
    const porTipo = new Map();
    informes.forEach((i) => {
      if (i.tipo_novedad) porTipo.set(i.tipo_novedad, (porTipo.get(i.tipo_novedad) || 0) + 1);
    });
    const tipos = [...porTipo.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([t]) => ({ v: t, label: this._tipoCorto(t), titulo: t }));
    document.getElementById('dis-chips-tipo').innerHTML = grupo('tipo', tipos);

    // Las casillas de fecha muestran el rango que está aplicado, venga de un
    // botón o escrito a mano.
    const r = this._rangoFecha(f);
    document.getElementById('dis-filtro-desde').value = r.desde;
    document.getElementById('dis-filtro-hasta').value = r.hasta;

    // Las tarjetas encendidas cuando su filtro es el que está puesto.
    const enc = {
      todos: this._GRUPOS.every((g) => g === 'q' ? !(f.q || '').trim() : !f[g]),
      mes: f.fecha === 'mes',
      reincidentes: f.personas === 'reincidentes',
      pendientes: f.revision === 'pendientes',
    };
    document.querySelectorAll('[data-dis-card]').forEach((card) => {
      const on = !!enc[card.dataset.disCard];
      card.classList.toggle('activa', on);
      card.setAttribute('aria-pressed', String(on));
    });
  },

  // La línea encima de la lista: cuántos se ven y POR QUÉ, en palabras.
  _resumenFiltros(f) {
    const partes = [];
    const r = this._rangoFecha(f);
    if (r.desde && r.desde === r.hasta) {
      const rel = disRelativo(r.desde, this._hoy());
      partes.push(`hechos del ${disFechaCorta(r.desde)}${rel ? ` (${rel})` : ''}`);
    } else if (r.desde && r.hasta) {
      partes.push(`hechos del ${disFechaCorta(r.desde)} al ${disFechaCorta(r.hasta)}`);
    } else if (r.desde) {
      partes.push(`hechos desde el ${disFechaCorta(r.desde)}`);
    } else if (r.hasta) {
      partes.push(`hechos hasta el ${disFechaCorta(r.hasta)}`);
    }
    if (f.revision) partes.push(f.revision === 'pendientes' ? 'sin revisar' : 'revisados');
    if (f.origen) partes.push(f.origen === 'auto' ? 'del biométrico' : 'registrados a mano');
    if (f.gestion) partes.push({ pendiente: 'por gestionar en el biométrico', confirmado: 'confirmados', justificado: 'justificados' }[f.gestion]);
    if (f.personas) partes.push('de personas con 2 o más informes');
    if (f.tipo) partes.push(`falta ${this._tipoCorto(f.tipo)}`);
    if ((f.q || '').trim()) partes.push(`que contienen «${f.q.trim()}»`);
    return partes;
  },

  _render() {
    if (!this._f) this._f = this._filtroVacio();
    const f = { ...this._f, q: document.getElementById('dis-search').value };
    const informes = this._informes || [];

    // Cuántos informes lleva cada persona -- se muestra en la fila porque es
    // el dato que hace que valga la pena tener esto en el sistema y no en
    // archivos de Word sueltos.
    this._conteo = new Map();
    informes.forEach((i) => this._conteo.set(i.employee_id, (this._conteo.get(i.employee_id) || 0) + 1));

    this._pintarFiltros(f, informes);
    const filtrados = informes.filter((i) => this._pasa(i, f));

    const total = informes.length;
    const partes = this._resumenFiltros(f);
    document.getElementById('dis-contador').innerHTML = partes.length
      ? `Mostrando <strong>${filtrados.length}</strong> de ${total} informe(s): ${escapeHtml(partes.join(' · '))}.`
      : `${total} informe(s). Usa los filtros para acotar la lista.`;

    const lista = document.getElementById('dis-lista');
    if (filtrados.length === 0) {
      lista.innerHTML = total === 0
        ? '<p class="empty-note">Todavía no hay informes registrados.</p>'
        : '<p class="empty-note">Ningún informe cumple estos filtros. Quita alguno o toca «Limpiar filtros».</p>';
      return;
    }

    // Lo que falta por revisar va arriba, sin importar la fecha: esta
    // pantalla existe para atender lo que llegó, no para consultar historia.
    // Dentro de cada bloque, separado por el DÍA DE LOS HECHOS, del más
    // reciente al más viejo, con el día escrito entero.
    const hoy = this._hoy();
    const bloques = [
      { titulo: 'Por revisar', items: filtrados.filter((i) => !i.revisado_en) },
      { titulo: 'Revisados', items: filtrados.filter((i) => i.revisado_en) },
    ].filter((b) => b.items.length);

    lista.innerHTML = bloques.map((b) => {
      const orden = b.items.slice().sort((x, y) =>
        String(y.fecha_hechos || '').localeCompare(String(x.fecha_hechos || ''))
        || String(y.created_at || '').localeCompare(String(x.created_at || '')));
      const porDia = new Map();
      orden.forEach((i) => {
        const k = String(i.fecha_hechos || '').slice(0, 10);
        if (!porDia.has(k)) porDia.set(k, []);
        porDia.get(k).push(i);
      });
      const dias = [...porDia.entries()].map(([dia, items]) => {
        const rel = disRelativo(dia, hoy);
        return `
          <div class="dis-dia">
            <span class="dis-dia-fecha">Hechos del ${escapeHtml(disFechaLarga(dia))}</span>
            ${rel ? `<span class="dis-dia-rel">${escapeHtml(rel)}</span>` : ''}
            <span class="dis-dia-n">${items.length} ${items.length === 1 ? 'informe' : 'informes'}</span>
          </div>
          ${items.map((i) => this._filaHtml(i, hoy)).join('')}`;
      }).join('');
      return `
        <h3 class="dis-bloque">${b.titulo} <span class="dis-bloque-n">${b.items.length}</span></h3>
        ${dias}`;
    }).join('');

    lista.querySelectorAll('[data-detalle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const informe = this._informes.find((x) => x.id === btn.dataset.detalle);
        if (informe) this._verDetalle(informe);
      });
    });
  },

  // Las fechas del informe, cada una con su nombre.
  _fechasHtml(i, hoy) {
    const fecha = (etiqueta, texto, clase = '', titulo = '') => `<span class="dis-fecha${clase ? ` ${clase}` : ''}"`
      + `${titulo ? ` title="${escapeHtml(titulo)}"` : ''}><span class="dis-fecha-et">${etiqueta}</span> `
      + `<span class="dis-fecha-v">${texto}</span></span>`;
    const out = [];
    const d = i.origen_datos || {};

    // 1. Los hechos, con el turno cuando lo trae el biométrico. Si el turno
    //    termina al otro día se dice cuál, que es lo que confunde del turno 2.
    const rel = disRelativo(i.fecha_hechos, hoy);
    let hechos = `${escapeHtml(disFechaCorta(i.fecha_hechos))}${rel ? ` <span class="dis-rel">(${escapeHtml(rel)})</span>` : ''}`;
    const ini = disHoraDeTexto(d.prog_entrada);
    if (ini) {
      const fin = disHoraDeTexto(d.prog_salida);
      const diaFin = String(d.prog_salida || '').slice(0, 10);
      const otroDia = diaFin && diaFin !== String(d.prog_entrada || '').slice(0, 10);
      hechos += ` · turno de ${escapeHtml(ini)}${fin ? ` a ${escapeHtml(fin)}${otroDia
        ? ` del ${escapeHtml(disFechaCorta(diaFin).replace(/\/\d{4}$/, ''))}` : ''}` : ''}`;
    }
    out.push(fecha('Hechos', hechos));

    // 2. Cuándo entró al sistema. El del biométrico se genera solo, al día
    //    siguiente: "Generado" y no "Registrado", para que nadie lo lea como
    //    el día de la falta.
    const reg = disDiaBogota(i.created_at);
    if (reg) {
      out.push(fecha(i.origen === 'biometrico' ? 'Generado' : 'Registrado',
        escapeHtml(disFechaCorta(reg)), '', `${disFechaLarga(reg)}, ${disHoraBogota(i.created_at)}`));
    }

    // 3. El plazo que corre: el día en que se confirma solo si nadie lo
    //    gestiona en el biométrico. Es la misma cuenta de la base
    //    (kardex_informes_auto_confirmar_vencidos): el día de Colombia del
    //    registro -- o de la última gestión, si lo reabrieron -- más 3. La
    //    base no toca los que ya cuentan en un proceso, y aquí tampoco.
    if (i.origen === 'biometrico' && i.gestion_estado === 'pendiente'
        && !i.proceso_id && !this._procesoDelInforme(i)) {
      const desde = disDiaBogota(i.gestion_en || i.created_at);
      if (desde) {
        const plazo = disSumarDias(desde, 3);
        const falta = disDiasEntre(hoy, plazo);
        const cuando = falta <= 0 ? 'hoy' : disRelativo(plazo, hoy);
        out.push(fecha('Se confirma solo', falta <= 0
          ? `<strong>hoy</strong> si nadie lo gestiona`
          : `el ${escapeHtml(disFechaCorta(plazo))} <span class="dis-rel">(${escapeHtml(cuando)})</span>`,
        'dis-fecha-plazo', 'Si en el biométrico nadie lo confirma ni lo justifica antes, se confirma solo y cuenta'));
      }
    }

    // 4. Cuándo se revisó.
    if (i.revisado_en) {
      out.push(fecha('Revisado', escapeHtml(disFechaCorta(disDiaBogota(i.revisado_en)))));
    }
    return `<div class="dis-fechas">${out.join('')}</div>`;
  },

  _filaHtml(i, hoy) {
    const n = this._conteo.get(i.employee_id) || 1;
    const adjuntos = (i.archivos || []).length;
    const meta = [
      i.lugar_hechos ? escapeHtml(i.lugar_hechos) : null,
      adjuntos ? `${adjuntos} archivo(s)` : null,
    ].filter(Boolean).join(' · ');
    return `
        <div class="person-row dis-row">
          <span class="person-avatar">${this._iniciales(i.empleado_nombre)}</span>
          <div class="person-info">
            <div class="person-name">${escapeHtml(i.empleado_nombre)} — ${escapeHtml(i.tipo_novedad || 'Sin tipo')}</div>
            ${this._fechasHtml(i, hoy)}
            ${meta ? `<div class="person-meta"><span>${meta}</span></div>` : ''}
          </div>
          ${n >= 2 ? `<span class="tag pendiente">${n} informes</span>` : ''}
          ${i.origen === 'biometrico' ? '<span class="tag automatico" title="Lo generó el biométrico de asistencia">Automático</span>' : ''}
          ${i.origen === 'biometrico' ? this._tagGestion(i) : ''}
          ${this._procesoDelInforme(i) ? '<span class="tag completo">Con proceso</span>' : ''}
          <span class="tag ${i.revisado_en ? 'completo' : 'descartado'}">${i.revisado_en ? 'Revisado' : 'Sin revisar'}</span>
          <button type="button" class="btn-secondary" data-detalle="${i.id}">Ver detalle</button>
        </div>`;
  },

  _iniciales(nombre) {
    const partes = (nombre || '').trim().split(/\s+/);
    return ((partes[0]?.[0] || '') + (partes[1]?.[0] || '')).toUpperCase();
  },

  // El proceso que nació de este informe, si lo hay. Devuelve undefined
  // cuando no hay ninguno y null cuando no se sabe (esta cuenta no puede
  // leer los procesos): son dos cosas distintas y la pantalla dice cada una
  // con sus palabras.
  //
  // Los del biométrico pueden contar en un proceso que NO apunta a ellos:
  // el que el sistema abre al acumular 3 confirmados apunta (informe_id) al
  // del último hecho, y los demás lo llevan en proceso_id.
  _procesoDelInforme(informe) {
    if (!this._procesos) return null;
    return this._procesos.find((p) => p.informe_id === informe.id
      || (informe.proceso_id && p.id === informe.proceso_id));
  },

  // Cómo va el informe del biométrico en su gestión, que se hace en el
  // biométrico (Administración o cada base en CombuAsigna), no aquí.
  _GESTION: {
    pendiente: { tag: 'pendiente', label: 'Por gestionar en el biométrico' },
    confirmado: { tag: 'descartado', label: 'Confirmado' },
    justificado: { tag: 'completo', label: 'Justificado' },
  },

  // Quien firma la confirmación automática a los 3 días
  // (kardex_informes_auto_confirmar_vencidos).
  _QUIEN_AUTO: 'biometrico.automatico@kardex.local',

  _tagGestion(informe) {
    const g = this._GESTION[informe.gestion_estado];
    if (!g) return '';
    if (informe.gestion_estado === 'confirmado' && informe.gestion_por_email === this._QUIEN_AUTO) {
      return `<span class="tag ${g.tag}" title="Nadie lo gestionó en el biométrico en 3 días">Confirmado solo</span>`;
    }
    const titulo = informe.gestion_estado === 'justificado' && informe.gestion_nota
      ? ` title="${escapeHtml(informe.gestion_nota)}"` : '';
    return `<span class="tag ${g.tag}"${titulo}>${g.label}</span>`;
  },

  // ---- Detalle ----------------------------------------------------------

  // Informe que generó solo el biométrico de asistencia (ver
  // sql/informes_auto_biometrico_2026-12-17.sql). Lo que tiene que verificar
  // quien revisa se dice AQUÍ, en pantalla, y no en "observaciones": ese
  // campo se imprime en el FO-GH-06 que firma el trabajador, y una
  // instrucción interna no tiene nada que hacer en ese papel.
  //
  // Desde el 2026-12-17 estos informes se GESTIONAN en el biométrico
  // (sql/informes_auto_gestion_2026-12-17.sql): la base o Administración lo
  // confirma (cuenta) o lo justifica (no cuenta), y al tercero confirmado en
  // 30 días el sistema abre solo el proceso disciplinario.
  _avisoAutomaticoHtml(informe) {
    if (informe.origen !== 'biometrico') return '';
    const d = informe.origen_datos || {};
    const cuando = informe.gestion_en ? ` el ${new Date(informe.gestion_en).toLocaleString('es-CO')}` : '';
    const quien = informe.gestion_por_email ? ` por ${informe.gestion_por_email}` : '';
    const puntos = [];
    if (informe.gestion_estado === 'confirmado' && informe.gestion_por_email === this._QUIEN_AUTO) {
      puntos.push(`Se confirmó solo${cuando}: nadie lo confirmó ni lo justificó en el biométrico en 3 días. `
        + 'Queda en el historial y cuenta para el proceso por acumulación (3 confirmados en 30 días). '
        + 'Revíselo: si no procedía, que lo reabran y lo justifiquen en el biométrico.');
    } else if (informe.gestion_estado === 'confirmado') {
      puntos.push(`Confirmado en el biométrico${quien}${cuando}: queda en el historial y cuenta `
        + 'para el proceso por acumulación (3 confirmados en 30 días).');
    } else if (informe.gestion_estado === 'justificado') {
      puntos.push(`Justificado en el biométrico${quien}${cuando}: no cuenta. `
        + `Motivo: ${informe.gestion_nota || 'sin escribir'}.`);
    } else {
      puntos.push('Lo confirma o lo justifica la base o Administración en el biométrico '
        + '(Administración > Informes disciplinarios, o CombuAsigna > Mi base). Con 3 confirmados '
        + 'en 30 días el sistema abre solo el proceso disciplinario, con esos informes como hechos y pruebas. '
        + 'Si en 3 días nadie lo confirma ni lo justifica, se confirma solo.');
    }
    if (d.tipo === 'sin_entrada' && Array.isArray(d.marcas) && d.marcas.length === 0) {
      puntos.push('No tiene ninguna marca alrededor del turno. Si no se presentó a laborar, '
        + 'la falta es la 4 (inasistencia) y no la 119: corrija el tipo de novedad antes '
        + 'de abrir el proceso.');
    }
    if (d.subtipo === 'cierre_declarado' && /falla/i.test(d.cierre_motivo || '')) {
      puntos.push('Al cerrar el turno se declaró una falla de la aplicación o del equipo: '
        + 'verifíquela antes de abrir el proceso.');
    }
    puntos.push('Si no procede, que lo justifiquen en el biométrico (queda el motivo escrito). '
      + 'Borrarlo también sirve -- el sistema no lo vuelve a crear --, pero se pierde el rastro.');
    return `
      <div class="dis-aviso-auto">
        <strong>Generado automáticamente por el biométrico de asistencia</strong>
        <ul>${puntos.map((p) => `<li>${escapeHtml(p)}</li>`).join('')}</ul>
      </div>`;
  },

  _verDetalle(informe) {
    const archivos = informe.archivos || [];
    document.getElementById('modal-body').innerHTML = `
      <div class="detalle-header">
        <span class="person-avatar detalle-avatar">${this._iniciales(informe.empleado_nombre)}</span>
        <div class="detalle-header-info">
          <div class="detalle-nombre">${escapeHtml(informe.empleado_nombre)}</div>
          <div class="detalle-sub">CC ${escapeHtml(informe.empleado_cedula)} · ${escapeHtml(informe.empleado_cargo || 'Sin cargo')} · ${escapeHtml(informe.empleado_area || 'Sin área')}</div>
        </div>
      </div>

      ${this._avisoAutomaticoHtml(informe)}

      <div class="detalle-facts">
        <div class="detalle-fact"><div class="detalle-fact-value">${escapeHtml(informe.tipo_novedad || '—')}</div><div class="detalle-fact-label">Tipo de novedad</div></div>
        <div class="detalle-fact"><div class="detalle-fact-value">${disFormatFecha(informe.fecha_hechos)}</div><div class="detalle-fact-label">Fecha de los hechos</div></div>
        <div class="detalle-fact"><div class="detalle-fact-value">${disFormatFecha(informe.fecha_entrega)}</div><div class="detalle-fact-label">Fecha de entrega</div></div>
        <div class="detalle-fact"><div class="detalle-fact-value">${escapeHtml(informe.lugar_hechos || '—')}</div><div class="detalle-fact-label">Lugar</div></div>
      </div>

      <div class="modal-section">
        <h3 class="modal-section-title">Descripción de los hechos</h3>
        <p class="prose-p" style="white-space:pre-wrap">${escapeHtml(informe.descripcion_hechos)}</p>
      </div>

      <div class="modal-section">
        <h3 class="modal-section-title">Evidencia</h3>
        ${informe.evidencia ? `<p class="prose-p" style="white-space:pre-wrap">${escapeHtml(informe.evidencia)}</p>` : '<p class="muted">Sin descripción de evidencia.</p>'}
        ${archivos.length
          ? `<div class="detalle-list" id="dis-archivos-detalle">${archivos.map((a) => `
              <div class="detalle-list-item">
                <span class="lc-item-texto">${escapeHtml(a.archivo_nombre || a.archivo_url)}</span>
                <button type="button" class="btn-secondary" data-archivo="${a.archivo_url}" data-nombre="${escapeHtml(a.archivo_nombre || '')}">Ver</button>
              </div>`).join('')}</div>`
          : '<p class="muted">Sin archivos adjuntos.</p>'}

        <label class="file-picker" for="dis-sumar-input" style="margin-top:0.6rem">
          <svg viewBox="0 0 20 20" fill="none"><path d="M3.5 14.5V5.5a1 1 0 011-1h11a1 1 0 011 1v9a1 1 0 01-1 1h-11a1 1 0 01-1-1z" stroke="currentColor" stroke-width="1.5"/><path d="M10 7.5v5M7.5 10h5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
          Agregar más fotos
        </label>
        <input type="file" id="dis-sumar-input" accept=".pdf,image/*" multiple class="hidden" />
        <p id="dis-sumar-msg" class="form-msg"></p>
      </div>

      ${informe.observaciones
        ? `<div class="modal-section"><h3 class="modal-section-title">Observaciones y/o compromisos</h3><p class="prose-p" style="white-space:pre-wrap">${escapeHtml(informe.observaciones)}</p></div>`
        : ''}

      <div class="modal-section">
        <h3 class="modal-section-title">Firmas</h3>
        <p class="prose-p">Recibe: ${escapeHtml(informe.recibe_nombre || '—')}${informe.recibe_cargo ? ` (${escapeHtml(informe.recibe_cargo)})` : ''}</p>
        <p class="muted">Registrado por ${escapeHtml(informe.creado_por_nombre || informe.creado_por_email)} el ${new Date(informe.created_at).toLocaleString('es-CO')}.</p>
      </div>

      <div class="modal-section">
        <h3 class="modal-section-title">Revisión</h3>
        ${informe.revisado_en
          ? `<p class="prose-p">Revisado por ${escapeHtml(informe.revisado_por_nombre || informe.revisado_por_email || 'alguien')} el ${new Date(informe.revisado_en).toLocaleString('es-CO')}.</p>`
          : '<p class="prose-p">Este informe todavía no se ha revisado.</p>'}
        <button type="button" class="btn-secondary" id="dis-revisar">
          ${informe.revisado_en ? 'Devolver a sin revisar' : 'Marcar como revisado'}
        </button>
        <p class="muted">Revisar es el visto bueno del papel: apaga el contador de pendientes, pero no abre el proceso disciplinario ni manda el informe a ninguna parte. El proceso se abre aquí abajo.</p>
        <p id="dis-revisar-msg" class="form-msg"></p>
      </div>

      <div class="modal-section">
        <h3 class="modal-section-title">Proceso disciplinario</h3>
        ${this._bloqueProcesoHtml(informe)}
      </div>

      <div class="modal-section">
        <h3 class="modal-section-title">Acciones</h3>
        <div style="display:flex; gap:0.6rem; flex-wrap:wrap; align-items:center">
          <button type="button" id="dis-generar">Generar formato FO-GH-06</button>
          <button type="button" class="btn-secondary" id="dis-editar">Editar</button>
          <button type="button" class="btn-secondary" id="dis-borrar" style="color:var(--danger-text)">Eliminar</button>
        </div>
        <p id="dis-detalle-msg" class="form-msg"></p>
      </div>
    `;
    document.getElementById('modal-box').classList.add('modal-wide');
    document.getElementById('modal-backdrop').classList.remove('hidden');

    const irAlProceso = document.getElementById('dis-ir-proceso');
    if (irAlProceso) {
      irAlProceso.addEventListener('click', () => {
        // El modal se cierra antes de cambiar el hash: la otra vista se
        // montaría debajo de esta ficha abierta.
        document.getElementById('modal-backdrop').classList.add('hidden');
        document.getElementById('modal-box').classList.remove('modal-wide');
        location.hash = `#/procesos-disciplinarios?${irAlProceso.dataset.query}`;
      });
    }

    document.getElementById('dis-revisar').addEventListener('click', () => this._marcarRevisado(informe));
    document.getElementById('dis-generar').addEventListener('click', () => this._generarDocumento(informe));
    document.getElementById('dis-editar').addEventListener('click', () => this._editar(informe));
    document.getElementById('dis-borrar').addEventListener('click', () => this._borrar(informe));
    document.querySelectorAll('#dis-archivos-detalle [data-archivo]').forEach((btn) => {
      btn.addEventListener('click', () => this._verArchivo(btn.dataset.archivo, btn.dataset.nombre));
    });
    document.getElementById('dis-sumar-input')
      .addEventListener('change', (e) => this._sumarEvidencia(informe, e));
  },

  // Hacia adelante: el informe es el papel con el que se abre el proceso, y
  // el formato aprobado lo cita como prueba a) de la citación. Hasta ahora
  // de este lado no había un solo enlace: tocaba salir, entrar al otro
  // módulo, buscar otra vez a la persona y volver a elegir la misma falta.
  _bloqueProcesoHtml(informe) {
    const proceso = this._procesoDelInforme(informe);
    if (proceso === null) {
      return '<p class="muted">Tu cuenta no tiene el módulo de procesos disciplinarios, '
        + 'así que acá no se puede decir si este informe ya abrió uno.</p>';
    }
    if (proceso) {
      const acumulado = proceso.informe_id !== informe.id;
      return `
        <p class="prose-p">${acumulado
          ? 'Este informe cuenta en el proceso disciplinario que el sistema abrió al acumular informes del biométrico'
          : 'Este informe ya abrió un proceso disciplinario'}${proceso.fecha_citacion ? `, citado para el ${disFormatFecha(proceso.fecha_citacion)}` : ''}.</p>
        <button type="button" class="btn-secondary" id="dis-ir-proceso" data-query="ver=${encodeURIComponent(proceso.id)}">Abrir el proceso</button>`;
    }
    if (informe.origen === 'biometrico') {
      return `
      <p class="prose-p">Todavía no cuenta en ningún proceso disciplinario.</p>
      <p class="muted">Los informes del biométrico no abren proceso uno por uno: el sistema lo abre solo cuando la persona llega a 3 confirmados en 30 días. Si este caso merece proceso propio, se puede abrir aquí; entonces ya no cuenta para la acumulación.</p>
      <button type="button" class="btn-secondary" id="dis-ir-proceso" data-query="informe=${encodeURIComponent(informe.id)}">Abrir proceso con este informe</button>`;
    }
    return `
      <p class="prose-p">Todavía no hay un proceso disciplinario que salga de este informe.</p>
      <p class="muted">Al abrirlo, el proceso queda enlazado a este informe: la persona, la falta y la fecha de los hechos van puestas, y el informe entra como prueba a) de la citación a descargos con sus evidencias.</p>
      <button type="button" class="btn-secondary" id="dis-ir-proceso" data-query="informe=${encodeURIComponent(informe.id)}">Abrir proceso con este informe</button>`;
  },

  // Adjuntar evidencia a un informe que ya existe. Antes tocaba entrar a
  // "Editar" -- que ademas abre todo el formulario y deja reescribir los
  // hechos -- solo para sumar una foto que llego despues.
  async _sumarEvidencia(informe, evento) {
    const archivos = [...(evento.target.files || [])];
    evento.target.value = '';
    if (!archivos.length) return;
    const msg = document.getElementById('dis-sumar-msg');
    msg.textContent = '';
    msg.className = 'form-msg';

    // Un solo show para toda la operacion: el progreso va por setMessage,
    // porque show() lleva contador y uno por archivo deja el overlay
    // tapando la pantalla con la subida ya terminada.
    Loading.show(`Subiendo 1 de ${archivos.length}…`);
    let texto = '';
    let clase = 'form-msg success';
    try {
      const agregados = await DB.agregarArchivosInformeDisciplinario({
        informeId: informe.id,
        employeeId: informe.employee_id,
        archivos,
      });
      texto = `${agregados} archivo(s) agregado(s).`;
    } catch (err) {
      const pasaron = err && typeof err.agregados === 'number' ? err.agregados : 0;
      texto = pasaron
        ? `Se agregaron ${pasaron} de ${archivos.length}. El siguiente falló: ${disMensajeError(err)}`
        : disMensajeError(err);
      clase = 'form-msg error';
    } finally {
      Loading.hide();
    }

    // Se repinta pase lo que pase: si la tercera fallo, las dos que si
    // entraron tienen que verse en la lista. Repintar borra el modal y con
    // el su mensaje, asi que el texto se pone sobre el modal nuevo.
    try {
      await this._load();
      const actualizado = (this._informes || []).find((i) => i.id === informe.id);
      this._verDetalle(actualizado || informe);
    } catch { /* si la recarga falla, queda el modal viejo y su mensaje */ }

    const destino = document.getElementById('dis-sumar-msg') || msg;
    destino.textContent = texto;
    destino.className = clase;
  },

  // Marcar como revisado es lo que apaga el contador del menú. Se vuelve a
  // cargar la lista y se repinta el globo: si el número siguiera ahí después
  // de revisar el último, nadie volvería a creerle.
  async _marcarRevisado(informe) {
    const msg = document.getElementById('dis-revisar-msg');
    const btn = document.getElementById('dis-revisar');
    btn.disabled = true;
    msg.className = 'form-msg';
    msg.textContent = '';
    try {
      const nombre = await DB.getMyDisplayName().catch(() => null);
      await DB.marcarInformeRevisado(informe.id, !informe.revisado_en, nombre);
      await this._load();
      if (window.actualizarPendientesInformes) await window.actualizarPendientesInformes();
      const actualizado = (this._informes || []).find((x) => x.id === informe.id);
      if (actualizado) this._verDetalle(actualizado);
    } catch (err) {
      msg.className = 'form-msg error';
      msg.textContent = 'No se pudo marcar: ' + disMensajeError(err);
      btn.disabled = false;
    }
  },

  async _verArchivo(path, nombre) {
    try {
      const url = await DB.getSignedUrl('informes-disciplinarios', path);
      window.open(url, '_blank', 'noopener');
    } catch (err) {
      alert(`No se pudo abrir ${nombre || 'el archivo'}: ${disMensajeError(err)}`);
    }
  },

  async _borrar(informe) {
    if (!confirm(`¿Eliminar el informe de ${informe.empleado_nombre} del ${disFormatFecha(informe.fecha_hechos)}? No se puede deshacer.`)) return;
    const msg = document.getElementById('dis-detalle-msg');
    msg.textContent = '';
    msg.className = 'form-msg';
    Loading.show('Eliminando…');
    try {
      await DB.borrarInformeDisciplinario(informe.id);
      document.getElementById('modal-backdrop').classList.add('hidden');
      await this._load();
      if (window.actualizarPendientesInformes) await window.actualizarPendientesInformes();
    } catch (err) {
      msg.textContent = 'No se pudo eliminar: ' + disMensajeError(err);
      msg.className = 'form-msg error';
    } finally {
      Loading.hide();
    }
  },

  // ---- Registrar / editar -----------------------------------------------

  // El input de archivos REEMPLAZA su seleccion cada vez que se usa. En el
  // celular eso se traduce en que tomar una segunda foto borraba la primera
  // -- parecia que el formulario solo admitiera una. Por eso lo elegido se
  // acumula acá y el input se vacia despues de cada escogida, para que la
  // misma foto se pueda volver a elegir si alguien la quito por error.
  _sumarArchivosElegidos() {
    const input = document.getElementById('dis-archivos-input');
    const yaEstan = this._archivosElegidos || [];
    const nuevos = [...input.files].filter((f) => !yaEstan.some(
      (v) => v.name === f.name && v.size === f.size && v.lastModified === f.lastModified));
    this._archivosElegidos = yaEstan.concat(nuevos);
    input.value = '';
    this._pintarArchivosElegidos();
  },

  _archivosParaSubir() {
    const elegidos = [...(this._archivosElegidos || [])];
    const input = document.getElementById('dis-archivos-input');
    [...((input && input.files) || [])].forEach((f) => {
      const repetido = elegidos.some((v) => v.name === f.name && v.size === f.size
        && v.lastModified === f.lastModified);
      if (!repetido) elegidos.push(f);
    });
    return elegidos;
  },

  _quitarArchivoElegido(indice) {
    this._archivosElegidos = (this._archivosElegidos || []).filter((_, i) => i !== indice);
    this._pintarArchivosElegidos();
  },

  _pintarArchivosElegidos() {
    const label = document.getElementById('dis-archivos-label');
    const caja = document.getElementById('dis-archivos-lista');
    const elegidos = this._archivosElegidos || [];
    label.textContent = elegidos.length
      ? 'Agregar otra foto o PDF'
      : 'Adjuntar evidencia (fotos o PDF, varios archivos)';
    if (!caja) return;
    if (!elegidos.length) {
      caja.innerHTML = '';
      return;
    }
    caja.innerHTML = `<div class="detalle-list">${elegidos.map((f, i) => `
      <div class="detalle-list-item">
        <span class="lc-item-texto">${escapeHtml(f.name)}</span>
        <button type="button" class="btn-secondary" data-quitar-elegido="${i}">Quitar</button>
      </div>`).join('')}</div>
      <p class="empty-note">${elegidos.length} archivo(s) por subir.</p>`;
    caja.querySelectorAll('[data-quitar-elegido]').forEach((b) => {
      b.addEventListener('click', () => this._quitarArchivoElegido(Number(b.dataset.quitarElegido)));
    });
  },

  _editar(informe) {
    document.getElementById('modal-backdrop').classList.add('hidden');
    this._editandoId = informe.id;
    this._editandoEmployeeId = informe.employee_id;

    const set = (id, valor) => { document.getElementById(id).value = valor ?? ''; };
    set('dis-empleado-input', `${informe.empleado_nombre} — CC ${informe.empleado_cedula}`);
    set('dis-empleado-id', informe.employee_id);
    set('dis-fecha-hechos', (informe.fecha_hechos || '').slice(0, 10));
    set('dis-fecha-entrega', (informe.fecha_entrega || '').slice(0, 10));
    set('dis-lugar', informe.lugar_hechos);
    this._ponerTipo(informe.tipo_novedad);
    set('dis-descripcion', informe.descripcion_hechos);
    set('dis-evidencia', informe.evidencia);
    set('dis-observaciones', informe.observaciones);
    set('dis-recibe-nombre', informe.recibe_nombre);
    set('dis-recibe-cargo', informe.recibe_cargo);

    // El empleado no se cambia editando: un informe a nombre de otra persona
    // no es una corrección de redacción, es otro informe (la función de la
    // base tampoco reescribe employee_id -- ver el SQL).
    const buscador = document.getElementById('dis-empleado-input');
    buscador.readOnly = true;
    buscador.classList.add('input-bloqueado');
    this._pintarDatosEmpleado({
      nombre: informe.empleado_nombre,
      cedula: informe.empleado_cedula,
      area: informe.empleado_area,
      cargo: informe.empleado_cargo,
    });

    document.getElementById('dis-form-titulo').textContent = 'Editar informe';
    document.getElementById('dis-submit').textContent = 'Guardar cambios';
    document.getElementById('dis-cancelar-edicion').classList.remove('hidden');
    document.getElementById('dis-registrar-detalle').open = true;
    document.getElementById('dis-registrar-detalle').scrollIntoView({ behavior: 'smooth', block: 'start' });
  },

  _salirDeEdicion() {
    this._editandoId = null;
    this._editandoEmployeeId = null;
    document.getElementById('dis-form').reset();
    // form.reset() devuelve el select a su opción por defecto, pero NO borra
    // la opción de texto libre que se le hubiera metido al editar un informe
    // viejo: quedaría ofreciéndose en el siguiente informe nuevo.
    this._ponerTipo(null);
    document.getElementById('dis-empleado-id').value = '';
    const buscador = document.getElementById('dis-empleado-input');
    buscador.readOnly = false;
    buscador.classList.remove('input-bloqueado');
    this._pintarDatosEmpleado(null);
    this._archivosElegidos = [];
    this._pintarArchivosElegidos();
    document.getElementById('dis-form-titulo').textContent = 'Registrar informe';
    document.getElementById('dis-submit').textContent = 'Guardar y generar formato';
    document.getElementById('dis-cancelar-edicion').classList.add('hidden');
    document.getElementById('dis-msg').textContent = '';
    document.getElementById('dis-msg').className = 'form-msg';
    document.getElementById('dis-recibe-nombre').dataset.prellenado = '';
    this._prellenarQuienRecibe();
  },

  async _submit(e) {
    e.preventDefault();
    const msg = document.getElementById('dis-msg');
    msg.textContent = '';
    msg.className = 'form-msg';

    const employeeId = document.getElementById('dis-empleado-id').value;
    const fechaHechos = document.getElementById('dis-fecha-hechos').value;
    const fechaEntrega = document.getElementById('dis-fecha-entrega').value;
    const descripcion = document.getElementById('dis-descripcion').value.trim();
    // Lo acumulado MAS lo que todavia este en el input. Normalmente el
    // input va vacio (se limpia en cada escogida), pero si por lo que sea
    // no paso por ahi, perder en silencio la evidencia de un informe
    // disciplinario es lo peor que podria hacer esta pantalla.
    const archivos = this._archivosParaSubir();

    const fallar = (texto) => {
      msg.textContent = texto;
      msg.className = 'form-msg error';
    };

    if (!employeeId) return fallar('Busca y selecciona al empleado.');
    if (!fechaHechos) return fallar('La fecha de los hechos es obligatoria.');
    if (!descripcion) return fallar('La descripción de los hechos es obligatoria — es el cuerpo del informe.');

    // El tipo de novedad ES la falta del Art. 108, y de ella sale todo lo
    // que viene después: la escala de sanciones que ve quien llena el
    // informe, y la falta que el proceso disciplinario trae puesta cuando
    // se abre desde acá. Sin ella el informe se guardaba igual, pero el
    // proceso que sale de él arrancaba sin clasificar y tocaba elegir la
    // falta otra vez -- que es justo lo que los dos módulos dejaron de
    // hacer al conectarse.
    //
    // Los informes de antes traen su texto libre intacto (ver _ponerTipo),
    // así que editar uno viejo no obliga a reclasificarlo.
    const tipoNovedad = this._tipoElegido();
    if (!tipoNovedad) {
      return fallar('El tipo de novedad es obligatorio: busca y elige la '
        + 'falta del Art. 108 que se le imputa. De ella sale la escala de '
        + 'sanciones, y es la que el proceso disciplinario trae puesta si '
        + 'este informe llega a proceso.');
    }

    const hoy = new Date().toISOString().slice(0, 10);
    if (fechaHechos > hoy) return fallar('La fecha de los hechos no puede ser futura.');
    // Mismo chequeo que el constraint de la base, pero acá se avisa antes de
    // subir los archivos y con un mensaje que se entiende.
    if (fechaEntrega && fechaEntrega < fechaHechos) {
      return fallar('La fecha de entrega no puede ser anterior a la de los hechos — revisa si se te cambiaron.');
    }

    const empleado = this._empleados.find((emp) => emp.id === employeeId);
    if (!this._editandoId && !empleado) return fallar('El empleado seleccionado ya no está activo. Vuelve a buscarlo.');

    const informe = {
      employee_id: employeeId,
      empleado_nombre: empleado ? empleado.nombre : null,
      empleado_cedula: empleado ? empleado.cedula : null,
      empleado_area: empleado ? empleado.area : null,
      empleado_cargo: empleado ? empleado.cargo : null,
      fecha_hechos: fechaHechos,
      fecha_entrega: fechaEntrega || null,
      lugar_hechos: document.getElementById('dis-lugar').value.trim() || null,
      tipo_novedad: tipoNovedad,
      descripcion_hechos: descripcion,
      evidencia: document.getElementById('dis-evidencia').value.trim() || null,
      observaciones: document.getElementById('dis-observaciones').value.trim() || null,
      recibe_nombre: document.getElementById('dis-recibe-nombre').value.trim() || null,
      recibe_cargo: document.getElementById('dis-recibe-cargo').value.trim() || null,
      // Quién digitó el informe -- no se confunde con "quien recibe", que es
      // un dato del formato y muchas veces es el jefe directo, no quien
      // digita.
      creado_por_nombre: this._miNombre || null,
    };

    const editando = this._editandoId;
    const submitBtn = document.getElementById('dis-submit');
    submitBtn.disabled = true;
    Loading.show(archivos.length ? 'Subiendo evidencia…' : 'Guardando…');
    try {
      const id = await DB.guardarInformeDisciplinario({
        informe: { ...informe, employee_id: editando ? this._editandoEmployeeId : employeeId },
        archivos,
        id: editando,
      });
      this._salirDeEdicion();
      document.getElementById('dis-registrar-detalle').open = false;
      await this._load();
      if (window.actualizarPendientesInformes) await window.actualizarPendientesInformes();
      msg.textContent = editando ? 'Informe actualizado.' : 'Informe guardado.';
      msg.className = 'form-msg success';
      // Al crearlo se abre el formato de una: el informe existe para
      // imprimirlo y firmarlo, no para quedarse en la base.
      const guardado = (this._informes || []).find((i) => i.id === id);
      if (guardado && !editando) this._generarDocumento(guardado);
    } catch (err) {
      msg.textContent = 'No se pudo guardar: ' + disMensajeError(err);
      msg.className = 'form-msg error';
    } finally {
      submitBtn.disabled = false;
      Loading.hide();
    }
  },

  // ---- Formato imprimible FO-GH-06 --------------------------------------

  // Réplica del Word de Gestión Humana. Dos diferencias a propósito con el
  // original: el título del encabezado va una sola vez (en el .docx quedó
  // duplicado por un accidente de edición), y la numeración de los puntos se
  // deja tal cual -- salta del 4 al 6, sin punto 5, porque así está el
  // formato controlado y alguien puede estar citando "el punto 6" por fuera.
  async _generarDocumento(informe) {
    // La ventana hay que abrirla en el mismo tick del clic: después de un
    // await el navegador la trata como popup no pedido y la bloquea.
    const ventana = window.open('', '_blank');
    if (!ventana) {
      alert('El navegador bloqueó la ventana emergente. Habilítala para este sitio e intenta de nuevo.');
      return;
    }
    ventana.document.write('<p style="font-family:Arial,Helvetica,sans-serif;padding:2rem;color:#445">Generando informe…</p>');

    // Las fotos se incrustan en el documento (no solo su nombre): la
    // evidencia es media razón de ser del informe, y un PDF que diga "ver
    // foto adjunta" sin la foto no sirve de nada al entregarlo.
    //
    // Van como data URI y NO como enlace al bucket. El enlace firmado expira
    // en una hora -- el documento se quedaba sin fotos al reabrirlo -- y
    // html2canvas, que es quien dibuja la hoja para el PDF, deja en blanco
    // la imagen que viene de otro dominio: el PDF salía con el texto y sin
    // la evidencia. Ver imagenComoDataUri en js/documento-imprimible.js.
    const adjuntos = informe.archivos || [];
    const imagenes = [];
    const otros = [];
    const fallaron = [];
    const paraIncrustar = adjuntos.filter((a) => disEsImagen(a.archivo_nombre || a.archivo_url));
    let hechas = 0;
    Loading.show(paraIncrustar.length ? `Preparando evidencia… 1 de ${paraIncrustar.length}` : 'Generando informe…');
    try {
      for (const a of adjuntos) {
        if (!disEsImagen(a.archivo_nombre || a.archivo_url)) {
          otros.push(a);
          continue;
        }
        Loading.setMessage(`Preparando evidencia… ${hechas + 1} de ${paraIncrustar.length}`);
        try {
          const url = await DB.getSignedUrl('informes-disciplinarios', a.archivo_url);
          imagenes.push({ src: await imagenComoDataUri(url), nombre: a.archivo_nombre });
        } catch {
          // Una foto que no se pudo leer no bota el informe: se nombra
          // entre los anexos y el documento sale con las demás.
          otros.push(a);
          fallaron.push(a.archivo_nombre || a.archivo_url);
        }
        hechas += 1;
      }
    } finally {
      Loading.hide();
    }

    // El logo de la empresa, incrustado igual que las evidencias (ver
    // js/logo-empresa.js). Si todavia no hay ninguno subido devuelve null y
    // el membrete sale con el SVG de respaldo de siempre.
    const logoUri = await LogoEmpresa.dataUri();

    const caja = (texto) => `<div class="caja">${texto ? escapeHtml(texto) : ''}</div>`;

    const evidenciaHtml = `
      <div class="caja">
        ${informe.evidencia ? escapeHtml(informe.evidencia) : ''}
        ${imagenes.length ? `<div class="evidencias">${imagenes.map((i) => `
          <figure>
            <img src="${i.src}" alt="Evidencia" />
            ${i.nombre ? `<figcaption>${escapeHtml(i.nombre)}</figcaption>` : ''}
          </figure>`).join('')}</div>` : ''}
        ${otros.length ? `<p class="otros-adjuntos"><b>Otros anexos:</b> ${otros.map((a) => escapeHtml(a.archivo_nombre || a.archivo_url)).join(', ')}</p>` : ''}
        ${fallaron.length ? `<p class="otros-adjuntos"><b>Sin incrustar:</b> ${fallaron.map((n) => escapeHtml(n)).join(', ')} — abre el informe en el ERP para verlas.</p>` : ''}
      </div>`;

    const cuerpoHtml = `
  <table>
    <tr class="doc-header">
      <td class="brand-cell">
        <div class="brand">${LogoEmpresa.marcaHtml(logoUri)}</div>
      </td>
      <td class="title-cell">FORMATO INFORME TÉCNICO DISCIPLINARIO</td>
      <td class="meta-cell">
        <b>Código:</b> FO-GH-06<br>
        <b>Versión:</b> 1<br>
        <b>Fecha:</b> 09/02/2026
      </td>
    </tr>
  </table>

  <h2 class="punto">1. DATOS DEL CASO</h2>
  <table class="datos">
    <tr>
      <td class="label-cell">Fecha de Entrega</td><td class="value-cell">${disFormatFecha(informe.fecha_entrega)}</td>
      <td class="label-cell">Fecha de los hechos</td><td class="value-cell">${disFormatFecha(informe.fecha_hechos)}</td>
    </tr>
    <tr>
      <td class="label-cell">Lugar de los hechos</td><td class="value-cell">${escapeHtml(informe.lugar_hechos || '')}</td>
      <td class="label-cell">Tipo de novedad</td><td class="value-cell">${escapeHtml(informe.tipo_novedad || '')}</td>
    </tr>
    <tr>
      <td class="label-cell">Nombre</td><td class="value-cell">${escapeHtml(informe.empleado_nombre)}</td>
      <td class="label-cell">Cédula</td><td class="value-cell">${escapeHtml(informe.empleado_cedula)}</td>
    </tr>
    <tr>
      <td class="label-cell">Área</td><td class="value-cell">${escapeHtml(informe.empleado_area || '')}</td>
      <td class="label-cell">Cargo</td><td class="value-cell">${escapeHtml(informe.empleado_cargo || '')}</td>
    </tr>
  </table>

  <h2 class="punto">2. DESCRIPCIÓN DE LOS HECHOS</h2>
  ${caja(informe.descripcion_hechos)}

  <h2 class="punto">3. EVIDENCIA</h2>
  ${evidenciaHtml}

  <h2 class="punto">4. OBSERVACIONES Y/O COMPROMISOS</h2>
  ${caja(informe.observaciones)}

  <h2 class="punto">6. FIRMAS</h2>
  <table class="firmas">
    <tr>
      <th>Firma del colaborador</th>
      <th>Firma de quien recibe</th>
    </tr>
    <tr class="espacio-firma"><td></td><td></td></tr>
    <tr>
      <td>
        Nombre: ${escapeHtml(informe.empleado_nombre)}<br><br>
        Cédula: ${escapeHtml(informe.empleado_cedula)}
      </td>
      <td>
        Nombre: ${escapeHtml(informe.recibe_nombre || '______________________________')}<br><br>
        Cargo: ${escapeHtml(informe.recibe_cargo || '_______________________________')}
      </td>
    </tr>
  </table>
`;

    const estilos = `
  .page { padding: 28px 32px; font-size: 12.5px; line-height: 1.55; }
  table { width: 100%; border-collapse: collapse; }
  .doc-header td { border: 1.6px solid #000; padding: 10px 12px; vertical-align: middle; }
  .doc-header .brand-cell { width: 24%; }
  .doc-header .brand { display: flex; align-items: center; gap: 8px; font-weight: 800; font-size: 17px; color: #0a1930; }
  .doc-header .brand svg { flex: none; }
  /* max-width: sin el, la celda del logo crece con la imagen y deja al
     titulo del formato sin ancho (ver el mismo estilo en empleados.js). */
  .doc-header .brand .logo-img { max-height: 48px; max-width: 100%; object-fit: contain; }
  .doc-header .title-cell { text-align: center; font-weight: 800; font-size: 14px; letter-spacing: 0.02em; }
  .doc-header .meta-cell { width: 22%; font-size: 11.5px; line-height: 1.5; }
  .punto { font-size: 12.5px; font-weight: 800; margin: 20px 0 6px; letter-spacing: 0.02em; }
  .datos td { border: 1px solid #000; padding: 7px 9px; }
  .datos .label-cell { width: 18%; font-weight: 700; background: #f3f4f6; }
  .datos .value-cell { width: 32%; }
  .caja { border: 1px solid #000; padding: 10px 12px; min-height: 96px; white-space: pre-wrap; }
  .evidencias { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 10px; }
  /* break-inside: una foto cortada por la mitad entre dos hojas no sirve
     como evidencia. Con varias fotos el PDF las baja enteras a la hoja
     siguiente en vez de partirlas. */
  .evidencias figure { margin: 0; width: 46%; break-inside: avoid; page-break-inside: avoid; }
  .evidencias img { width: 100%; border: 1px solid #94a3b8; display: block; }
  .evidencias figcaption { font-size: 10.5px; color: #334; margin-top: 3px; word-break: break-all; }
  .otros-adjuntos { margin: 10px 0 0; font-size: 11.5px; }
  .firmas td, .firmas th { border: 1px solid #000; padding: 8px 10px; width: 50%; vertical-align: top; }
  .firmas th { background: #f3f4f6; font-weight: 700; text-align: center; }
  .firmas .espacio-firma td { height: 78px; }
`;

    const html = paginaImprimible({
      titulo: `Informe disciplinario — ${informe.empleado_nombre}`,
      estilos,
      cuerpoHtml,
      archivo: `informe-disciplinario-${slugArchivo(informe.empleado_nombre)}-${(informe.fecha_hechos || '').slice(0, 10)}.pdf`,
    });

    ventana.document.open();
    ventana.document.write(html);
    ventana.document.close();
  },
});

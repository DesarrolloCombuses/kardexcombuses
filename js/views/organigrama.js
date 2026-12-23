// Organigrama vivo. La estructura viene de kardex_organigrama (ver
// sql/organigrama_2026-11-29.sql), que a su vez sale del ORGANIGRAMA V2 del
// 29/10/2026 y de la MATRIZ DE RESPONSABLES DE EVALUACIÓN DE DESEMPEÑO.
//
// Dos cosas que no son lo mismo y por eso se pueden ver por separado:
//   * la línea de AUTORIDAD, que es la que dibuja el organigrama, y
//   * quién EVALÚA a quién, que es lo que dice la matriz.
// Casi siempre coinciden. Donde no, verlo en dos árboles distintos es la
// única forma de que la diferencia salte a la vista en vez de quedar
// escondida en una celda.
//
// Y dos FORMAS de dibujar lo mismo:
//   * CUADRO: el organigrama de verdad, de arriba abajo, con las líneas que
//     bajan y se abren. Es el que se reconoce y el que se proyecta.
//   * LISTA: el árbol con sangría. Más feo, pero es el único que sobrevive
//     a un teléfono y a una rama de 6 niveles.
// El cuadro es ancho por naturaleza — 13 cajas de hoja al final de todo —
// así que trae zoom, arrastre y ramas que se pliegan. Sin eso, "bonito" se
// convierte en "no se ve nada".

const ORG_NIVELES = [
  { key: 'junta', label: 'Junta Directiva', corto: 'Junta' },
  { key: 'direccion', label: 'Gerencia y dirección', corto: 'Dirección' },
  { key: 'coordinacion', label: 'Coordinaciones y contaduría', corto: 'Coordinación' },
  { key: 'liderazgo', label: 'Líderes, jefes y analistas', corto: 'Liderazgo' },
  { key: 'operativo', label: 'Auxiliares y personal operativo', corto: 'Operativo' },
  { key: 'asesor', label: 'Asesores (línea punteada)', corto: 'Asesor' },
];

const ORG_NIVEL_LABEL = ORG_NIVELES.reduce((m, n) => { m[n.key] = n.label; return m; }, {});
const ORG_NIVEL_CORTO = ORG_NIVELES.reduce((m, n) => { m[n.key] = n.corto; return m; }, {});

// Saltos de zoom. Son los que se usan a mano con los botones; "Ajustar"
// calcula el suyo y puede caer entre dos.
const ORG_ZOOMS = [0.4, 0.5, 0.6, 0.75, 0.9, 1, 1.25, 1.5];

function orgEscapeHtml(v) {
  return String(v === null || v === undefined ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// A una caja la puede evaluar más de una. Al Gerente General lo evalúan los
// seis líderes de proceso (ver sql/evaluacion_gerente_lideres_proceso_2026-12-04.sql).
// Un árbol no puede dibujar eso: colgarlo de uno de los seis sería colgarlo
// de su propio subordinado, y además sería falso. Por eso el servidor manda
// `evaluador_codigo` en null y los nombres aparte, y la caja lo dice con
// palabras — en los dos modos, porque en el de evaluador esa línea tampoco
// existe.
function orgVariosEvaluadores(n) {
  const nombres = (n && n.evaluadores_nombres) || [];
  if (nombres.length < 2) return null;
  return {
    corto: `Lo evalúan ${nombres.length} líderes`,
    lista: nombres.join(', '),
  };
}

function orgPersonas(n) {
  return `${n} ${n === 1 ? 'persona' : 'personas'}`;
}

// Hoja de estilos del cuadro SOLO para la ventana de impresión. Es una copia
// deliberada de lo que hay en css/styles.css: la hoja impresa no puede
// depender de las variables de tema de la app (--slate-300 y compañía) porque
// se abre en una ventana en blanco, sin el CSS del sitio. Si cambian los
// colores de nivel, cambian en los dos lados.
const ORG_CSS_IMPRESION = `
  .org-print { margin: 10px 0 0; --w: 150px; --pi: 18px; --ps: 9px; --ln: #94a3b8; }
  .org-print ul { list-style: none; margin: 0; padding: 0; }
  .org-print .org-cuadro { padding: 16px 0 6px; }
  .org-print .org-ct { display: flex; justify-content: center; width: max-content; min-width: 100%; margin: 0 auto; }
  .org-print .org-ct ul { display: flex; justify-content: center; position: relative; padding-top: 24px; }
  .org-print .org-ct li { position: relative; display: flex; flex-direction: column; align-items: center; padding: 24px 4px 0; }
  .org-print .org-ct > li { padding-top: 0; }
  .org-print .org-ct > li::before, .org-print .org-ct > li::after { display: none; }
  .org-print .org-ct li::before, .org-print .org-ct li::after {
    content: ''; position: absolute; top: 0; height: 24px; width: 50%;
    border-top: 1.2px solid var(--ln);
  }
  .org-print .org-ct li::before { right: 50%; }
  .org-print .org-ct li::after { left: 50%; border-left: 1.2px solid var(--ln); }
  .org-print .org-ct li:only-child::before, .org-print .org-ct li:only-child::after { display: none; }
  .org-print .org-ct li:only-child { padding-top: 0; }
  .org-print .org-ct li:first-child::before, .org-print .org-ct li:last-child::after { border: 0 none; }
  .org-print .org-ct li:last-child::before { border-right: 1.2px solid var(--ln); }
  .org-print .org-ct ul::before {
    content: ''; position: absolute; top: 0; left: 50%;
    border-left: 1.2px solid var(--ln); width: 0; height: 24px;
  }
  .org-print .org-ct ul.org-ct-pila {
    flex-direction: column; align-items: stretch; align-self: stretch;
    justify-content: flex-start; padding: 4px 0 0 var(--pi);
  }
  .org-print .org-ct ul.org-ct-pila::before { left: var(--ps); height: 4px; }
  .org-print .org-ct ul.org-ct-pila > li { padding: 6px 0 0; align-items: stretch; }
  .org-print .org-ct ul.org-ct-pila > li::before {
    display: block; left: calc(var(--ps) - var(--pi)); right: auto; top: 0; bottom: 0;
    width: 0; height: auto; border: 0; border-left: 1.2px solid var(--ln);
  }
  .org-print .org-ct ul.org-ct-pila > li::after {
    display: block; left: calc(var(--ps) - var(--pi)); top: calc(50% + 3px);
    width: calc(var(--pi) - var(--ps)); height: 0; border: 0; border-top: 1.2px solid var(--ln);
  }
  .org-print .org-ct ul.org-ct-pila > li:last-child::before { bottom: auto; height: calc(50% + 3px); }
  .org-print .org-ct li.org-ct-grupo { align-items: stretch; }
  .org-print .org-ct li.org-ct-grupo::before { right: auto; left: 0; width: calc(4px + var(--ps)); }
  .org-print .org-ct li.org-ct-grupo::after { left: calc(4px + var(--ps)); right: 0; width: auto; }
  .org-print .org-ct-caja {
    --acc: #94a3b8; --tin: #475569;
    position: relative; z-index: 1; width: var(--w);
    display: flex; flex-direction: column; align-items: center;
    padding: 17px 7px 7px; text-align: center;
    border: 1px solid #cbd5e1; border-radius: 7px; background: #fff;
  }
  .org-print .org-ct-texto { display: flex; flex-direction: column; align-items: center; gap: 2px; min-width: 0; }
  .org-print .org-ct-num {
    position: absolute; top: -13px; left: 50%; transform: translateX(-50%);
    width: 26px; height: 26px; border-radius: 50%; background: #fff;
    border: 2px solid var(--acc); display: flex; align-items: center; justify-content: center;
    font-size: 8.5pt; font-weight: 700; color: #0f172a;
  }
  .org-print .org-ct-num-largo { font-size: 7pt; }
  .org-print .org-ct-num svg { width: 13px; height: 13px; color: var(--tin); }
  .org-print .org-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  .org-print .org-ct-nombre { font-size: 8pt; font-weight: 700; line-height: 1.15; color: #0f172a; }
  .org-print .org-ct-sub { font-size: 6.2pt; letter-spacing: .05em; text-transform: uppercase; font-weight: 700; color: var(--tin); }
  .org-print .org-ct-vacia { font-size: 6.4pt; font-style: italic; color: #64748b; }
  .org-print .org-ct-eval { margin-top: 3px; font-size: 6.2pt; color: #7a5c12; background: #fdf3dc; border-radius: 4px; padding: 0 4px; }
  .org-print .org-ct-nota { position: absolute; top: 3px; right: 4px; font-size: 7pt; font-weight: 700; color: #8a6d1f; }
  .org-print .org-ct-pliegue { display: none; }
  .org-print .org-ct-abrir {
    display: block; position: static; margin-top: 3px; border: 0; background: none;
    padding: 0; font: inherit; font-size: 6.4pt; color: #475569;
  }
  .org-print .org-ct-abrir-mas { display: none; }
  .org-print .org-fila {
    width: calc(var(--w) - var(--pi)); flex-direction: row; flex-wrap: wrap; align-items: center;
    gap: 4px 6px; padding: 5px 7px; text-align: left;
  }
  .org-print .org-fila .org-ct-texto { align-items: flex-start; flex: 1; }
  .org-print .org-fila .org-ct-eval { flex-basis: 100%; margin-top: 0; }
  .org-print .org-fila .org-ct-num { position: static; transform: none; flex: none; width: 22px; height: 22px; }
  .org-print .org-ct-caja[data-nivel="junta"] { --acc: #2b2f7e; --tin: #2b2f7e; background: #f4f5fc; }
  .org-print .org-ct-caja[data-nivel="direccion"] { --acc: #f28c28; --tin: #a4550a; background: #fffaf4; }
  .org-print .org-ct-caja[data-nivel="coordinacion"] { --acc: #4fb05c; --tin: #2f7d3b; }
  .org-print .org-ct-caja[data-nivel="liderazgo"] { --acc: #6c70b8; --tin: #4f539a; }
  .org-print .org-ct-caja[data-nivel="operativo"] { --acc: #a5a9d6; --tin: #5d6199; }
  .org-print .org-ct-caja[data-nivel="asesor"], .org-print .org-ct-caja.org-vacia { border-style: dashed; background: #f8fafc; }
  .org-print .org-vacia .org-ct-num { border-style: dashed; color: #94a3b8; }
  .org-print .org-asesores { margin-top: 16px; border-top: 1px dashed #cbd5e1; padding-top: 8px; }
  .org-print .org-asesores h3 { font-size: 8pt; margin: 0 0 6px; color: #475569; text-transform: uppercase; letter-spacing: .05em; text-align: center; }
  .org-print .org-asesores-fila { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; }
  .org-print .org-asesores .org-fila { width: 175px; }
`;

Router.register('organigrama', {
  title: 'Organigrama',

  async onEnter() {
    if (!this._bound) this._enlazar();
    await this._load();
  },

  _enlazar() {
    document.getElementById('org-ver-autoridad')
      .addEventListener('click', () => this._cambiarModo('autoridad'));
    document.getElementById('org-ver-evaluador')
      .addEventListener('click', () => this._cambiarModo('evaluador'));
    document.getElementById('org-forma-cuadro')
      .addEventListener('click', () => this._cambiarForma('cuadro'));
    document.getElementById('org-forma-lista')
      .addEventListener('click', () => this._cambiarForma('lista'));
    document.getElementById('org-solo-ocupadas')
      .addEventListener('change', () => this._render());
    document.getElementById('org-imprimir')
      .addEventListener('click', () => this._imprimir());
    document.getElementById('org-zoom-mas')
      .addEventListener('click', () => this._zoomPaso(1));
    document.getElementById('org-zoom-menos')
      .addEventListener('click', () => this._zoomPaso(-1));
    document.getElementById('org-zoom-ajustar')
      .addEventListener('click', () => this._ajustar());
    document.getElementById('org-desplegar')
      .addEventListener('click', () => this._alternarPliegue());

    // Plegar y desplegar ramas. Va delegado porque el árbol se vuelve a
    // pintar entero en cada cambio: enganchar botón por botón los dejaría
    // huérfanos al siguiente render.
    document.getElementById('org-arbol').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-pliega]');
      if (!btn) return;
      const cod = btn.dataset.pliega;
      if (this._plegados.has(cod)) this._plegados.delete(cod);
      else this._plegados.add(cod);
      this._render();
    });

    this._arrastrar();

    this._modo = 'autoridad';
    this._plegados = new Set();
    this._zoom = 1;
    // En un teléfono el cuadro no cabe de ninguna manera; la lista sí. La
    // elección se recuerda, pero el primer arranque la decide el ancho.
    let guardada = null;
    try { guardada = localStorage.getItem('org_forma'); } catch (e) { guardada = null; }
    this._forma = (guardada === 'cuadro' || guardada === 'lista')
      ? guardada
      : (window.innerWidth < 760 ? 'lista' : 'cuadro');
    this._pintarSwitches();
    this._bound = true;
  },

  async _load() {
    const msg = document.getElementById('org-msg');
    try {
      const [nodos, sinUbicar] = await Promise.all([
        DB.getOrganigrama(),
        DB.getOrganigramaSinUbicar(),
      ]);
      this._nodos = nodos;
      this._sinUbicar = sinUbicar;
    } catch (err) {
      const texto = String((err && err.message) || err || '');
      if (/42501|permiso/i.test(texto)) {
        msg.textContent = 'Tu cuenta no tiene permiso para ver el organigrama.';
      } else if (/does not exist|not find|PGRST202|PGRST205/i.test(texto)) {
        msg.textContent = 'Falta correr sql/organigrama_2026-11-29.sql en la base de datos.';
      } else {
        msg.textContent = 'No se pudo cargar el organigrama: ' + texto;
      }
      msg.className = 'form-msg error';
      document.getElementById('org-arbol').innerHTML = '';
      return;
    }
    msg.className = 'form-msg hidden';
    // El pliegue inicial se decide una sola vez, con el árbol ya cargado, y
    // antes del primer dibujo: hacerlo después obligaría a pintar dos veces.
    if (!this._pliegueInicial) { this._pliegueInicial = true; this._plegarAreas(); }
    this._pintarLeyenda();
    this._render();
  },

  _cambiarModo(modo) {
    if (this._modo === modo) return;
    this._modo = modo;
    this._pintarSwitches();
    this._render();
  },

  _cambiarForma(forma) {
    if (this._forma === forma) return;
    this._forma = forma;
    try { localStorage.setItem('org_forma', forma); } catch (e) { /* ventana privada */ }
    this._encuadrado = false;
    this._pintarSwitches();
    this._render();
  },

  _pintarSwitches() {
    const par = (idA, idB, cond) => {
      const a = document.getElementById(idA);
      const b = document.getElementById(idB);
      a.classList.toggle('is-on', cond);
      b.classList.toggle('is-on', !cond);
      a.setAttribute('aria-selected', String(cond));
      b.setAttribute('aria-selected', String(!cond));
    };
    par('org-ver-autoridad', 'org-ver-evaluador', this._modo === 'autoridad');
    par('org-forma-cuadro', 'org-forma-lista', this._forma === 'cuadro');
    // El zoom y el pliegue no tienen nada que hacer en la lista: ahí el
    // navegador ya hace scroll normal y un control que no mueve nada confunde.
    const soloCuadro = this._forma !== 'cuadro';
    document.getElementById('org-zoom').classList.toggle('hidden', soloCuadro);
    document.getElementById('org-desplegar').classList.toggle('hidden', soloCuadro);
  },

  _pintarLeyenda() {
    // El color va por data-nivel (en el CSS), igual que en las cajas: así la
    // leyenda no puede quedar con un color distinto al del cuadro.
    document.getElementById('org-leyenda').innerHTML = ORG_NIVELES.map((n) => `
      <li data-nivel="${n.key}"><i aria-hidden="true"></i><span>${orgEscapeHtml(n.label)}</span></li>`).join('');
  },

  // Arma el árbol colgando cada nodo de su padre (línea de autoridad) o de
  // su evaluador, según el modo. Un nodo que se quede sin padre válido se
  // trata como raíz en vez de desaparecer: perder una caja en silencio sería
  // peor que mostrarla suelta.
  _arbol() {
    const porPadre = new Map();
    const raices = [];
    const existe = new Set(this._nodos.map((n) => n.codigo));
    const campo = this._modo === 'evaluador' ? 'evaluador_codigo' : 'padre';

    this._nodos.forEach((n) => {
      const padre = n[campo];
      if (!padre || padre === n.codigo || !existe.has(padre)) {
        raices.push(n);
        return;
      }
      if (!porPadre.has(padre)) porPadre.set(padre, []);
      porPadre.get(padre).push(n);
    });

    // Un ciclo (A evalúa a B y B evalúa a A) colgaría el navegador al
    // recorrer el árbol. Se corta llevando cuenta de lo ya visitado.
    const vistos = new Set();
    const ramificar = (nodo) => {
      if (vistos.has(nodo.codigo)) return null;
      vistos.add(nodo.codigo);
      const hijos = (porPadre.get(nodo.codigo) || [])
        .map(ramificar)
        .filter(Boolean);
      return { nodo, hijos };
    };
    return raices.map(ramificar).filter(Boolean);
  },

  // Una rama se oculta solo si NI ELLA ni ninguno de sus descendientes tiene
  // gente: esconder un jefe ocupado porque su caja está en cero dejaría a
  // sus equipos colgando de la nada.
  _tienePersonas(rama) {
    return (Number(rama.nodo.personas) || 0) > 0
      || rama.hijos.some((h) => this._tienePersonas(h));
  },

  // Cuántas cajas y cuánta gente quedan escondidas al plegar una rama. Sin
  // este número, plegar sería esconder sin avisar.
  _resumenRama(rama) {
    let cajas = 0;
    let personas = 0;
    const ir = (r) => r.hijos.forEach((h) => {
      cajas += 1;
      personas += Number(h.nodo.personas) || 0;
      ir(h);
    });
    ir(rama);
    return { cajas, personas };
  },

  // Los asesores externos cuelgan de la Gerencia con línea punteada, pero no
  // son parte de la cadena de mando: meterlos en el cuadro los dibuja como
  // tres hojas más y ensancha todo el organigrama por gente que ni siquiera
  // es de la empresa. Van en una tira aparte, abajo, que es como están en el
  // cuadro original.
  _separarAsesores(ramas) {
    const asesores = [];
    const limpiar = (rama) => ({
      nodo: rama.nodo,
      hijos: rama.hijos.filter((h) => {
        if (h.nodo.nivel === 'asesor') { asesores.push(h.nodo); return false; }
        return true;
      }).map(limpiar),
    });
    const raices = ramas.filter((r) => {
      if (r.nodo.nivel === 'asesor') { asesores.push(r.nodo); return false; }
      return true;
    }).map(limpiar);
    return { ramas: raices, asesores };
  },

  _render() {
    if (!this._nodos) return;
    const soloOcupadas = document.getElementById('org-solo-ocupadas').checked;

    const planta = this._nodos.reduce((s, n) => s + (Number(n.personas) || 0), 0);
    const conPatron = this._nodos.filter((n) => n.nivel !== 'asesor' && n.nivel !== 'junta');
    const ocupadas = conPatron.filter((n) => (Number(n.personas) || 0) > 0).length;
    const sinUbicarTotal = (this._sinUbicar || [])
      .reduce((s, f) => s + (Number(f.personas) || 0), 0);

    document.getElementById('org-kpi-planta').textContent = planta + sinUbicarTotal;
    document.getElementById('org-kpi-ocupadas').textContent = ocupadas;
    document.getElementById('org-kpi-vacias').textContent = conPatron.length - ocupadas;
    document.getElementById('org-kpi-sin-ubicar').textContent = sinUbicarTotal;

    const ramas = this._arbol();
    const esCuadro = this._forma === 'cuadro';
    const cont = document.getElementById('org-arbol');
    document.getElementById('org-viewport')
      .classList.toggle('org-viewport-cuadro', esCuadro);

    const html = esCuadro
      ? this._htmlCuadro(ramas, soloOcupadas)
      : this._htmlLista(ramas, soloOcupadas);
    cont.innerHTML = html || '<p class="empty-note">No hay cajas que mostrar con este filtro.</p>';

    document.getElementById('org-nota-vista').textContent = this._modo === 'evaluador'
      ? 'Árbol armado con la matriz de responsables de evaluación: cada caja cuelga de quien la evalúa. '
        + 'Es la base del indicador 3 (cumplimiento de evaluaciones de desempeño). '
        + 'Compáralo con la línea de autoridad: donde los dos árboles difieren, hay un cargo cuyo jefe no es quien lo evalúa. '
        + 'Una caja a la que evalúan varios no cuelga de ninguno —al Gerente General lo evalúan los líderes de proceso, '
        + 'que son sus propios subordinados—, así que queda arriba y lo dice en la caja.'
      : 'Árbol armado con la línea de autoridad del organigrama V2 del 29/10/2026. '
        + 'El número de cada caja se cuenta contra Empleados al abrir la pantalla. '
        + '"Lo evalúa" aparece solo donde el evaluador NO es el jefe directo, según la matriz de evaluación.';

    const tbody = document.getElementById('org-sin-ubicar-tbody');
    tbody.innerHTML = (this._sinUbicar || []).length
      ? this._sinUbicar.map((f) => `<tr>
          <td>${orgEscapeHtml(f.cargo)}</td>
          <td>${Number(f.personas) || 0}</td>
        </tr>`).join('')
      : '<tr><td colspan="2" class="muted">Todos los cargos activos tienen caja.</td></tr>';

    this._pintarBotonPliegue();
    this._aplicarZoom();
    if (!esCuadro) return;
    // Abierto de par en par, el cuadro mide 2.600 px: no cabe en ninguna
    // pantalla y "ajustarlo" lo deja en un 45% donde no se lee un nombre. Si
    // se abre al 100% sin más, lo primero que ve el usuario es un trozo del
    // medio, sin Operaciones, que es la rama más grande. Así que arranca con
    // las áreas plegadas: la empresa entera cabe, legible, con el conteo de
    // cada área, y lo que hay dentro está a un clic. "Desplegar todo" lo
    // abre completo de una vez.
    if (!this._encuadrado) {
      this._encuadrado = true;
      this._ajustar();
    }
  },

  // Las áreas son lo que cuelga a profundidad 2: Junta (0) → Gerencia (1) →
  // Operaciones, Administrativa, Gestión Humana, Contabilidad (2).
  _plegarAreas() {
    this._plegados = new Set();
    const ir = (rama, prof) => {
      if (prof >= 2 && rama.hijos.length) { this._plegados.add(rama.nodo.codigo); return; }
      rama.hijos.forEach((h) => ir(h, prof + 1));
    };
    this._separarAsesores(this._arbol()).ramas.forEach((r) => ir(r, 0));
  },

  _pintarBotonPliegue() {
    const btn = document.getElementById('org-desplegar');
    const abierto = this._plegados.size === 0;
    btn.textContent = abierto ? 'Plegar áreas' : 'Desplegar todo';
    btn.setAttribute('title', abierto
      ? 'Volver al mapa general, con cada área plegada y su conteo'
      : 'Abrir todas las ramas del organigrama');
  },

  _alternarPliegue() {
    if (this._plegados.size) this._plegados = new Set();
    else this._plegarAreas();
    this._render();
    this._ajustar();
  },

  // ---------------------------------------------------------------- cuadro

  _htmlCuadro(ramas, soloOcupadas) {
    return this._htmlCuadroDe(ramas, soloOcupadas,
      (rama) => this._plegados.has(rama.nodo.codigo));
  },

  // El mismo cuadro, pero quien decide qué rama va plegada se pasa por fuera.
  // En pantalla lo decide el usuario con los botones; al imprimir lo decide
  // la profundidad, para poder sacar una hoja de mapa general y luego una
  // hoja por área.
  //
  // `nombrePadreRaiz` importa cuando se dibuja un pedazo del árbol y no el
  // árbol entero: la caja de arriba de esa hoja SÍ tiene jefe, solo que no
  // está dibujado. Sin ese dato, "Lo evalúa" saldría en todas las áreas —
  // que es justo lo contrario de lo que esa marca significa.
  _htmlCuadroDe(ramas, soloOcupadas, plegarSi, nombrePadreRaiz) {
    const separado = this._separarAsesores(ramas);
    const asesores = soloOcupadas ? [] : separado.asesores;

    // Hojas APILADAS. Abiertas en abanico, las cuatro cajas de Contabilidad o
    // las tres de Gestión Humana ocupan cuatro y tres columnas cada una, y el
    // cuadro desplegado medía 2.600 px: había que encogerlo al 56% y no se
    // leía un nombre. Cuando todo lo que cuelga de una caja son hojas (cajas
    // sin nada debajo), van una debajo de otra, colgadas de un riel lateral,
    // como en cualquier organigrama impreso. Una rama con hijos que a su vez
    // tienen hijos se sigue abriendo en abanico: ahí el abanico sí dice algo.
    //
    // Si una caja tiene de las dos cosas —ramas y dos o más hojas—, las ramas
    // se abren en abanico y las hojas se juntan en UNA columna apilada al
    // final (.org-ct-grupo). Es lo que pasa en el árbol de quién evalúa a
    // quién, donde de la Dirección de Operaciones cuelgan seis cajas.
    const pintar = (rama, nombrePadre, prof, enPila) => {
      if (soloOcupadas && !this._tienePersonas(rama)) return '';
      const plegado = rama.hijos.length > 0 && plegarSi(rama, prof);
      const visibles = plegado ? [] : rama.hijos
        .filter((h) => !soloOcupadas || this._tienePersonas(h));
      const hojas = visibles.filter((h) => h.hijos.length === 0);
      const pila = visibles.length >= 2 && hojas.length === visibles.length;
      const grupo = !pila && hojas.length >= 2;
      const de = (lista, apiladas) => lista
        .map((h) => pintar(h, rama.nodo.nombre, prof + 1, apiladas)).filter(Boolean).join('');
      let hijos;
      if (grupo) {
        const apiladas = de(hojas, true);
        hijos = de(visibles.filter((h) => h.hijos.length > 0), false)
          + (apiladas ? `<li class="org-ct-grupo"><ul class="org-ct-pila">${apiladas}</ul></li>` : '');
      } else {
        hijos = de(visibles, pila);
      }
      const caja = this._cajaCuadro(rama.nodo, nombrePadre, rama.hijos.length,
        plegado, plegado ? this._resumenRama(rama) : null,
        { fila: enPila, pilaDebajo: pila && !!hijos });
      return `<li>${caja}${hijos ? `<ul${pila ? ' class="org-ct-pila"' : ''}>${hijos}</ul>` : ''}</li>`;
    };

    const arbol = separado.ramas
      .map((r) => pintar(r, nombrePadreRaiz || null, 0, false)).filter(Boolean).join('');
    if (!arbol && !asesores.length) return '';

    const tira = asesores.length ? `
      <div class="org-asesores">
        <h3>Línea punteada con la Gerencia</h3>
        <div class="org-asesores-fila">
          ${asesores.map((n) => this._cajaCuadro(n, null, 0, false, null, { fila: true })).join('')}
        </div>
      </div>` : '';

    return `<div class="org-cuadro">${arbol ? `<ul class="org-ct">${arbol}</ul>` : ''}${tira}</div>`;
  },

  // Dos formas de caja con el mismo contenido:
  //   * la normal, vertical, con el número de gente en un círculo que se monta
  //     sobre el borde de arriba, justo donde llega la línea del jefe;
  //   * la FILA, horizontal y más baja, para las hojas apiladas y los asesores.
  // El círculo es el dato que se busca de un vistazo (cuánta gente hay), así
  // que va grande y solo; el nivel va escrito debajo del nombre, porque el
  // color nunca es el único canal.
  _cajaCuadro(n, nombrePadre, numHijos, plegado, resumen, forma = {}) {
    const personas = Number(n.personas) || 0;
    const esAsesor = n.nivel === 'asesor';
    const esJunta = n.nivel === 'junta';
    const vacia = personas === 0 && !esAsesor && !esJunta;

    // "Lo evalúa" solo donde aporta algo: en el árbol por evaluador el padre
    // YA es el evaluador, y en el de autoridad casi siempre coincide.
    const varios = orgVariosEvaluadores(n);
    const evaluador = varios
      ? `<span class="org-ct-eval" title="Lo evalúan: ${orgEscapeHtml(varios.lista)}.">${orgEscapeHtml(varios.corto)}</span>`
      : (this._modo !== 'evaluador' && n.evaluador_nombre && !esAsesor
        && n.evaluador_nombre !== nombrePadre)
        ? `<span class="org-ct-eval" title="La matriz de evaluación dice que a este cargo lo evalúa ${orgEscapeHtml(n.evaluador_nombre)}, que no es su jefe directo.">Lo evalúa ${orgEscapeHtml(n.evaluador_nombre)}</span>`
        : '';

    // La marca de nota significa "ojo, aquí hay algo que no cuadra". En los
    // asesores la nota solo dice que son externos, cosa que la caja ya grita
    // con su borde punteado y su "— externo": marcarlos a todos convertiría
    // la señal en adorno y escondería el único caso que importa.
    const nota = (n.nota && !esAsesor)
      ? `<span class="org-ct-nota" title="${orgEscapeHtml(n.nota)}">!</span>` : '';

    // Plegada, la rama se abre desde una píldora que dice qué hay escondido:
    // es el botón y el aviso a la vez. Abierta, basta un "−" sobre la línea.
    const nombreEsc = orgEscapeHtml(n.nombre);
    let pliegue = '';
    if (numHijos && plegado) {
      const r = resumen || { cajas: 0, personas: 0 };
      pliegue = `<button type="button" class="org-ct-pliegue org-ct-abrir" data-pliega="${orgEscapeHtml(n.codigo)}"
          aria-expanded="false" title="Mostrar lo que cuelga de aquí"
          aria-label="Mostrar lo que cuelga de ${nombreEsc}: ${r.cajas} ${r.cajas === 1 ? 'caja' : 'cajas'}, ${orgPersonas(r.personas)}"><span class="org-ct-abrir-mas" aria-hidden="true">+</span>${r.cajas} ${r.cajas === 1 ? 'caja' : 'cajas'} · ${orgPersonas(r.personas)}</button>`;
    } else if (numHijos) {
      pliegue = `<button type="button" class="org-ct-pliegue" data-pliega="${orgEscapeHtml(n.codigo)}"
          aria-expanded="true" title="Plegar esta rama"
          aria-label="Plegar lo que cuelga de ${nombreEsc}">−</button>`;
    }

    // La Junta no es planta (nadie de la Junta está en Empleados) y los
    // asesores son externos: un "0" en su círculo se leería como una caja
    // vacía. Llevan un ícono en su lugar.
    let circulo;
    if (esJunta) {
      circulo = '<span class="org-ct-num org-ct-num-icono" title="Órgano de gobierno: no se cuenta en la planta"><svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M3 8.2 10 4l7 4.2M4.5 8.8v6.4M8.2 8.8v6.4M11.8 8.8v6.4M15.5 8.8v6.4M3 16h14" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';
    } else if (esAsesor) {
      circulo = '<span class="org-ct-num org-ct-num-icono" title="Externo: no es planta de la empresa"><svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M8 5H5.5A1.5 1.5 0 0 0 4 6.5v8A1.5 1.5 0 0 0 5.5 16h8a1.5 1.5 0 0 0 1.5-1.5V12M11 4h5v5M16 4l-7 7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';
    } else {
      circulo = `<span class="org-ct-num${personas >= 100 ? ' org-ct-num-largo' : ''}" title="${orgPersonas(personas)} hoy en esta caja"><b>${personas}</b><span class="org-sr"> ${personas === 1 ? 'persona' : 'personas'}</span></span>`;
    }

    const sub = esAsesor ? 'Externo' : (ORG_NIVEL_CORTO[n.nivel] || n.nivel);

    const cargos = (n.cargos || []).length
      ? ` title="${orgEscapeHtml(n.cargos.join(' · '))}"` : '';

    const clases = ['org-ct-caja'];
    if (forma.fila) clases.push('org-fila');
    if (forma.pilaDebajo) clases.push('org-pila-padre');
    if (numHijos) clases.push('org-con-hijos');
    if (vacia) clases.push('org-vacia');
    if (plegado) clases.push('org-plegada');
    if (nota) clases.push('org-con-nota');

    return `<div class="${clases.join(' ')}" data-nivel="${orgEscapeHtml(n.nivel)}">
      ${nota}
      ${circulo}
      <div class="org-ct-texto">
        <div class="org-ct-nombre"${cargos}>${nombreEsc}</div>
        <span class="org-ct-sub">${orgEscapeHtml(sub)}</span>
        ${vacia ? '<span class="org-ct-vacia">Sin nadie hoy</span>' : ''}
      </div>
      ${evaluador}
      ${pliegue}
    </div>`;
  },

  // ----------------------------------------------------------------- lista

  _htmlLista(ramas, soloOcupadas) {
    const pintar = (rama, nombrePadre) => {
      if (soloOcupadas && !this._tienePersonas(rama)) return '';
      const hijos = rama.hijos
        .map((h) => pintar(h, rama.nodo.nombre)).filter(Boolean).join('');
      return `<li class="org-nodo">
        ${this._caja(rama.nodo, nombrePadre)}
        ${hijos ? `<ul class="org-hijos">${hijos}</ul>` : ''}
      </li>`;
    };
    const html = ramas.map((r) => pintar(r, null)).filter(Boolean).join('');
    return html ? `<ul class="org-rama">${html}</ul>` : '';
  },

  _caja(n, nombrePadre) {
    const personas = Number(n.personas) || 0;
    const esAsesor = n.nivel === 'asesor';
    const vacia = personas === 0 && !esAsesor && n.nivel !== 'junta';

    const cargos = (n.cargos || []).length
      ? `<div class="org-cargos">${n.cargos
          .map((c) => `<span class="org-cargo-chip">${orgEscapeHtml(c)}</span>`).join('')}</div>`
      : '';

    const varios = orgVariosEvaluadores(n);
    const evaluador = varios
      ? `<span class="org-excepcion">Lo evalúan: <strong>${orgEscapeHtml(varios.lista)}</strong></span>`
      : (this._modo !== 'evaluador' && n.evaluador_nombre && !esAsesor
        && n.evaluador_nombre !== nombrePadre)
        ? `<span class="org-excepcion">Lo evalúa: <strong>${orgEscapeHtml(n.evaluador_nombre)}</strong></span>`
        : '';

    // La Junta no es planta: un "0 personas" en su caja se leería como vacía.
    const conteo = n.nivel === 'junta' ? ''
      : esAsesor
      ? '<div class="org-conteo org-conteo-cero"><b>—</b><span>externo</span></div>'
      : `<div class="org-conteo${personas ? '' : ' org-conteo-cero'}">
           <b>${personas}</b><span>${personas === 1 ? 'persona' : 'personas'}</span>
         </div>`;

    return `<div class="org-caja${vacia ? ' org-vacia' : ''}" data-nivel="${orgEscapeHtml(n.nivel)}">
      <div class="org-caja-cuerpo">
        <div class="org-nombre">${orgEscapeHtml(n.nombre)}</div>
        <div class="org-sub">
          <span class="org-nivel">${orgEscapeHtml(ORG_NIVEL_LABEL[n.nivel] || n.nivel)}</span>
          ${evaluador}
          ${vacia ? '<span>Sin nadie en este cargo hoy</span>' : ''}
        </div>
        ${cargos}
        ${n.nota ? `<div class="org-nota">${orgEscapeHtml(n.nota)}</div>` : ''}
      </div>
      ${conteo}
    </div>`;
  },

  // ------------------------------------------------------- zoom y arrastre

  _zoomPaso(dir) {
    let i = 0;
    ORG_ZOOMS.forEach((z, k) => {
      if (Math.abs(z - this._zoom) < Math.abs(ORG_ZOOMS[i] - this._zoom)) i = k;
    });
    this._zoom = ORG_ZOOMS[Math.min(ORG_ZOOMS.length - 1, Math.max(0, i + dir))];
    this._aplicarZoom();
  },

  _aplicarZoom() {
    const cont = document.getElementById('org-arbol');
    cont.style.zoom = this._forma === 'cuadro' ? String(this._zoom) : '';
    document.getElementById('org-zoom-valor').textContent = Math.round(this._zoom * 100) + '%';
  },

  // Mide el cuadro a tamaño real sin tocar lo que se está viendo: se clona
  // fuera de pantalla en un contenedor de ancho cero, donde el min-width:100%
  // del cuadro se anula y queda solo su ancho natural.
  _medirCuadro(html) {
    const caja = document.createElement('div');
    caja.className = 'org-arbol';
    caja.style.cssText = 'position:absolute;left:-10000px;top:0;width:0;visibility:hidden';
    caja.innerHTML = html;
    document.body.appendChild(caja);
    const ct = caja.querySelector('.org-ct');
    const ancho = Math.max(ct ? ct.scrollWidth : 0, caja.scrollWidth, 1);
    caja.remove();
    return ancho;
  },

  _ajustar() {
    if (this._forma !== 'cuadro') return;
    const vp = document.getElementById('org-viewport');
    const natural = this._medirCuadro(document.getElementById('org-arbol').innerHTML);
    // Suelo del 45%: más abajo los nombres dejan de leerse y "ajustar"
    // devolvería una mancha. Si no cabe a ese tamaño, que se arrastre.
    const z = Math.min(1, Math.max(0.45, (vp.clientWidth - 24) / natural));
    this._zoom = Math.round(z * 100) / 100;
    this._aplicarZoom();
    vp.scrollLeft = Math.max(0, (vp.scrollWidth - vp.clientWidth) / 2);
  },

  _arrastrar() {
    const vp = document.getElementById('org-viewport');
    let activo = false;
    let movido = false;
    let x0 = 0; let y0 = 0; let sx = 0; let sy = 0;

    vp.addEventListener('pointerdown', (e) => {
      if (this._forma !== 'cuadro') return;
      // Un clic en el botón de plegar no es un arrastre.
      if (e.target.closest('button, a, input, select, textarea')) return;
      activo = true; movido = false;
      x0 = e.clientX; y0 = e.clientY;
      sx = vp.scrollLeft; sy = vp.scrollTop;
    });

    // En window y no en el viewport: si el puntero se sale del recuadro a
    // media arrastrada, el movimiento tiene que seguir hasta que se suelte.
    window.addEventListener('pointermove', (e) => {
      if (!activo) return;
      const dx = e.clientX - x0;
      const dy = e.clientY - y0;
      if (!movido) {
        if (Math.abs(dx) + Math.abs(dy) < 4) return;
        movido = true;
        vp.classList.add('is-arrastrando');
      }
      vp.scrollLeft = sx - dx;
      vp.scrollTop = sy - dy;
    });

    window.addEventListener('pointerup', () => {
      if (!activo) return;
      activo = false;
      vp.classList.remove('is-arrastrando');
    });
  },

  // ------------------------------------------------------------- impresión

  // El cuadro completo NO cabe legible en una carta: trece cajas de hoja en
  // 10,2 pulgadas útiles obligan a encogerlo al 38%, y a ese tamaño el papel
  // sale con manchas en vez de nombres. Así que se parte como se parte un
  // organigrama de verdad: una hoja de mapa general con las áreas plegadas y
  // su conteo, y detrás una hoja por área, cada una a tamaño legible.
  _hojasImpresion(ramas, soloOcupadas) {
    const limpias = this._separarAsesores(ramas).ramas;

    // Las áreas son lo que cuelga a profundidad 2: Junta (0) → Gerencia (1)
    // → Operaciones, Administrativa, Gestión Humana, Contabilidad (2).
    const areas = [];
    const juntar = (rama, prof, nombrePadre) => {
      if (prof === 2 && rama.hijos.length) { areas.push({ rama, nombrePadre }); return; }
      if (prof < 2) rama.hijos.forEach((h) => juntar(h, prof + 1, rama.nodo.nombre));
    };
    limpias.forEach((r) => juntar(r, 0, null));

    // Si el árbol no tiene esa forma (modo evaluador, datos a medio cargar),
    // una sola hoja con todo es mejor que partir por partir.
    if (!areas.length) {
      return [{ titulo: '', html: this._htmlCuadroDe(ramas, soloOcupadas, () => false) }];
    }

    const hojas = [{
      titulo: 'Mapa general',
      html: this._htmlCuadroDe(ramas, soloOcupadas, (r, prof) => prof >= 2),
    }];
    areas.forEach((a) => hojas.push({
      titulo: a.rama.nodo.nombre,
      html: this._htmlCuadroDe([a.rama], soloOcupadas, () => false, a.nombrePadre),
    }));
    return hojas;
  },

  // La hoja impresa lleva las dos cosas: el cuadro, que es lo que se cuelga
  // en la pared, y detrás la lista con sangría, que es la que sobrevive al
  // blanco y negro y permite buscar un cargo con el dedo.
  _imprimir() {
    if (!this._nodos) return;
    const ventana = window.open('', '_blank');
    if (!ventana) {
      alert('El navegador bloqueó la ventana de impresión. Permite las ventanas emergentes de este sitio.');
      return;
    }

    const soloOcupadas = document.getElementById('org-solo-ocupadas').checked;
    const ramas = this._arbol();

    const filas = [];
    const recorrer = (rama, prof) => {
      if (soloOcupadas && !this._tienePersonas(rama)) return;
      const n = rama.nodo;
      const personas = Number(n.personas) || 0;
      filas.push(`<tr>
        <td style="padding-left:${6 + prof * 18}px">${orgEscapeHtml(n.nombre)}</td>
        <td>${orgEscapeHtml(ORG_NIVEL_LABEL[n.nivel] || n.nivel)}</td>
        <td class="n">${n.nivel === 'asesor' ? '—' : personas}</td>
        <td>${orgEscapeHtml((orgVariosEvaluadores(n) || {}).lista || n.evaluador_nombre || '—')}</td>
      </tr>`);
      rama.hijos.forEach((h) => recorrer(h, prof + 1));
    };
    ramas.forEach((r) => recorrer(r, 0));

    // El cuadro se imprime siempre, se esté viendo o no: es el documento que
    // la gente espera cuando pulsa "Imprimir" en un organigrama. Cada hoja
    // se encoge lo suyo — 10,2 pulgadas útiles de una carta horizontal, a
    // 96 dpi — y casi todas caben al 100%.
    const hojas = this._hojasImpresion(ramas, soloOcupadas)
      .filter((h) => h.html)
      .map((h) => Object.assign({}, h, {
        escala: Math.min(1, Math.round((979 / this._medirCuadro(h.html)) * 100) / 100),
      }));

    const cuadros = hojas.map((h, i) => `
      ${i ? '<div class="salto"></div>' : ''}
      ${h.titulo ? `<h2 class="t2">${orgEscapeHtml(h.titulo)}</h2>` : ''}
      <div class="org-print" style="zoom:${h.escala}">${h.html}</div>`).join('');

    const sinUbicar = (this._sinUbicar || []);
    const totalSinUbicar = sinUbicar.reduce((s, f) => s + (Number(f.personas) || 0), 0);
    const hoy = new Date().toLocaleDateString('es-CO', { dateStyle: 'long' });

    const cuerpo = `
      <!-- Este @page va en el cuerpo a propósito: la plantilla fija carta
           vertical en su propia hoja de estilos, y una regla posterior es la
           única forma de ponerla horizontal sin tocar la plantilla. -->
      <style>@page { size: letter landscape; margin: 0; }</style>
      <h1>Organigrama</h1>
      <p class="sub">COMBUSES S.A. · Versión 02 del 29/10/2026 · Planta al ${orgEscapeHtml(hoy)}</p>
      ${cuadros}
      ${cuadros ? '<div class="salto"></div>' : ''}
      <h2 class="t2">Detalle por cargo</h2>
      <table class="org">
        <thead><tr><th>Cargo</th><th>Nivel</th><th>Personas</th><th>Lo evalúa</th></tr></thead>
        <tbody>${filas.join('')}</tbody>
      </table>
      ${totalSinUbicar ? `<p class="pie"><strong>${orgPersonas(totalSinUbicar)} sin caja:</strong> `
        + orgEscapeHtml(sinUbicar.map((f) => `${f.cargo} (${f.personas})`).join(' · '))
        + '. Son cargos activos que no corresponden a ninguna caja del organigrama.</p>' : ''}
      <p class="pie">El número de personas se cuenta contra el maestro de empleados activos el día de la
        impresión. Una caja en cero es una caja sin nadie hoy, no necesariamente una vacante abierta.</p>`;

    ventana.document.open();
    ventana.document.write(paginaImprimible({
      titulo: 'Organigrama Combuses',
      archivo: 'organigrama-combuses',
      estilos: `
        /* Carta horizontal: el cuadro crece a lo ancho, no a lo largo. */
        .page { width: 11in; min-height: 8.5in; padding: 0.4in; }
        body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 11pt; }
        h1 { font-size: 15pt; margin: 0 0 2px; }
        h2.t2 { font-size: 12pt; margin: 0 0 8px; }
        .sub { margin: 0 0 14px; color: #555; font-size: 10pt; }
        .salto { break-before: page; page-break-before: always; height: 0; }
        table { border-collapse: collapse; width: 100%; }
        .org th, .org td { border: 1px solid #bbb; padding: 4px 7px; font-size: 10pt; text-align: left; }
        .org th { background: #1f3864; color: #fff; }
        .org td.n { text-align: right; white-space: nowrap; }
        .pie { margin-top: 12px; font-size: 9pt; color: #555; }
        ${ORG_CSS_IMPRESION}
      `,
      cuerpoHtml: cuerpo,
    }));
    ventana.document.close();
  },
});

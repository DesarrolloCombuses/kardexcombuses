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

const ORG_NIVELES = [
  { key: 'junta', label: 'Junta Directiva' },
  { key: 'direccion', label: 'Gerencia y dirección' },
  { key: 'coordinacion', label: 'Coordinaciones y contaduría' },
  { key: 'liderazgo', label: 'Líderes, jefes y analistas' },
  { key: 'operativo', label: 'Auxiliares y personal operativo' },
  { key: 'asesor', label: 'Asesores (línea punteada)' },
];

const ORG_NIVEL_LABEL = ORG_NIVELES.reduce((m, n) => { m[n.key] = n.label; return m; }, {});

function orgEscapeHtml(v) {
  return String(v === null || v === undefined ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function orgPersonas(n) {
  return `${n} ${n === 1 ? 'persona' : 'personas'}`;
}

Router.register('organigrama', {
  title: 'Organigrama',

  async onEnter() {
    if (!this._bound) {
      document.getElementById('org-ver-autoridad')
        .addEventListener('click', () => this._cambiarModo('autoridad'));
      document.getElementById('org-ver-evaluador')
        .addEventListener('click', () => this._cambiarModo('evaluador'));
      document.getElementById('org-solo-ocupadas')
        .addEventListener('change', () => this._render());
      document.getElementById('org-imprimir')
        .addEventListener('click', () => this._imprimir());
      this._modo = 'autoridad';
      this._bound = true;
    }
    await this._load();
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
    this._pintarLeyenda();
    this._render();
  },

  _cambiarModo(modo) {
    if (this._modo === modo) return;
    this._modo = modo;
    const aut = document.getElementById('org-ver-autoridad');
    const ev = document.getElementById('org-ver-evaluador');
    aut.classList.toggle('is-on', modo === 'autoridad');
    ev.classList.toggle('is-on', modo === 'evaluador');
    aut.setAttribute('aria-selected', String(modo === 'autoridad'));
    ev.setAttribute('aria-selected', String(modo === 'evaluador'));
    this._render();
  },

  _pintarLeyenda() {
    document.getElementById('org-leyenda').innerHTML = ORG_NIVELES.map((n) => `
      <li data-nivel="${n.key}" style="--org-acento:${this._colorNivel(n.key)}">
        <i></i><span>${orgEscapeHtml(n.label)}</span>
      </li>`).join('');
  },

  // Los mismos colores de las convenciones del organigrama aprobado. Van en
  // el JS y no solo en el CSS porque la leyenda y la hoja impresa los
  // necesitan como valor, no como clase.
  _colorNivel(nivel) {
    return ({
      junta: '#2b2f7e',
      direccion: '#f28c28',
      coordinacion: '#4fb05c',
      liderazgo: '#6c70b8',
      operativo: '#a5a9d6',
      asesor: '#ffffff',
    })[nivel] || '#cbd2dc';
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

    // Una rama se oculta solo si NI ELLA ni ninguno de sus descendientes
    // tiene gente: esconder un jefe ocupado porque su caja está en cero
    // dejaría a sus equipos colgando de la nada.
    const tienePersonas = (rama) => (Number(rama.nodo.personas) || 0) > 0
      || rama.hijos.some(tienePersonas);

    const pintarRama = (rama, nombrePadre) => {
      if (soloOcupadas && !tienePersonas(rama)) return '';
      const hijos = rama.hijos
        .map((h) => pintarRama(h, rama.nodo.nombre)).filter(Boolean).join('');
      return `<li class="org-nodo">
        ${this._caja(rama.nodo, nombrePadre)}
        ${hijos ? `<ul class="org-hijos">${hijos}</ul>` : ''}
      </li>`;
    };

    const html = this._arbol().map((r) => pintarRama(r, null)).filter(Boolean).join('');
    document.getElementById('org-arbol').innerHTML =
      html ? `<ul class="org-rama">${html}</ul>`
           : '<p class="empty-note">No hay cajas que mostrar con este filtro.</p>';

    document.getElementById('org-nota-vista').textContent = this._modo === 'evaluador'
      ? 'Árbol armado con la matriz de responsables de evaluación: cada caja cuelga de quien la evalúa. '
        + 'Es la base del indicador 3 (cumplimiento de evaluaciones de desempeño). '
        + 'Compáralo con la línea de autoridad: donde los dos árboles difieren, hay un cargo cuyo jefe no es quien lo evalúa.'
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
  },

  _caja(n, nombrePadre) {
    const personas = Number(n.personas) || 0;
    const esAsesor = n.nivel === 'asesor';
    const vacia = personas === 0 && !esAsesor && n.nivel !== 'junta';

    const cargos = (n.cargos || []).length
      ? `<div class="org-cargos">${n.cargos
          .map((c) => `<span class="org-cargo-chip">${orgEscapeHtml(c)}</span>`).join('')}</div>`
      : '';

    // "Lo evalúa" solo donde aporta algo. En el árbol por evaluador el padre
    // YA es el evaluador, y en el de autoridad casi siempre coincide: ponerlo
    // en las 26 cajas lo convierte en ruido y esconde justo el caso raro.
    // Así, la única caja que lo muestra es la que no coincide.
    const evaluador = (this._modo !== 'evaluador' && n.evaluador_nombre && !esAsesor
      && n.evaluador_nombre !== nombrePadre)
      ? `<span class="org-excepcion">Lo evalúa: <strong>${orgEscapeHtml(n.evaluador_nombre)}</strong></span>`
      : '';

    const conteo = esAsesor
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

  // La hoja impresa no es una foto de la pantalla: es una lista jerárquica
  // con sangría, que es lo que sobrevive al blanco y negro de una impresora.
  _imprimir() {
    if (!this._nodos) return;
    const ventana = window.open('', '_blank');
    if (!ventana) {
      alert('El navegador bloqueó la ventana de impresión. Permite las ventanas emergentes de este sitio.');
      return;
    }

    const filas = [];
    const recorrer = (rama, prof) => {
      const n = rama.nodo;
      const personas = Number(n.personas) || 0;
      filas.push(`<tr>
        <td style="padding-left:${6 + prof * 18}px">${orgEscapeHtml(n.nombre)}</td>
        <td>${orgEscapeHtml(ORG_NIVEL_LABEL[n.nivel] || n.nivel)}</td>
        <td class="n">${n.nivel === 'asesor' ? '—' : personas}</td>
        <td>${orgEscapeHtml(n.evaluador_nombre || '—')}</td>
      </tr>`);
      rama.hijos.forEach((h) => recorrer(h, prof + 1));
    };
    this._arbol().forEach((r) => recorrer(r, 0));

    const sinUbicar = (this._sinUbicar || []);
    const totalSinUbicar = sinUbicar.reduce((s, f) => s + (Number(f.personas) || 0), 0);
    const hoy = new Date().toLocaleDateString('es-CO', { dateStyle: 'long' });

    const cuerpo = `
      <h1>Organigrama</h1>
      <p class="sub">COMBUSES S.A. · Versión 02 del 29/10/2026 · Planta al ${orgEscapeHtml(hoy)}</p>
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
        body{font-family:Arial,Helvetica,sans-serif;color:#111;font-size:11pt}
        h1{font-size:15pt;margin:0 0 2px}
        .sub{margin:0 0 14px;color:#555;font-size:10pt}
        table{border-collapse:collapse;width:100%}
        .org th,.org td{border:1px solid #bbb;padding:4px 7px;font-size:10pt;text-align:left}
        .org th{background:#1f3864;color:#fff}
        .org td.n{text-align:right;white-space:nowrap}
        .pie{margin-top:12px;font-size:9pt;color:#555}
      `,
      cuerpoHtml: cuerpo,
    }));
    ventana.document.close();
  },
});

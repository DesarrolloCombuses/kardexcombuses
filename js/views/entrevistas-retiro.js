// Entrevistas de retiro. El indicador 1 dice CUÁNTA gente se va; esto dice
// POR QUÉ, que es lo único sobre lo que se puede actuar.
//
// Dos caminos al mismo formulario, igual que el perfil público:
//  - Se le manda el link y la persona contesta desde su celular (medio 'link').
//  - La entrevista se hace cara a cara y el entrevistador la registra acá
//    (medio 'presencial'). Es lo que de verdad pasa con la mayoría de
//    conductores, y el formato lo contempla: tiene campo "Entrevistador(a)".
//
// Las preguntas NO viven acá: salen de js/entrevista-retiro-campos.js, la
// misma definición que usa el link público.
//
// La pantalla tiene dos mitades a propósito. Arriba, QUIÉN FALTA: los que se
// retiraron y no tienen entrevista. Sin esa mitad la pantalla solo mostraría
// las entrevistas que alguien se acordó de abrir, y nunca las que no --
// exactamente el problema que tiene hoy la carpeta de formatos en papel.

const ER_MESES_OPCIONES = [3, 6, 12, 24];

// Hoy en Colombia. new Date().toISOString() es UTC y Colombia es UTC-5, así
// que entre las 7pm y la medianoche devuelve mañana. Ese mismo error infló el
// ausentismo de noviembre del 2,07% real al 5,28%.
function erHoyColombia() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
}

function erFecha(iso) {
  if (!iso) return '—';
  const p = String(iso).slice(0, 10).split('-');
  if (p.length !== 3) return String(iso);
  return `${p[2]}/${p[1]}/${p[0]}`;
}

// La constancia: qué dijo Gestión Humana que iba a hacer con la entrevista al
// registrar el retiro. Es distinto de "medio", que dice cómo se contestó al
// final -- y la diferencia entre las dos es justo lo que hay que mirar:
// "le envié el link" + sin contestar a los 30 días es un link que no sirvió.
const ER_CONSTANCIA = {
  presencial: { etiqueta: 'Se hace presencial', clase: 'completo' },
  link_enviado: { etiqueta: 'Link enviado', clase: 'completo' },
  no_se_pudo: { etiqueta: 'No se pudo', clase: 'descartado' },
};

function erConstanciaHtml(e) {
  const c = ER_CONSTANCIA[e.gestion];
  if (!c) {
    // Sin constancia: nadie dijo nunca qué hizo con esta entrevista. Se marca
    // en rojo porque es el hueco real del proceso, no un detalle.
    return `<span class="tag descartado">Sin constancia</span>`
      + (e.origen === 'automatica'
        ? '<div class="er-meta">Se abrió sola al registrar el retiro</div>' : '');
  }
  return `<span class="tag ${c.clase}">${c.etiqueta}</span>`
    + (e.gestion === 'no_se_pudo' && e.gestion_motivo
      ? `<div class="er-meta">${erEsc(e.gestion_motivo)}</div>` : '');
}

// Los nombres están guardados en una sola columna y en el orden de nómina:
// APELLIDO APELLIDO NOMBRE NOMBRE. De los 1216 empleados, 892 tienen cuatro
// palabras, 273 tres, 39 cinco o más y 11 solo dos. Así que el nombre de pila
// es la tercera palabra, salvo cuando solo hay dos y entonces es la segunda.
//
// Antes se usaba la PRIMERA palabra, que es el primer apellido: el mensaje
// saludaba a la gente por el apellido. Es una convención, no una certeza -- en los que
// tienen cinco palabras puede fallar --, y por eso el mensaje de WhatsApp se
// deja escrito pero sin enviar: quien lo manda lo ve antes.
function erNombreDePila(nombre) {
  const p = String(nombre || '').trim().split(/\s+/).filter(Boolean);
  if (!p.length) return 'la persona';
  if (p.length === 1) return p[0];
  if (p.length === 2) return p[1];
  return p[2];
}

// wa.me exige el número con indicativo de país y sin nada más: ni "+", ni
// espacios, ni guiones. Devuelve null cuando lo guardado no es un celular
// colombiano -- un fijo de 7 dígitos o un campo con texto --, y entonces la
// pantalla no ofrece el botón en vez de abrir un WhatsApp a un número que no
// existe. De los 261 retirados del último año, 259 tienen celular.
function erCelularWhatsapp(telefono) {
  const d = String(telefono || '').replace(/[^0-9]/g, '');
  if (/^3[0-9]{9}$/.test(d)) return '57' + d;      // 3001234567
  if (/^573[0-9]{9}$/.test(d)) return d;           // 573001234567
  return null;
}

function erTelefonoBonito(telefono) {
  const d = String(telefono || '').replace(/[^0-9]/g, '').replace(/^57/, '');
  return d.length === 10 ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : String(telefono || '');
}

function erAntiguedad(ingreso, salida) {
  if (!ingreso || !salida) return '';
  const a = new Date(String(ingreso).slice(0, 10) + 'T00:00:00');
  const b = new Date(String(salida).slice(0, 10) + 'T00:00:00');
  const meses = Math.max(0, Math.round((b - a) / (1000 * 60 * 60 * 24 * 30.44)));
  if (meses < 1) return 'menos de 1 mes';
  if (meses < 12) return `${meses} ${meses === 1 ? 'mes' : 'meses'}`;
  const anios = Math.floor(meses / 12);
  const resto = meses % 12;
  return `${anios} ${anios === 1 ? 'año' : 'años'}${resto ? ` y ${resto} ${resto === 1 ? 'mes' : 'meses'}` : ''}`;
}

const EntrevistasRetiro = {
  // Sin este `title` el router no toca el encabezado -- mira
  // `if (titleEl && view.title)` en js/router.js -- y la pantalla se quedaba
  // con el título de la vista anterior: entrando desde Organigrama, la barra
  // de arriba decía "Organigrama" sobre las entrevistas de retiro.
  title: 'Entrevistas de retiro',

  _entrevistas: [],
  _pendientes: [],
  _resumen: {},
  _meses: 12,
  _detalle: null,
  _firmaColab: null,
  _firmaEntr: null,
  // Cuántas filas de "Falta la entrevista" se pintan. Empieza acotado porque
  // son 259 personas: la tabla completa empuja todo lo accionable fuera de
  // la pantalla y no se lee de todos modos.
  _faltanTope: 25,

  async onEnter() {
    await this._load();
    // Enlace profundo desde Empleados: al registrar un retiro y elegir "la
    // hago ahora, presencial", esa pantalla manda a #/entrevistas-retiro?id=…
    // y acá se abre el formulario de una. El router parte el hash en el "?"
    // (ver js/router.js), asi que la vista se monta normal.
    const m = location.hash.match(/[?&]id=([^&]+)/);
    if (!m) return;
    const id = decodeURIComponent(m[1]);
    // Se limpia el hash ANTES de abrir el formulario para que volver a esta
    // vista despues no lo reabra solo. Cambiar el hash a la misma vista no la
    // vuelve a montar: el router corta cuando current ya es esta.
    location.hash = '#/entrevistas-retiro';
    await this._llenarPresencial(id);
  },

  async _load() {
    const msg = document.getElementById('er-msg');
    msg.className = 'form-msg';
    msg.textContent = 'Cargando…';
    try {
      const [entrevistas, pendientes, resumen] = await Promise.all([
        DB.getEntrevistasRetiro(this._meses),
        DB.getEntrevistasRetiroPendientes(this._meses),
        DB.getResumenEntrevistasRetiro(this._meses),
      ]);
      this._entrevistas = entrevistas;
      this._pendientes = pendientes;
      this._resumen = resumen || {};
      msg.textContent = '';
      msg.classList.add('hidden');
      this._render();
    } catch (err) {
      msg.className = 'form-msg error';
      msg.textContent = 'No se pudo cargar: ' + err.message;
    }
  },

  _render() {
    this._pintarKpis();
    this._pintarFaltan();
    this._pintarGestion();
    this._pintarLista();
    this._pintarResumen();
    this._engancharToolbar();
  },

  // Cómo va el proceso, aparte de las respuestas. Se pinta aunque no haya
  // ninguna entrevista contestada: en ese caso es justamente lo único que hay
  // que mirar -- cuántas se abrieron y cuántas nadie gestionó.
  _pintarGestion() {
    const cont = document.getElementById('er-gestion');
    const g = (this._resumen || {}).gestion || {};
    const creadas = Number((this._resumen || {}).creadas) || 0;

    if (!creadas) {
      cont.innerHTML = `<p class="empty-note">Todavía no hay ninguna entrevista en el período.
        De aquí en adelante se abre sola cada vez que se registre una fecha de salida, y acá se ve
        qué se decidió con cada una.</p>`;
      return;
    }

    const sin = Number(g.sin_constancia) || 0;
    const fila = (n, etiqueta, nota) => `
      <div>
        <div class="card-value">${Number(n) || 0}</div>
        <div class="card-label">${etiqueta}</div>
        ${nota ? `<div class="er-meta">${nota}</div>` : ''}
      </div>`;

    cont.innerHTML = `
      <div class="er-cifras">
        ${fila(g.presencial, 'Se hacen presencial')}
        ${fila(g.link_enviado, 'Link enviado')}
        ${fila(g.no_se_pudo, 'No se pudieron hacer')}
        ${fila(sin, 'Sin constancia', sin ? 'Nadie dijo qué hizo con ellas' : '')}
      </div>
      ${sin ? `<p class="form-msg error" style="margin-top:0.8rem">Hay ${sin}
        ${sin === 1 ? 'entrevista' : 'entrevistas'} que nadie gestionó.
        Filtre por "Sin constancia" en la lista de abajo para verlas.</p>` : ''}
      <p class="empty-note">De las ${creadas} del período, ${Number(g.automaticas) || 0} se
        ${Number(g.automaticas) === 1 ? 'abrió' : 'abrieron'} solas al registrarse el retiro.
        "Link enviado" sin contestar a los 30 días es un link que no sirvió: ahí conviene llamar.</p>`;
  },

  _engancharToolbar() {
    const sel = document.getElementById('er-meses');
    if (sel && !sel.dataset.listo) {
      sel.innerHTML = ER_MESES_OPCIONES
        .map((m) => `<option value="${m}" ${m === this._meses ? 'selected' : ''}>Últimos ${m} meses</option>`).join('');
      sel.addEventListener('change', () => {
        this._meses = Number(sel.value);
        this._load();
      });
      sel.dataset.listo = '1';
    }
    ['er-buscar', 'er-filtro'].forEach((id) => {
      const el = document.getElementById(id);
      if (el && !el.dataset.listo) {
        el.addEventListener('input', () => this._pintarLista());
        el.addEventListener('change', () => this._pintarLista());
        el.dataset.listo = '1';
      }
    });
  },

  _pintarKpis() {
    const r = this._resumen;
    const promedios = (r.aspectos || []).filter((a) => a.promedio != null);
    const general = promedios.length
      ? (promedios.reduce((s, a) => s + Number(a.promedio) * Number(a.respuestas), 0)
         / promedios.reduce((s, a) => s + Number(a.respuestas), 0))
      : null;

    document.getElementById('er-kpi-retirados').textContent = r.retirados ?? '—';
    document.getElementById('er-kpi-respondidas').textContent = r.respondidas ?? '—';
    document.getElementById('er-kpi-cobertura').textContent =
      r.cobertura_pct == null ? '—' : `${Number(r.cobertura_pct).toFixed(1)}%`;
    document.getElementById('er-kpi-promedio').textContent =
      general == null ? '—' : general.toFixed(2);
  },

  // Los que se fueron y no tienen entrevista. Se ordenan por fecha de salida
  // descendente (lo trae así el servidor): los más recientes son los que
  // todavía se pueden alcanzar.
  _pintarFaltan() {
    const cont = document.getElementById('er-faltan');
    const resumen = document.getElementById('er-faltan-resumen');
    if (!this._pendientes.length) {
      resumen.textContent = 'Toda la gente que se retiró en el período tiene su entrevista abierta.';
      cont.innerHTML = '';
      return;
    }

    resumen.innerHTML = `<strong>${this._pendientes.length}</strong> `
      + `${this._pendientes.length === 1 ? 'persona se retiró' : 'personas se retiraron'} en el período `
      + 'y no tienen entrevista de retiro. Abrir una genera el link para enviarle, '
      + 'o se puede registrar la entrevista presencial.';

    // Vienen ordenadas por fecha de salida descendente: las primeras son las
    // que todavía se pueden alcanzar, y por eso el tope corta por el final.
    const visibles = this._pendientes.slice(0, this._faltanTope);
    const ocultas = this._pendientes.length - visibles.length;

    const filas = visibles.map((p) => `
      <tr>
        <td data-label="Quién">
          <div class="er-persona">
            <div class="er-nombre">${erEsc(p.nombre)}</div>
            <div class="er-meta">${erEsc(p.cargo || 'Sin cargo')}${p.area ? ` · ${erEsc(p.area)}` : ''}</div>
          </div>
        </td>
        <td data-label="Salió" class="er-col-fecha">
          <div class="er-persona">
            <div>${erFecha(p.fecha_salida)}</div>
            <div class="er-meta">${p.dias_desde_salida != null ? `hace ${p.dias_desde_salida} día(s)` : ''}</div>
          </div>
        </td>
        <td data-label="Alcanzó a estar">${erEsc(erAntiguedad(p.fecha_ingreso, p.fecha_salida) || '—')}</td>
        <td data-label="Motivo registrado">${erEsc(p.motivo_renuncia || '—')}</td>
        <td class="er-acciones">
          <button type="button" class="btn-secondary btn-sm" data-er-abrir="${p.employee_id}">Abrir entrevista</button>
        </td>
      </tr>`).join('');

    // El <colgroup> es lo que impide que la tabla se desborde: con anchos
    // declarados y "table-layout: fixed" el navegador reparte el espacio que
    // hay en vez de estirar la tabla hasta que quepa el texto más largo. Sin
    // esto, un nombre completo y un "SERVICIOS GENERALES · ADMINISTRATIVA"
    // sin partir empujaban la última columna fuera del panel.
    cont.innerHTML = `
      <div class="table-wrap er-cards">
        <table class="er-tabla">
          <colgroup>
            <col style="width:31%"><col style="width:15%"><col style="width:13%">
            <col style="width:25%"><col style="width:16%">
          </colgroup>
          <thead><tr>
            <th>Quién</th><th>Salió</th><th>Alcanzó a estar</th>
            <th>Motivo registrado</th><th></th>
          </tr></thead>
          <tbody>${filas}</tbody>
        </table>
      </div>
      ${ocultas > 0 ? `<p class="er-mas">
        <button type="button" class="btn-secondary btn-sm" id="er-faltan-mas">Ver ${ocultas} más</button>
        <span class="empty-note">Se muestran las ${visibles.length} salidas más recientes, que son las
          que todavía se alcanzan a entrevistar.</span>
      </p>` : ''}`;

    cont.querySelectorAll('[data-er-abrir]').forEach((b) => {
      b.addEventListener('click', () => this._abrirEntrevista(b.dataset.erAbrir));
    });
    document.getElementById('er-faltan-mas')?.addEventListener('click', () => {
      this._faltanTope = this._pendientes.length;
      this._pintarFaltan();
    });
  },

  _pintarLista() {
    const cont = document.getElementById('er-lista');
    const texto = (document.getElementById('er-buscar')?.value || '').trim().toLowerCase();
    const filtro = document.getElementById('er-filtro')?.value || 'todas';

    const lista = this._entrevistas.filter((e) => {
      if (filtro === 'pendientes' && e.estado !== 'pendiente') return false;
      if (filtro === 'respondidas' && e.estado !== 'respondida') return false;
      if (filtro === 'sin-constancia' && e.gestion) return false;
      if (!texto) return true;
      return [e.nombre, e.cedula, e.cargo, e.ruta_zona, e.razon_principal]
        .filter(Boolean).join(' ').toLowerCase().includes(texto);
    });

    if (!lista.length) {
      cont.innerHTML = '<p class="empty-note">No hay entrevistas que coincidan.</p>';
      return;
    }

    const filas = lista.map((e) => {
      const etiqueta = e.estado === 'respondida'
        ? `<span class="tag completo">Contestada</span>`
        : (e.link_vencido
          ? `<span class="tag descartado">Link vencido</span>`
          : `<span class="tag pendiente">Esperando respuesta</span>`);
      const medio = e.estado === 'respondida'
        ? `<div class="er-meta">${e.medio === 'presencial' ? 'Presencial' : 'Por el link'} · ${erFecha(e.fecha_entrevista)}</div>`
        : '';
      // "Compartir el link" es la acción principal mientras nadie ha
      // contestado, así que se ve como tal. Antes decía solo "Link", en gris
      // y del mismo tamaño que "Registrar": era el botón más importante de la
      // pantalla disfrazado del menos importante.
      const acciones = e.estado === 'respondida'
        ? `<button type="button" class="btn-secondary btn-sm" data-er-ver="${e.id}">Ver respuestas</button>`
        // Sin icono a propósito: con el icono, "Compartir link" ya no cabe en
        // una línea dentro de la columna y se parte en dos. El botón se
        // distingue por el color y por ir primero, no por el adorno.
        : `<button type="button" class="btn-sm" data-er-link="${e.id}">Compartir link</button>
           <button type="button" class="btn-secondary btn-sm" data-er-llenar="${e.id}">Registrar presencial</button>`;
      return `
        <tr>
          <td data-label="Quién">
            <div class="er-persona">
              <div class="er-nombre">${erEsc(e.nombre)}</div>
              <div class="er-meta">${erEsc(e.cargo || 'Sin cargo')}${e.ruta_zona ? ` · ${erEsc(e.ruta_zona)}` : ''}</div>
              <div class="er-meta">Salió el ${erFecha(e.fecha_retiro)}</div>
            </div>
          </td>
          <td data-label="Estado"><div class="er-persona">${etiqueta}${medio}</div></td>
          <td data-label="Constancia"><div class="er-persona">${erConstanciaHtml(e)}</div></td>
          <td data-label="Razón principal">${erEsc(e.razon_principal || '—')}</td>
          <td data-label="Calificación" class="er-col-num">${e.promedio == null ? '—' : Number(e.promedio).toFixed(2)}</td>
          <td class="er-acciones">${acciones}</td>
        </tr>`;
    }).join('');

    // La fecha de retiro dejó de ser columna propia y pasó a ir debajo del
    // nombre: eran siete columnas para un panel que no da para siete, y la
    // fecha se lee igual de bien al lado de la persona a la que pertenece.
    cont.innerHTML = `
      <div class="table-wrap er-cards">
        <table class="er-tabla">
          <colgroup>
            <col style="width:27%"><col style="width:15%"><col style="width:15%">
            <col style="width:18%"><col style="width:10%"><col style="width:15%">
          </colgroup>
          <thead><tr>
            <th>Quién</th><th>Estado</th><th>Constancia</th>
            <th>Razón principal</th><th>Nota<br><small>de 1 a 5</small></th><th></th>
          </tr></thead>
          <tbody>${filas}</tbody>
        </table>
      </div>`;

    cont.querySelectorAll('[data-er-ver]').forEach((b) =>
      b.addEventListener('click', () => this._verDetalle(b.dataset.erVer)));
    cont.querySelectorAll('[data-er-link]').forEach((b) =>
      b.addEventListener('click', () => this._verLink(b.dataset.erLink)));
    cont.querySelectorAll('[data-er-llenar]').forEach((b) =>
      b.addEventListener('click', () => this._llenarPresencial(b.dataset.erLlenar)));
  },

  // El resumen: para esto sirve todo lo demás. Se pinta solo con las
  // entrevistas CONTESTADAS -- una abierta y sin responder no explica nada.
  _pintarResumen() {
    const r = this._resumen;
    const cont = document.getElementById('er-resumen');

    if (!r.respondidas) {
      cont.innerHTML = `<p class="empty-note">Todavía no hay entrevistas contestadas en el período.
        Cuando haya, acá aparecen las razones de salida ordenadas, el promedio de cada aspecto
        y cuántos recomendarían la empresa.</p>`;
      return;
    }

    const total = Number(r.respondidas) || 1;
    const razones = (r.razones || []).map((x) => {
      const pct = (100 * Number(x.n) / total);
      return `
        <div class="er-barra-fila">
          <div class="er-barra-label">${erEsc(x.razon)}</div>
          <div class="er-barra-pista"><div class="er-barra-valor" style="width:${pct.toFixed(1)}%"></div></div>
          <div class="er-barra-n">${x.n} · ${pct.toFixed(0)}%</div>
        </div>`;
    }).join('');

    // Ordenados del peor al mejor (lo hace el servidor): lo que hay que
    // arreglar va primero, no lo que salió bien.
    const nombreAspecto = (id) => (ER_ASPECTOS.find((a) => a.id === id) || {}).label || id;
    const aspectos = (r.aspectos || []).map((a) => {
      const v = Number(a.promedio);
      const tono = v < 3 ? 'malo' : (v < 4 ? 'regular' : 'bueno');
      return `
        <div class="er-barra-fila">
          <div class="er-barra-label">${erEsc(nombreAspecto(a.aspecto))}</div>
          <div class="er-barra-pista"><div class="er-barra-valor" data-tono="${tono}" style="width:${(100 * v / 5).toFixed(1)}%"></div></div>
          <div class="er-barra-n">${v.toFixed(2)} <span class="muted">(${a.respuestas})</span></div>
        </div>`;
    }).join('');

    const rec = r.recomendaria || {};
    const vol = r.volveria || {};
    const conResp = (Number(rec.si) || 0) + (Number(rec.no) || 0);
    const pctRec = conResp ? (100 * (Number(rec.si) || 0) / conResp) : null;

    cont.innerHTML = `
      <div class="er-resumen-grid">
        <div class="panel-card">
          <div class="section-heading"><h3>Por qué se van</h3></div>
          <div class="er-barras">${razones || '<p class="empty-note">Sin respuestas.</p>'}</div>
          <p class="empty-note">Sobre ${total} ${total === 1 ? 'entrevista contestada' : 'entrevistas contestadas'}.</p>
        </div>

        <div class="panel-card">
          <div class="section-heading"><h3>Qué calificaron peor</h3></div>
          <div class="er-barras">${aspectos || '<p class="empty-note">Sin calificaciones.</p>'}</div>
          <p class="empty-note">Promedio de 1 a 5, del peor al mejor. Entre paréntesis, cuántas personas
            calificaron ese aspecto: un promedio de una sola respuesta no es una tendencia.</p>
        </div>

        <div class="panel-card">
          <div class="section-heading"><h3>Qué dicen de la empresa</h3></div>
          <div class="er-cifras">
            <div>
              <div class="card-value">${pctRec == null ? '—' : pctRec.toFixed(0) + '%'}</div>
              <div class="card-label">La recomendaría como lugar de trabajo</div>
              <div class="er-meta">${rec.si || 0} sí · ${rec.no || 0} no${rec.sin_responder ? ` · ${rec.sin_responder} sin responder` : ''}</div>
            </div>
            <div>
              <div class="card-value">${(Number(vol.si) || 0) + (Number(vol.tal_vez) || 0)}</div>
              <div class="card-label">Volverían a trabajar aquí (sí o tal vez)</div>
              <div class="er-meta">${vol.si || 0} sí · ${vol.tal_vez || 0} tal vez · ${vol.no || 0} no${vol.sin_responder ? ` · ${vol.sin_responder} sin responder` : ''}</div>
            </div>
          </div>
          <p class="empty-note">El formato pide nombre y firma, así que estas respuestas no son anónimas.
            Una encuesta firmada califica más alto que una anónima, siempre: conviene leerla sabiéndolo.</p>
        </div>
      </div>`;
  },

  // --- Crear y enviar el link ----------------------------------------------
  async _abrirEntrevista(employeeId) {
    const persona = this._pendientes.find((p) => p.employee_id === employeeId);
    if (!persona) return;
    if (!confirm(`¿Abrir la entrevista de retiro de ${persona.nombre}?`)) return;

    Loading.show('Abriendo entrevista…');
    try {
      // El "entrevistador" se deja VACÍO a propósito: quien abre la entrevista
      // no es necesariamente quien la hace, y si la persona la contesta sola
      // por el link no hubo entrevistador. Poner aquí el nombre de quien dio
      // clic haría que el documento impreso de una encuesta autocontestada
      // dijera que alguien la entrevistó. Quién la abrió queda igual
      // registrado, en creada_por_email.
      const res = await DB.crearEntrevistaRetiro(employeeId);
      await this._load();
      this._modalLink({ nombre: res.nombre, token: res.token, vencido: false,
                        telefono: res.telefono, correo: res.email_personal });
    } catch (err) {
      alert('No se pudo abrir: ' + err.message);
    } finally {
      Loading.hide();
    }
  },

  async _verLink(id) {
    Loading.show('Buscando el link…');
    try {
      const d = await DB.getEntrevistaRetiro(id);
      this._modalLink({ nombre: d.nombre, token: d.token, vencido: d.link_vencido,
                        id, expira: d.token_expira_at,
                        telefono: d.telefono, correo: d.email_personal });
    } catch (err) {
      alert('No se pudo abrir: ' + err.message);
    } finally {
      Loading.hide();
    }
  },

  _urlEntrevista(token) {
    const url = new URL('entrevista-retiro.html', window.location.href);
    url.searchParams.set('t', token);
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

  // Recibe un objeto y no cinco argumentos sueltos porque ya eran cinco y
  // ahora son siete: con posiciones, un `_modalLink(nombre, token, false)`
  // desde otro sitio dejaría el teléfono en el puesto equivocado sin que
  // nada avise.
  _modalLink({ nombre, token, vencido, id, expira, telefono, correo }) {
    const url = this._urlEntrevista(token);
    const puedeCompartir = typeof navigator.share === 'function';
    const nombreCorto = erNombreDePila(nombre);
    const wa = erCelularWhatsapp(telefono);
    const texto = `Hola ${nombreCorto}, le escribimos de Gestión Humana de COMBUSES. `
      + 'Antes de cerrar su salida queremos saber cómo le fue trabajando con nosotros. '
      + 'Son unos minutos desde el celular y el link sirve una sola vez:\n\n' + url;

    document.getElementById('modal-body').innerHTML = `
      <div class="modal-header">
        <span class="modal-header-fecha">Entrevista de retiro — ${erEsc(nombre)}</span>
      </div>
      <div class="modal-section">
        ${vencido ? `<p class="form-msg error">Este link ya venció y no se puede contestar.
          Renuévalo para poder reenviarlo.</p>` : ''}
        <p class="prose-p">Envíale este link a ${erEsc(nombreCorto)} por WhatsApp o correo.
          Lo abre sin usuario ni contraseña, y <strong>solo funciona una vez</strong>: cuando lo
          envíe, el link deja de servir y nadie más podrá ver lo que respondió.</p>

        <div class="er-link-caja">
          <input type="text" id="er-link-input" value="${erEsc(url)}" readonly />
          <button type="button" class="btn-secondary" id="er-link-copiar">Copiar</button>
        </div>
        ${expira ? `<p class="empty-note">Vence el ${erFecha(String(expira).slice(0, 10))}.</p>` : ''}

        <div class="er-link-botones">
          ${wa ? `<a class="btn-wa" id="er-link-wa" target="_blank" rel="noopener"
                href="https://wa.me/${wa}?text=${encodeURIComponent(texto)}">Enviar por WhatsApp</a>`
            : '<span class="empty-note">No hay un celular registrado para enviarlo por WhatsApp.</span>'}
          ${correo ? `<a class="btn-secondary" id="er-link-correo"
                href="mailto:${encodeURIComponent(correo)}?subject=${encodeURIComponent('Entrevista de retiro — COMBUSES')}&body=${encodeURIComponent(texto)}">Enviar por correo</a>` : ''}
          ${puedeCompartir ? '<button type="button" class="btn-secondary" id="er-link-compartir">Compartir…</button>' : ''}
          ${id ? '<button type="button" class="btn-secondary" id="er-link-renovar">Renovar el link</button>' : ''}
        </div>
        ${wa ? `<p class="empty-note">Va al ${erEsc(erTelefonoBonito(telefono))}, que es el número que
          tiene registrado en Empleados. Si cambió de número, cópialo y mándalo al nuevo.</p>` : ''}

        <p id="er-link-msg" class="form-msg"></p>
        <p class="empty-note">El link lleva un código aleatorio, no la cédula. Es a propósito:
          estas respuestas califican al jefe inmediato, y una cédula la conoce cualquiera.</p>
      </div>`;

    document.getElementById('modal-backdrop').classList.remove('hidden');

    const input = document.getElementById('er-link-input');
    const msg = document.getElementById('er-link-msg');
    document.getElementById('er-link-copiar').addEventListener('click', async () => {
      const ok = await this._copiarTexto(url);
      msg.className = ok ? 'form-msg success' : 'form-msg error';
      msg.textContent = ok ? 'Link copiado.' : 'No se pudo copiar: selecciónalo y cópialo a mano.';
      if (!ok) { input.focus(); input.select(); }
    });
    document.getElementById('er-link-compartir')?.addEventListener('click', () => {
      navigator.share({ title: 'Entrevista de retiro — COMBUSES', text: texto }).catch(() => {});
    });
    document.getElementById('er-link-renovar')?.addEventListener('click', async () => {
      if (!confirm('Se genera un link NUEVO y el anterior deja de funcionar. ¿Continuar?')) return;
      try {
        const res = await DB.renovarTokenEntrevistaRetiro(id);
        await this._load();
        this._modalLink({ nombre, token: res.token, vencido: false, id, telefono, correo });
      } catch (err) {
        msg.className = 'form-msg error';
        msg.textContent = 'No se pudo renovar: ' + err.message;
      }
    });
  },

  // --- Registrar la entrevista presencial ----------------------------------
  async _llenarPresencial(id) {
    Loading.show('Abriendo el formulario…');
    let d;
    try {
      d = await DB.getEntrevistaRetiro(id);
    } catch (err) {
      Loading.hide();
      alert('No se pudo abrir: ' + err.message);
      return;
    }
    let nombreQuien = d.entrevistador;
    if (!nombreQuien) {
      try { nombreQuien = await DB.getMyDisplayName(); } catch { nombreQuien = ''; }
    }
    Loading.hide();
    this._detalle = d;

    document.getElementById('modal-body').innerHTML = `
      <div class="modal-header">
        <span class="modal-header-fecha">Entrevista de retiro — ${erEsc(d.nombre)}</span>
      </div>
      <div class="modal-section">
        <p class="prose-p">Entrevista presencial: la registras tú, no la persona.
          Si ya le enviaste el link y lo va a contestar, mejor espera — al guardar acá,
          el link deja de servir.</p>
        <dl class="er-identidad">
          <div><dt>Cargo</dt><dd>${erEsc(d.cargo || '—')}</dd></div>
          <div><dt>Ruta o zona</dt><dd>${erEsc(d.ruta_zona || '—')}</dd></div>
          <div><dt>Ingresó</dt><dd>${erFecha(d.fecha_ingreso)}</dd></div>
          <div><dt>Se retiró</dt><dd>${erFecha(d.fecha_retiro)}</dd></div>
        </dl>
        <form id="er-pres-form" class="form">
          <div class="fieldset-grid">
            <label>Entrevistador(a)
              <input type="text" id="er-pres-entrevistador" value="${erEsc(nombreQuien || '')}" />
            </label>
            <label>Fecha de la entrevista
              <input type="date" id="er-pres-fecha" value="${erHoyColombia()}" max="${erHoyColombia()}" />
            </label>
          </div>
          <div id="er-pres-secciones"></div>
          <fieldset class="er-seccion">
            <legend>6. Cierre</legend>
            <p class="er-confidencial"><strong>Confidencialidad:</strong> la información suministrada
              será usada únicamente para mejorar nuestros procesos.</p>
            <div class="er-firmas">
              <div class="er-firma-bloque">
                <span class="er-label">Firma del colaborador</span>
                <canvas id="er-pres-firma-colab" class="signature-canvas"></canvas>
                <div class="er-firma-acciones">
                  <button type="button" class="btn-secondary btn-sm" data-er-limpiar="colab">Borrar</button>
                </div>
              </div>
              <div class="er-firma-bloque">
                <span class="er-label">Firma del entrevistador(a)</span>
                <canvas id="er-pres-firma-entr" class="signature-canvas"></canvas>
                <div class="er-firma-acciones">
                  <button type="button" class="btn-secondary btn-sm" data-er-limpiar="entr">Borrar</button>
                </div>
              </div>
            </div>
            ${d.firma_colaborador || d.firma_entrevistador ? `<p class="empty-note">
              Ya hay firma guardada. Si dejas los recuadros en blanco, se conserva la anterior.</p>` : ''}
          </fieldset>
          <button type="submit" class="btn-block"><span>Guardar la entrevista</span></button>
          <p id="er-pres-msg" class="form-msg"></p>
        </form>
      </div>`;

    document.getElementById('er-pres-secciones').innerHTML =
      erFormularioHtml(d, d.calificaciones || {}, 'er', 2);
    erEngancharOtros('er');
    erEngancharMarcas();

    document.getElementById('modal-backdrop').classList.remove('hidden');

    this._firmaColab = new SignaturePad(document.getElementById('er-pres-firma-colab'));
    this._firmaEntr = new SignaturePad(document.getElementById('er-pres-firma-entr'));
    document.querySelectorAll('[data-er-limpiar]').forEach((b) => {
      b.addEventListener('click', () => {
        (b.dataset.erLimpiar === 'colab' ? this._firmaColab : this._firmaEntr).clear();
      });
    });

    document.getElementById('er-pres-form').addEventListener('submit', (e) => {
      e.preventDefault();
      this._guardarPresencial(id);
    });
  },

  async _guardarPresencial(id) {
    const msg = document.getElementById('er-pres-msg');

    // Lo mismo que se le exige a quien contesta por el link. Si acá se pudiera
    // guardar incompleto, la mitad de las entrevistas del mes tendría los
    // datos del tablero y la otra mitad no, según quién la hizo.
    const faltan = erFaltantes('er');
    if (faltan.length) {
      msg.className = 'form-msg error';
      msg.textContent = erMarcarFaltantes(faltan);
      if (faltan[0].el) faltan[0].el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    erMarcarFaltantes([]);

    const { datos, calificaciones } = erLeerFormulario('er');

    Loading.show('Guardando…');
    try {
      await DB.guardarEntrevistaRetiroPresencial({
        id,
        datos,
        calificaciones,
        entrevistador: document.getElementById('er-pres-entrevistador').value.trim() || null,
        fechaEntrevista: document.getElementById('er-pres-fecha').value || null,
        firmaColaborador: this._firmaColab && !this._firmaColab.isEmpty() ? this._firmaColab.toDataURL() : null,
        firmaEntrevistador: this._firmaEntr && !this._firmaEntr.isEmpty() ? this._firmaEntr.toDataURL() : null,
      });
      document.getElementById('modal-backdrop').classList.add('hidden');
      await this._load();
    } catch (err) {
      msg.className = 'form-msg error';
      msg.textContent = 'No se pudo guardar: ' + err.message;
    } finally {
      Loading.hide();
    }
  },

  // --- Ver una entrevista contestada ---------------------------------------
  async _verDetalle(id) {
    Loading.show('Abriendo…');
    let d;
    try {
      d = await DB.getEntrevistaRetiro(id);
    } catch (err) {
      Loading.hide();
      alert('No se pudo abrir: ' + err.message);
      return;
    }
    Loading.hide();
    this._detalle = d;

    const c = erContarRespondidas(d, d.calificaciones || {});
    // Dice "no aplica" y no "sin responder" porque desde que las
    // calificaciones son obligatorias ya no hay otra forma de que falte una:
    // o la persona puso un numero, o marco "No aplica". Las dos se guardan
    // igual -- sin fila -- y por eso ninguna entra al promedio.
    const cal = (aspectos) => aspectos.map((a) => {
      const v = (d.calificaciones || {})[a.id];
      return `<tr><td>${erEsc(a.label)}</td><td class="er-det-valor">${v == null ? '<span class="muted">no aplica</span>' : `${v} / 5`}</td></tr>`;
    }).join('');

    const respuesta = (etiqueta, valor) => `
      <div class="er-det-bloque">
        <div class="er-det-label">${erEsc(etiqueta)}</div>
        <div class="er-det-texto">${valor ? erEsc(valor).replace(/\n/g, '<br>') : '<span class="muted">Sin responder</span>'}</div>
      </div>`;

    document.getElementById('modal-body').innerHTML = `
      <div class="modal-header">
        <span class="modal-header-fecha">Entrevista de retiro — ${erEsc(d.nombre)}</span>
      </div>
      <div class="modal-section">
        <dl class="er-identidad">
          <div><dt>Cédula</dt><dd>${erEsc(d.cedula || '—')}</dd></div>
          <div><dt>Cargo</dt><dd>${erEsc(d.cargo || '—')}</dd></div>
          <div><dt>Ruta o zona</dt><dd>${erEsc(d.ruta_zona || '—')}</dd></div>
          <div><dt>Ingresó</dt><dd>${erFecha(d.fecha_ingreso)}</dd></div>
          <div><dt>Se retiró</dt><dd>${erFecha(d.fecha_retiro)}</dd></div>
          <div><dt>Alcanzó a estar</dt><dd>${erEsc(erAntiguedad(d.fecha_ingreso, d.fecha_retiro) || '—')}</dd></div>
          <div><dt>Entrevista</dt><dd>${erFecha(d.fecha_entrevista)} · ${d.medio === 'presencial' ? 'presencial' : 'por el link'}</dd></div>
          <div><dt>Entrevistador(a)</dt><dd>${erEsc(d.entrevistador || '—')}</dd></div>
          <div><dt>Se abrió</dt><dd>${d.origen === 'automatica'
            ? 'sola, al registrarse el retiro' : 'a mano, desde este módulo'}</dd></div>
          <div><dt>Constancia</dt><dd>${(ER_CONSTANCIA[d.gestion] || {}).etiqueta || 'sin constancia'}${
            d.gestion === 'no_se_pudo' && d.gestion_motivo
              ? ` — ${erEsc(d.gestion_motivo)}` : ''}</dd></div>
        </dl>

        <p class="empty-note">Contestó ${c.respondidas} de ${c.preguntas} preguntas
          y ${c.calificados} de ${c.aspectos} calificaciones.</p>

        <div class="section-heading"><h3>2. Motivo del retiro</h3></div>
        ${respuesta('Tipo de salida', d.tipo_salida)}
        ${respuesta('Razón principal', d.razon_principal)}
        ${respuesta('¿Qué fue lo que más influyó en su decisión?', d.influyo)}
        ${respuesta('¿Hubo algo que la compañía pudo hacer para que se quedara?', d.pudo_hacer)}

        <div class="section-heading"><h3>3. Su experiencia en el trabajo</h3></div>
        <div class="table-wrap"><table><tbody>${cal(ER_ASPECTOS_TRABAJO)}</tbody></table></div>

        <div class="section-heading"><h3>4. Relación con el equipo y la compañía</h3></div>
        <div class="table-wrap"><table><tbody>${cal(ER_ASPECTOS_EQUIPO)}</tbody></table></div>

        <div class="section-heading"><h3>5. Sus opiniones</h3></div>
        ${respuesta('¿Qué fue lo mejor de trabajar en COMBUSES?', d.lo_mejor)}
        ${respuesta('¿Qué cambiaría o mejoraría?', d.cambiaria)}
        ${respuesta('¿Recomendaría COMBUSES como lugar de trabajo?', d.recomendaria)}
        ${respuesta('¿Por qué?', d.recomendaria_por_que)}
        ${respuesta('¿Volvería a trabajar con nosotros?', d.volveria)}
        ${respuesta('Comentario o sugerencia adicional', d.comentario)}

        <div class="section-heading"><h3>Entrevista firmada en papel</h3></div>
        <p class="empty-note">Lo de arriba es la transcripción. Si la entrevista
          se hizo en papel, adjunte acá el documento con las firmas: el día que
          alguien discuta lo que dijo, lo que vale es la hoja firmada.</p>
        <div id="er-det-escaneo"></div>

        <div style="display:flex; gap:0.6rem; margin-top:1.25rem; flex-wrap:wrap">
          <button type="button" class="btn-secondary" id="er-det-imprimir">Imprimir / PDF</button>
          <button type="button" class="btn-secondary" id="er-det-editar">Corregir</button>
          <button type="button" class="btn-secondary btn-sm" id="er-det-borrar">Eliminar</button>
        </div>
        <p id="er-det-msg" class="form-msg"></p>
      </div>`;

    document.getElementById('modal-backdrop').classList.remove('hidden');
    document.getElementById('er-det-imprimir').addEventListener('click', () => this._imprimir(d));
    document.getElementById('er-det-editar').addEventListener('click', () => this._llenarPresencial(id));
    document.getElementById('er-det-borrar').addEventListener('click', () => this._borrar(id, d.nombre));
    this._pintarEscaneo(id, d);
  },

  // El adjunto se pinta aparte porque la URL del archivo se pide firmada y
  // vence: hay que armarla cada vez que se abre el detalle, no guardarla.
  async _pintarEscaneo(id, d) {
    const caja = document.getElementById('er-det-escaneo');
    if (!caja) return;

    if (!d.escaneo_path) {
      caja.innerHTML = `
        <label class="er-label" for="er-det-archivo">Adjuntar el escaneo (PDF o foto)</label>
        <input type="file" id="er-det-archivo" accept="application/pdf,image/*" />
        <p id="er-det-escaneo-msg" class="form-msg"></p>`;
    } else {
      const subido = d.escaneo_subido_at
        ? ` el ${erFecha(d.escaneo_subido_at)}` : '';
      const quien = d.escaneo_subido_por ? ` por ${erEsc(d.escaneo_subido_por)}` : '';
      caja.innerHTML = `
        <p><a id="er-det-ver" href="#" target="_blank" rel="noopener">Ver el documento firmado</a>
          <span class="muted">— adjuntado${subido}${quien}</span></p>
        <button type="button" class="btn-secondary btn-sm" id="er-det-quitar">Quitar el adjunto</button>
        <p id="er-det-escaneo-msg" class="form-msg"></p>`;

      const ver = document.getElementById('er-det-ver');
      ver.addEventListener('click', async (e) => {
        e.preventDefault();
        const msg = document.getElementById('er-det-escaneo-msg');
        try {
          // Se pide al pulsar y no al pintar: si se abre el detalle y no se
          // mira el adjunto, no hay motivo para generar un enlace al archivo.
          const url = await DB.urlEscaneoEntrevistaRetiro(d.escaneo_path);
          window.open(url, '_blank', 'noopener');
        } catch (err) {
          msg.className = 'form-msg error';
          msg.textContent = 'No se pudo abrir el documento: ' + err.message;
        }
      });

      document.getElementById('er-det-quitar').addEventListener('click', async () => {
        if (!confirm('¿Quitar el escaneo adjunto? El archivo no se borra, se '
          + 'pierde el enlace desde esta entrevista.')) return;
        const msg = document.getElementById('er-det-escaneo-msg');
        try {
          await DB.quitarEscaneoEntrevistaRetiro(id);
          d.escaneo_path = null;
          d.escaneo_subido_at = null;
          d.escaneo_subido_por = null;
          this._pintarEscaneo(id, d);
        } catch (err) {
          msg.className = 'form-msg error';
          msg.textContent = 'No se pudo quitar: ' + err.message;
        }
      });
      return;
    }

    document.getElementById('er-det-archivo').addEventListener('change', async (e) => {
      const archivo = e.target.files && e.target.files[0];
      if (!archivo) return;
      const msg = document.getElementById('er-det-escaneo-msg');
      // 12 MB: una hoja escaneada no pesa más, y un video subido por error sí.
      if (archivo.size > 12 * 1024 * 1024) {
        msg.className = 'form-msg error';
        msg.textContent = 'El archivo pesa más de 12 MB. Escanéelo en blanco y '
          + 'negro o baje la calidad de la foto.';
        e.target.value = '';
        return;
      }
      msg.className = 'form-msg';
      msg.textContent = 'Subiendo…';
      try {
        const path = await DB.subirEscaneoEntrevistaRetiro(id, archivo);
        d.escaneo_path = path;
        d.escaneo_subido_at = new Date().toISOString();
        d.escaneo_subido_por = null;
        this._pintarEscaneo(id, d);
      } catch (err) {
        msg.className = 'form-msg error';
        msg.textContent = 'No se pudo subir: ' + err.message;
        e.target.value = '';
      }
    });
  },

  async _borrar(id, nombre) {
    if (!confirm(`¿Eliminar la entrevista de retiro de ${nombre}? Se borran las respuestas y no se pueden recuperar.`)) return;
    Loading.show('Eliminando…');
    try {
      await DB.eliminarEntrevistaRetiro(id);
      document.getElementById('modal-backdrop').classList.add('hidden');
      await this._load();
    } catch (err) {
      const msg = document.getElementById('er-det-msg');
      if (msg) { msg.className = 'form-msg error'; msg.textContent = 'No se pudo eliminar: ' + err.message; }
    } finally {
      Loading.hide();
    }
  },

  // --- El documento, como el formato en papel ------------------------------
  // Se reproduce el formato para que lo archivado digital y lo archivado en
  // papel sean la misma hoja. Las casillas marcadas se dibujan marcadas: una
  // hoja que solo listara la respuesta elegida no se podría cotejar contra el
  // formato original.
  _imprimir(d) {
    const marca = (activo) => `<span class="ck">${activo ? '&#9632;' : ''}</span>`;
    const fila = (etiqueta, valor) => `
      <tr><th>${erEsc(etiqueta)}</th><td>${erEsc(valor || '')}</td></tr>`;

    const opcionesInline = (pregunta, valor) => {
      const fijas = pregunta.opciones.map((o) => `${marca(valor === o)} ${erEsc(o)}`).join('&nbsp;&nbsp;&nbsp;');
      const esOtro = valor && !pregunta.opciones.includes(valor);
      const otro = pregunta.otro
        ? `&nbsp;&nbsp;&nbsp;${marca(esOtro)} ${erEsc(pregunta.otro.label)}: <span class="lin">${esOtro ? erEsc(valor) : ''}</span>`
        : '';
      return `<p class="opts">${fijas}${otro}</p>`;
    };

    const buscar = (id) => erPreguntasPlanas().find((p) => p.id === id);
    const abierta = (etiqueta, valor) => `
      <p class="q">${erEsc(etiqueta)}</p>
      <div class="caja">${valor ? erEsc(valor).replace(/\n/g, '<br>') : ''}</div>`;

    const escala = (titulo, numero, nota, aspectos) => `
      <h2>${numero}. ${erEsc(titulo)}</h2>
      <p class="nota">${erEsc(nota)}</p>
      <table class="esc">
        <thead><tr><th>Aspecto</th><th>1<br><small>Muy mala</small></th><th>2</th><th>3</th><th>4</th><th>5<br><small>Excelente</small></th><th>No<br><small>aplica</small></th></tr></thead>
        <tbody>${aspectos.map((a) => {
          const v = (d.calificaciones || {})[a.id];
          // La sexta casilla se marca sola cuando no hay valor. En el papel
          // importa mas que en pantalla: una fila con las seis vacias se lee
          // como que alguien se salto la pregunta, y esto es un documento que
          // se firma.
          return `<tr><td class="asp">${erEsc(a.label)}</td>${[1, 2, 3, 4, 5]
            .map((n) => `<td>${marca(String(v) === String(n))}</td>`).join('')}<td>${marca(v == null)}</td></tr>`;
        }).join('')}</tbody>
      </table>`;

    const firma = (url, pie) => `
      <div class="fir">
        ${url ? `<img src="${erEsc(url)}" alt="" />` : '<div class="fir-vacia"></div>'}
        <div class="fir-linea"></div>
        <div class="fir-pie">${pie}</div>
      </div>`;

    const cuerpoHtml = `
      <style>@page { size: letter; margin: 0; }</style>
      <h1>ENTREVISTA DE RETIRO</h1>
      <p class="intro">Gracias por su tiempo y por el trabajo que realizó en COMBUSES.
        Sus respuestas nos ayudan a mejorar.</p>

      <h2>1. Datos generales</h2>
      <table class="datos">
        ${fila('Nombre completo', d.nombre)}
        ${fila('Cédula', d.cedula)}
        ${fila('Fecha de ingreso', erFecha(d.fecha_ingreso))}
        ${fila('Fecha de retiro', erFecha(d.fecha_retiro))}
        ${fila('Ruta o zona de trabajo', d.ruta_zona)}
        ${fila('Fecha de la entrevista', erFecha(d.fecha_entrevista))}
        ${fila('Cargo', d.cargo)}
        ${fila('Entrevistador(a)', d.entrevistador)}
      </table>

      <h2>2. Motivo del retiro</h2>
      <p class="q">Tipo de salida:</p>
      ${opcionesInline(buscar('tipo_salida'), d.tipo_salida)}
      <p class="q">Razón principal de su retiro (marque la que más pesó):</p>
      ${opcionesInline(buscar('razon_principal'), d.razon_principal)}
      ${abierta('¿Qué fue lo que más influyó en su decisión?', d.influyo)}
      ${abierta('¿Hubo algo que la compañía pudo hacer para que usted se quedara?', d.pudo_hacer)}

      ${escala('Su experiencia en el trabajo', 3, 'Califique de 1 a 5, donde 1 es muy mala y 5 es excelente. Si algo no corresponde a su cargo, marque "No aplica".', ER_ASPECTOS_TRABAJO)}
      ${escala('Relación con el equipo y la compañía', 4, 'Use la misma escala: 1 es muy mala y 5 es excelente. Si algo no corresponde a su cargo, marque "No aplica".', ER_ASPECTOS_EQUIPO)}

      <h2>5. Sus opiniones</h2>
      ${abierta('¿Qué fue lo mejor de trabajar en COMBUSES?', d.lo_mejor)}
      ${abierta('¿Qué cambiaría o mejoraría?', d.cambiaria)}
      <p class="q">¿Recomendaría COMBUSES como lugar de trabajo a un conocido?</p>
      ${opcionesInline(buscar('recomendaria'), d.recomendaria)}
      ${abierta('¿Por qué?', d.recomendaria_por_que)}
      <p class="q">¿Volvería a trabajar con nosotros en el futuro?</p>
      ${opcionesInline(buscar('volveria'), d.volveria)}
      ${abierta('¿Algún comentario o sugerencia adicional?', d.comentario)}

      <h2>6. Cierre</h2>
      <p class="intro">Agradecemos su tiempo, su trabajo y su compromiso durante el tiempo que hizo
        parte de COMBUSES. Le deseamos muchos éxitos en lo que viene.</p>
      <p class="conf"><strong>Confidencialidad:</strong> la información suministrada será usada
        únicamente para mejorar nuestros procesos.</p>
      <div class="firmas">
        ${firma(d.firma_colaborador, `Firma del Colaborador<br>C.C. ${erEsc(d.cedula || '')}`)}
        ${firma(d.firma_entrevistador, `Firma del entrevistador(a)<br>${erEsc(d.entrevistador || '')}`)}
      </div>
      <p class="pie">Registrada en el ERP Combuses el ${erFecha(String(d.respondida_at || '').slice(0, 10))}
        · ${d.medio === 'presencial' ? 'entrevista presencial' : 'contestada por la persona desde el link'}</p>`;

    const estilos = `
      body { font-family: Arial, Helvetica, sans-serif; color: #1a1a1a; font-size: 10.5pt; line-height: 1.45; }
      h1 { font-size: 15pt; text-align: center; letter-spacing: 0.06em; margin: 0 0 0.5rem; }
      h2 { font-size: 11pt; background: #0a1930; color: #fff; padding: 0.22rem 0.5rem; margin: 1rem 0 0.45rem; }
      .intro, .nota { font-size: 9.5pt; color: #444; margin: 0 0 0.5rem; }
      .q { font-weight: bold; margin: 0.55rem 0 0.2rem; }
      .opts { margin: 0 0 0.45rem; }
      .ck { display: inline-block; width: 11px; height: 11px; border: 1px solid #333; text-align: center;
            line-height: 9px; font-size: 8px; vertical-align: -1px; }
      .lin { display: inline-block; min-width: 9rem; border-bottom: 1px solid #999; }
      .caja { border: 1px solid #bbb; min-height: 2.6rem; padding: 0.3rem 0.4rem; margin-bottom: 0.45rem; }
      table { width: 100%; border-collapse: collapse; }
      .datos th, .datos td { border: 1px solid #bbb; padding: 0.22rem 0.4rem; text-align: left; font-size: 9.5pt; }
      .datos th { background: #f1f3f7; width: 32%; font-weight: bold; }
      .esc { margin-bottom: 0.5rem; }
      .esc th, .esc td { border: 1px solid #bbb; padding: 0.2rem 0.3rem; text-align: center; font-size: 9pt; }
      .esc th { background: #f1f3f7; }
      .esc .asp { text-align: left; width: 46%; }
      .conf { border-left: 3px solid #0a1930; background: #f1f3f7; padding: 0.4rem 0.55rem; font-size: 9.5pt; }
      .firmas { display: flex; gap: 2rem; margin-top: 1.6rem; }
      .fir { flex: 1; text-align: center; }
      .fir img { max-height: 58px; max-width: 100%; display: block; margin: 0 auto; }
      .fir-vacia { height: 58px; }
      .fir-linea { border-top: 1px solid #333; margin-top: 0.15rem; }
      .fir-pie { font-size: 8.5pt; padding-top: 0.2rem; }
      .pie { margin-top: 1.4rem; font-size: 8pt; color: #777; text-align: center; }`;

    const w = window.open('', '_blank');
    if (!w) { alert('El navegador bloqueó la ventana. Permite las ventanas emergentes e intenta de nuevo.'); return; }
    w.document.write(paginaImprimible({
      titulo: `Entrevista de retiro — ${d.nombre}`,
      estilos,
      cuerpoHtml,
      archivo: `entrevista-retiro-${String(d.nombre || '').replace(/\s+/g, '-').toLowerCase()}.pdf`,
    }));
    w.document.close();
  },
};

Router.register('entrevistas-retiro', EntrevistasRetiro);

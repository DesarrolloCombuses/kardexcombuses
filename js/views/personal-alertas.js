function edadDeFecha(fechaISO) {
  if (!fechaISO) return null;
  const nacimiento = new Date(`${fechaISO}T00:00:00`);
  const hoy = new Date();
  let edad = hoy.getFullYear() - nacimiento.getFullYear();
  const sinCumplirAun = hoy.getMonth() < nacimiento.getMonth()
    || (hoy.getMonth() === nacimiento.getMonth() && hoy.getDate() < nacimiento.getDate());
  if (sinCumplirAun) edad--;
  return edad;
}

// Cuenta cuántas personas caen en cada valor de un campo (o "Sin dato" si
// viene vacío), ordenado de mayor a menor cantidad (Sin dato siempre al
// final).
function distribucion(items, getValor) {
  const counts = new Map();
  items.forEach((item) => {
    const v = getValor(item) || 'Sin dato';
    counts.set(v, (counts.get(v) || 0) + 1);
  });
  const entries = [...counts.entries()];
  return entries.filter(([k]) => k !== 'Sin dato').sort((a, b) => b[1] - a[1])
    .concat(entries.filter(([k]) => k === 'Sin dato'))
    .map(([label, count]) => ({ label, count }));
}

// Marca para las listas: con el filtro de estado en "Inactivos" o "Todos",
// una fila sin aviso hace que alguien actúe sobre quien ya no trabaja acá.
function marcaRetirado(e) {
  return e && e.activo === false ? ' <span class="item-retirado">retirado</span>' : '';
}

Router.register('personal-alertas', {
  title: 'Alertas',

  _palette: ['#2f6fed', '#20b2aa', '#a970ff', '#ff9f43', '#26c6da', '#ef5da8', '#5ec26a', '#7b8cff'],

  async onEnter() {
    if (!this._bound) {
      document.getElementById('pa-filtro-cargo').addEventListener('change', () => this._aplicarFiltro());
      document.getElementById('pa-filtro-estado').addEventListener('change', () => this._aplicarFiltro());
      this._bound = true;
    }
    const [empleados, dotacionIds] = await Promise.all([
      // Se traen también los retirados para poder consultarlos; el filtro de
      // estado arranca en "Activos", que es como se veía esta pantalla antes.
      DB.getEmployeesConPerfil({ onlyActive: false }),
      DB.getEmployeeIdsConDotacion(),
    ]);
    this._empleadosAll = empleados;
    this._dotacionIds = dotacionIds;
    this._llenarFiltroCargo(this._empleadosAll);
    this._aplicarFiltro();

    // periodoDeFecha (definida en empleados.js, se carga antes en app.html)
    // ya clasifica cualquier fecha en su período de entrega (Abril/Agosto/
    // Diciembre) -- aplicada a la fecha de hoy, ese mismo período es el que
    // todavía no ha cerrado, o sea la próxima entrega.
    const hoyISO = new Date().toISOString().slice(0, 10);
    document.getElementById('pa-sindotacion-proxima').textContent = `Próxima entrega estimada: ${periodoDeFecha(hoyISO)}`;

    // Los contratos a término fijo son un bloque aparte (ver
    // js/contratos-alertas.js): tienen su propio filtro y su propio modal.
    // Si ese archivo falla, las alertas de siempre siguen funcionando.
    // Se le pasan los empleados ya cargados: la alerta de personas nuevas
    // sale de perfil_sociodemografico.fecha_ingreso, que viene ahí dentro.
    if (window.ContratosAlertas) {
      await ContratosAlertas.montar(this._empleadosAll);
    } else {
      // Antes era un `if` a secas y nada más. Que las otras alertas sigan
      // funcionando está bien; lo que no está bien es no decirlo: el bloque
      // de contratos quedaba con los cinco guiones que trae el HTML y los
      // cinco paneles EN BLANCO, sin una palabra. Y eso se lee exactamente
      // como "le doy en ver contratos y no me los muestra" -- que fue el
      // reporte, repetido, mientras se buscaba el problema en las reglas de
      // las alertas y en los permisos.
      this._avisarContratosSinCargar();
    }
  },

  // El motivo se pinta acá y no con ctPanelFallo() a propósito: esa función
  // vive en js/contratos-alertas.js, que es justo el archivo que no cargó.
  _avisarContratosSinCargar() {
    const CAJA = '<div class="alerta-vacio fallo">'
      + '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true">'
      + '<path d="M10 3.2l7 12.3H3l7-12.3z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>'
      + '<path d="M10 8v3.1M10 13.3v.1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>'
      + '</svg><span>No se pudo cargar el módulo de contratos en este '
      + 'navegador. Recarga la página para bajarlo de nuevo.</span></div>';
    ['ct-nuevos-lista', 'ct-prueba-lista', 'ct-eval-lista', 'ct-preaviso-lista',
      'ct-todos-lista'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = CAJA;
    });
  },

  // Cargo se llena con los valores que realmente existen en los datos (no
  // una lista fija), igual que el filtro de cargo de Empleados.
  _llenarFiltroCargo(empleados) {
    const sel = document.getElementById('pa-filtro-cargo');
    const actual = sel.value;
    const opciones = [...new Set(empleados.map((e) => e.cargo).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
    sel.innerHTML = `<option value="">${sel.dataset.todos}</option>` + opciones.map((v) => `<option value="${v}">${v}</option>`).join('');
    if (opciones.includes(actual)) sel.value = actual;
  },

  // Una cuenta con la restricción "solo empleados activos" (ver Usuarios)
  // nunca recibe retirados del servidor: para ella este filtro existe pero
  // "Inactivos" no muestra a nadie, que es justamente lo que se quiere.
  _porEstado(empleados) {
    const estado = document.getElementById('pa-filtro-estado').value;
    if (estado === 'inactivos') return empleados.filter((e) => !e.activo);
    if (estado === 'todos') return empleados;
    return empleados.filter((e) => e.activo);
  },

  _aplicarFiltro() {
    const base = this._porEstado(this._empleadosAll);
    const cargo = document.getElementById('pa-filtro-cargo').value;
    const filtrados = cargo ? base.filter((e) => e.cargo === cargo) : base;
    const etiqueta = {
      activos: 'empleado(s) activo(s)',
      inactivos: 'persona(s) retirada(s)',
      todos: 'empleado(s), activos y retirados',
    }[document.getElementById('pa-filtro-estado').value];
    document.getElementById('pa-filtro-resultado').textContent = cargo
      ? `Mostrando ${filtrados.length} de ${base.length} ${etiqueta} — cargo "${cargo}"`
      : `${base.length} ${etiqueta}`;
    this._render(filtrados);
  },

  _render(empleados) {
    const conPerfil = empleados.filter((e) => e.perfil_sociodemografico);

    const mayores50 = conPerfil
      .filter((e) => (edadDeFecha(e.perfil_sociodemografico.fecha_nacimiento) ?? 0) >= 50)
      .sort((a, b) => edadDeFecha(b.perfil_sociodemografico.fecha_nacimiento) - edadDeFecha(a.perfil_sociodemografico.fecha_nacimiento));
    this._renderMayores50(mayores50);

    // No depende de perfil_sociodemografico (a diferencia de mayores50):
    // basta con el Kardex de salidas para saber si a alguien ya se le
    // entregó dotación, sin importar si su perfil sociodemográfico está
    // completo o no.
    const sinDotacion = empleados
      .filter((e) => !this._dotacionIds.has(e.id))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    this._renderSinDotacion(sinDotacion);

    // Mismo criterio que la tarjeta "Perfiles pendientes" de Empleados
    // (perfil_sociodemografico ausente = todavía no diligenció el link
    // público de actualización), pero acá como alerta de seguimiento, igual
    // que sinDotacion.
    const sinPerfil = empleados
      .filter((e) => !e.perfil_sociodemografico)
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    this._renderSinPerfil(sinPerfil);

    // Solo activos (ya viene filtrado desde onEnter) -- a un conductor
    // inactivo no tiene sentido pedirle que se le complete la base, esta
    // alerta es para que a alguien que sigue trabajando no le falte ese
    // dato en su ficha.
    const conductoresSinBase = empleados
      .filter((e) => /conductor/i.test(e.cargo || '') && !e.base)
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    this._renderConductoresSinBase(conductoresSinBase);

    // Casos que alguien dejó marcados con una nota interna (ej. "¿esto es un
    // reingreso real o un duplicado?") mientras se confirma con una fuente
    // externa -- se edita/limpia desde "Editar" en la ficha del empleado.
    const pendientesConfirmar = empleados
      .filter((e) => e.revision_pendiente)
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    this._renderPendientesConfirmar(pendientesConfirmar);
  },

  // Lista de personas (para saber quiénes son, ej. para exámenes médicos
  // periódicos) más el desglose por cargo.
  _renderMayores50(items) {
    document.getElementById('pa-mayores50-subtitulo').textContent = `${items.length} persona(s)`;
    const lista = document.getElementById('pa-mayores50-lista');
    lista.innerHTML = items.length === 0
      ? '<p class="empty-note">Sin personas mayores de 50 años.</p>'
      : items.map((e) => `
        <div class="detalle-list-item">
          <span class="detalle-list-item-main">${e.nombre}${marcaRetirado(e)}</span>
          <span class="detalle-list-item-sub">${e.cargo || 'Sin cargo'} · ${edadDeFecha(e.perfil_sociodemografico.fecha_nacimiento)} años</span>
        </div>
      `).join('');
    this._renderRankedBars('pa-bars-mayores50-cargo', distribucion(items, (e) => e.cargo));
  },

  // Cruce Kardex + Empleados: quiénes no tienen ni una sola salida
  // registrada a su nombre -- para que bodega sepa a quién le falta
  // entregarle dotación, sin tener que ir a Historial a buscar uno por uno.
  _renderSinDotacion(items) {
    document.getElementById('pa-sindotacion-subtitulo').textContent = `${items.length} persona(s)`;
    const lista = document.getElementById('pa-sindotacion-lista');
    lista.innerHTML = items.length === 0
      ? '<p class="empty-note">Todos tienen al menos una entrega de dotación registrada.</p>'
      : items.map((e) => `
        <div class="detalle-list-item">
          <span class="detalle-list-item-main">${e.nombre}${marcaRetirado(e)}</span>
          <span class="detalle-list-item-sub">${e.cargo || 'Sin cargo'} · CC ${e.cedula}</span>
        </div>
      `).join('');
    this._renderRankedBars('pa-bars-sindotacion-cargo', distribucion(items, (e) => e.cargo));
  },

  // Igual patrón que _renderSinDotacion -- para que gestión humana sepa a
  // quién le falta diligenciar el link público sin tener que ir a Empleados
  // y filtrar por "Pendiente" uno por uno.
  _renderSinPerfil(items) {
    document.getElementById('pa-sinperfil-subtitulo').textContent = `${items.length} persona(s)`;
    const lista = document.getElementById('pa-sinperfil-lista');
    lista.innerHTML = items.length === 0
      ? '<p class="empty-note">Todos tienen su perfil sociodemográfico actualizado.</p>'
      : items.map((e) => `
        <div class="detalle-list-item">
          <span class="detalle-list-item-main">${e.nombre}${marcaRetirado(e)}</span>
          <span class="detalle-list-item-sub">${e.cargo || 'Sin cargo'} · CC ${e.cedula}</span>
        </div>
      `).join('');
    this._renderRankedBars('pa-bars-sinperfil-cargo', distribucion(items, (e) => e.cargo));
  },

  // Cruce Empleados + vehículo asignado: conductores activos a los que
  // todavía no se les ha diligenciado la base (dato clave para bodega y
  // para la consulta a Sonar, ver sonar-consultar-conductor). Desglose por ruta en
  // vez de por cargo -- acá prácticamente todos son "Conductor", así que
  // ese desglose no aportaría nada.
  _renderConductoresSinBase(items) {
    document.getElementById('pa-sinbase-subtitulo').textContent = `${items.length} conductor(es)`;
    const lista = document.getElementById('pa-sinbase-lista');
    lista.innerHTML = items.length === 0
      ? '<p class="empty-note">Todos los conductores activos tienen base asignada.</p>'
      : items.map((e) => `
        <div class="detalle-list-item">
          <span class="detalle-list-item-main">${e.nombre}${marcaRetirado(e)}</span>
          <span class="detalle-list-item-sub">${e.ruta ? 'Ruta ' + e.ruta : 'Sin ruta'}${e.numero_interno ? ' · Vehículo ' + e.numero_interno : ''} · CC ${e.cedula}</span>
        </div>
      `).join('');
    this._renderRankedBars('pa-bars-sinbase-ruta', distribucion(items, (e) => e.ruta));
  },

  // Lista simple (sin gráfico de barras -- no es una distribución, son casos
  // puntuales) de empleados con una nota interna pendiente de confirmar.
  _renderPendientesConfirmar(items) {
    document.getElementById('pa-pendientes-subtitulo').textContent = `${items.length} caso(s)`;
    const lista = document.getElementById('pa-pendientes-lista');
    lista.innerHTML = items.length === 0
      ? '<p class="empty-note">Sin casos pendientes de confirmar.</p>'
      : items.map((e) => `
        <div class="detalle-list-item">
          <span class="detalle-list-item-main">${e.nombre}${marcaRetirado(e)}</span>
          <span class="detalle-list-item-sub">${e.cargo || 'Sin cargo'} · CC ${e.cedula}</span>
          <span class="detalle-list-item-sub">${escapeHtml(e.revision_pendiente)}</span>
        </div>
      `).join('');
  },

  // Ranking tipo "leaderboard" (rango + barra a color + %) -- más visual
  // que una barra plana, para que se lea de un vistazo qué cargo concentra
  // más personas.
  _renderRankedBars(elId, dist) {
    const el = document.getElementById(elId);
    const total = dist.reduce((s, d) => s + d.count, 0);
    if (total === 0) {
      el.innerHTML = '<p class="empty-note">Sin datos todavía.</p>';
      return;
    }
    const max = Math.max(...dist.map((d) => d.count)) || 1;
    let colorIdx = 0;
    el.innerHTML = dist.map((d, i) => {
      const esSinDato = d.label === 'Sin dato';
      const color = esSinDato ? '#c9d0db' : this._palette[colorIdx++ % this._palette.length];
      const pct = (d.count / total) * 100;
      return `
        <div class="ranked-row ${i === 0 && !esSinDato ? 'top-rank' : ''}">
          <span class="ranked-rank">${i + 1}</span>
          <div class="ranked-body">
            <div class="ranked-top-row">
              <span class="ranked-label" title="${d.label}">${d.label}</span>
              <span class="ranked-value">${d.count}<span class="ranked-pct">(${pct.toFixed(0)}%)</span></span>
            </div>
            <span class="ranked-track"><span class="ranked-fill" data-pct="${(d.count / max) * 100}" style="background:${color}"></span></span>
          </div>
        </div>
      `;
    }).join('');
    requestAnimationFrame(() => {
      el.querySelectorAll('.ranked-fill').forEach((bar) => { bar.style.width = bar.dataset.pct + '%'; });
    });
  },
});

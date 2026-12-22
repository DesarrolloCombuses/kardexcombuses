(async function bootstrap() {
  const session = await Auth.requireAuth();
  if (!session) return;

  window.APP_ROLE = await Permissions.resolveRole();
  window.APP_EMAIL = (session.user.email || '').toLowerCase();
  window.APP_GRUPO = window.APP_ROLE === 'empleado' ? await DB.getMiGrupo() : null;
  window.APP_PERMISOS_MODULOS = window.APP_ROLE === 'empleado' ? await DB.getMisPermisosModulos() : null;

  document.getElementById('user-email').textContent = session.user.email;
  document.getElementById('user-avatar').textContent = session.user.email.slice(0, 2).toUpperCase();
  document.getElementById('logout-btn').addEventListener('click', () => Auth.signOut());
  // Visible a propósito (no solo en DevTools) para poder confirmar de un
  // vistazo si el navegador ya sirvió la versión nueva después de un
  // despliegue, sin depender de que aparezca el banner de actualización.
  document.getElementById('sidebar-version').textContent = `v${window.APP_CONFIG.APP_VERSION}`;

  // El logo de la empresa, si ya lo subieron. Reemplaza el SVG dibujado a
  // mano solo cuando la imagen carga de verdad (ver js/logo-empresa.js),
  // asi que no hace falta saber de antemano si hay logo o no.
  LogoEmpresa.pintarShell();

  if (window.APP_ROLE === 'empleado') {
    // Autoservicio de un colaborador: no es una cuenta administrativa, así
    // que se le quita TODO el menú salvo "Mis permisos" -- lista blanca en
    // vez de negra, para que un ítem nuevo que se agregue después no quede
    // visible por accidente para este rol. GESTION HUMANA además tiene todo
    // el dominio de Personal (ver kardex_es_gestion_humana()), así que
    // también ve esas vistas.
    // La lista sale de js/permissions.js, que es la misma que decide si el
    // Router deja entrar. Tenerla copiada aquí ya nos costó una vez: las dos
    // se desincronizaron y hubo vistas abiertas sin enlace en el menú. Se
    // copia el array (no se usa el original) porque abajo se le agregan los
    // permisos sueltos y no se puede ensuciar la constante compartida.
    const extra = [...(window.Permissions.GRUPO_EXTRA_VIEWS[window.APP_GRUPO] || [])];
    // Permisos sueltos por módulo (ver DB.getMisPermisosModulos()): cualquier
    // módulo donde el admin le haya dado "ver" a esta cuenta puntual, por
    // encima de lo que ya da el grupo.
    Object.keys(window.APP_PERMISOS_MODULOS || {}).forEach((modulo) => {
      if (window.APP_PERMISOS_MODULOS[modulo].ver && !extra.includes(modulo)) extra.push(modulo);
    });
    // "Mis permisos" y "Mi perfil" son el autoservicio base: los ve todo
    // empleado con cuenta, sin que haya que darle ningún permiso.
    const PROPIAS = ['mis-permisos', 'mi-perfil'];
    document.querySelectorAll('[data-nav]').forEach((el) => {
      if (!PROPIAS.includes(el.dataset.nav) && !extra.includes(el.dataset.nav)) el.remove();
    });
    document.querySelectorAll('.nav-group').forEach((group) => {
      if (!group.querySelector('[data-nav]')) group.remove();
    });
  } else {
    // admin/viewer son cuentas administrativas, no fichas de empleado -- no
    // les corresponde el autoservicio ("Mis permisos" / "Mi perfil"), que
    // además no tendría de dónde sacar los datos: kardex_own_employee_id()
    // devuelve null para un correo que no es el email_personal de nadie.
    document.querySelector('[data-nav="mis-permisos"]')?.remove();
    document.querySelector('[data-nav="mi-perfil"]')?.remove();
    // "Usuarios" (crear cuentas) es exclusivo del admin.
    if (window.APP_ROLE !== 'admin') document.querySelector('[data-nav="usuarios"]')?.remove();

    // Cuentas de solo consulta: se quitan del menú las secciones que no
    // pueden ver (Router también las bloquea si alguien escribe el hash a
    // mano, esto es solo para que ni aparezcan como opción).
    if (window.APP_ROLE === 'viewer') {
      // Esta lista tiene que cubrir todo lo que NO está en
      // VIEWER_ALLOWED_VIEWS (js/permissions.js); si algo falta acá, el
      // viewer ve el enlace en el menú y al entrar le sale "No autorizado".
      ['nueva-prenda', 'entrada', 'salida', 'actividades', 'aspirantes', 'empleados', 'personal-cumpleanos', 'personal-alertas', 'personal-conductores', 'personal-perfil', 'personal-rotacion', 'tablero-gerencia', 'capacitacion', 'entrevistas-retiro', 'permisos-vacaciones', 'usuarios', 'siniestros-transito', 'parque-automotor', 'alertas-vencimientos', 'fondo-siniestros', 'fondo-rendimientos', 'lineas-celulares', 'mantenimiento', 'informe-gestion'].forEach((name) => {
        document.querySelector(`[data-nav="${name}"]`)?.remove();
      });
      // Si al quitar los ítems de arriba un submenú (Inventario/Movimientos/
      // Personal) se quedó sin ningún enlace adentro, se quita el submenú
      // completo para no dejar un encabezado colapsable vacío.
      document.querySelectorAll('.nav-group').forEach((group) => {
        if (!group.querySelector('[data-nav]')) group.remove();
      });
    }
  }

  // Módulos en marcha blanca (ver VISTAS_EN_MARCHA_BLANCA en
  // js/permissions.js). Va después del if/else de arriba a propósito: aplica
  // a todos los roles, incluido el admin, que no pasa por ningún filtro de
  // menú. Router igual bloquea la entrada por hash, y la base de datos es la
  // que de verdad no deja ver nada.
  Object.keys(Permissions.VISTAS_EN_MARCHA_BLANCA).forEach((name) => {
    if (Permissions.canAccessView(window.APP_ROLE, name, window.APP_GRUPO, window.APP_PERMISOS_MODULOS)) return;
    // querySelectorAll, no querySelector: hoy el módulo aparece una sola vez
    // en el menú, pero dejar fuera un segundo enlace sería dejar la puerta
    // entreabierta justo en lo que se está cerrando.
    document.querySelectorAll(`[data-nav="${name}"]`).forEach((el) => el.remove());
  });
  document.querySelectorAll('.nav-group').forEach((group) => {
    if (!group.querySelector('[data-nav]')) group.remove();
  });

  // Contador de informes disciplinarios pendientes de revisar, al lado de su
  // enlace del menú. Se expone global para que el propio módulo lo refresque
  // al marcar uno como revisado, sin tener que recargar la página.
  //
  // Va DESPUÉS de armar el menú: si el enlace no está (esta cuenta no tiene
  // el módulo), no hay nada que pintar y la consulta ni se hace.
  window.actualizarPendientesInformes = async function () {
    const enlace = document.querySelector('[data-nav="informes-disciplinarios"]');
    if (!enlace) return;
    const n = await DB.getInformesSinRevisar();
    let globo = enlace.querySelector('.nav-badge');
    if (!n) { if (globo) globo.remove(); return; }
    if (!globo) {
      globo = document.createElement('span');
      globo.className = 'nav-badge';
      enlace.appendChild(globo);
    }
    globo.textContent = n > 99 ? '99+' : String(n);
    globo.title = `${n} informe(s) sin revisar`;
  };
  window.actualizarPendientesInformes();

  // Mismo globo para Procesos disciplinarios: los que todavía no tienen
  // fecha de citación. Los abre solo el biométrico al acumular informes
  // (sql/informes_auto_gestion_2026-12-17.sql) y desde ese momento corren
  // los 4 días hábiles del Art. 106 para entregar la citación.
  window.actualizarProcesosSinCitacion = async function () {
    const enlace = document.querySelector('[data-nav="procesos-disciplinarios"]');
    if (!enlace) return;
    const n = await DB.getProcesosSinCitacion();
    let globo = enlace.querySelector('.nav-badge');
    if (!n) { if (globo) globo.remove(); return; }
    if (!globo) {
      globo = document.createElement('span');
      globo.className = 'nav-badge';
      enlace.appendChild(globo);
    }
    globo.textContent = n > 99 ? '99+' : String(n);
    globo.title = `${n} proceso(s) sin fecha de citación`;
  };
  window.actualizarProcesosSinCitacion();

  // Tamaño de la pantalla en computador (Pequeño / Mediano / Grande). El
  // atributo lo aplica ya un script en el <head> de app.html antes de
  // pintar; aquí solo se marca el botón activo y se guarda el cambio.
  const densidadBtns = [...document.querySelectorAll('.densidad-btn')];
  const marcarDensidad = () => {
    const actual = document.documentElement.getAttribute('data-densidad') || 'mediana';
    densidadBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.densidad === actual)));
  };
  densidadBtns.forEach((b) => b.addEventListener('click', () => {
    document.documentElement.setAttribute('data-densidad', b.dataset.densidad);
    try { localStorage.setItem('kardex-densidad', b.dataset.densidad); } catch (e) { /* sin localStorage */ }
    marcarDensidad();
    // Las gráficas que se dibujan en canvas miden su caja al pintarse: un
    // resize las vuelve a medir con el tamaño nuevo.
    window.dispatchEvent(new Event('resize'));
  }));
  marcarDensidad();

  const sidebarToggle = document.getElementById('sidebar-toggle');
  const sidebarBackdrop = document.getElementById('sidebar-backdrop');
  const closeSidebar = () => {
    document.body.classList.remove('sidebar-open');
    sidebarBackdrop.classList.add('hidden');
  };
  sidebarToggle.addEventListener('click', () => {
    const open = document.body.classList.toggle('sidebar-open');
    sidebarBackdrop.classList.toggle('hidden', !open);
  });
  sidebarBackdrop.addEventListener('click', closeSidebar);

  // Modal compartido (detalle de movimiento en Historial, alta de prenda en
  // Inventario, etc.): el cierre se maneja acá una sola vez para toda la
  // app, en vez de que cada vista registre su propio listener sobre los
  // mismos elementos.
  const modalBackdrop = document.getElementById('modal-backdrop');
  const closeModal = () => {
    modalBackdrop.classList.add('hidden');
    // modal-wide la agrega el visor de facturas (necesita más ancho); se
    // quita acá para que no se quede pegada la próxima vez que se abra
    // el modal compartido desde otra vista (ej. detalle de Historial).
    document.getElementById('modal-box').classList.remove('modal-wide');
  };
  modalBackdrop.querySelector('#modal-close').addEventListener('click', closeModal);
  modalBackdrop.addEventListener('click', (e) => {
    if (e.target === modalBackdrop) closeModal();
  });

  Router.init(window.APP_ROLE === 'empleado' ? 'mis-permisos' : 'dashboard');

  // Al final y sin await: el saludo de cumpleaños no debe retrasar el
  // arranque de la app ni romperlo si falla (ver js/cumpleanos-saludo.js,
  // que se traga sus propios errores).
  cumpleSaludarSiCorresponde();

  // Lo mismo con el aviso de contratos vencidos: va al final, sin await, y
  // se traga sus propios errores. Una cuenta sin permiso para ver contratos
  // simplemente no ve nada (ver js/avisos-contratos.js).
  avContratosAvisarSiCorresponde();

  // Y la franja de diligencias de descargos de hoy y manana, igual: al
  // final, sin await, y tragandose sus propios errores. Quien no tenga
  // permiso sobre el modulo disciplinario no ve nada (ver
  // js/avisos-diligencias.js).
  avDiligAvisarSiCorresponde();
})();

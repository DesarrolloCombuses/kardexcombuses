// Control de acceso por cuenta. Quién es admin/viewer ya NO vive en una
// lista fija acá (hasta v1.102.0 sí, ver AUTHORIZED_USERS en el historial de
// git) -- la única fuente de verdad es la base de datos, tabla
// kardex_authorized_users, editable desde Usuarios ("Cuentas con acceso
// total") por cualquier cuenta admin. Se dejó de duplicar la lista a
// propósito: un cambio hecho solo en la tabla nunca se reflejaba en la app
// hasta el próximo despliegue de código, que es justo el problema que
// resuelve esto (ver sql/cuentas_autorizadas_editable_2026-09-22.sql).

// Vistas visibles para el rol "viewer" (solo consulta, sin firmar salidas
// ni modificar nada). El rol "admin" ve y puede hacer todo.
const VIEWER_ALLOWED_VIEWS = [
  'dashboard', 'inventario', 'inventario-historico', 'estadisticas', 'historial', 'facturas', 'ayuda',
];

// Vistas visibles para el rol "empleado" (autoservicio: un colaborador que
// solo pide/consulta sus propios permisos y mantiene sus propios datos, sin
// nada más del ERP). No hace falta darle ningún permiso desde Usuarios: las
// dos vistas solo muestran lo suyo, y el servidor lo resuelve por el correo
// de la sesión (kardex_own_employee_id()), no por lo que diga el cliente.
const EMPLEADO_ALLOWED_VIEWS = ['mis-permisos', 'mi-perfil'];

// Vistas extra que desbloquea cada grupo (ver sql/usuarios_grupos_2026-09-16.sql
// y js/views/usuarios.js) por encima de EMPLEADO_ALLOWED_VIEWS. GESTION
// HUMANA tiene todo el dominio de Personal (mismas tablas que ya puede
// ver/editar/agregar admin ahí, ver sql/gestion_humana_modulos_2026-09-16.sql),
// más la bandeja de aprobación de permisos. GERENCIA ve todo, sin cambiar
// nada (abajo). Los demás grupos son solo un dato organizativo todavía, sin
// vista extra.
const GRUPO_EXTRA_VIEWS = {
  'GESTION HUMANA': [
    'permisos-vacaciones', 'informes-disciplinarios', 'procesos-disciplinarios',
    'incapacidades', 'accidentalidad',
    'aspirantes', 'empleados',
    'personal-cumpleanos', 'personal-alertas', 'personal-conductores', 'personal-perfil', 'personal-rotacion',
    'tablero-gerencia',
    'organigrama', 'planes-mejora', 'evaluaciones', 'capacitacion',
    'entrevistas-retiro',
    'actividades',
    // Los dos tableros de estadistica disciplinaria van aparte del modulo de
    // expedientes: muestran conteos, sin un solo nombre, asi que los puede
    // ver quien no deba abrir un expediente. Mientras el modulo estuvo en
    // marcha blanca fue la unica forma de que Gestion Humana viera algo; hoy
    // ya entra al modulo, y la separacion se queda porque sirve para dar el
    // numero sin dar los nombres. El servidor piensa igual
    // (kardex_pd_estadistica_puede_ver), no es solo un enlace visible.
    'procesos-disciplinarios-gh', 'procesos-disciplinarios-historico',
    'agenda-diligencias',
  ],
  // GERENCIA ve TODOS los modulos y no cambia nada. Los modulos no van en
  // esta lista: los da la base, que le devuelve 'ver' en los 37 desde
  // kardex_mis_permisos_modulos() (ver sql/gerencia_ver_todo_2026-12-24.sql),
  // igual que kardex_tiene_permiso() se lo da en cada tabla. Copiarlos aca
  // seria tener dos listas que se desincronizan. Solo va lo que no es modulo:
  // la Ayuda, que ningun permiso abre.
  'GERENCIA': ['ayuda'],
};

// Módulos en marcha blanca: todavía no se abren a nadie mientras se termina
// de cargar y revisar la información. La cuenta de la lista es la única que
// los ve, por encima de cualquier rol -- ni siquiera un admin del ERP entra.
//
// Esto SOLO esconde el enlace y bloquea el Router. El control de verdad está
// en la base de datos (kardex_pd_autorizado, ver
// sql/procesos_disciplinarios_marcha_blanca_2026-10-01.sql): quien escriba la
// URL a mano o llame a la API igual se topa con un listado vacío.
//
// Para abrir un módulo: quitarlo de acá Y cambiar el correo por null en
// kardex_pd_marcha_blanca(). Si solo se quita acá, el enlace aparece pero la
// pantalla sale vacía.
// Vacío desde el 2026-11-23: Procesos disciplinarios salió de marcha blanca
// y lo ve Gestión Humana (va por GRUPO_EXTRA_VIEWS, que ya lo incluía). El
// mecanismo se queda para el próximo módulo que entre a medio revisar.
//
// Para devolverlo: reponer acá el correo Y volver a poner ese mismo correo
// en kardex_pd_marcha_blanca() -- ver sql/procesos_disc_abrir_2026-11-23.sql.
const VISTAS_EN_MARCHA_BLANCA = {};

// Una pantalla puede apoyarse en el permiso de OTRO módulo cuando las dos
// leen exactamente lo mismo. El Tablero de Gerencia salió de dentro de
// Rotación de personal en v1.179.0 por claridad de pantalla, no por
// seguridad: lee las mismas tablas y el servidor sigue preguntando por el
// módulo 'personal-rotacion' (ver sql/gh_mediciones_reportadas_2026-11-29.sql).
//
// Sin esto, a quien tuviera el permiso suelto de Rotación se le habría
// cerrado el tablero de un día para otro, y darle un permiso nuevo que el
// servidor no reconoce habría sido peor: el enlace visible y la pantalla
// vacía.
const VISTA_USA_MODULO = {
  'tablero-gerencia': 'personal-rotacion',
  // La agenda lee exactamente la misma tabla que el modulo de expedientes,
  // solo que unas pocas columnas y por fecha. No es un permiso nuevo: quien
  // puede ver un expediente puede ver a que hora esta citada esa persona, y
  // al reves, darle la agenda a quien no puede ver el modulo le dejaria el
  // enlace visible y la pantalla vacia (la RLS no se entera de los alias).
  'agenda-diligencias': 'procesos-disciplinarios',
};

window.Permissions = {
  VISTAS_EN_MARCHA_BLANCA,
  // Se exporta para que el menú no mantenga su propia copia. Cuando eran dos
  // listas se desincronizaron: Organigrama, Evaluaciones, Planes de mejora y
  // los disciplinarios estaban acá pero no en js/app.js, así que una cuenta
  // de GESTION HUMANA podía entrar escribiendo la URL pero no veía el enlace.
  GRUPO_EXTRA_VIEWS,

  // Resuelve el rol de la cuenta que ya inició sesión: primero pregunta a
  // la base de datos si es admin/viewer (kardex_authorized_users, vía
  // DB.getMiRolAutorizado()), y si no lo es, revisa si su correo coincide
  // con el email_personal de algún empleado activo (rol "empleado",
  // autoservicio de permisos) -- eso sí vive en la base de datos
  // (kardex_own_employee_id(), ver sql/permisos_vacaciones_2026-09-15.sql)
  // porque no escala tener a cientos de empleados en una lista acá.
  async resolveRole() {
    const rol = await DB.getMiRolAutorizado();
    if (rol) return rol;
    const ownId = await DB.getOwnEmployeeId();
    return ownId ? 'empleado' : null;
  },

  // permisosModulos: mapa { [modulo]: {ver,agregar,editar,borrar} } del
  // empleado autenticado (ver DB.getMisPermisosModulos() y
  // sql/permisos_granulares_2026-09-16.sql) -- permisos sueltos que el
  // admin le dio a esta cuenta puntual, por encima de lo que ya da el
  // grupo.
  canAccessView(role, view, grupo, permisosModulos) {
    // Va antes que todo lo demás, incluido el admin: durante la marcha
    // blanca no hay rol que valga.
    const soloEstas = VISTAS_EN_MARCHA_BLANCA[view];
    if (soloEstas && !soloEstas.includes((window.APP_EMAIL || '').toLowerCase())) return false;
    if (role === 'admin') return true;
    if (role === 'viewer') return VIEWER_ALLOWED_VIEWS.includes(view);
    if (role === 'empleado') {
      if (EMPLEADO_ALLOWED_VIEWS.includes(view)) return true;
      if ((GRUPO_EXTRA_VIEWS[grupo] || []).includes(view)) return true;
      return !!permisosModulos?.[VISTA_USA_MODULO[view] || view]?.ver;
    }
    return false;
  },
};

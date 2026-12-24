// Admin: crea la cuenta de acceso de un empleado (para "Mis permisos") y le
// asigna un grupo. La creación real de la cuenta de Supabase Auth pasa por
// la Edge Function kardex-crear-usuario (ver DB.crearUsuario) -- acá solo se
// arma el formulario y se pinta el directorio de cuentas ya creadas.
//
// Además, cada usuario puede tener permisos sueltos por módulo (ver/agregar/
// editar/borrar), aditivos por encima de lo que ya da su grupo -- ver
// sql/permisos_granulares_2026-09-16.sql. Se editan en el modal compartido
// (#modal-backdrop), mismo patrón que el detalle de Historial.

// Mismos módulos que sql/permisos_granulares_2026-09-16.sql, agrupados como
// en el sidebar para que la matriz se lea igual de organizada.
const SECCIONES_PERMISOS = [
  { titulo: 'General', modulos: [
    { key: 'dashboard', label: 'Panel' },
  ] },
  { titulo: 'Inventario', modulos: [
    { key: 'inventario', label: 'Inventario' },
    { key: 'inventario-historico', label: 'Historial de inventario' },
    { key: 'nueva-prenda', label: 'Nueva prenda' },
    { key: 'estadisticas', label: 'Estadísticas' },
  ] },
  { titulo: 'Movimientos', modulos: [
    { key: 'entrada', label: 'Entrada' },
    { key: 'salida', label: 'Salida' },
    { key: 'historial', label: 'Historial' },
    { key: 'facturas', label: 'Facturas' },
  ] },
  { titulo: 'Personal', modulos: [
    { key: 'aspirantes', label: 'Selección de personal' },
    { key: 'empleados', label: 'Empleados' },
    { key: 'personal-cumpleanos', label: 'Cumpleaños' },
    { key: 'personal-alertas', label: 'Alertas' },
    { key: 'personal-conductores', label: 'Conductores por ruta' },
    { key: 'personal-perfil', label: 'Perfil sociodemográfico' },
    // Un solo módulo para las dos pantallas: Rotación de personal y Tablero
    // de Gerencia leen lo mismo y el servidor pregunta por esta clave.
    { key: 'personal-rotacion', label: 'Rotación de personal y Tablero de Gerencia' },
    { key: 'capacitacion', label: 'Capacitación de ingreso' },
    // No se cuelga de 'personal-rotacion' a propósito: tener el tablero de
    // rotación no debería dar acceso a leer cómo un exempleado calificó a su jefe.
    { key: 'entrevistas-retiro', label: 'Entrevistas de retiro' },
    { key: 'organigrama', label: 'Organigrama' },
    { key: 'evaluaciones', label: 'Evaluaciones de desempeño' },
    { key: 'planes-mejora', label: 'Planes de mejora' },
    { key: 'permisos-vacaciones', label: 'Permisos y vacaciones' },
    { key: 'incapacidades', label: 'Incapacidades (el diagnostico solo lo ve Gestion Humana)' },
    { key: 'accidentalidad', label: 'Accidentalidad laboral (accidentes de trabajo, indicador 8)' },
    { key: 'informes-disciplinarios', label: 'Informes disciplinarios' },
    { key: 'procesos-disciplinarios', label: 'Procesos disciplinarios' },
  ] },
  { titulo: 'Siniestros', modulos: [
    { key: 'siniestros-transito', label: 'Comparendos, accidentes y siniestros' },
  ] },
  { titulo: 'Parque automotor', modulos: [
    { key: 'parque-automotor', label: 'Vencimiento de documentos' },
    { key: 'alertas-vencimientos', label: 'Alertas de vencimientos' },
    { key: 'mantenimiento', label: 'Seguridad vial (alistamientos y preoperacionales)' },
  ] },
  // El perfil sociodemografico tambien se entra desde este menu, pero NO se
  // lista aca: es la misma vista que ya esta arriba en Personal, asi que el
  // permiso es uno solo ('personal-perfil'). Dos casillas para la misma
  // pantalla solo servirian para dejarlas en desacuerdo.
  { titulo: 'Informes de Gestión Humana y SST', modulos: [
    { key: 'informe-gestion', label: 'Informe de gestion (indicadores SG-SST y PESV)' },
    { key: 'actividades', label: 'Actividades de bienestar (registro y fotos)' },
    { key: 'procesos-disciplinarios-gh', label: 'Procesos disciplinarios gestion humana (solo totales)' },
    { key: 'procesos-disciplinarios-historico', label: 'Procesos disciplinarios historico (solo totales)' },
  ] },
  { titulo: 'Contabilidad', modulos: [
    { key: 'fondo-siniestros', label: 'Fondo de reposición' },
    { key: 'fondo-rendimientos', label: 'Rendimientos del fondo' },
    { key: 'lineas-celulares', label: 'Líneas celulares' },
  ] },
];

// Columnas de Empleados que se pueden ocultar por cuenta (ver
// sql/columnas_ocultas_empleados_2026-09-18.sql) -- a diferencia de
// SECCIONES_PERMISOS, esto NO es aditivo: es una restricción sobre lo que
// ya daría el módulo/grupo, real en el servidor (kardex_empleados_con_perfil
// arma la respuesta sin esas claves). id/nombre/cédula/cargo/área/base/
// ruta/vehículo quedan siempre visibles a propósito -- otras vistas
// (Conductores por ruta, por ejemplo) agrupan por esos campos.
const CAMPOS_EMPLEADO_CORE = [
  { id: 'telefono', label: 'Teléfono' },
  { id: 'email_personal', label: 'Correo personal' },
  { id: 'salario', label: 'Salario' },
  { id: 'fecha_salida', label: 'Fecha de salida' },
  { id: 'motivo_renuncia', label: 'Motivo de renuncia' },
];
const CAMPOS_EMPLEADO_RELACIONES = [
  { id: 'contactos_emergencia', label: 'Contactos de emergencia' },
  { id: 'hijos_empleado', label: 'Hijos' },
];

// Por componentes y no con new Date(iso): Colombia es UTC-5 y una fecha sola
// ('2026-08-20') se interpreta como medianoche UTC, que acá es el día antes.
function usFormatFecha(iso) {
  if (!iso) return '';
  const [a, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  if (!a || !m || !d) return '';
  return new Date(a, m - 1, d).toLocaleDateString('es-CO');
}

Router.register('usuarios', {
  title: 'Usuarios',

  async onEnter() {
    if (!this._bound) {
      document.getElementById('us-form').addEventListener('submit', (e) => this._submit(e));
      document.getElementById('us-superadmin-form').addEventListener('submit', (e) => this._submitSuperadmin(e));
      document.getElementById('us-logo-btn').addEventListener('click', () => LogoEmpresa.abrirDialogo({
        alCerrar: () => { LogoEmpresa._cerrar(); this._pintarLogo(); },
      }));
      this._setupEmpleadoCombobox();
      this._bound = true;
    }
    this._pintarLogo();
    await this._load();
  },

  // El logo actual, sobre fondo claro y oscuro: asi se ve de una si el
  // archivo que subieron tiene el fondo transparente de verdad o trae un
  // recuadro blanco pegado. Si no hay logo, las dos imagenes fallan al
  // cargar y en su lugar queda el aviso de que no hay ninguno.
  _pintarLogo() {
    const tablero = document.getElementById('us-logo-tablero');
    const vacio = document.getElementById('us-logo-vacio');
    if (!tablero || !vacio) return;
    const url = LogoEmpresa.url();
    const prueba = new Image();
    prueba.onload = () => {
      ['us-logo-claro', 'us-logo-oscuro'].forEach((id) => { document.getElementById(id).src = url; });
      tablero.classList.remove('hidden');
      vacio.classList.add('hidden');
    };
    prueba.onerror = () => {
      tablero.classList.add('hidden');
      vacio.classList.remove('hidden');
    };
    prueba.src = url;
  },

  async _load() {
    const [empleados, usuarios, cuentasAutorizadas] = await Promise.all([
      // Se traen también los retirados: hay que poder buscarlos para revisar
      // o cerrar la cuenta de alguien que ya no está. El buscador los marca.
      DB.getEmployees({ onlyActive: false }),
      DB.getUsuariosGrupos(),
      DB.getCuentasAutorizadas(),
    ]);
    this._empleados = empleados;
    this._usuarios = usuarios;
    this._cuentasAutorizadas = cuentasAutorizadas;
    this._render();
  },

  _setupEmpleadoCombobox() {
    const search = document.getElementById('us-empleado-input');
    const hidden = document.getElementById('us-empleado-id');
    const list = document.getElementById('us-empleado-list');
    const MAX_RESULTADOS = 40;

    const renderLista = (query) => {
      const q = query.trim().toLowerCase();
      const sinFiltro = q
        ? this._empleados.filter((e) => e.nombre.toLowerCase().includes(q) || (e.cedula || '').includes(q))
        : this._empleados;
      // Los activos primero: son a quienes se les crea una cuenta casi
      // siempre, y los retirados no deben empujarlos fuera del tope de la
      // lista (que se corta en MAX_RESULTADOS).
      const matches = [...sinFiltro].sort((a, b) => Number(!!b.activo) - Number(!!a.activo));
      if (matches.length === 0) {
        list.innerHTML = '<li class="combobox-empty">Sin resultados.</li>';
      } else {
        const visibles = matches.slice(0, MAX_RESULTADOS);
        list.innerHTML = visibles.map((e) => `<li data-id="${e.id}">${e.nombre} <span class="combobox-cedula">· CC ${e.cedula}${e.activo ? '' : ' · retirado'}</span></li>`).join('');
        if (matches.length > visibles.length) list.innerHTML += `<li class="combobox-empty">Y ${matches.length - visibles.length} más… sigue escribiendo para acotar.</li>`;
      }
      list.classList.remove('hidden');
    };

    search.addEventListener('focus', () => { search.select(); renderLista(search.value); });
    search.addEventListener('input', () => { hidden.value = ''; renderLista(search.value); });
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
      const emailInput = document.getElementById('us-email');
      if (empleado.email_personal && !emailInput.value) emailInput.value = empleado.email_personal;
      list.classList.add('hidden');
    });
  },

  _render() {
    const total = this._usuarios.length;
    // Una cuenta de alguien retirado sigue entrando al ERP mientras nadie la
    // cierre, así que el número va junto al total y no escondido en la lista.
    const retirados = this._usuarios.filter((u) => u.employee && u.employee.activo === false).length;
    document.getElementById('us-contador').textContent = total
      ? `${total} usuario(s) con grupo asignado`
        + (retirados ? ` · ${retirados} de personas que ya no están en la empresa` : '')
      : 'Todavía no se ha creado ningún usuario.';

    const lista = document.getElementById('us-lista');
    lista.innerHTML = this._usuarios.map((u) => {
      // employee nulo = la ficha se borró; no es lo mismo que estar retirado,
      // así que no se dice ni una cosa ni la otra.
      const sinFicha = !u.employee;
      const activo = u.employee?.activo !== false;
      const salida = u.employee?.fecha_salida ? ` (${usFormatFecha(u.employee.fecha_salida)})` : '';
      return `
      <div class="person-row">
        <div class="person-info">
          <div class="person-name">${u.alias}</div>
          <div class="person-meta"><span>${u.employee?.nombre || '—'} · CC ${u.employee?.cedula || '—'}</span></div>
        </div>
        ${sinFicha ? '' : `<span class="tag ${activo ? 'activo' : 'inactivo-tag'}">${activo ? 'Activo' : `Retirado${salida}`}</span>`}
        <span class="tag activo">${u.grupo}</span>
        <button type="button" class="btn-secondary" data-permisos="${u.employee_id}">Editar permisos</button>
        <button type="button" class="btn-secondary" data-reset="${u.employee_id}">Restablecer contraseña</button>
        <button type="button" class="btn-secondary" data-quitar="${u.employee_id}">Quitar grupo</button>
      </div>
    `;
    }).join('');

    // La propia cuenta nunca trae controles para editarse/quitarse a sí
    // misma -- la base de datos lo rechaza igual (ver
    // sql/cuentas_autorizadas_editable_2026-09-22.sql), esto es solo para
    // no mostrar un botón que siempre va a fallar.
    const miEmail = (window.APP_EMAIL || '').toLowerCase();
    const superadmins = document.getElementById('us-superadmins');
    superadmins.innerHTML = this._cuentasAutorizadas.map((c) => {
      const esUnoMismo = c.email.toLowerCase() === miEmail;
      const etiquetaRol = c.rol === 'admin' ? 'Admin — ve y edita todo' : 'Viewer — solo consulta';
      return `
        <div class="person-row">
          <div class="person-info">
            <div class="person-name">${c.email}</div>
          </div>
          ${esUnoMismo ? `
            <span class="tag ${c.rol === 'admin' ? 'activo' : 'inactivo-tag'}">Tú · ${etiquetaRol}</span>
          ` : `
            <select data-rol-de="${c.email}">
              <option value="admin" ${c.rol === 'admin' ? 'selected' : ''}>Admin — ve y edita todo</option>
              <option value="viewer" ${c.rol === 'viewer' ? 'selected' : ''}>Viewer — solo consulta</option>
            </select>
            <button type="button" class="btn-secondary" data-guardar-rol="${c.email}">Guardar</button>
            <button type="button" class="btn-secondary" data-quitar-cuenta="${c.email}">Quitar acceso</button>
          `}
        </div>
      `;
    }).join('');

    lista.querySelectorAll('[data-quitar]').forEach((btn) => {
      btn.addEventListener('click', () => this._quitarGrupo(btn.dataset.quitar));
    });
    lista.querySelectorAll('[data-reset]').forEach((btn) => {
      btn.addEventListener('click', () => this._resetPassword(btn.dataset.reset, btn));
    });
    lista.querySelectorAll('[data-permisos]').forEach((btn) => {
      btn.addEventListener('click', () => this._abrirPermisos(btn.dataset.permisos));
    });
    superadmins.querySelectorAll('[data-guardar-rol]').forEach((btn) => {
      btn.addEventListener('click', () => this._guardarRolCuenta(btn.dataset.guardarRol));
    });
    superadmins.querySelectorAll('[data-quitar-cuenta]').forEach((btn) => {
      btn.addEventListener('click', () => this._quitarCuentaAutorizada(btn.dataset.quitarCuenta));
    });
  },

  async _abrirPermisos(employeeId) {
    const usuario = this._usuarios.find((u) => u.employee_id === employeeId);
    Loading.show('Cargando permisos…');
    let permisos;
    let columnasOcultas;
    let soloActivos;
    try {
      [permisos, columnasOcultas, soloActivos] = await Promise.all([
        DB.getPermisosUsuario(employeeId),
        DB.getColumnasOcultasEmpleado(employeeId),
        DB.getSoloActivosEmpleado(employeeId),
      ]);
    } catch (err) {
      Loading.hide();
      alert('No se pudieron cargar los permisos: ' + err.message);
      return;
    }
    Loading.hide();

    const filaColumna = (c) => `
      <tr data-campo="${c.id}">
        <td style="text-align:center"><input type="checkbox" data-campo-check ${columnasOcultas.has(c.id) ? '' : 'checked'} /></td>
        <td>${c.label}</td>
      </tr>
    `;
    const tituloGrupoColumnas = (texto) => `<tr><td colspan="2" style="background:var(--slate-50);font-weight:700;color:var(--slate-500);font-size:0.76rem;text-transform:uppercase;letter-spacing:0.04em">${texto}</td></tr>`;

    document.getElementById('modal-body').innerHTML = `
      <div class="modal-header">
        <span class="modal-header-fecha">Permisos de ${usuario?.alias || 'este usuario'}</span>
      </div>
      <p class="view-intro">Permisos sueltos por módulo, además de lo que ya le da su grupo (${usuario?.grupo || '—'}).</p>
      ${usuario?.grupo === 'GERENCIA'
        ? '<p class="view-intro">GERENCIA ya ve todos los módulos sin que se marque nada aquí, y no puede cambiar nada. Marca solo lo que esta cuenta deba poder agregar, editar o borrar.</p>'
        : ''}
      <div class="table-wrap">
        <table id="perm-tabla">
          <thead><tr><th>Módulo</th><th style="text-align:center">Ver</th><th style="text-align:center">Agregar</th><th style="text-align:center">Editar</th><th style="text-align:center">Borrar</th></tr></thead>
          <tbody>
            ${SECCIONES_PERMISOS.map((seccion) => `
              <tr><td colspan="5" style="background:var(--slate-50);font-weight:700;color:var(--slate-500);font-size:0.76rem;text-transform:uppercase;letter-spacing:0.04em">${seccion.titulo}</td></tr>
              ${seccion.modulos.map((m) => {
                const p = permisos[m.key] || {};
                return `
                  <tr data-modulo="${m.key}">
                    <td>${m.label}</td>
                    <td style="text-align:center"><input type="checkbox" data-accion="ver" ${p.ver ? 'checked' : ''} /></td>
                    <td style="text-align:center"><input type="checkbox" data-accion="agregar" ${p.agregar ? 'checked' : ''} /></td>
                    <td style="text-align:center"><input type="checkbox" data-accion="editar" ${p.editar ? 'checked' : ''} /></td>
                    <td style="text-align:center"><input type="checkbox" data-accion="borrar" ${p.borrar ? 'checked' : ''} /></td>
                  </tr>
                `;
              }).join('')}
            `).join('')}
          </tbody>
        </table>
      </div>

      <div class="modal-section" style="margin-top:1.4rem">
        <h3 class="modal-section-title">Columnas visibles de Empleados</h3>
        <p class="view-intro" style="margin:0 0 0.6rem">Por defecto ve todo. Desmarca lo que esta cuenta NO deba ver ni descargar en Excel -- aplica en cualquier vista donde vea información de empleados (Empleados, Alertas, Cumpleaños, Conductores, Perfil).</p>
        <label class="checkbox-label" style="display:block;margin:0 0 1rem">
          <input type="checkbox" id="col-solo-activos" ${soloActivos ? 'checked' : ''} />
          Mostrarle solo empleados activos (nunca inactivos/retirados, ni pidiendo "Todos" desde el buscador)
        </label>
        <div class="table-wrap">
          <table id="col-tabla">
            <tbody>
              ${tituloGrupoColumnas('Datos laborales y contacto')}
              ${CAMPOS_EMPLEADO_CORE.map(filaColumna).join('')}
              ${tituloGrupoColumnas('Perfil sociodemográfico')}
              ${CAMPOS_SOCIODEMOGRAFICOS.map(filaColumna).join('')}
              ${tituloGrupoColumnas('Relaciones')}
              ${CAMPOS_EMPLEADO_RELACIONES.map(filaColumna).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div style="margin-top:1.2rem">
        <button type="button" id="perm-guardar-btn">Guardar permisos</button>
        <p id="perm-msg" class="form-msg"></p>
      </div>
    `;
    document.getElementById('modal-box').classList.add('modal-wide');
    document.getElementById('modal-backdrop').classList.remove('hidden');

    document.getElementById('perm-guardar-btn').addEventListener('click', () => this._guardarPermisos(employeeId));
  },

  async _guardarPermisos(employeeId) {
    const msg = document.getElementById('perm-msg');
    const filas = [...document.querySelectorAll('#perm-tabla tr[data-modulo]')].map((tr) => {
      const get = (accion) => tr.querySelector(`input[data-accion="${accion}"]`).checked;
      return { modulo: tr.dataset.modulo, ver: get('ver'), agregar: get('agregar'), editar: get('editar'), borrar: get('borrar') };
    });
    // Las dos listas: los campos que quedan ocultos y TODOS los que esta
    // pantalla ofrece. La segunda es la que delimita el borrado en la base,
    // para no tocar lo que la pantalla no muestra. Ver db.js.
    const filasCampo = [...document.querySelectorAll('#col-tabla tr[data-campo]')];
    const camposGestionados = filasCampo.map((tr) => tr.dataset.campo);
    const columnasOcultas = filasCampo
      .filter((tr) => !tr.querySelector('input[data-campo-check]').checked)
      .map((tr) => tr.dataset.campo);
    const soloActivos = document.getElementById('col-solo-activos').checked;

    Loading.show('Guardando…');
    try {
      await Promise.all([
        DB.guardarPermisosUsuario(employeeId, filas),
        DB.guardarColumnasOcultasEmpleado(employeeId, columnasOcultas, camposGestionados),
        DB.guardarSoloActivosEmpleado(employeeId, soloActivos),
      ]);
      msg.textContent = 'Permisos guardados.';
      msg.className = 'form-msg success';
    } catch (err) {
      msg.textContent = 'No se pudo guardar: ' + err.message;
      msg.className = 'form-msg error';
    } finally {
      Loading.hide();
    }
  },

  async _quitarGrupo(employeeId) {
    const usuario = this._usuarios.find((u) => u.employee_id === employeeId);
    if (!confirm(`¿Quitar el grupo de "${usuario?.alias || 'este usuario'}"? Su cuenta sigue existiendo, solo deja de tener grupo asignado (y de poder aprobar permisos, si lo tenía).`)) return;
    Loading.show('Quitando…');
    try {
      await DB.quitarGrupoUsuario(employeeId);
      await this._load();
    } catch (err) {
      alert('No se pudo quitar: ' + err.message);
    } finally {
      Loading.hide();
    }
  },

  async _submit(e) {
    e.preventDefault();
    const msg = document.getElementById('us-msg');
    const passwordBox = document.getElementById('us-password-box');
    msg.textContent = '';
    msg.className = 'form-msg';
    passwordBox.classList.add('hidden');

    const employeeId = document.getElementById('us-empleado-id').value;
    const alias = document.getElementById('us-alias').value.trim();
    const email = document.getElementById('us-email').value.trim();
    const grupo = document.getElementById('us-grupo').value;

    if (!employeeId) {
      msg.textContent = 'Selecciona un empleado de la lista.';
      msg.className = 'form-msg error';
      return;
    }
    if (!alias || !email || !grupo) {
      msg.textContent = 'Alias, correo y grupo son obligatorios.';
      msg.className = 'form-msg error';
      return;
    }

    const submitBtn = e.target.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    Loading.show('Creando…');
    try {
      const resultado = await DB.crearUsuario({ employeeId, email, alias, grupo });
      if (resultado.created && resultado.tempPassword) {
        passwordBox.textContent = `Cuenta creada. Contraseña temporal: ${resultado.tempPassword} — cópiala ahora y compártela con el empleado, no se vuelve a mostrar.`;
        passwordBox.classList.remove('hidden');
      } else {
        // Decir solo "ya existía" dejaba a quien la creó sin saber como
        // seguir: la cuenta existe pero nadie sabe su contraseña.
        msg.textContent = 'Esta cuenta ya existía — se actualizó su grupo. '
          + 'Si no tienes la contraseña, usa "Restablecer contraseña" en la lista de abajo.';
        msg.className = 'form-msg success';
      }
      document.getElementById('us-form').reset();
      await this._load();
    } catch (err) {
      msg.textContent = 'No se pudo crear: ' + err.message;
      msg.className = 'form-msg error';
    } finally {
      submitBtn.disabled = false;
      Loading.hide();
    }
  },

  // Contraseña nueva para una cuenta que ya existe. Es el camino de salida
  // cuando nadie copió la temporal del día que se creó: antes de esto, el
  // formulario respondía "esta cuenta ya existía" y no había nada más que
  // hacer desde el ERP.
  async _resetPassword(employeeId, boton) {
    const usuario = this._usuarios.find((u) => u.employee_id === employeeId);
    const quien = usuario?.employee?.nombre || usuario?.alias || 'esta persona';
    if (!confirm(
      `Se genera una contraseña nueva para ${quien}.\n\n`
      + 'La contraseña anterior deja de servir de inmediato. Si la persona '
      + 'está usando el ERP en este momento, va a tener que volver a entrar.'
    )) return;

    const msg = document.getElementById('us-msg');
    const passwordBox = document.getElementById('us-password-box');
    msg.textContent = '';
    msg.className = 'form-msg';
    passwordBox.classList.add('hidden');
    boton.disabled = true;
    Loading.show('Generando contraseña…');
    try {
      const r = await DB.resetPasswordUsuario({ employeeId });
      passwordBox.textContent = `Contraseña nueva de ${r.nombre || quien} (${r.email}): `
        + `${r.tempPassword} — cópiala ahora y compártela, no se vuelve a mostrar.`;
      passwordBox.classList.remove('hidden');
      // La contraseña YA cambió aunque no se haya podido dejar constancia:
      // callarlo seria peor, porque quedaria un cambio sin rastro y nadie
      // sabria que falta correr el SQL.
      if (r.auditado === false) {
        msg.textContent = 'La contraseña se cambió, pero no quedó constancia de quién lo hizo: falta correr sql/usuarios_reset_password_2026-10-30.sql.';
        msg.className = 'form-msg error';
      }
      await this._load();
    } catch (err) {
      msg.textContent = 'No se pudo restablecer: ' + err.message;
      msg.className = 'form-msg error';
    } finally {
      boton.disabled = false;
      Loading.hide();
    }
  },

  async _submitSuperadmin(e) {
    e.preventDefault();
    const msg = document.getElementById('us-superadmin-msg');
    msg.textContent = '';
    msg.className = 'form-msg';

    const email = document.getElementById('us-superadmin-email').value.trim();
    const rol = document.getElementById('us-superadmin-rol').value;
    if (!email) {
      msg.textContent = 'Escribe un correo.';
      msg.className = 'form-msg error';
      return;
    }

    const submitBtn = e.target.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    Loading.show('Dando acceso…');
    try {
      await DB.guardarCuentaAutorizada(email, rol);
      document.getElementById('us-superadmin-form').reset();
      msg.textContent = `Listo -- ${email} ya tiene acceso total. Si todavía no tiene una cuenta de acceso, créala en Supabase (Authentication → Users).`;
      msg.className = 'form-msg success';
      this._cuentasAutorizadas = await DB.getCuentasAutorizadas();
      this._render();
    } catch (err) {
      msg.textContent = 'No se pudo dar acceso: ' + err.message;
      msg.className = 'form-msg error';
    } finally {
      submitBtn.disabled = false;
      Loading.hide();
    }
  },

  async _guardarRolCuenta(email) {
    const select = document.querySelector(`[data-rol-de="${email}"]`);
    const rol = select.value;
    Loading.show('Guardando…');
    try {
      await DB.guardarCuentaAutorizada(email, rol);
      this._cuentasAutorizadas = await DB.getCuentasAutorizadas();
      this._render();
    } catch (err) {
      alert('No se pudo guardar: ' + err.message);
    } finally {
      Loading.hide();
    }
  },

  async _quitarCuentaAutorizada(email) {
    if (!confirm(`¿Quitarle el acceso total a "${email}"? Su cuenta de acceso sigue existiendo, solo deja de poder entrar a Kardex.`)) return;
    Loading.show('Quitando…');
    try {
      await DB.quitarCuentaAutorizada(email);
      this._cuentasAutorizadas = await DB.getCuentasAutorizadas();
      this._render();
    } catch (err) {
      alert('No se pudo quitar: ' + err.message);
    } finally {
      Loading.hide();
    }
  },
});

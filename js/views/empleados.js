// Las etiquetas de estado de un proceso disciplinario, para la sección
// Disciplinario de la ficha. NO se reusa el PD_ESTADOS de
// js/views/procesos-disciplinarios.js: ese archivo lo declara con `const`, que
// no cuelga nada de window, y además puede no haberse cargado (hay cuentas
// que ven Empleados y no Procesos). Si se agrega un estado en la base, va en
// los dos lados.
const EMP_PD_ESTADOS = {
  citacion: 'Citación a descargos',
  descargos: 'Descargos rendidos',
  decision: 'Con decisión',
  finalizado: 'Finalizado',
  cancelado: 'Cancelado',
};

// Campos del perfil sociodemográfico (diagnóstico SG-SST). Centralizados
// acá para poder generar el formulario del modal y leer/guardar sus
// valores desde la misma lista, en vez de repetir cada campo tres veces.
const CAMPOS_SOCIODEMOGRAFICOS = [
  { id: 'tipo_identificacion', label: 'Tipo de identificación', type: 'select', options: ['CC', 'CE', 'TI', 'PA', 'Otro'] },
  { id: 'fecha_nacimiento', label: 'Fecha de nacimiento', type: 'date' },
  { id: 'sexo', label: 'Sexo', type: 'select', options: ['Masculino', 'Femenino', 'Otro'] },
  { id: 'estado_civil', label: 'Estado civil', type: 'select', options: ['Soltero(a)', 'Casado(a)', 'Unión libre', 'Separado(a)', 'Divorciado(a)', 'Viudo(a)'] },
  { id: 'grado_escolaridad', label: 'Grado de escolaridad', type: 'select', options: ['Primaria', 'Secundaria incompleta', 'Secundaria completa', 'Técnico', 'Tecnólogo', 'Universitario', 'Posgrado'] },
  { id: 'composicion_familiar', label: 'Composición familiar', type: 'text', placeholder: 'Ej: cónyuge y 2 hijos' },
  { id: 'personas_a_cargo', label: 'Personas a cargo', type: 'number' },
  { id: 'cabeza_familia', label: '¿Es cabeza de familia?', type: 'checkbox' },
  { id: 'estrato_socioeconomico', label: 'Estrato socioeconómico', type: 'select', options: ['1', '2', '3', '4', '5', '6'] },
  { id: 'lugar_residencia', label: 'Lugar de residencia (municipio)', type: 'text' },
  { id: 'direccion_residencia', label: 'Dirección de residencia', type: 'text' },
  { id: 'barrio', label: 'Barrio', type: 'text' },
  { id: 'tipo_vivienda', label: 'Tipo de vivienda', type: 'select', options: ['Propia urbana', 'En arriendo urbano', 'Familiar urbano', 'Propia rural', 'En arriendo rural', 'Familiar rural'] },
  { id: 'medio_desplazamiento', label: 'Medio de desplazamiento', type: 'select', options: ['A pie', 'Bicicleta', 'Moto propia', 'Vehículo propio', 'Transporte público', 'Transporte de la empresa', 'Otro'] },
  { id: 'raza', label: 'Grupo étnico', type: 'select', options: ['Negro(a), mulato(a), afrocolombiano(a)', 'Indígena', 'Raizal del archipiélago de San Andrés y Providencia', 'Rom (gitano)', 'Ninguna de las anteriores'] },
  { id: 'tipo_sangre', label: 'Tipo de sangre', type: 'select', options: ['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'] },
  { id: 'turno_trabajo', label: 'Turno de trabajo', type: 'select', options: ['Diurno', 'Nocturno', 'Mixto'] },
  { id: 'tipo_vinculacion', label: 'Tipo de vinculación', type: 'text' },
  { id: 'fecha_ingreso', label: 'Fecha de ingreso', type: 'date' },
  { id: 'conduce', label: '¿Conduce para el desempeño de sus funciones?', type: 'checkbox' },
  { id: 'tipo_vehiculo_conduce', label: 'Tipo de vehículo que conduce', type: 'text' },
  { id: 'anios_experiencia_conduccion', label: 'Años de experiencia en conducción', type: 'number' },
  { id: 'talla_camisa', label: 'Talla de camisa', type: 'select', options: ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'] },
  { id: 'talla_pantalon', label: 'Talla de pantalón', type: 'select', options: ['28', '30', '32', '34', '36', '38', '40', '42', '44', '46'] },
  { id: 'talla_calzado', label: 'Talla de calzado', type: 'select', options: ['35', '36', '37', '38', '39', '40', '41', '42', '43', '44', '45', '46'] },
  { id: 'eps', label: 'EPS', type: 'datalist', options: EPS_COLOMBIA },
  { id: 'arl', label: 'ARL', type: 'datalist', options: ARL_COLOMBIA },
  { id: 'fondo_pension', label: 'Fondo de pensión', type: 'datalist', options: FONDOS_PENSION_COLOMBIA },
  { id: 'caja_compensacion', label: 'Caja de compensación', type: 'datalist', options: CAJAS_COMPENSACION_COLOMBIA },
  { id: 'observaciones', label: 'Observaciones', type: 'textarea' },
];

// Agrupa CAMPOS_SOCIODEMOGRAFICOS en tarjetas para el detalle -- antes era
// una sola grilla plana de ~27 campos, difícil de escanear para ver qué
// falta. fecha_nacimiento, fecha_ingreso y observaciones no van acá: las dos
// fechas ya se destacan arriba como "hecho" y observaciones es texto libre
// sin sentido de "pendiente".
const SECCIONES_DETALLE = [
  { titulo: 'Datos personales', campos: ['tipo_identificacion', 'sexo', 'estado_civil', 'grado_escolaridad', 'raza', 'tipo_sangre'] },
  { titulo: 'Composición familiar', campos: ['composicion_familiar', 'personas_a_cargo', 'cabeza_familia'] },
  { titulo: 'Vivienda y ubicación', campos: ['estrato_socioeconomico', 'lugar_residencia', 'direccion_residencia', 'barrio', 'tipo_vivienda', 'medio_desplazamiento'] },
  { titulo: 'Vinculación laboral', campos: ['turno_trabajo', 'tipo_vinculacion'] },
  { titulo: 'Experiencia como conductor', campos: ['conduce', 'tipo_vehiculo_conduce', 'anios_experiencia_conduccion'] },
  { titulo: 'Dotación (tallas)', campos: ['talla_camisa', 'talla_pantalon', 'talla_calzado'] },
  { titulo: 'Afiliaciones', campos: ['eps', 'arl', 'fondo_pension', 'caja_compensacion'] },
];

// Etiquetas legibles para el historial de cambios (empleado-auditoria-lista)
// -- telefono/email_personal no están en CAMPOS_SOCIODEMOGRAFICOS porque
// viven en "employees", no en el perfil, pero sí se auditan igual (ver
// perfil_publico_guardar en sql/perfil_publico.sql).
const CAMPOS_AUDITORIA_LABELS = {
  telefono: 'Teléfono',
  email_personal: 'Correo personal',
  ...Object.fromEntries(CAMPOS_SOCIODEMOGRAFICOS.map((c) => [c.id, c.label])),
};

function campoVacio(valor) {
  return valor === null || valor === undefined || valor === '';
}

function valorCampoDetalle(campo, valor) {
  if (campoVacio(valor)) return '—';
  if (campo.type === 'checkbox') return valor ? 'Sí' : 'No';
  if (campo.type === 'date') return formatFecha(valor);
  // Estos campos los autodiligencia la propia persona desde el link
  // público (perfil-publico.html), sin ningún login -- se escapan antes de
  // insertarlos como HTML por la misma razón que ya se hace con los
  // siniestros (ver escapeHtml más abajo): cualquiera podría escribir
  // <script> en, por ejemplo, "Dirección de residencia".
  return escapeHtml(valor);
}

// Rutas cuyos conductores también deben quedar registrados en Sonar
// Telematics -- mantener sincronizada con RUTA_A_CUENTA en
// supabase/functions/sonar-consultar-conductor/index.ts (Combuses tiene más de
// una cuenta/flota en Sonar, así que cada ruta nueva se agrega en los dos
// lados: acá solo decide si se ofrece la consulta; la Edge Function busca
// en todas las cuentas y dice en cuál quedó registrado).
const RUTAS_SONAR = ['700', '2', '41', '313', 'AEROPUERTO', 'URBANAS ZAMORA-ARANJUEZ', 'ARANJUEZ - GUADALUPE'];

// Nombres de ruta sin dígitos que son, en realidad, otra forma de escribir
// una ruta que ya está en RUTAS_SONAR (en la flota la ruta 2 se llama
// ZAMORA) -- alguien puede digitar el nombre en vez del código. También
// debe repetirse en sonar-consultar-conductor/index.ts.
const ALIAS_RUTA = { ZAMORA: '2' };

// La ruta puede quedar escrita como "700", "Ruta 700" o "R700" según quién
// la digite -- si tiene dígitos se compara solo por esos (para no depender
// del formato); las rutas con nombre (ej. "AEROPUERTO", sin dígitos) se
// comparan por el texto completo.
function normalizaRuta(ruta) {
  const texto = String(ruta || '').trim().toUpperCase();
  const digitos = texto.replace(/\D/g, '');
  return digitos || ALIAS_RUTA[texto] || texto;
}

function esRutaSonar(ruta) {
  return RUTAS_SONAR.includes(normalizaRuta(ruta));
}

function esCargoConductor(cargo) {
  return /conductor/i.test(cargo || '');
}

function esConductorRutaSonar(empleado) {
  return esCargoConductor(empleado?.cargo) && esRutaSonar(empleado?.ruta);
}

// Los datos de siniestros vienen de un Google Sheet externo que llena a
// mano el equipo de SST (texto libre en varios campos) -- se escapan antes
// de insertarlos como HTML para no romper el layout si alguien escribe
// comillas, < o & en una descripción.
function escapeHtml(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function formatFecha(iso) {
  return iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('es-CO') : '—';
}

// Para nombres de archivo descargables (PDF): sin tildes ni mayúsculas, y
// sin caracteres que Windows no acepta en un nombre de archivo.
function slugArchivo(texto) {
  return String(texto || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

// "Firma" de un nombre: mismas palabras sin importar el orden (ej. "MEDINA
// URREGO CRISTHIAN DANIEL" y "CRISTHIAN DANIEL MEDINA URREGO" dan la misma
// firma) -- para detectar posibles empleados duplicados por nombre. Debe
// coincidir con la normalización que usa el reporte de duplicados (SQL).
function firmaNombre(nombre) {
  return String(nombre || '')
    .toUpperCase()
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .filter(Boolean)
    .sort()
    .join('|');
}

// Para los avisos de "ya existe alguien con este nombre/cédula": deja claro
// si es un reingreso real (inactivo, con fecha y motivo de salida) en vez de
// solo decir "inactivo" a secas -- es la información que hace falta para
// decidir si es la misma persona o un homónimo.
function descripcionEstadoEmpleado(h) {
  if (h.activo) return 'activo';
  let desc = 'inactivo';
  if (h.fecha_salida) desc += ` desde el ${formatFecha(h.fecha_salida)}`;
  if (h.motivo_renuncia) desc += ` (motivo: ${h.motivo_renuncia})`;
  return desc;
}

// Mismo criterio de períodos que Historial (ver js/views/historial.js):
// Combuses entrega dotación 3 veces al año, el período se calcula solo a
// partir de la fecha de entrega, sin depender de que alguien lo anote.
function periodoDeFecha(fechaEntregaISO) {
  if (!fechaEntregaISO) return null;
  const [year, month] = fechaEntregaISO.split('-').map(Number);
  const nombre = month <= 4 ? 'Abril' : month <= 8 ? 'Agosto' : 'Diciembre';
  return `${nombre} ${year}`;
}

// Para Excel: number de serie de fecha (días desde 1899-12-30, la misma
// cuenta que usa Excel), calculado a mano con Date.UTC en vez de entregarle
// un objeto Date de JS a SheetJS. Se probó con un objeto Date normal
// (new Date(`${iso}T00:00:00`)) y el redondeo de SheetJS al pasarlo a
// número de serie corría la fecha casi un día completo (quedaba
// "2026-09-06 23:59:44" en vez de 7/9/2026) -- con el cálculo manual sale
// exacto, sin residuo de hora, y el formato d/m/aaaa se fija en _buildExcel.
function fechaCeldaExcel(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000);
}

function formatSalario(valor) {
  if (valor === null || valor === undefined || valor === '') return '—';
  return Number(valor).toLocaleString('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });
}

// Convierte un valor en pesos a su escritura en letras (mayúsculas, sin
// acentuar "MIL"/"MILLÓN" con "UNO" -- ver apócope más abajo), para el
// certificado laboral ("la suma de UN MILLÓN... PESOS ($1.000.000)").
// Solo para empleados.salario, que siempre es un entero en pesos (sin
// centavos), así que no hay parte decimal que manejar.
function numeroALetras(valor) {
  const numero = Math.round(Number(valor) || 0);
  if (numero === 0) return 'CERO';

  const UNIDADES = ['', 'UN', 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE'];
  const DIEZ_A_DIECINUEVE = ['DIEZ', 'ONCE', 'DOCE', 'TRECE', 'CATORCE', 'QUINCE', 'DIECISÉIS', 'DIECISIETE', 'DIECIOCHO', 'DIECINUEVE'];
  const VEINTIS = ['VEINTE', 'VEINTIÚN', 'VEINTIDÓS', 'VEINTITRÉS', 'VEINTICUATRO', 'VEINTICINCO', 'VEINTISÉIS', 'VEINTISIETE', 'VEINTIOCHO', 'VEINTINUEVE'];
  const DECENAS = ['', '', '', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'];
  const CENTENAS = ['', 'CIENTO', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS', 'QUINIENTOS', 'SEISCIENTOS', 'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS'];

  // n entre 0 y 999. "UN" (no "UNO") a propósito: en este documento el
  // número siempre queda pegado a un sustantivo después (MIL, MILLÓN(ES) o
  // PESOS), y ahí es donde aplica la apócope de "uno" -> "un" en español.
  function tresDigitos(n) {
    if (n === 0) return '';
    if (n === 100) return 'CIEN';
    const centena = Math.floor(n / 100);
    const resto = n % 100;
    const partes = [];
    if (centena > 0) partes.push(CENTENAS[centena]);
    if (resto > 0) {
      if (resto < 10) partes.push(UNIDADES[resto]);
      else if (resto < 20) partes.push(DIEZ_A_DIECINUEVE[resto - 10]);
      else if (resto < 30) partes.push(VEINTIS[resto - 20]);
      else {
        const decena = Math.floor(resto / 10);
        const unidad = resto % 10;
        partes.push(unidad === 0 ? DECENAS[decena] : `${DECENAS[decena]} Y ${UNIDADES[unidad]}`);
      }
    }
    return partes.join(' ');
  }

  const millones = Math.floor(numero / 1000000);
  const miles = Math.floor((numero % 1000000) / 1000);
  const resto = numero % 1000;

  const partes = [];
  if (millones > 0) partes.push(millones === 1 ? 'UN MILLÓN' : `${tresDigitos(millones)} MILLONES`);
  if (miles > 0) partes.push(miles === 1 ? 'MIL' : `${tresDigitos(miles)} MIL`);
  if (resto > 0) partes.push(tresDigitos(resto));
  return partes.join(' ');
}

// Antigüedad y edad son datos que se leen de un vistazo (no hay que ir
// campo por campo a calcularlos a mano), por eso se destacan aparte en el
// detalle en vez de quedar mezclados en la grilla con todo lo demás.
function antiguedadTexto(fechaIngresoISO) {
  if (!fechaIngresoISO) return '—';
  const ingreso = new Date(`${fechaIngresoISO}T00:00:00`);
  const hoy = new Date();
  let meses = (hoy.getFullYear() - ingreso.getFullYear()) * 12 + (hoy.getMonth() - ingreso.getMonth());
  if (hoy.getDate() < ingreso.getDate()) meses--;
  meses = Math.max(0, meses);
  if (meses < 12) return `${meses} ${meses === 1 ? 'mes' : 'meses'}`;
  const anios = Math.floor(meses / 12);
  return `${anios} ${anios === 1 ? 'año' : 'años'}`;
}

function edadTexto(fechaNacimientoISO) {
  if (!fechaNacimientoISO) return '—';
  const nacimiento = new Date(`${fechaNacimientoISO}T00:00:00`);
  const hoy = new Date();
  let edad = hoy.getFullYear() - nacimiento.getFullYear();
  const sinCumplirAun = hoy.getMonth() < nacimiento.getMonth()
    || (hoy.getMonth() === nacimiento.getMonth() && hoy.getDate() < nacimiento.getDate());
  if (sinCumplirAun) edad--;
  return `${edad} años`;
}

function campoSociodemograficoHtml(campo, valor) {
  const id = `socio-${campo.id}`;
  if (campo.type === 'select') {
    const opciones = ['<option value="">—</option>']
      .concat(campo.options.map((o) => `<option value="${o}" ${valor === o ? 'selected' : ''}>${o}</option>`))
      .join('');
    return `<label>${campo.label}<select id="${id}">${opciones}</select></label>`;
  }
  if (campo.type === 'datalist') {
    const opciones = campo.options.map((o) => `<option value="${o}"></option>`).join('');
    return `<label>${campo.label}<input type="text" id="${id}" list="${id}-list" value="${valor || ''}" autocomplete="off" /><datalist id="${id}-list">${opciones}</datalist></label>`;
  }
  if (campo.type === 'checkbox') {
    return `<label class="checkbox-label"><input type="checkbox" id="${id}" ${valor ? 'checked' : ''} /> ${campo.label}</label>`;
  }
  if (campo.type === 'textarea') {
    return `<label style="grid-column:1/-1">${campo.label}<textarea id="${id}" rows="2">${valor || ''}</textarea></label>`;
  }
  return `<label>${campo.label}<input type="${campo.type}" id="${id}" value="${valor || ''}" ${campo.placeholder ? `placeholder="${campo.placeholder}"` : ''} /></label>`;
}

Router.register('empleados', {
  title: 'Empleados',
  async onEnter() {
    if (!this._bound) {
      ['empleados-search', 'empleados-filtro-fecha-desde', 'empleados-filtro-fecha-hasta'].forEach((id) => {
        document.getElementById(id).addEventListener('input', () => this._render());
      });
      ['empleados-estado', 'empleados-filtro-cargo', 'empleados-filtro-area', 'empleados-filtro-perfil'].forEach((id) => {
        document.getElementById(id).addEventListener('change', () => this._render());
      });
      document.getElementById('empleados-nuevo-btn').addEventListener('click', () => this._abrirModal(null));

      // Barrido de Sonar: solo admin. Dispara altas en un sistema externo
      // que ve toda la flota, no es algo para una cuenta de consulta.
      const sonarBtn = document.getElementById('empleados-sonar-btn');
      if (sonarBtn && window.APP_ROLE === 'admin') {
        sonarBtn.classList.remove('hidden');
        sonarBtn.addEventListener('click', () => {
          const conductores = (this._employees || [])
            .filter((e) => e.activo && esConductorRutaSonar(e))
            .sort((a, b) => String(a.ruta || '').localeCompare(String(b.ruta || ''), 'es')
              || String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es'));
          SonarBarrido.abrir(conductores);
        });
        document.getElementById('emp-sonar-consultar-btn')
          ?.addEventListener('click', () => SonarBarrido.consultarTodos());
        document.getElementById('emp-sonar-registrar-btn')
          ?.addEventListener('click', () => SonarBarrido.registrarFaltantes());
        document.getElementById('emp-sonar-parar-btn')
          ?.addEventListener('click', () => SonarBarrido.parar());
        document.getElementById('emp-sonar-cerrar-btn')
          ?.addEventListener('click', () => SonarBarrido.cerrar());
      }
      document.getElementById('empleados-filtros-limpiar').addEventListener('click', () => this._limpiarFiltros());
      document.getElementById('empleados-export-btn').addEventListener('click', () => this._exportExcel());
      document.getElementById('empleados-links-btn').addEventListener('click', () => this._mostrarLinkActualizacionModal());
      document.getElementById('empleados-card-pendientes').addEventListener('click', () => this._filtrarPendientes());
      this._bound = true;
    }
    await this._load();
  },

  async _load() {
    const employees = await DB.getEmployeesConPerfil({ onlyActive: false });
    this._employees = employees;

    const activos = employees.filter((e) => e.activo);
    const completos = activos.filter((e) => e.perfil_sociodemografico).length;
    document.getElementById('empleados-stat-total').textContent = activos.length;
    document.getElementById('empleados-stat-completos').textContent = completos;
    document.getElementById('empleados-stat-pendientes').textContent = activos.length - completos;

    this._llenarFiltros(employees);
    this._render();
  },

  // Cargo/Área se llenan con los valores que realmente existen en los
  // datos (no una lista fija) -- así el filtro nunca queda desactualizado
  // ni ofrece opciones que no tienen a nadie detrás. Se preserva la
  // selección previa si sigue existiendo, para no perder el filtro activo
  // cada vez que se recarga la lista (ej. después de guardar un empleado).
  _llenarFiltros(employees) {
    const llenarSelect = (id, valores) => {
      const sel = document.getElementById(id);
      const actual = sel.value;
      const opciones = [...new Set(valores.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
      sel.innerHTML = `<option value="">${sel.dataset.todos}</option>` + opciones.map((v) => `<option value="${v}">${v}</option>`).join('');
      if (opciones.includes(actual)) sel.value = actual;
    };
    llenarSelect('empleados-filtro-cargo', employees.map((e) => e.cargo));
    llenarSelect('empleados-filtro-area', employees.map((e) => e.area));
  },

  // Opciones sugeridas para el campo "Ruta" del formulario -- combina las
  // rutas que ya existen en los datos con RUTAS_SONAR (para que 700/2/41/
  // AEROPUERTO siempre aparezcan, aunque todavía no haya nadie con esa
  // ruta exacta). Es un <datalist>, no un <select>: sigue permitiendo
  // escribir una ruta nueva, pero evita que alguien escriba "Ruta 700" o
  // "aereopuerto" (con error) cuando ya existe la forma correcta para
  // elegir -- ese tipo de variantes es justo lo que rompía el cruce con
  // Sonar antes de normalizar la comparación.
  _rutaOpciones() {
    const existentes = (this._employees || []).map((e) => e.ruta);
    return [...new Set([...RUTAS_SONAR, ...existentes].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  },

  _limpiarFiltros() {
    document.getElementById('empleados-search').value = '';
    document.getElementById('empleados-estado').value = 'activos';
    document.getElementById('empleados-filtro-cargo').value = '';
    document.getElementById('empleados-filtro-area').value = '';
    document.getElementById('empleados-filtro-perfil').value = '';
    document.getElementById('empleados-filtro-fecha-desde').value = '';
    document.getElementById('empleados-filtro-fecha-hasta').value = '';
    this._render();
  },

  // Atajo desde la tarjeta "Perfiles pendientes": antes había que abrir
  // Filtros avanzados a mano y elegir "Pendiente" ahí adentro. Estado se
  // pone en "todos" (no solo activos) para no esconder un pendiente de
  // alguien que ya salió sin completar su perfil.
  _filtrarPendientes() {
    document.getElementById('empleados-search').value = '';
    document.getElementById('empleados-estado').value = 'todos';
    document.getElementById('empleados-filtro-cargo').value = '';
    document.getElementById('empleados-filtro-area').value = '';
    document.getElementById('empleados-filtro-perfil').value = 'pendiente';
    document.getElementById('empleados-filtro-fecha-desde').value = '';
    document.getElementById('empleados-filtro-fecha-hasta').value = '';
    document.getElementById('empleados-filtros-avanzados').open = true;
    this._render();
  },

  // Exporta justo lo que está filtrado en pantalla (ver _render), para que
  // "todos" o un subconjunto (ej. solo activos de un área) coincida con lo
  // que el usuario está viendo cuando lo pide.
  async _exportExcel() {
    const btn = document.getElementById('empleados-export-btn');
    const empleados = this._filtrados || [];
    if (empleados.length === 0) {
      alert('No hay empleados para exportar con estos filtros.');
      return;
    }
    btn.disabled = true;
    Loading.show('Preparando Excel…');
    try {
      this._buildExcel(empleados);
    } finally {
      btn.disabled = false;
      Loading.hide();
    }
  },

  // Una fila por empleado, con las columnas agrupadas igual que el detalle
  // en pantalla (datos laborales primero, luego el perfil sociodemográfico
  // completo tomado de CAMPOS_SOCIODEMOGRAFICOS para no repetir esa lista).
  // Las fechas van como números de serie de Excel (ver fechaCeldaExcel) con
  // formato d/m/aaaa, para que en Excel se puedan ordenar/filtrar como
  // fecha de verdad y no como texto.
  //
  // Las columnas que el admin le ocultó a esta cuenta desde Usuarios (ver
  // DB.camposOcultosEmpleados, sql/columnas_ocultas_empleados_2026-09-18.sql)
  // ni siquiera aparecen acá -- no es que salgan vacías, la columna entera
  // se omite del archivo.
  _buildExcel(empleados) {
    const ocultos = DB.camposOcultosEmpleados();
    const columnasCore = [
      { label: 'Cédula', get: (e) => e.cedula },
      { label: 'Nombre', get: (e) => e.nombre },
      { label: 'Estado', get: (e) => (e.activo ? 'Activo' : 'Retirado') },
      { label: 'Cargo', get: (e) => e.cargo || '' },
      { label: 'Área', get: (e) => e.area || '' },
      { label: 'Base', get: (e) => e.base || '' },
      { label: 'Ruta', get: (e) => e.ruta || '' },
      { label: 'Vehículo', get: (e) => e.numero_interno || '' },
      { id: 'telefono', label: 'Teléfono', get: (e) => e.telefono || '' },
      { id: 'email_personal', label: 'Email personal', get: (e) => e.email_personal || '' },
      { id: 'fecha_ingreso', label: 'Fecha de ingreso', get: (e) => fechaCeldaExcel((e.perfil_sociodemografico || {}).fecha_ingreso) },
      { id: 'fecha_salida', label: 'Fecha de salida', get: (e) => fechaCeldaExcel(e.fecha_salida) },
      { id: 'motivo_renuncia', label: 'Motivo de renuncia', get: (e) => e.motivo_renuncia || '' },
    ].filter((c) => !c.id || !ocultos.has(c.id));
    const columnasPerfil = CAMPOS_SOCIODEMOGRAFICOS.filter((c) => c.id !== 'fecha_ingreso' && !ocultos.has(c.id));

    const header = [...columnasCore.map((c) => c.label), ...columnasPerfil.map((c) => c.label), 'Perfil completo'];
    const camposFecha = new Set(['Fecha de ingreso', 'Fecha de salida', 'Fecha de nacimiento']);

    const filas = empleados.map((e) => {
      const p = e.perfil_sociodemografico || {};
      const fila = {};
      columnasCore.forEach((c) => { fila[c.label] = c.get(e); });
      columnasPerfil.forEach((campo) => {
        const valor = p[campo.id];
        if (campo.type === 'date') fila[campo.label] = fechaCeldaExcel(valor);
        else if (campo.type === 'checkbox') fila[campo.label] = valor ? 'Sí' : 'No';
        else fila[campo.label] = campoVacio(valor) ? '' : valor;
      });
      fila['Perfil completo'] = e.perfil_sociodemografico ? 'Sí' : 'No';
      return fila;
    });

    const sheet = XLSX.utils.json_to_sheet(filas, { header });
    const rango = XLSX.utils.decode_range(sheet['!ref']);
    for (let col = rango.s.c; col <= rango.e.c; col++) {
      if (!camposFecha.has(header[col])) continue;
      for (let row = rango.s.r + 1; row <= rango.e.r; row++) {
        const celda = sheet[XLSX.utils.encode_cell({ r: row, c: col })];
        if (celda && celda.t === 'n') celda.z = 'd/m/yyyy';
      }
    }
    sheet['!cols'] = header.map((h) => ({ wch: Math.min(Math.max(h.length + 2, 10), 34) }));

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, 'Empleados');
    const fecha = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(workbook, `empleados-combuses-${fecha}.xlsx`);
  },

  _iniciales(nombre) {
    const partes = nombre.trim().split(/\s+/);
    return ((partes[0]?.[0] || '') + (partes[1]?.[0] || '')).toUpperCase();
  },

  // El bucket "fotos-empleados" es privado, así que hay que resolver un
  // signed URL para poder mostrar la foto -- se cachea por path (no por
  // empleado) para no repetir la llamada si la misma foto aparece varias
  // veces (ej. en la lista y luego en el detalle).
  async _resolverFoto(fotoUrl) {
    if (!fotoUrl) return null;
    this._fotoCache = this._fotoCache || new Map();
    if (this._fotoCache.has(fotoUrl)) return this._fotoCache.get(fotoUrl);
    try {
      const url = await DB.getSignedUrl('fotos-empleados', fotoUrl);
      this._fotoCache.set(fotoUrl, url);
      return url;
    } catch {
      return null;
    }
  },

  // Pinta la foto sobre el círculo de iniciales una vez que el signed URL
  // resuelve (async) -- se renderiza primero con iniciales para que la
  // lista no quede esperando la red, y la foto aparece encima cuando llega.
  _pintarFoto(el, url) {
    if (!el || !url) return;
    el.style.backgroundImage = `url("${url}")`;
    el.style.backgroundSize = 'cover';
    el.style.backgroundPosition = 'center';
    el.textContent = '';
  },

  _render() {
    const q = document.getElementById('empleados-search').value.trim().toLowerCase();
    const estado = document.getElementById('empleados-estado').value;
    const cargo = document.getElementById('empleados-filtro-cargo').value;
    const area = document.getElementById('empleados-filtro-area').value;
    const perfilFiltro = document.getElementById('empleados-filtro-perfil').value;
    const fechaDesde = document.getElementById('empleados-filtro-fecha-desde').value;
    const fechaHasta = document.getElementById('empleados-filtro-fecha-hasta').value;

    let filtrados = this._employees;
    if (estado === 'activos') filtrados = filtrados.filter((e) => e.activo);
    else if (estado === 'inactivos') filtrados = filtrados.filter((e) => !e.activo);
    if (cargo) filtrados = filtrados.filter((e) => e.cargo === cargo);
    if (area) filtrados = filtrados.filter((e) => e.area === area);
    if (perfilFiltro === 'completo') filtrados = filtrados.filter((e) => e.perfil_sociodemografico);
    else if (perfilFiltro === 'pendiente') filtrados = filtrados.filter((e) => !e.perfil_sociodemografico);
    if (fechaDesde) filtrados = filtrados.filter((e) => e.perfil_sociodemografico?.fecha_ingreso && e.perfil_sociodemografico.fecha_ingreso >= fechaDesde);
    if (fechaHasta) filtrados = filtrados.filter((e) => e.perfil_sociodemografico?.fecha_ingreso && e.perfil_sociodemografico.fecha_ingreso <= fechaHasta);
    if (q) filtrados = filtrados.filter((e) => e.nombre.toLowerCase().includes(q) || e.cedula.includes(q));

    // Organizada por fecha de ingreso (más reciente primero), igual para
    // activos e inactivos -- antes quedaba en el orden alfabético que trae
    // la consulta (DB.getEmployeesConPerfil ordena por nombre). Sin fecha de
    // ingreso (perfil pendiente) va al final.
    filtrados = [...filtrados].sort((a, b) => {
      const fa = a.perfil_sociodemografico?.fecha_ingreso;
      const fb = b.perfil_sociodemografico?.fecha_ingreso;
      if (!fa && !fb) return a.nombre.localeCompare(b.nombre, 'es');
      if (!fa) return 1;
      if (!fb) return -1;
      return fb.localeCompare(fa);
    });

    // Se guarda para que "Descargar Excel" exporte justo lo que se ve en
    // pantalla (mismos filtros/orden), igual que ya hace el historial.
    this._filtrados = filtrados;

    const total = this._employees.length;
    document.getElementById('empleados-contador').textContent =
      filtrados.length === total ? `${total} empleado(s)` : `Mostrando ${filtrados.length} de ${total} empleado(s)`;

    const lista = document.getElementById('empleados-lista');
    if (filtrados.length === 0) {
      lista.innerHTML = '<p class="empty-note">Sin resultados con estos filtros.</p>';
      return;
    }
    lista.innerHTML = filtrados.map((e) => {
      const completo = !!e.perfil_sociodemografico;
      const fechaIngreso = e.perfil_sociodemografico?.fecha_ingreso;

      // Activo: ingreso + antigüedad (dato que se lee de un vistazo, ver
      // antiguedadTexto). Inactivo: la fecha relevante para el vistazo es
      // cuándo salió, no cuándo entró -- calcular antigüedad contra "hoy"
      // para alguien que ya se fue daría un número engañoso.
      const fechasHtml = e.activo
        ? `<span>Ingreso: ${formatFecha(fechaIngreso)}${fechaIngreso ? ` · ${antiguedadTexto(fechaIngreso)}` : ''}</span>`
        : `<span class="persona-salida">Salida: ${formatFecha(e.fecha_salida)}</span>${e.motivo_renuncia ? `<span>${e.motivo_renuncia}</span>` : ''}`;

      // Base se agrega acá para poder identificar conductores de una misma
      // ruta que operan desde bases distintas (ej. Ruta 700 con carros en
      // Base 0, 3 y 4) -- antes solo se veía Vehículo/Ruta en la tarjeta.
      const vehiculoPartes = [
        e.numero_interno ? `Vehículo ${e.numero_interno}` : '',
        e.ruta ? `Ruta ${e.ruta}` : '',
        e.base ? `Base ${e.base}` : '',
      ].filter(Boolean);
      const vehiculoHtml = vehiculoPartes.length ? `<span class="person-meta-vehiculo">${vehiculoPartes.join(' · ')}</span>` : '';

      return `
        <div class="person-row ${e.activo ? '' : 'inactivo'}">
          <span class="person-avatar" data-avatar-id="${e.id}">${this._iniciales(e.nombre)}</span>
          <div class="person-info">
            <div class="person-name-row">
              <span class="person-name">${e.nombre}</span>
              <span class="tag ${e.activo ? 'activo' : 'inactivo-tag'}">${e.activo ? 'Activo' : 'Inactivo'}</span>
              <span class="tag ${completo ? 'completo' : 'pendiente'}">${completo ? 'Completo' : 'Pendiente'}</span>
            </div>
            <div class="person-meta"><span>CC ${e.cedula}</span><span>${e.cargo || 'Sin cargo'}</span>${e.area && e.area !== e.cargo ? `<span>${e.area}</span>` : ''}</div>
            <div class="person-meta person-meta-dates">${fechasHtml}${vehiculoHtml}</div>
          </div>
          <div class="person-actions">
            <button type="button" class="btn-secondary" data-editar="${e.id}">${completo ? 'Ver perfil' : 'Completar perfil'}</button>
            <button type="button" class="btn-secondary" data-pazysalvo="${e.id}">Paz y salvo</button>
          </div>
        </div>
      `;
    }).join('');

    lista.querySelectorAll('[data-editar]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const emp = this._employees.find((x) => x.id === btn.dataset.editar);
        if (!emp) return;
        // Siempre se muestra primero en solo lectura (menos riesgo de
        // modificar algo sin querer), tenga o no perfil sociodemográfico
        // completo -- antes, sin perfil, se saltaba directo al formulario de
        // edición y con eso se perdían datos que sí existen aunque el
        // perfil esté pendiente (activo/inactivo, vehículo asignado, etc.).
        this._verDetalle(emp);
      });
    });

    // Acceso directo al paz y salvo desde la lista -- sin esto había que
    // entrar primero al detalle de cada inactivo solo para llegar al botón.
    lista.querySelectorAll('[data-pazysalvo]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const emp = this._employees.find((x) => x.id === btn.dataset.pazysalvo);
        if (emp) this._abrirPazYSalvo(emp);
      });
    });

    filtrados.filter((e) => e.foto_url).forEach((e) => {
      this._resolverFoto(e.foto_url).then((url) => {
        this._pintarFoto(lista.querySelector(`[data-avatar-id="${e.id}"]`), url);
      });
    });
  },

  _campoDetalle(campo, valor, claseExtra) {
    const vacio = campoVacio(valor);
    return `
      <div class="detalle-field ${claseExtra || ''}">
        <div class="detalle-field-label">${campo.label}</div>
        <div class="detalle-field-value ${vacio ? 'pendiente' : ''}">${vacio ? 'Pendiente' : valorCampoDetalle(campo, valor)}</div>
      </div>
    `;
  },

  // Cada sección de SECCIONES_DETALLE se pinta como su propia tarjeta, con
  // un contador de cuántos de sus campos faltan por llenar -- antes era una
  // sola grilla plana de ~27 campos donde un "—" perdido entre puros datos
  // llenos era fácil de pasar por alto.
  _seccionDetalleHtml(seccion, perfil) {
    const campos = seccion.campos.map((id) => CAMPOS_SOCIODEMOGRAFICOS.find((c) => c.id === id)).filter(Boolean);
    const pendientes = campos.filter((c) => campoVacio(perfil[c.id])).length;
    const camposHtml = campos.map((c) => this._campoDetalle(c, perfil[c.id])).join('');
    return `
      <div class="detalle-card">
        <div class="detalle-card-header">
          <h4 class="detalle-card-title">${seccion.titulo}</h4>
          <span class="tag ${pendientes ? 'pendiente' : 'completo'}">${pendientes ? `${pendientes} pendiente${pendientes === 1 ? '' : 's'}` : 'Completo'}</span>
        </div>
        <div class="detalle-grid">${camposHtml}</div>
      </div>
    `;
  },

  // nombre/parentesco/teléfono/sexo también vienen del autodiligenciamiento
  // público (contactos de emergencia e hijos) -- mismo motivo de escapeHtml
  // que valorCampoDetalle.
  _contactoDetalleHtml(c) {
    const sub = [c.parentesco, c.telefono].filter(Boolean).map(escapeHtml).join(' · ') || '—';
    return `<div class="detalle-list-item"><span class="detalle-list-item-main">${escapeHtml(c.nombre)}</span><span class="detalle-list-item-sub">${sub}</span></div>`;
  },

  _hijoDetalleHtml(h) {
    const partes = [];
    if (h.fecha_nacimiento) partes.push(`${formatFecha(h.fecha_nacimiento)} (${edadTexto(h.fecha_nacimiento)})`);
    if (h.sexo) partes.push(escapeHtml(h.sexo));
    return `<div class="detalle-list-item"><span class="detalle-list-item-main">${escapeHtml(h.nombre)}</span><span class="detalle-list-item-sub">${partes.join(' · ') || '—'}</span></div>`;
  },

  _verDetalle(empleado) {
    const perfil = empleado.perfil_sociodemografico || {};

    // Fecha de ingreso, antigüedad y edad se destacan arriba de todo -- son
    // los datos que primero se buscan al abrir la ficha de alguien. El resto
    // va abajo en tarjetas por sección (ver SECCIONES_DETALLE), sin repetir
    // fecha_nacimiento ni fecha_ingreso (ya están en los destacados).
    //
    // "Experiencia como conductor" solo aplica a cargos de conductor -- para
    // el resto no es que falte llenar, es que no corresponde, así que ni
    // siquiera se muestra (antes salía como "2 pendientes" para cualquier
    // cargo, lo cual era ruido, no una alerta real).
    const seccionesAplicables = SECCIONES_DETALLE.filter((s) => s.titulo !== 'Experiencia como conductor' || esCargoConductor(empleado.cargo));
    const seccionesHtml = seccionesAplicables.map((s) => this._seccionDetalleHtml(s, perfil)).join('');
    const campoObservaciones = CAMPOS_SOCIODEMOGRAFICOS.find((c) => c.id === 'observaciones');
    const observacionesHtml = perfil.observaciones ? this._campoDetalle(campoObservaciones, perfil.observaciones, 'detalle-field-full') : '';

    // Vehículo/ruta viven en "employees" (se usan también en Entrega e
    // Historial), no en perfil_sociodemografico -- pero para quien ve la
    // ficha son parte de la misma información completa del conductor, así
    // que se muestran acá igual que un dato destacado más. Se muestra
    // siempre (no solo cuando ya hay algo cargado): antes, un empleado
    // recién creado sin vehículo aún no mostraba ni la sección, y para
    // verla/llenarla había que entrar a "Editar" a ciegas.
    const vehiculoHtml = `
      <div class="detalle-field-label" style="margin:0 0 0.5rem">Vehículo asignado</div>
      <div class="detalle-facts" style="margin-bottom:1.4rem">
        <div class="detalle-fact">
          <div class="detalle-fact-value">${empleado.numero_interno || '—'}</div>
          <div class="detalle-fact-label">Vehículo interno</div>
        </div>
        <div class="detalle-fact">
          <div class="detalle-fact-value">${empleado.ruta || '—'}</div>
          <div class="detalle-fact-label">Ruta</div>
        </div>
        <div class="detalle-fact">
          <div class="detalle-fact-value">${empleado.base || '—'}</div>
          <div class="detalle-fact-label">Base</div>
        </div>
      </div>
    `;

    const sonarHtml = this._sonarBloqueHtml(empleado);

    // Igual que "Vehículo asignado": la sección se muestra siempre (con un
    // mensaje de "sin registrar" si está vacía) en vez de desaparecer del
    // todo, para que quede claro que el dato existe y solo falta llenarlo.
    const contactos = empleado.contactos_emergencia || [];
    const contactosHtml = `
      <div class="modal-section">
        <h3 class="modal-section-title">Contactos de emergencia</h3>
        ${contactos.length
          ? `<div class="detalle-list">${contactos.map((c) => this._contactoDetalleHtml(c)).join('')}</div>`
          : '<p class="empty-note">Sin contactos de emergencia registrados.</p>'}
      </div>
    `;

    const hijos = empleado.hijos_empleado || [];
    const hijosHtml = `
      <div class="modal-section">
        <h3 class="modal-section-title">Hijos</h3>
        ${hijos.length
          ? `<div class="detalle-list">${hijos.map((h) => this._hijoDetalleHtml(h)).join('')}</div>`
          : '<p class="empty-note">Sin hijos registrados.</p>'}
      </div>
    `;

    document.getElementById('modal-body').innerHTML = `
      <div class="detalle-header">
        <button type="button" class="detalle-avatar-btn" id="empleado-detalle-avatar-btn" aria-label="Ver foto de perfil en grande">
          <span class="person-avatar detalle-avatar" id="empleado-detalle-avatar">${this._iniciales(empleado.nombre)}</span>
        </button>
        <div class="detalle-header-info">
          <div class="detalle-nombre">${empleado.nombre}</div>
          <div class="detalle-sub">CC ${empleado.cedula}</div>
        </div>
        <div class="detalle-tags">
          <span class="tag ${empleado.activo ? 'activo' : 'inactivo-tag'}">${empleado.activo ? 'Activo' : 'Inactivo'}</span>
          <span class="tag ${empleado.perfil_sociodemografico ? 'completo' : 'pendiente'}">${empleado.perfil_sociodemografico ? 'Perfil completo' : 'Perfil pendiente'}</span>
        </div>
      </div>

      ${empleado.revision_pendiente ? `
      <div class="callout warn">
        <div>
          <strong>Pendiente de confirmar</strong>
          ${escapeHtml(empleado.revision_pendiente)}
        </div>
      </div>
      ` : ''}

      <div class="detalle-facts">
        <div class="detalle-fact">
          <div class="detalle-fact-value">${empleado.cargo || '—'}</div>
          <div class="detalle-fact-label">Cargo</div>
        </div>
        <div class="detalle-fact">
          <div class="detalle-fact-value">${empleado.area || '—'}</div>
          <div class="detalle-fact-label">Área</div>
        </div>
        <div class="detalle-fact">
          <div class="detalle-fact-value">${escapeHtml(empleado.telefono) || '—'}</div>
          <div class="detalle-fact-label">Teléfono</div>
        </div>
        <div class="detalle-fact">
          <div class="detalle-fact-value">${escapeHtml(empleado.email_personal) || '—'}</div>
          <div class="detalle-fact-label">Correo personal</div>
        </div>
        <div class="detalle-fact">
          <div class="detalle-fact-value">${formatFecha(perfil.fecha_ingreso)}</div>
          <div class="detalle-fact-label">Fecha de ingreso</div>
        </div>
        <div class="detalle-fact">
          <div class="detalle-fact-value">${antiguedadTexto(perfil.fecha_ingreso)}</div>
          <div class="detalle-fact-label">Antigüedad</div>
        </div>
        <div class="detalle-fact">
          <div class="detalle-fact-value">${formatFecha(perfil.fecha_nacimiento)}</div>
          <div class="detalle-fact-label">Fecha de nacimiento</div>
        </div>
        <div class="detalle-fact">
          <div class="detalle-fact-value">${edadTexto(perfil.fecha_nacimiento)}</div>
          <div class="detalle-fact-label">Edad</div>
        </div>
        <div class="detalle-fact">
          <div class="detalle-fact-value">${formatSalario(empleado.salario)}</div>
          <div class="detalle-fact-label">Salario</div>
        </div>
        ${!empleado.activo ? `
        <div class="detalle-fact">
          <div class="detalle-fact-value">${formatFecha(empleado.fecha_salida)}</div>
          <div class="detalle-fact-label">Fecha de salida</div>
        </div>
        ` : ''}
        ${!empleado.activo && empleado.motivo_renuncia ? `
        <div class="detalle-fact">
          <div class="detalle-fact-value">${empleado.motivo_renuncia}</div>
          <div class="detalle-fact-label">Motivo de salida</div>
        </div>
        ` : ''}
      </div>

      <div class="modal-section" id="empleado-vinculacion-section" hidden>
        <h3 class="modal-section-title">Historial de vinculación</h3>
        <p class="view-intro" style="margin:0 0 0.6rem">Esta cédula tiene más de un registro en Empleados -- es un reingreso.</p>
        <div id="empleado-vinculacion-lista" class="detalle-list"></div>
      </div>

      ${this._estadoBloqueHtml(empleado)}

      ${empleado.perfil_aprobado_at ? `
      <p class="view-intro" style="margin:0 0 1.2rem">Perfil aprobado el ${new Date(empleado.perfil_aprobado_at).toLocaleString('es-CO')}${empleado.perfil_aprobado_por ? ' por ' + empleado.perfil_aprobado_por : ''}.</p>
      ` : ''}

      <div class="modal-section" id="empleado-contratos-section" hidden>
        <h3 class="modal-section-title">Contratos</h3>
        <p class="view-intro" style="margin:0 0 0.6rem">Del más nuevo al más viejo, con sus prórrogas. La pantalla de Alertas solo muestra el último.</p>
        <div id="empleado-contratos-lista" class="detalle-list"><p class="empty-note">Cargando…</p></div>
      </div>

      <div class="modal-section" id="empleado-disciplinario-section" hidden>
        <h3 class="modal-section-title">Disciplinario</h3>
        <p class="view-intro" style="margin:0 0 0.6rem">Los informes FO-GH-06 de esta persona y los procesos que salieron de ellos. Se abren en su módulo, con la persona ya puesta.</p>
        <div id="empleado-disciplinario-lista" class="detalle-list"><p class="empty-note">Cargando…</p></div>
        <div id="empleado-disciplinario-acciones" style="display:flex; gap:0.6rem; flex-wrap:wrap; margin-top:0.7rem"></div>
      </div>

      ${vehiculoHtml}
      ${sonarHtml}

      <div class="modal-section">
        <h3 class="modal-section-title">Dotación entregada</h3>
        <p class="view-intro" style="margin:0 0 0.6rem">Entregas registradas en el Kardex para ${empleado.nombre}.</p>
        <div id="empleado-dotacion-lista" class="detalle-list detalle-list-scroll"><p class="empty-note">Cargando…</p></div>
      </div>

      <div class="modal-section">
        <h3 class="modal-section-title">Perfil sociodemográfico</h3>
        <div class="detalle-cards">${seccionesHtml}</div>
        ${observacionesHtml ? `<div class="detalle-grid" style="margin-top:0.9rem">${observacionesHtml}</div>` : ''}
      </div>

      ${contactosHtml}
      ${hijosHtml}

      <div class="modal-section">
        <h3 class="modal-section-title">Historial de cambios (autodiligenciamiento)</h3>
        <p class="view-intro" style="margin:0 0 0.6rem">Cada vez que ${empleado.nombre} guarda algo desde el link público de actualizar datos, queda registrado acá qué campo cambió.</p>
        <div id="empleado-auditoria-lista" class="detalle-list detalle-list-scroll"><p class="empty-note">Cargando…</p></div>
      </div>

      <button type="button" id="empleado-detalle-editar" style="margin-top:1.2rem">Editar</button>
    `;
    document.getElementById('modal-box').classList.add('modal-wide');
    document.getElementById('modal-backdrop').classList.remove('hidden');

    document.getElementById('empleado-detalle-editar').addEventListener('click', () => this._abrirModal(empleado));

    const sonarBtn = document.getElementById('empleado-sonar-btn');
    if (sonarBtn) sonarBtn.addEventListener('click', () => this._consultarSonarFicha(empleado));
    const sonarRegBtn = document.getElementById('empleado-sonar-registrar-btn');
    if (sonarRegBtn) {
      sonarRegBtn.addEventListener('click', () => {
        // Crear un conductor en Sonar se ve desde el visor de toda la flota
        // y no se deshace desde el ERP, así que se pregunta antes. La
        // función igual se niega si ya existe, pero eso el usuario no lo
        // sabe mientras pulsa.
        const ok = window.confirm(
          `¿Registrar a ${empleado.nombre || 'este conductor'} en Sonar Telematics?

`
          + 'Primero se revisa si ya está en alguna flota; si aparece, no se crea nada.');
        if (ok) this._consultarSonarFicha(empleado, true);
      });
    }

    const inactivarBtn = document.getElementById('empleado-inactivar-btn');
    if (inactivarBtn) {
      inactivarBtn.addEventListener('click', () => {
        inactivarBtn.classList.add('hidden');
        document.getElementById('empleado-inactivar-form').classList.remove('hidden');
      });
      document.getElementById('empleado-inactivar-cancelar').addEventListener('click', () => {
        document.getElementById('empleado-inactivar-form').classList.add('hidden');
        inactivarBtn.classList.remove('hidden');
      });
      document.getElementById('empleado-inactivar-confirmar').addEventListener('click', () => {
        const motivoInput = document.getElementById('empleado-inactivar-motivo');
        const motivo = motivoInput.value.trim();
        if (!motivo) {
          const msg = document.getElementById('empleado-estado-msg');
          msg.textContent = 'El motivo de salida es obligatorio.';
          msg.className = 'form-msg error';
          motivoInput.focus();
          return;
        }
        const fechaSalida = document.getElementById('empleado-inactivar-fecha').value || null;
        this._cambiarEstado(empleado, false, fechaSalida, motivo);
      });
    }
    const activarBtn = document.getElementById('empleado-activar-btn');
    if (activarBtn) {
      activarBtn.addEventListener('click', () => {
        if (!confirm(`¿Marcar a ${empleado.nombre} como activo de nuevo?`)) return;
        this._cambiarEstado(empleado, true, null, null);
      });
    }
    const pazYSalvoBtn = document.getElementById('empleado-pazysalvo-btn');
    if (pazYSalvoBtn) pazYSalvoBtn.addEventListener('click', () => this._abrirPazYSalvo(empleado));

    const certificadoBtn = document.getElementById('empleado-certificado-btn');
    if (certificadoBtn) certificadoBtn.addEventListener('click', () => this._abrirCertificadoLaboral(empleado));

    const firmaBtn = document.getElementById('empleado-firma-btn');
    if (firmaBtn) firmaBtn.addEventListener('click', () => this._abrirFirma(empleado));

    this._cargarAuditoria(empleado.id);
    this._cargarDotacion(empleado.id);
    this._cargarHistorialVinculacion(empleado);
    this._cargarContratos(empleado);
    this._cargarDisciplinario(empleado);

    if (empleado.foto_url) {
      this._resolverFoto(empleado.foto_url).then((url) => {
        this._pintarFoto(document.getElementById('empleado-detalle-avatar'), url);
        if (!url) return;
        // La foto en el círculo de arriba queda chica a propósito (es un
        // avatar, no un visor) -- clic para verla de verdad, en una pestaña
        // nueva con su tamaño real en vez de un lightbox que complique el
        // modal que ya está abierto.
        const btn = document.getElementById('empleado-detalle-avatar-btn');
        btn.classList.add('clickeable');
        btn.addEventListener('click', () => window.open(url, '_blank', 'noopener'));
      });
    }
  },

  // Trae y pinta el historial de auditoría (perfil_publico_auditoria) del
  // empleado -- aparte del renderizado principal del modal (que es
  // síncrono) porque implica un viaje a la red, igual que _resolverFoto.
  // Los valores vienen tal cual los escribió la persona en el link público,
  // así que se escapan (mismo motivo que valorCampoDetalle).
  async _cargarAuditoria(employeeId) {
    const el = document.getElementById('empleado-auditoria-lista');
    if (!el) return;
    try {
      const filas = await DB.getAuditoriaPerfilPublico(employeeId);
      if (filas.length === 0) {
        el.innerHTML = '<p class="empty-note">Sin cambios registrados todavía.</p>';
        return;
      }
      el.innerHTML = filas.map((f) => {
        const campo = escapeHtml(CAMPOS_AUDITORIA_LABELS[f.campo] || f.campo);
        const antes = campoVacio(f.valor_anterior) ? '(vacío)' : escapeHtml(f.valor_anterior);
        const ahora = campoVacio(f.valor_nuevo) ? '(vacío)' : escapeHtml(f.valor_nuevo);
        const fecha = new Date(f.created_at).toLocaleString('es-CO');
        return `
          <div class="detalle-list-item">
            <span class="detalle-list-item-main">${campo}</span>
            <span class="detalle-list-item-sub">${fecha} · "${antes}" → "${ahora}"</span>
          </div>
        `;
      }).join('');
    } catch {
      el.innerHTML = '<p class="empty-note">No se pudo cargar el historial de cambios.</p>';
    }
  },

  // Junta el Kardex con Empleados: trae las salidas (entregas) registradas
  // para este empleado, para saber de un vistazo si y cuándo se le ha dado
  // dotación -- sin esto había que ir a Historial y filtrar a mano por
  // nombre. Las entradas no aplican (no tienen employee_id, son ingreso a
  // bodega). Categoría/talla vienen del catálogo de prendas (no las escribe
  // un tercero sin autenticar), así que no necesitan escapeHtml como sí lo
  // necesita _cargarAuditoria.
  async _cargarDotacion(employeeId) {
    const el = document.getElementById('empleado-dotacion-lista');
    if (!el) return;
    try {
      const { movements } = await DB.getMovements({ employeeId, tipo: 'salida' });
      if (movements.length === 0) {
        el.innerHTML = '<p class="empty-note">Sin entregas de dotación registradas todavía.</p>';
        return;
      }
      el.innerHTML = movements.map((m) => {
        const prendas = m.kardex_movement_items
          .map((li) => `${li.item_variants.item_categories.nombre} · Talla ${li.item_variants.talla} · ${li.cantidad} u.`)
          .join(', ');
        const periodo = periodoDeFecha(m.fecha_entrega);
        const fecha = m.fecha_entrega
          ? new Date(`${m.fecha_entrega}T00:00:00`).toLocaleDateString('es-CO')
          : new Date(m.fecha).toLocaleDateString('es-CO');
        return `
          <div class="movement-card ${m.anulado ? 'anulado' : ''}" style="cursor:default">
            <div class="movement-card-top">
              <span class="tag salida">salida</span>
              ${m.anulado ? '<span class="tag anulado-tag">Anulado</span>' : ''}
              <span class="movement-card-fecha">${fecha}${periodo ? ' · ' + periodo : ''}</span>
            </div>
            <div class="movement-card-body">
              <div class="movement-card-row">
                <span class="movement-card-label">Prendas</span>
                <span class="movement-card-value">${prendas}</span>
              </div>
              <div class="movement-card-row">
                <span class="movement-card-label">Entregado por</span>
                <span class="movement-card-value">${m.entregado_por_nombre || m.creado_por_nombre || '—'}</span>
              </div>
            </div>
          </div>
        `;
      }).join('');
    } catch {
      el.innerHTML = '<p class="empty-note">No se pudo cargar la dotación entregada.</p>';
    }
  },

  // Reingreso = misma cédula con más de un registro en "employees" (ver
  // employees_cedula_activo_unique en schema.sql: solo se exige única
  // ENTRE ACTIVOS, así que puede haber varios inactivos repetidos, uno por
  // cada paso de esa persona por la empresa). Si esta cédula solo tiene un
  // registro, la sección se deja oculta -- no hay nada que contar.
  async _cargarHistorialVinculacion(empleado) {
    const section = document.getElementById('empleado-vinculacion-section');
    const el = document.getElementById('empleado-vinculacion-lista');
    if (!section || !el) return;
    try {
      const historial = await DB.getHistorialVinculacion(empleado.cedula);
      if (historial.length <= 1) return;
      section.hidden = false;
      el.innerHTML = historial.map((h) => {
        const desde = formatFecha(h.perfil_sociodemografico?.fecha_ingreso);
        const hasta = h.activo ? 'Actualmente' : formatFecha(h.fecha_salida);
        const detalle = [h.cargo || 'Sin cargo', h.area, !h.activo ? h.motivo_renuncia : null].filter(Boolean).join(' · ');
        return `
          <div class="detalle-list-item">
            <span class="detalle-list-item-main">${desde} → ${hasta}</span>
            <span class="detalle-list-item-sub">${detalle}${h.id === empleado.id ? ' · Este registro' : ''}</span>
          </div>
        `;
      }).join('');
    } catch {
      section.hidden = false;
      el.innerHTML = '<p class="empty-note">No se pudo cargar el historial de vinculación.</p>';
    }
  },

  // ---- Contratos de esta persona ---------------------------------------
  //
  // POR QUÉ ACÁ Y NO SOLO EN LA PANTALLA DE ALERTAS
  // Esa pantalla trae UN contrato por persona, el más reciente -- es el
  // "distinct on (employee_id)" de kardex_contratos_alertas. Las prórrogas
  // anteriores se quedan en la tabla sin que nada las muestre. Esta es la
  // única vista que las lista, y la que contesta las dos preguntas que se
  // hacen con la ficha abierta: cuántas veces se le ha renovado y hasta
  // cuándo va el contrato de ahora.
  //
  // Las filas se visten y se leen igual que las de alertas (ctFilaAlerta,
  // ctEstadosContrato): es el mismo contrato visto desde otro lado, no otra
  // lectura. Por eso tampoco hay un segundo formulario -- se abre el de
  // alertas con ContratosAlertas.abrirDesdeFicha.
  async _cargarContratos(empleado) {
    const section = document.getElementById('empleado-contratos-section');
    const el = document.getElementById('empleado-contratos-lista');
    if (!section || !el) return;
    // El servidor solo deja leer kardex_contratos a quien pueda ver la
    // pantalla de alertas (kardex_contratos_puede_ver). A quien no, le
    // devuelve cero filas, y escribir "sin contratos registrados" sería
    // mentirle: se esconde el bloque entero.
    if (!window.ctPuedeVer || !window.ctPuedeVer()) return;
    section.hidden = false;
    try {
      const filas = this._contratosConContexto(
        await DB.getContratosDeEmpleado(empleado.id), empleado);
      el.innerHTML = this._contratosHtml(filas, empleado);
      this._engancharContratos(filas, empleado);
    } catch (err) {
      el.innerHTML = `<p class="empty-note">No se pudieron cargar los contratos: ${escapeHtml(err.message || String(err))}</p>`;
    }
  },

  // La tabla no trae lo que la pantalla de alertas recibe ya calculado de
  // la base: nombre, en qué número va el contrato, cuánto duró y la fecha
  // límite del preaviso. Se completa acá para que el formulario y los
  // modales de preaviso y evaluación sean LOS MISMOS, sin una variante
  // aparte para la ficha.
  //
  // Los días que faltan (dias_para_prueba y compañeros) se dejan en nulo a
  // propósito: esos los cuenta la base contra su propia fecha, y llenarlos
  // con el reloj del navegador sería hacer pasar por dato del servidor algo
  // que no lo es. ctEstadosContrato sabe arreglárselas sin ellos.
  _contratosConContexto(filas, empleado) {
    // Numerados del más viejo al más nuevo, igual que en la base
    // (row_number() over (order by fecha_inicio, created_at)): el 1 es el
    // contrato inicial y de ahí para arriba son prórrogas.
    const viejoPrimero = filas.slice().sort((a, b) => (
      String(a.fecha_inicio).localeCompare(String(b.fecha_inicio))
      || String(a.created_at || '').localeCompare(String(b.created_at || ''))));
    const numero = new Map(viejoPrimero.map((c, i) => [c.id, i + 1]));

    return filas.map((c) => {
      const inicio = window.ctParseFecha(c.fecha_inicio);
      const fin = window.ctParseFecha(c.fecha_fin);
      // El límite del preaviso es el vencimiento menos los 30 días de ley:
      // aritmética de fechas, sin "hoy" de por medio, así que calcularlo
      // acá da lo mismo que lo que devuelve la base.
      const limite = fin
        ? new Date(fin.getFullYear(), fin.getMonth(), fin.getDate() - window.CT_DIAS_PREAVISO_LEY)
        : null;
      return {
        ...c,
        nombre: empleado.nombre,
        cedula: empleado.cedula,
        cargo: empleado.cargo,
        area: empleado.area,
        activo: empleado.activo,
        numero_contrato: numero.get(c.id),
        // Días corridos, contando el primero: del 2 de septiembre al 1 de
        // diciembre son 91, como los cuenta nómina.
        duracion_dias: inicio && fin ? window.ctDiasCorridos(inicio, fin) : null,
        fecha_limite_preaviso: limite ? window.ctAIso(limite) : null,
        dias_para_prueba: null,
        dias_para_preaviso: null,
        dias_para_evaluacion: null,
      };
    });
  },

  _contratosHtml(filas, empleado) {
    const puedeEditar = !!(window.ctPuedeEditarContratos && window.ctPuedeEditarContratos());
    const botonNuevo = (texto) => (puedeEditar
      ? `<div style="margin-top:0.7rem"><button type="button" class="btn-secondary" id="empleado-contrato-nuevo">${texto}</button></div>`
      : '');

    if (!filas.length) {
      // Es el caso común, no una rareza: a la mayoría de quienes entraron
      // hace poco nadie les ha registrado el contrato todavía. Se dice qué
      // se pierde por eso, que es lo que hace que valga la pena llenarlo.
      return '<p class="empty-note">Sin contratos registrados. Mientras no haya uno, esta persona no aparece en las alertas de periodo de prueba ni de preaviso.</p>'
        + botonNuevo('Registrar contrato');
    }

    const hoy = window.ctAIso(new Date());
    return filas.map((c, i) => {
      // Las filas llegan del más nuevo al más viejo (lo ordena la consulta),
      // así que el de arriba es el último que se firmó.
      const esUltimo = i === 0;
      const abierto = !c.fecha_fin || c.fecha_fin >= hoy;
      const vigente = esUltimo && abierto;
      // El último contrato ya vencido y sin prórroga detrás es el agujero
      // que importa: la persona sigue trabajando y el sistema no sabe bajo
      // qué contrato. En quien ya se retiró eso no es un agujero, es el
      // final normal, así que no se marca.
      const huerfano = esUltimo && !abierto && empleado.activo !== false;

      // El número es el del CONTRATO, el mismo que muestra la pantalla de
      // alertas para esa misma fila. Cuántas prórrogas van se dice abajo,
      // en palabras: si el chip contara prórrogas, el contrato 3 saldría
      // como "2" acá y como "3" allá, siendo el mismo.
      const n = Number(c.numero_contrato) || (filas.length - i);
      const chip = `<div class="alerta-dias"><b>${n}</b><span>${n === 1 ? 'er contrato' : 'º contrato'}</span></div>`;

      const etiqueta = vigente
        ? '<span class="tag activo">Vigente</span>'
        : (huerfano
          ? '<span class="tag descartado">Vencido sin prórroga</span>'
          : '<span class="tag inactivo-tag">Terminado</span>');

      const avisos = [];
      if (huerfano) {
        avisos.push(`Terminó el ${window.ctFormatFecha(c.fecha_fin)} y no hay ninguna prórroga registrada después.`
          + ' Si la persona sigue trabajando, el contrato se prorrogó solo: hay que registrar la prórroga.');
      }
      // El tope de tres prórrogas del art. 46 CST, el mismo aviso que sale
      // al prorrogar desde la pantalla de alertas. Solo en el contrato
      // vigente: en los viejos ya no hay nada que decidir.
      const art46 = (vigente && window.ctAvisoProrrogas) ? window.ctAvisoProrrogas(c) : '';
      if (art46) avisos.push(art46);

      const acciones = [];
      if (puedeEditar) {
        acciones.push(`<button type="button" class="btn-secondary" data-ct-abrir="${c.id}">Abrir</button>`);
        if (vigente && c.fecha_fin && !c.preaviso_entregado_en) {
          acciones.push(`<button type="button" class="btn-secondary" data-ct-preaviso="${c.id}">Preaviso</button>`);
        }
        // La evaluacion de prueba solo existe si la base ya tiene la columna:
        // con la base vieja el campo no llega (undefined) y el boton no sale.
        if (vigente && c.fin_periodo_prueba && c.prueba_evaluada_en === null) {
          acciones.push(`<button type="button" class="btn-secondary" data-ct-eval-prueba="${c.id}">Evaluar prueba</button>`);
        }
        if (vigente && c.fecha_evaluacion_interna && !c.evaluacion_realizada_en) {
          acciones.push(`<button type="button" class="btn-secondary" data-ct-eval="${c.id}">Evaluar prórroga</button>`);
        }
      }

      const estados = window.ctEscapeHtml(window.ctEstadosContrato(c).join(' · '));
      return window.ctFilaAlerta({
        tono: huerfano ? 'vencido' : (vigente ? 'proximo' : 'neutro'),
        chip,
        nombre: window.CT_TIPOS_CONTRATO[c.tipo] || c.tipo || 'Sin tipo',
        extra: ` ${etiqueta}`,
        sub: [
          window.ctEscapeHtml(window.ctPlazoContrato(c)),
          c.duracion_dias ? `${c.duracion_dias} días` : '',
          n > 1 ? `prórroga ${n - 1}` : 'contrato inicial',
        ],
        detalle: estados
          + (avisos.length ? `<br>${window.ctEscapeHtml(avisos.join(' '))}` : ''),
        detalleAviso: avisos.length > 0,
        acciones: acciones.join(''),
      });
    }).join('') + botonNuevo('Registrar otro contrato');
  },

  _engancharContratos(filas, empleado) {
    const el = document.getElementById('empleado-contratos-lista');
    if (!el) return;
    // Al guardar, el formulario ya reemplazó el cuerpo del modal: la ficha
    // no está para repintarle solo esta lista. Se vuelve a abrir completa,
    // que además deja al día lo que el contrato nuevo pueda tocar arriba.
    const alGuardar = () => this._verDetalle(empleado);
    const buscar = (id) => filas.find((c) => c.id === id);

    el.querySelectorAll('[data-ct-abrir]').forEach((b) => {
      b.addEventListener('click', () => ContratosAlertas.abrirDesdeFicha(
        buscar(b.dataset.ctAbrir), { empleado, alGuardar }));
    });
    el.querySelectorAll('[data-ct-preaviso]').forEach((b) => {
      b.addEventListener('click', () => ContratosAlertas.registrarPreavisoDesdeFicha(
        buscar(b.dataset.ctPreaviso), alGuardar));
    });
    el.querySelectorAll('[data-ct-eval]').forEach((b) => {
      b.addEventListener('click', () => ContratosAlertas.registrarEvaluacionDesdeFicha(
        buscar(b.dataset.ctEval), alGuardar));
    });
    el.querySelectorAll('[data-ct-eval-prueba]').forEach((b) => {
      // La ficha lee la tabla directo y no trae el nombre: el modal lo
      // muestra de titulo, asi que se le pasa el del empleado.
      b.addEventListener('click', () => ContratosAlertas.registrarEvalPruebaDesdeFicha(
        { ...buscar(b.dataset.ctEvalPrueba), nombre: empleado.nombre }, alGuardar));
    });
    el.querySelector('#empleado-contrato-nuevo')?.addEventListener('click',
      () => ContratosAlertas.abrirDesdeFicha(null, { empleado, alGuardar }));
  },

  // Cambiar activo/inactivo directo desde el detalle -- antes solo se podía
  // tocando "Editar" y guardando todo el formulario. Al inactivar se pide la
  // fecha de salida ahí mismo (con el día de hoy como valor por defecto,
  // editable) para que quede registrada desde el primer momento en vez de
  // depender de que alguien la agregue después a mano.
  _estadoBloqueHtml(empleado) {
    const hoy = new Date().toISOString().slice(0, 10);
    if (empleado.activo) {
      return `
        <div style="margin-bottom:1.2rem">
          <button type="button" id="empleado-inactivar-btn" class="btn-secondary">Marcar como inactivo</button>
          <button type="button" id="empleado-pazysalvo-btn" class="btn-secondary">Generar paz y salvo</button>
          <button type="button" id="empleado-certificado-btn" class="btn-secondary">Certificado laboral</button>
          <button type="button" id="empleado-firma-btn" class="btn-secondary">${empleado.firma_url ? 'Cambiar firma' : 'Agregar firma'}</button>
          <div id="empleado-inactivar-form" class="form hidden" style="max-width:260px;margin-top:0.7rem">
            <label>Fecha de salida<input type="date" id="empleado-inactivar-fecha" value="${hoy}" /></label>
            <label>Motivo de salida <span class="req-star">*</span><input type="text" id="empleado-inactivar-motivo" placeholder="Ej: renuncia voluntaria" required /></label>
            <div style="display:flex;gap:0.5rem">
              <button type="button" id="empleado-inactivar-confirmar">Confirmar</button>
              <button type="button" id="empleado-inactivar-cancelar" class="btn-secondary">Cancelar</button>
            </div>
          </div>
          <p id="empleado-estado-msg" class="form-msg"></p>
        </div>
      `;
    }
    return `
      <div style="margin-bottom:1.2rem">
        <button type="button" id="empleado-activar-btn" class="btn-secondary">Marcar como activo</button>
        <button type="button" id="empleado-pazysalvo-btn" class="btn-secondary">Generar paz y salvo</button>
        <button type="button" id="empleado-certificado-btn" class="btn-secondary">Certificado laboral</button>
        <button type="button" id="empleado-firma-btn" class="btn-secondary">${empleado.firma_url ? 'Cambiar firma' : 'Agregar firma'}</button>
        <p id="empleado-estado-msg" class="form-msg"></p>
      </div>
    `;
  },

  // Un solo link genérico (sin "?id="), igual para todos: quien lo abre
  // escribe su propia cédula y el servidor resuelve solo con eso a qué
  // empleado corresponde (ver perfil_publico_obtener/guardar en
  // sql/perfil_publico.sql) -- por eso no hace falta generar/exportar un
  // link por persona, con uno solo alcanza para compartir a toda la planta
  // (WhatsApp, correo, cartelera, etc.).
  _linkActualizacionDatos() {
    return new URL('perfil-publico.html', window.location.href).toString();
  },

  async _copiarTexto(texto) {
    try {
      await navigator.clipboard.writeText(texto);
      return true;
    } catch {
      return false;
    }
  },

  _mostrarLinkActualizacionModal() {
    const url = this._linkActualizacionDatos();
    const puedeCompartir = typeof navigator.share === 'function';
    document.getElementById('modal-body').innerHTML = `
      <div class="modal-header">
        <span class="modal-header-fecha">Link para actualizar datos</span>
      </div>
      <div class="modal-section">
        <p class="prose-p">Es el mismo link para todos: cada colaborador activo entra con su propia cédula y solo ve/edita su propia información. Compártelo por WhatsApp, correo o cartelera.</p>
        <input type="text" id="pp-link-input" value="${url}" readonly />
        <div style="display:flex; gap:0.6rem; margin-top:0.75rem; flex-wrap:wrap">
          <button type="button" class="btn-secondary" id="pp-link-copiar">Copiar link</button>
          ${puedeCompartir ? '<button type="button" class="btn-secondary" id="pp-link-compartir">Compartir…</button>' : ''}
        </div>
        <p id="pp-link-msg" class="form-msg"></p>
      </div>
    `;
    document.getElementById('modal-backdrop').classList.remove('hidden');

    const input = document.getElementById('pp-link-input');
    input.addEventListener('click', () => input.select());
    input.focus();
    input.select();

    document.getElementById('pp-link-copiar').addEventListener('click', async () => {
      const ok = await this._copiarTexto(url);
      const msg = document.getElementById('pp-link-msg');
      msg.textContent = ok
        ? 'Copiado al portapapeles.'
        : 'No se pudo copiar automáticamente. El texto ya quedó seleccionado: cópialo con el teclado o el menú de tu navegador.';
      msg.className = ok ? 'form-msg success' : 'form-msg error';
      if (!ok) { input.focus(); input.select(); }
    });

    const shareBtn = document.getElementById('pp-link-compartir');
    if (shareBtn) {
      shareBtn.addEventListener('click', () => {
        navigator.share({ title: 'Actualiza tus datos — ERP Combuses', text: 'Actualiza tus datos con Combuses aquí:', url }).catch(() => {});
      });
    }
  },

  // Paz y salvo (formato FO-SV-002): documento que se entrega a un
  // conductor/empleado, típicamente al retirarse, aunque también se puede
  // generar con alguien todavía activo (ej. para revisar su historial de
  // siniestros). Varios de sus datos (afiliado responsable, siniestros
  // durante su vinculación, quién lo emite) no existen en ningún lado del
  // sistema -- no hay un módulo de siniestros -- así que se piden en un
  // mini-formulario justo antes de generarlo, en vez de intentar adivinarlos
  // o guardarlos como si fueran parte de la ficha del empleado.
  _filaSiniestroHtml(fila) {
    const f = fila || {};
    const detalle = f.detalle || [];
    // El detalle completo (todas las columnas del sheet de SST con datos
    // para este siniestro) va colapsado por defecto -- son ~15-25 campos
    // por caso y mostrarlos siempre haría la tabla ilegible. Sirve para
    // verificar/corregir Definición e Hipótesis, que el sheet no siempre
    // llena de forma consistente (ver comentario en js/siniestros.js).
    const detalleHtml = detalle.length ? `
      <details class="siniestro-detalle">
        <summary>Ver toda la información de este siniestro (${detalle.length} campos)</summary>
        <div class="siniestro-detalle-grid">
          ${detalle.map((c) => `
            <div>
              <div class="siniestro-detalle-label">${escapeHtml(c.label)}</div>
              <div class="siniestro-detalle-valor">${escapeHtml(c.valor)}</div>
            </div>
          `).join('')}
        </div>
      </details>
    ` : '';
    return `
      <div class="siniestro-row${f.pendiente ? ' siniestro-pendiente' : ''}" data-siniestro-row>
        <input type="text" data-siniestro-fecha value="${f.fecha ?? ''}" placeholder="dd/mm/aaaa" />
        <input type="text" data-siniestro-lesionados value="${f.lesionados ?? 'N/N'}" />
        <input type="text" data-siniestro-conciliacion value="${f.conciliacion ?? 'N/N'}" />
        <input type="text" data-siniestro-definicion value="${f.definicion ?? 'N/N'}" />
        <input type="text" data-siniestro-hipotesis value="${f.hipotesis ?? 'N/N'}" />
        <button type="button" class="btn-icon-danger" data-siniestro-quitar aria-label="Quitar fila">✕</button>
        ${detalleHtml}
      </div>
    `;
  },

  // Comparendos y accidentes son de solo lectura acá (a diferencia de los
  // siniestros): vienen de un archivo oficial que se importa a Supabase, no
  // hay nada que editar a mano en el Paz y Salvo.
  _filaTransitoHtml(item) {
    const fecha = item.fecha ? new Date(item.fecha).toLocaleDateString('es-CO') : '—';
    return `
      <div class="detalle-list-item">
        <span class="detalle-list-item-main">${fecha} · ${escapeHtml(item.tipo)}</span>
        <span class="detalle-list-item-sub">${escapeHtml(item.detalle)}</span>
      </div>
    `;
  },

  async _abrirPazYSalvo(empleado) {
    const hoy = new Date().toISOString().slice(0, 10);
    // Se puede llegar acá desde el detalle ya abierto o directo desde la
    // lista (botón rápido en la fila de un inactivo) -- asegurar que el
    // modal quede visible en ambos casos.
    document.getElementById('modal-box').classList.add('modal-wide');
    document.getElementById('modal-backdrop').classList.remove('hidden');
    document.getElementById('modal-body').innerHTML = `
      <div class="detalle-header">
        <div class="detalle-header-info">
          <div class="detalle-nombre">Paz y salvo — ${empleado.nombre}</div>
          <div class="detalle-sub">CC ${empleado.cedula}${empleado.cargo ? ' · ' + empleado.cargo : ''}</div>
        </div>
      </div>
      <p class="view-intro">Completa los datos que no maneja el sistema. Los siniestros se cruzan automáticamente por cédula contra la base de SST.</p>
      <form id="pazysalvo-form" class="form">
        <div class="fieldset-grid">
          <label>Afiliado responsable<input type="text" id="pazysalvo-afiliado" placeholder="Ej: INVEME SAS" /></label>
          <label>Placa / interno<input type="text" id="pazysalvo-placa" value="${empleado.numero_interno || ''}" /></label>
        </div>

        <label>Siniestros</label>
        <p id="pazysalvo-siniestros-resumen" class="form-msg">Buscando siniestros registrados para esta cédula…</p>
        <div class="siniestro-table">
          <div class="siniestro-row siniestro-head">
            <span>Fecha de siniestro</span><span>Lesionados</span><span>Conciliación</span><span>Definición</span><span>Hipótesis</span><span></span>
          </div>
          <div id="pazysalvo-siniestros">
            ${this._filaSiniestroHtml()}
          </div>
        </div>
        <button type="button" id="pazysalvo-add-fila" class="btn-secondary">+ Agregar fila</button>

        <label>Comparendos y accidentes</label>
        <p id="pazysalvo-transito-resumen" class="form-msg">Buscando comparendos y accidentes registrados para esta cédula…</p>
        <div id="pazysalvo-transito-lista" class="detalle-list"></div>

        <div class="fieldset-grid">
          <label>Responsable (quien emite)<input type="text" id="pazysalvo-responsable" /></label>
          <label>Fecha de emisión<input type="date" id="pazysalvo-fecha-emision" value="${hoy}" /></label>
        </div>

        <div style="display:flex;gap:0.5rem">
          <button type="submit">Generar documento</button>
          <button type="button" id="pazysalvo-cancelar" class="btn-secondary">Cancelar</button>
        </div>
        <p id="pazysalvo-msg" class="form-msg"></p>
      </form>
    `;

    const siniestrosWrap = document.getElementById('pazysalvo-siniestros');
    document.getElementById('pazysalvo-add-fila').addEventListener('click', () => {
      siniestrosWrap.insertAdjacentHTML('beforeend', this._filaSiniestroHtml({ fecha: '', lesionados: '', conciliacion: '', definicion: '', hipotesis: '' }));
    });
    siniestrosWrap.addEventListener('click', (e) => {
      if (!e.target.closest('[data-siniestro-quitar]')) return;
      const filas = siniestrosWrap.querySelectorAll('[data-siniestro-row]');
      if (filas.length <= 1) return;
      e.target.closest('[data-siniestro-row]').remove();
    });

    document.getElementById('pazysalvo-cancelar').addEventListener('click', () => this._verDetalle(empleado));

    document.getElementById('pazysalvo-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const siniestros = [...siniestrosWrap.querySelectorAll('[data-siniestro-row]')].map((row) => ({
        fecha: row.querySelector('[data-siniestro-fecha]').value.trim() || 'N/N',
        lesionados: row.querySelector('[data-siniestro-lesionados]').value.trim() || 'N/N',
        conciliacion: row.querySelector('[data-siniestro-conciliacion]').value.trim() || 'N/N',
        definicion: row.querySelector('[data-siniestro-definicion]').value.trim() || 'N/N',
        hipotesis: row.querySelector('[data-siniestro-hipotesis]').value.trim() || 'N/N',
      }));
      const datos = {
        afiliado: document.getElementById('pazysalvo-afiliado').value.trim(),
        placa: document.getElementById('pazysalvo-placa').value.trim(),
        responsable: document.getElementById('pazysalvo-responsable').value.trim(),
        fechaEmision: document.getElementById('pazysalvo-fecha-emision').value,
        siniestros,
        transito: this._pazYSalvoTransito || [],
      };
      const msg = document.getElementById('pazysalvo-msg');
      if (!datos.responsable) {
        msg.textContent = 'Indica quién emite el documento (responsable).';
        msg.className = 'form-msg error';
        document.getElementById('pazysalvo-responsable').focus();
        return;
      }
      const pendientes = this._pazYSalvoPendientes || 0;
      if (pendientes > 0 && !confirm(`Esta persona tiene ${pendientes} siniestro(s) pendientes de conciliación. ¿Deseas generar el paz y salvo de todas formas?`)) {
        return;
      }
      this._generarDocumentoPazYSalvo(empleado, datos);
    });

    // Cruce automático contra la base de siniestros de SST (Google Sheet
    // publicado, ver js/siniestros.js) y contra comparendos/accidentes
    // (Supabase, ver sql/accidentes_infracciones_2026-09-02.sql) -- ambos se
    // hacen después de pintar el formulario para no bloquear la apertura del
    // modal, y en paralelo entre sí (uno no debe esperar al otro).
    const resumen = document.getElementById('pazysalvo-siniestros-resumen');
    this._pazYSalvoPendientes = 0;
    const cargarSiniestros = (async () => {
      try {
        const registros = await Siniestros.buscarPorCedula(empleado.cedula);
        const pendientes = registros.filter((r) => r.pendiente).length;
        this._pazYSalvoPendientes = pendientes;
        if (registros.length) {
          siniestrosWrap.innerHTML = registros.map((r) => this._filaSiniestroHtml(r)).join('');
          resumen.textContent = pendientes > 0
            ? `Se encontraron ${registros.length} siniestro(s), ${pendientes} pendiente(s) de conciliación (resaltados abajo).`
            : `Se encontraron ${registros.length} siniestro(s), ninguno pendiente de conciliación.`;
          resumen.className = pendientes > 0 ? 'form-msg error' : 'form-msg success';
        } else {
          resumen.textContent = 'No se encontraron siniestros registrados para esta cédula.';
          resumen.className = 'form-msg success';
        }
      } catch (err) {
        resumen.textContent = 'No se pudo consultar la base de siniestros en este momento (puede que el Google Sheet publicado esté caído o su link haya cambiado). Completa manualmente si aplica.';
        resumen.className = 'form-msg error';
      }
    })();

    const transitoResumen = document.getElementById('pazysalvo-transito-resumen');
    const transitoLista = document.getElementById('pazysalvo-transito-lista');
    this._pazYSalvoTransito = [];
    const cargarTransito = (async () => {
      try {
        const [infracciones, accidentes] = await Promise.all([
          DB.buscarInfraccionesPorCedula(empleado.cedula),
          DB.buscarAccidentesPorCedula(empleado.cedula),
        ]);
        const items = [
          ...infracciones.map((i) => ({
            fecha: i.fecha_comparendo,
            tipo: 'Comparendo',
            detalle: [i.codigo_infraccion, i.infraccion].filter(Boolean).join(' — ') || i.tipo_comparendo || '—',
          })),
          ...accidentes.map((a) => ({
            fecha: a.fecha_accidente,
            tipo: 'Accidente',
            detalle: [a.clase_accidente, a.gravedad_accidente].filter(Boolean).join(' — ') || a.direccion || '—',
          })),
        ].sort((a, b) => new Date(b.fecha || 0) - new Date(a.fecha || 0));
        this._pazYSalvoTransito = items;
        if (items.length) {
          transitoLista.innerHTML = items.map((it) => this._filaTransitoHtml(it)).join('');
          transitoResumen.textContent = `Se encontraron ${infracciones.length} comparendo(s) y ${accidentes.length} accidente(s) registrados.`;
          transitoResumen.className = 'form-msg error';
        } else {
          transitoResumen.textContent = 'No se encontraron comparendos ni accidentes registrados para esta cédula.';
          transitoResumen.className = 'form-msg success';
        }
      } catch (err) {
        transitoResumen.textContent = 'No se pudo consultar comparendos/accidentes (revisa tu conexión).';
        transitoResumen.className = 'form-msg error';
      }
    })();

    await Promise.all([cargarSiniestros, cargarTransito]);
  },

  _generarDocumentoPazYSalvo(empleado, datos) {
    const filasSiniestros = datos.siniestros.length ? datos.siniestros : [{ fecha: 'N/N', lesionados: 'N/N', conciliacion: 'N/N', definicion: 'N/N', hipotesis: 'N/N' }];
    const filaHtml = (f) => `
      <tr>
        <td>${f.fecha || 'N/N'}</td>
        <td>${f.lesionados || 'N/N'}</td>
        <td>${f.conciliacion || 'N/N'}</td>
        <td>${f.definicion || 'N/N'}</td>
        <td>${f.hipotesis || 'N/N'}</td>
      </tr>
    `;
    const filasTransito = (datos.transito && datos.transito.length)
      ? datos.transito
      : [{ fecha: null, tipo: 'N/N', detalle: 'N/N' }];
    const filaTransitoHtml = (it) => `
      <tr>
        <td>${it.fecha ? new Date(it.fecha).toLocaleDateString('es-CO') : 'N/N'}</td>
        <td>${escapeHtml(it.tipo || 'N/N')}</td>
        <td>${escapeHtml(it.detalle || 'N/N')}</td>
      </tr>
    `;
    const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="UTF-8" />
<title>Paz y salvo — ${empleado.nombre}</title>
<style>
  @page { size: letter; margin: 14mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #111; margin: 0; padding: 24px; }
  table { width: 100%; border-collapse: collapse; }
  td, th { border: 1.5px solid #000; padding: 8px 10px; font-size: 13px; vertical-align: middle; }
  .doc-header td { vertical-align: middle; }
  .doc-header .brand-cell { width: 26%; }
  .doc-header .brand { display: flex; align-items: center; gap: 8px; font-weight: 800; font-size: 17px; color: #0a1930; }
  .doc-header .brand svg { flex: none; }
  .doc-header .title-cell { text-align: center; font-weight: 800; font-size: 15px; letter-spacing: 0.02em; }
  .doc-header .meta-cell { width: 22%; font-size: 11.5px; line-height: 1.55; }
  .doc-header .meta-cell b { font-weight: 700; }
  .label-cell { font-weight: 700; background: #f3f4f6; width: 22%; }
  th { font-weight: 700; text-transform: uppercase; font-size: 11.5px; background: #f3f4f6; }
  .value-cell { font-weight: 600; }
  .siniestros-table td, .siniestros-table th { text-align: center; }
  .print-actions { margin-bottom: 16px; }
  .print-actions button { font: inherit; padding: 8px 16px; border-radius: 6px; border: none; background: #2f6fed; color: #fff; font-weight: 600; cursor: pointer; }
  @media print { .print-actions { display: none; } body { padding: 0; } }
</style>
</head>
<body>
  <div class="print-actions"><button type="button" onclick="window.print()">Imprimir / Guardar PDF</button></div>
  <table>
    <tr class="doc-header">
      <td class="brand-cell">
        <div class="brand">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none"><path d="M4 7l8-4 8 4v10l-8 4-8-4V7z" stroke="#0a1930" stroke-width="1.8" stroke-linejoin="round"/><path d="M4 7l8 4 8-4M12 11v10" stroke="#0a1930" stroke-width="1.8" stroke-linejoin="round"/></svg>
          COMBUSES
        </div>
      </td>
      <td class="title-cell">PAZ Y SALVO CONDUCTOR</td>
      <td class="meta-cell">
        <div><b>Código:</b> FO-SV-002</div>
        <div><b>Versión:</b> 00</div>
        <div><b>Fecha:</b> 24/10/2025</div>
      </td>
    </tr>
    <tr>
      <td class="label-cell">Nombre del colaborador</td>
      <td class="value-cell" colspan="2">${empleado.nombre}</td>
    </tr>
    <tr>
      <td class="label-cell">N° documento</td>
      <td class="value-cell" colspan="2">${empleado.cedula}</td>
    </tr>
    <tr>
      <td class="label-cell">Afiliado responsable</td>
      <td class="value-cell" colspan="2">${datos.afiliado || '—'}</td>
    </tr>
    <tr>
      <td class="label-cell">Placa / interno</td>
      <td class="value-cell" colspan="2">${datos.placa || '—'}</td>
    </tr>
  </table>

  <table class="siniestros-table" style="margin-top:-1.5px">
    <tr>
      <th>Fecha de siniestro</th><th>Lesionados</th><th>Conciliación</th><th>Definición</th><th>Hipótesis</th>
    </tr>
    ${filasSiniestros.map(filaHtml).join('')}
  </table>

  <table class="siniestros-table" style="margin-top:-1.5px">
    <tr>
      <th>Fecha</th><th>Tipo</th><th>Detalle</th>
    </tr>
    ${filasTransito.map(filaTransitoHtml).join('')}
  </table>

  <table style="margin-top:-1.5px">
    <tr>
      <td class="label-cell">Responsable:</td>
      <td class="value-cell">${datos.responsable}</td>
    </tr>
    <tr>
      <td class="label-cell">Fecha de emisión:</td>
      <td class="value-cell">${formatFecha(datos.fechaEmision)}</td>
    </tr>
  </table>
</body>
</html>`;

    const ventana = window.open('', '_blank');
    if (!ventana) {
      const msg = document.getElementById('pazysalvo-msg');
      msg.textContent = 'El navegador bloqueó la ventana emergente. Habilítala para este sitio e intenta de nuevo.';
      msg.className = 'form-msg error';
      return;
    }
    ventana.document.open();
    ventana.document.write(html);
    ventana.document.close();
  },

  // Antes de generar el documento oficial, se muestran los datos que van a
  // Dibuja y guarda la firma que después queda estampada en el certificado
  // laboral (ver _generarDocumentoCertificado) cuando a este empleado le
  // toca firmar por su cargo (Gerente General, Coordinador Administrativo o
  // Gestión Humana) -- se guarda en la ficha del empleado, no por cargo, así
  // que si la persona cambia de cargo su firma la sigue acompañando.
  // alVolver: a dónde ir al terminar, tanto si se guardó como si se canceló.
  // Sin esto, firmar desde el certificado dejaba al usuario en la ficha de
  // OTRA persona (la que firma), lejos del documento que estaba revisando.
  async _abrirFirma(empleado, alVolver = null) {
    document.getElementById('modal-box').classList.add('modal-wide');
    document.getElementById('modal-backdrop').classList.remove('hidden');

    let firmaActualHtml = '<p class="empty-note">Sin firma guardada todavía.</p>';
    if (empleado.firma_url) {
      try {
        const url = await DB.getSignedUrl('firmas', empleado.firma_url);
        firmaActualHtml = `<img src="${url}" alt="Firma actual" style="max-height:90px;background:#fff;border:1px solid var(--slate-200,#e5e7eb);border-radius:6px;padding:6px" />`;
      } catch {
        firmaActualHtml = '<p class="empty-note">No se pudo cargar la firma guardada.</p>';
      }
    }

    document.getElementById('modal-body').innerHTML = `
      <div class="detalle-header">
        <div class="detalle-header-info">
          <div class="detalle-nombre">Firma para documentos — ${empleado.nombre}</div>
          <div class="detalle-sub">Se estampa sola en el certificado laboral cuando a ${empleado.nombre} le toque firmar según su cargo (Gerente General, Coordinador Administrativo o Gestión Humana), y en los documentos disciplinarios si está marcada la casilla de más abajo.</div>
        </div>
      </div>
      <div class="modal-section">
        <h3 class="modal-section-title">Firma actual</h3>
        ${firmaActualHtml}
      </div>
      <div class="modal-section">
        <h3 class="modal-section-title">Subir una firma escaneada</h3>
        <p class="view-intro" style="margin:0 0 0.6rem">
          Una foto o un escaneo de la firma sobre papel blanco. Se le quita el fondo y se recorta sola,
          para que al imprimirla no quede un recuadro blanco encima del texto.
        </p>
        <input type="file" id="firma-archivo" accept="image/*" />
        <div id="firma-preview-wrap" class="hidden" style="margin-top:0.7rem">
          <p class="empty-note" style="margin:0 0 0.4rem">Así va a quedar impresa. Pulsa <strong>Guardar firma</strong> abajo para dejarla.</p>
          <img id="firma-preview" alt="Firma preparada" style="max-height:110px;background:#fff;border:1px solid var(--slate-200,#e5e7eb);border-radius:6px;padding:6px" />
        </div>
      </div>
      <div class="modal-section">
        <h3 class="modal-section-title">${empleado.firma_url ? 'O dibujarla aquí' : 'O dibujarla aquí'}</h3>
        <p class="view-intro" style="margin:0 0 0.6rem">Dibuja con el mouse o el dedo, tal como quieres que salga impresa.</p>
        <canvas id="firma-canvas" class="signature-canvas"></canvas>
        <div style="margin-top:0.7rem">
          <button type="button" id="firma-limpiar-btn" class="btn-secondary">Limpiar el dibujo</button>
        </div>
      </div>
      <div class="modal-section">
        <h3 class="modal-section-title">Documentos disciplinarios</h3>
        <label style="display:flex;gap:0.55rem;align-items:flex-start;cursor:pointer">
          <input type="checkbox" id="firma-disciplinarios" style="margin-top:0.25rem;width:auto" ${empleado.firma_disciplinarios ? 'checked' : ''} />
          <span>Esta persona firma la citación a descargos y los demás documentos
          disciplinarios. Solo puede haber una marcada en toda la empresa: al marcar
          esta, la anterior queda libre. Se guarda al instante, sin pasar por
          «Guardar firma».</span>
        </label>
        <p id="firma-disc-msg" class="form-msg"></p>
      </div>
      <div class="modal-section">
        <div style="display:flex;gap:0.5rem;flex-wrap:wrap">
          <button type="button" id="firma-guardar-btn">Guardar firma</button>
          <button type="button" id="firma-cancelar-btn" class="btn-secondary">${alVolver ? 'Volver sin guardar' : 'Cancelar'}</button>
        </div>
        <p id="firma-msg" class="form-msg"></p>
      </div>
    `;

    // Subir una imagen: se limpia al elegirla (no al guardar) para que se
    // vea ANTES de confirmar como va a quedar impresa.
    let firmaSubida = null;
    let padRef = null;   // se asigna abajo; el listener se registra antes de crearlo
    const archivoInput = document.getElementById('firma-archivo');
    archivoInput?.addEventListener('change', async () => {
      const msg = document.getElementById('firma-msg');
      const wrap = document.getElementById('firma-preview-wrap');
      const file = archivoInput.files && archivoInput.files[0];
      firmaSubida = null;
      wrap.classList.add('hidden');
      if (!file) return;
      msg.textContent = 'Preparando la imagen…';
      msg.className = 'form-msg';
      try {
        const limpia = await FirmaImagen.limpiar(file);
        firmaSubida = limpia.blob;
        padRef?.clear();   // la imagen manda: se descarta lo que hubiera dibujado
        document.getElementById('firma-preview').src = limpia.dataUrl;
        wrap.classList.remove('hidden');
        msg.textContent = `Lista: ${limpia.ancho}×${limpia.alto} píxeles, sin fondo.`;
        msg.className = 'form-msg success';
      } catch (err) {
        msg.textContent = err.message;
        msg.className = 'form-msg error';
      }
    });

    // La marca de quién firma los disciplinarios se guarda sola, al tocarla.
    // No es parte de la firma sino de para qué se usa: pasarla por «Guardar
    // firma» obligaría a volver a subir la imagen solo para cambiar un sí por
    // un no.
    const chkDisc = document.getElementById('firma-disciplinarios');
    chkDisc?.addEventListener('change', async () => {
      const msg = document.getElementById('firma-disc-msg');
      const quiere = chkDisc.checked;
      chkDisc.disabled = true;
      Loading.show('Guardando…');
      try {
        // Primero se suelta a quien estuviera: la base no admite dos marcadas.
        if (quiere) await DB.soltarFirmanteDisciplinarios(empleado.id);
        await DB.updateEmployee(empleado.id, { firma_disciplinarios: quiere });
        // Se actualiza en memoria y NO con _load(): recargar acá repinta la
        // vista por debajo y cierra este modal a media edición.
        (this._employees || []).forEach((e) => {
          if (e.id === empleado.id) e.firma_disciplinarios = quiere;
          else if (quiere) e.firma_disciplinarios = false;
        });
        empleado.firma_disciplinarios = quiere;
        msg.textContent = quiere
          ? `Listo: los documentos disciplinarios salen firmados por ${empleado.nombre}.`
            + (empleado.firma_url ? '' : ' Ojo: todavía no tiene firma cargada, así que'
              + ' van a salir con la raya en blanco para firmarlos a mano.')
          : 'Listo: ya no firma los documentos disciplinarios. Mientras nadie esté'
            + ' marcado, el ERP vuelve a buscar por cargo.';
        msg.className = `form-msg ${quiere && !empleado.firma_url ? 'error' : 'success'}`;
      } catch (err) {
        chkDisc.checked = !quiere;
        msg.textContent = 'No se pudo guardar: ' + (err.message || err);
        msg.className = 'form-msg error';
      } finally {
        Loading.hide();
        chkDisc.disabled = false;
      }
    });

    const guardarBlob = async (blob) => {
      const msg = document.getElementById('firma-msg');
      Loading.show('Guardando firma…');
      try {
        const path = await DB.uploadToBucket('firmas', blob, 'png', 'certificados');
        await DB.updateEmployee(empleado.id, { firma_url: path });
        await this._load();
        if (alVolver) { await alVolver(); return; }
        const actualizado = this._employees.find((e) => e.id === empleado.id) || empleado;
        this._verDetalle(actualizado);
      } catch (err) {
        msg.textContent = 'No se pudo guardar la firma: ' + err.message;
        msg.className = 'form-msg error';
      } finally {
        Loading.hide();
      }
    };

    const lienzo = document.getElementById('firma-canvas');
    const pad = new SignaturePad(lienzo);
    padRef = pad;

    // Una sola fuente activa a la vez. Antes había dos botones de guardar y
    // era facil pulsar el que no era: se subía la imagen y el boton de
    // abajo respondía "dibuja la firma antes de guardar", con la imagen ya
    // cargada en pantalla. Ahora subir una imagen borra el dibujo, y
    // empezar a dibujar descarta la imagen.
    lienzo.addEventListener('pointerdown', () => {
      if (!firmaSubida) return;
      firmaSubida = null;
      if (archivoInput) archivoInput.value = '';
      document.getElementById('firma-preview-wrap').classList.add('hidden');
      const msg = document.getElementById('firma-msg');
      msg.textContent = 'Se va a guardar el dibujo; la imagen que habías subido se descartó.';
      msg.className = 'form-msg';
    });

    document.getElementById('firma-limpiar-btn').addEventListener('click', () => pad.clear());
    document.getElementById('firma-cancelar-btn').addEventListener('click',
      () => (alVolver ? alVolver() : this._verDetalle(empleado)));

    document.getElementById('firma-guardar-btn').addEventListener('click', async () => {
      const msg = document.getElementById('firma-msg');
      // La imagen subida manda; si no hay, se usa el dibujo.
      if (firmaSubida) {
        await guardarBlob(firmaSubida);
        return;
      }
      if (pad.isEmpty()) {
        msg.textContent = 'Sube una imagen de la firma o dibújala aquí antes de guardar.';
        msg.className = 'form-msg error';
        return;
      }
      const blob = await pad.toBlob();
      if (!blob) {
        msg.textContent = 'No se pudo capturar la firma, inténtalo de nuevo.';
        msg.className = 'form-msg error';
        return;
      }
      await guardarBlob(blob);
    });
  },

  // Antes de generar el documento oficial, se muestran los datos que van a
  // quedar impresos para que Gestión Humana los revise/corrija -- un
  // certificado laboral es un documento legal, así que un dato mal escrito
  // (cargo, cédula, salario) no se puede corregir después de entregado.
  // Prellenado con lo que ya hay en el empleado/perfil, pero todo editable
  // solo para este documento (no toca la ficha real del empleado).
  // valores: lo que ya se había escrito, cuando se vuelve desde el visor con
  // "Corregir datos" -- sin esto, corregir un campo borraría las
  // correcciones anteriores.
  _abrirCertificadoLaboral(empleado, valores = null) {
    const perfil = empleado.perfil_sociodemografico || {};
    const hoy = new Date().toISOString().slice(0, 10);
    const v = valores || {};
    const previo = (campo, porDefecto) => (valores && v[campo] != null ? v[campo] : porDefecto);
    const vNombre = previo('nombre', empleado.nombre || '');
    const vCedula = previo('cedula', empleado.cedula || '');
    const vCargo = previo('cargo', empleado.cargo || '');
    const vSexo = previo('sexo', perfil.sexo || '');
    const vIngreso = previo('fechaIngreso', perfil.fecha_ingreso || '') || '';
    const vSalida = previo('fechaSalida', empleado.fecha_salida || '') || '';
    const vSalario = previo('salario', empleado.salario ?? '');
    const vExpedicion = previo('fechaExpedicion', hoy) || hoy;
    document.getElementById('modal-box').classList.add('modal-wide');
    document.getElementById('modal-backdrop').classList.remove('hidden');
    document.getElementById('modal-body').innerHTML = `
      <div class="detalle-header">
        <div class="detalle-header-info">
          <div class="detalle-nombre">Certificado laboral — ${empleado.nombre}</div>
          <div class="detalle-sub">Revisa y corrige lo que haga falta: el documento queda impreso tal cual. Primero se muestra para revisarlo, todavía no se imprime nada.</div>
        </div>
      </div>
      <form id="certificado-form" class="form">
        <div class="fieldset-grid">
          <label>Nombre completo <span class="req-star">*</span><input type="text" id="certificado-nombre" value="${vNombre}" required /></label>
          <label>Cédula <span class="req-star">*</span><input type="text" id="certificado-cedula" value="${vCedula}" required /></label>
          <label>Cargo<input type="text" id="certificado-cargo" value="${vCargo}" /></label>
          <label>Sexo (define "El señor" / "La señora" en el texto)
            <select id="certificado-sexo">
              <option value="">No especificado</option>
              <option value="Masculino" ${vSexo === 'Masculino' ? 'selected' : ''}>Masculino</option>
              <option value="Femenino" ${vSexo === 'Femenino' ? 'selected' : ''}>Femenino</option>
            </select>
          </label>
          <label>Fecha de ingreso<input type="date" id="certificado-fecha-ingreso" value="${vIngreso}" /></label>
          ${empleado.activo
            ? '<label>Vinculación<input type="text" value="Vigente (el documento dirá &quot;hasta la fecha&quot;)" disabled /></label>'
            : `<label>Fecha de salida<input type="date" id="certificado-fecha-salida" value="${vSalida}" /></label>`}
          <label>Salario mensual<input type="number" id="certificado-salario" min="0" value="${vSalario}" /></label>
          <label>Fecha de expedición<input type="date" id="certificado-fecha-expedicion" value="${vExpedicion}" /></label>
        </div>
        <div style="display:flex;gap:0.5rem">
          <button type="submit">Ver el certificado</button>
          <button type="button" id="certificado-cancelar" class="btn-secondary">Cancelar</button>
        </div>
        <p id="certificado-msg" class="form-msg"></p>
      </form>
    `;

    document.getElementById('certificado-cancelar').addEventListener('click', () => this._verDetalle(empleado));
    document.getElementById('certificado-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const nombre = document.getElementById('certificado-nombre').value.trim();
      const cedula = document.getElementById('certificado-cedula').value.trim();
      const msg = document.getElementById('certificado-msg');
      if (!nombre || !cedula) {
        msg.textContent = 'Nombre y cédula son obligatorios.';
        msg.className = 'form-msg error';
        return;
      }
      const salarioInput = document.getElementById('certificado-salario').value;
      const fechaSalidaEl = document.getElementById('certificado-fecha-salida');
      // Async porque busca la firma guardada de quien corresponda firmar
      // (ver _generarDocumentoCertificado) antes de escribir el documento.
      Loading.show('Generando certificado…');
      try {
        await this._generarDocumentoCertificado(empleado, {
          nombre,
          cedula,
          cargo: document.getElementById('certificado-cargo').value.trim(),
          sexo: document.getElementById('certificado-sexo').value,
          fechaIngreso: document.getElementById('certificado-fecha-ingreso').value || null,
          fechaSalida: fechaSalidaEl ? (fechaSalidaEl.value || null) : null,
          salario: salarioInput ? Number(salarioInput) : null,
          fechaExpedicion: document.getElementById('certificado-fecha-expedicion').value || hoy,
        });
      } finally {
        Loading.hide();
      }
    });
  },

  // Busca, entre los empleados activos ya cargados, a quien tenga hoy un
  // cargo que cumpla el patrón dado -- para las firmas del certificado
  // laboral (ver _generarDocumentoCertificado), que deben reflejar a quien
  // ocupa el cargo en este momento, no un nombre fijo en el código.
  _empleadoPorCargo(patron) {
    return (this._employees || []).find((e) => e.activo && patron.test(e.cargo || ''));
  },

  // El armado de la "hoja" imprimible (fondo, tamaño carta, botones de
  // PDF/imprimir) vive en js/documento-imprimible.js -- lo comparte con el
  // informe técnico disciplinario. Se deja este método como puente para no
  // tocar las llamadas que ya existían.
  _paginaImprimible(opciones) {
    return paginaImprimible(opciones);
  },

  // Con los datos ya revisados/confirmados en _abrirCertificadoLaboral, arma
  // el documento final. "activo" sigue viniendo del empleado real (no es
  // editable acá): decide si el texto dice "está" o "estuvo" vinculado, que
  // es un hecho, no un dato a corregir.
  async _generarDocumentoCertificado(empleado, datos) {
    // No se abre ninguna ventana todavía: el documento se arma y se muestra
    // en el visor (ver js/visor-documento.js), y solo desde ahí se pasa a
    // imprimir. Así, si le falta la firma de quien certifica, se ve antes de
    // emitirlo y no con la hoja ya impresa en la mano.

    // Las firmas se resuelven por cargo (no por nombre fijo) para que el
    // documento quede siempre con quien está hoy en cada cargo -- si mañana
    // cambia el gerente o el coordinador administrativo, no hay que tocar
    // código, solo que su cargo en Empleados diga esto mismo.
    const gerente = this._empleadoPorCargo(/gerente\s+general/i);
    const coordAdmin = this._empleadoPorCargo(/coordinador(a)?\s+administrativo/i);
    const coordGH = this._empleadoPorCargo(/gesti[oó]n\s+humana/i);

    // Firma subida o dibujada desde "Agregar firma" en la ficha del empleado
    // (ver _abrirFirma) -- si alguno de los 3 cargos no tiene firma guardada
    // todavía, se deja el espacio en blanco de siempre para firmar a mano y
    // el visor lo avisa arriba, con nombre y apellido.
    //
    // La imagen se incrusta como data URI en vez de enlazarla, por dos
    // razones ya vividas con los anexos del informe disciplinario: el enlace
    // firmado del bucket EXPIRA (un documento reabierto al día siguiente se
    // queda sin firma) y html2canvas, que es quien dibuja el PDF, deja en
    // blanco cualquier imagen de otro dominio -- el PDF saldría con el texto
    // y sin la firma, que es media razón de ser del documento.
    const resolverFirma = async (persona) => {
      if (!persona) return { dataUri: null, motivo: 'sin_persona' };
      if (!persona.firma_url) return { dataUri: null, motivo: 'sin_firma' };
      try {
        const url = await DB.getSignedUrl('firmas', persona.firma_url);
        // PNG: la firma viene con el fondo transparente y un JPEG lo pintaría
        // de negro encima del texto.
        return { dataUri: await imagenComoDataUri(url, 900, 0.92, 'image/png'), motivo: null };
      } catch (err) {
        return { dataUri: null, motivo: 'error', detalle: err.message };
      }
    };
    // El logo va en el mismo Promise.all que las firmas y no en serie
    // despues: son cuatro descargas independientes, y encadenarlas solo
    // haria esperar mas a quien emite el certificado.
    const [firmaGerente, firmaCoordAdmin, firmaCoordGH, logoUri] = await Promise.all([
      resolverFirma(gerente), resolverFirma(coordAdmin), resolverFirma(coordGH),
      LogoEmpresa.dataUri(),
    ]);
    const gerenteFirma = firmaGerente.dataUri;
    const coordAdminFirma = firmaCoordAdmin.dataUri;
    const coordGHFirma = firmaCoordGH.dataUri;
    // Se limita por ancho Y por alto. Solo por alto, una firma escaneada
    // casi cuadrada (las hay: el recorte deja la rúbrica alta) salía
    // diminuta al lado de la línea de 250px, como si no fuera una firma de
    // verdad. El primero de los dos límites que se alcance manda.
    const imgFirma = (url, alto, ancho) => url
      ? `<img src="${url}" alt="Firma" style="max-height:${alto}px;max-width:${ancho}px;display:block;margin-bottom:2px" />`
      : '';

    // El espacio de firma, envuelto para que se pueda pulsar en la vista
    // previa y poner la firma justo donde va (ver js/visor-documento.js).
    // En el documento impreso no queda rastro del envoltorio: el recuadro
    // punteado y el "Pulsa aquí" solo existen en el modo vista previa.
    //
    // Se marca tanto el espacio vacío como la firma ya puesta: si está mal
    // o es la de quien ya no ocupa el cargo, cambiarla no deberia obligar a
    // salir a buscar la ficha de esa persona.
    const espacioFirma = (persona, dentro, hayFirma) => {
      if (!persona) return dentro;
      const sugerencia = hayFirma ? 'Pulsa para cambiar la firma' : '+ Pulsa aquí para poner la firma';
      return `<span data-firmar="${persona.id}" title="${sugerencia}">`
        + `<span class="firma-sugerencia">${sugerencia}</span>${dentro}</span>`;
    };

    // Lo que el visor muestra arriba del documento. Cada aviso dice qué le
    // falta y, cuando se puede arreglar desde aquí, trae el botón que lleva
    // justo a esa pantalla.
    const avisos = [];
    const revisarFirmante = (persona, resultado, rol, cargoEsperado) => {
      if (resultado.motivo === 'sin_persona') {
        avisos.push({ texto: `No hay ningún empleado activo con el cargo de <strong>${cargoEsperado}</strong>, así que en "${rol}" el documento sale con el cargo genérico y sin nombre.` });
        return;
      }
      if (resultado.motivo === 'sin_firma') {
        avisos.push({
          texto: `<strong>${persona.nombre}</strong> (${rol}) no tiene firma guardada: su espacio queda en blanco para firmar a mano.`,
          etiqueta: 'Subir su firma',
          accion: () => this._abrirFirma(persona),
        });
        return;
      }
      if (resultado.motivo === 'error') {
        avisos.push({ texto: `No se pudo cargar la firma de <strong>${persona.nombre}</strong> (${rol}): ${resultado.detalle || 'error al leer la imagen'}. El documento sale con el espacio en blanco.` });
      }
    };
    revisarFirmante(coordGH, firmaCoordGH, 'quien certifica', 'Gestión Humana');
    revisarFirmante(coordAdmin, firmaCoordAdmin, 'elaborado por', 'Coordinador Administrativo');
    revisarFirmante(gerente, firmaGerente, 'aprobado por', 'Gerente General');
    if (!datos.salario) avisos.push({ texto: 'El empleado no tiene salario registrado: el documento deja la frase marcada para completarla a mano.' });
    if (!datos.fechaIngreso) avisos.push({ texto: 'No hay fecha de ingreso: el documento dice "N/N" donde va la fecha.' });

    const esFemenino = datos.sexo === 'Femenino';
    const esMasculino = datos.sexo === 'Masculino';
    const articulo = esFemenino ? 'La señora' : esMasculino ? 'El señor' : 'El/la señor/a';
    const identificado = esFemenino ? 'identificada' : esMasculino ? 'identificado' : 'identificado/a';
    const vinculado = esFemenino ? 'vinculada' : esMasculino ? 'vinculado' : 'vinculado/a';
    const verboVinculacion = empleado.activo ? 'está' : 'estuvo';
    const desdeTexto = datos.fechaIngreso ? formatFecha(datos.fechaIngreso) : 'N/N';
    const hastaTexto = empleado.activo ? 'hasta la fecha' : `hasta el ${datos.fechaSalida ? formatFecha(datos.fechaSalida) : 'N/N'}`;
    const salarioTexto = datos.salario
      ? `${numeroALetras(datos.salario)} PESOS ($${Number(datos.salario).toLocaleString('es-CO')})`
      : '(NO REGISTRA SALARIO EN EL SISTEMA -- completar a mano antes de entregar)';
    const fechaExpedicion = new Date(`${datos.fechaExpedicion}T00:00:00`).toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' });

    const cuerpoHtml = `
  <table>
    <tr class="doc-header">
      <td class="brand-cell">
        ${LogoEmpresa.espacioLogo(`<div class="brand">${LogoEmpresa.marcaHtml(logoUri)}</div>`, !!logoUri)}
      </td>
      <td class="title-cell">CERTIFICACIÓN LABORAL</td>
      <td class="meta-cell">
        <b>Código:</b> DO-GH-02<br>
        <b>Versión:</b> 001<br>
        <b>Fecha:</b> 14/06/2026
      </td>
    </tr>
  </table>

  <p class="empresa">COMPAÑÍA METROPOLITANA DE BUSES S.A.<br>COMBUSES S.A.</p>
  <p class="nit">NIT: 890920397</p>

  <p class="expedicion"><strong>Fecha de expedición:</strong> ${fechaExpedicion}.</p>

  <p class="interese">A QUIEN INTERESE.</p>

  <p class="parrafo">El suscrito Coordinador Administrativo y de Gestión del Talento Humano de la <strong>COMPAÑÍA METROPOLITANA DE BUSES S.A. (COMBUSES S.A.)</strong>, certifica que:</p>

  <p class="parrafo">${articulo} <strong>${datos.nombre}</strong>, ${identificado} con cédula de ciudadanía No. <strong>${datos.cedula}</strong>, ${verboVinculacion} ${vinculado} laboralmente con esta organización desde el <strong>${desdeTexto}</strong> ${hastaTexto}, desempeñando el cargo de <strong>${datos.cargo || 'N/N'}</strong>, y devengando como último salario mensual, la suma de ${salarioTexto} M/CTE.</p>

  <p class="parrafo">Por favor confirmar esta certificación únicamente escribiendo al correo <a href="mailto:vinculaciones@combuses.com.co">vinculaciones@combuses.com.co</a> o a la línea WhatsApp corporativa +57 300 6379301.</p>

  <div class="firma">
    ${/* La línea se deja SIEMPRE, con la firma encima: así se ve como una
          firma sobre el renglón, igual que en papel, en vez de flotando. */''}
    ${espacioFirma(coordGH, imgFirma(coordGHFirma, 92, 240) + '<span class="linea"></span>', !!coordGHFirma)}
    <span class="nombre">${coordGH ? coordGH.nombre : 'COORDINACIÓN DE GESTIÓN HUMANA'}</span><br>
    ${coordGH ? coordGH.cargo : 'Coordinador(a) Gestión Humana'}<br>
    COMPAÑÍA METROPOLITANA DE BUSES S.A.
  </div>

  <p class="footer-dir"><strong>Dirección:</strong> Calle 55 No 46-14 Edificio Perú Oriental, La Candelaria – Medellín | <strong>Tel:</strong> 604 448 44 08 Ext. 111</p>

  <table class="aprobacion">
    <tr>
      <th>Elaborado por:</th>
      <th>Revisado por:</th>
      <th>Aprobado por:</th>
    </tr>
    <tr>
      <td>${espacioFirma(coordAdmin, imgFirma(coordAdminFirma, 42, 150), !!coordAdminFirma)}${coordAdmin ? coordAdmin.nombre : 'COORDINACIÓN ADMINISTRATIVA'}<br>${coordAdmin ? coordAdmin.cargo : 'Coordinador(a) Administrativo'}</td>
      <td>Bravo Restrepo Abogados<br>Asesoría legal y jurídica</td>
      <td>${espacioFirma(gerente, imgFirma(gerenteFirma, 42, 150), !!gerenteFirma)}${gerente ? gerente.nombre : 'GERENCIA GENERAL'}<br>${gerente ? gerente.cargo : 'Gerente General'}</td>
    </tr>
    <tr>
      <td>Fecha: 13/04/2026</td>
      <td>Fecha: 13/04/2026</td>
      <td>Fecha: 14/04/2026</td>
    </tr>
  </table>
`;

    const estilos = `
  .page { padding: 30px 34px; font-size: 13.5px; line-height: 1.7; }
  table { width: 100%; border-collapse: collapse; }
  .doc-header td { border: 1.6px solid #000; padding: 12px 14px; vertical-align: middle; }
  .doc-header .brand-cell { width: 24%; }
  .doc-header .brand { display: flex; align-items: center; gap: 8px; font-weight: 800; font-size: 18px; color: #0a1930; }
  .doc-header .brand svg { flex: none; }
  /* max-width es lo que mantiene el membrete en su sitio. Sin el, la celda
     del logo NO recorta la imagen: crece con ella. Medido con un logo
     apaisado de 10:1, la celda pasaba de 176px a 549px de 748 y dejaba al
     titulo del documento sin espacio. */
  .doc-header .brand .logo-img { max-height: 52px; max-width: 100%; object-fit: contain; }
  .doc-header .title-cell { text-align: center; font-weight: 800; font-size: 16px; letter-spacing: 0.02em; }
  .doc-header .meta-cell { width: 22%; font-size: 12px; line-height: 1.6; }
  .doc-header .meta-cell b { font-weight: 700; }
  .empresa { text-align: center; font-weight: 700; margin: 30px 0 6px; }
  .nit { text-align: center; margin: 0 0 34px; }
  .expedicion { margin: 0 0 34px; }
  .interese { text-align: center; font-weight: 700; margin: 0 0 30px; }
  .parrafo { margin: 0 0 22px; text-align: left; }
  .firma { margin-top: 70px; }
  .firma .linea { display: block; width: 250px; border-top: 1px solid #000; margin-bottom: 6px; }
  .firma .nombre { font-weight: 700; }
  .footer-dir { margin-top: 40px; font-size: 12px; }
  .aprobacion { margin-top: 28px; }
  .aprobacion td, .aprobacion th { border: 1px solid #000; padding: 7px 9px; font-size: 11px; }
  .aprobacion th { background: #f3f4f6; font-weight: 700; text-align: left; }
`;

    VisorDocumento.mostrar({
      titulo: `Certificación laboral — ${datos.nombre}`,
      subtitulo: 'Revísalo antes de imprimirlo: un certificado laboral entregado ya no se corrige.'
        + (avisos.some((a) => a.accion) ? ' Si subes una firma que falta, vuelve a generar el certificado para que salga estampada.' : ''),
      estilos,
      cuerpoHtml,
      archivo: `certificado-laboral-${slugArchivo(datos.nombre)}.pdf`,
      avisos,
      // Vuelve al formulario con lo que ya había escrito, no con los datos
      // del empleado otra vez: si corrigió el cargo y quiere además cambiar
      // el salario, perder la primera corrección sería ridículo.
      alCorregir: () => this._abrirCertificadoLaboral(empleado, datos),
      alCerrar: () => this._verDetalle(empleado),
      // Firmar desde el documento: se abre la firma de quien corresponda y,
      // al guardar (o al cancelar), se vuelve a armar el certificado. Hay
      // que volver a armarlo y no solo repintar: la firma recién guardada
      // tiene que bajarse del bucket e incrustarse.
      alFirmar: (id) => {
        const persona = (this._employees || []).find((e) => String(e.id) === String(id));
        if (!persona) return;
        this._abrirFirma(persona, () => this._generarDocumentoCertificado(empleado, datos));
      },
      // El logo, igual: se sube desde el membrete y el certificado se vuelve
      // a armar con el logo nuevo ya incrustado.
      alLogo: () => LogoEmpresa.abrirDialogo({
        alVolver: () => this._generarDocumentoCertificado(empleado, datos),
        textoCancelar: 'Volver sin guardar',
      }),
    });
  },

  // --- Entrevista de retiro: la constancia obligatoria --------------------
  // No bloquea nada: si quien registra el retiro cierra este modal sin elegir,
  // la entrevista queda "sin constancia" y se ve asi en el modulo de
  // Entrevistas de retiro y en su resumen. Lo que no puede pasar es que el
  // proceso se salte SIN QUE QUEDE RASTRO, que es lo que pasaba antes.
  //
  // Si la cuenta no tiene permiso sobre entrevistas de retiro (puede inactivar
  // pero no ver entrevistas), se sigue derecho al paz y salvo: el retiro no se
  // puede frenar por eso. La entrevista igual quedo abierta y aparece como
  // pendiente de constancia para Gestion Humana.
  async _pedirConstanciaEntrevista(empleado, fechaSalida) {
    let info = null;
    try {
      info = await DB.getEntrevistaRetiroDeSalida(empleado.id, fechaSalida || null);
    } catch {
      info = null;
    }
    if (!info || !info.id) {
      this._abrirPazYSalvo(empleado);
      return;
    }
    this._modalConstanciaEntrevista(empleado, info);
  },

  _urlEntrevistaRetiro(token) {
    const url = new URL('entrevista-retiro.html', window.location.href);
    url.search = `?t=${encodeURIComponent(token)}`;
    return url.toString();
  },

  _modalConstanciaEntrevista(empleado, info) {
    const nombreCorto = String(info.nombre || empleado.nombre || '').split(' ')[0] || 'la persona';
    const url = info.token ? this._urlEntrevistaRetiro(info.token) : '';
    const puedeCompartir = typeof navigator.share === 'function';

    document.getElementById('modal-body').innerHTML = `
      <div class="modal-header">
        <span class="modal-header-fecha">Retiro registrado — ${escapeHtml(empleado.nombre)}</span>
      </div>
      <div class="modal-section">
        <h3 class="section-heading">Entrevista de retiro</h3>
        <p class="prose-p">Ya quedó abierta. Es un <strong>proceso obligatorio</strong>:
          antes de seguir, diga cómo se va a hacer. Queda registrado con su cuenta y la hora.</p>

        <div class="ec-opciones">
          <label class="ec-opcion">
            <input type="radio" name="ec-gestion" value="presencial" />
            <span><strong>La hago ahora, presencial</strong>
              <small>${escapeHtml(nombreCorto)} está acá y contesta con usted. Se abre el formulario.</small></span>
          </label>
          <label class="ec-opcion">
            <input type="radio" name="ec-gestion" value="link_enviado" />
            <span><strong>Le envío el link</strong>
              <small>Lo contesta desde el celular. El link sirve una sola vez y vence en 30 días.</small></span>
          </label>
          <label class="ec-opcion">
            <input type="radio" name="ec-gestion" value="no_se_pudo" />
            <span><strong>No se puede hacer</strong>
              <small>Hay que escribir por qué. Es lo que después explica la cobertura.</small></span>
          </label>
        </div>

        <div id="ec-bloque-link" class="hidden" style="margin-top:0.9rem">
          <input type="text" id="ec-link-input" value="${escapeHtml(url)}" readonly />
          <div style="display:flex; gap:0.6rem; margin-top:0.6rem; flex-wrap:wrap">
            <button type="button" class="btn-secondary btn-sm" id="ec-link-copiar">Copiar link</button>
            ${puedeCompartir ? '<button type="button" class="btn-secondary btn-sm" id="ec-link-compartir">Compartir…</button>' : ''}
          </div>
          <p class="empty-note">El link lleva un código aleatorio, no la cédula: estas respuestas
            califican al jefe inmediato.</p>
        </div>

        <div id="ec-bloque-motivo" class="hidden" style="margin-top:0.9rem">
          <label>Por qué no se puede <span class="req-star">*</span>
            <textarea id="ec-motivo" rows="2"
              placeholder="Ej: se fue sin dejar teléfono; se niega a contestar"></textarea>
          </label>
        </div>

        <p id="ec-msg" class="form-msg"></p>
        <div style="display:flex; gap:0.6rem; flex-wrap:wrap; margin-top:0.5rem">
          <button type="button" id="ec-guardar" disabled>Guardar y seguir</button>
          <button type="button" class="btn-secondary" id="ec-saltar">Ahora no</button>
        </div>
        <p class="empty-note">Si elige "Ahora no", la entrevista queda <strong>sin constancia</strong>
          y aparece así en Entrevistas de retiro.</p>
      </div>`;

    document.getElementById('modal-backdrop').classList.remove('hidden');

    const msg = document.getElementById('ec-msg');
    const btn = document.getElementById('ec-guardar');
    const bloqueLink = document.getElementById('ec-bloque-link');
    const bloqueMotivo = document.getElementById('ec-bloque-motivo');

    document.querySelectorAll('input[name="ec-gestion"]').forEach((radio) => {
      radio.addEventListener('change', () => {
        btn.disabled = false;
        bloqueLink.classList.toggle('hidden', radio.value !== 'link_enviado');
        bloqueMotivo.classList.toggle('hidden', radio.value !== 'no_se_pudo');
        if (radio.value === 'no_se_pudo') document.getElementById('ec-motivo').focus();
      });
    });

    document.getElementById('ec-link-copiar')?.addEventListener('click', async () => {
      const input = document.getElementById('ec-link-input');
      let ok = false;
      try {
        await navigator.clipboard.writeText(url);
        ok = true;
      } catch {
        input.focus();
        input.select();
      }
      msg.className = ok ? 'form-msg success' : 'form-msg error';
      msg.textContent = ok ? 'Link copiado.' : 'No se pudo copiar: ya está seleccionado, cópielo a mano.';
    });

    document.getElementById('ec-link-compartir')?.addEventListener('click', () => {
      navigator.share({ title: 'Entrevista de retiro — COMBUSES', url }).catch(() => {});
    });

    document.getElementById('ec-saltar').addEventListener('click', () => {
      document.getElementById('modal-backdrop').classList.add('hidden');
      this._abrirPazYSalvo(empleado);
    });

    document.getElementById('ec-guardar').addEventListener('click', async () => {
      const elegido = document.querySelector('input[name="ec-gestion"]:checked');
      if (!elegido) return;
      const gestion = elegido.value;
      const motivo = gestion === 'no_se_pudo'
        ? document.getElementById('ec-motivo').value.trim()
        : null;
      if (gestion === 'no_se_pudo' && !motivo) {
        msg.className = 'form-msg error';
        msg.textContent = 'Escriba por qué no se puede hacer la entrevista.';
        document.getElementById('ec-motivo').focus();
        return;
      }
      btn.disabled = true;
      msg.className = 'form-msg';
      msg.textContent = 'Guardando…';
      try {
        await DB.registrarGestionEntrevistaRetiro(info.id, gestion, motivo);
      } catch (err) {
        btn.disabled = false;
        msg.className = 'form-msg error';
        msg.textContent = 'No se pudo registrar: ' + err.message;
        return;
      }
      document.getElementById('modal-backdrop').classList.add('hidden');
      // "Presencial" significa que la persona está ahí: lo útil es abrirle el
      // formulario de una, no mandarlo a buscarlo al otro módulo. El paz y
      // salvo queda a un clic desde el detalle del empleado.
      if (gestion === 'presencial') {
        location.hash = `#/entrevistas-retiro?id=${encodeURIComponent(info.id)}`;
        return;
      }
      this._abrirPazYSalvo(empleado);
    });
  },

  async _cambiarEstado(empleado, activo, fechaSalida, motivoRenuncia) {
    const msg = document.getElementById('empleado-estado-msg');
    msg.textContent = 'Guardando…';
    msg.className = 'form-msg';
    Loading.show('Guardando…');
    try {
      await DB.updateEmployee(empleado.id, { activo, fecha_salida: fechaSalida, motivo_renuncia: motivoRenuncia });
      await this._load();
      const actualizado = this._employees.find((e) => e.id === empleado.id);
      if (!actualizado) return;
      // Justo al retirar a alguien es el momento en que se necesita el paz y
      // salvo -- en vez de dejarlo enterrado en el detalle y que haya que
      // volver a entrar a buscarlo, se salta directo al formulario.
      //
      // Antes del paz y salvo va la entrevista de retiro: es un proceso
      // obligatorio y este es el unico momento en que todavia se tiene a la
      // persona (o su telefono) a mano. La entrevista YA quedo abierta --- la
      // abre un disparador de la base al guardarse la fecha de salida, no
      // esta pantalla --- asi que aca solo se recoge la constancia de que
      // alguien hizo algo con ella.
      if (activo === false) {
        await this._pedirConstanciaEntrevista(actualizado, fechaSalida);
      } else this._verDetalle(actualizado);
    } catch (err) {
      msg.textContent = 'No se pudo actualizar: ' + err.message;
      msg.className = 'form-msg error';
    } finally {
      Loading.hide();
    }
  },

  // Los conductores de ciertas rutas (RUTAS_SONAR) deben existir también en
  // Sonar Telematics (plataforma externa de rastreo GPS de los vehículos).
  // Este bloque solo aparece para ellos; el resto de empleados no lo ve.
  //
  // El ERP CONSULTA, no da de alta: Sonar no expone ninguna operación para
  // crear conductores (ver sonar-consultar-conductor/index.ts). Antes este
  // bloque decía "Enviar a Sonar" y mostraba "Sonar rechazó el envío", lo
  // que mandaba a Gestión Humana a corregir perfiles buscando una falla que
  // no estaba en los datos.
  _sonarBloqueHtml(empleado) {
    if (!esConductorRutaSonar(empleado)) return '';
    return `
      <div class="modal-section">
        <h3 class="modal-section-title">Sonar Telematics</h3>
        <p class="view-intro" style="margin:0 0 0.6rem">Este conductor pertenece a una ruta (${escapeHtml(empleado.ruta || '')}) que también debe estar registrada en Sonar Telematics. El registro se crea en la plataforma de Sonar; desde aquí se consulta si ya está, en qué flota y si quedó habilitado.</p>
        <div id="empleado-sonar-badge" style="margin-bottom:0.6rem">${this._sonarBadgeHtml(empleado)}</div>
        <button type="button" id="empleado-sonar-btn" class="btn-secondary">Consultar en Sonar</button>
        <button type="button" id="empleado-sonar-registrar-btn" class="btn-secondary">Registrar en Sonar</button>
        <p id="empleado-sonar-msg" class="form-msg"></p>
      </div>
    `;
  },

  // El badge se arma aparte porque se vuelve a pintar tras cada consulta.
  _sonarBadgeHtml(empleado) {
    if (empleado.sonar_synced_at) {
      return `<span class="tag completo">Verificado en Sonar el ${new Date(empleado.sonar_synced_at).toLocaleString('es-CO')}</span>`;
    }
    if (empleado.sonar_sync_error) {
      // Ya no es siempre un error: puede ser "no está registrado" o "está en
      // otra flota", que son respuestas buenas a la pregunta. Por eso no
      // lleva el prefijo "Error:" que llevaba antes.
      return `<span class="tag descartado">${escapeHtml(empleado.sonar_sync_error)}</span>`;
    }
    return `<span class="tag pendiente">Sin verificar en Sonar</span>`;
  },

  // El mensaje de la función ya viene redactado para Gestión Humana y dice
  // qué hacer en cada caso, así que se muestra tal cual en vez de
  // reescribirlo aquí: si no, el ERP tendría dos versiones de la misma
  // explicación y una de las dos envejecería mal.
  async _consultarEnSonar(employeeId, msgEl, registrar = false) {
    const leyenda = registrar ? 'Registrando en Sonar…' : 'Consultando Sonar…';
    msgEl.textContent = leyenda;
    msgEl.className = 'form-msg';
    Loading.show(leyenda);
    try {
      const res = await DB.consultarConductorEnSonar(employeeId, registrar);
      msgEl.textContent = res.ok ? `✓ ${res.message}` : res.message;
      msgEl.className = res.ok ? 'form-msg success' : 'form-msg error';
      return res;
    } catch (err) {
      msgEl.textContent = (registrar ? 'No se pudo registrar en Sonar: ' : 'No se pudo consultar Sonar: ') + err.message;
      msgEl.className = 'form-msg error';
      return null;
    } finally {
      Loading.hide();
    }
  },

  async _consultarSonarFicha(empleado, registrar = false) {
    const res = await this._consultarEnSonar(
      empleado.id, document.getElementById('empleado-sonar-msg'), registrar);
    if (!res) return;
    if (res.ok) {
      empleado.sonar_synced_at = new Date().toISOString();
      empleado.sonar_sync_error = null;
    } else {
      empleado.sonar_synced_at = null;
      empleado.sonar_sync_error = res.message;
    }
    const badgeWrap = document.getElementById('empleado-sonar-badge');
    if (badgeWrap) badgeWrap.innerHTML = this._sonarBadgeHtml(empleado);
  },

  // Contactos de emergencia e hijos son listas de largo variable (0, 1 o
  // varios), así que se editan como filas que se agregan/quitan libremente
  // -- mismo patrón "línea dinámica" que ya usa Entrega para las prendas
  // (.linea-row-wrap / .linea-row / .linea-remove), reutilizado tal cual
  // para no inventar un segundo lenguaje visual para lo mismo.
  _addContactoRow(contacto) {
    const opciones = ['Cónyuge/Pareja', 'Padre', 'Madre', 'Hijo(a)', 'Hermano(a)', 'Otro familiar', 'Otro'];
    const wrap = document.createElement('div');
    wrap.className = 'linea-row-wrap';
    wrap.innerHTML = `
      <div class="linea-row">
        <div class="linea-field"><span class="linea-field-label">Nombre</span><input type="text" class="contacto-nombre" value="${contacto?.nombre || ''}" /></div>
        <div class="linea-field"><span class="linea-field-label">Parentesco</span>
          <select class="contacto-parentesco">
            <option value="">—</option>
            ${opciones.map((o) => `<option value="${o}" ${contacto?.parentesco === o ? 'selected' : ''}>${o}</option>`).join('')}
          </select>
        </div>
        <div class="linea-field"><span class="linea-field-label">Teléfono</span><input type="tel" class="contacto-telefono" value="${contacto?.telefono || ''}" /></div>
        <button type="button" class="linea-remove">Quitar</button>
      </div>
    `;
    document.getElementById('empleado-contactos').appendChild(wrap);
    wrap.querySelector('.linea-remove').addEventListener('click', () => wrap.remove());
  },

  _addHijoRow(hijo) {
    const wrap = document.createElement('div');
    wrap.className = 'linea-row-wrap';
    wrap.innerHTML = `
      <div class="linea-row">
        <div class="linea-field"><span class="linea-field-label">Nombre</span><input type="text" class="hijo-nombre" value="${hijo?.nombre || ''}" /></div>
        <div class="linea-field"><span class="linea-field-label">Fecha de nacimiento</span><input type="date" class="hijo-fecha-nacimiento" value="${hijo?.fecha_nacimiento || ''}" /></div>
        <div class="linea-field"><span class="linea-field-label">Sexo</span>
          <select class="hijo-sexo">
            <option value="">—</option>
            <option value="Masculino" ${hijo?.sexo === 'Masculino' ? 'selected' : ''}>Masculino</option>
            <option value="Femenino" ${hijo?.sexo === 'Femenino' ? 'selected' : ''}>Femenino</option>
          </select>
        </div>
        <button type="button" class="linea-remove">Quitar</button>
      </div>
    `;
    document.getElementById('empleado-hijos').appendChild(wrap);
    wrap.querySelector('.linea-remove').addEventListener('click', () => wrap.remove());
  },

  async _abrirModal(empleado) {
    const perfil = empleado?.perfil_sociodemografico || {};
    const camposHtml = CAMPOS_SOCIODEMOGRAFICOS.map((c) => campoSociodemograficoHtml(c, perfil[c.id])).join('');

    document.getElementById('modal-body').innerHTML = `
      <div class="modal-header">
        <span class="modal-header-fecha">${empleado ? `${empleado.nombre} · CC ${empleado.cedula}` : 'Nuevo empleado'}</span>
      </div>
      <form id="empleado-form" class="form form-wide">
        <fieldset>
          <legend>Datos básicos</legend>
          <div class="foto-picker-row">
            <span class="person-avatar foto-picker-avatar" id="empleado-foto-fallback">${empleado?.nombre ? this._iniciales(empleado.nombre) : '?'}</span>
            <img id="empleado-foto-preview" class="foto-picker-preview hidden" alt="" />
            <div class="foto-picker-actions">
              <label class="file-picker" for="empleado-foto-input">
                <svg viewBox="0 0 20 20" fill="none"><path d="M4 7h2.5l1-2h5l1 2H16a1 1 0 011 1v7a1 1 0 01-1 1H4a1 1 0 01-1-1V8a1 1 0 011-1z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><circle cx="10" cy="11.5" r="2.5" stroke="currentColor" stroke-width="1.5"/></svg>
                <span id="empleado-foto-label">${empleado?.foto_url ? 'Cambiar foto' : 'Agregar foto'}</span>
              </label>
              <input type="file" id="empleado-foto-input" accept="image/*" capture="environment" class="hidden" />
              <button type="button" id="empleado-foto-quitar" class="btn-secondary ${empleado?.foto_url ? '' : 'hidden'}">Quitar foto</button>
            </div>
          </div>
          <div class="fieldset-grid">
            <label>Nombre completo<input type="text" id="empleado-nombre" value="${empleado?.nombre || ''}" required /></label>
            <label>Cédula<input type="text" id="empleado-cedula" value="${empleado?.cedula || ''}" required /></label>
            <label>Cargo<input type="text" id="empleado-cargo" value="${empleado?.cargo || ''}" /></label>
            <label>Área<input type="text" id="empleado-area" value="${empleado?.area || ''}" /></label>
            <label>Teléfono<input type="tel" id="empleado-telefono" value="${empleado?.telefono || ''}" /></label>
            <label>Correo personal<input type="email" id="empleado-email-personal" value="${empleado?.email_personal || ''}" /></label>
            <label>Salario<input type="number" id="empleado-salario" value="${empleado?.salario ?? ''}" min="0" step="1" placeholder="Ej: 1300000" /></label>
            <label>Fecha de salida<input type="date" id="empleado-fecha-salida" value="${empleado?.fecha_salida || ''}" /></label>
            <label>Motivo de salida<input type="text" id="empleado-motivo-renuncia" value="${empleado?.motivo_renuncia || ''}" /></label>
          </div>
          <label class="checkbox-label"><input type="checkbox" id="empleado-activo" ${!empleado || empleado.activo ? 'checked' : ''} /> Empleado activo</label>
          <label style="display:block; margin-top:0.6rem">Nota interna / pendiente de revisión (opcional)<textarea id="empleado-revision-pendiente" rows="2" placeholder="Ej: confirmar con Gestión Humana si esta persona reingresó de verdad o es un duplicado.">${escapeHtml(empleado?.revision_pendiente || '')}</textarea></label>
        </fieldset>
        <fieldset>
          <legend>Vehículo asignado (conductores)</legend>
          <p class="view-intro" style="margin:0">Solo aplica a conductores. Se usa en la Entrega para confirmar que se entrega al conductor correcto.</p>
          <div class="fieldset-grid">
            <label><span>Número interno de vehículo <span class="req-star hidden" id="req-numero-interno">*</span></span><input type="text" id="empleado-numero-interno" value="${empleado?.numero_interno || ''}" /></label>
            <label><span>Ruta <span class="req-star hidden" id="req-ruta">*</span></span><input type="text" id="empleado-ruta" list="empleado-ruta-list" value="${empleado?.ruta || ''}" /><datalist id="empleado-ruta-list">${this._rutaOpciones().map((r) => `<option value="${r}"></option>`).join('')}</datalist></label>
            <label>Base<input type="text" id="empleado-base" value="${empleado?.base || ''}" /></label>
          </div>
        </fieldset>
        <fieldset>
          <legend>Perfil sociodemográfico</legend>
          <p class="view-intro" style="margin:0">Para el diagnóstico del SG-SST. Es opcional — puedes guardar el empleado y completarlo después.</p>
          <div class="fieldset-grid">${camposHtml}</div>
        </fieldset>
        <fieldset>
          <legend>Contactos de emergencia</legend>
          <p class="view-intro" style="margin:0">Opcional. Se puede agregar más de uno.</p>
          <div id="empleado-contactos"></div>
          <button type="button" id="empleado-contacto-add" class="btn-secondary">+ Agregar contacto</button>
        </fieldset>
        <fieldset>
          <legend>Hijos</legend>
          <p class="view-intro" style="margin:0">Opcional. Se puede agregar más de uno.</p>
          <div id="empleado-hijos"></div>
          <button type="button" id="empleado-hijo-add" class="btn-secondary">+ Agregar hijo/a</button>
        </fieldset>
        <div>
          <button type="submit">Guardar</button>
          <p id="empleado-msg" class="form-msg"></p>
        </div>
      </form>
    `;
    document.getElementById('modal-box').classList.add('modal-wide');
    document.getElementById('modal-backdrop').classList.remove('hidden');

    document.getElementById('empleado-cargo').addEventListener('input', () => this._actualizarRequeridoVehiculo());
    this._actualizarRequeridoVehiculo();

    document.getElementById('empleado-numero-interno').addEventListener('input', () => this._autocompletarBaseVehiculo());

    document.getElementById('empleado-contacto-add').addEventListener('click', () => this._addContactoRow());
    document.getElementById('empleado-hijo-add').addEventListener('click', () => this._addHijoRow());
    (empleado?.contactos_emergencia || []).forEach((c) => this._addContactoRow(c));
    (empleado?.hijos_empleado || []).forEach((h) => this._addHijoRow(h));

    // stamp:false -- a diferencia de la foto de Entrega, esta es la foto de
    // perfil/carné del empleado, no debe quedar con fecha/hora quemada.
    this._fotoUrlOriginal = empleado?.foto_url || null;
    this._empleadoSonarSyncedAt = empleado?.sonar_synced_at || null;
    this._fotoQuitada = false;
    this._fotoCamera = new CameraCapture({
      inputEl: document.getElementById('empleado-foto-input'),
      previewEl: document.getElementById('empleado-foto-preview'),
      stamp: false,
      filename: 'foto-empleado.jpg',
    });
    document.getElementById('empleado-foto-input').addEventListener('change', () => {
      this._fotoQuitada = false;
      document.getElementById('empleado-foto-fallback').classList.add('hidden');
      document.getElementById('empleado-foto-label').textContent = 'Cambiar foto';
      document.getElementById('empleado-foto-quitar').classList.remove('hidden');
    });
    document.getElementById('empleado-foto-quitar').addEventListener('click', () => {
      this._fotoCamera.reset();
      this._fotoQuitada = true;
      document.getElementById('empleado-foto-fallback').classList.remove('hidden');
      document.getElementById('empleado-foto-label').textContent = 'Agregar foto';
      document.getElementById('empleado-foto-quitar').classList.add('hidden');
    });
    if (this._fotoUrlOriginal) {
      this._resolverFoto(this._fotoUrlOriginal).then((url) => {
        if (!url) return;
        const img = document.getElementById('empleado-foto-preview');
        if (!img) return; // el modal pudo haberse cerrado/reemplazado ya
        img.src = url;
        img.classList.remove('hidden');
        document.getElementById('empleado-foto-fallback').classList.add('hidden');
      });
    }

    document.getElementById('empleado-form').addEventListener('submit', (e) => this._guardar(e, empleado ? empleado.id : null));
  },

  // Número interno de vehículo y Ruta son obligatorios para conductores
  // (Cargo con "conductor"): se marca con un asterisco en vivo mientras se
  // escribe el cargo, y se valida de nuevo al guardar por si el campo Cargo
  // no llegó a perder el foco.
  _actualizarRequeridoVehiculo() {
    const esConductor = /conductor/i.test(document.getElementById('empleado-cargo').value);
    document.getElementById('req-numero-interno').classList.toggle('hidden', !esConductor);
    document.getElementById('req-ruta').classList.toggle('hidden', !esConductor);
  },

  // Autocompleta "Base" en vivo apenas se digita el número interno del
  // vehículo, en vez de que el usuario solo se entere del afiliado correcto
  // hasta después de guardar (que es cuando corre el trigger de la BD que
  // lo calcula de verdad). Es solo una ayuda visual: si el vehículo no está
  // en vehiculo_bases, no toca el campo y el usuario lo llena a mano.
  _autocompletarBaseVehiculo() {
    clearTimeout(this._baseVehiculoTimer);
    const numInternoEl = document.getElementById('empleado-numero-interno');
    const baseEl = document.getElementById('empleado-base');
    if (!numInternoEl || !baseEl) return;
    const numeroInterno = numInternoEl.value.trim();
    if (!numeroInterno) return;
    this._baseVehiculoTimer = setTimeout(async () => {
      try {
        const base = await DB.buscarBaseVehiculo(numeroInterno);
        // El usuario pudo seguir escribiendo mientras la consulta iba y
        // venía -- solo aplicar el resultado si el número no cambió mientras tanto.
        if (base && numInternoEl.value.trim() === numeroInterno) {
          baseEl.value = base;
        }
      } catch (err) {
        // Falla silenciosa: es solo una ayuda, no bloquea el guardado -- el
        // trigger de la base de datos igual corrige el valor real al guardar.
      }
    }, 400);
  },

  async _guardar(e, employeeId) {
    e.preventDefault();
    const msg = document.getElementById('empleado-msg');
    msg.textContent = 'Guardando…';
    msg.className = 'form-msg';

    const nombre = document.getElementById('empleado-nombre').value.trim();
    const cedula = document.getElementById('empleado-cedula').value.trim();
    if (!nombre || !cedula) {
      msg.textContent = 'Nombre y cédula son obligatorios.';
      msg.className = 'form-msg error';
      return;
    }

    // Solo al CREAR (no al editar): avisa si esta cédula ya tiene
    // historial en Empleados antes de intentar guardar. employees.cedula
    // solo es única ENTRE ACTIVOS (ver employees_cedula_activo_unique en
    // schema.sql), así que un reingreso es válido -- esto es nada más para
    // confirmar que no sea un error de digitación. Mismo patrón que
    // aspirantes.js _seleccionar.
    if (!employeeId) {
      msg.textContent = 'Verificando cédula…';
      let coincidencias;
      try {
        coincidencias = await DB.buscarEmpleadosPorCedula(cedula);
      } catch (err) {
        msg.textContent = 'No se pudo verificar la cédula: ' + err.message;
        msg.className = 'form-msg error';
        return;
      }
      const activoExistente = coincidencias.find((emp) => emp.activo);
      if (activoExistente) {
        msg.textContent = `Ya existe un empleado ACTIVO con esta cédula (${activoExistente.nombre}).`;
        msg.className = 'form-msg error';
        alert(`Ya existe un empleado ACTIVO con la cédula ${cedula} (${activoExistente.nombre}). Revisa si está bien digitada -- no se puede crear otro mientras ese registro siga activo.`);
        return;
      }
      if (coincidencias.length) {
        const masReciente = coincidencias[0];
        const continuar = confirm(
          `Ya existe un registro de "${masReciente.nombre}" con la cédula ${cedula}, marcado como inactivo` +
          (masReciente.fecha_salida ? ` (salió el ${formatFecha(masReciente.fecha_salida)}${masReciente.motivo_renuncia ? ', motivo: ' + masReciente.motivo_renuncia : ''})` : '') +
          `.\n\n¿Es esta misma persona que vuelve a la empresa (reingreso)? Si confirmas, se crea un registro NUEVO de empleado -- el historial anterior se queda intacto, sin modificarlo.`
        );
        if (!continuar) {
          msg.textContent = 'Creación cancelada.';
          msg.className = 'form-msg';
          return;
        }
      }

      // Aviso por nombre igual con OTRA cédula -- distinto del chequeo de
      // arriba (que busca la MISMA cédula). Esta es la causa real de la
      // mayoría de empleados duplicados que ya hay en la base: la misma
      // persona cargada dos veces desde fuentes distintas, cada una con una
      // cédula distinta, así que el chequeo por cédula no las cruza. Solo
      // avisa -- no bloquea, porque sí puede haber dos personas distintas
      // con el mismo nombre (más común de lo que parece).
      const firma = firmaNombre(nombre);
      const homonimos = (this._employees || []).filter(
        (emp) => emp.cedula !== cedula && firmaNombre(emp.nombre) === firma
      );
      if (homonimos.length) {
        const detalle = homonimos
          .map((h) => `- ${h.nombre} (CC ${h.cedula}, ${descripcionEstadoEmpleado(h)})`)
          .join('\n');
        const continuar = confirm(
          `Ya existe un empleado con el mismo nombre pero cédula distinta:\n\n${detalle}\n\n` +
          `¿Es una persona DISTINTA (puede pasar con nombres comunes)? Si en realidad es la misma persona que vuelve a la empresa (reingreso), cancela y corrige la cédula antes de guardar -- guardar así crea un registro duplicado.`
        );
        if (!continuar) {
          msg.textContent = 'Creación cancelada.';
          msg.className = 'form-msg';
          return;
        }
      }

      msg.textContent = 'Guardando…';
      msg.className = 'form-msg';
    }

    const basico = {
      nombre,
      cedula,
      cargo: document.getElementById('empleado-cargo').value.trim() || null,
      area: document.getElementById('empleado-area').value.trim() || null,
      telefono: document.getElementById('empleado-telefono').value.trim() || null,
      email_personal: document.getElementById('empleado-email-personal').value.trim() || null,
      salario: document.getElementById('empleado-salario').value ? Number(document.getElementById('empleado-salario').value) : null,
      fecha_salida: document.getElementById('empleado-fecha-salida').value || null,
      motivo_renuncia: document.getElementById('empleado-motivo-renuncia').value.trim() || null,
      revision_pendiente: document.getElementById('empleado-revision-pendiente').value.trim() || null,
      activo: document.getElementById('empleado-activo').checked,
      numero_interno: document.getElementById('empleado-numero-interno').value.trim() || null,
      ruta: document.getElementById('empleado-ruta').value.trim() || null,
      base: document.getElementById('empleado-base').value.trim() || null,
    };

    const numInternoEl = document.getElementById('empleado-numero-interno');
    const rutaEl = document.getElementById('empleado-ruta');
    const esConductor = /conductor/i.test(basico.cargo || '');
    numInternoEl.classList.remove('input-error');
    rutaEl.classList.remove('input-error');
    if (esConductor && (!basico.numero_interno || !basico.ruta)) {
      msg.textContent = 'Para el cargo Conductor, Número interno de vehículo y Ruta son obligatorios.';
      msg.className = 'form-msg error';
      if (!basico.numero_interno) numInternoEl.classList.add('input-error');
      if (!basico.ruta) rutaEl.classList.add('input-error');
      return;
    }

    // La ruta solo se puede elegir de las que ya conocemos (el datalist es
    // solo una sugerencia visual, no bloquea escribir cualquier cosa) --
    // rutas mal escritas ("Ruta 700", "aereopuerto") son justo lo que
    // rompía el envío a Sonar antes de este bloqueo.
    if (basico.ruta) {
      const opcionesRuta = this._rutaOpciones();
      const rutaValida = opcionesRuta.some((r) => r.toUpperCase() === basico.ruta.toUpperCase());
      if (!rutaValida) {
        alert(`"${basico.ruta}" no es una ruta conocida. Elige una de la lista: ${opcionesRuta.join(', ')}.\n\nSi es una ruta nueva que de verdad no existe todavía, avísale a soporte para agregarla.`);
        msg.textContent = 'Ruta no válida — elige una de la lista.';
        msg.className = 'form-msg error';
        rutaEl.classList.add('input-error');
        rutaEl.focus();
        return;
      }
    }

    const submitBtn = e.target.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    Loading.show('Guardando…');
    try {
      // La foto es opcional: si no se tocó nada, se conserva la que ya
      // tenía (this._fotoUrlOriginal); si se marcó "Quitar foto" queda en
      // null; si se capturó una nueva, se sube al bucket y se guarda su
      // path.
      if (this._fotoQuitada) {
        basico.foto_url = null;
      } else if (this._fotoCamera.hasPhoto()) {
        msg.textContent = 'Subiendo foto…';
        Loading.setMessage('Subiendo foto…');
        try {
          const file = this._fotoCamera.getFile();
          const ext = file.name.split('.').pop() || 'jpg';
          basico.foto_url = await DB.uploadToBucket('fotos-empleados', file, ext);
        } catch (err) {
          msg.textContent = 'No se pudo subir la foto: ' + err.message;
          msg.className = 'form-msg error';
          return;
        }
        msg.textContent = 'Guardando…';
        Loading.setMessage('Guardando…');
      } else {
        basico.foto_url = this._fotoUrlOriginal;
      }

      // Filas vacías (nadie escribió nombre) se descartan en vez de
      // guardarse como un contacto/hijo en blanco -- pasa seguido si
      // alguien le da "+ Agregar" y se arrepiente sin usar "Quitar".
      const contactos = Array.from(document.querySelectorAll('#empleado-contactos .linea-row')).map((row) => ({
        nombre: row.querySelector('.contacto-nombre').value.trim(),
        parentesco: row.querySelector('.contacto-parentesco').value || null,
        telefono: row.querySelector('.contacto-telefono').value.trim() || null,
      })).filter((c) => c.nombre);

      const hijos = Array.from(document.querySelectorAll('#empleado-hijos .linea-row')).map((row) => ({
        nombre: row.querySelector('.hijo-nombre').value.trim(),
        fecha_nacimiento: row.querySelector('.hijo-fecha-nacimiento').value || null,
        sexo: row.querySelector('.hijo-sexo').value || null,
      })).filter((h) => h.nombre);

      const perfil = {};
      let perfilTieneDatos = false;
      CAMPOS_SOCIODEMOGRAFICOS.forEach((c) => {
        const el = document.getElementById(`socio-${c.id}`);
        let valor;
        if (c.type === 'checkbox') {
          valor = el.checked;
          if (valor) perfilTieneDatos = true;
        } else if (c.type === 'number') {
          valor = el.value ? parseInt(el.value, 10) : null;
          if (valor !== null) perfilTieneDatos = true;
        } else {
          valor = el.value.trim() || null;
          if (valor !== null) perfilTieneDatos = true;
        }
        perfil[c.id] = valor;
      });

      let id = employeeId;
      if (id) {
        await DB.updateEmployee(id, basico);
      } else {
        const nuevo = await DB.createEmployee(basico);
        id = nuevo.id;
      }
      // Al crear, solo se guarda el perfil si se alcanzó a llenar algo (para
      // no dejar una fila vacía marcada como "Completo"). Al editar, siempre
      // se guarda -- si el usuario borró todos los campos a propósito, debe
      // quedar reflejado.
      if (perfilTieneDatos || employeeId) {
        await DB.savePerfilSociodemografico(id, perfil);
      }
      await DB.saveContactosEmergencia(id, contactos);
      await DB.saveHijosEmpleado(id, hijos);

      // Primera vez que este conductor queda con cargo Conductor + una ruta
      // de RUTAS_SONAR: se REGISTRA en Sonar automáticamente, sin pedir
      // confirmación. Es seguro hacerlo sin preguntar porque el registro
      // busca antes en todas las flotas y no crea nada si el conductor ya
      // existe: lo peor que puede pasar es que informe que ya estaba.
      // Ediciones posteriores no vuelven a intentarlo solas -- para eso
      // quedan los botones del detalle.
      const requiereSonar = esConductorRutaSonar(basico);
      if (requiereSonar && !this._empleadoSonarSyncedAt) {
        await this._consultarEnSonar(id, msg, true);
        await this._load();
        return;
      }

      msg.textContent = 'Empleado guardado correctamente.';
      msg.className = 'form-msg success';
      await this._load();
      setTimeout(() => this._closeModal(), 700);
    } catch (err) {
      msg.textContent = 'No se pudo guardar: ' + err.message;
      msg.className = 'form-msg error';
    } finally {
      submitBtn.disabled = false;
      Loading.hide();
    }
  },

  // ---- Expediente disciplinario de la persona ---------------------------
  //
  // Los informes y los procesos viven en dos módulos aparte, y hasta ahora
  // no había forma de llegar a ellos desde la persona: para registrarle un
  // informe a alguien había que salir de su ficha, entrar al otro módulo y
  // volver a buscarlo por nombre. Lo mismo para abrirle el proceso. Por eso
  // de los 471 procesos migrados no había UNO enlazado a su informe: el
  // camino existe en la base, pero no en la pantalla.
  //
  // Esta sección es ese camino. No duplica ninguno de los dos módulos: no
  // deja editar ni crear nada aquí, solo lista lo que hay y lleva al
  // formulario correcto con la persona (y el informe) ya puestos.
  _puedeVerVista(vista) {
    // El rol admin pasa siempre; para los demás decide el mismo juez que el
    // menú y el router, sin una segunda lista que se desincronice.
    if (!window.Permissions) return false;
    return window.Permissions.canAccessView(
      window.APP_ROLE, vista, window.APP_GRUPO, window.APP_PERMISOS_MODULOS);
  },

  async _cargarDisciplinario(empleado) {
    const section = document.getElementById('empleado-disciplinario-section');
    const lista = document.getElementById('empleado-disciplinario-lista');
    const acciones = document.getElementById('empleado-disciplinario-acciones');
    if (!section || !lista || !acciones) return;

    const verInformes = this._puedeVerVista('informes-disciplinarios');
    const verProcesos = this._puedeVerVista('procesos-disciplinarios');
    // Sin acceso a ninguno de los dos no se pinta el bloque. Dejarlo con un
    // "no tiene nada" sería mentir: lo que pasa es que esta cuenta no lo
    // puede ver.
    if (!verInformes && !verProcesos) return;
    section.hidden = false;

    // La unión entre Empleados y los dos módulos es la cédula (ver
    // DB.getInformesDeEmpleado). A las 93 personas que todavía no la tienen
    // registrada no se les puede armar el expediente, y hay que decirlo:
    // una lista vacía se leería como "nunca tuvo nada".
    if (!empleado.cedula) {
      lista.innerHTML = '<p class="empty-note">Esta persona no tiene cédula registrada, y la cédula es lo que une su ficha con los informes y los procesos. Compétala arriba y vuelve a abrir.</p>';
      acciones.innerHTML = '';
      return;
    }

    let informes = [];
    let procesos = [];
    const sinPermiso = [];
    // Cada módulo falla por su cuenta: una cuenta puede ver los informes y
    // no los procesos. Si se pidieran juntos, el error de uno borraría la
    // lista del otro.
    await Promise.all([
      (async () => {
        if (!verInformes) { sinPermiso.push('informes'); return; }
        try {
          informes = await DB.getInformesDeEmpleado(empleado.cedula);
        } catch (err) {
          sinPermiso.push('informes');
        }
      })(),
      (async () => {
        if (!verProcesos) { sinPermiso.push('procesos'); return; }
        try {
          procesos = await DB.getProcesosDeEmpleado(empleado.cedula);
        } catch (err) {
          sinPermiso.push('procesos');
        }
      })(),
    ]);

    // El expediente se LEE siempre, tambien de un retirado: es su historia.
    // Pero los dos formularios solo listan empleados activos en su buscador,
    // asi que a un retirado no se le puede abrir nada nuevo -- un boton que
    // lleva a un formulario donde la persona no aparece es peor que no
    // tenerlo.
    lista.innerHTML = this._disciplinarioHtml(informes, procesos, sinPermiso, empleado);
    acciones.innerHTML = (verInformes && empleado.activo)
      ? `<button type="button" class="btn-secondary" id="empleado-disc-nuevo-informe">Registrar un informe disciplinario</button>`
      : '';
    this._engancharDisciplinario(empleado);
  },

  // Qué informe ya abrió proceso y cuál no es la pregunta que se hace con
  // la ficha abierta: un informe sin proceso es trabajo pendiente.
  _disciplinarioHtml(informes, procesos, sinPermiso, empleado) {
    const partes = [];

    if (!informes.length && !procesos.length && !sinPermiso.length) {
      return '<p class="empty-note">Sin informes ni procesos disciplinarios.</p>';
    }

    const conProceso = new Set(procesos.map((p) => p.informe_id).filter(Boolean));

    if (informes.length) {
      partes.push(`<p class="muted" style="margin:0 0 0.4rem">Informes (${informes.length})</p>`);
      partes.push(informes.map((i) => {
        // Los del biométrico también cuentan en el proceso que el sistema
        // abre al acumular 3 confirmados (proceso_id), aunque no apunte a ellos.
        const yaTiene = conProceso.has(i.id) || !!i.proceso_id;
        const gestion = { pendiente: ' · por gestionar en el biométrico', confirmado: ' · confirmado', justificado: ' · justificado (no cuenta)' }[i.gestion_estado] || '';
        const texto = (i.tipo_novedad || i.descripcion_hechos || 'Sin tipo').slice(0, 120);
        return `
          <div class="detalle-list-item">
            <span class="lc-item-texto">
              <span class="detalle-list-item-main">${formatFecha(i.fecha_hechos)} — ${escapeHtml(texto)}</span>
              <span class="detalle-list-item-sub">${i.revisado_en ? 'Revisado' : 'Sin revisar'}${i.origen === 'biometrico' ? ` · automático (biométrico)${gestion}` : ''}${yaTiene ? (i.proceso_id ? ' · cuenta en un proceso' : ' · ya abrió proceso') : ''}</span>
            </span>
            <button type="button" class="btn-secondary" data-disc-informe="${i.id}">Abrir</button>
            ${!yaTiene && empleado.activo && this._puedeVerVista('procesos-disciplinarios')
              ? `<button type="button" class="btn-secondary" data-disc-abrir-proceso="${i.id}">Abrir proceso</button>`
              : ''}
          </div>`;
      }).join(''));
    }

    if (procesos.length) {
      partes.push(`<p class="muted" style="margin:0.8rem 0 0.4rem">Procesos (${procesos.length})</p>`);
      partes.push(procesos.map((p) => {
        const estado = EMP_PD_ESTADOS[p.estado] || p.estado || 'Sin estado';
        const texto = (p.falta || p.motivo || 'Sin describir').slice(0, 120);
        return `
          <div class="detalle-list-item">
            <span class="lc-item-texto">
              <span class="detalle-list-item-main">${formatFecha(p.fecha_citacion)} — ${escapeHtml(texto)}</span>
              <span class="detalle-list-item-sub">${escapeHtml(estado)}${p.informe_id ? ' · sale de un informe' : ' · sin informe de origen'}</span>
            </span>
            <button type="button" class="btn-secondary" data-disc-proceso="${p.id}">Abrir</button>
          </div>`;
      }).join(''));
    }

    // Se nombra lo que NO se pudo leer. Un expediente al que le falta la
    // mitad y no lo dice es peor que no tenerlo.
    sinPermiso.forEach((cual) => {
      partes.push(`<p class="empty-note" style="margin-top:0.6rem">Los ${cual} disciplinarios de esta persona no se muestran: tu cuenta no tiene ese módulo.</p>`);
    });

    return partes.join('');
  },

  _engancharDisciplinario(empleado) {
    const irA = (hash) => {
      // El modal se cierra ANTES de cambiar el hash: si no, la otra vista se
      // monta debajo de una ficha abierta que tapa justo el formulario al
      // que se acaba de llevar al usuario.
      this._closeModal();
      location.hash = hash;
    };

    const nuevo = document.getElementById('empleado-disc-nuevo-informe');
    if (nuevo) {
      nuevo.addEventListener('click', () =>
        irA(`#/informes-disciplinarios?cedula=${encodeURIComponent(empleado.cedula)}`));
    }
    document.querySelectorAll('[data-disc-informe]').forEach((btn) => {
      btn.addEventListener('click', () =>
        irA(`#/informes-disciplinarios?ver=${encodeURIComponent(btn.dataset.discInforme)}`));
    });
    document.querySelectorAll('[data-disc-proceso]').forEach((btn) => {
      btn.addEventListener('click', () =>
        irA(`#/procesos-disciplinarios?ver=${encodeURIComponent(btn.dataset.discProceso)}`));
    });
    document.querySelectorAll('[data-disc-abrir-proceso]').forEach((btn) => {
      btn.addEventListener('click', () =>
        irA(`#/procesos-disciplinarios?informe=${encodeURIComponent(btn.dataset.discAbrirProceso)}`));
    });
  },

  _closeModal() {
    document.getElementById('modal-backdrop').classList.add('hidden');
    document.getElementById('modal-box').classList.remove('modal-wide');
  },
});

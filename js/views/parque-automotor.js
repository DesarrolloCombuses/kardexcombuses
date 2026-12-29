// Parque automotor: vencimientos y documentos reales de cada bus. Se lee de
// flota_vehiculos / flota_documentos_estado -- las tablas del "Portal de
// Documentos" que usan los coordinadores de ruta (programa aparte, mismo
// proyecto de Supabase: ver carpeta portal-documentos-rutas), que es donde
// de verdad se sube el PDF/foto de cada documento. Antes esta vista leía
// parque_automotor (un import congelado con solo el NOMBRE de cada archivo,
// nunca el archivo real) -- se dejó de usar por completo.

// Documentos que se muestran como columna fija de la tabla (los que aplican
// a casi todos los vehículos). Certificación de amparo y licencia de
// tránsito no se muestran ahí porque muy pocos vehículos los tienen
// registrados todavía -- igual aparecen en la ficha de detalle si existen.
const PA_TIPOS_TABLA = ['SOAT', 'TECNOMECANICA', 'TARJETA_OPERACION', 'MANTENIMIENTO_PREVENTIVO'];

// Quien puede corregir un documento. Leer el parque automotor y cambiarle
// la fecha de vencimiento a un SOAT no son la misma responsabilidad, asi
// que esto pide 'agregar'/'editar' aparte de 'ver' -- y la base vuelve a
// comprobarlo en sus policies, porque un permiso que solo vive en el
// navegador no es un permiso.
function paPuede(accion) {
  if (window.APP_ROLE === 'admin') return true;
  const p = (window.APP_PERMISOS_MODULOS || {})['parque-automotor'];
  return !!(p && p[accion]);
}

function paPuedeEditarDocs() {
  return paPuede('editar') || paPuede('agregar');
}

// Los documentos viven en tablas del Portal de Documentos, no del ERP: si
// nadie corrio el SQL que le abre la puerta al ERP, lo que llega es un
// "permission denied" seco que no le dice nada a quien esta en pantalla.
function paMensajeError(err) {
  const codigo = String((err && err.code) || '');
  const texto = [err && err.message, err && err.hint, err && err.details]
    .filter(Boolean).join(' ') || String(err || '');
  if (codigo === '42501' || /permission denied|row-level security|violates row-level|Unauthorized/i.test(texto)) {
    return 'La base no deja guardar documentos de la flota todavia. Falta correr '
      + 'sql/flota_documentos_editar_2026-10-16.sql, o tu cuenta no tiene el permiso de editar en Parque automotor.';
  }
  if (/duplicate key|already exists|23505/i.test(texto)) {
    return 'Ese vehiculo ya tiene registrado ese documento. Abre el que ya existe y actualizalo.';
  }
  if (/Bucket not found|bucket/i.test(texto)) {
    return 'No se encontro el deposito de archivos de la flota (flota-documentos).';
  }
  return 'No se pudo guardar: ' + texto;
}

const PA_TIPO_LABELS = {
  SOAT: 'SOAT',
  TECNOMECANICA: 'Tecnomecánica',
  TARJETA_OPERACION: 'Tarjeta de operación',
  MANTENIMIENTO_PREVENTIVO: 'Mantenimiento preventivo',
  CERTIFICACION_AMPARO: 'Certificación de amparo',
  LICENCIA_TRANSITO: 'Licencia de tránsito',
};

// estado_vencimiento ya viene calculado desde flota_documentos_estado (SQL,
// mismo umbral de 30 días) -- acá solo se traduce a tag/texto para pintarlo.
// El tag muestra siempre la MISMA palabra corta (igual que el resto de tags
// de esta app: "Activo", "Pendiente", etc.) -- el detalle completo (fecha
// exacta, días) va aparte, no adentro del tag, para que la tabla se lea de
// un vistazo en vez de una frase larga por celda.
const PA_ESTADO_TAG = { VENCIDO: 'descartado', POR_VENCER: 'pendiente', VIGENTE: 'completo', SIN_FECHA: 'inactivo-tag' };
const PA_ESTADO_LABEL = { VENCIDO: 'Vencido', POR_VENCER: 'Por vencer', VIGENTE: 'Vigente', SIN_FECHA: 'Sin registrar' };
const PA_ESTADO_PESO = { VENCIDO: 3, POR_VENCER: 2, VIGENTE: 1, SIN_FECHA: 0 };

function paEscapeHtml(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function paVacio(v) {
  return v === null || v === undefined || String(v).trim() === '';
}

// fecha_vencimiento/fecha_ingreso/etc. llegan como "aaaa-mm-dd" (columna date
// de Postgres) -- se parsea por componentes (constructor de 3 argumentos,
// hora local) en vez de "new Date(string)", que en una zona horaria detrás
// de UTC (Colombia, UTC-5) puede correr la fecha un día hacia atrás si se
// interpreta como medianoche UTC. Mismo criterio que ya se usa en
// js/views/siniestros-transito.js.
function paParseFechaIso(valor) {
  if (!valor) return null;
  const m = String(valor).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const [, yyyy, mm, dd] = m;
  const d = new Date(Number(yyyy), Number(mm) - 1, Number(dd));
  return isNaN(d.getTime()) ? null : d;
}

function paFormatFecha(valor) {
  const d = paParseFechaIso(valor);
  return d ? d.toLocaleDateString('es-CO') : null;
}

function paTextoEstado(doc) {
  const fechaTexto = paFormatFecha(doc.fecha_vencimiento);
  if (doc.estado_vencimiento === 'SIN_FECHA' || !fechaTexto) return 'Sin fecha registrada';
  if (doc.estado_vencimiento === 'VIGENTE') return `Vigente hasta ${fechaTexto}`;
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  const fecha = paParseFechaIso(doc.fecha_vencimiento);
  const dias = Math.round((fecha.getTime() - hoy.getTime()) / 86400000);
  if (doc.estado_vencimiento === 'VENCIDO') return `Vencido hace ${Math.abs(dias)} día(s) — ${fechaTexto}`;
  return (dias === 0 ? 'Vence hoy' : `Vence en ${dias} día(s)`) + ` — ${fechaTexto}`;
}

function paCampoDetalle(label, valor, claseExtra) {
  const vacio = paVacio(valor);
  return `
    <div class="detalle-field ${claseExtra || ''}">
      <div class="detalle-field-label">${paEscapeHtml(label)}</div>
      <div class="detalle-field-value ${vacio ? 'pendiente' : ''}">${vacio ? 'Sin dato' : paEscapeHtml(valor)}</div>
    </div>
  `;
}

const PA_SECCIONES_FICHA = [
  { titulo: 'Identificación', campos: [
    ['marca', 'Marca'], ['modelo', 'Modelo'], ['clase', 'Clase'], ['motor', 'N.º de motor'], ['chasis', 'Chasis'],
  ] },
  { titulo: 'Ruta', campos: [
    ['ruta', 'Ruta'], ['nombre_ruta', 'Nombre de ruta'],
  ] },
  { titulo: 'Propietario y contrato', campos: [
    ['propietario_nit', 'NIT/identificación propietario'], ['propietario_nombre', 'Nombre del propietario'],
    ['contrato', 'N.º de contrato'],
  ] },
];

// ---- Auditoria y cambio de interno -----------------------------------------
// La historia la escribe un disparador en la base (ver
// sql/flota_auditoria_interno_2026-12-28.sql) sobre flota_vehiculos y
// flota_documentos, venga el cambio de donde venga. Aqui solo se lee y se
// traduce a algo que se entienda en pantalla.

// Mismo criterio que la base (kardex_flota_asignar_interno): "030" y "30" son
// el mismo interno. Si no se normalizara igual aca, la pantalla diria "nadie
// tiene ese interno" justo cuando la base va a desvincular a alguien.
function paNormInterno(valor) {
  const s = String(valor ?? '').trim();
  return /^\d+$/.test(s) ? String(parseInt(s, 10)) : s;
}

function paNormPlaca(valor) {
  return String(valor ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

const PA_AUDIT_CAMPOS = {
  placa: 'Placa', interno: 'Interno', vinculado: 'Vinculado', operante: 'Operante',
  marca: 'Marca', modelo: 'Modelo', clase: 'Clase', motor: 'N.º de motor', chasis: 'Chasis',
  ruta: 'Ruta', nombre_ruta: 'Nombre de ruta', propietario_nit: 'NIT propietario', propietario_nombre: 'Propietario',
  contrato: 'N.º de contrato', fecha_contrato: 'Fecha de contrato', fecha_ingreso: 'Fecha de ingreso', fecha_retiro: 'Fecha de retiro',
  tipo: 'Tipo de documento', fecha_vencimiento: 'Vencimiento', nombre_archivo_original: 'Nombre del archivo',
  subido_por_conductor: 'Lo subió el conductor', revisado: 'Revisado', rechazado: 'Rechazado',
  motivo_rechazo: 'Motivo del rechazo', rechazado_en: 'Rechazado el', created_at: 'Creado el',
};

function paAuditValor(campo, valor) {
  if (valor === null || valor === undefined || valor === '') return 'vacío';
  if (typeof valor === 'boolean') return valor ? 'Sí' : 'No';
  if (campo === 'tipo') return PA_TIPO_LABELS[valor] || String(valor);
  const s = String(valor);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return paFormatFecha(s) || s;
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const d = new Date(s);
    return isNaN(d.getTime()) ? s : d.toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' });
  }
  return s;
}

function paAuditTitulo(f) {
  const doc = PA_TIPO_LABELS[f.documento_tipo] || f.documento_tipo || 'Documento';
  if (f.tabla === 'flota_vehiculos') {
    if (f.accion === 'INSERT') return 'Vehículo registrado';
    if (f.accion === 'DELETE') return 'Vehículo borrado';
    return 'Datos del vehículo';
  }
  if (f.accion === 'INSERT') return `${doc}: registrado`;
  if (f.accion === 'DELETE') return `${doc}: borrado`;
  return doc;
}

// Lo que cambio, en renglones. La ruta interna del archivo en el deposito no
// se muestra (no le dice nada a nadie): lo que importa es que el archivo se
// adjunto o se reemplazo. En un registro o un borrado va un resumen, no la
// fila entera.
function paAuditLineas(f) {
  const c = f.cambios || {};
  if (f.accion === 'UPDATE') {
    const lineas = [];
    Object.keys(c).forEach((campo) => {
      const { antes, despues } = c[campo] || {};
      if (campo === 'storage_path') {
        lineas.push({ campo: 'Archivo', texto: !despues ? 'se quitó' : antes ? 'se reemplazó' : 'se adjuntó' });
        return;
      }
      if (campo === 'nombre_archivo_original' && c.storage_path) return;
      if (campo === 'placa' && f.tabla === 'flota_documentos') {
        lineas.push({ campo: 'Placa', texto: `se pasó de ${antes || 'vacío'} a ${despues || 'vacío'}` });
        return;
      }
      lineas.push({ campo: PA_AUDIT_CAMPOS[campo] || campo, antes: paAuditValor(campo, antes), despues: paAuditValor(campo, despues) });
    });
    return lineas;
  }
  const partes = [];
  if (f.tabla === 'flota_vehiculos') {
    if (!paVacio(c.interno)) partes.push(`interno ${c.interno}`);
    const descripcion = [c.clase, c.marca, c.modelo].filter((x) => !paVacio(x)).join(' ');
    if (descripcion) partes.push(descripcion);
    if (!paVacio(c.nombre_ruta) || !paVacio(c.ruta)) partes.push(`ruta ${c.nombre_ruta || c.ruta}`);
    partes.push(c.vinculado ? 'vinculado' : 'desvinculado');
  } else {
    if (c.fecha_vencimiento) partes.push(`vence ${paFormatFecha(c.fecha_vencimiento) || c.fecha_vencimiento}`);
    partes.push(c.storage_path ? 'con archivo' : 'sin archivo');
    if (c.subido_por_conductor) partes.push('lo subió el conductor');
  }
  return [{ texto: partes.join(' · ') }];
}

// Quien hizo el cambio. El Portal de Documentos y el enlace del conductor
// guardan a traves de funciones del servidor, con la llave del servidor. Desde
// el 2026-12-29 el Portal le dice a la base que coordinador fue (encabezado
// x-portal-usuario) y la base guarda su correo y su nombre
// (sql/flota_auditoria_portal_usuario_2026-12-29.sql). Lo de antes, y lo del
// enlace del conductor (que no tiene usuario), queda sin persona.
const PA_AUDIT_PORTAL_DESDE = '29/12/2026';
function paAuditQuien(f) {
  if (f.quien_rol === 'service_role') {
    const persona = f.quien_nombre || f.quien_email;
    if (persona) {
      return { texto: persona, sub: 'Portal de Documentos', nota: f.quien_nombre && f.quien_email ? f.quien_email : '' };
    }
    const conductor = f.tabla === 'flota_documentos' && f.accion === 'INSERT'
      && f.cambios && f.cambios.subido_por_conductor === true;
    if (conductor) return { texto: 'Enlace del conductor', sub: '', nota: 'Lo subió el conductor desde su enlace, que no tiene usuario.' };
    return {
      texto: 'Portal de Documentos',
      sub: '',
      nota: `Antes del ${PA_AUDIT_PORTAL_DESDE} el Portal no decía qué coordinador hacía el cambio.`,
    };
  }
  if (f.quien_email) return { texto: f.quien_email, sub: '', nota: '' };
  if (f.quien_rol === 'authenticated') return { texto: 'Sesión sin correo', sub: '', nota: '' };
  return { texto: 'Sistemas (SQL directo)', sub: '', nota: `Usuario de la base: ${f.quien_rol || 'sin dato'}` };
}

function paAuditFecha(iso) {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? String(iso || '') : d.toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' });
}

function paAuditTablaHtml(filas, { conPlaca = false, internoDe = null } = {}) {
  return `
    <div class="table-wrap">
      <table class="pa-audit-tabla">
        <thead><tr><th>Fecha</th>${conPlaca ? '<th>Placa</th>' : ''}<th>Qué pasó</th><th>Quién</th><th>Motivo</th></tr></thead>
        <tbody>
          ${filas.map((f) => {
            const quien = paAuditQuien(f);
            const lineas = paAuditLineas(f);
            const interno = internoDe ? internoDe(f.placa) : '';
            return `
            <tr>
              <td data-label="Fecha" class="pa-audit-fecha">${paEscapeHtml(paAuditFecha(f.creado_en))}</td>
              ${conPlaca ? `<td data-label="Placa">
                <button type="button" class="pa-audit-placa" data-placa="${paEscapeHtml(f.placa || '')}">${paEscapeHtml(f.placa || 'sin placa')}</button>
                ${interno ? `<div class="pa-vehiculo-sub muted">Interno ${paEscapeHtml(interno)}</div>` : ''}
              </td>` : ''}
              <td data-label="Qué pasó">
                <div class="pa-audit-que">
                  ${f.operacion ? '<span class="tag activo">Cambio de interno</span>' : ''}
                  <strong>${paEscapeHtml(paAuditTitulo(f))}</strong>
                </div>
                ${lineas.length ? `<ul class="pa-audit-cambios">${lineas.map((l) => `
                  <li>${l.campo ? `<span class="pa-audit-campo">${paEscapeHtml(l.campo)}:</span> ` : ''}${l.texto !== undefined
                    ? paEscapeHtml(l.texto)
                    : `<span class="pa-audit-antes">${paEscapeHtml(l.antes)}</span> → ${paEscapeHtml(l.despues)}`}</li>`).join('')}
                </ul>` : ''}
              </td>
              <td data-label="Quién" class="pa-audit-quien"${quien.nota ? ` title="${paEscapeHtml(quien.nota)}"` : ''}>${paEscapeHtml(quien.texto)}${quien.sub ? `<div class="pa-vehiculo-sub muted">${paEscapeHtml(quien.sub)}</div>` : ''}</td>
              <td data-label="Motivo">${f.motivo ? paEscapeHtml(f.motivo) : '<span class="muted">—</span>'}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>`;
}

function paMensajeErrorAuditoria(err) {
  const texto = [err && err.code, err && err.message, err && err.details].filter(Boolean).join(' ') || String(err || '');
  if (/PGRST205|42P01|does not exist|not find/i.test(texto)) {
    return 'La auditoría todavía no está activa en la base: falta correr sql/flota_auditoria_interno_2026-12-28.sql.';
  }
  return 'No se pudo leer el historial: ' + ((err && err.message) || texto);
}

function paMensajeErrorInterno(err) {
  const codigo = String((err && err.code) || '');
  const texto = [err && err.message, err && err.details, err && err.hint].filter(Boolean).join(' ') || String(err || '');
  if (/PGRST202|Could not find the function|does not exist/i.test(codigo + ' ' + texto)) {
    return 'La base todavía no tiene el cambio de interno: falta correr sql/flota_auditoria_interno_2026-12-28.sql.';
  }
  if (codigo === '42501' || /permission denied/i.test(texto)) {
    return 'Tu cuenta no tiene permiso para cambiar internos. Hace falta el permiso de editar en Parque automotor.';
  }
  // Los demas los escribe la base para que se lean en pantalla (placa mal
  // escrita, falta el motivo, la placa ya tiene ese interno...).
  if (codigo === '22023' || codigo === 'P0002') return err.message;
  return 'No se pudo cambiar el interno: ' + texto;
}

// Las fechas van al Excel como número de serie (no como texto) para que allá
// se puedan ordenar y filtrar como fecha de verdad. El cálculo es manual y no
// con new Date(...): construir la fecha desde el ISO y restar la época de
// Excel arrastra el desfase de zona horaria y deja "6/9 23:59" en vez de 7/9.
// Mismo criterio y mismo motivo que en js/views/empleados.js.
function paFechaCeldaExcel(iso) {
  if (!iso) return '';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '';
  const [, y, mes, d] = m.map(Number);
  return Math.round((Date.UTC(y, mes - 1, d) - Date.UTC(1899, 11, 30)) / 86400000);
}

// Días que faltan (o que ya pasaron, en negativo) para un vencimiento. La
// tabla muestra esto como frase; en el Excel va como número para poder
// ordenar por "lo más vencido" o filtrar "menos de 15 días".
function paDiasParaVencer(iso) {
  const fecha = paParseFechaIso(iso);
  if (!fecha) return '';
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  return Math.round((fecha.getTime() - hoy.getTime()) / 86400000);
}

// Hoja "Vehículos": TODAS las columnas de flota_vehiculos. La tabla en
// pantalla solo muestra placa/interno/clase/ruta y cuatro documentos; el
// resto (motor, chasis, propietario, contrato) vivía únicamente dentro de la
// ficha, de a un vehículo por vez -- que es justo lo que hacía imposible
// cruzar el parque completo en una hoja de cálculo.
const PA_COLUMNAS_VEHICULO = [
  { label: 'Placa', get: (v) => v.raw.placa || '' },
  { label: 'Interno', get: (v) => v.raw.interno || '' },
  { label: 'Vinculado', get: (v) => (v.raw.vinculado ? 'Sí' : 'No') },
  { label: 'Operante', get: (v) => (v.raw.operante ? 'Sí' : 'No') },
  { label: 'Estado de documentos', get: (v) => PA_ESTADO_LABEL[v.peorEstado] || v.peorEstado },
  { label: 'Marca', get: (v) => v.raw.marca || '' },
  { label: 'Modelo', get: (v) => v.raw.modelo || '' },
  { label: 'Clase', get: (v) => v.raw.clase || '' },
  { label: 'N.º de motor', get: (v) => v.raw.motor || '' },
  { label: 'Chasis', get: (v) => v.raw.chasis || '' },
  { label: 'Ruta', get: (v) => v.raw.ruta || '' },
  { label: 'Nombre de ruta', get: (v) => v.raw.nombre_ruta || '' },
  { label: 'NIT propietario', get: (v) => v.raw.propietario_nit || '' },
  { label: 'Propietario', get: (v) => v.raw.propietario_nombre || '' },
  { label: 'N.º de contrato', get: (v) => v.raw.contrato || '' },
  { label: 'Fecha de contrato', get: (v) => paFechaCeldaExcel(v.raw.fecha_contrato), fecha: true },
  { label: 'Fecha de ingreso', get: (v) => paFechaCeldaExcel(v.raw.fecha_ingreso), fecha: true },
  { label: 'Fecha de retiro', get: (v) => paFechaCeldaExcel(v.raw.fecha_retiro), fecha: true },
];

// Los 6 tipos del enum, no los 4 de la tabla: certificación de amparo y
// licencia de tránsito los tiene poco más de la mitad de la flota, y saber
// exactamente a quién le faltan es media razón para bajar el archivo.
const PA_TIPOS_EXPORT = Object.keys(PA_TIPO_LABELS);

// La guia "Ver como funciona" (js/guia.js). Si se le cambia algo de fondo,
// subir el numero: asi les vuelve a salir sola a quienes ya la vieron.
const PA_GUIA_ID = 'parque-automotor-v1';

Router.register('parque-automotor', {
  title: 'Parque automotor',

  async onEnter() {
    if (!this._bound) {
      document.getElementById('pa-search').addEventListener('input', () => this._aplicarFiltro());
      document.getElementById('pa-filtro-estado-doc').addEventListener('change', () => this._aplicarFiltro());
      document.getElementById('pa-filtro-tipo-doc').addEventListener('change', () => this._aplicarFiltro());
      document.getElementById('pa-filtro-ruta').addEventListener('change', () => this._aplicarFiltro());
      document.getElementById('pa-mostrar-desvinculados').addEventListener('change', () => this._aplicarFiltro());
      document.getElementById('pa-export-btn').addEventListener('click', () => this._exportExcel());
      document.getElementById('pa-historial-btn').addEventListener('click', () => this._verHistorial());
      document.getElementById('pa-guia-btn').addEventListener('click', () => this._iniciarGuia());
      document.getElementById('pa-tbody').addEventListener('click', (e) => {
        const btnFicha = e.target.closest('.pa-ver-ficha');
        if (btnFicha) { this._verDetalle(this._filasRenderizadas[Number(btnFicha.dataset.idx)]); return; }
        const btnDoc = e.target.closest('.pa-ver-doc');
        if (btnDoc) this._abrirDocumento(btnDoc);
      });
      document.getElementById('modal-body').addEventListener('click', (e) => {
        const btnDoc = e.target.closest('.pa-ver-doc');
        if (btnDoc) { this._abrirDocumento(btnDoc); return; }
        const btnEditar = e.target.closest('.pa-editar-doc');
        if (btnEditar) { this._abrirFormDocumento(btnEditar.dataset.tipo); return; }
        const btnInterno = e.target.closest('.pa-interno-abrir');
        if (btnInterno) { this._abrirFormInterno(btnInterno.dataset.modo); return; }
        // Desde el historial general se salta a la ficha del vehiculo. Uno
        // que ya se borro de la flota no tiene ficha que abrir.
        const btnPlaca = e.target.closest('.pa-audit-placa');
        if (btnPlaca) {
          const v = (this._vehiculos || []).find((x) => x.placa === btnPlaca.dataset.placa);
          if (v) this._verDetalle(v);
          else alert('Ese vehículo ya no está en la flota: solo queda su historia.');
        }
      });
      this._bound = true;
    }

    const [vehiculos, documentos] = await Promise.all([
      DB.getFlotaVehiculos(),
      DB.getFlotaDocumentosEstado(),
    ]);

    const docsPorPlaca = new Map();
    documentos.forEach((d) => {
      if (!docsPorPlaca.has(d.placa)) docsPorPlaca.set(d.placa, []);
      docsPorPlaca.get(d.placa).push(d);
    });

    this._vehiculos = vehiculos
      .map((v) => {
        const docs = (docsPorPlaca.get(v.placa) || []).map((d) => ({
          id: d.id,
          tipo: d.tipo,
          label: PA_TIPO_LABELS[d.tipo] || d.tipo,
          estado: d.estado_vencimiento,
          tag: PA_ESTADO_TAG[d.estado_vencimiento] || 'inactivo-tag',
          corto: PA_ESTADO_LABEL[d.estado_vencimiento] || d.estado_vencimiento,
          peso: PA_ESTADO_PESO[d.estado_vencimiento] ?? 0,
          texto: paTextoEstado(d),
          fechaTexto: paFormatFecha(d.fecha_vencimiento),
          storagePath: d.storage_path,
          nombreArchivo: d.nombre_archivo_original,
          // Solo los usa el Excel: en pantalla no se muestran, pero son
          // justo lo que contabilidad/operaciones pide cuando audita quién
          // cargó un documento y si alguien ya lo revisó.
          fechaIso: d.fecha_vencimiento,
          subidoPorConductor: !!d.subido_por_conductor,
          revisado: !!d.revisado,
          cargadoAt: d.created_at,
        }));
        const docsTabla = PA_TIPOS_TABLA.map((tipo) =>
          docs.find((d) => d.tipo === tipo) || { tipo, label: PA_TIPO_LABELS[tipo], estado: 'SIN_FECHA', tag: 'inactivo-tag', corto: 'Sin registrar', peso: 0, texto: 'Sin registrar en el Portal de Documentos', fechaTexto: null, storagePath: null }
        );
        const peorEstado = docsTabla.reduce((peor, d) => (d.peso > peor.peso ? d : peor), { peso: -1, estado: 'SIN_FECHA' });
        return {
          placa: v.placa,
          interno: v.interno || '—',
          clase: v.clase || '—',
          ruta: v.nombre_ruta || v.ruta || null,
          vinculado: !!v.vinculado,
          operante: !!v.operante,
          docsTabla,
          docsTodos: docs,
          tieneVencido: docsTabla.some((d) => d.estado === 'VENCIDO'),
          tienePorVencer: docsTabla.some((d) => d.estado === 'POR_VENCER'),
          peorEstado: peorEstado.estado,
          raw: v,
        };
      })
      .sort((a, b) => {
        if (a.vinculado !== b.vinculado) return a.vinculado ? -1 : 1;
        const orden = { VENCIDO: 0, POR_VENCER: 1, VIGENTE: 2, SIN_FECHA: 3 };
        return (orden[a.peorEstado] ?? 9) - (orden[b.peorEstado] ?? 9);
      });

    this._llenarFiltroRuta(this._vehiculos);
    this._render();
    this._aplicarFiltro();

    // La primera vez que entra alguien que puede cambiar la flota, la guia
    // arranca sola: una vez por cuenta y navegador (si la termina o la
    // salta, no vuelve; queda el boton "Ver como funciona").
    if (paPuede('editar') && typeof Guia !== 'undefined' && !Guia.vista(PA_GUIA_ID) && !this._guiaAuto) {
      this._guiaAuto = true;
      setTimeout(() => {
        const enPantalla = Router.current === 'parque-automotor'
          && document.getElementById('modal-backdrop').classList.contains('hidden');
        if (enPantalla && !Guia.activa()) this._iniciarGuia();
      }, 400);
    }
  },

  async _abrirDocumento(btn) {
    const path = btn.dataset.path;
    const textoOriginal = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Abriendo…';
    try {
      const url = await DB.getUrlDocumentoFlota(path);
      window.open(url, '_blank', 'noopener');
    } catch (err) {
      alert('No se pudo abrir el documento: ' + err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = textoOriginal;
    }
  },

  _render() {
    const vinculados = this._vehiculos.filter((v) => v.vinculado);
    document.getElementById('pa-kpi-vinculados').textContent = vinculados.length;
    document.getElementById('pa-kpi-vencidos').textContent = vinculados.filter((v) => v.tieneVencido).length;
    document.getElementById('pa-kpi-por-vencer').textContent = vinculados.filter((v) => !v.tieneVencido && v.tienePorVencer).length;
  },

  // Ruta se llena con los valores que realmente existen en los datos (no
  // una lista fija), mismo patrón que el filtro de cargo de Empleados.
  _llenarFiltroRuta(vehiculos) {
    const sel = document.getElementById('pa-filtro-ruta');
    const actual = sel.value;
    const opciones = [...new Set(vehiculos.map((v) => v.ruta).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
    sel.innerHTML = `<option value="">${sel.dataset.todos}</option>` + opciones.map((v) => `<option value="${v}">${paEscapeHtml(v)}</option>`).join('');
    if (opciones.includes(actual)) sel.value = actual;
  },

  // Estado de UN tipo de documento en un vehiculo. Si el Portal no tiene ese
  // documento registrado para esa placa, cuenta como SIN_FECHA: para quien
  // filtra, "no lo tiene" y "lo tiene sin fecha" son el mismo problema --
  // falta el dato.
  _estadoDeTipo(v, tipo) {
    const d = v.docsTodos.find((x) => x.tipo === tipo);
    return d ? d.estado : 'SIN_FECHA';
  },

  _aplicarFiltro() {
    const q = document.getElementById('pa-search').value.trim().toLowerCase();
    const estadoDoc = document.getElementById('pa-filtro-estado-doc').value;
    const tipoDoc = document.getElementById('pa-filtro-tipo-doc').value;
    const ruta = document.getElementById('pa-filtro-ruta').value;
    const mostrarDesvinculados = document.getElementById('pa-mostrar-desvinculados').checked;

    // Con un tipo elegido, "vencido" ya no es "alguno de los cuatro": es ese
    // documento y solo ese. Se cambia el texto de la opcion para que la
    // pantalla no siga diciendo "algún" cuando ya no aplica.
    const opcionVencido = document.querySelector('#pa-filtro-estado-doc option[value="vencido"]');
    if (opcionVencido) opcionVencido.textContent = tipoDoc ? 'Vencido' : 'Con algún vencido';

    let filtrados = this._vehiculos;
    if (!mostrarDesvinculados) filtrados = filtrados.filter((v) => v.vinculado);

    if (tipoDoc) {
      if (estadoDoc === 'vencido') filtrados = filtrados.filter((v) => this._estadoDeTipo(v, tipoDoc) === 'VENCIDO');
      else if (estadoDoc === 'por_vencer') filtrados = filtrados.filter((v) => this._estadoDeTipo(v, tipoDoc) === 'POR_VENCER');
      else if (estadoDoc === 'al_dia') filtrados = filtrados.filter((v) => this._estadoDeTipo(v, tipoDoc) === 'VIGENTE');
      else if (estadoDoc === 'sin_registrar') filtrados = filtrados.filter((v) => this._estadoDeTipo(v, tipoDoc) === 'SIN_FECHA');
    } else if (estadoDoc === 'vencido') filtrados = filtrados.filter((v) => v.tieneVencido);
    else if (estadoDoc === 'por_vencer') filtrados = filtrados.filter((v) => !v.tieneVencido && v.tienePorVencer);
    else if (estadoDoc === 'al_dia') {
      // Sin tipo elegido, "al dia" exige que los cuatro esten vigentes. Antes
      // bastaba con no tener ninguno vencido ni por vencer, asi que un
      // vehiculo al que le faltara el dato entero salia como si estuviera al
      // dia -- justo el que hay que revisar.
      filtrados = filtrados.filter((v) => v.docsTabla.every((d) => d.estado === 'VIGENTE'));
    } else if (estadoDoc === 'sin_registrar') {
      filtrados = filtrados.filter((v) => v.docsTabla.some((d) => d.estado === 'SIN_FECHA'));
    }

    if (ruta) filtrados = filtrados.filter((v) => v.ruta === ruta);
    if (q) {
      filtrados = filtrados.filter((v) =>
        v.placa.toLowerCase().includes(q) || v.interno.toLowerCase().includes(q)
      );
    }

    document.getElementById('pa-contador').textContent = filtrados.length === this._vehiculos.length
      ? `${this._vehiculos.length} vehículo(s)`
      : `Mostrando ${filtrados.length} de ${this._vehiculos.length} vehículo(s)`;
    this._renderTabla(filtrados);
  },

  // Celda de un documento: tag corto (una palabra, mismo criterio que el
  // resto de tags de la app) + fecha en chico aparte + un botón-ícono "ver"
  // solo si ya existe el archivo real -- así la tabla se lee de un vistazo
  // en vez de una frase larga por celda. El detalle completo (días exactos)
  // queda en el title (tooltip) para quien lo necesite.
  _tagDocumentoHtml(d, conEditar = false) {
    const boton = d.storagePath
      ? `<button type="button" class="pa-doc-link pa-ver-doc" data-path="${paEscapeHtml(d.storagePath)}" title="Ver documento" aria-label="Ver documento de ${paEscapeHtml(d.label)}">
          <svg viewBox="0 0 20 20" fill="none" width="14" height="14"><path d="M1.5 10S4.5 4.5 10 4.5 18.5 10 18.5 10 15.5 15.5 10 15.5 1.5 10 1.5 10z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><circle cx="10" cy="10" r="2.3" stroke="currentColor" stroke-width="1.6"/></svg>
        </button>`
      : '';
    // En la ficha (no en la tabla) se puede corregir el documento: ahi es
    // donde se esta mirando un vehiculo en concreto.
    const editar = conEditar && paPuedeEditarDocs()
      ? `<button type="button" class="pa-doc-link pa-editar-doc" data-tipo="${paEscapeHtml(d.tipo)}"
           title="${d.storagePath || d.fechaTexto ? 'Actualizar este documento' : 'Registrar este documento'}">
          <svg viewBox="0 0 20 20" fill="none" width="14" height="14"><path d="M13.6 3.9l2.5 2.5M4 16l.5-3 8-8 2.5 2.5-8 8-3 .5z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>
        </button>`
      : '';
    return `
      <div class="pa-doc-cell">
        <span class="tag ${d.tag}" title="${paEscapeHtml(d.texto)}">${paEscapeHtml(d.corto)}</span>
        ${d.fechaTexto ? `<span class="pa-doc-fecha">${paEscapeHtml(d.fechaTexto)}</span>` : ''}
        ${boton}
        ${editar}
      </div>
    `;
  },

  // Columnas de documento que toca pintar: las cuatro de siempre, o solo la
  // del tipo elegido. Asi el filtro por "certificacion de amparo" no deja al
  // usuario viendo cuatro columnas que no son la que pregunto.
  _tiposVisibles() {
    const tipo = document.getElementById('pa-filtro-tipo-doc').value;
    return tipo ? [tipo] : PA_TIPOS_TABLA;
  },

  _renderTabla(vehiculos) {
    const tbody = document.getElementById('pa-tbody');
    const tipos = this._tiposVisibles();
    this._filasRenderizadas = vehiculos;

    const encabezado = document.getElementById('pa-thead-row');
    if (encabezado) {
      encabezado.innerHTML = '<th>Vehículo</th><th>Estado</th>'
        + tipos.map((t) => `<th>${paEscapeHtml(PA_TIPO_LABELS[t] || t)}</th>`).join('')
        + '<th></th>';
    }

    if (!vehiculos.length) {
      tbody.innerHTML = `<tr><td colspan="${tipos.length + 3}" class="empty-note">Sin resultados con estos filtros.</td></tr>`;
      return;
    }
    tbody.innerHTML = vehiculos.map((v, i) => `
      <tr>
        <td data-label="Vehículo">
          <div class="pa-vehiculo-placa">${paEscapeHtml(v.placa)}</div>
          <div class="pa-vehiculo-sub muted">Interno ${paEscapeHtml(v.interno)} · ${paEscapeHtml(v.clase)}</div>
        </td>
        <td data-label="Estado">
          <span class="tag ${v.vinculado ? 'activo' : 'inactivo-tag'}">${v.vinculado ? 'Vinculado' : 'Desvinculado'}</span>
          ${!v.operante ? '<div style="margin-top:0.3rem"><span class="tag pendiente">No operante</span></div>' : ''}
        </td>
        ${tipos.map((t) => {
          const d = v.docsTodos.find((x) => x.tipo === t)
            || { tipo: t, label: PA_TIPO_LABELS[t], estado: 'SIN_FECHA', tag: 'inactivo-tag',
                 corto: 'Sin registrar', texto: 'Sin registrar en el Portal de Documentos',
                 fechaTexto: null, storagePath: null };
          return `<td data-label="${paEscapeHtml(d.label)}">${this._tagDocumentoHtml(d)}</td>`;
        }).join('')}
        <td data-label="Ficha"><button type="button" class="btn-secondary pa-ver-ficha" data-idx="${i}">Ver ficha</button></td>
      </tr>
    `).join('');
  },

  // Baja lo que el usuario está viendo (los mismos filtros de la pantalla),
  // no siempre la flota entera: si filtró "con algún vencido" y le bajara
  // igual los 135 vehículos, el archivo no respondería a lo que pidió.
  // Mismo criterio que el export de Empleados.
  async _exportExcel() {
    const btn = document.getElementById('pa-export-btn');
    const vehiculos = this._filasRenderizadas || [];
    if (!vehiculos.length) {
      alert('No hay vehículos para exportar con estos filtros.');
      return;
    }
    btn.disabled = true;
    Loading.show('Preparando Excel…');
    try {
      this._buildExcel(vehiculos);
    } catch (err) {
      alert('No se pudo generar el Excel: ' + err.message);
    } finally {
      btn.disabled = false;
      Loading.hide();
    }
  },

  // Dos hojas, porque son dos preguntas distintas:
  //  - "Vehículos": una fila por bus, con toda su ficha y el estado de cada
  //    uno de los 6 documentos al lado. Sirve para cruzar el parque.
  //  - "Documentos": una fila por documento. Sirve para ordenar por días
  //    vencidos o filtrar por tipo sin pelear con columnas repetidas.
  _buildExcel(vehiculos) {
    const libro = XLSX.utils.book_new();
    const fechaArchivo = new Date().toISOString().slice(0, 10);

    // ---------- Hoja 1: un renglón por vehículo ----------
    const colsDoc = [];
    PA_TIPOS_EXPORT.forEach((tipo) => {
      const label = PA_TIPO_LABELS[tipo];
      colsDoc.push({ label: `${label} — estado`, tipo, campo: 'estado' });
      colsDoc.push({ label: `${label} — vence`, tipo, campo: 'vence', fecha: true });
      colsDoc.push({ label: `${label} — días`, tipo, campo: 'dias' });
      colsDoc.push({ label: `${label} — archivo`, tipo, campo: 'archivo' });
    });

    const headerV = [...PA_COLUMNAS_VEHICULO.map((c) => c.label), ...colsDoc.map((c) => c.label)];
    const fechasV = new Set([
      ...PA_COLUMNAS_VEHICULO.filter((c) => c.fecha).map((c) => c.label),
      ...colsDoc.filter((c) => c.fecha).map((c) => c.label),
    ]);

    const filasV = vehiculos.map((v) => {
      const fila = {};
      PA_COLUMNAS_VEHICULO.forEach((c) => { fila[c.label] = c.get(v); });
      colsDoc.forEach((c) => {
        const d = v.docsTodos.find((x) => x.tipo === c.tipo);
        if (!d) {
          // Sin fila en el Portal de Documentos: no es lo mismo que "sin
          // fecha". Se dice explícitamente en vez de dejar la celda vacía,
          // que se leería como un dato que se perdió al exportar.
          fila[c.label] = c.campo === 'estado' ? 'No registrado' : '';
          return;
        }
        if (c.campo === 'estado') fila[c.label] = PA_ESTADO_LABEL[d.estado] || d.estado;
        else if (c.campo === 'vence') fila[c.label] = paFechaCeldaExcel(d.fechaIso);
        else if (c.campo === 'dias') fila[c.label] = d.fechaIso ? paDiasParaVencer(d.fechaIso) : '';
        else fila[c.label] = d.storagePath ? 'Sí' : 'No';
      });
      return fila;
    });

    XLSX.utils.book_append_sheet(libro, this._hoja(filasV, headerV, fechasV), 'Vehículos');

    // ---------- Hoja 2: un renglón por documento ----------
    const headerD = ['Placa', 'Interno', 'Vinculado', 'Ruta', 'Documento', 'Estado',
      'Vence', 'Días', 'Archivo cargado', 'Nombre del archivo',
      'Lo subió el conductor', 'Revisado', 'Fecha de carga'];
    const fechasD = new Set(['Vence', 'Fecha de carga']);

    const filasD = [];
    vehiculos.forEach((v) => {
      PA_TIPOS_EXPORT.forEach((tipo) => {
        const d = v.docsTodos.find((x) => x.tipo === tipo);
        filasD.push({
          'Placa': v.raw.placa || '',
          'Interno': v.raw.interno || '',
          'Vinculado': v.raw.vinculado ? 'Sí' : 'No',
          'Ruta': v.raw.nombre_ruta || v.raw.ruta || '',
          'Documento': PA_TIPO_LABELS[tipo],
          'Estado': d ? (PA_ESTADO_LABEL[d.estado] || d.estado) : 'No registrado',
          'Vence': d ? paFechaCeldaExcel(d.fechaIso) : '',
          'Días': d && d.fechaIso ? paDiasParaVencer(d.fechaIso) : '',
          'Archivo cargado': d && d.storagePath ? 'Sí' : 'No',
          'Nombre del archivo': (d && d.nombreArchivo) || '',
          'Lo subió el conductor': d ? (d.subidoPorConductor ? 'Sí' : 'No') : '',
          'Revisado': d ? (d.revisado ? 'Sí' : 'No') : '',
          'Fecha de carga': d && d.cargadoAt ? paFechaCeldaExcel(String(d.cargadoAt).slice(0, 10)) : '',
        });
      });
    });

    XLSX.utils.book_append_sheet(libro, this._hoja(filasD, headerD, fechasD), 'Documentos');

    XLSX.writeFile(libro, `parque-automotor-combuses-${fechaArchivo}.xlsx`);
  },

  // Arma una hoja con el formato de fecha aplicado a las columnas que lo
  // llevan (si no, el número de serie se ve como 46000 y nadie entiende qué
  // es) y un ancho de columna proporcional al título.
  _hoja(filas, header, columnasFecha) {
    const hoja = XLSX.utils.json_to_sheet(filas, { header });
    const rango = XLSX.utils.decode_range(hoja['!ref']);
    for (let col = rango.s.c; col <= rango.e.c; col++) {
      if (!columnasFecha.has(header[col])) continue;
      for (let row = rango.s.r + 1; row <= rango.e.r; row++) {
        const celda = hoja[XLSX.utils.encode_cell({ r: row, c: col })];
        if (celda && celda.t === 'n') celda.z = 'd/m/yyyy';
      }
    }
    hoja['!cols'] = header.map((h) => ({ wch: Math.min(Math.max(h.length + 2, 10), 34) }));
    // Sin congelar el encabezado: se probó con '!freeze' y la edición
    // comunitaria de SheetJS lo ignora al escribir (se verificó abriendo el
    // .xlsx generado con openpyxl -- freeze_panes llega en None). Quien lo
    // necesite lo fija en Excel con Vista > Inmovilizar.
    return hoja;
  },

  _verDetalle(v) {
    const f = v.raw;
    const seccionesHtml = PA_SECCIONES_FICHA.map((s) => `
      <div class="detalle-card">
        <div class="detalle-card-header"><h4 class="detalle-card-title">${paEscapeHtml(s.titulo)}</h4></div>
        <div class="detalle-grid">${s.campos.map(([campo, label]) => paCampoDetalle(label, f[campo])).join('')}</div>
      </div>
    `).join('');

    const vigenciaHtml = `
      <div class="detalle-card">
        <div class="detalle-card-header"><h4 class="detalle-card-title">Vigencia en la flota</h4></div>
        <div class="detalle-grid">
          ${paCampoDetalle('Fecha de ingreso', paFormatFecha(f.fecha_ingreso))}
          ${paCampoDetalle('Fecha de retiro', paFormatFecha(f.fecha_retiro))}
          ${paCampoDetalle('Fecha de contrato', paFormatFecha(f.fecha_contrato))}
        </div>
      </div>
    `;

    const documentosHtml = `
      <div class="detalle-card" id="pa-docs-card">
        <div class="detalle-card-header"><h4 class="detalle-card-title">Documentos</h4></div>
        <div class="detalle-grid">
          ${Object.keys(PA_TIPO_LABELS).map((tipo) => {
            // Tambien los que faltan: un documento que no se ve en ninguna
            // parte no se puede registrar.
            const d = v.docsTodos.find((x) => x.tipo === tipo) || {
              id: null, tipo, label: PA_TIPO_LABELS[tipo], estado: 'SIN_FECHA',
              tag: 'inactivo-tag', corto: 'Sin registrar', peso: 0,
              texto: 'Sin registrar en el Portal de Documentos',
              fechaTexto: null, fechaIso: null, storagePath: null,
            };
            return `
            <div class="detalle-field">
              <div class="detalle-field-label">${paEscapeHtml(d.label)}</div>
              <div class="detalle-field-value">${this._tagDocumentoHtml(d, true)}</div>
            </div>`;
          }).join('')}
        </div>
        <div id="pa-doc-form"></div>
      </div>
    `;

    document.getElementById('modal-body').innerHTML = `
      <div class="detalle-header">
        <div class="detalle-header-info">
          <div class="detalle-nombre">${paEscapeHtml(v.placa)} <span class="muted" style="font-weight:500">· Interno ${paEscapeHtml(v.interno)}</span></div>
          <div class="detalle-sub">${paEscapeHtml(v.clase)}</div>
        </div>
        <div class="detalle-tags">
          <span class="tag ${v.vinculado ? 'activo' : 'inactivo-tag'}">${v.vinculado ? 'Vinculado' : 'Desvinculado'}</span>
          <span class="tag ${v.operante ? 'completo' : 'pendiente'}">${v.operante ? 'Operante' : 'No operante'}</span>
        </div>
      </div>
      ${this._internoCardHtml(v)}
      ${seccionesHtml}
      ${vigenciaHtml}
      ${documentosHtml}
      <div class="detalle-card" id="pa-historial-card">
        <div class="detalle-card-header"><h4 class="detalle-card-title">Historial de cambios</h4></div>
        <div id="pa-historial-ficha"><p class="empty-note">Cargando el historial…</p></div>
      </div>
    `;
    document.getElementById('modal-box').classList.add('modal-wide');
    document.getElementById('modal-backdrop').classList.remove('hidden');
    this._vehiculoAbierto = v;
    this._cargarHistorialFicha(v.placa);
  },

  async _cargarHistorialFicha(placa) {
    const caja = document.getElementById('pa-historial-ficha');
    if (!caja) return;
    try {
      const filas = await DB.getAuditoriaFlota({ placa, limite: 200 });
      // Si mientras tanto se abrio otra ficha (o la misma, recargada), esta
      // caja ya no esta en pantalla y la otra carga se encarga.
      if (!caja.isConnected) return;
      caja.innerHTML = filas.length
        ? paAuditTablaHtml(filas)
        : '<p class="empty-note">Sin cambios registrados desde que se activó la auditoría.</p>';
    } catch (err) {
      if (caja.isConnected) caja.innerHTML = `<p class="form-msg error">${paEscapeHtml(paMensajeErrorAuditoria(err))}</p>`;
    }
  },

  // ---- Historial de toda la flota -----------------------------------------

  async _verHistorial() {
    this._vehiculoAbierto = null;
    document.getElementById('modal-body').innerHTML = `
      <div class="detalle-header">
        <div class="detalle-header-info">
          <div class="detalle-nombre">Historial de cambios</div>
          <div class="detalle-sub">Vehículos y documentos de la flota, se hayan cambiado desde el ERP o desde el Portal de Documentos.</div>
        </div>
      </div>
      <div class="toolbar">
        <div class="search-input">
          <svg viewBox="0 0 20 20" fill="none"><circle cx="9" cy="9" r="6" stroke="currentColor" stroke-width="1.6"/><path d="M17 17l-3.5-3.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
          <input type="search" id="pa-hist-q" placeholder="Placa, interno, persona o motivo…" />
        </div>
        <label class="filtro-inline">
          Mostrar
          <select id="pa-hist-tipo">
            <option value="">Todos los cambios</option>
            <option value="internos">Interno y vinculación</option>
            <option value="vehiculos">Datos de vehículos</option>
            <option value="documentos">Documentos</option>
          </select>
        </label>
        <span class="muted" id="pa-hist-contador"></span>
      </div>
      <div id="pa-hist-tabla"><p class="empty-note">Cargando el historial…</p></div>
      <p class="empty-note">La historia empieza el día en que se activó la auditoría: lo anterior no quedó guardado en ninguna parte.
        Desde el ${PA_AUDIT_PORTAL_DESDE}, lo que se hace en el Portal de Documentos dice qué coordinador lo hizo; lo de antes aparece solo como «Portal de Documentos».</p>
    `;
    document.getElementById('modal-box').classList.add('modal-wide');
    document.getElementById('modal-backdrop').classList.remove('hidden');

    const caja = document.getElementById('pa-hist-tabla');
    try {
      const filas = await DB.getAuditoriaFlota({ limite: 500 });
      if (!caja.isConnected) return;
      const internoDe = (placa) => {
        const v = (this._vehiculos || []).find((x) => x.placa === placa);
        return v && v.raw.interno ? String(v.raw.interno) : '';
      };
      this._histInternoDe = internoDe;
      this._histLimite = 500;
      // El texto de busqueda se arma una vez: incluye el interno de HOY de
      // cada placa, porque es por donde la mayoria busca un bus.
      this._histFilas = filas.map((f) => ({
        f,
        texto: [
          f.placa, internoDe(f.placa), paAuditTitulo(f), paAuditQuien(f).texto, paAuditQuien(f).sub, f.quien_email, f.motivo,
          ...paAuditLineas(f).map((l) => [l.campo, l.texto, l.antes, l.despues].filter(Boolean).join(' ')),
        ].filter(Boolean).join(' ').toLowerCase(),
      }));
      document.getElementById('pa-hist-q').addEventListener('input', () => this._pintarHistorial());
      document.getElementById('pa-hist-tipo').addEventListener('change', () => this._pintarHistorial());
      this._pintarHistorial();
    } catch (err) {
      if (caja.isConnected) caja.innerHTML = `<p class="form-msg error">${paEscapeHtml(paMensajeErrorAuditoria(err))}</p>`;
    }
  },

  _pintarHistorial() {
    const caja = document.getElementById('pa-hist-tabla');
    if (!caja) return;
    const q = document.getElementById('pa-hist-q').value.trim().toLowerCase();
    const tipo = document.getElementById('pa-hist-tipo').value;
    const todas = this._histFilas || [];
    const esInterno = (f) => !!f.operacion
      || (f.tabla === 'flota_vehiculos' && f.accion === 'UPDATE'
          && ['interno', 'vinculado', 'operante'].some((c) => f.cambios && c in f.cambios));
    const filtradas = todas.filter(({ f, texto }) => {
      if (tipo === 'internos' && !esInterno(f)) return false;
      if (tipo === 'vehiculos' && f.tabla !== 'flota_vehiculos') return false;
      if (tipo === 'documentos' && f.tabla !== 'flota_documentos') return false;
      return !q || texto.includes(q);
    });
    const tope = todas.length >= this._histLimite ? ` (los últimos ${this._histLimite})` : '';
    document.getElementById('pa-hist-contador').textContent = filtradas.length === todas.length
      ? `${todas.length} cambio(s)${tope}`
      : `Mostrando ${filtradas.length} de ${todas.length} cambio(s)${tope}`;
    caja.innerHTML = filtradas.length
      ? paAuditTablaHtml(filtradas.map((x) => x.f), { conPlaca: true, internoDe: this._histInternoDe })
      : `<p class="empty-note">${todas.length ? 'Ningún cambio coincide con la búsqueda.' : 'Todavía no hay cambios registrados.'}</p>`;
  },

  // ---- Guia "Ver como funciona" -------------------------------------------
  //
  // Recorre la pantalla real: la lista, la ficha de un bus de ejemplo, el
  // formulario del interno (abierto, sin escribir nada) y el historial. La
  // guia no deja tocar nada mientras dura, asi que no se puede guardar un
  // cambio por error. Quien solo ve recibe la misma guia sin los pasos de
  // cambiar el interno.

  // El bus de ejemplo: el primero de la lista que se ve, para que la ficha
  // que se abre sea la del boton que se acaba de senalar.
  _guiaEjemplo() {
    const filas = this._filasRenderizadas || [];
    return filas[0] || (this._vehiculos || []).find((v) => v.vinculado) || (this._vehiculos || [])[0] || null;
  },

  // Deja abierta la ficha del ejemplo, con el formulario del interno abierto
  // en `form` ('pasar' / 'cambiar') o cerrado (null). Se puede llamar las
  // veces que sea: con "Anterior" se vuelve a pasar por aqui.
  _guiaFicha(v, form) {
    const modalAbierto = !document.getElementById('modal-backdrop').classList.contains('hidden');
    const esEsta = modalAbierto && this._vehiculoAbierto && this._vehiculoAbierto.placa === v.placa
      && document.getElementById('pa-interno-card');
    if (!esEsta) {
      this._verDetalle(v);
      this._guiaAbrioModal = true;
    }
    const caja = document.getElementById('pa-interno-form');
    if (!caja) return;
    if (!form) {
      caja.innerHTML = '';
    } else if (!document.getElementById('pa-int-form-el') || caja.dataset.guiaModo !== form) {
      this._abrirFormInterno(form, { enfocar: false });
      caja.dataset.guiaModo = form;
    }
  },

  // Cierra lo que abrio la guia; lo que ya estaba abierto no lo toca.
  _guiaSinFicha() {
    if (!this._guiaAbrioModal) return;
    this._guiaAbrioModal = false;
    const caja = document.getElementById('pa-interno-form');
    if (caja) caja.innerHTML = '';
    if (!document.getElementById('modal-backdrop').classList.contains('hidden')) {
      document.getElementById('modal-close').click();
    }
  },

  _pasosGuia() {
    const editar = paPuede('editar');
    const docs = paPuedeEditarDocs();
    const seccion = () => document.querySelector('[data-view="parque-automotor"]');
    const ej = this._guiaEjemplo();
    const interno = ej ? paNormInterno(ej.raw.interno) : '';
    const modo = ej && ej.vinculado && interno ? 'pasar' : 'cambiar';
    const placaHtml = ej ? paEscapeHtml(ej.placa) : '';
    const internoHtml = paEscapeHtml(interno);
    const conFicha = (form) => () => this._guiaFicha(ej, form);
    const sinFicha = () => this._guiaSinFicha();

    return [
      {
        titulo: 'Así funciona el Parque automotor',
        antes: sinFicha,
        html: `<p>Aquí está toda la flota: cada bus con su interno, si está vinculado y cómo van sus documentos.</p>
          <p>${editar
            ? 'Tu cuenta puede <strong>ver y editar</strong>. En un minuto te muestro qué puedes cambiar, cómo se hace y dónde queda registrado.'
            : 'Tu cuenta puede <strong>consultar</strong> la flota y su historial. Te muestro dónde está cada cosa.'}</p>
          <p class="guia-nota">Es solo un recorrido: lo que abra la guía no guarda nada.</p>`,
      },
      {
        el: () => seccion().querySelector('.cards'),
        titulo: 'La flota de un vistazo',
        antes: sinFicha,
        html: '<p>Cuántos vehículos están vinculados, cuántos tienen algún documento vencido y cuántos vencen en los próximos 30 días.</p>',
      },
      {
        el: () => seccion().querySelector('.toolbar'),
        titulo: 'Buscar y filtrar',
        antes: sinFicha,
        html: `<p>Busca por <strong>placa o interno</strong> y filtra por documento, estado o ruta.</p>
          <p>Los buses desvinculados no salen en la lista: marca «Mostrar desvinculados» para verlos. «Descargar Excel» baja lo que estés viendo.</p>`,
      },
      {
        el: () => {
          const btn = document.querySelector('#pa-tbody .pa-ver-ficha');
          return btn ? btn.closest('tr') : null;
        },
        titulo: 'La ficha de cada bus',
        antes: sinFicha,
        html: '<p>Con <strong>«Ver ficha»</strong> abres todo lo de un vehículo: su interno, sus datos, sus documentos y su historial.</p>',
      },
      ej && {
        el: () => document.getElementById('pa-interno-card'),
        titulo: 'Interno y vinculación',
        antes: conFicha(null),
        html: `<p>Abrí la ficha de <strong>${placaHtml}</strong> como ejemplo. Aquí ves su interno, si está vinculado y operando, y qué otras placas han tenido ese mismo interno.</p>
          ${editar ? '' : '<p>Cambiar el interno lo hace quien tiene el permiso de editar en Parque automotor.</p>'}`,
      },
      editar && ej && {
        el: () => document.querySelector('#pa-interno-card .pa-interno-acciones'),
        titulo: 'Lo que puedes cambiar',
        antes: conFicha(null),
        html: `<ul>
            ${modo === 'pasar' ? `<li><strong>Pasar el interno a otra placa</strong>: cuando un bus reemplaza a otro, el ${internoHtml} se va para el bus nuevo.</li>` : ''}
            <li><strong>${ej.vinculado ? 'Cambiar el interno de esta placa' : 'Vincular esta placa con un interno'}</strong>: cuando el número está mal o le toca otro.</li>
          </ul>
          <p>La <strong>placa nunca cambia</strong>: es la identidad del vehículo y de sus documentos. Lo que se mueve es el interno.</p>`,
      },
      editar && ej && {
        el: () => document.getElementById('pa-int-form-el'),
        titulo: 'Cómo se hace el cambio',
        antes: conFicha(modo),
        html: modo === 'pasar'
          ? `<p>Escribe la <strong>placa que recibe</strong> el interno y el <strong>motivo</strong>, que es obligatorio. Mientras escribes, el formulario te dice qué va a pasar:</p>
            <ul>
              <li>${placaHtml} queda <strong>desvinculado y sin operar</strong>, y conserva el ${internoHtml} como historia.</li>
              <li>La otra placa queda <strong>vinculada y operando</strong> con el ${internoHtml}, y si no tiene ruta toma la de ${placaHtml}.</li>
              <li>Si esa placa no está en la flota, se registra: te pide clase, marca y modelo.</li>
            </ul>`
          : `<p>Escribe el <strong>interno</strong> y el <strong>motivo</strong>, que es obligatorio. Mientras escribes, el formulario te dice qué va a pasar.</p>
            <p>Si otro bus tiene ese interno, ese bus queda <strong>desvinculado y sin operar</strong>: nunca quedan dos buses vinculados con el mismo interno.</p>`,
      },
      editar && ej && {
        el: () => document.getElementById('pa-int-guardar'),
        titulo: 'Nada cambia sin que confirmes',
        antes: conFicha(modo),
        html: `<p>Al guardar te muestra el resumen y te pregunta otra vez. Si dices que no, no cambia nada.</p>
          <p>Si cambias de idea antes, «Cancelar» cierra el formulario.</p>`,
      },
      ej && {
        el: () => document.getElementById('pa-docs-card'),
        titulo: 'Documentos',
        antes: conFicha(null),
        html: docs
          ? '<p>El <strong>ojo</strong> abre el archivo. El <strong>lápiz</strong> registra o actualiza un documento: la fecha de vencimiento y el archivo.</p>'
          : '<p>El <strong>ojo</strong> abre el archivo de cada documento.</p>',
      },
      ej && {
        el: () => document.getElementById('pa-historial-card'),
        titulo: 'Todo queda auditado',
        antes: conFicha(null),
        html: `<p>Cada cambio de este bus queda aquí, lo haga quien lo haga: alguien desde el ERP o un coordinador desde el Portal de Documentos.</p>
          <ul>
            <li><strong>Cuándo</strong> fue y <strong>quién</strong> lo hizo.</li>
            <li><strong>Qué había antes</strong> y qué quedó.</li>
            <li>El <strong>motivo</strong>, en los cambios de interno.</li>
          </ul>
          <p>Desde el ERP nadie puede borrar ni corregir este historial.</p>`,
      },
      {
        el: () => document.getElementById('pa-historial-btn'),
        titulo: 'El historial de toda la flota',
        antes: sinFicha,
        html: '<p>Aquí están los cambios de todos los buses juntos. Búscalos por placa, interno, persona o motivo, o mira solo los cambios de interno.</p>',
      },
      {
        el: () => document.getElementById('pa-guia-btn'),
        titulo: 'Eso es todo',
        antes: sinFicha,
        html: '<p>Cuando quieras repasarlo, vuelve a abrir esta guía con <strong>«Ver cómo funciona»</strong>.</p>',
      },
    ];
  },

  _iniciarGuia() {
    // Si js/guia.js no llego a cargar (cache del service worker), que lo
    // diga en vez de que el boton no haga nada.
    if (typeof Guia === 'undefined') {
      alert('La guía no alcanzó a cargar en este navegador. Recarga la página e inténtalo de nuevo.');
      return;
    }
    Guia.iniciar({
      id: PA_GUIA_ID,
      pasos: this._pasosGuia(),
      alSalir: () => this._guiaSinFicha(),
    });
  },

  // ---- Interno y vinculacion ----------------------------------------------
  //
  // La placa no se cambia nunca: es la llave del vehiculo y de sus
  // documentos. Lo que se mueve es el interno. La regla (la misma que ya
  // seguian los internos repetidos de la flota): el bus que tenia el interno
  // queda desvinculado y sin operar, conservando ese interno como historia, y
  // el otro queda vinculado y operando. Lo hace la base, en una sola
  // operacion, con el permiso de editar.

  _internoCardHtml(v) {
    const interno = paNormInterno(v.raw.interno);
    const otras = interno
      ? (this._vehiculos || []).filter((x) => x.placa !== v.placa && paNormInterno(x.raw.interno) === interno)
      : [];
    const estado = v.vinculado
      ? (v.operante ? 'Vinculado y operando' : 'Vinculado, sin operar')
      : (v.operante ? 'Desvinculado' : 'Desvinculado y sin operar');
    const acciones = paPuede('editar')
      ? `<div class="pa-interno-acciones">
          ${v.vinculado && interno ? `<button type="button" class="btn-secondary pa-interno-abrir" data-modo="pasar">Pasar el interno ${paEscapeHtml(interno)} a otra placa</button>` : ''}
          <button type="button" class="btn-secondary pa-interno-abrir" data-modo="cambiar">${v.vinculado ? 'Cambiar el interno de esta placa' : 'Vincular esta placa con un interno'}</button>
        </div>`
      : '';
    return `
      <div class="detalle-card" id="pa-interno-card">
        <div class="detalle-card-header"><h4 class="detalle-card-title">Interno y vinculación</h4></div>
        <div class="detalle-grid">
          ${paCampoDetalle('Interno', v.raw.interno)}
          ${paCampoDetalle('Estado', estado)}
          ${paCampoDetalle('Otras placas con este interno', interno
            ? (otras.map((x) => `${x.placa} (${x.vinculado ? 'vinculada' : 'desvinculada'})`).join(', ') || 'Ninguna')
            : '')}
        </div>
        ${acciones}
        <div id="pa-interno-form"></div>
        <p id="pa-interno-msg" class="form-msg"></p>
      </div>`;
  },

  _abrirFormInterno(modo, { enfocar = true } = {}) {
    const v = this._vehiculoAbierto;
    const caja = document.getElementById('pa-interno-form');
    if (!v || !caja) return;
    const pasar = modo === 'pasar';
    const interno = paNormInterno(v.raw.interno);
    const titulo = pasar
      ? `Pasar el interno ${interno} a otra placa`
      : (v.vinculado ? `Cambiar el interno de ${v.placa}` : `Vincular ${v.placa} con un interno`);
    document.getElementById('pa-interno-msg').textContent = '';

    caja.innerHTML = `
      <form class="form pa-interno-form" id="pa-int-form-el" novalidate>
        <div class="pa-interno-form-titulo">${paEscapeHtml(titulo)}</div>
        <div class="form-row">
          ${pasar
            ? '<label>Placa que recibe el interno <input type="text" id="pa-int-placa" maxlength="8" autocomplete="off" placeholder="Ej.: TRN163" /></label>'
            : '<label>Interno <input type="text" id="pa-int-interno" inputmode="numeric" maxlength="5" autocomplete="off" placeholder="Ej.: 709" /></label>'}
        </div>
        <div id="pa-int-nuevo" class="hidden">
          <p class="empty-note">Esa placa no está en la flota: se registra con estos datos. El resto de la ficha se completa después en el Portal de Documentos.</p>
          <div class="form-row">
            <label>Clase <input type="text" id="pa-int-clase" maxlength="30" placeholder="Ej.: BUS" /></label>
            <label>Marca <input type="text" id="pa-int-marca" maxlength="40" /></label>
            <label>Modelo <input type="text" id="pa-int-modelo" maxlength="10" placeholder="Ej.: 2024" /></label>
          </div>
        </div>
        <label>Motivo del cambio
          <textarea id="pa-int-motivo" rows="2" maxlength="500" placeholder="Ej.: TRN163 reemplaza a EQT486 en la ruta"></textarea>
        </label>
        <div id="pa-int-resumen"></div>
        <div style="display:flex; gap:0.6rem; flex-wrap:wrap; margin-top:0.8rem">
          <button type="submit" id="pa-int-guardar">${pasar ? 'Pasar el interno' : 'Guardar el interno'}</button>
          <button type="button" class="btn-secondary" id="pa-int-cancelar">Cancelar</button>
        </div>
        <p id="pa-int-msg" class="form-msg"></p>
      </form>`;

    const entrada = document.getElementById(pasar ? 'pa-int-placa' : 'pa-int-interno');
    entrada.addEventListener('input', () => this._previsualizarInterno(modo));
    document.getElementById('pa-int-cancelar').addEventListener('click', () => { caja.innerHTML = ''; });
    document.getElementById('pa-int-form-el').addEventListener('submit', (e) => this._guardarInterno(e, modo));
    if (!enfocar) return;
    document.getElementById('pa-int-form-el').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    entrada.focus();
  },

  // Lo que va a pasar, calculado con los datos que ya estan en pantalla. Es
  // solo para mostrarlo y preguntar: la que decide es la base, que vuelve a
  // mirar todo al guardar (si entre tanto alguien cambio algo, gana lo que
  // haya en la base).
  _planInterno(modo) {
    const v = this._vehiculoAbierto;
    const pasar = modo === 'pasar';
    const placa = pasar ? paNormPlaca(document.getElementById('pa-int-placa').value) : v.placa;
    const interno = pasar
      ? paNormInterno(v.raw.interno)
      : paNormInterno(document.getElementById('pa-int-interno').value);
    const plan = { placa, interno, destino: null, desvincula: [], internoSinBus: null, ruta: null, rutaHeredada: false, error: null, vacio: false };

    if (!placa || !interno) {
      plan.vacio = true;
      plan.error = pasar ? 'Escribe la placa que recibe el interno.' : 'Escribe el interno.';
      return plan;
    }
    if (!/^[A-Z]{3}\d{3}$/.test(placa)) {
      plan.error = 'La placa va con tres letras y tres números, por ejemplo TRN163.';
      return plan;
    }
    if (!/^\d{1,5}$/.test(interno) || interno === '0') {
      plan.error = 'El interno va en números, por ejemplo 709.';
      return plan;
    }
    plan.destino = (this._vehiculos || []).find((x) => x.placa === placa) || null;
    if (plan.destino && plan.destino.vinculado && paNormInterno(plan.destino.raw.interno) === interno) {
      plan.error = `${placa} ya está vinculada con el interno ${interno}.`;
      return plan;
    }
    plan.desvincula = (this._vehiculos || []).filter((x) =>
      x.vinculado && x.placa !== placa && paNormInterno(x.raw.interno) === interno);
    if (plan.destino && plan.destino.vinculado && paNormInterno(plan.destino.raw.interno)) {
      plan.internoSinBus = paNormInterno(plan.destino.raw.interno);
    }
    // Igual que la base: la ruta solo se hereda si la placa no tiene una.
    const origen = plan.desvincula[0];
    const rutaPropia = plan.destino ? (plan.destino.raw.nombre_ruta || plan.destino.raw.ruta) : null;
    const rutaOrigen = origen ? (origen.raw.nombre_ruta || origen.raw.ruta) : null;
    plan.ruta = rutaPropia || rutaOrigen || null;
    plan.rutaHeredada = !rutaPropia && !!rutaOrigen;
    return plan;
  },

  _resumenInterno(plan) {
    const lineas = [];
    if (plan.destino) {
      lineas.push(`${plan.placa} queda con el interno ${plan.interno}, vinculada y operando`
        + (plan.rutaHeredada ? `, en la ruta ${plan.ruta} (no tenía ruta).` : '.'));
    } else {
      lineas.push(`${plan.placa} no está en la flota: se registra con el interno ${plan.interno}, vinculada y operando`
        + (plan.ruta ? `, en la ruta ${plan.ruta}.` : '.'));
    }
    plan.desvincula.forEach((x) => {
      lineas.push(`${x.placa} queda desvinculada y sin operar. Conserva el interno ${plan.interno} como historia y el Portal deja de mostrarla.`);
    });
    if (!plan.desvincula.length) lineas.push(`Hoy ningún bus vinculado tiene el interno ${plan.interno}: nadie queda desvinculado.`);
    if (plan.internoSinBus) lineas.push(`El interno ${plan.internoSinBus}, que hoy tiene ${plan.placa}, queda sin bus.`);
    return lineas;
  },

  _previsualizarInterno(modo) {
    const plan = this._planInterno(modo);
    const caja = document.getElementById('pa-int-resumen');
    const nuevo = document.getElementById('pa-int-nuevo');
    nuevo.classList.toggle('hidden', !!(plan.error || plan.destino));
    if (plan.vacio) { caja.innerHTML = ''; return; }
    if (plan.error) {
      caja.innerHTML = `<p class="form-msg aviso">${paEscapeHtml(plan.error)}</p>`;
      return;
    }
    caja.innerHTML = `
      <div class="callout warn">
        <svg viewBox="0 0 20 20" fill="none"><circle cx="10" cy="10" r="7.5" stroke="currentColor" stroke-width="1.5"/><path d="M10 6v4.3M10 13v.1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>
        <div>
          <strong>Al guardar</strong>
          <ul class="pa-int-lista">${this._resumenInterno(plan).map((l) => `<li>${paEscapeHtml(l)}</li>`).join('')}</ul>
        </div>
      </div>`;
  },

  async _guardarInterno(evento, modo) {
    evento.preventDefault();
    const msg = document.getElementById('pa-int-msg');
    msg.textContent = '';
    msg.className = 'form-msg';
    const fallar = (texto) => { msg.textContent = texto; msg.className = 'form-msg error'; };

    const plan = this._planInterno(modo);
    if (plan.error) return fallar(plan.error);
    const motivo = document.getElementById('pa-int-motivo').value.trim();
    if (motivo.length < 5) return fallar('Escribe el motivo del cambio: queda en la auditoría.');
    let vehiculoNuevo = null;
    if (!plan.destino) {
      vehiculoNuevo = {
        clase: document.getElementById('pa-int-clase').value.trim(),
        marca: document.getElementById('pa-int-marca').value.trim(),
        modelo: document.getElementById('pa-int-modelo').value.trim(),
      };
      if (!vehiculoNuevo.clase && !vehiculoNuevo.marca) {
        return fallar(`${plan.placa} no está en la flota: escribe al menos la clase o la marca del vehículo.`);
      }
    }

    // El paso es serio (un bus deja de aparecer en el Portal), asi que se
    // pregunta con todo escrito, no con un "¿seguro?".
    const pregunta = ['Esto va a pasar:', '', ...this._resumenInterno(plan).map((l) => '• ' + l), '', '¿Seguir?'].join('\n');
    if (!confirm(pregunta)) return;

    const boton = document.getElementById('pa-int-guardar');
    boton.disabled = true;
    Loading.show('Guardando el interno…');
    let r;
    try {
      r = await DB.asignarInternoFlota({ placa: plan.placa, interno: plan.interno, motivo, vehiculoNuevo });
    } catch (err) {
      boton.disabled = false;
      Loading.hide();
      return fallar(paMensajeErrorInterno(err));
    }

    const partes = [`${r.placa} quedó con el interno ${r.interno}, vinculada y operando`];
    if ((r.desvinculados || []).length) partes.push(`${r.desvinculados.join(', ')} quedó desvinculada y sin operar`);
    if (r.interno_sin_bus) partes.push(`el interno ${r.interno_sin_bus} quedó sin bus`);
    const listo = 'Listo: ' + partes.join('; ') + '.';
    try {
      await this.onEnter();
      const v = (this._vehiculos || []).find((x) => x.placa === r.placa);
      if (v) this._verDetalle(v);
      const nuevoMsg = document.getElementById('pa-interno-msg');
      if (nuevoMsg) { nuevoMsg.textContent = listo; nuevoMsg.className = 'form-msg success'; }
    } catch (err) {
      // El cambio ya quedo en la base: lo que fallo fue volver a leer la
      // lista. Decir "no se pudo" aqui haria que lo intentaran otra vez.
      msg.textContent = listo + ' No se pudo recargar la lista: recarga la página para verla.';
      msg.className = 'form-msg aviso';
    } finally {
      boton.disabled = false;
      Loading.hide();
    }
  },

  // ---- Corregir un documento --------------------------------------------

  // El formulario se abre DENTRO de la ficha, debajo de los documentos, y no
  // en otra ventana: quien corrige un vencimiento esta mirando el resto de
  // los documentos del mismo vehiculo y los necesita a la vista.
  _abrirFormDocumento(tipo) {
    const v = this._vehiculoAbierto;
    const caja = document.getElementById('pa-doc-form');
    if (!v || !caja) return;
    const d = (v.docsTodos || []).find((x) => x.tipo === tipo) || null;
    const esNuevo = !d || !d.id;

    caja.innerHTML = `
      <div class="detalle-card" id="pa-doc-form-card">
        <div class="detalle-card-header">
          <h4 class="detalle-card-title">${esNuevo ? 'Registrar' : 'Actualizar'} ${paEscapeHtml(PA_TIPO_LABELS[tipo] || tipo)}</h4>
        </div>
        <form class="form" id="pa-doc-form-el">
          <div class="form-row">
            <label>Placa
              <input type="text" id="pa-doc-placa" value="${paEscapeHtml(v.placa)}" maxlength="10" />
            </label>
            <label>Fecha de vencimiento
              <input type="date" id="pa-doc-fecha" value="${paEscapeHtml((d && d.fechaIso) || '')}" />
            </label>
          </div>
          <p class="empty-note">La placa solo se cambia si el documento quedo cargado en el vehiculo equivocado.</p>

          <label class="file-picker" for="pa-doc-archivo">
            <svg viewBox="0 0 20 20" fill="none"><path d="M5 2.5h7l3 3V17a.5.5 0 01-.5.5h-9a.5.5 0 01-.5-.5V3a.5.5 0 01.5-.5z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M10 8.5v5M7.5 11h5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
            <span id="pa-doc-archivo-label">${d && d.storagePath ? 'Reemplazar el archivo (opcional)' : 'Adjuntar el documento'}</span>
          </label>
          <input type="file" id="pa-doc-archivo" accept=".pdf,image/*" class="hidden" />
          ${d && d.nombreArchivo ? `<p class="empty-note">Hoy tiene: ${paEscapeHtml(d.nombreArchivo)}</p>` : ''}

          <div style="display:flex; gap:0.6rem; flex-wrap:wrap; margin-top:0.8rem">
            <button type="submit" id="pa-doc-guardar">Guardar</button>
            <button type="button" class="btn-secondary" id="pa-doc-cancelar">Cancelar</button>
          </div>
          <p id="pa-doc-msg" class="form-msg"></p>
        </form>
      </div>`;

    const archivo = document.getElementById('pa-doc-archivo');
    archivo.addEventListener('change', () => {
      document.getElementById('pa-doc-archivo-label').textContent =
        archivo.files.length ? archivo.files[0].name : 'Adjuntar el documento';
    });
    document.getElementById('pa-doc-cancelar').addEventListener('click', () => { caja.innerHTML = ''; });
    document.getElementById('pa-doc-form-el')
      .addEventListener('submit', (e) => this._guardarDocumento(e, tipo, d));
    document.getElementById('pa-doc-form-card').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  },

  async _guardarDocumento(evento, tipo, docActual) {
    evento.preventDefault();
    const msg = document.getElementById('pa-doc-msg');
    msg.textContent = '';
    msg.className = 'form-msg';

    const placa = document.getElementById('pa-doc-placa').value.trim().toUpperCase();
    const fecha = document.getElementById('pa-doc-fecha').value;
    const file = document.getElementById('pa-doc-archivo').files[0] || null;
    const fallar = (texto) => { msg.textContent = texto; msg.className = 'form-msg error'; };

    if (!placa) return fallar('La placa no puede quedar vacia.');
    // Una fila sin fecha y sin archivo no es un documento: apareceria como
    // "Sin registrar" igual que antes, pero ocupando un renglon.
    if (!fecha && !file && !(docActual && docActual.storagePath)) {
      return fallar('Pon la fecha de vencimiento, adjunta el documento, o las dos cosas.');
    }

    const boton = document.getElementById('pa-doc-guardar');
    boton.disabled = true;
    Loading.show(file ? 'Subiendo el documento…' : 'Guardando…');
    try {
      await DB.guardarDocumentoFlota({
        id: docActual && docActual.id ? docActual.id : null,
        placa,
        tipo,
        fechaVencimiento: fecha || null,
        file,
      });
      // Se recarga y se vuelve a abrir la ficha: el estado de vencimiento
      // lo calcula la base, no el navegador, asi que hay que volver a
      // preguntarlo para que el tag diga la verdad.
      const placaAbierta = (this._vehiculoAbierto || {}).placa;
      await this.onEnter();
      const v = (this._vehiculos || []).find((x) => x.placa === placaAbierta);
      if (v) this._verDetalle(v);
      const nuevoMsg = document.getElementById('pa-doc-msg');
      if (nuevoMsg) {
        nuevoMsg.textContent = 'Documento guardado.';
        nuevoMsg.className = 'form-msg success';
      }
    } catch (err) {
      fallar(paMensajeError(err));
    } finally {
      boton.disabled = false;
      Loading.hide();
    }
  },
});

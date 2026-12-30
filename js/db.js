// Capa de acceso a datos: Postgres (via supabase-js) + Storage.

// Cuánto vale la copia en memoria del padrón de empleados antes de volver a
// pedirlo. Ver el bloque "Caché del padrón" más abajo para el porqué de los
// cinco minutos: es el único mecanismo que puede enterarse de un cambio hecho
// desde otra pestaña o por otra persona, así que no puede ser muy largo; y
// como lo que se quiere evitar es bajar 1,9 MB en cada clic del menú, tampoco
// hace falta que lo sea.
const PADRON_TTL_MS = 5 * 60 * 1000;

const DB = {
  // Cifras del Panel/Dashboard (categorías, stock total, empleados activos,
  // stock bajo, últimos movimientos) ya agregadas en el servidor -- a
  // diferencia del resto de este archivo, acá no se consultan las tablas
  // directo: kardex_dashboard_kpis() (ver sql/dashboard_permiso_2026-09-21.sql)
  // filtra por permiso y devuelve solo los campos que pinta la pantalla, para
  // que dar "ver" en 'dashboard' no abra por REST la tabla completa de
  // employees (con cédula/salario/etc.) solo para mostrar un conteo.
  async getDashboardKpis() {
    const { data, error } = await window.supabaseClient.rpc('kardex_dashboard_kpis');
    if (error) throw error;
    return data;
  },

  // Cuentas "superadmin" (rol admin/viewer, ven todo sin pasar por el
  // sistema de permisos granulares) -- viven en kardex_authorized_users, una
  // tabla sin policies propias (ver sql/rls_solo_autorizados_2026-09-15.sql),
  // así que solo se leen/escriben a través de estas funciones. Es la ÚNICA
  // fuente de verdad de quién es admin/viewer (ver Permissions.resolveRole
  // en js/permissions.js) -- ya no hay una lista duplicada en el código.
  async getCuentasAutorizadas() {
    const { data, error } = await window.supabaseClient.rpc('kardex_cuentas_autorizadas');
    if (error) throw error;
    return data;
  },

  // Mi propio rol admin/viewer (o null si no tengo) -- autoconsulta sin
  // permiso especial, ver sql/cuentas_autorizadas_editable_2026-09-22.sql.
  async getMiRolAutorizado() {
    const { data, error } = await window.supabaseClient.rpc('kardex_mi_rol_autorizado');
    if (error) throw error;
    return data;
  },

  // Dar o cambiar el rol admin/viewer de OTRA cuenta -- exige que quien
  // llama ya sea admin, y rechaza que alguien se cambie a sí mismo (ver la
  // migración de arriba).
  async guardarCuentaAutorizada(email, rol) {
    const { error } = await window.supabaseClient.rpc('kardex_guardar_cuenta_autorizada', { p_email: email, p_rol: rol });
    if (error) throw error;
  },

  // Quitarle el acceso total a OTRA cuenta -- no borra su login de Supabase
  // Auth, solo deja de estar en esta lista (ver el comentario de la función
  // en SQL).
  async quitarCuentaAutorizada(email) {
    const { error } = await window.supabaseClient.rpc('kardex_quitar_cuenta_autorizada', { p_email: email });
    if (error) throw error;
  },

  // ---- Catálogo / inventario ----------------------------------------------

  async getStockActual() {
    const { data, error } = await window.supabaseClient
      .from('v_stock_actual')
      .select('*')
      .order('categoria')
      .order('talla');
    if (error) throw error;
    return data;
  },

  // Reconstruye el stock que tenía cada prenda/talla al final del día
  // indicado, usando el stock_resultante que ya queda guardado en cada
  // línea de movimiento (no hay que recalcular nada desde cero: solo
  // tomar, por cada talla, el último movimiento no anulado hasta esa
  // fecha). Las tallas que todavía no existían en esa fecha quedan en 0,
  // que es el valor correcto.
  async getStockAsOf(dateISO) {
    const [categorias, { data: historyRows, error }] = await Promise.all([
      this.getCategories(),
      window.supabaseClient
        .from('kardex_movement_items')
        .select('item_variant_id, stock_resultante, kardex_movements!inner(fecha, anulado)')
        .eq('kardex_movements.anulado', false)
        .lte('kardex_movements.fecha', dateISO),
    ]);
    if (error) throw error;

    // El orden en que vienen las filas no está garantizado, así que en vez
    // de depender de un ORDER BY sobre la tabla relacionada, se compara la
    // fecha de cada línea y se queda con la más reciente por talla.
    const stockPorVariante = new Map();
    historyRows.forEach((row) => {
      const actual = stockPorVariante.get(row.item_variant_id);
      if (!actual || row.kardex_movements.fecha > actual.fecha) {
        stockPorVariante.set(row.item_variant_id, { fecha: row.kardex_movements.fecha, stock: row.stock_resultante });
      }
    });

    const rows = [];
    categorias.forEach((cat) => {
      const variantes = [...cat.item_variants].sort((a, b) => a.talla.localeCompare(b.talla));
      const totalCategoria = variantes.reduce((sum, v) => sum + (stockPorVariante.get(v.id)?.stock || 0), 0);
      variantes.forEach((v) => {
        rows.push({
          categoria: cat.nombre,
          talla: v.talla,
          stock_actual: stockPorVariante.get(v.id)?.stock || 0,
          stock_total_categoria: totalCategoria,
        });
      });
    });
    rows.sort((a, b) => a.categoria.localeCompare(b.categoria) || a.talla.localeCompare(b.talla));
    return rows;
  },

  async getEarliestMovementDate() {
    const { data, error } = await window.supabaseClient
      .from('kardex_movements')
      .select('fecha')
      .eq('anulado', false)
      .order('fecha', { ascending: true })
      .limit(1);
    if (error) throw error;
    return data[0]?.fecha ?? null;
  },

  async getCategories() {
    const { data, error } = await window.supabaseClient
      .from('item_categories')
      .select('id, nombre, item_variants(id, talla, stock_actual)')
      .order('nombre');
    if (error) throw error;
    return data;
  },

  // Da de alta una prenda nueva (o le agrega tallas nuevas a una que ya
  // existe, si el nombre coincide) y, si alguna talla trae cantidad
  // inicial, la registra como una ENTRADA real -- nunca escribe
  // stock_actual directo, para no repetir el problema del inventario
  // inicial (stock sin movimiento que lo explique en el Historial).
  async createPrendaConTallas({ categoriaNombre, tallas, createdBy }) {
    // Todo en mayúscula: así el catálogo queda uniforme (los datos que ya
    // existían del inventario inicial también están en mayúscula) y no
    // aparecen categorías duplicadas solo porque alguien las escribió con
    // otra combinación de mayúsculas/minúsculas.
    const nombre = categoriaNombre.trim().toUpperCase();
    const tallasNormalizadas = tallas.map((t) => ({ ...t, talla: t.talla.trim().toUpperCase() }));

    const { data: existentes, error: findError } = await window.supabaseClient
      .from('item_categories')
      .select('id, nombre')
      .ilike('nombre', nombre);
    if (findError) throw findError;

    let category = existentes.find((c) => c.nombre.toLowerCase() === nombre.toLowerCase());
    if (!category) {
      const { data: nueva, error: catError } = await window.supabaseClient
        .from('item_categories')
        .insert({ nombre })
        .select('id, nombre')
        .single();
      if (catError) throw catError;
      category = nueva;
    }

    const { data: tallasExistentes, error: tallasError } = await window.supabaseClient
      .from('item_variants')
      .select('talla')
      .eq('item_category_id', category.id);
    if (tallasError) throw tallasError;
    const existentesSet = new Set(tallasExistentes.map((v) => v.talla.toUpperCase()));

    const nuevas = tallasNormalizadas.filter((t) => !existentesSet.has(t.talla));
    const omitidas = tallasNormalizadas.filter((t) => existentesSet.has(t.talla));

    if (nuevas.length === 0) {
      return { category, creadas: [], omitidas };
    }

    const { data: variantesCreadas, error: variantsError } = await window.supabaseClient
      .from('item_variants')
      .insert(nuevas.map((t) => ({ item_category_id: category.id, talla: t.talla, stock_actual: 0 })))
      .select('id, talla');
    if (variantsError) throw variantsError;

    const lineasConStock = variantesCreadas
      .map((v) => {
        const original = nuevas.find((t) => t.talla.trim().toLowerCase() === v.talla.toLowerCase());
        return { item_variant_id: v.id, cantidad: original ? original.cantidad : 0 };
      })
      .filter((l) => l.cantidad > 0);

    if (lineasConStock.length > 0) {
      await this.createMovement({
        header: {
          tipo: 'entrada',
          observaciones: 'Alta de prenda/talla nueva en el catálogo',
          created_by: createdBy,
        },
        lines: lineasConStock,
      });
    }

    return { category, creadas: variantesCreadas, omitidas };
  },

  // ---- Facturas ---------------------------------------------------------------

  async getFacturas() {
    const { data, error } = await window.supabaseClient
      .from('facturas')
      .select('*')
      .order('fecha_remision', { ascending: false });
    if (error) throw error;

    const userIds = [...new Set(data.map((f) => f.created_by).filter(Boolean))];
    let perfiles = {};
    if (userIds.length > 0) {
      const { data: profilesData, error: profilesError } = await window.supabaseClient
        .from('profiles')
        .select('id, full_name, username')
        .in('id', userIds);
      if (profilesError) throw profilesError;
      perfiles = Object.fromEntries(
        profilesData.map((p) => [p.id, p.full_name || p.username || 'Usuario'])
      );
    }

    return data.map((f) => ({
      ...f,
      creado_por_nombre: f.created_by ? (perfiles[f.created_by] || 'Usuario') : null,
    }));
  },

  async createFactura({ numeroFactura, fechaRemision, archivoFile, observaciones, createdBy }) {
    const extension = (archivoFile.name.split('.').pop() || 'pdf').toLowerCase();
    const archivoUrl = await this.uploadToBucket('facturas', archivoFile, extension);

    const { data, error } = await window.supabaseClient
      .from('facturas')
      .insert({
        numero_factura: numeroFactura,
        fecha_remision: fechaRemision,
        archivo_url: archivoUrl,
        archivo_nombre: archivoFile.name,
        observaciones,
        created_by: createdBy,
      })
      .select()
      .single();
    if (error) throw error;
    return data;
  },

  async deleteFactura(id) {
    const { error } = await window.supabaseClient.from('facturas').delete().eq('id', id);
    if (error) throw error;
  },

  // ---- Aspirantes (proceso de selección) -------------------------------------

  // Trae también, embebido, el estado de aprobación del perfil del empleado
  // ya convertido (si lo hay) -- "seleccionar" al aspirante (crearle el
  // empleado y mandarle el link) es distinto de "aprobar" su perfil (que
  // ya tiene todos los datos y lo revisó Gestión Humana), y esa segunda
  // parte vive en employees, no en aspirantes.
  async getAspirantes() {
    const { data, error } = await window.supabaseClient
      .from('aspirantes')
      .select('*, employees ( perfil_aprobado_at, perfil_aprobado_por )')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return data;
  },

  async createAspirante({ nombre, cedula, telefono, cargoAspirado, areaAspirada, hojaVidaFile, observaciones }) {
    let hojaVidaUrl = null;
    let hojaVidaNombre = null;
    if (hojaVidaFile) {
      const extension = (hojaVidaFile.name.split('.').pop() || 'pdf').toLowerCase();
      hojaVidaUrl = await this.uploadToBucket('hojas-vida', hojaVidaFile, extension);
      hojaVidaNombre = hojaVidaFile.name;
    }
    const { data, error } = await window.supabaseClient
      .from('aspirantes')
      .insert({
        nombre,
        cedula: cedula || null,
        telefono: telefono || null,
        cargo_aspirado: cargoAspirado || null,
        area_aspirada: areaAspirada || null,
        hoja_vida_url: hojaVidaUrl,
        hoja_vida_nombre: hojaVidaNombre,
        observaciones: observaciones || null,
      })
      .select()
      .single();
    if (error) throw error;
    return data;
  },

  async updateAspiranteEstado(id, estado) {
    const { error } = await window.supabaseClient
      .from('aspirantes')
      .update({ estado, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (error) throw error;
  },

  async deleteAspirante(id) {
    const { error } = await window.supabaseClient.from('aspirantes').delete().eq('id', id);
    if (error) throw error;
  },

  // Para detectar reingresos (alguien que ya trabajó acá) antes de intentar
  // crear el empleado. employees.cedula ya no es única a secas -- solo lo es
  // ENTRE ACTIVOS (ver employees_cedula_activo_unique en schema.sql) -- así
  // que puede haber varios registros inactivos con la misma cédula (uno por
  // cada paso de esa persona por la empresa); esta consulta los trae todos,
  // el más reciente primero, para poder avisar antes de crear uno nuevo.
  async buscarEmpleadosPorCedula(cedula) {
    const { data, error } = await window.supabaseClient
      .from('employees')
      .select('id, nombre, activo, fecha_salida, motivo_renuncia')
      .eq('cedula', cedula)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return data;
  },

  // Todos los registros (activo + inactivos) de una cédula, del más
  // antiguo al más reciente -- para pintar "Historial de vinculación" en
  // la ficha del empleado (ver _cargarHistorialVinculacion en empleados.js).
  // Más de una fila significa reingreso: alguien que ya trabajó acá, se
  // fue, y volvió a ser contratado (ver employees_cedula_activo_unique en
  // schema.sql, que permite varios inactivos con la misma cédula).
  async getHistorialVinculacion(cedula) {
    const { data, error } = await window.supabaseClient
      .from('employees')
      .select('id, nombre, cargo, area, activo, fecha_salida, motivo_renuncia, perfil_sociodemografico ( fecha_ingreso )')
      .eq('cedula', cedula)
      .order('created_at', { ascending: true });
    if (error) throw error;
    return data;
  },

  // Base/afiliado al que está asignado un vehículo, para autocompletar el
  // campo "Base" en vivo apenas se digita el número interno (en vez de
  // esperar a guardar y que lo corrija el trigger sync_employee_base_from_vehiculo).
  async buscarBaseVehiculo(numeroInterno) {
    const { data, error } = await window.supabaseClient
      .from('vehiculo_bases')
      .select('base')
      .eq('numero_interno', numeroInterno)
      .maybeSingle();
    if (error) throw error;
    return data ? data.base : null;
  },

  // Comparendos (infracciones de tránsito) y accidentes por cédula, para el
  // Paz y Salvo -- a diferencia de los siniestros (Google Sheet externo),
  // este dato sí vive en Supabase porque el usuario lo sube a mano cada
  // cierto tiempo (ver sql/accidentes_infracciones_import_*.sql).
  async buscarInfraccionesPorCedula(cedula) {
    const { data, error } = await window.supabaseClient
      .from('infracciones_transito')
      .select('comparendo_nro, fecha_comparendo, codigo_infraccion, infraccion, tipo_comparendo, placa')
      .eq('cedula', cedula)
      .order('fecha_comparendo', { ascending: false });
    if (error) throw error;
    return data;
  },

  async buscarAccidentesPorCedula(cedula) {
    const { data, error } = await window.supabaseClient
      .from('accidentes_transito')
      .select('nro_croquis, fecha_accidente, clase_accidente, gravedad_accidente, direccion, placa')
      .eq('cedula', cedula)
      .order('fecha_accidente', { ascending: false });
    if (error) throw error;
    return data;
  },

  // Todos los comparendos/accidentes (no filtrados por una cédula puntual),
  // para la vista de estadísticas de Siniestros de tránsito.
  async getInfraccionesTransito() {
    const { data, error } = await window.supabaseClient
      .from('infracciones_transito')
      .select('comparendo_nro, fecha_comparendo, placa, codigo_infraccion, infraccion, tipo_comparendo, cedula, nombre_infractor')
      .order('fecha_comparendo', { ascending: false });
    if (error) throw error;
    return data;
  },

  async getAccidentesTransito() {
    const { data, error } = await window.supabaseClient
      .from('accidentes_transito')
      .select('nro_croquis, fecha_accidente, direccion, placa, clase_accidente, gravedad_accidente, cedula, nombre_infractor')
      .order('fecha_accidente', { ascending: false });
    if (error) throw error;
    return data;
  },

  // Parque automotor: se lee de flota_vehiculos/flota_documentos_estado, las
  // tablas reales del "Portal de Documentos" que usan los coordinadores de
  // ruta (programa aparte, mismo proyecto de Supabase) -- ahí es donde
  // realmente se suben los PDF/fotos de SOAT, tecnomecánica, tarjeta de
  // operación y mantenimiento preventivo, con storage_path apuntando al
  // archivo real en el bucket "flota-documentos". La tabla vieja
  // parque_automotor (un import congelado, sin los archivos reales) ya no
  // se usa acá.
  async getFlotaVehiculos() {
    const { data, error } = await window.supabaseClient
      .from('flota_vehiculos')
      .select('*')
      .order('placa');
    if (error) throw error;
    return data;
  },

  // flota_documentos_estado es una vista: un renglón por documento (placa +
  // tipo) con el estado de vencimiento ya calculado (VENCIDO/POR_VENCER/
  // VIGENTE/SIN_FECHA, mismo umbral de 30 días que se usaba acá) y el
  // storage_path si ya se subió el archivo real.
  async getFlotaDocumentosEstado() {
    const { data, error } = await window.supabaseClient
      .from('flota_documentos_estado')
      .select('*');
    if (error) throw error;
    return data;
  },

  // Guarda (o registra por primera vez) un documento de un vehículo.
  //
  // OJO: flota_documentos es del "Portal de Documentos", otra aplicación
  // sobre el mismo Supabase. Hasta ahora el ERP solo la leía. Se escribe
  // respetando lo que ese programa ya espera:
  //
  // - La ruta del archivo sigue su mismo formato, PLACA/TIPO/<epoch>_<nombre>,
  //   para que sus pantallas lo sigan encontrando.
  // - nombre_archivo_original guarda el nombre con el que llegó el archivo.
  // - No se tocan subido_por_conductor ni revisado: son de SU flujo (el
  //   conductor sube, alguien revisa) y el ERP no tiene por qué opinar.
  //
  // El archivo viejo NO se borra del bucket: si el guardado de la fila falla
  // despues de subir, quedarse sin el documento anterior seria peor que
  // dejar un archivo suelto que ya nadie referencia.
  async guardarDocumentoFlota({ id = null, placa, tipo, fechaVencimiento, file = null }) {
    const fila = {
      placa: String(placa || '').trim().toUpperCase(),
      tipo,
      fecha_vencimiento: fechaVencimiento || null,
    };

    if (file) {
      const extension = (file.name.split('.').pop() || 'pdf').toLowerCase();
      const limpio = file.name.replace(/[^A-Za-z0-9._-]+/g, '_');
      const ruta = `${fila.placa}/${tipo}/${Math.floor(Date.now() / 1000)}_${limpio || 'documento.' + extension}`;
      const { error: errorSubida } = await window.supabaseClient.storage
        .from('flota-documentos')
        .upload(ruta, file, { contentType: file.type || undefined });
      if (errorSubida) throw errorSubida;
      fila.storage_path = ruta;
      fila.nombre_archivo_original = file.name;
    }

    if (id) {
      // updated_at a mano: es columna de otra aplicación y no se sabe si
      // tiene trigger propio. Ponerla de más no rompe nada; no ponerla
      // dejaría la fila como si nadie la hubiera tocado.
      const { error } = await window.supabaseClient
        .from('flota_documentos')
        .update({ ...fila, updated_at: new Date().toISOString() })
        .eq('id', id);
      if (error) throw error;
      return id;
    }

    const { data, error } = await window.supabaseClient
      .from('flota_documentos')
      .insert(fila)
      .select('id')
      .single();
    if (error) throw error;
    return data.id;
  },

  // URL firmada (expira pronto, el bucket es privado) para abrir/descargar
  // el documento real de un vehículo.
  async getUrlDocumentoFlota(storagePath) {
    const { data, error } = await window.supabaseClient
      .storage.from('flota-documentos')
      .createSignedUrl(storagePath, 300);
    if (error) throw error;
    return data.signedUrl;
  },

  // Historia de flota_vehiculos y flota_documentos. La escribe un disparador
  // en la base (sql/flota_auditoria_interno_2026-12-28.sql), venga el cambio
  // del ERP, del Portal de Documentos o de SQL directo: por eso aqui solo se
  // lee. Sin placa trae lo ultimo de toda la flota.
  //
  // Con placa son dos consultas y no una: un documento que se paso a otra
  // placa queda guardado con la placa NUEVA, y sin la segunda consulta el
  // vehiculo del que salio no mostraria que se lo quitaron.
  async getAuditoriaFlota({ placa = null, limite = 500 } = {}) {
    const columnas = 'id, creado_en, tabla, accion, placa, documento_id, documento_tipo, cambios, quien_email, quien_nombre, quien_rol, motivo, operacion';
    const consulta = () => window.supabaseClient
      .from('kardex_flota_auditoria')
      .select(columnas)
      .order('creado_en', { ascending: false })
      .order('id', { ascending: false })
      .limit(limite);
    if (!placa) {
      const { data, error } = await consulta();
      if (error) throw error;
      return data || [];
    }
    const [propios, salieron] = await Promise.all([
      consulta().eq('placa', placa),
      consulta().eq('cambios->placa->>antes', placa),
    ]);
    if (propios.error) throw propios.error;
    if (salieron.error) throw salieron.error;
    const porId = new Map();
    [...(propios.data || []), ...(salieron.data || [])].forEach((f) => porId.set(f.id, f));
    return [...porId.values()].sort((a, b) => (b.creado_en > a.creado_en ? 1 : b.creado_en < a.creado_en ? -1 : b.id - a.id));
  },

  // Deja un interno en una placa. Quien lo tenia queda desvinculado y sin
  // operar (con su interno: es su historia), y la placa queda vinculada y
  // operando. Lo hace la base en una sola operacion, que pide el permiso de
  // editar en Parque automotor y deja el motivo en la auditoria. La placa no
  // se cambia nunca. vehiculoNuevo ({marca, modelo, clase}) solo hace falta
  // si la placa todavia no esta en la flota.
  async asignarInternoFlota({ placa, interno, motivo, vehiculoNuevo = null }) {
    const { data, error } = await window.supabaseClient.rpc('kardex_flota_asignar_interno', {
      p_placa: placa,
      p_interno: interno,
      p_motivo: motivo,
      p_vehiculo_nuevo: vehiculoNuevo,
    });
    if (error) throw error;
    return data;
  },

  // Crea el empleado a partir de los datos ya digitados del aspirante (nombre,
  // cédula, cargo al que aspiraba) y deja el vínculo guardado en
  // aspirantes.employee_id -- así no se puede convertir dos veces por error
  // y la lista de Aspirantes puede mostrar "Ya es empleado" en vez del botón.
  // Un reingreso (alguien que ya trabajó acá) crea un registro NUEVO -- el
  // historial inactivo anterior se deja intacto, sin reactivarlo ni
  // mezclarlo (ver buscarEmpleadosPorCedula, usado en aspirantes.js para
  // avisar antes de llegar acá).
  async convertirAspiranteAEmpleado(aspirante) {
    const empleado = await this.createEmployee({
      nombre: aspirante.nombre,
      cedula: aspirante.cedula,
      cargo: aspirante.cargo_aspirado || null,
      area: aspirante.area_aspirada || null,
      activo: true,
    });
    const { error } = await window.supabaseClient
      .from('aspirantes')
      .update({ employee_id: empleado.id, updated_at: new Date().toISOString() })
      .eq('id', aspirante.id);
    if (error) throw error;
    return empleado;
  },

  // "Seleccionar" en un solo paso: marca Contratado y convierte a empleado
  // de una vez, en vez de los dos pasos separados de antes. Ojo: esto NO es
  // la aprobación final del perfil (ver aprobarPerfilEmpleado) -- es elegir
  // a este candidato y dejarle listo el link para que llene sus datos.
  async seleccionarAspirante(aspirante) {
    await this.updateAspiranteEstado(aspirante.id, 'Contratado');
    return this.convertirAspiranteAEmpleado(aspirante);
  },

  // Aprobación final: la hace Gestión Humana una vez el empleado ya
  // diligenció su perfil por el link público y lo revisaron. Queda quién y
  // cuándo para trazabilidad. guardarPerfilPublico() limpia estos dos
  // campos automáticamente si la persona vuelve a guardar algo después --
  // la aprobación debe corresponder siempre a los datos vigentes.
  async aprobarPerfilEmpleado(employeeId) {
    const nombre = await this.getMyDisplayName();
    const { error } = await window.supabaseClient
      .from('employees')
      .update({ perfil_aprobado_at: new Date().toISOString(), perfil_aprobado_por: nombre })
      .eq('id', employeeId);
    if (error) throw error;
    this.invalidarPadron();
  },

  async quitarAprobacionPerfil(employeeId) {
    const { error } = await window.supabaseClient
      .from('employees')
      .update({ perfil_aprobado_at: null, perfil_aprobado_por: null })
      .eq('id', employeeId);
    if (error) throw error;
    this.invalidarPadron();
  },

  // Revierte una aprobación: borra el empleado que se había creado
  // (contactos/hijos/perfil se van solos por el "on delete cascade" de esas
  // tablas) y deja al aspirante en el estado indicado -- "En proceso" si fue
  // un clic por error y se quiere retomar, o "Descartado" si a mitad del
  // proceso resultó que no sigue. Si el empleado ya tiene movimientos de
  // dotación registrados, el borrado falla por la relación en
  // kardex_movements -- eso es a propósito, evita perder historial real.
  async revertirAprobacion(aspirante, estadoDestino) {
    const { error: delError } = await window.supabaseClient
      .from('employees')
      .delete()
      .eq('id', aspirante.employee_id);
    if (delError) throw delError;
    this.invalidarPadron();
    const { error } = await window.supabaseClient
      .from('aspirantes')
      .update({ employee_id: null, estado: estadoDestino, updated_at: new Date().toISOString() })
      .eq('id', aspirante.id);
    if (error) throw error;
  },

  // ---- Perfil público (autodiligenciamiento por el nuevo empleado) ----------

  // Sin sesión iniciada: se llama desde perfil-publico.html. La validación
  // de que la cédula corresponda al employee_id del link (y la edad mínima)
  // las hace la función (security definer) del lado del servidor, no el
  // cliente -- ver sql/perfil_publico.sql. La función devuelve un solo
  // objeto jsonb con casi todo el perfil sociodemográfico + contactos de
  // emergencia, para no tener que declarar cada campo en la firma.
  async obtenerPerfilPublico(employeeId, cedula) {
    const { data, error } = await window.supabaseClient
      .rpc('perfil_publico_obtener', { p_employee_id: employeeId, p_cedula: cedula });
    if (error) throw error;
    return data;
  },

  // perfil: objeto plano con las claves de perfil_sociodemografico/telefono
  // que aplican al autodiligenciamiento. contactos: arreglo {nombre,
  // parentesco, telefono} (reemplaza los existentes, igual que
  // saveContactosEmergencia). fotoUrl: el path ya subido con
  // uploadFotoPublico, o null si no se tocó la foto en este guardado.
  async guardarPerfilPublico(employeeId, cedula, perfil, contactos, hijos, fotoUrl) {
    const { error } = await window.supabaseClient.rpc('perfil_publico_guardar', {
      p_employee_id: employeeId,
      p_cedula: cedula,
      p_perfil: perfil,
      p_contactos: contactos || [],
      p_hijos: hijos || [],
      p_foto_url: fotoUrl || null,
    });
    if (error) throw error;
    this.invalidarPadron();
  },

  // Historial de perfil_publico_guardar() para un empleado: qué campo
  // cambió, con qué valor antes y después, cada vez que alguien guarda
  // desde el link público. Solo lectura (RLS: authenticated), las filas las
  // crea únicamente esa función (security definer).
  async getAuditoriaPerfilPublico(employeeId) {
    const { data, error } = await window.supabaseClient
      .from('perfil_publico_auditoria')
      .select('*')
      .eq('employee_id', employeeId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return data;
  },

  // Sube la foto vía Edge Function (subir-foto-perfil-publico) en vez de
  // Storage directo -- Supabase rechaza cualquier insert/update del rol
  // anon en un bucket privado sin importar qué digan las policies (se
  // confirmó contra producción: incluso una policy "to public, with check
  // (true)" fallaba iguial, mientras que el mismo request contra un bucket
  // público sí funcionaba -- es una restricción de la plataforma). La
  // función usa el service role del lado del servidor para poder escribir
  // en el bucket privado, y valida que employeeId corresponda a un
  // empleado real antes de guardar. Ruta fija ("perfil-publico/<id>.jpg")
  // para que volver a subir reemplace la anterior.
  async uploadFotoPublico(employeeId, blob) {
    const { data, error } = await window.supabaseClient.functions.invoke('subir-foto-perfil-publico', {
      body: blob,
      headers: { 'Content-Type': 'image/jpeg', 'x-employee-id': employeeId },
    });
    if (error) throw error;
    if (!data?.ok) throw new Error(data?.message || 'No se pudo subir la foto.');
    return data.path;
  },

  // ---- Lineas celulares -----------------------------------------------------

  // Todo el inventario de una: son ~40 lineas, no vale la pena paginar ni
  // filtrar en el servidor. Trae la asignacion vigente embebida para no
  // pedir el historico completo solo para pintar el listado.
  async getLineas() {
    const { data, error } = await window.supabaseClient
      .from('kardex_lineas')
      .select('*, kardex_lineas_contratos ( numero, operador, fecha_fin_permanencia )')
      .order('numero');
    if (error) throw error;
    return data;
  },

  async getLineasContratos() {
    const { data, error } = await window.supabaseClient
      .from('kardex_lineas_contratos')
      .select('*')
      .order('numero');
    if (error) throw error;
    return data;
  },

  // Facturas con su detalle: alimenta el costo por linea y la alerta de
  // fecha de pago. Sin paginar por el mismo motivo que arriba (5 contratos
  // x 12 meses = 60 filas al ano).
  async getLineasFacturas() {
    const { data, error } = await window.supabaseClient
      .from('kardex_lineas_facturas')
      .select('*, kardex_lineas_factura_detalle ( * )')
      .order('periodo', { ascending: false });
    if (error) throw error;
    return data;
  },

  async getLineaHistorial(numero) {
    const [asignaciones, estados] = await Promise.all([
      window.supabaseClient.from('kardex_lineas_asignaciones')
        .select('*').eq('linea_numero', numero).order('desde', { ascending: false }),
      window.supabaseClient.from('kardex_lineas_estados')
        .select('*').eq('linea_numero', numero).order('fecha', { ascending: false }),
    ]);
    if (asignaciones.error) throw asignaciones.error;
    if (estados.error) throw estados.error;
    return { asignaciones: asignaciones.data, estados: estados.data };
  },

  async guardarLinea(linea, esNueva) {
    const fila = { ...linea, updated_at: new Date().toISOString(), actualizado_por: window.APP_EMAIL || null };
    const q = esNueva
      ? window.supabaseClient.from('kardex_lineas').insert(fila)
      : window.supabaseClient.from('kardex_lineas').update(fila).eq('numero', linea.numero);
    const { error } = await q;
    if (error) throw error;
  },

  // Las dos de abajo van por RPC y no por update directo: cada una son varias
  // escrituras que tienen que pasar juntas (cerrar la asignacion anterior y
  // abrir la nueva; dejar el renglon de historico y mover el estado). Ver
  // sql/lineas_celulares_2026-09-25.sql.
  async asignarLinea(numero, responsable, cargo, employeeId, desde, motivo) {
    const { error } = await window.supabaseClient.rpc('kardex_linea_asignar', {
      p_linea: numero,
      p_responsable: responsable,
      p_cargo: cargo || null,
      p_employee_id: employeeId || null,
      p_desde: desde,
      p_motivo: motivo || null,
    });
    if (error) throw error;
  },

  async cambiarEstadoLinea(numero, estado, fecha, motivo) {
    const { error } = await window.supabaseClient.rpc('kardex_linea_cambiar_estado', {
      p_linea: numero, p_estado: estado, p_fecha: fecha, p_motivo: motivo || null,
    });
    if (error) throw error;
  },

  async guardarContratoLinea(contrato, esNuevo) {
    const q = esNuevo
      ? window.supabaseClient.from('kardex_lineas_contratos').insert(contrato)
      : window.supabaseClient.from('kardex_lineas_contratos')
          .update({ ...contrato, updated_at: new Date().toISOString() }).eq('numero', contrato.numero);
    const { error } = await q;
    if (error) throw error;
  },

  // Crea el mes copiando el anterior (ver sql/lineas_facturas_mes_2026-09-25.sql).
  // Devuelve el id de la factura nueva.
  async crearFacturaLinea(contrato, periodo, fechaFactura, fechaVencimiento, copiar) {
    const { data, error } = await window.supabaseClient.rpc('kardex_linea_factura_crear', {
      p_contrato: contrato || null,
      p_periodo: periodo,
      p_fecha_factura: fechaFactura || null,
      p_fecha_vencimiento: fechaVencimiento || null,
      p_copiar: copiar !== false,
    });
    if (error) throw error;
    return data;
  },

  async agregarLineaAFactura(facturaId, numero, total) {
    const { error } = await window.supabaseClient.rpc('kardex_linea_factura_agregar_linea', {
      p_factura: facturaId, p_linea: numero, p_total: total ?? null,
    });
    if (error) throw error;
  },

  // Guarda de una sola vez los valores que contabilidad corrigio. Va por
  // upsert y no por un update por fila: son ~40 renglones y hacerlos uno por
  // uno deja el mes a medio guardar si se corta la conexion a la mitad.
  async guardarDetalleFactura(filas) {
    if (!filas.length) return;
    const { error } = await window.supabaseClient
      .from('kardex_lineas_factura_detalle')
      .upsert(filas, { onConflict: 'factura_id,linea_numero' });
    if (error) throw error;
  },

  async borrarFacturaLinea(id) {
    const { error } = await window.supabaseClient
      .from('kardex_lineas_facturas').delete().eq('id', id);
    if (error) throw error;
  },

  async guardarFacturaLinea(factura) {
    const { error } = await window.supabaseClient
      .from('kardex_lineas_facturas')
      .update({ ...factura, updated_at: new Date().toISOString() })
      .eq('id', factura.id);
    if (error) throw error;
  },

  // ---- Mi perfil (autoservicio DENTRO de la app, con sesión) ----------------

  // Mismo perfil que el link público, pero el servidor resuelve de quién es
  // por el correo del JWT en vez de pedir la cédula (ver
  // sql/mi_perfil_2026-09-22.sql). Devuelve también employee_id, que hace
  // falta para subir la foto.
  async getMiPerfil() {
    const { data, error } = await window.supabaseClient.rpc('kardex_mi_perfil_obtener');
    if (error) throw error;
    return data;
  },

  // fotoNueva es un booleano, no la ruta: la arma el servidor con el id que
  // él mismo resolvió, para que una cuenta no pueda dejar su foto_url
  // apuntando al archivo de otra persona.
  async guardarMiPerfil(perfil, contactos, hijos, fotoNueva) {
    const { error } = await window.supabaseClient.rpc('kardex_mi_perfil_guardar', {
      p_perfil: perfil,
      p_contactos: contactos || [],
      p_hijos: hijos || [],
      p_foto_nueva: !!fotoNueva,
    });
    if (error) throw error;
    this.invalidarPadron();
  },

  // Solo nombre + fecha de nacimiento: corre en cada carga de la app para
  // decidir si toca saludar. Devuelve null si la cuenta no es de un empleado
  // activo (las administrativas no lo son).
  async getMiCumpleanos() {
    const { data, error } = await window.supabaseClient.rpc('kardex_mi_cumpleanos');
    if (error) throw error;
    return data;
  },

  // ---- Perfil del usuario logueado ------------------------------------------

  async getMyProfile() {
    const { data: { user } } = await window.supabaseClient.auth.getUser();
    if (!user) return null;
    const { data, error } = await window.supabaseClient
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .maybeSingle();
    if (error) throw error;
    return data;
  },

  // Nombre para mostrar/guardar como "quien registró" un movimiento. Cae a
  // profiles.full_name/username, y si nadie llenó esa fila (pasa seguido:
  // profiles es una tabla compartida con otro sistema, ver README), al
  // correo de la sesión -- así el Excel de Historial siempre identifica a
  // la persona en vez de mostrar el genérico "Usuario" para todos.
  async getMyDisplayName() {
    const [profile, { data }] = await Promise.all([
      this.getMyProfile(),
      window.supabaseClient.auth.getUser(),
    ]);
    return (profile && (profile.full_name || profile.username)) || data.user?.email || 'Usuario';
  },

  // ---- Empleados ------------------------------------------------------------

  // ---- Caché del padrón de empleados ---------------------------------------
  //
  // 14 vistas llaman getEmployees() y otras 8 getEmployeesConPerfil(). Hasta el
  // 2026-12-12 cada llamada volvía a bajar el padrón entero: 761 kB la lista
  // pelada, 1,9 MB la que trae perfil, contactos e hijos. Ir de Empleados a
  // Rotación y volver eran tres descargas del mismo dato. Medido sobre cinco
  // meses de pg_stat_statements: 3.426 llamadas al RPC con perfil, unos 6,4 GB,
  // dos tercios de todo lo que esta app descarga.
  //
  // Vive en memoria y NO en sessionStorage a propósito: son datos personales de
  // 1.222 personas (cédula, salario, teléfono) y no tienen por qué quedar
  // escritos en el navegador; así se van solos al recargar la página.
  //
  // Se vacía de dos maneras, porque cada una tapa el hueco de la otra:
  //   - invalidarPadron(), que llama todo método de acá que escriba en
  //     employees o en el perfil -- cubre lo que hace esta pestaña, que es lo
  //     que el usuario nota en el momento;
  //   - por tiempo (PADRON_TTL_MS), que es lo único capaz de enterarse de un
  //     cambio hecho desde otra pestaña, por otra persona, o por algo que
  //     escriba employees sin pasar por este archivo (el barrido de Sonar, por
  //     ejemplo, que lo hace desde una Edge Function).
  //
  // Guarda la PROMESA y no solo el resultado: hay pantallas que piden el padrón
  // dentro de un Promise.all a la vez que contratos-alertas.js, y sin esto dos
  // llamadas simultáneas disparaban dos descargas idénticas.
  _padron: null,

  _padronLeer(clave) {
    if (!this._padron) return null;
    const entrada = this._padron.get(clave);
    if (!entrada) return null;
    if (Date.now() > entrada.vence) {
      this._padron.delete(clave);
      return null;
    }
    return entrada.promesa;
  },

  _padronGuardar(clave, promesa) {
    if (!this._padron) this._padron = new Map();
    this._padron.set(clave, { vence: Date.now() + PADRON_TTL_MS, promesa });
    // Una descarga que falla no se queda guardada: si se cacheara la promesa
    // rechazada, el mismo error se repetiría cinco minutos sin reintentar una
    // sola vez -- justo lo contrario de lo que espera quien le da a recargar.
    promesa.catch(() => {
      if (this._padron && this._padron.get(clave)?.promesa === promesa) this._padron.delete(clave);
    });
    return promesa;
  },

  // Pública a propósito: la puede llamar cualquier pantalla que escriba en
  // employees sin pasar por este archivo.
  invalidarPadron() {
    if (this._padron) this._padron.clear();
  },

  // Mismo límite de 1000 filas por consulta que getEmployeesConPerfil -- ver
  // el comentario ahí para el detalle.
  //
  // Devuelve una copia del arreglo (slice) pero NO de los objetos: el arreglo
  // se copia para que una pantalla no pueda reordenar ni recortar la lista que
  // van a leer las demás, y los objetos se comparten a propósito, para que
  // cuando Empleados actualice sonar_synced_at tras registrar a alguien en
  // Sonar el resto de pantallas vea ese mismo dato.
  async getEmployees({ onlyActive = false } = {}) {
    const clave = `empleados:${onlyActive ? 'activos' : 'todos'}`;
    const promesa = this._padronLeer(clave) || this._padronGuardar(clave, (async () => {
      const PAGE_SIZE = 1000;
      let empleados = [];
      let desde = 0;
      for (;;) {
        let query = window.supabaseClient.from('employees').select('*').order('nombre').range(desde, desde + PAGE_SIZE - 1);
        if (onlyActive) query = query.eq('activo', true);
        const { data, error } = await query;
        if (error) throw error;
        empleados = empleados.concat(data);
        if (data.length < PAGE_SIZE) break;
        desde += PAGE_SIZE;
      }
      return empleados;
    })());
    return (await promesa).slice();
  },

  async createEmployee(employee) {
    const { data, error } = await window.supabaseClient
      .from('employees')
      .insert(employee)
      .select()
      .single();
    if (error) throw error;
    this.invalidarPadron();
    return data;
  },

  // Suelta a quien estuviera marcado como el que firma los documentos
  // disciplinarios. Se llama ANTES de marcar a otro: la base solo deja una
  // marcada a la vez (indice employees_firma_disciplinarios_unica, ver
  // sql/firmante_disciplinarios_2026-12-10.sql), asi que al reves el update
  // chocaria contra el indice en vez de relevar a nadie.
  async soltarFirmanteDisciplinarios(exceptoId = null) {
    let query = window.supabaseClient
      .from('employees')
      .update({ firma_disciplinarios: false })
      .eq('firma_disciplinarios', true);
    if (exceptoId) query = query.neq('id', exceptoId);
    const { error } = await query;
    if (error) throw error;
    this.invalidarPadron();
  },

  async updateEmployee(id, changes) {
    const { data, error } = await window.supabaseClient
      .from('employees')
      .update(changes)
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    this.invalidarPadron();
    return data;
  },

  // ---- Incapacidades -------------------------------------------------------
  // Se registran y se corrigen dentro de Kardex. Hasta el 2026-11-17 eran una
  // copia de solo lectura de un Google Sheet de Gestión Humana; las 553 filas
  // históricas siguen ahí, marcadas con origen = 'SHEET', y ya se pueden
  // corregir como cualquier otra.
  //
  // Ver sql/incapacidades_2026-11-16.sql. La tabla kardex_incapacidades NO se
  // puede consultar directo -- no tiene policy de lectura, a propósito: trae
  // el diagnóstico de cada persona, que es dato de salud. La única puerta es
  // esta función, que arma la respuesta SIN las claves del diagnóstico salvo
  // que quien pregunte sea admin o esté en el grupo GESTION HUMANA.
  //
  // Por eso el cliente NUNCA decide si muestra el diagnóstico: si la clave no
  // vino, es que no le corresponde verla. Esconderlo acá no serviría -- el
  // dato ya habría viajado y se vería en la pestaña de red del navegador.
  async getIncapacidades({ desde = null, hasta = null } = {}) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_incapacidades_listar', { p_desde: desde, p_hasta: hasta });
    if (error) throw error;
    return data || [];
  },

  // Solo conteos por mes: ni nombres, ni cédulas, ni diagnósticos. Es lo que
  // alimenta el ausentismo del Informe de Gestión.
  // Indicador 2 (ausentismo) desde las novedades de nomina -- el reporte de
  // Buk que carga Gestion Humana. Reemplaza a consultarAusentismo(), que
  // medía turnos sin marcación y solo cubría a un tercio de la planta.
  // Ver sql/novedades_ausentismo_2026-12-21.sql.
  async getIndicadorAusentismo(meses = 12) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_gh_indicador_ausentismo', { p_meses: meses });
    if (error) throw error;
    return data || [];
  },

  // ---- Accidentalidad laboral (indicador 8) ----
  // Ver sql/accidentalidad_2026-12-21.sql.

  async getAccidentes() {
    const { data, error } = await window.supabaseClient
      .from('kardex_accidentes')
      .select('*')
      .order('fecha_accidente', { ascending: false });
    if (error) throw error;
    return data || [];
  },

  async getIndicadorAccidentalidad(meses = 12) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_gh_indicador_accidentalidad', { p_meses: meses });
    if (error) throw error;
    return data || [];
  },

  async getAccidentesMortalesAnio(anio = null) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_gh_accidentes_mortales_anio', { p_anio: anio });
    if (error) throw error;
    return (data || [])[0] || null;
  },

  // Guardar e insertar van por la tabla con RLS, no por un RPC: las policies
  // de agregar/editar ya piden el permiso del módulo, así que no hay nada que
  // un RPC pudiera comprobar que la base no compruebe sola.
  async guardarAccidente(id, datos) {
    const sb = window.supabaseClient;
    if (id) {
      const { error } = await sb.from('kardex_accidentes')
        .update({
          ...datos,
          actualizado_por: (await sb.auth.getUser()).data?.user?.id || null,
          actualizado_en: new Date().toISOString(),
        })
        .eq('id', id);
      if (error) throw error;
      return;
    }
    const { data: userData } = await sb.auth.getUser();
    const { error } = await sb.from('kardex_accidentes').insert({
      ...datos,
      registrado_por: userData?.user?.id || null,
      registrado_por_nombre: await this.getMyDisplayName().catch(() => null),
    });
    if (error) throw error;
  },

  async borrarAccidente(id) {
    const { error } = await window.supabaseClient
      .from('kardex_accidentes').delete().eq('id', id);
    if (error) throw error;
  },

  async getIncapacidadesPorMes({ desde = null, hasta = null } = {}) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_incapacidades_por_mes', { p_desde: desde, p_hasta: hasta });
    if (error) throw error;
    return data || [];
  },

  // Qué puede hacer esta cuenta en Incapacidades. Se pregunta al servidor en
  // vez de deducirlo del rol en el navegador: la respuesta tiene que venir
  // de quien de verdad decide.
  //
  // Esto SOLO sirve para pintar u ocultar botones. Quien de verdad manda son
  // kardex_incapacidad_guardar/borrar, que vuelven a comprobarlo -- esconder
  // un botón no protege nada, cualquiera puede llamar a la API a mano.
  //
  // Si falla, se devuelve todo en false: ante la duda, la pantalla se queda
  // en modo consulta en vez de ofrecer botones que luego van a fallar.
  async getIncapacidadesPermisos() {
    const vacio = { ver: false, registrar: false, editar: false, borrar: false, diagnostico: false };
    try {
      const { data, error } = await window.supabaseClient.rpc('kardex_incapacidades_permisos');
      if (error) return vacio;
      return { ...vacio, ...(data || {}) };
    } catch (_) {
      return vacio;
    }
  },

  // Registrar una incapacidad nueva, o corregir una registrada en Kardex.
  // Los días NO se mandan: los calcula el servidor a partir de las fechas
  // (ver sql/incapacidades_registro_2026-11-17.sql). Mandarlos sería repetir
  // el error del sheet, donde se escriben a mano y a veces salen negativos.
  async guardarIncapacidad(datos) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_incapacidad_guardar', { p_datos: datos });
    if (error) throw new Error(error.message || 'No se pudo guardar la incapacidad.');
    return data;
  },

  async borrarIncapacidad(id) {
    const { error } = await window.supabaseClient
      .rpc('kardex_incapacidad_borrar', { p_id: id });
    if (error) throw new Error(error.message || 'No se pudo borrar la incapacidad.');
  },

  // Buscar en la CIE-10 del Ministerio de Salud (tabla de referencia de
  // SISPRO), por código o por palabras. Solo responde a las cuentas que
  // pueden poner diagnósticos. Ver sql/incapacidades_cie10_2026-12-22.sql.
  async buscarCie10(q, limite = 30) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_cie10_buscar', { p_q: q, p_limite: limite });
    if (error) throw new Error(error.message || 'No se pudo buscar en la CIE-10.');
    return data || [];
  },

  // El paso de SST: pone, cambia o quita (codigo vacío) el diagnóstico de
  // una incapacidad que ya registró Nómina. Toca SOLO el diagnóstico, y el
  // nombre lo pone el catálogo en el servidor, no lo que se mande desde aquí.
  async ponerDiagnosticoIncapacidad(id, codigo) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_incapacidad_diagnostico', { p_id: id, p_codigo: codigo || null });
    if (error) throw new Error(error.message || 'No se pudo guardar el diagnóstico.');
    return data;
  },

  // Aquí vivía sincronizarIncapacidades(), que volvía a bajar el Google
  // Sheet. Se quitó el 2026-11-17: Gestión Humana dejó de usar el sheet y
  // las incapacidades se registran dentro de Kardex. La Edge Function sigue
  // desplegada pero responde 410 -- volver a correrla pisaría lo que se haya
  // corregido aquí. Ver sql/incapacidades_sin_sheet_2026-11-17.sql.

  // Ausentismo operativo por mes (indicador 2 de Gestión Humana). Lo calcula
  // una Edge Function porque las tablas de turnos y asistencia son del
  // sistema de flota y el cliente del ERP no las puede leer; de allá solo
  // vuelve el agregado por mes, nunca quién faltó.
  async consultarAusentismo(meses = 12) {
    const { data, error } = await window.supabaseClient.functions.invoke('gh-ausentismo', {
      body: { meses },
    });
    if (error) {
      let mensaje = error.message;
      try {
        const body = await error.context?.json();
        if (body?.message) mensaje = body.message;
      } catch (_) {}
      throw new Error(mensaje);
    }
    return data;
  },

  // Llama a la Edge Function que CONSULTA si el conductor ya está registrado
  // en Sonar Telematics, buscando su cédula en todas las flotas de Combuses.
  // No lo da de alta: Sonar no expone ninguna operación para crear
  // conductores (el porqué, comprobado contra el WSDL y contra el servidor,
  // está en la cabecera de sonar-consultar-conductor/index.ts). El alta se
  // hace a mano en la plataforma de Sonar.
  // Las credenciales de Sonar viven como secrets de la función, nunca en el
  // cliente. Requiere sesión activa (auth: 'user').
  // Con registrar=true además lo da de alta, pero solo si la consulta previa
  // (que mira TODAS las flotas) confirma que no está en ninguna: así no se
  // crea el duplicado que Sonar rechaza por cédula repetida.
  async consultarConductorEnSonar(employeeId, registrar = false) {
    const { data, error } = await window.supabaseClient.functions.invoke('sonar-consultar-conductor', {
      body: { employee_id: employeeId, registrar: !!registrar },
    });
    if (error) {
      let mensaje = error.message;
      try {
        const body = await error.context?.json();
        if (body?.message) mensaje = body.message;
      } catch (_) {}
      throw new Error(mensaje);
    }
    return data;
  },

  // ---- Perfil sociodemográfico -----------------------------------------------

  // Solo el employee_id de cada fila que ya tiene perfil cargado -- para
  // marcar "Completo"/"Pendiente" en el listado sin traer los ~20 campos
  // de cada uno de los cientos de empleados de una sola vez.
  async getEmployeeIdsConPerfilSociodemografico() {
    const { data, error } = await window.supabaseClient
      .from('perfil_sociodemografico')
      .select('employee_id');
    if (error) throw error;
    return new Set(data.map((r) => r.employee_id));
  },

  async getPerfilSociodemografico(employeeId) {
    const { data, error } = await window.supabaseClient
      .from('perfil_sociodemografico')
      .select('*')
      .eq('employee_id', employeeId)
      .maybeSingle();
    if (error) throw error;
    return data;
  },

  async savePerfilSociodemografico(employeeId, perfil) {
    const { data, error } = await window.supabaseClient
      .from('perfil_sociodemografico')
      .upsert(
        { ...perfil, employee_id: employeeId, updated_at: new Date().toISOString() },
        { onConflict: 'employee_id' }
      )
      .select()
      .single();
    if (error) throw error;
    this.invalidarPadron();
    return data;
  },

  // Empleados + su perfil sociodemográfico embebido en una sola consulta
  // (relación 1 a 1 por el unique de employee_id) -- para las estadísticas
  // de personal, que necesitan los ~18 campos de cada uno, no solo si
  // existe o no como en getEmployeeIdsConPerfilSociodemografico(). También
  // trae contactos de emergencia e hijos (1 a muchos, PostgREST los
  // devuelve como arreglo) para no tener que pedirlos aparte al abrir cada
  // ficha o formulario de empleado.
  //
  // Pasa por el RPC kardex_empleados_con_perfil (ver
  // sql/columnas_ocultas_empleados_2026-09-18.sql) en vez de un select()
  // directo -- si el admin le ocultó columnas a esta cuenta desde Usuarios,
  // el propio servidor arma la respuesta sin esas claves (no depende de qué
  // pida el cliente). Mismo shape de retorno que antes (array plano con
  // perfil_sociodemografico/contactos_emergencia/hijos_empleado embebidos),
  // así que las vistas que ya la llaman no cambian.
  //
  // El RPC no soporta paginar con .range() como un select() normal, así que
  // recibe límite/desde y se repite el mismo bucle -- PostgREST igual capa
  // en 1000 filas por llamada (límite del lado del servidor, no algo que se
  // pueda subir desde el cliente) -- con más de 1000 empleados en la tabla,
  // sin paginar se perdía en silencio todo lo que quedara después del corte
  // alfabético (ej. apellidos con "V" en adelante), sin ningún error visible.
  // Cacheada igual que getEmployees() -- ver el bloque "Caché del padrón".
  async getEmployeesConPerfil({ onlyActive = true } = {}) {
    const clave = `perfil:${onlyActive ? 'activos' : 'todos'}`;
    const promesa = this._padronLeer(clave) || this._padronGuardar(clave, (async () => {
      const PAGE_SIZE = 1000;
      let empleados = [];
      let desde = 0;
      let camposOcultos = [];
      for (;;) {
        const { data, error } = await window.supabaseClient.rpc('kardex_empleados_con_perfil', {
          p_only_active: onlyActive,
          p_limit: PAGE_SIZE,
          p_offset: desde,
        });
        if (error) throw error;
        empleados = empleados.concat(data.empleados);
        camposOcultos = data.campos_ocultos || [];
        if (data.empleados.length < PAGE_SIZE) break;
        desde += PAGE_SIZE;
      }
      return { empleados, camposOcultos };
    })());
    const { empleados, camposOcultos } = await promesa;
    // camposOcultosEmpleados() se lee DESPUÉS de esta llamada (ver _buildExcel
    // en js/views/empleados.js), así que se vuelve a dejar puesto en cada
    // llamada, también cuando la respuesta salió de la caché -- si solo se
    // hiciera al descargar, la segunda pantalla exportaría columnas que esta
    // cuenta tiene prohibido ver.
    this._camposOcultosEmpleados = new Set(camposOcultos);
    return empleados.slice();
  },

  // Campos que la cuenta actual tiene ocultos en Empleados (ver y
  // descargar) -- se llena como efecto de getEmployeesConPerfil, que
  // siempre se llama antes de usar esto (ver _buildExcel en
  // js/views/empleados.js). Vacío para admin/GESTION HUMANA o cualquier
  // cuenta sin restricción configurada.
  camposOcultosEmpleados() {
    return this._camposOcultosEmpleados || new Set();
  },

  // Columnas ocultas configuradas hoy para un empleado puntual -- para
  // precargar el formulario "Editar permisos" en Usuarios.
  async getColumnasOcultasEmpleado(employeeId) {
    const { data, error } = await window.supabaseClient
      .from('kardex_columnas_ocultas_empleados')
      .select('campo')
      .eq('employee_id', employeeId);
    if (error) throw error;
    return new Set((data || []).map((f) => f.campo));
  },

  // Mismo patrón borrar-todo-y-reinsertar que guardarPermisosUsuario --
  // más simple que llevar el control de qué campo se marcó/desmarcó.
  // `gestionados` son TODOS los campos que la pantalla que llama sabe ofrecer.
  // Va aparte de `campos` a propósito: la RPC borra solo dentro de esa lista,
  // así que una columna que alguien oculte por SQL y la pantalla no muestre no
  // se destapa al guardar. Antes esto eran un delete y un insert sueltos: si
  // el insert fallaba, la cuenta quedaba viendo todo, y el delete se llevaba
  // también los campos que la pantalla no conoce.
  // Ver sql/columnas_ocultas_guardar_2026-12-03.sql.
  async guardarColumnasOcultasEmpleado(employeeId, campos, gestionados) {
    const { error } = await window.supabaseClient.rpc('kardex_columnas_ocultas_guardar', {
      p_employee_id: employeeId,
      p_campos: campos,
      p_gestionados: gestionados,
    });
    if (error) throw error;
    // Cambia QUÉ columnas devuelve el RPC, no solo los datos: la copia que
    // haya en memoria se armó con la lista de ocultos anterior.
    this.invalidarPadron();
  },

  // ¿Esta cuenta está restringida a solo ver empleados activos? (ver
  // sql/solo_activos_empleados_2026-09-18.sql) -- para precargar el
  // checkbox en "Editar permisos".
  async getSoloActivosEmpleado(employeeId) {
    const { data, error } = await window.supabaseClient
      .from('kardex_restriccion_activos_empleados')
      .select('employee_id')
      .eq('employee_id', employeeId)
      .maybeSingle();
    if (error) throw error;
    return !!data;
  },

  async guardarSoloActivosEmpleado(employeeId, soloActivos) {
    if (soloActivos) {
      const { data: sessionData } = await window.supabaseClient.auth.getSession();
      const { error } = await window.supabaseClient
        .from('kardex_restriccion_activos_empleados')
        .upsert({ employee_id: employeeId, creado_por_email: sessionData?.session?.user?.email || 'desconocido' });
      if (error) throw error;
    } else {
      const { error } = await window.supabaseClient
        .from('kardex_restriccion_activos_empleados')
        .delete()
        .eq('employee_id', employeeId);
      if (error) throw error;
    }
    // Afuera del if/else: las dos ramas cambian si el padrón viene filtrado
    // a solo activos o completo.
    this.invalidarPadron();
  },

  // ---- Contactos de emergencia e hijos ---------------------------------------

  // Ambas son listas (un empleado puede tener varios), así que en vez de un
  // upsert por fila se reemplaza todo de una vez: se borran las filas
  // existentes del empleado y se insertan las actuales -- más simple que
  // llevar el control de cuáles filas cambiaron/se borraron desde un
  // formulario con filas que se agregan y quitan libremente.
  async saveContactosEmergencia(employeeId, contactos) {
    const { error: delError } = await window.supabaseClient
      .from('contactos_emergencia')
      .delete()
      .eq('employee_id', employeeId);
    if (delError) throw delError;
    // Acá y no al final: el borrado ya dejó el padrón desactualizado, y
    // abajo hay un return temprano cuando no queda nada que insertar.
    this.invalidarPadron();
    if (!contactos.length) return;
    const { error } = await window.supabaseClient
      .from('contactos_emergencia')
      .insert(contactos.map((c) => ({ ...c, employee_id: employeeId })));
    if (error) throw error;
  },

  async saveHijosEmpleado(employeeId, hijos) {
    const { error: delError } = await window.supabaseClient
      .from('hijos_empleado')
      .delete()
      .eq('employee_id', employeeId);
    if (delError) throw delError;
    // Acá y no al final: el borrado ya dejó el padrón desactualizado, y
    // abajo hay un return temprano cuando no queda nada que insertar.
    this.invalidarPadron();
    if (!hijos.length) return;
    const { error } = await window.supabaseClient
      .from('hijos_empleado')
      .insert(hijos.map((h) => ({ ...h, employee_id: employeeId })));
    if (error) throw error;
  },

  // ---- Movimientos (kardex) --------------------------------------------------

  // page/pageSize son opcionales: si no se pasan, trae todo (se usa así
  // para la exportación a Excel, que sí necesita el historial completo).
  // Cuando sí se pasan, se pide el conteo exacto junto con la página para
  // poder mostrar "Página X de Y" sin traer todas las filas al navegador
  // -- importante si hay miles de movimientos (entregas masivas).
  async getMovements({ tipo, employeeId, employeeIds, from, to, fechaEntregaFrom, fechaEntregaTo, page, pageSize } = {}) {
    let query = window.supabaseClient
      .from('kardex_movements')
      .select(`
        *,
        employees ( nombre, cedula, cargo, area, numero_interno, ruta, base ),
        facturas ( numero_factura, fecha_remision ),
        kardex_movement_items (
          id, cantidad, stock_resultante,
          item_variants ( talla, item_categories ( nombre ) )
        )
      `, pageSize ? { count: 'exact' } : {})
      .order('fecha', { ascending: false });

    if (tipo) query = query.eq('tipo', tipo);
    if (employeeId) query = query.eq('employee_id', employeeId);
    // Varias personas de una: es lo que usa el buscador del Historial. El
    // filtro va en la CONSULTA y no sobre lo ya traido, porque el listado
    // viene paginado -- filtrar la pagina visible dejaria por fuera a quien
    // este en la pagina siete, que es justo a quien se esta buscando.
    if (employeeIds) query = query.in('employee_id', employeeIds);
    if (from) query = query.gte('fecha', from);
    if (to) query = query.lte('fecha', to);
    // Filtro por período (Abril/Agosto/Diciembre): usa fecha_entrega, no
    // fecha -- una entrada nunca la tiene, así que con este filtro activo
    // quedan excluidas automáticamente (el período es un concepto que solo
    // aplica a salidas/entregas). Ver Historial._PERIODOS.
    if (fechaEntregaFrom) query = query.gte('fecha_entrega', fechaEntregaFrom);
    if (fechaEntregaTo) query = query.lte('fecha_entrega', fechaEntregaTo);
    if (pageSize) {
      const start = (page - 1) * pageSize;
      query = query.range(start, start + pageSize - 1);
    }

    const { data, error, count } = await query;
    if (error) throw error;

    // created_by/anulado_por apuntan a auth.users, no directamente a
    // profiles, así que no se puede embeber vía PostgREST -- se resuelven
    // aparte. Para created_by esto es solo un respaldo: desde que existe
    // la columna kardex_movements.creado_por_nombre (guardada al momento
    // de registrar, ver DB.getMyDisplayName en entrada.js/salida.js) ya
    // no depende de que profiles tenga el nombre lleno -- este fallback
    // por perfiles solo aplica a movimientos de antes de esa columna.
    const userIds = [...new Set(
      data.flatMap((m) => [m.created_by, m.anulado_por]).filter(Boolean)
    )];
    let perfiles = {};
    if (userIds.length > 0) {
      const { data: profilesData, error: profilesError } = await window.supabaseClient
        .from('profiles')
        .select('id, full_name, username')
        .in('id', userIds);
      if (profilesError) throw profilesError;
      perfiles = Object.fromEntries(
        profilesData.map((p) => [p.id, p.full_name || p.username || 'Usuario'])
      );
    }

    const movements = data.map((m) => ({
      ...m,
      creado_por_nombre: m.creado_por_nombre || (m.created_by ? (perfiles[m.created_by] || 'Usuario') : null),
      anulado_por_nombre: m.anulado_por ? (perfiles[m.anulado_por] || 'Usuario') : null,
    }));

    return { movements, total: pageSize ? count : movements.length };
  },

  // Solo el employee_id de cada salida NO anulada -- para el indicador
  // "Sin dotación entregada" (Personal > Cumpleaños y alertas), sin traer
  // el detalle completo de cada movimiento. Igual que getEmployees, pagina
  // de a 1000: el número de movimientos crece mucho más rápido que el de
  // empleados.
  async getEmployeeIdsConDotacion() {
    const PAGE_SIZE = 1000;
    const ids = new Set();
    let desde = 0;
    for (;;) {
      const { data, error } = await window.supabaseClient
        .from('kardex_movements')
        .select('employee_id')
        .eq('tipo', 'salida')
        .eq('anulado', false)
        .not('employee_id', 'is', null)
        .range(desde, desde + PAGE_SIZE - 1);
      if (error) throw error;
      data.forEach((r) => ids.add(r.employee_id));
      if (data.length < PAGE_SIZE) break;
      desde += PAGE_SIZE;
    }
    return ids;
  },

  // Inserta el encabezado del movimiento y sus líneas. El trigger de la BD
  // actualiza stock_actual y valida que no quede negativo en salidas.
  async createMovement({ header, lines }) {
    const { data: movement, error: movementError } = await window.supabaseClient
      .from('kardex_movements')
      .insert(header)
      .select()
      .single();
    if (movementError) throw movementError;

    const itemsPayload = lines.map((line) => ({
      movement_id: movement.id,
      item_variant_id: line.item_variant_id,
      cantidad: line.cantidad,
    }));

    const { error: itemsError } = await window.supabaseClient
      .from('kardex_movement_items')
      .insert(itemsPayload);
    if (itemsError) throw itemsError;

    return movement;
  },

  async anularMovimiento(movementId) {
    const { error } = await window.supabaseClient.rpc('anular_movimiento', { p_movement_id: movementId });
    if (error) throw error;
  },

  // ---- Storage: firmas y fotos ------------------------------------------------

  // folder es opcional: lo usan los buckets donde cada empleado sube a su
  // propia carpeta (ej. "permisos-soportes", aislado por RLS con
  // storage.foldername -- ver sql/permisos_vacaciones_2026-09-15.sql).
  async uploadToBucket(bucket, blob, extension, folder = null) {
    const path = folder ? `${folder}/${crypto.randomUUID()}.${extension}` : `${crypto.randomUUID()}.${extension}`;
    const { error } = await window.supabaseClient.storage
      .from(bucket)
      .upload(path, blob, { contentType: blob.type || `image/${extension}` });
    if (error) throw error;
    return path;
  },

  // Varias de una sola llamada: una galería de 20 fotos haría 20 viajes de
  // ida y vuelta pidiéndolas de a una. Devuelve un mapa ruta -> url.
  async getSignedUrls(bucket, paths, expiresInSeconds = 3600) {
    if (!paths || !paths.length) return {};
    const { data, error } = await window.supabaseClient.storage
      .from(bucket)
      .createSignedUrls(paths, expiresInSeconds);
    if (error) throw error;
    return Object.fromEntries((data || []).map((d) => [d.path, d.signedUrl]));
  },

  // El archivo en si, no un enlace. Para la citacion en Word hace falta el
  // contenido: las evidencias viajan dentro de la peticion a la Edge
  // Function, porque el navegador tiene que reducirlas antes de mandarlas y
  // un enlace firmado no serviria -- la funcion no usa la service_role key y
  // no puede bajar nada que la cuenta no pueda bajar por si misma.
  async descargarDeBucket(bucket, path) {
    const { data, error } = await window.supabaseClient.storage
      .from(bucket)
      .download(path);
    if (error) throw error;
    return data;
  },

  async getSignedUrl(bucket, path, expiresInSeconds = 3600) {
    if (!path) return null;
    const { data, error } = await window.supabaseClient.storage
      .from(bucket)
      .createSignedUrl(path, expiresInSeconds);
    if (error) throw error;
    return data.signedUrl;
  },

  // ---- Contratos laborales (periodo de prueba y preaviso) ---------------------
  // Ver sql/contratos_laborales_2026-10-22.sql.

  // Las dos cuentas regresivas vienen calculadas de la base, no del
  // navegador: si el reloj del equipo esta corrido, un preaviso "a tiempo"
  // podria estar vencido de verdad.
  async getAlertasContratos(diasPreaviso = 30) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_contratos_alertas', { p_dias_preaviso: diasPreaviso });
    if (error) throw error;
    return data || [];
  },

  async getContratosDeEmpleado(employeeId) {
    const { data, error } = await window.supabaseClient
      .from('kardex_contratos')
      .select('*')
      .eq('employee_id', employeeId)
      .order('fecha_inicio', { ascending: false });
    if (error) throw error;
    return data || [];
  },

  async guardarContrato({ id = null, employeeId, tipo, fechaInicio, fechaFin,
                          finPeriodoPrueba, fechaEvaluacionInterna,
                          observaciones }) {
    const fila = {
      employee_id: employeeId,
      tipo: tipo || 'FIJO',
      fecha_inicio: fechaInicio,
      fecha_fin: fechaFin || null,
      fin_periodo_prueba: finPeriodoPrueba || null,
      // Nula = a este contrato no se le exige evaluacion, y entonces no
      // cuenta en el indicador 4. Vaciarla a proposito es una decision
      // valida; dejarla sin poner por descuido es lo que el indicador
      // termina mostrando como un denominador mas chico de lo real.
      fecha_evaluacion_interna: fechaEvaluacionInterna || null,
      observaciones: observaciones || null,
    };

    if (id) {
      const { error } = await window.supabaseClient
        .from('kardex_contratos')
        .update({ ...fila, updated_at: new Date().toISOString() })
        .eq('id', id);
      if (error) throw error;
      return id;
    }

    const { data: sessionData } = await window.supabaseClient.auth.getSession();
    const nombre = await this.getMyDisplayName();
    const { data, error } = await window.supabaseClient
      .from('kardex_contratos')
      .insert({
        ...fila,
        creado_por_email: sessionData.session.user.email,
        creado_por_nombre: nombre,
      })
      .select('id')
      .single();
    if (error) throw error;
    return data.id;
  },

  // El correo de quien entrega el preaviso lo pone el servidor con la
  // sesion, no el cliente: esa marca es la que responde "quien aviso y
  // cuando" si alguien lo discute.
  async marcarPreavisoContrato(id, { fecha = null, decision = null } = {}) {
    const nombre = await this.getMyDisplayName();
    const { data, error } = await window.supabaseClient
      .rpc('kardex_contrato_marcar_preaviso', {
        p_id: id,
        p_fecha: fecha,
        p_decision: decision,
        p_nombre: nombre,
      });
    if (error) throw error;
    return data;
  },

  async borrarContrato(id) {
    const { error } = await window.supabaseClient
      .from('kardex_contratos')
      .delete()
      .eq('id', id);
    if (error) throw error;
  },

  // Indicador 4 de Gestion Humana. Por lo mismo que el preaviso, el correo
  // de quien evaluo lo pone el servidor: es la marca que responde "quien
  // evaluo y cuando". Y por eso tambien el "en plazo" se decide en la base
  // y no aca: el reloj del equipo de quien registra no puede decidirlo.
  async registrarEvaluacionContrato(id, { fecha = null, recomendacion = null,
                                          observacion = null } = {}) {
    const nombre = await this.getMyDisplayName();
    const { data, error } = await window.supabaseClient
      .rpc('kardex_contrato_registrar_evaluacion', {
        p_id: id,
        p_fecha: fecha,
        p_recomendacion: recomendacion,
        p_nombre: nombre,
        p_observacion: observacion,
      });
    if (error) throw error;
    return data;
  },

  // La evaluacion del periodo de prueba (la hace el lider, la anota Gestion
  // Humana). Igual que la de la prorroga: el correo lo pone el servidor y el
  // "en plazo" se decide en la base. Ver
  // sql/contratos_prueba_prorroga_2026-12-23.sql.
  async registrarEvalPruebaContrato(id, { fecha = null, resultado = null,
                                          observacion = null } = {}) {
    const nombre = await this.getMyDisplayName();
    const { data, error } = await window.supabaseClient
      .rpc('kardex_contrato_registrar_eval_prueba', {
        p_id: id,
        p_fecha: fecha,
        p_resultado: resultado,
        p_nombre: nombre,
        p_observacion: observacion,
      });
    if (error) throw error;
    return data;
  },

  // Las evaluaciones de contrato (prueba y prorroga) con plazo en un mes,
  // para el detalle del indicador 4 en el tablero: el RPC de arriba solo da
  // los totales. La RLS de lectura usa kardex_contratos_puede_ver(), el mismo
  // permiso del indicador, pero sin el permiso la respuesta llega VACIA, no
  // con error: quien la pinta tiene que saber por otro lado si la cuenta
  // puede ver (ver _llenarContratosMes en js/views/personal-rotacion.js).
  // `desde` y `hasta` son fechas ISO armadas por el llamador, no texto libre.
  async getEvaluacionesContratosDelMes(desde, hasta) {
    const { data, error } = await window.supabaseClient
      .from('kardex_contratos')
      .select('id, employee_id, fecha_inicio, fecha_fin, fin_periodo_prueba, prueba_evaluada_en, '
        + 'prueba_resultado, fecha_evaluacion_interna, evaluacion_realizada_en, evaluacion_recomendacion')
      .eq('tipo', 'FIJO')
      .or(`and(fin_periodo_prueba.gte.${desde},fin_periodo_prueba.lt.${hasta}),`
        + `and(fecha_evaluacion_interna.gte.${desde},fecha_evaluacion_interna.lt.${hasta})`);
    if (error) throw error;
    return data || [];
  },

  async getIndicadorEvaluacionContratos(meses = 12) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_contratos_indicador_evaluacion', { p_meses: meses });
    if (error) throw error;
    return data || [];
  },

  // ---- Mediciones reportadas a mano de los indicadores de GH ------------
  // Ver sql/gh_mediciones_reportadas_2026-11-29.sql. Son los indicadores que
  // el ERP todavía no calcula solo pero Gestión Humana sí tiene contados.
  async getMedicionesGH(meses = 18) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_gh_mediciones_listar', { p_meses: meses });
    if (error) throw error;
    return data || [];
  },

  // El correo de quien la registra lo pone el servidor con la sesión: un
  // número que va a un informe de Gerencia tiene que poder responder quién
  // lo puso.
  async guardarMedicionGH({ indicador, mes, numerador = null, denominador = null,
                            valorMin = null, valorMax = null, unidad = 'porcentaje',
                            origen = 'reportado', observacion = null }) {
    const nombre = await this.getMyDisplayName();
    const { data, error } = await window.supabaseClient
      .rpc('kardex_gh_medicion_guardar', {
        p_indicador: indicador,
        p_mes: mes,
        p_numerador: numerador,
        p_denominador: denominador,
        p_valor_min: valorMin,
        p_valor_max: valorMax,
        p_unidad: unidad,
        p_origen: origen,
        p_observacion: observacion,
        p_nombre: nombre,
      });
    if (error) throw error;
    return data;
  },

  // ---- Vacantes (indicador 6: tiempo de cobertura) ----------------------
  // Ver sql/vacantes_cobertura_2026-11-29.sql. El reloj arranca con la
  // aprobación de la requisición y lo para el ingreso efectivo.

  async getVacantes(meses = 6, incluirCerradas = true) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_vacantes_listar', {
        p_meses: meses,
        p_incluir_cerradas: incluirCerradas,
      });
    if (error) throw error;
    return data || [];
  },

  async getIndicadorCoberturaVacantes(meses = 12) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_gh_indicador_cobertura', { p_meses: meses });
    if (error) throw error;
    return data || [];
  },

  // El ámbito lo propone el servidor para que la pantalla y el indicador
  // clasifiquen igual; si va null, la función lo deduce del cargo.
  async sugerirAmbitoVacante(cargo, area = null) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_vacante_ambito_sugerido', { p_cargo: cargo, p_area: area });
    if (error) throw error;
    return data;
  },

  async guardarVacante({ id = null, cargo, area = null, ambito = null,
                         fechaAprobacion, observaciones = null }) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_vacante_guardar', {
        p_id: id,
        p_cargo: cargo,
        p_area: area,
        p_ambito: ambito,
        p_fecha_aprobacion: fechaAprobacion,
        p_observaciones: observaciones,
      });
    if (error) throw error;
    return data;
  },

  async cambiarEstadoVacante({ id, estado, fechaCobertura = null,
                               aspiranteId = null, motivo = null }) {
    const { error } = await window.supabaseClient
      .rpc('kardex_vacante_cambiar_estado', {
        p_id: id,
        p_estado: estado,
        p_fecha_cobertura: fechaCobertura,
        p_aspirante_id: aspiranteId,
        p_motivo: motivo,
      });
    if (error) throw error;
  },

  async eliminarVacante(id) {
    const { error } = await window.supabaseClient
      .rpc('kardex_vacante_eliminar', { p_id: id });
    if (error) throw error;
  },

  // ---- Evaluaciones de desempeño (indicador 3) --------------------------
  // Ver sql/evaluaciones_desempeno_2026-11-29.sql. El total lo calcula el
  // servidor con los pesos de kardex_evaluacion_factores, no la pantalla.

  async getEvaluacionesDelMes(periodo) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_evaluaciones_del_mes', { p_periodo: periodo });
    if (error) throw error;
    return data || [];
  },

  async getCargaEvaluaciones(periodo) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_evaluaciones_carga', { p_periodo: periodo });
    if (error) throw error;
    return data || [];
  },

  async getFactoresEvaluacion(tipo = 'mensual') {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_evaluacion_factores_de', { p_tipo: tipo });
    if (error) throw error;
    return data || [];
  },

  async getIndicadorEvaluaciones(meses = 12) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_gh_indicador_evaluaciones', { p_meses: meses });
    if (error) throw error;
    return data || [];
  },

  // evaluadorCaja dice de QUÉ evaluador es esta evaluación, y solo hace
  // falta cuando la persona tiene varios (al Gerente General lo evalúan los
  // seis líderes de proceso). La pantalla lo saca de la fila que pintó:
  // kardex_evaluaciones_del_mes lo devuelve ya resuelto, null cuando hay un
  // solo evaluador. Ver sql/evaluacion_gerente_lideres_proceso_2026-12-04.sql.
  async guardarEvaluacion({ employeeId, tipo = 'mensual', periodo, fechaEvaluacion = null,
                            puntajes, fortalezas = null, porMejorar = null,
                            observaciones = null, recomendacion = null,
                            evaluadorCaja = null }) {
    const nombre = await this.getMyDisplayName();
    const { data, error } = await window.supabaseClient
      .rpc('kardex_evaluacion_guardar', {
        p_employee_id: employeeId,
        p_tipo: tipo,
        p_periodo: periodo,
        p_fecha_evaluacion: fechaEvaluacion,
        p_puntajes: puntajes,
        p_fortalezas: fortalezas,
        p_por_mejorar: porMejorar,
        p_observaciones: observaciones,
        p_recomendacion: recomendacion,
        p_nombre: nombre,
        p_evaluador_caja: evaluadorCaja,
      });
    if (error) throw error;
    return data;
  },

  // ---- Rondas de evaluacion con link ------------------------------------
  // Ver sql/evaluacion_ronda_link_2026-12-12.sql. La ronda es el permiso
  // temporal de un lider para calificar a SU gente durante un periodo, sin
  // tener cuenta del ERP.

  async abrirRondaEvaluacion(caja, { periodo, tipo = 'mensual' } = {}) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_eval_ronda_abrir', {
        p_caja: caja,
        p_periodo: periodo,
        p_tipo: tipo,
        p_creada_por_nombre: await this.getMyDisplayName().catch(() => null),
      });
    if (error) throw error;
    return data;
  },

  async getRondasEvaluacion(limite = 30) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_eval_rondas_listar', { p_limite: limite });
    if (error) throw error;
    return data || [];
  },

  async getRondaEvaluacionDetalle(id) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_eval_ronda_detalle', { p_id: id });
    if (error) throw error;
    return data || [];
  },

  async cerrarRondaEvaluacion(id) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_eval_ronda_cerrar', { p_id: id });
    if (error) throw error;
    return data;
  },

  async eliminarRondaEvaluacion(id) {
    const { error } = await window.supabaseClient
      .rpc('kardex_eval_ronda_eliminar', { p_id: id });
    if (error) throw error;
  },

  // ---- Las tres publicas (evaluacion.html, sin sesion) -------------------

  async evalPublicaObtener(token) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_eval_publica_obtener', { p_token: token });
    if (error) throw error;
    return data;
  },

  async evalPublicaIdentificar(token, cedula) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_eval_publica_identificar', { p_token: token, p_cedula: cedula });
    if (error) throw error;
    return data;
  },

  async evalPublicaCalificar(token, cedula, employeeId, puntajes, extra = {}) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_eval_publica_calificar', {
        p_token: token,
        p_cedula: cedula,
        p_employee_id: employeeId,
        p_puntajes: puntajes,
        p_fortalezas: extra.fortalezas || null,
        p_por_mejorar: extra.porMejorar || null,
        p_observaciones: extra.observaciones || null,
        p_recomendacion: extra.recomendacion || null,
      });
    if (error) throw error;
    return data;
  },

  async eliminarEvaluacion(id) {
    const { error } = await window.supabaseClient
      .rpc('kardex_evaluacion_eliminar', { p_id: id });
    if (error) throw error;
  },

  // ---- Planes de mejora (indicador 5) -----------------------------------
  // Ver sql/planes_mejora_2026-11-29.sql. El indicador se mide sobre las
  // acciones, no sobre los planes.

  async getPlanesMejora(meses = 12) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_planes_listar', { p_meses: meses });
    if (error) throw error;
    return data || [];
  },

  async getAccionesPlan(planId) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_plan_acciones_listar', { p_plan_id: planId });
    if (error) throw error;
    return data || [];
  },

  async getIndicadorPlanes(meses = 12) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_gh_indicador_planes', { p_meses: meses });
    if (error) throw error;
    return data || [];
  },

  async guardarPlanMejora({ id = null, nombre, objetivo = null, indicador = null,
                            meta = null, responsable = null, mes,
                            origen = 'mensual', observaciones = null }) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_plan_guardar', {
        p_id: id,
        p_nombre: nombre,
        p_objetivo: objetivo,
        p_indicador: indicador,
        p_meta: meta,
        p_responsable: responsable,
        p_mes: mes,
        p_origen: origen,
        p_observaciones: observaciones,
      });
    if (error) throw error;
    return data;
  },

  // conFotos: la acción se prueba con fotos, así que nace con su actividad
  // en el módulo Actividades (ver sql/planes_actividades_fotos_2026-12-22.sql).
  // Solo viaja cuando es true: mandar p_con_fotos a una base que todavía no
  // tiene ese parámetro rompería también el guardado normal.
  async guardarAccionPlan({ id = null, planId = null, descripcion, responsable = null,
                            employeeId = null, fechaCompromiso, observacion = null,
                            conFotos = false }) {
    const params = {
      p_id: id,
      p_plan_id: planId,
      p_descripcion: descripcion,
      p_responsable: responsable,
      p_employee_id: employeeId,
      p_fecha_compromiso: fechaCompromiso,
      p_observacion: observacion,
    };
    if (conFotos) params.p_con_fotos = true;
    const { data, error } = await window.supabaseClient
      .rpc('kardex_accion_guardar', params);
    if (error) throw error;
    return data;
  },

  async cerrarAccionPlan({ id, estado, fechaVerificacion = null, evidencia = null,
                           evidenciaUrl = null, observacion = null }) {
    const { error } = await window.supabaseClient
      .rpc('kardex_accion_cerrar', {
        p_id: id,
        p_estado: estado,
        p_fecha_verificacion: fechaVerificacion,
        p_evidencia: evidencia,
        p_evidencia_url: evidenciaUrl,
        p_observacion: observacion,
      });
    if (error) throw error;
  },

  async reprogramarAccionPlan({ id, nuevaFecha, motivo }) {
    const { error } = await window.supabaseClient
      .rpc('kardex_accion_reprogramar', {
        p_id: id,
        p_nueva_fecha: nuevaFecha,
        p_motivo: motivo,
      });
    if (error) throw error;
  },

  async eliminarPlanMejora(id) {
    const { error } = await window.supabaseClient.rpc('kardex_plan_eliminar', { p_id: id });
    if (error) throw error;
  },

  async eliminarAccionPlan(id) {
    const { error } = await window.supabaseClient.rpc('kardex_accion_eliminar', { p_id: id });
    if (error) throw error;
  },

  // ---- Organigrama ------------------------------------------------------
  // Ver sql/organigrama_2026-11-29.sql. Devuelve la estructura con el conteo
  // de personas ya calculado contra employees: la pantalla no cuenta nada.

  async getOrganigrama() {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_organigrama_listar');
    if (error) throw error;
    return data || [];
  },

  async getOrganigramaSinUbicar() {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_organigrama_sin_ubicar');
    if (error) throw error;
    return data || [];
  },

  // ---- Actividades ------------------------------------------------------------
  // Ver sql/actividades_2026-09-22.sql. Una actividad agrupa muchos
  // registros individuales de "a quién se le dio esto" (firma + foto del
  // receptor, mismos buckets que ya usa Salida).

  async crearActividad({ nombre, descripcion, fecha }) {
    const { data: sessionData } = await window.supabaseClient.auth.getSession();
    const nombreCreador = await this.getMyDisplayName();
    const { data, error } = await window.supabaseClient
      .from('kardex_actividades')
      .insert({
        nombre,
        descripcion: descripcion || null,
        fecha,
        creado_por_email: sessionData.session.user.email,
        creado_por_nombre: nombreCreador,
      })
      .select()
      .single();
    if (error) throw error;
    return data;
  },

  async getActividades() {
    const { data, error } = await window.supabaseClient
      .from('kardex_actividades')
      .select('*')
      .order('fecha', { ascending: false })
      .order('created_at', { ascending: false });
    if (error) throw error;
    return data;
  },

  // Con permiso solo "agregar" (sin "ver"), RLS filtra todas las filas --
  // devuelve [] en silencio, no error, consistente con el resto de la app.
  async getRegistrosActividad(actividadId) {
    const { data, error } = await window.supabaseClient
      .from('kardex_actividad_registros')
      .select('*, employees(nombre, cedula, cargo, area)')
      .eq('actividad_id', actividadId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return data;
  },

  // Sin .select() a propósito: no hace falta el registro de vuelta (no hay
  // tabla hija que dependa de su id, a diferencia de createMovement), y así
  // una cuenta con solo "agregar" (sin "ver") puede registrar igual --
  // pedir el registro de vuelta exigiría además el permiso "ver".
  async registrarActividadPersona({ actividadId, employeeId, detalle, firmaUrl, fotoUrl }) {
    const { data: sessionData } = await window.supabaseClient.auth.getSession();
    const nombreRegistrador = await this.getMyDisplayName();
    const { error } = await window.supabaseClient
      .from('kardex_actividad_registros')
      .insert({
        actividad_id: actividadId,
        employee_id: employeeId,
        detalle: detalle || null,
        firma_url: firmaUrl,
        foto_url: fotoUrl,
        registrado_por_email: sessionData.session.user.email,
        registrado_por_nombre: nombreRegistrador,
      });
    if (error) throw error;
  },

  // ---- Fotos de la actividad (galería) -----------------------------------
  // Son las fotos DEL EVENTO, no la foto de cada receptor: esa sigue en
  // kardex_actividad_registros con su firma, y es evidencia de entrega.
  // Ver sql/actividades_fotos_2026-10-13.sql.
  async getFotosActividad(actividadId) {
    const { data, error } = await window.supabaseClient
      .from('kardex_actividad_fotos')
      .select('*')
      .eq('actividad_id', actividadId)
      .order('orden')
      .order('created_at');
    if (error) throw error;
    return data;
  },

  // Las fotos de VARIAS actividades de una sola consulta, para la tira de
  // miniaturas del listado. Una consulta por actividad pondria una peticion
  // por fila de la lista; aqui se piden todas juntas y se agrupan en memoria.
  // Devuelve { actividadId: [fotos] }, con las actividades sin fotos ausentes.
  async getFotosDeActividades(actividadIds) {
    if (!actividadIds || !actividadIds.length) return {};
    const { data, error } = await window.supabaseClient
      .from('kardex_actividad_fotos')
      .select('id, actividad_id, storage_path, descripcion, orden, created_at')
      .in('actividad_id', actividadIds)
      .order('orden')
      .order('created_at');
    if (error) throw error;
    const porActividad = {};
    (data || []).forEach((f) => {
      (porActividad[f.actividad_id] = porActividad[f.actividad_id] || []).push(f);
    });
    return porActividad;
  },

  // Sube una sola foto y guarda su fila. Van de a una y no todas en un lote
  // porque si la quinta falla, las cuatro que ya subieron tienen que quedar
  // guardadas: perderlas obligaría a volver a escogerlas todas.
  async subirFotoActividad({ actividadId, file, descripcion, orden }) {
    const { data: sessionData } = await window.supabaseClient.auth.getSession();
    const nombre = await this.getMyDisplayName();
    const extension = (file.name.split('.').pop() || 'jpg').toLowerCase();
    const path = await this.uploadToBucket('actividades-fotos', file, extension, actividadId);
    const { data, error } = await window.supabaseClient
      .from('kardex_actividad_fotos')
      .insert({
        actividad_id: actividadId,
        storage_path: path,
        descripcion: descripcion || null,
        orden: orden || 0,
        subido_por_email: sessionData.session.user.email,
        subido_por_nombre: nombre,
      })
      .select()
      .single();
    if (error) throw error;
    return data;
  },

  // La acción del plan de mejora de la que esta actividad es evidencia, si la
  // hay. Sin permiso de ver los planes la consulta vuelve vacía, y la
  // pantalla simplemente no muestra la línea: es un dato de contexto, no uno
  // cuya ausencia se pueda leer como "no hay".
  async getAccionesDeActividad(actividadId) {
    const { data, error } = await window.supabaseClient
      .from('kardex_plan_acciones')
      .select('id, descripcion, estado, fecha_compromiso, plan:kardex_planes_mejora(nombre, mes)')
      .eq('actividad_id', actividadId);
    if (error) throw error;
    return data || [];
  },

  // Solo la fila; el archivo se queda en el bucket. Mismo criterio que las
  // evidencias de los procesos: borrar el archivo no se puede deshacer, y la
  // foto desaparece igual de la galería.
  async borrarFotoActividad(id) {
    const { error } = await window.supabaseClient
      .from('kardex_actividad_fotos')
      .delete()
      .eq('id', id);
    if (error) throw error;
  },

  // Lo mismo, pero comprueba que de verdad se quitó. Con RLS, un DELETE sin
  // permiso no da error: borra cero filas y ya. Sin esta comprobación la
  // pantalla de Planes de mejora diría "Foto quitada" sin haber quitado
  // nada. El archivo también se queda en el bucket, como en Actividades.
  async quitarFotoActividad(id) {
    const { data, error } = await window.supabaseClient
      .from('kardex_actividad_fotos')
      .delete()
      .eq('id', id)
      .select('id');
    if (error) throw error;
    if (!data || !data.length) {
      throw new Error('La foto no se quitó: tu cuenta no tiene permiso para quitar fotos, o alguien ya la había quitado.');
    }
  },

  // ---- Permisos y vacaciones ---------------------------------------------

  // Id del empleado propio del usuario autenticado, o null si es una cuenta
  // administrativa (kardex@/vinculaciones@) sin ficha de empleado asociada.
  async getOwnEmployeeId() {
    const { data, error } = await window.supabaseClient.rpc('kardex_own_employee_id');
    if (error) throw error;
    return data;
  },

  // Ficha propia de solo lectura (nombre/cédula/cargo/área), para el
  // encabezado de "Mis permisos". No pasa por employees directo -- esa
  // tabla sigue protegida solo para kardex_is_authorized().
  async getMiEmpleado() {
    const { data, error } = await window.supabaseClient.rpc('kardex_mi_empleado');
    if (error) throw error;
    return data?.[0] || null;
  },

  // Directorio liviano (sin columnas sensibles) para que un empleado
  // autenticado elija a quién lo reemplaza -- distinto de getEmployees(),
  // que exige kardex_is_authorized() y no le sirve a este rol.
  async getDirectorioEmpleados() {
    const { data, error } = await window.supabaseClient.rpc('kardex_directorio_empleados');
    if (error) throw error;
    return data;
  },

  async getMisPermisos() {
    const { data, error } = await window.supabaseClient
      .from('permisos_solicitudes')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return data;
  },

  // Bandeja de admin: RLS ya filtra a lo que kardex_is_authorized() puede
  // ver (todas), con el nombre del empleado y del reemplazo embebidos.
  async getPermisos() {
    const { data, error } = await window.supabaseClient
      .from('permisos_solicitudes')
      .select(`
        *,
        employee:employees!permisos_solicitudes_employee_id_fkey ( nombre, cedula, cargo, area ),
        reemplazo:employees!permisos_solicitudes_reemplazo_employee_id_fkey ( nombre )
      `)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return data;
  },

  async createPermiso({ employeeId, tipoPermiso, fechaHoraInicio, fechaHoraFin, motivo, requiereReposicion, reemplazoEmployeeId, soporteFile }) {
    let soporteUrl = null;
    let soporteNombre = null;
    if (soporteFile) {
      const extension = (soporteFile.name.split('.').pop() || 'pdf').toLowerCase();
      soporteUrl = await this.uploadToBucket('permisos-soportes', soporteFile, extension, employeeId);
      soporteNombre = soporteFile.name;
    }
    const { data: sessionData } = await window.supabaseClient.auth.getSession();
    const { data, error } = await window.supabaseClient
      .from('permisos_solicitudes')
      .insert({
        employee_id: employeeId,
        tipo_permiso: tipoPermiso,
        fecha_hora_inicio: fechaHoraInicio,
        fecha_hora_fin: fechaHoraFin,
        motivo: motivo || null,
        requiere_reposicion: requiereReposicion,
        reemplazo_employee_id: reemplazoEmployeeId || null,
        soporte_url: soporteUrl,
        soporte_nombre: soporteNombre,
        creado_por_email: sessionData.session.user.email,
      })
      .select()
      .single();
    if (error) throw error;
    return data;
  },

  async updatePermisoEstado(id, estado, { motivoRechazo, aprobadoPor } = {}) {
    const { error } = await window.supabaseClient
      .from('permisos_solicitudes')
      .update({
        estado,
        motivo_rechazo: motivoRechazo || null,
        aprobado_por: aprobadoPor || null,
        aprobado_en: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', id);
    if (error) throw error;
  },

  // ---- Usuarios (cuentas de acceso por grupo) --------------------------------

  // Grupo del empleado autenticado, o null si no tiene ninguno asignado
  // (incluye el caso admin/viewer, que no tienen ficha de empleado).
  async getMiGrupo() {
    const { data, error } = await window.supabaseClient.rpc('kardex_mi_grupo');
    if (error) throw error;
    return data;
  },

  // Crea (o actualiza el grupo de) la cuenta de Auth de un empleado. Corre en
  // el servidor (Edge Function con service_role) porque crear un usuario de
  // Auth no se puede hacer con la anon key desde el navegador.
  async crearUsuario({ employeeId, email, alias, grupo }) {
    const { data, error } = await window.supabaseClient.functions.invoke('kardex-crear-usuario', {
      body: { employeeId, email, alias, grupo },
    });
    if (error) {
      // Con un status distinto de 2xx, supabase-js deja el mensaje real (el
      // {ok:false, message:...} que devuelve la función) en error.context
      // (la Response cruda) en vez de en error.message -- sin esto se vería
      // el genérico "Edge Function returned a non-2xx status code".
      const detalle = await error.context?.json?.().catch(() => null);
      throw new Error(detalle?.message || error.message);
    }
    if (!data?.ok) throw new Error(data?.message || 'No se pudo crear el usuario.');
    return data;
  },

  // Contraseña nueva para la cuenta de un empleado. La anterior deja de
  // servir en el momento en que esto responde.
  async resetPasswordUsuario({ employeeId }) {
    const { data, error } = await window.supabaseClient.functions.invoke('kardex-reset-password', {
      body: { employeeId },
    });
    if (error) {
      // Igual que en crearUsuario: con un status distinto de 2xx el mensaje
      // real viene en el body, no en error.message.
      const detalle = await error.context?.json?.().catch(() => null);
      throw new Error(detalle?.message || error.message);
    }
    if (!data?.ok) throw new Error(data?.message || 'No se pudo restablecer la contraseña.');
    return data;
  },

  async getUsuariosGrupos() {
    const { data, error } = await window.supabaseClient
      .from('kardex_empleado_grupos')
      // activo y fecha_salida: una cuenta de alguien que ya se retiró se veía
      // igual que la de alguien que sigue trabajando, y es justo la que hay
      // que cerrar.
      .select('*, employee:employees(nombre, cedula, cargo, area, email_personal, activo, fecha_salida)')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return data;
  },

  async quitarGrupoUsuario(employeeId) {
    const { error } = await window.supabaseClient
      .from('kardex_empleado_grupos')
      .delete()
      .eq('employee_id', employeeId);
    if (error) throw error;
  },

  // Permisos sueltos por módulo (ver/agregar/editar/borrar), aditivos por
  // encima de lo que ya da el grupo -- ver sql/permisos_granulares_2026-09-16.sql.
  async getMisPermisosModulos() {
    const { data, error } = await window.supabaseClient.rpc('kardex_mis_permisos_modulos');
    if (error) throw error;
    const mapa = {};
    (data || []).forEach((fila) => { mapa[fila.modulo] = fila; });
    return mapa;
  },

  // ---- Capacitación de ingreso (indicador 7) ---------------------------
  //
  // El denominador NO se pide: sale solo de la fecha de ingreso del perfil
  // sociodemográfico, la misma que alimenta los indicadores 1 y 9. Acá solo
  // se registra quién quedó capacitado.
  async getCapacitacionIngresos(meses = 12) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_capacitacion_ingresos', { p_meses: meses });
    if (error) throw error;
    return data || [];
  },

  async getIndicadorCapacitacion(meses = 12) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_gh_indicador_capacitacion', { p_meses: meses });
    if (error) throw error;
    return data || [];
  },

  // Cuánta gente queda fuera del indicador por no tener fecha de ingreso.
  async getCapacitacionSinFecha() {
    const { data, error } = await window.supabaseClient.rpc('kardex_capacitacion_sin_fecha');
    if (error) throw error;
    return (data && data[0]) || { activos_sin_fecha: 0, activos: 0 };
  },

  async guardarInduccion({ employeeId, fecha, tema, dictadaPor, observacion, evidenciaUrl }) {
    const nombre = await this.getMyDisplayName();
    const { error } = await window.supabaseClient.rpc('kardex_induccion_guardar', {
      p_employee_id: employeeId,
      p_fecha: fecha,
      p_tema: tema || null,
      p_dictada_por: dictadaPor || null,
      p_observacion: observacion || null,
      p_evidencia_url: evidenciaUrl || null,
      p_registrado_por_nombre: nombre || null,
    });
    if (error) throw error;
  },

  // Quien dicta la induccion. El nombre NO vive en el codigo: se busca por el
  // cargo COORDINADOR SST, que no es dato personal, y asi el valor sigue
  // siendo correcto el dia que cambie la persona que ocupa el puesto.
  async getQuienDictaInduccion() {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_capacitacion_quien_dicta');
    if (error) throw error;
    return data || '';
  },

  // Cargue en bloque. Se manda la lista explicita de personas -- no hay un
  // "marcar todo" que el servidor adivine -- y el servidor responde cuantas
  // escribio de verdad, cuantas ya tenian induccion (que no se pisan) y
  // cuantas quedaron fuera por no tener fecha de ingreso.
  async cargarInduccionMasiva({ employeeIds, tema, dictadaPor, observacion }) {
    const nombre = await this.getMyDisplayName();
    const { data, error } = await window.supabaseClient
      .rpc('kardex_induccion_cargar_masivo', {
        p_employee_ids: employeeIds || [],
        p_tema: tema || null,
        p_dictada_por: dictadaPor || null,
        p_observacion: observacion || null,
        p_registrado_por_nombre: nombre || null,
      });
    if (error) throw error;
    return (data && data[0]) || { insertados: 0, ya_tenian: 0, sin_fecha: 0 };
  },

  async eliminarInduccion(employeeId) {
    const { error } = await window.supabaseClient
      .rpc('kardex_induccion_eliminar', { p_employee_id: employeeId });
    if (error) throw error;
  },

  // --- Sesión de inducción con link para firmar -----------------------------
  // Las tres "publica" las llama induccion.html SIN sesión iniciada (rol anon).
  // Lo único que autoriza es el token, y quién puede qué lo decide el servidor
  // (ver sql/induccion_sesion_2026-12-12.sql): acá no hay nada que validar,
  // porque cualquier validación del cliente se la salta quien llame al RPC
  // directo.

  async crearSesionInduccion(employeeIds, { fecha = null, tema = null, lugar = null } = {}) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_induccion_sesion_crear', {
        p_employee_ids: employeeIds,
        p_fecha: fecha,
        p_tema: tema,
        p_lugar: lugar,
        p_creada_por_nombre: await this.getMyDisplayName().catch(() => null),
      });
    if (error) throw error;
    return data;
  },

  async getSesionesInduccion(limite = 30) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_induccion_sesiones_listar', { p_limite: limite });
    if (error) throw error;
    return data || [];
  },

  async getSesionInduccionDetalle(id) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_induccion_sesion_detalle', { p_id: id });
    if (error) throw error;
    return data || [];
  },

  async cerrarSesionInduccion(id) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_induccion_sesion_cerrar', {
        p_id: id,
        p_nombre: await this.getMyDisplayName().catch(() => null),
      });
    if (error) throw error;
    return data;
  },

  async eliminarSesionInduccion(id) {
    const { error } = await window.supabaseClient
      .rpc('kardex_induccion_sesion_eliminar', { p_id: id });
    if (error) throw error;
  },

  async induccionPublicaObtener(token) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_induccion_publica_obtener', { p_token: token });
    if (error) throw error;
    return data;
  },

  async induccionPublicaIdentificar(token, cedula) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_induccion_publica_identificar', { p_token: token, p_cedula: cedula });
    if (error) throw error;
    return data;
  },

  async induccionPublicaFirmar(token, cedula, firma) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_induccion_publica_firmar', { p_token: token, p_cedula: cedula, p_firma: firma });
    if (error) throw error;
    return data;
  },

  // --- Entrevista de retiro -------------------------------------------------
  // Las dos primeras las llama entrevista-retiro.html SIN sesión iniciada (rol
  // anon). Lo que autoriza es el token; la validación vive en el servidor, que
  // es el único que puede hacerla cumplir (ver
  // sql/entrevista_retiro_2026-12-02.sql).

  async entrevistaRetiroPublicaObtener(token) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_entrevista_retiro_publica_obtener', { p_token: token });
    if (error) throw error;
    return data;
  },

  async entrevistaRetiroPublicaGuardar(token, datos, calificaciones, firma) {
    const { error } = await window.supabaseClient
      .rpc('kardex_entrevista_retiro_publica_guardar', {
        p_token: token,
        p_datos: datos || {},
        p_calificaciones: calificaciones || {},
        p_firma: firma || null,
      });
    if (error) throw error;
  },

  async getEntrevistasRetiro(meses = 12) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_entrevista_retiro_listar', { p_meses: meses });
    if (error) throw error;
    return data || [];
  },

  async getEntrevistasRetiroPendientes(meses = 12) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_entrevista_retiro_pendientes', { p_meses: meses });
    if (error) throw error;
    return data || [];
  },

  async getEntrevistaRetiro(id) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_entrevista_retiro_obtener', { p_id: id });
    if (error) throw error;
    return data;
  },

  async getResumenEntrevistasRetiro(meses = 12) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_entrevista_retiro_resumen', { p_meses: meses });
    if (error) throw error;
    return data || {};
  },

  // Devuelve { id, token, nombre }: el token solo viaja acá y en el detalle,
  // nunca en el listado.
  async crearEntrevistaRetiro(employeeId, entrevistador) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_entrevista_retiro_crear', {
        p_employee_id: employeeId,
        p_entrevistador: entrevistador || null,
      });
    if (error) throw error;
    return data;
  },

  async renovarTokenEntrevistaRetiro(id) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_entrevista_retiro_token_renovar', { p_id: id });
    if (error) throw error;
    return data;
  },

  // El escaneo de la entrevista firmada en papel. Sube el archivo al bucket
  // privado y guarda la RUTA, no la URL: las URL firmadas vencen, así que una
  // guardada en la tabla sería un enlace muerto mañana. Para mostrarla se pide
  // una nueva con getSignedUrl.
  // Ver sql/entrevista_retiro_escaneo_2026-12-03.sql.
  async subirEscaneoEntrevistaRetiro(id, archivo) {
    const punto = (archivo.name || '').lastIndexOf('.');
    const ext = punto > 0 ? archivo.name.slice(punto + 1).toLowerCase() : 'pdf';
    const path = await DB.uploadToBucket('entrevistas-retiro', archivo, ext, id);
    const { error } = await window.supabaseClient
      .rpc('kardex_entrevista_retiro_escaneo_guardar', { p_id: id, p_path: path });
    if (error) throw error;
    return path;
  },

  // Quitar el adjunto deja el archivo en el bucket a propósito: si alguien
  // borra el enlace por error, el documento firmado todavía está. Lo que se
  // pierde es el camino hacia él, no el papel.
  async quitarEscaneoEntrevistaRetiro(id) {
    const { error } = await window.supabaseClient
      .rpc('kardex_entrevista_retiro_escaneo_guardar', { p_id: id, p_path: null });
    if (error) throw error;
  },

  async urlEscaneoEntrevistaRetiro(path) {
    return DB.getSignedUrl('entrevistas-retiro', path, 3600);
  },

  async guardarEntrevistaRetiroPresencial({ id, datos, calificaciones, entrevistador, fechaEntrevista, firmaColaborador, firmaEntrevistador }) {
    const { error } = await window.supabaseClient
      .rpc('kardex_entrevista_retiro_presencial_guardar', {
        p_id: id,
        p_datos: datos || {},
        p_calificaciones: calificaciones || {},
        p_entrevistador: entrevistador || null,
        p_fecha_entrevista: fechaEntrevista || null,
        p_firma_colaborador: firmaColaborador || null,
        p_firma_entrevistador: firmaEntrevistador || null,
      });
    if (error) throw error;
  },

  async eliminarEntrevistaRetiro(id) {
    const { error } = await window.supabaseClient
      .rpc('kardex_entrevista_retiro_eliminar', { p_id: id });
    if (error) throw error;
  },

  // Busca la entrevista de una salida. La pantalla de Empleados la necesita
  // justo despues de registrar el retiro: el disparador de la base ya abrió
  // la entrevista (ver sql/entrevista_retiro_automatica_2026-12-03.sql), pero
  // quien guardó no conoce su id ni su token.
  async getEntrevistaRetiroDeSalida(employeeId, fechaRetiro = null) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_entrevista_retiro_de_salida', {
        p_employee_id: employeeId,
        p_fecha_retiro: fechaRetiro,
      });
    if (error) throw error;
    return data || {};
  },

  // La constancia de que la entrevista se gestionó: presencial | link_enviado
  // | no_se_pudo (este último exige motivo, lo valida el servidor). Es distinto
  // de "medio", que dice cómo se contestó al final.
  async registrarGestionEntrevistaRetiro(id, gestion, motivo = null) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_entrevista_retiro_gestion_registrar', {
        p_id: id,
        p_gestion: gestion,
        p_motivo: motivo,
      });
    if (error) throw error;
    return data;
  },

  async getPermisosUsuario(employeeId) {
    const { data, error } = await window.supabaseClient
      .from('kardex_permisos_usuario')
      .select('*')
      .eq('employee_id', employeeId);
    if (error) throw error;
    const mapa = {};
    (data || []).forEach((fila) => { mapa[fila.modulo] = fila; });
    return mapa;
  },

  // permisos: array de { modulo, ver, agregar, editar, borrar }. Se
  // reemplazan todas las filas de ese empleado por las que traigan al
  // menos un flag en true (más simple que ir comparando fila por fila).
  // Va por RPC y no por delete + insert desde acá a propósito. Eran dos
  // llamadas, o sea dos transacciones: el 01/12/2026 un módulo que la base
  // no conocía hizo fallar el insert cuando el delete YA había borrado, y la
  // cuenta se quedó sin ningún permiso mostrando solo un error en rojo.
  // Dentro de la función las dos cosas son una sola operación: o quedan los
  // permisos nuevos o se quedan los que había (ver
  // sql/permisos_modulos_2026-12-01.sql).
  async guardarPermisosUsuario(employeeId, permisos) {
    const { error } = await window.supabaseClient.rpc('kardex_permisos_usuario_guardar', {
      p_employee_id: employeeId,
      p_filas: permisos.map((p) => ({
        modulo: p.modulo,
        ver: !!p.ver,
        agregar: !!p.agregar,
        editar: !!p.editar,
        borrar: !!p.borrar,
      })),
    });
    if (error) throw error;
  },

  // ---- Tiempo real ------------------------------------------------------------

  // Se suscribe a INSERT/UPDATE/DELETE en una o varias tablas y llama a
  // onChange en cada evento. Devuelve el channel para poder cerrarlo luego
  // con DB.unsubscribe(channel) al salir de la vista.
  subscribeToChanges(channelName, tables, onChange) {
    let channel = window.supabaseClient.channel(channelName);
    tables.forEach((table) => {
      channel = channel.on('postgres_changes', { event: '*', schema: 'public', table }, onChange);
    });
    channel.subscribe();
    return channel;
  },

  unsubscribe(channel) {
    if (channel) window.supabaseClient.removeChannel(channel);
  },

  // ===================================================================
  // Contabilidad > Fondo de reposición de siniestros
  //
  // Los aportes viven por interno de vehículo; la placa y la ruta se leen
  // de flota_vehiculos (el "Portal de Documentos", mismo Supabase) al
  // consultar, en vez de duplicarlas acá -- ver el comentario del esquema
  // en sql/contabilidad_fondo_2026-09-22.sql.
  // ===================================================================
  async getFondos() {
    const { data, error } = await window.supabaseClient
      .from('kardex_fondos')
      .select('*')
      .order('orden');
    if (error) throw error;
    return data;
  },

  async getFondoVehiculos() {
    const { data, error } = await window.supabaseClient
      .from('kardex_fondo_vehiculos')
      .select('*')
      .order('interno');
    if (error) throw error;
    return data;
  },

  // Sin filtro por fondo a propósito: son ~7.700 filas entre los dos fondos,
  // se traen de una y la vista cambia de fondo sin volver a consultar.
  async getFondoAportes() {
    const PAGE_SIZE = 1000;
    let filas = [];
    let desde = 0;
    for (;;) {
      const { data, error } = await window.supabaseClient
        .from('kardex_fondo_aportes')
        .select('fondo, interno, periodo, valor, concepto, es_saldo_inicial')
        .order('periodo')
        .range(desde, desde + PAGE_SIZE - 1);
      if (error) throw error;
      filas = filas.concat(data);
      if (data.length < PAGE_SIZE) break;
      desde += PAGE_SIZE;
    }
    return filas;
  },

  async getFondoResumen() {
    const { data, error } = await window.supabaseClient
      .from('kardex_fondo_resumen')
      .select('*')
      .order('orden');
    if (error) throw error;
    return data;
  },

  async getFondoRendimientos() {
    const { data, error } = await window.supabaseClient
      .from('kardex_fondo_rendimientos_vehiculo')
      .select('*')
      .order('interno');
    if (error) throw error;
    return data;
  },

  // ---- Informes disciplinarios (formato FO-GH-06) -----------------------------
  // Ver sql/informes_disciplinarios_2026-09-29.sql.

  // Los datos del empleado vienen de la copia guardada en el informe, no de
  // un join con employees -- ver el comentario de esas columnas en el SQL.
  async getInformesDisciplinarios() {
    const { data, error } = await window.supabaseClient
      .from('kardex_informes_disciplinarios')
      .select('*, archivos:kardex_informes_disciplinarios_archivos(id, archivo_url, archivo_nombre)')
      .order('fecha_hechos', { ascending: false });
    if (error) throw error;
    return data;
  },

  // Un informe suelto, con sus archivos. Lo pide el proceso disciplinario
  // para imprimir la prueba a) de la citacion.
  async getInformeDisciplinario(id) {
    const { data, error } = await window.supabaseClient
      .from('kardex_informes_disciplinarios')
      .select('*, archivos:kardex_informes_disciplinarios_archivos(id, archivo_url, archivo_nombre)')
      .eq('id', id)
      .single();
    if (error) throw error;
    return data;
  },

  // Marca (o desmarca) un informe como revisado. Va por RPC y no con un
  // update porque la policy de update exige permiso de "editar", y revisar
  // no es editar: quien revisa tiene que poder decir "ya lo vi" sin poder
  // cambiarle los hechos a un documento que se firma. El correo del revisor
  // lo pone el servidor con la sesión, no este código.
  async marcarInformeRevisado(id, revisado, nombre) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_informes_disc_marcar_revisado', {
        p_id: id,
        p_revisado: revisado !== false,
        p_nombre: nombre || null,
      });
    if (error) throw error;
    return data;
  },

  // Para el contador del menú. Si falla (por ejemplo, porque todavía no se ha
  // corrido el SQL) devuelve 0 en vez de reventar: un contador es un extra,
  // y que no esté no puede impedir entrar a la aplicación.
  async getInformesSinRevisar() {
    try {
      const { data, error } = await window.supabaseClient.rpc('kardex_informes_disc_sin_revisar');
      if (error) throw error;
      return Number(data) || 0;
    } catch (err) {
      return 0;
    }
  },

  // Para el contador del menú de procesos: los que esperan que se les ponga
  // la fecha de citación (los que abre solo el biométrico nacen sin ella).
  // Mismo criterio que getInformesSinRevisar: si falla, 0.
  async getProcesosSinCitacion() {
    try {
      const { data, error } = await window.supabaseClient.rpc('kardex_pd_sin_citacion');
      if (error) throw error;
      return Number(data) || 0;
    } catch (err) {
      return 0;
    }
  },

  // ---- El expediente disciplinario de UNA persona -----------------------
  //
  // Lo pide la ficha de Empleados, que es por donde se entra: quien va a
  // registrar un informe o a abrir un proceso llega buscando a la persona,
  // no el módulo. Las dos consultas van por CÉDULA y no por employee_id a
  // propósito:
  //
  //  - es la llave con la que los dos módulos disciplinarios ya se unen
  //    entre sí (ver _llenarInformes y _pintarDatosEmpleado en
  //    js/views/procesos-disciplinarios.js);
  //  - un reingreso crea OTRA fila en Empleados con la misma cédula, y los
  //    informes de la vinculación anterior siguen siendo de la misma
  //    persona -- por employee_id desaparecerían de su expediente;
  //  - de los 471 procesos migrados hay uno sin employee_id, y filtrar por
  //    ese campo lo dejaría invisible para siempre.
  //
  // Se traen pocas columnas: la ficha pinta una línea por fila y los campos
  // largos (acta de descargos, consideraciones) son varios párrafos cada
  // uno. Quien quiera el detalle abre el módulo, que ya sabe traerlo.
  async getInformesDeEmpleado(cedula) {
    if (!cedula) return [];
    const { data, error } = await window.supabaseClient
      .from('kardex_informes_disciplinarios')
      .select('id, fecha_hechos, tipo_novedad, descripcion_hechos, revisado_en, created_at, origen, gestion_estado, proceso_id')
      .eq('empleado_cedula', cedula)
      .order('fecha_hechos', { ascending: false });
    if (error) throw error;
    return data;
  },

  async getProcesosDeEmpleado(cedula) {
    if (!cedula) return [];
    const { data, error } = await window.supabaseClient
      .from('kardex_procesos_disciplinarios')
      .select('id, fecha_citacion, fecha_hechos, estado, falta, falta_numero, tipo_decision, motivo, informe_id')
      .eq('empleado_cedula', cedula)
      .order('fecha_citacion', { ascending: false, nullsFirst: false });
    if (error) throw error;
    return data;
  },

  // Sube primero las evidencias al bucket y después guarda todo de una sola
  // llamada -- el storage no se puede escribir desde plpgsql, así que las
  // rutas ya subidas se le pasan a la función como jsonb.
  //
  // La carpeta es el employee_id y no el id del informe: al crear, el id
  // todavía no existe (lo genera la función), y agrupar por persona sirve
  // igual -- la fila de archivos es la que dice a qué informe pertenece cada
  // archivo, la carpeta solo ordena el bucket.
  async guardarInformeDisciplinario({ informe, archivos = [], id = null }) {
    const nuevos = [];
    for (const file of archivos) {
      const extension = (file.name.split('.').pop() || 'bin').toLowerCase();
      const url = await this.uploadToBucket('informes-disciplinarios', file, extension, informe.employee_id);
      nuevos.push({ url, nombre: file.name });
    }
    const { data, error } = await window.supabaseClient.rpc('kardex_informe_disciplinario_guardar', {
      p_informe: informe,
      p_archivos: nuevos,
      p_id: id,
    });
    if (error) throw error;
    return data;
  },

  // Suma evidencia a un informe que YA existe, sin pasar por el RPC de
  // guardar: ese reescribe todos los campos del informe, y agregar una foto
  // no deberia tocar la descripcion de los hechos ni las fechas. La policy
  // de insert de la tabla de archivos ya cubre este caso ('agregar' o
  // 'editar'), asi que no hace falta funcion nueva en la base.
  //
  // Sube de a una y guarda cada fila apenas entra: si la cuarta falla, las
  // tres anteriores quedan adjuntas y quien llama dice cuantas pasaron.
  async agregarArchivosInformeDisciplinario({ informeId, employeeId, archivos }) {
    let agregados = 0;
    for (const file of archivos) {
      const extension = (file.name.split('.').pop() || 'bin').toLowerCase();
      const url = await this.uploadToBucket('informes-disciplinarios', file, extension, employeeId);
      const { error } = await window.supabaseClient
        .from('kardex_informes_disciplinarios_archivos')
        .insert({ informe_id: informeId, archivo_url: url, archivo_nombre: file.name });
      if (error) throw Object.assign(error, { agregados });
      agregados += 1;
    }
    return agregados;
  },

  // Solo la fila -- el archivo en el bucket se queda. Es a propósito: si el
  // borrado del objeto falla (permiso, red), no queremos quedarnos con la
  // fila borrada y el archivo huérfano igual; el archivo suelto sin fila que
  // lo referencie no se muestra en ninguna parte.
  async borrarArchivoInformeDisciplinario(archivoId) {
    const { error } = await window.supabaseClient
      .from('kardex_informes_disciplinarios_archivos')
      .delete()
      .eq('id', archivoId);
    if (error) throw error;
  },

  async borrarInformeDisciplinario(id) {
    const { error } = await window.supabaseClient
      .from('kardex_informes_disciplinarios')
      .delete()
      .eq('id', id);
    if (error) throw error;
  },

  // ---- Procesos disciplinarios ------------------------------------------------
  // Ver sql/procesos_disciplinarios_2026-10-01.sql. Reemplaza al programa
  // aparte "Procesos Disciplinarios", que guardaba el proceso entero en una
  // columna jsonb y leía los empleados de un Google Sheet publicado.

  // Las columnas se enumeran en vez de pedir '*' para dejar por fuera
  // origen_fila, que es la fila cruda de la hoja y repite el acta completa.
  // Con 418 procesos eso es más de un megabyte que la lista no usa: solo se
  // mira dentro de una ficha, y para eso está getOrigenProceso().
  _COLS_PROCESO: [
    'id', 'origen_key', 'employee_id', 'empleado_cedula', 'empleado_nombre',
    'empleado_cargo', 'empleado_area', 'empleado_interno', 'empleado_ruta',
    'empleado_fecha_ingreso', 'vehiculo_propietario', 'celular', 'correo',
    'fecha_hechos', 'fecha_conocimiento', 'fecha_registro', 'motivo',
    'normas', 'pruebas_texto',
    'falta', 'falta_numero', 'sancion_primera', 'sancion_segunda',
    'sancion_tercera', 'sancion_cuarta', 'fecha_citacion', 'hora_citacion',
    'asistencia', 'fecha_descargos', 'hora_descargos_inicio',
    'hora_descargos_fin', 'acta_descargos', 'dirige_descargos',
    'tipo_decision', 'antecedentes', 'resumen_descargos', 'consideraciones',
    'compromisos', 'numerales_sancion', 'dias_suspension',
    'fecha_inicio_sancion', 'fecha_fin_sancion', 'fecha_reintegro',
    'recurso_ante', 'recurso_dias', 'firma_citacion', 'firma_descargos',
    'firma_decision', 'estado', 'responsable', 'asunto', 'creado_por_email',
    'informe_id', 'created_at', 'updated_at',
    // `importado_en` dice si el proceso vino del archivo historico o nacio
    // en Kardex. Lo usa el corte de medicion (ver js/agenda-diligencias.js):
    // sin esta columna, los 467 importados levantarian avisos de plazo que
    // ya nadie puede corregir.
    'importado_en',
    // Los que abre solo el biometrico al acumular informes confirmados
    // (sql/informes_auto_gestion_2026-12-17.sql): origen = 'biometrico'.
    'origen', 'origen_datos',
  ].join(', '),

  // Los campos largos que NO van en el listado. El acta de descargos es un
  // cuestionario de varios parrafos por proceso; con 435 procesos, traerla
  // para pintar una lista de nombre, fecha y estado son varios MB por cada
  // vez que se abre el modulo. Se piden cuando se abre una ficha, que es
  // cuando de verdad se leen.
  //
  // `motivo` sí se queda: el buscador de la lista busca por hechos.
  _COLS_SOLO_FICHA: [
    'acta_descargos', 'antecedentes', 'resumen_descargos', 'consideraciones',
    'compromisos', 'normas', 'pruebas_texto',
  ],

  _colsLista() {
    const pesados = new Set(this._COLS_SOLO_FICHA);
    return this._COLS_PROCESO.split(', ').filter((c) => !pesados.has(c)).join(', ');
  },

  // El listado. De las pruebas solo se trae el id, que es lo unico que usa
  // (el contador "N prueba(s)"); los nombres y las URL se piden al abrir.
  // El join de firmas que habia aca no lo usaba ninguna pantalla.
  // La agenda de diligencias: solo lo que hace falta para el calendario y
  // para la franja de aviso. Es una consulta aparte de getProcesosDisciplinarios()
  // a proposito -- aquella trae las 478 filas con motivo, faltas y pruebas, y
  // la franja del arranque no puede costar eso cada vez que alguien abre la
  // app. Aca se piden columnas contadas y un rango de fechas.
  //
  // Sin permiso sobre el modulo la RLS devuelve cero filas o un 42501; las dos
  // cosas se traducen en "no hay agenda", que es lo correcto: esta consulta
  // la dispara el arranque, no un clic, y no puede sacar un error en pantalla
  // a quien no tiene nada que ver con los disciplinarios.
  async getAgendaDiligencias(desdeIso, hastaIso) {
    let q = window.supabaseClient
      .from('kardex_procesos_disciplinarios')
      // Se traen tambien las notificaciones del proceso para saber si ya se
      // le recordo la cita y que contesto. Se filtra por documento aca
      // mismo y no en JS: sin el filtro vendrian tambien la citacion, el
      // acta y la decision, que esta pantalla no usa.
      .select('id, fecha_citacion, hora_citacion, empleado_nombre, empleado_cedula,'
        + ' empleado_cargo, empleado_area, celular, estado, asistencia, falta,'
        + ' importado_en, created_at,'
        + ' recordatorios:kardex_pd_notificaciones(firmada_at, rechazada_at, anulada_at,'
        + ' token_expira_at, primer_ingreso_at, created_at)')
      .eq('kardex_pd_notificaciones.documento', 'recordatorio')
      .not('fecha_citacion', 'is', null);
    if (desdeIso) q = q.gte('fecha_citacion', desdeIso);
    if (hastaIso) q = q.lte('fecha_citacion', hastaIso);
    const { data, error } = await q
      .order('fecha_citacion', { ascending: true })
      .order('hora_citacion', { ascending: true, nullsFirst: false });
    if (error) throw error;
    return data || [];
  },
  async getProcesosDisciplinarios() {
    const { data, error } = await window.supabaseClient
      .from('kardex_procesos_disciplinarios')
      // `faltas` pesa un entero por falta y hace falta en el LISTADO, no
      // solo en la ficha: pdVezPorFalta() cuenta los antecedentes "por esta
      // misma falta" recorriendo esta lista. Sin esto, una falta registrada
      // como secundaria no cuenta como antecedente y la escala se queda
      // corta en silencio.
      .select(`${this._colsLista()}, pruebas:kardex_procesos_disc_pruebas(id), faltas:kardex_procesos_disc_faltas(falta_num)`)
      .order('fecha_citacion', { ascending: false, nullsFirst: false });
    if (error) throw error;
    return data;
  },

  // Un proceso completo, para abrir su ficha, editarlo o imprimir su
  // documento. No se cachea a proposito: se abre despues de guardar y una
  // copia vieja mostraria lo que acaba de cambiar.
  async getProcesoDisciplinario(id) {
    const { data, error } = await window.supabaseClient
      .from('kardex_procesos_disciplinarios')
      .select(`${this._COLS_PROCESO}`
        + ', pruebas:kardex_procesos_disc_pruebas(id, archivo_url, archivo_nombre, descripcion, orden, created_at)'
        + ', faltas:kardex_procesos_disc_faltas(id, falta_num, orden)'
        + ', normas_sel:kardex_procesos_disc_normas(id, articulo, num, orden)'
        + ', hechos:kardex_procesos_disc_hechos(id, orden, titulo, texto, falta_num)'
        + ', preguntas:kardex_procesos_disc_preguntas(id, orden, pregunta, respuesta)')
      .eq('id', id)
      .single();
    if (error) throw error;
    return data;
  },

  // Estadística de procesos disciplinarios: solo conteos, por RPC y no
  // consultando la tabla. Así el tablero lo puede ver quien no tiene acceso
  // al expediente -- antes eran Gestión Humana y SST, que entraron al módulo
  // el 2026-11-23, y mañana será cualquier jefatura a la que se le quiera
  // dar el número sin darle los nombres. Leer la tabla directo le devolvería
  // cero filas, y un tablero en cero se lee como "no hubo procesos" en vez
  // de "no puedes ver esto".
  // La función exige su propio permiso y no devuelve ningún nombre
  // (ver sql/procesos_disciplinarios_estadistica_2026-10-13.sql).
  //
  // Vuelve como filas {dimension, etiqueta, total}; acá se arma el mapa
  // { dimension: [{label, count}] } que es lo que las gráficas esperan.
  async getEstadisticaProcesosDisciplinarios(desde, hasta) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_pd_estadistica', { p_desde: desde || null, p_hasta: hasta || null });
    if (error) throw error;
    const por = {};
    (data || []).forEach((f) => {
      (por[f.dimension] = por[f.dimension] || []).push({ label: f.etiqueta, count: Number(f.total) });
    });
    return por;
  },

  // La fila cruda de la hoja, solo cuando se abre una ficha.
  async getOrigenProceso(id) {
    const { data, error } = await window.supabaseClient
      .from('kardex_procesos_disciplinarios')
      .select('origen_fila')
      .eq('id', id)
      .single();
    if (error) throw error;
    return data?.origen_fila || null;
  },

  // `proceso` lleva los nombres de columna tal cual. Sin id = alta; con id =
  // edición (no se reescribe employee_id ni la copia de los datos de la
  // persona: un proceso a nombre de otro no es una corrección, es otro
  // proceso -- mismo criterio que los informes FO-GH-06).
  async guardarProcesoDisciplinario(proceso, id = null) {
    const { data: sessionData } = await window.supabaseClient.auth.getSession();
    const email = sessionData?.session?.user?.email || null;
    if (id) {
      const { employee_id, empleado_cedula, empleado_nombre, ...editables } = proceso;
      const { data, error } = await window.supabaseClient
        .from('kardex_procesos_disciplinarios')
        .update({ ...editables, updated_at: new Date().toISOString() })
        .eq('id', id)
        .select('id')
        .single();
      if (error) throw error;
      return data.id;
    }
    const { data, error } = await window.supabaseClient
      .from('kardex_procesos_disciplinarios')
      .insert({ ...proceso, creado_por_email: email })
      .select('id')
      .single();
    if (error) throw error;
    return data.id;
  },

  // Las faltas del Art. 108 de un proceso. Se borran y se vuelven a
  // insertar en vez de calcular que cambio: son tres o cuatro filas y el
  // diff es codigo que puede equivocarse para no ahorrar nada.
  //
  // El texto de la falta NO se guarda, solo su numero: vive en
  // js/catalogo-faltas.js, que es la transcripcion del RIT.
  async guardarFaltasProceso(procesoId, numeros) {
    const { data: sessionData } = await window.supabaseClient.auth.getSession();
    const email = sessionData?.session?.user?.email || null;
    const { error: errBorrar } = await window.supabaseClient
      .from('kardex_procesos_disc_faltas')
      .delete()
      .eq('proceso_id', procesoId);
    if (errBorrar) throw errBorrar;
    const filas = (numeros || [])
      .map((n) => Number(n))
      .filter((n) => Number.isFinite(n) && n > 0)
      .map((n, i) => ({
        proceso_id: procesoId, falta_num: n, orden: i, creado_por_email: email,
      }));
    if (!filas.length) return;
    const { error } = await window.supabaseClient
      .from('kardex_procesos_disc_faltas')
      .insert(filas);
    if (error) throw error;
  },

  // Los numerales elegidos, de cualquier articulo. `seleccion` es
  // [{articulo, num}] en el orden en que van impresos.
  async guardarNormasProceso(procesoId, seleccion) {
    const { data: sessionData } = await window.supabaseClient.auth.getSession();
    const email = sessionData?.session?.user?.email || null;
    const { error: errBorrar } = await window.supabaseClient
      .from('kardex_procesos_disc_normas')
      .delete()
      .eq('proceso_id', procesoId);
    if (errBorrar) throw errBorrar;
    const filas = (seleccion || [])
      .filter((s) => s && s.articulo && (s.num || s.num === 0))
      .map((s, i) => ({
        proceso_id: procesoId,
        articulo: String(s.articulo),
        num: String(s.num),
        orden: i,
        creado_por_email: email,
      }));
    if (!filas.length) return;
    const { error } = await window.supabaseClient
      .from('kardex_procesos_disc_normas')
      .insert(filas);
    if (error) throw error;
  },

  // Los hechos de la citación, uno por falta. Mismo criterio que las faltas
  // y los numerales: se borran y se vuelven a insertar.
  //
  // `motivo` NO se toca. Un proceso sin hechos acá imprime `motivo` como el
  // relato del único hecho, que es lo que hacen los 471 importados.
  async guardarHechosProceso(procesoId, hechos) {
    const { data: sessionData } = await window.supabaseClient.auth.getSession();
    const email = sessionData?.session?.user?.email || null;
    const { error: errBorrar } = await window.supabaseClient
      .from('kardex_procesos_disc_hechos')
      .delete()
      .eq('proceso_id', procesoId);
    if (errBorrar) throw errBorrar;
    const filas = (hechos || [])
      .filter((h) => h && String(h.titulo || '').trim() && String(h.texto || '').trim())
      .map((h, i) => ({
        proceso_id: procesoId,
        orden: i,
        titulo: String(h.titulo).trim(),
        texto: String(h.texto).trim(),
        falta_num: Number.isFinite(Number(h.falta_num)) && Number(h.falta_num) > 0
          ? Number(h.falta_num) : null,
        creado_por_email: email,
      }));
    if (!filas.length) return;
    const { error } = await window.supabaseClient
      .from('kardex_procesos_disc_hechos')
      .insert(filas);
    if (error) throw error;
  },

  // El cuestionario de la diligencia: la pregunta y lo que contestó, en
  // orden. Mismo criterio que los hechos y los numerales: se borran y se
  // vuelven a insertar.
  //
  // `acta_descargos` NO se toca. Un proceso sin preguntas acá imprime el
  // texto libre tal cual, que es lo que tienen los 298 ya escritos.
  //
  // Una pregunta sin respuesta SÍ se guarda: el cuestionario se puede
  // preparar antes de la diligencia. Lo que no se guarda es una fila sin
  // pregunta, que es una fila vacía que alguien añadió y no llenó.
  async guardarPreguntasProceso(procesoId, preguntas) {
    const { data: sessionData } = await window.supabaseClient.auth.getSession();
    const email = sessionData?.session?.user?.email || null;
    const { error: errBorrar } = await window.supabaseClient
      .from('kardex_procesos_disc_preguntas')
      .delete()
      .eq('proceso_id', procesoId);
    if (errBorrar) throw errBorrar;
    const filas = (preguntas || [])
      .filter((q) => q && String(q.pregunta || '').trim())
      .map((q, i) => ({
        proceso_id: procesoId,
        orden: i,
        pregunta: String(q.pregunta).trim(),
        respuesta: String(q.respuesta || '').trim() || null,
        creado_por_email: email,
      }));
    if (!filas.length) return;
    const { error } = await window.supabaseClient
      .from('kardex_procesos_disc_preguntas')
      .insert(filas);
    if (error) throw error;
  },
  async borrarProcesoDisciplinario(id) {
    const { error } = await window.supabaseClient
      .from('kardex_procesos_disciplinarios')
      .delete()
      .eq('id', id);
    if (error) throw error;
  },

  // ---- Notificar por link (WhatsApp / correo) ----
  // El documento va armado desde acá: lo construye PD_DOCS con el texto que
  // redactó el área jurídica, y el servidor lo guarda tal cual junto con su
  // huella. La huella la calcula el servidor, no nosotros: una que mande el
  // navegador no prueba nada.
  async notificarProcesoDisciplinario(procesoId, documento, titulo, html) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_pd_notificar', {
        p_proceso_id: procesoId,
        p_documento: documento,
        p_documento_titulo: titulo,
        p_documento_html: html,
        p_creada_por_nombre: await this.getMyDisplayName().catch(() => null),
      });
    if (error) throw error;
    return data;
  },

  async getNotificacionesProceso(procesoId) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_pd_notificaciones_de', { p_proceso_id: procesoId });
    if (error) throw error;
    return data || [];
  },

  // El celular para mandarle la notificacion por WhatsApp. Lo resuelve el
  // servidor encadenando tres fuentes -- la agenda del biometrico primero,
  // que es la que la persona confirmo al marcar -- y devuelve tambien el
  // numero tapado, para poder decir a donde va sin escribirlo completo.
  // Ver sql/pd_whatsapp_de_2026-12-21.sql.
  async getWhatsappProceso(procesoId) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_pd_whatsapp_de', { p_proceso_id: procesoId });
    if (error) throw error;
    return data || { ok: false, motivo: 'sin_respuesta' };
  },

  // ---- La citación por correo (v1.271.0, sql/pd_correo_citacion_2026-12-29.sql) ----
  // A qué correo saldría. Viene TAPADO: el correo entero solo lo usa el
  // servidor, que es quien lo manda.
  async getCorreoProceso(procesoId) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_pd_correo_de', { p_proceso_id: procesoId });
    if (error) throw error;
    return data || { ok: false, motivo: 'sin_respuesta' };
  },

  // La citacion revisada va al bucket del proceso, en notificaciones/. Las
  // policies del bucket ya dejan subir a quien agrega o edita procesos. Se
  // sube ANTES de crear la notificacion (con un nombre al azar), para que una
  // subida fallida no deje un link a medias. Desde v1.272.0 es el PDF que se
  // leyo completo antes de enviar (ext 'pdf'); el Word sigue sirviendo.
  async subirCitacionNotificacion(procesoId, idArchivo, blob, ext = 'docx') {
    const pdf = ext === 'pdf';
    const ruta = `notificaciones/${procesoId}/${idArchivo}.${pdf ? 'pdf' : 'docx'}`;
    const { error } = await window.supabaseClient.storage
      .from('procesos-disciplinarios')
      .upload(ruta, blob, {
        contentType: pdf ? 'application/pdf'
          : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        upsert: false,
      });
    if (error) throw error;
    return ruta;
  },

  // El link firmado con el que la persona descarga. Con `download` el
  // navegador lo baja con ese nombre en vez de intentar abrirlo.
  async firmarCitacionNotificacion(ruta, segundos, nombreDescarga) {
    const { data, error } = await window.supabaseClient.storage
      .from('procesos-disciplinarios')
      .createSignedUrl(ruta, segundos, { download: nombreDescarga || true });
    if (error) throw error;
    return data.signedUrl;
  },

  async adjuntarArchivoNotificacion(id, { ruta, nombre, url, expira, huella, bytes }) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_pd_notificacion_adjuntar', {
        p_id: id, p_ruta: ruta, p_nombre: nombre, p_url: url,
        p_url_expira: expira, p_huella: huella, p_bytes: bytes,
      });
    if (error) throw error;
    return data;
  },

  // El servidor pone el destinatario, el link y el vencimiento ({{LINK}} y
  // {{VENCE}} en el html) y lo manda al webhook de Pabbly que está en el
  // Vault. Ver el encabezado del SQL.
  async notificarCorreoProceso(id, asunto, html, texto) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_pd_notificar_correo', {
        p_id: id, p_asunto: asunto, p_html: html, p_texto: texto,
      });
    if (error) throw error;
    return data;
  },

  // El WhatsApp con el PDF adjunto, directo a WATI con la plantilla
  // documento_disciplinario (v1.272.0, sql/pd_citacion_whatsapp_2026-12-30.sql).
  // El numero lo decide la base; vuelve entero para decir a donde salio.
  async notificarWhatsappDocumento(id) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_pd_notificar_whatsapp_documento', { p_id: id });
    if (error) throw error;
    return data;
  },

  // ---------------------------------------------------------------
  // Videos del manual (modulo Ayuda)
  //
  // Guardan la direccion del video, no el video. Leer lo puede cualquiera
  // con cuenta; pegar y quitar, solo un administrador -- lo comprueba el
  // servidor (ver sql/ayuda_videos_2026-12-12.sql), no el navegador.
  // ---------------------------------------------------------------
  async getAyudaVideos() {
    const { data, error } = await window.supabaseClient.rpc('kardex_ayuda_videos');
    if (error) throw error;
    return data || [];
  },

  async guardarAyudaVideo(tema, url, titulo, minutos) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_ayuda_video_guardar', {
        p_tema: tema,
        p_url: url,
        p_titulo: titulo || null,
        p_minutos: (minutos === '' || minutos === null || minutos === undefined) ? null : Number(minutos),
      });
    if (error) throw error;
    return data;
  },

  async borrarAyudaVideo(tema) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_ayuda_video_borrar', { p_tema: tema });
    if (error) throw error;
    return data;
  },

  async getNotificacionDocumento(id) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_pd_notificacion_documento', { p_id: id });
    if (error) throw error;
    return data;
  },

  async anularNotificacionProceso(id) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_pd_notificacion_anular', { p_id: id });
    if (error) throw error;
    return data;
  },

  // net.http_post solo encola: el resultado del envío aparece después. Esto
  // lo va a buscar. Se llama al abrir la ficha, que es cuando importa.
  async refrescarEnviosProceso(procesoId) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_pd_envios_refrescar', { p_proceso_id: procesoId });
    if (error) throw error;
    return data;
  },

  // ---- Lo que llama la página pública (notificacion.html) ----
  async pdPublicaObtener(token) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_pd_publica_obtener', { p_token: token });
    if (error) throw error;
    return data;
  },

  async pdPublicaIdentificar(token, cedula) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_pd_publica_identificar', { p_token: token, p_cedula: cedula });
    if (error) throw error;
    return data;
  },

  // El link firmado del Word. Mismo candado que el documento: token + cédula.
  async pdPublicaArchivo(token, cedula) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_pd_publica_archivo', { p_token: token, p_cedula: cedula });
    if (error) throw error;
    return data;
  },

  async pdPublicaFirmar(token, cedula, firma, dispositivo) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_pd_publica_firmar', {
        p_token: token, p_cedula: cedula, p_firma: firma, p_dispositivo: dispositivo,
      });
    if (error) throw error;
    return data;
  },

  async pdPublicaNoFirmar(token, cedula, motivo, dispositivo) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_pd_publica_no_firmar', {
        p_token: token, p_cedula: cedula, p_motivo: motivo, p_dispositivo: dispositivo,
      });
    if (error) throw error;
    return data;
  },

  // La carpeta del bucket es el id del proceso: acá sí existe antes de subir
  // (a diferencia de los informes, donde el id lo genera la función al
  // guardar), así que agrupar por proceso es lo natural.
  async subirPruebaProceso(procesoId, file, orden = 0, descripcion = null) {
    const extension = (file.name.split('.').pop() || 'bin').toLowerCase();
    const archivoUrl = await this.uploadToBucket('procesos-disciplinarios', file, extension, procesoId);
    const { data: sessionData } = await window.supabaseClient.auth.getSession();
    const { error } = await window.supabaseClient
      .from('kardex_procesos_disc_pruebas')
      .insert({
        proceso_id: procesoId,
        archivo_url: archivoUrl,
        archivo_nombre: file.name,
        orden,
        descripcion: descripcion || null,
        creado_por_email: sessionData?.session?.user?.email || null,
      });
    if (error) throw error;
  },

  // La descripcion de la prueba y su posicion. La LETRA no se guarda: se
  // calcula por `orden` al imprimir, asi que mover una prueba no puede
  // dejar dos "b)" ni un hueco en la lista.
  async actualizarPruebaProceso(pruebaId, campos) {
    const { error } = await window.supabaseClient
      .from('kardex_procesos_disc_pruebas')
      .update(campos)
      .eq('id', pruebaId);
    if (error) throw error;
  },

  async borrarPruebaProceso(pruebaId) {
    const { error } = await window.supabaseClient
      .from('kardex_procesos_disc_pruebas')
      .delete()
      .eq('id', pruebaId);
    if (error) throw error;
  },

  // Trae los procesos del programa viejo. Es repetible: lo que ya se copió se
  // actualiza, no se duplica (unique en origen_key).
  // Va por lotes, igual que la importación de la hoja: de un solo golpe las
  // 303 filas se pasaban del statement_timeout y la llamada se caía entera
  // ("canceling statement due to statement timeout").
  async importarProcesosDisciplinarios(onProgreso) {
    const TAMANO = 60;
    let desde = 0;
    let total = null;
    let copiados = 0;
    let ultimo = null;
    // Tope de vueltas por si el servidor devolviera siempre 0 procesados: sin
    // él, un dato raro dejaría el bucle corriendo para siempre.
    for (let vuelta = 0; vuelta < 200; vuelta += 1) {
      const { data, error } = await window.supabaseClient.rpc('kardex_pd_importar', {
        p_desde: desde,
        p_limite: TAMANO,
      });
      if (error) throw error;
      const r = Array.isArray(data) ? data[0] : data;
      ultimo = r;
      copiados += Number(r?.copiados || 0);
      total = Number(r?.total || 0);
      const procesados = Number(r?.procesados || 0);
      desde += procesados;
      if (onProgreso) onProgreso(Math.min(desde, total), total);
      if (!procesados || desde >= total) break;
    }
    return {
      copiados,
      total: total || 0,
      con_empleado: Number(ultimo?.con_empleado || 0),
      sin_empleado: Number(ultimo?.sin_empleado || 0),
    };
  },

  // Sube las filas de la hoja publicada. Va por lotes porque las actas de
  // descargos son textos largos: las 417 filas juntas pesan unos 3,5 MB y una
  // sola petición de ese tamaño se cae en conexiones flojas (y si se cae, se
  // pierde todo). Por lotes, lo que ya entró queda.
  async importarProcesosDeHoja(filas, onProgreso) {
    const TAMANO = 40;
    const total = { recibidos: 0, insertados: 0, actualizados: 0, respetados: 0, sin_cedula: 0 };
    for (let i = 0; i < filas.length; i += TAMANO) {
      const lote = filas.slice(i, i + TAMANO);
      const { data, error } = await window.supabaseClient.rpc('kardex_pd_importar_hoja', { p_filas: lote });
      if (error) throw error;
      const r = Array.isArray(data) ? data[0] : data;
      Object.keys(total).forEach((k) => { total[k] += Number(r?.[k] || 0); });
      if (onProgreso) onProgreso(Math.min(i + TAMANO, filas.length), filas.length);
    }
    return total;
  },

  // ---- Mantenimiento: alistamientos y mantenimientos SICOV ---------------
  // Las tablas sicov_* son de la "Plataforma SICOV" (otra app, mismo
  // Supabase) que captura el alistamiento diario del conductor y lo entrega
  // por API a la Supertransporte. Acá SOLO se leen -- escribir sigue pasando
  // por sus edge functions, que son las que validan placa, cédula y
  // actividades. Ver sql/mantenimiento_sicov_2026-10-09.sql.
  //
  // Siempre por rango de fechas: son registros diarios por vehículo, así que
  // sin rango esto crece sin techo (una flota de 300 buses son ~110.000 filas
  // al año) y la pantalla se caería sola al cabo de unos meses.
  async getAlistamientosSicov({ desde, hasta, placa = '' } = {}) {
    let q = window.supabaseClient
      .from('sicov_alistamientos')
      .select('id, placa, fecha, registrado_en, conductor_nombre, conductor_num_id, responsable_nombre, kilometraje, estado, observaciones')
      .order('fecha', { ascending: false })
      .order('placa');
    if (desde) q = q.gte('fecha', desde);
    if (hasta) q = q.lte('fecha', hasta);
    if (placa) q = q.ilike('placa', `%${placa}%`);
    const { data, error } = await q;
    if (error) throw error;
    return data;
  },

  async getMantenimientosSicov({ desde, hasta, placa = '' } = {}) {
    let q = window.supabaseClient
      .from('sicov_mantenimientos')
      .select('id, placa, fecha, hora, tipo, responsable_nombre, responsable_num_id, detalle_libre, kilometraje, observaciones, creado_en')
      .order('fecha', { ascending: false })
      .order('hora', { ascending: false });
    if (desde) q = q.gte('fecha', desde);
    if (hasta) q = q.lte('fecha', hasta);
    if (placa) q = q.ilike('placa', `%${placa}%`);
    const { data, error } = await q;
    if (error) throw error;
    return data;
  },

  // El checklist urbano (Zamora y Aranjuez - Guadalupe). Otro sistema, otro
  // formulario y otra escala de estado que los alistamientos SICOV; por eso
  // va aparte y no mezclado con ellos.
  async getPreoperacionales({ desde, hasta, placa = '' } = {}) {
    let q = window.supabaseClient
      .from('preoperacionales')
      .select('*')
      .order('fecha', { ascending: false })
      .order('created_at', { ascending: false });
    if (desde) q = q.gte('fecha', desde);
    if (hasta) q = q.lte('fecha', hasta);
    if (placa) q = q.ilike('placa', `%${placa}%`);
    const { data, error } = await q;
    if (error) throw error;
    return data;
  },

  // El catálogo trae el nombre de cada actividad. Es pequeño y no cambia, así
  // que se pide una vez por entrada a la vista y se reutiliza.
  async getCatalogoActividadesSicov() {
    const { data, error } = await window.supabaseClient
      .from('sicov_cat_actividades')
      .select('id, descripcion, grupo, orden, aplica_alistamiento, aplica_mantenimiento')
      .order('orden', { nullsFirst: false })
      .order('id');
    if (error) throw error;
    return data;
  },

  // Las actividades de UN registro, al abrir su ficha. No viajan con la lista
  // porque son ~40 filas por alistamiento: en un mes de flota completa serían
  // cientos de miles de filas para pintar una tabla de encabezados.
  async getActividadesAlistamiento(alistamientoId) {
    const { data, error } = await window.supabaseClient
      .from('sicov_alistamiento_actividades')
      .select('actividad_id, conforme, observacion')
      .eq('alistamiento_id', alistamientoId);
    if (error) throw error;
    return data;
  },

  async getActividadesMantenimiento(mantenimientoId) {
    const { data, error } = await window.supabaseClient
      .from('sicov_mantenimiento_actividades')
      .select('actividad_id, observacion')
      .eq('mantenimiento_id', mantenimientoId);
    if (error) throw error;
    return data;
  },

  async getResumenProcesos() {
    const { data, error } = await window.supabaseClient.rpc('kardex_pd_resumen');
    if (error) throw error;
    return Array.isArray(data) ? data[0] : data;
  },

  // ---- Informe de gestión (indicadores SG-SST y PESV) ---------------------
  // El catálogo es chico (24 renglones) y no cambia de una consulta a otra, así
  // que la vista lo pide una vez y lo reutiliza al cambiar de año.
  async getIndicadoresGestion() {
    const { data, error } = await window.supabaseClient
      .from('kardex_ig_indicadores')
      .select('*')
      .eq('activo', true)
      .order('sistema')
      .order('orden');
    if (error) throw error;
    return data;
  },

  // Se traen dos años: el que se mira y el anterior, porque dos indicadores
  // tienen como meta "no empeorar frente al año pasado" y sin ese dato no se
  // pueden calificar.
  async getMedicionesGestion(anio) {
    const { data, error } = await window.supabaseClient
      .from('kardex_ig_mediciones')
      .select('*')
      .in('anio', [anio, anio - 1])
      .order('anio')
      .order('periodo');
    if (error) throw error;
    return data;
  },

  async getSeriesGestion(anio) {
    const { data, error } = await window.supabaseClient
      .from('kardex_ig_series')
      .select('*')
      .eq('anio', anio)
      .order('grupo')
      .order('orden');
    if (error) throw error;
    return data;
  },

  // El valor y el estado NO viajan desde el navegador: el valor lo calcula el
  // trigger a partir del numerador y el denominador, y el estado lo deriva la
  // vista comparando con la meta. Acá solo va lo que alguien contó.
  async guardarMedicionGestion(m) {
    const fila = {
      indicador_id: m.indicadorId,
      anio: m.anio,
      periodo: m.periodo,
      numerador: m.numerador,
      denominador: m.denominador,
      acumulado: !!m.acumulado,
      observacion: m.observacion || null,
    };
    if (m.numerador == null || m.denominador == null) fila.valor = m.valor;
    const { data, error } = await window.supabaseClient
      .from('kardex_ig_mediciones')
      .upsert(fila, { onConflict: 'indicador_id,anio,periodo' })
      .select()
      .single();
    if (error) throw error;
    return data;
  },

  async borrarMedicionGestion(id) {
    const { error } = await window.supabaseClient
      .from('kardex_ig_mediciones')
      .delete()
      .eq('id', id);
    if (error) throw error;
  },

  // Cuántas actividades de bienestar hubo en cada mes del año. Va por RPC y no
  // consultando kardex_actividades directo porque una cuenta puede tener el
  // informe de gestión y no el módulo Actividades: por RLS vería cero, que se
  // leería como "no se hizo ninguna" en vez de "no puedes ver eso". La función
  // exige el permiso del informe y devuelve solo mes y total.
  async getActividadesPorMesGestion(anio) {
    const { data, error } = await window.supabaseClient
      .rpc('kardex_ig_actividades_por_mes', { p_anio: anio });
    if (error) throw error;
    return data || [];
  },

  // Los años que de verdad tienen algo cargado, para no ofrecer años vacíos.
  async getAniosGestion() {
    const { data, error } = await window.supabaseClient
      .from('kardex_ig_mediciones')
      .select('anio')
      .order('anio', { ascending: false });
    if (error) throw error;
    return [...new Set((data || []).map((d) => d.anio))];
  },
};

// Todas las funciones async de esta capa pasan por acá para traducir
// errores de red (no hay internet, o la conexión se cae a medias) a un
// mensaje claro en español -- antes el error crudo del navegador (ej.
// "Failed to fetch") quedaba tal cual en el "No se pudo guardar: ..." de
// cada formulario, que no le dice nada a quien lo lee. No toca
// subscribeToChanges/unsubscribe (no son async, no hacen una petición que
// pueda fallar así).
Object.keys(DB).forEach((key) => {
  const original = DB[key];
  if (typeof original !== 'function' || original.constructor.name !== 'AsyncFunction') return;
  DB[key] = async function (...args) {
    try {
      return await original.apply(DB, args);
    } catch (err) {
      if (err instanceof TypeError && /fetch/i.test(err.message || '')) {
        throw new Error('Sin conexión a internet. Verifica tu red e intenta de nuevo.');
      }
      throw err;
    }
  };
});

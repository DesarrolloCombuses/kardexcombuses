// Rotación de personal: ingresos y egresos por mes (últimos 12 meses
// rodantes), leído en gráficas. Copia local de helpers (no compartidos con
// otras vistas a propósito, mismo criterio del resto del repo -- ver
// siniestros-transito.js / personal-alertas.js, de donde se copiaron los
// patrones de "mes calendario + selector" y de barras rankeadas).
//
// Fuente de datos: DB.getEmployeesConPerfil({onlyActive:false}) en una sola
// llamada trae employees (fecha_salida, motivo_renuncia, activo) +
// perfil_sociodemografico embebido (fecha_ingreso). OJO: fecha_ingreso vive
// en un perfil OPCIONAL -- un empleado sin ese perfil llenado no aparece en
// "Ingresos" (se cuenta aparte, ver _sinFechaIngreso), en vez de inventarle
// una fecha o usar created_at como aproximación silenciosa.
//
// Para la PLANTA (el denominador de la rotación) sí se usa created_at, pero
// como cota inferior declarada, no como aproximación silenciosa: ver
// `presenteDesde` en _load() y el aviso de cobertura en _renderIndicadores().
// Son dos cosas distintas -- quién ENTRÓ ese mes tiene que ser una fecha de
// ingreso real; quién ESTABA trabajando ese mes admite un "desde al menos".

const PR_MESES_CORTOS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

function prParseFechaIso(fechaIso) {
  if (!fechaIso) return null;
  const m = String(fechaIso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  // Por componentes (hora local), no new Date(string) sobre el ISO
  // completo -- evita el corrimiento de un día por zona horaria (UTC-5).
  const [, yyyy, mm, dd] = m;
  const d = new Date(Number(yyyy), Number(mm) - 1, Number(dd));
  return isNaN(d.getTime()) ? null : d;
}

function prFormatFecha(d) {
  return d ? d.toLocaleDateString('es-CO') : '—';
}

// Voluntario o involuntario, a partir del motivo de salida -- que es texto
// libre: hay ~40 formas distintas de escribir cuatro motivos, con erratas
// ("TERMINACIONDE", "CONTRTAO") y con narrativas largas pegadas al final.
//
// Se clasifica por COMO EMPIEZA, no por que palabras contiene: varios
// motivos dicen "terminacion de contrato ... hace entrega de su carta de
// renuncia", y buscar "renuncia" en cualquier parte los contaria al reves.
//
// Lo que no encaja en ninguno queda SIN CLASIFICAR y se muestra aparte. No
// se reparte en el grupo mas probable: un indicador que se entrega a
// Gerencia no puede llevar adivinanzas adentro.
function prNormalizaMotivo(motivo) {
  let t = String(motivo || '').toUpperCase();
  t = t.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  // "TERMINACIONDE", "CONTRATOCON", "CONTRATOE N": faltan o sobran espacios.
  t = t.replace(/\s+/g, ' ').trim();
  return t;
}

// Una ficha cerrada con motivo "ERROR" o "DUPLICADO" no es una salida: es un
// registro creado por equivocación o repetido, y la persona (si existe) ya
// está contada en su otra ficha. En diciembre de 2026 había una "ERROR" con
// fecha de salida (sola ponía a un área pequeña en 33% de rotación), una
// "ESTA DUPLICADO" y 172 "DUPLICADO -- MISMO EMPLEADO QUE..." de la fusión de
// septiembre, que sin salida ni ingreso inflaban el aviso de "gente que ya no
// está y no se sabe cuándo entró". No cuentan como egreso, planta ni ingreso.
// "ERROR" se compara entero y "DUPLICADO" por el arranque del texto, no por
// "contiene", para no tragarse un motivo real que mencione la palabra.
function prEsRegistroErrado(motivo) {
  return /^(ERROR\.?|(ESTA )?DUPLICAD[OA]\b.*)$/.test(prNormalizaMotivo(motivo));
}

function prClasificaMotivo(motivo) {
  const t = prNormalizaMotivo(motivo);
  if (!t) return 'sin_clasificar';
  // El arranque del texto manda. "TERMINACION" cubre tambien "TERMINACIONDE"
  // y "TERMINACION DE CONTRTAO": basta con que la palabra empiece asi.
  if (/^TERMINAC/.test(t)) return 'involuntario';
  if (/^RENUNCIA|^RETIRO VOLUNTARIO|^VOLUNTARIA/.test(t)) return 'voluntario';
  if (/VOLUNTAR/.test(t)) return 'voluntario';
  return 'sin_clasificar';
}

// La fecha de hoy en Colombia, como 'YYYY-MM-DD'.
//
// `new Date().toISOString()` da la fecha en UTC, y Colombia va cinco horas
// atrás: entre las 7 de la noche y la medianoche devuelve el día siguiente.
// En un indicador por meses eso se nota poco, pero el último día del mes
// movía el mes entero. Ver también gh-ausentismo/index.ts, donde el mismo
// error metía los turnos de mañana como ausencias.
function prHoyEnColombia() {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
  } catch (e) {
    // Si el navegador no trae esa zona, restar cinco horas da lo mismo:
    // Colombia no cambia de hora en todo el año.
    return new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);
  }
}

// '2026-11-28' -> '28 de noviembre'. Se parte el texto en vez de construir
// un Date para no toparse otra vez con el desfase de zona horaria.
function prFechaLarga(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  if (!m) return '';
  const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
    'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  return `${Number(m[3])} de ${meses[Number(m[2]) - 1] || ''}`;
}

function prEscapeHtml(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Etiqueta corta armada a mano ("Sep 26"). Con toLocaleDateString en es-CO
// el formato corto sale como "sept de 26", que en el eje de una gráfica de
// 12 columnas se lee pésimo y no cabe.
function prEtiquetaMesCorta(key) {
  const [anio, mes] = key.split('-').map(Number);
  return `${PR_MESES_CORTOS[mes - 1]} ${String(anio).slice(2)}`;
}

function prEtiquetaMesLarga(key) {
  const [anio, mes] = key.split('-').map(Number);
  const s = new Date(anio, mes - 1, 1).toLocaleDateString('es-CO', { month: 'long', year: 'numeric' });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function prDistribucion(items, getKey) {
  const mapa = new Map();
  items.forEach((it) => {
    const k = (getKey(it) || '').trim() || 'Sin dato';
    mapa.set(k, (mapa.get(k) || 0) + 1);
  });
  return [...mapa.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count);
}

// Columnas verticales agrupadas: la gráfica principal. Dos series (entraron
// / salieron) sobre los mismos 12 meses, para ver de un vistazo los meses en
// que se fue más gente de la que entró.
function prRenderColumnas(elId, filas) {
  const el = document.getElementById(elId);
  const max = Math.max(1, ...filas.map((f) => Math.max(f.ingresos, f.egresos)));
  el.innerHTML = `
    <div class="col-chart-inner">
      <div class="col-chart-plot">
        ${filas.map((f) => `
          <div class="col-bars" title="${prEscapeHtml(f.titulo)}: ${f.ingresos} ingreso(s), ${f.egresos} egreso(s)">
            <span class="col-bar in" data-pct="${(f.ingresos / max) * 100}"><span class="col-bar-value">${f.ingresos || ''}</span></span>
            <span class="col-bar out" data-pct="${(f.egresos / max) * 100}"><span class="col-bar-value">${f.egresos || ''}</span></span>
          </div>
        `).join('')}
      </div>
      <div class="col-chart-axis">
        ${filas.map((f) => `<span class="col-label">${prEscapeHtml(f.label)}</span>`).join('')}
      </div>
    </div>
  `;
  requestAnimationFrame(() => {
    el.querySelectorAll('.col-bar').forEach((bar) => { bar.style.height = bar.dataset.pct + '%'; });
    // En pantalla angosta la gráfica no cabe entera y arranca mostrando los
    // meses más viejos, dejando el mes actual escondido a la derecha; se
    // posiciona al final, que es por donde se empieza a mirar.
    el.scrollLeft = el.scrollWidth;
  });
}

// Barras horizontales comparadas: una fila por área/cargo con sus dos
// series. Horizontal (y no columnas como arriba) porque acá las etiquetas
// son largas -- "CONDUCTORES AEROPUERTO" no cabe bajo una columna.
function prRenderComparadas(elId, filas) {
  const el = document.getElementById(elId);
  if (!filas.length) {
    el.innerHTML = '<p class="empty-note">Sin datos en este período.</p>';
    return;
  }
  const max = Math.max(1, ...filas.map((f) => Math.max(f.ingresos, f.egresos)));
  el.innerHTML = filas.map((f) => `
    <div class="cmp-row">
      <div class="cmp-head">
        <span class="cmp-label" title="${prEscapeHtml(f.label)}">${prEscapeHtml(f.label)}</span>
        <span class="cmp-nums"><b class="in">+${f.ingresos}</b><b class="out">−${f.egresos}</b></span>
      </div>
      <span class="cmp-track"><span class="cmp-fill in" data-pct="${(f.ingresos / max) * 100}"></span></span>
      <span class="cmp-track"><span class="cmp-fill out" data-pct="${(f.egresos / max) * 100}"></span></span>
    </div>
  `).join('');
  requestAnimationFrame(() => {
    el.querySelectorAll('.cmp-fill').forEach((bar) => { bar.style.width = bar.dataset.pct + '%'; });
  });
}

// Barras rankeadas de una sola serie (motivos de salida). Mismo patrón que
// personal-alertas.js / alertas-vencimientos.js.
const PR_PALETA = ['#d33d2b', '#e8743b', '#c9557e', '#8f5fd6', '#2f6fed', '#20b2aa', '#5ec26a', '#ff9f43'];

function prRenderRankeadas(elId, dist) {
  const el = document.getElementById(elId);
  const total = dist.reduce((s, d) => s + d.count, 0);
  if (total === 0) {
    el.innerHTML = '<p class="empty-note">Sin datos en este período.</p>';
    return;
  }
  const max = Math.max(...dist.map((d) => d.count)) || 1;
  let colorIdx = 0;
  el.innerHTML = dist.map((d, i) => {
    const esSinDato = d.label === 'Sin dato';
    const color = esSinDato ? '#c9d0db' : PR_PALETA[colorIdx++ % PR_PALETA.length];
    const pct = (d.count / total) * 100;
    return `
      <div class="ranked-row ${i === 0 && !esSinDato ? 'top-rank' : ''}">
        <span class="ranked-rank">${i + 1}</span>
        <div class="ranked-body">
          <div class="ranked-top-row">
            <span class="ranked-label" title="${prEscapeHtml(d.label)}">${prEscapeHtml(d.label)}</span>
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
}

// Barras horizontales simples en orden fijo (antigüedad al salir): acá el
// orden es el de los tramos, NO por magnitud -- rankearlo perdería la
// lectura de "se van apenas entran".
function prRenderTramos(elId, tramos) {
  const el = document.getElementById(elId);
  const total = tramos.reduce((s, t) => s + t.count, 0);
  if (total === 0) {
    el.innerHTML = '<p class="empty-note">Sin datos en este período.</p>';
    return;
  }
  const max = Math.max(...tramos.map((t) => t.count)) || 1;
  el.innerHTML = tramos.map((t) => `
    <div class="bar-row">
      <span class="bar-label" title="${prEscapeHtml(t.label)}">${prEscapeHtml(t.label)}</span>
      <span class="bar-track"><span class="bar-fill rojo" data-pct="${(t.count / max) * 100}"></span></span>
      <span class="bar-value">${t.count}</span>
    </div>
  `).join('');
  requestAnimationFrame(() => {
    el.querySelectorAll('.bar-fill').forEach((bar) => { bar.style.width = bar.dataset.pct + '%'; });
  });
}

function prRenderTablaPersonas(elId, personas, tipo) {
  const cols = tipo === 'egreso' ? 6 : 5;
  const tbody = document.querySelector(`#${elId} tbody`);
  if (!personas.length) {
    tbody.innerHTML = `<tr><td colspan="${cols}" class="empty-note">Sin ${tipo === 'egreso' ? 'egresos' : 'ingresos'} en este período.</td></tr>`;
    return;
  }
  tbody.innerHTML = personas.map((p) => `
    <tr>
      <td data-label="Fecha">${prFormatFecha(p.fecha)}</td>
      <td data-label="Nombre">${prEscapeHtml(p.nombre)}</td>
      <td data-label="Cédula">${prEscapeHtml(p.cedula || '—')}</td>
      <td data-label="Cargo">${prEscapeHtml(p.cargo || '—')}</td>
      <td data-label="Área">${prEscapeHtml(p.area || '—')}</td>
      ${tipo === 'egreso' ? `<td data-label="Motivo">${prEscapeHtml(p.motivo || '—')}</td>` : ''}
    </tr>
  `).join('');
}

// Qué mide cada indicador, en palabras.
//
// El documento "Indicadores Mensuales GH CB" trae las fórmulas, pero quien
// abre el tablero no tiene el documento al lado: veía diez filas con un
// número y una meta, sin manera de saber qué significaba ninguno ni por qué
// dos de ellos estaban vacíos. Esto vive acá, al lado de la definición del
// tablero, para que no se pueda cambiar una meta sin ver su explicación.
//
// El HTML de estos textos es literal del código fuente, no dato de nadie,
// así que se inserta sin escapar para poder marcar en negrita lo que
// importa. Si alguna vez un texto de estos viniera de la base de datos,
// tendría que pasar por prEscapeHtml.
// Desde cuando el TABLERO toma la medicion del ERP para el indicador 4
// (seguimiento a contratos). La base mide desde diciembre de 2026 (v_corte en
// kardex_contratos_indicador_evaluacion), pero hasta el 2026-12-23 nadie
// anotaba en el ERP las evaluaciones de prueba ni de prorroga: ese dia se
// cargaron los contratos del Excel de nomina y se creo la manera de anotar la
// de prueba. Diciembre medido salia en 0% por lo que faltaba ANOTAR, no por
// lo que falto hacer. Agosto a diciembre de 2026 los declaro Gestion Humana
// (PR_DADOS_POR_GH) y el ERP manda desde enero de 2027.
const PR_CONTRATOS_DESDE = '2027-01';

// Desde cuando la BASE cuenta las evaluaciones de contrato (el v_corte de
// kardex_contratos_indicador_evaluacion). El detalle del indicador 4 muestra
// lo anotado desde este mes, aunque el tablero lo tome desde
// PR_CONTRATOS_DESDE: antes de diciembre el registro no esta completo (solo
// estan los contratos del Excel de nomina) y noviembre lo declaro Gestion
// Humana con otra cuenta (11 de 12); ponerle al lado una lista corta lo
// contradiria.
const PR_CONTRATOS_REGISTRO_DESDE = '2026-12';

// Indicadores 9 (retencion de personal nuevo) y 10 (rotacion temprana): la
// cohorte se mide al terminar el PERIODO DE PRUEBA, 18 dias contando el de
// ingreso (CT_PRUEBA_DIAS en js/contratos-alertas.js). Decision del usuario
// del 2026-12-23: "si pongo diciembre me esta comparando con septiembre,
// recuerda los contratos a 3 meses y el periodo de prueba de los 18 dias".
//
// El documento de Gerencia dice 90 dias ("llegan activos al dia 90"), y con
// eso el informe de diciembre tenia que usar a los que entraron en
// septiembre. Ahora el informe de cada mes es la cohorte que INGRESO ese
// mes. Se le advirtio antes de elegir: las salidas entre el dia 18 y el 90
// dejan de contar en los dos, y son la mayoria (6 de 10 en septiembre, 7 de
// 9 en octubre). Esas siguen en el indicador 1 (rotacion del mes).
const PR_DIAS_COHORTE = 18;

// Meses que Gestion Humana DIO POR CUMPLIDOS, por indicador. La llave es la
// `fuente` del TABLERO.
//
// Se muestran como "Cumple" y entran al promedio en 100%, pero SIN numero:
// poner la meta como si se hubiera medido seria fabricar una medicion. Por
// eso la celda tiene origen propio, 'dado', y dice "dado por cumplido" en
// pantalla y en el papel, igual que un reportado dice "reportado": Gerencia
// tiene que poder distinguir lo medido de lo declarado. Fuera del rango no
// hay nada. Es el mismo criterio del corte de disciplinarios
// (AG_CORTE_MEDICION).
//
// Una `excepcion` es un mes que Gestion Humana NO da por cumplido y del que
// declara la cuenta: va con su numero y origen 'declarado', y se juzga contra
// la meta como cualquier otro.
//
// Lo medido y lo reportado a mano mandan sobre lo dado; en el 4 no hay medido
// en el rango porque el tablero lo toma desde PR_CONTRATOS_DESDE.
//
// Los textos van al repositorio publico: nada de nombres de personas.
const PR_DADOS_POR_GH = {
  // Indicador 6 (tiempo de cobertura de vacantes), decisiones de Gestion
  // Humana del 2026-12-23. Primero: "todavia no tenemos una funcion para
  // medir las vacantes por medio del ERP; lo que vamos a hacer es que se
  // cumplio desde agosto hasta lo que va de diciembre". Despues, la regla:
  // "son las contrataciones que superan los 18 dias de prueba [...] todo los
  // que aprueban estan al dia". Cada contratacion que pasa la prueba es una
  // vacante cubierta a tiempo; la que se va en la prueba no cubre nada.
  //
  // El ERP cuenta a las personas (_vacantesPorRegla); que fueran a tiempo lo
  // DECLARA Gestion Humana, porque nadie registra la fecha de aprobacion de la
  // vacante (kardex_vacantes esta vacia). Por eso el mes sale "Cumple" con el
  // numero de cubiertas y SIN dias: poner 15 o menos como si se hubieran
  // contado seria fabricar la medicion. No tiene `hasta`: es la definicion
  // del indicador, no un periodo. Lo medido y lo reportado a mano mandan,
  // como en los demas (agosto a noviembre de 2026 tienen dias reportados).
  vacantes: {
    desde: '2026-08',
    hasta: null,
    regla: 'prueba',
    nota: 'Indicador 6: el ERP no tiene la fecha de aprobación de las vacantes, así que desde agosto '
      + 'de 2026 Gestión Humana cuenta cada contratación que pasa los 18 días del periodo de prueba '
      + 'como una vacante cubierta a tiempo, y la que se va durante la prueba no cubre la vacante. El '
      + 'ERP cuenta a las personas; que fueran a tiempo lo declara Gestión Humana. Por eso un mes así '
      + 'sale como Cumple, con el número de vacantes cubiertas pero sin número de días, y cuenta como '
      + '100%. Si el mes tiene vacantes registradas en Aspirantes, o días reportados a mano, manda eso.',
  },
  // Indicador 4 (seguimiento a contratos), decision del 2026-12-23: "si
  // cumplen todos los meses, menos con el vencimiento de contrato de [una
  // persona], que fue un caso reconocido por gestion humana". Ese contrato
  // vencio el 1 de diciembre sin la evaluacion de prorroga, que tocaba el
  // 26 de noviembre (fecha interna). Por la regla del indicador esa
  // evaluacion cuenta en noviembre, que
  // tenia 12 exigibles (13 menos una persona que se retiro antes del plazo).
  contratos: {
    desde: '2026-08',
    hasta: '2026-12',
    excepciones: {
      '2026-11': { aTiempo: 11, debian: 12 },
    },
    nota: 'El indicador 4 está dado por cumplido por Gestión Humana de agosto a diciembre de 2026: '
      + 'las evaluaciones de prueba y de prórroga se hicieron, pero no se anotaban en el ERP, que lo '
      + 'mide desde enero de 2027. Cada mes dado cuenta como 100%. La excepción es noviembre, que '
      + 'Gestión Humana declara en 11 de 12 evaluaciones a tiempo (91,7%): un contrato venció el 1 '
      + 'de diciembre sin la evaluación de prórroga, que tocaba el 26 de noviembre.',
  },
};

// Dónde está, más abajo en el Tablero de Gerencia, la tabla mes a mes de
// cada indicador. El detalle que se abre al hacer clic en el indicador
// general lee de ahí las cifras del mes en vez de recalcularlas: así el
// detalle y la tabla de la sección no pueden decir cosas distintas.
// `quitar`: columnas de esa tabla que son de OTRO indicador (la de rotación
// trae también las series del 9 y el 10). La columna 0 (el mes) sobra
// siempre. El 9 y el 10 no están: su número es de la cohorte del mes y se
// detalla con las personas, no con esa tabla.
const PR_SECCIONES = {
  1: { tbody: 'pr-ind-tbody', quitar: [7, 8] },
  2: { tbody: 'pr-inc-tbody' },
  3: { tbody: 'pr-ev-tbody' },
  4: { tbody: 'pr-eval-tbody' },
  5: { tbody: 'pr-plan-tbody' },
  // `alterno`: donde buscar la fila del mes al ir a la sección cuando la
  // tabla principal no la tiene (el 6 sin vacantes registradas usa la regla
  // de la prueba, que va en su propia tabla).
  6: { tbody: 'pr-vac-tbody', alterno: 'pr-vac-regla-tbody' },
  7: { tbody: 'pr-cap-tbody' },
  8: { tbody: 'pr-acc-tbody' },
};

const PR_FICHAS = {
  1: {
    mide: 'Qué parte de la planta se fue durante el mes.',
    formula: 'Egresos del mes <strong>÷</strong> planta promedio del mes, donde la planta '
      + 'promedio es (personal al inicio + personal al cierre) ÷ 2.',
    origen: 'Lo calcula el ERP con la fecha de ingreso del perfil sociodemográfico y la fecha '
      + 'de salida del empleado. La tabla de abajo trae también las series de los indicadores 9 y 10. '
      + '<strong>Ojo con dos cosas al leerlo:</strong> el mes en curso lleva solo los retiros de los '
      + 'días corridos, así que va a parecer el mejor del año hasta que cierre; y a los activos sin '
      + 'fecha de ingreso la planta los cuenta desde el día en que entraron a la base, que es lo más '
      + 'temprano que se sabe de ellos — en los meses anteriores a ese día la planta queda corta y '
      + 'el porcentaje sale más alto de lo real. Una ficha cerrada con motivo de salida '
      + '<strong>«ERROR»</strong> o <strong>«DUPLICADO»</strong> no cuenta: es un registro repetido '
      + 'o creado por equivocación, no alguien que se fue.',
  },
  2: {
    mide: 'Qué parte del tiempo disponible no se trabajó.',
    formula: 'Días de ausencia <strong>÷</strong> (planta promedio × días cubiertos del mes) × 100.',
    origen: 'El <strong>reporte de novedades de nómina</strong> (Buk): incapacidades, licencias, '
      + 'permisos e inasistencias ya aprobadas, para <strong>toda la planta</strong>. Lo carga '
      + 'Gestión Humana; el denominador lo pone el ERP. <strong>Las suspensiones no cuentan</strong>: '
      + 'son sanción disciplinaria, no ausencia, y ya se miden en procesos disciplinarios. Una '
      + 'novedad que cruza de un mes a otro se reparte día a día entre los dos. Hasta el 21/12/2026 '
      + 'este indicador salía de los turnos sin marcación, que solo cubrían al 37% de la planta: eso '
      + 'quedó como referencia aparte, abajo.',
  },
  // El de turnos NO desapareció: sigue sirviendo para otra pregunta -- cuánto
  // turno se dejó de cubrir -- que el reporte de nómina no responde. Lo que
  // dejó de ser es el número del tablero.
  '2t': {
    nombre: 'Turnos programados sin marcación',
    meta: 'Sin meta propia',
    mide: 'Cuánto turno programado se quedó sin nadie que marcara.',
    formula: 'Horas de turnos sin marcación <strong>÷</strong> horas programadas del mes.',
    origen: 'Turnos y asistencia del sistema de enturnamiento, así que solo cubre al personal '
      + '<strong>con turno programado</strong> — 136 personas de 372 activos. <strong>No '
      + 'distingue</strong> incapacidad, permiso ni falta injustificada: solo dice que había turno y '
      + 'no hubo marcación, y una marcación que falló pesa igual que una ausencia real. El registro '
      + 'arrancó en mayo de 2026, así que los primeros meses miden la puesta en marcha del sistema. '
      + '<strong>No se suma con el indicador 2</strong> ni lo reemplaza: es otra lectura del mismo mes.',
  },
  3: {
    mide: 'Si cada jefe evaluó a su gente dentro del mes.',
    formula: 'Evaluaciones completadas en plazo <strong>÷</strong> evaluaciones que vencían en el '
      + 'mes. Todo empleado activo debe una al mes y el plazo es el último día del mes.',
    origen: 'Las evaluaciones registradas en <strong>Evaluaciones de desempeño</strong>. Quién '
      + 'evalúa a quién sale del organigrama, no se digita. Las que hoy no tienen a quién '
      + 'pedírselas se cuentan en columna aparte: no es lo mismo que un jefe no evalúe a que no '
      + 'haya jefe que evalúe. <strong>Se mide desde diciembre de 2026</strong>, el primer mes completo '
      + 'con el módulo. Y el mes en curso no tiene porcentaje hasta el último día: antes de esa fecha '
      + 'ninguna evaluación ha vencido, así que no hay nada que juzgar todavía.',
  },
  4: {
    mide: 'Si el líder evaluó a tiempo los dos momentos de cada contrato a término fijo: el final '
      + 'del periodo de prueba (sale o se queda) y la prórroga.',
    formula: 'Evaluaciones hechas en plazo <strong>÷</strong> evaluaciones que vencían en el mes '
      + '(de prueba y de prórroga).',
    origen: 'Los contratos a término fijo de <strong>Personal → Alertas</strong>. La de prueba vence '
      + 'el último día de la prueba (la alerta sale 5 días antes); la de prórroga, en la fecha '
      + 'interna del contrato, que con el preaviso entregado al firmar es 5 días antes del '
      + 'vencimiento. Evaluar después cuenta como incumplimiento. Al contrato sin fecha interna no '
      + 'se le exige la de prórroga, y a quien se retiró antes del plazo no se le exige nada. '
      + '<strong>El ERP lo mide desde enero de 2027.</strong> De agosto a diciembre de 2026 está '
      + '<strong>dado por cumplido</strong> por Gestión Humana: las evaluaciones se hicieron, pero no se '
      + 'anotaban en el ERP. La excepción es noviembre, que Gestión Humana declara en 11 de 12 a tiempo.',
  },
  5: {
    mide: 'Si las acciones comprometidas se cerraron a tiempo y con soporte.',
    formula: 'Acciones que vencían en el mes, cerradas en plazo <strong>y con evidencia</strong>, '
      + '<strong>÷</strong> acciones que vencían en el mes.',
    origen: '<strong>Planes de mejora</strong>. Cerrar tarde y cerrar sin evidencia cuentan los dos '
      + 'como incumplimiento, pero salen en columnas distintas porque son problemas distintos: uno '
      + 'de tiempo y otro de soporte. Las reprogramadas se cuentan debajo del mes, para que un '
      + '100% conseguido corriendo plazos no se lea igual que uno limpio. Cuando la acción es una '
      + 'actividad (un compartir, una capacitación, una entrega), su evidencia son las <strong>fotos de '
      + 'la actividad</strong>: la primera foto la deja cumplida en la fecha de la actividad.',
  },
  6: {
    mide: 'Cuánto se demora llenar una vacante desde que se aprueba.',
    formula: 'Promedio de días entre la fecha de aprobación de la requisición y la fecha en que '
      + 'se cubrió.',
    origen: 'Las vacantes registradas en <strong>Aspirantes</strong>, que hoy son ninguna: nadie '
      + 'registra la fecha de aprobación. Un mes sin vacantes registradas toma los días que Gestión '
      + 'Humana reporte a mano y, si no hay, <strong>la regla de Gestión Humana</strong> (desde '
      + 'agosto de 2026): cada contratación que pasa los 18 días del periodo de prueba es una vacante '
      + 'cubierta a tiempo, y la que se va durante la prueba no cubre la vacante. El ERP cuenta a las '
      + 'personas con la fecha de ingreso del perfil sociodemográfico; que fueran a tiempo lo '
      + '<strong>declara Gestión Humana</strong>. Por eso ese mes sale como Cumple, con el número de '
      + 'vacantes cubiertas pero sin número de días. Quien sigue en prueba se cuenta cuando la termine.',
  },
  7: {
    mide: 'Si quedó constancia de la inducción de cada persona que entró.',
    formula: 'Ingresos del mes que recibieron la inducción <strong>÷</strong> ingresos del mes.',
    origen: 'El denominador <strong>no se digita</strong>: son los ingresos del mes, que salen de la '
      + 'fecha de ingreso del perfil sociodemográfico — la misma del indicador 1. El numerador se '
      + 'registra <strong>solo, sin que nadie lo digite</strong> (decisión de Gestión Humana del '
      + '21/12/2026): SST le dicta la inducción a toda persona que ingresa, así que el sistema le '
      + 'crea la constancia a cada ingreso una vez al día. La constancia individual sigue siendo la '
      + '<strong>planilla firmada que reposa en el archivo físico</strong>; la del ERP lleva la fecha '
      + 'de ingreso y queda marcada como cargue en bloque, por eso no entra en el promedio de días. '
      + 'Quien entró hoy se cuenta desde mañana: la inducción vence el día de ingreso y la constancia '
      + 'se crea a la 1 a. m. '
      + '<strong>Este indicador dará 100% todos los meses</strong>, y eso no es un logro del mes: es '
      + 'la política, que no cambia. Lo que sí podrá salir mal — y medirse de verdad — son las '
      + 'capacitaciones con prueba, cuando entren al ERP.',
  },
  8: {
    mide: 'Qué parte de la planta se accidentó durante el mes.',
    formula: 'Accidentes de trabajo del mes <strong>÷</strong> planta promedio del mes × 100 '
      + '(frecuencia). La pantalla de Accidentalidad muestra además la severidad '
      + '— (días perdidos + días cargados) ÷ planta × 100 — y la proporción de accidentes '
      + 'mortales, que es del año y no del mes.',
    origen: 'Sale de <strong>Accidentalidad laboral</strong>, donde SST registra cada accidente '
      + 'con su fecha, la persona y los días de incapacidad. Los índices se calculan solos. '
      + '<strong>Dos cosas al leerlo:</strong> el mes en curso lleva solo los días corridos, y '
      + 'los días de incapacidad se reparten en el calendario desde la fecha del accidente, así '
      + 'que un mes puede tener severidad sin ningún accidente nuevo. '
      + 'Antes se intentó medir desde Incapacidades: de los 9 accidentes de 2026 solo tenía 4, '
      + 'porque ahí únicamente llegan los que generaron incapacidad y alguien registró. '
      + 'Los <strong>incidentes</strong> (los que no dejaron lesionado) se registran igual, pero '
      + 'no suman en ningún índice: si contaran, registrar lo que casi pasa saldría caro.',
    meta_nota: 'La meta sale de la matriz de indicadores de SST, que la escribe como 0,01; '
      + 'en la escala de esta pantalla eso es 1%. Falta que SST lo confirme.',
  },
  9: {
    mide: 'De los que entraron en un mes, cuántos superaron el periodo de prueba de 18 días.',
    formula: 'Ingresos del mes que siguieron activos al terminar los 18 días de prueba <strong>÷</strong> '
      + 'ingresos del mes.',
    origen: 'ERP, en la misma tabla del <strong>indicador 1</strong>, más arriba. Una cohorte queda '
      + '"sin cerrar" mientras alguno de sus ingresos no haya terminado la prueba, y hasta entonces '
      + 'no es definitiva: una retención alta porque a la gente no le ha dado tiempo de irse no es retención. '
      + 'En el informe de cada mes van <strong>los que ingresaron ese mes</strong>; mientras alguno siga en '
      + 'prueba sale igual, marcada como provisional, y solo puede bajar. <strong>Se mide al terminar la '
      + 'prueba de 18 días</strong>, por decisión de Gestión Humana: el documento de Gerencia dice 90 días. '
      + 'Quien se va después de la prueba no cuenta aquí, sino en el indicador 1.',
  },
  10: {
    mide: 'De los que entraron en un mes, cuántos se fueron durante el periodo de prueba de 18 días.',
    formula: 'Es el complemento de la retención: el 9 y el 10 <strong>suman 100%</strong>.',
    origen: 'ERP, en la misma tabla del <strong>indicador 1</strong>, más arriba. Igual que el 9, '
      + 'en el informe de cada mes van <strong>los que ingresaron ese mes</strong>, y mientras alguno siga '
      + 'en prueba sale provisional: hasta el cierre de la cohorte solo puede subir.',
  },
};

// Dos pantallas, un solo motor.
//
// Hasta v1.178.0 el tablero mensual de Gerencia vivía en medio de Rotación
// de personal, entre la gráfica de ingresos y el desglose de salidas. Son
// dos lecturas distintas -- una la abre Gerencia una vez al mes para
// entregar el informe, la otra la usa Gestión Humana a diario -- y meterlas
// en la misma pantalla obligaba a pasar por una para llegar a la otra.
//
// Lo que NO se partió: los datos. Las dos leen el mismo maestro de
// empleados con sus fechas de ingreso y salida, así que el objeto sigue
// siendo uno y cada vista pinta solo lo suyo. Partir también el módulo
// habría significado dos cargas del maestro y dos copias de los mismos
// cálculos, que es justo donde se desincronizan los números.
//
// El permiso tampoco se partió, y eso es a propósito: el servidor sigue
// preguntando por el módulo 'personal-rotacion' (ver
// sql/gh_mediciones_reportadas_2026-11-29.sql). La separación es de
// pantalla, no de seguridad -- ver VISTA_USA_MODULO en js/permissions.js.
const PersonalRotacion = {
  title: 'Rotación de personal',

  async onEnter() {
    if (!this._bound) {
      document.getElementById('pr-mes-select').addEventListener('change', () => this._renderPeriodo());
      this._bound = true;
    }
    await this._load();
    this._renderRotacion();
  },

  async _load() {
    // Las actividades del indicador 5 (con sus fotos) se vuelven a pedir en
    // cada entrada: entre una visita y otra alguien pudo subir o quitar fotos.
    this._actCache = {};
    // Lo mismo con las evaluaciones de contrato del indicador 4.
    this._ctMesCache = {};
    const todos = await DB.getEmployeesConPerfil({ onlyActive: false });
    // Todas las fichas, tambien las cerradas como ERROR: las evaluaciones de
    // contrato se cruzan por employee_id y la base no saca a nadie.
    this._empleadosPorId = new Map(todos.map((e) => [e.id, e]));
    // Las fichas cerradas como "ERROR" o "DUPLICADO" quedan fuera de todo el
    // módulo: ni salida, ni planta, ni ingreso, ni el aviso de fechas que
    // faltan. Un activo nunca se saca. Ver prEsRegistroErrado().
    const empleados = todos.filter((e) => e.activo || !prEsRegistroErrado(e.motivo_renuncia));
    this._registrosErrados = todos.length - empleados.length;
    // Se guarda la lista cruda para la pantalla de completar fechas de
    // ingreso: es el dato que le falta justamente a este indicador.
    this._empleadosCrudos = empleados;

    this._ingresos = [];
    this._egresos = [];
    let sinFechaIngreso = 0;

    empleados.forEach((e) => {
      const fi = prParseFechaIso(e.perfil_sociodemografico?.fecha_ingreso);
      if (fi) {
        this._ingresos.push({ nombre: e.nombre, cedula: e.cedula, cargo: e.cargo, area: e.area, fecha: fi });
      } else {
        sinFechaIngreso++;
      }
      const fs = prParseFechaIso(e.fecha_salida);
      if (fs) {
        // fecha_ingreso se guarda también en el egreso para poder medir
        // cuánto duró la persona antes de salir.
        this._egresos.push({
          nombre: e.nombre, cedula: e.cedula, cargo: e.cargo, area: e.area,
          fecha: fs, motivo: e.motivo_renuncia, fechaIngreso: fi,
        });
      }
    });
    this._sinFechaIngreso = sinFechaIngreso;
    this._activosHoy = empleados.filter((e) => e.activo).length;
    this._totalEmpleados = empleados.length;

    // Para los indicadores hace falta la pareja ingreso/salida de cada
    // persona junta (la planta de un mes se reconstruye con las dos), no
    // las dos listas por separado.
    let plantaPorRespaldo = 0;
    this._personas = empleados.map((e) => {
      const ingreso = prParseFechaIso(e.perfil_sociodemografico?.fecha_ingreso);
      const activo = !!e.activo;
      // `presenteDesde` es SOLO para la planta, nunca para las cohortes ni
      // para "Ingresos". Quien sigue activo y no tiene fecha de ingreso ya
      // estaba trabajando al menos desde el día en que entró a la base: esa
      // fecha es una cota inferior conocida, no una fecha inventada. Sin
      // esto quedaba fuera del denominador mientras su retiro sí entraba al
      // numerador, y la rotación salía inflada (en diciembre de 2026, 5,37%
      // en vez de 4,03%, porque 93 de 372 activos no tienen la fecha).
      //
      // No se le aplica a quien ya no está: ahí created_at no acota nada
      // (muchos no tienen ninguna de las dos fechas) y contarlo lo dejaría
      // en la planta para siempre, porque tampoco tiene fecha de salida.
      let presenteDesde = ingreso;
      if (!presenteDesde && activo) {
        presenteDesde = prParseFechaIso(e.created_at);
        if (presenteDesde) plantaPorRespaldo++;
      }
      return {
        ingreso,
        presenteDesde,
        salida: prParseFechaIso(e.fecha_salida),
        activo,
        motivo: e.motivo_renuncia,
      };
    });
    this._plantaPorRespaldo = plantaPorRespaldo;

    // Solo calcula. Quién pinta qué lo decide la vista que entró.
    this._calcular();
  },

  // Cuanta gente habia trabajando en una fecha dada. Usa `presenteDesde` (la
  // fecha de ingreso, o el dia en que entro a la base si sigue activo y no la
  // tiene), no `ingreso` a secas: ver el comentario de _load(). Quien no tiene
  // ninguna de las dos sigue quedando por fuera, y la pantalla dice cuantos
  // son y para que lado tuerce el numero.
  _plantaEn(fecha) {
    return this._personas.filter((p) => {
      if (!p.presenteDesde || p.presenteDesde > fecha) return false;
      if (p.salida && p.salida <= fecha) return false;
      return true;
    }).length;
  },

  // Una fila por mes con los tres indicadores que salen solos de las fechas
  // de ingreso y salida.
  _indicadoresDe(key) {
    const [anio, mes] = key.split('-').map(Number);
    const primero = new Date(anio, mes - 1, 1);
    const ultimo = new Date(anio, mes, 0);
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);

    // ---- 1. Rotacion ----
    // Planta promedio = (al inicio + al cierre) / 2, como pide la formula.
    // "Al inicio" es el dia 1 antes de los movimientos del mes; por eso se
    // mide con el dia anterior.
    const diaAntes = new Date(anio, mes - 1, 0);
    const plantaInicio = this._plantaEn(diaAntes);
    const plantaCierre = this._plantaEn(ultimo);
    const plantaProm = (plantaInicio + plantaCierre) / 2;

    // Un mes todavia en curso lleva los retiros de los dias corridos, pero el
    // porcentaje se compara con meses cerrados: sin avisar, el mes actual
    // parece siempre el mejor del ano hasta el dia 31.
    const enCurso = hoy >= primero && hoy <= ultimo;
    const diasDelMes = ultimo.getDate();
    const diasCorridos = enCurso ? hoy.getDate() : diasDelMes;

    const retiros = this._personas.filter((p) => p.salida && p.salida >= primero && p.salida <= ultimo);
    const voluntarios = retiros.filter((p) => prClasificaMotivo(p.motivo) === 'voluntario').length;
    const involuntarios = retiros.filter((p) => prClasificaMotivo(p.motivo) === 'involuntario').length;
    const sinClasificar = retiros.length - voluntarios - involuntarios;
    const rotacion = plantaProm > 0 ? (retiros.length / plantaProm) * 100 : null;

    // ---- 9 y 10. Cohorte de los que ingresaron ese mes ----
    // Se mide al terminar el periodo de prueba (PR_DIAS_COHORTE). Solo es
    // definitiva cuando esta CERRADA: el ultimo que entro ya termino la
    // prueba. Si no, se mostraria una retencion alta solo porque a la gente
    // no le ha dado tiempo de irse.
    const cohorte = this._personas.filter((p) => p.ingreso && p.ingreso >= primero && p.ingreso <= ultimo);
    // Ultimo dia de prueba del que entro el ultimo dia del mes (18 dias
    // contando el de ingreso, la misma cuenta de nomina de los contratos).
    const cierreCohorte = new Date(ultimo.getFullYear(), ultimo.getMonth(), ultimo.getDate() + PR_DIAS_COHORTE - 1);
    const cerrada = cohorte.length > 0 && hoy > cierreCohorte;

    let retencion = null;
    let temprana = null;
    if (cerrada) {
      temprana = (this._seFueronEnPrueba(cohorte) / cohorte.length) * 100;
      retencion = 100 - temprana;
    }

    // Ingresos y egresos como PORCENTAJE de la misma planta promedio, para
    // poder compararlos entre si: 8 retiros no quieren decir lo mismo en un
    // mes de 90 personas que en uno de 300. El neto dice si la planta
    // crecio o se encogio.
    const ingresos = cohorte.length;
    const tasaIngreso = plantaProm > 0 ? (ingresos / plantaProm) * 100 : null;
    const neto = ingresos - retiros.length;

    return {
      key, plantaInicio, plantaCierre, plantaProm, cierreCohorte,
      enCurso, diasCorridos, diasDelMes,
      retiros: retiros.length, voluntarios, involuntarios, sinClasificar, rotacion,
      ingresos, tasaIngreso, neto,
      cohorte: cohorte.length, cerrada, retencion, temprana,
    };
  },

  _renderIndicadores() {
    const tbody = document.getElementById('pr-ind-tbody');
    if (!tbody) return;

    // Cronologico al reves: el mes mas reciente arriba, que es el que se
    // esta reportando.
    const filas = this._meses12.map((k) => this._indicadoresDe(k));

    const pct = (v) => (v === null ? '—' : v.toFixed(1).replace('.', ',') + '%');
    const tag = (v, ok) => {
      if (v === null) return '<span class="muted">—</span>';
      return `<span class="tag ${ok ? 'activo' : 'pendiente'}">${pct(v)}</span>`;
    };
    // Un mes sin ingresos no tiene cohorte: decir "sin cerrar" ahi se lee
    // como "todavia lo estamos esperando", y no hay nada que esperar.
    const celdaCohorte = (f, valor, ok) => {
      if (!f.cohorte) return '<span class="muted">—</span>';
      if (!f.cerrada) return '<span class="muted">sin cerrar</span>';
      return tag(valor, ok);
    };

    // El numero y su porcentaje juntos: el porcentaje solo esconde si son 2
    // personas o 40, y el numero solo esconde si eso es mucho o poco.
    const conPct = (n, tasa) => (n
      ? `${n} <span class="muted">(${pct(tasa)})</span>`
      : '<span class="muted">0</span>');
    // El neto lleva signo siempre: un "+3" y un "3" se leen distinto cuando
    // lo que se quiere saber es si la planta crecio.
    const celdaNeto = (v) => {
      if (v === 0) return '<span class="muted">0</span>';
      const signo = v > 0 ? '+' : '−';
      return `<span class="tag ${v > 0 ? 'activo' : 'pendiente'}">${signo}${Math.abs(v)}</span>`;
    };

    tbody.innerHTML = filas.map((f) => `
      <tr data-mes="${prEscapeHtml(f.key)}">
        <td>${prEscapeHtml(prEtiquetaMesLarga(f.key))}${f.enCurso
          ? ` <span class="muted">(va por el día ${f.diasCorridos} de ${f.diasDelMes})</span>` : ''}</td>
        <td>${f.plantaProm % 1 === 0 ? f.plantaProm : f.plantaProm.toFixed(1).replace('.', ',')}</td>
        <td>${conPct(f.ingresos, f.tasaIngreso)}</td>
        <td>${conPct(f.retiros, f.rotacion)}</td>
        <td>${celdaNeto(f.neto)}</td>
        <td>${f.voluntarios} / ${f.involuntarios}${f.sinClasificar ? ` <span class="muted">(+${f.sinClasificar} sin clasificar)</span>` : ''}</td>
        <td>${tag(f.rotacion, f.rotacion !== null && f.rotacion <= 3)}</td>
        <td>${celdaCohorte(f, f.retencion, f.retencion >= 90)}</td>
        <td>${celdaCohorte(f, f.temprana, f.temprana <= 10)}</td>
      </tr>
    `).join('');

    // La cobertura va arriba y en rojo: una tasa calculada sobre una planta
    // incompleta se ve igual de confiable que una buena, y no lo es.
    //
    // El texto viejo decía que "estas cifras salen bajas", y en la rotación es
    // al revés: lo que falta es gente del DENOMINADOR (la planta), mientras
    // los retiros del numerador sí están casi todos, así que el porcentaje
    // sale ALTO. Decirlo al revés hacía leer un 5,37% como "y todavía es
    // optimista", cuando sobre la planta real es 4,03%.
    const cob = document.getElementById('pr-ind-cobertura');
    if (this._sinFechaIngreso) {
      const respaldo = this._plantaPorRespaldo || 0;
      const fueraDeTodo = this._sinFechaIngreso - respaldo;
      const partes = [
        `${this._sinFechaIngreso} de ${this._totalEmpleados} empleados no tienen fecha de ingreso en su perfil sociodemográfico.`,
      ];
      if (respaldo) {
        partes.push(`De esos, ${respaldo} siguen activos: para la planta se cuentan desde el día `
          + 'en que entraron a la base (es lo más temprano que se sabe de ellos con certeza), '
          + 'pero NO cuentan como ingresos ni entran en las cohortes de retención, '
          + 'porque para eso haría falta la fecha real.');
      }
      if (fueraDeTodo > 0) {
        partes.push(`Los otros ${fueraDeTodo} ya no están y no se sabe cuándo entraron ni, en casi todos, `
          + 'cuándo salieron: quedan fuera de todo. Por eso los meses anteriores a que se '
          + 'cargara el padrón tienen la planta corta, y ahí la rotación sale ALTA, no baja.');
      }
      partes.push('Completar esas fechas es lo que vuelve confiable la serie entera.');
      cob.textContent = partes.join(' ');
      cob.classList.remove('hidden');
    } else {
      cob.classList.add('hidden');
    }

    const sinCerrar = filas.filter((f) => f.cohorte > 0 && !f.cerrada).length;
    document.getElementById('pr-ind-nota').textContent =
      'La planta promedio es (personal al inicio + al cierre) ÷ 2, y los porcentajes de ingresos y egresos se calculan sobre ella. '
      + 'El neto es ingresos − egresos: positivo, la planta creció ese mes. Retención y rotación temprana se miden al terminar el periodo de prueba de 18 días; una cohorte queda "sin cerrar" mientras alguno de sus ingresos siga en prueba'
      + (sinCerrar ? ` — hoy son ${sinCerrar} mes(es).` : '.')
      + ' Retención y rotación temprana son complementarias: suman 100%.';
  },

  // El ausentismo sale de otra fuente (turnos y asistencia del sistema de
  // flota, vía Edge Function), así que se pinta aparte y puede fallar solo:
  // si esa consulta no responde, el resto de la pantalla sigue sirviendo.
  async _renderAusentismo() {
    const tbody = document.getElementById('pr-aus-tbody');
    const msg = document.getElementById('pr-aus-msg');
    if (!tbody || !msg) return;

    let res;
    try {
      res = await DB.consultarAusentismo(12);
    } catch (err) {
      msg.textContent = 'No se pudo consultar el ausentismo: ' + err.message;
      msg.className = 'form-msg error';
      return;
    }
    if (!res || !res.ok) {
      msg.textContent = (res && res.message) || 'No se pudo consultar el ausentismo.';
      msg.className = 'form-msg error';
      return;
    }

    const filas = res.meses || [];
    // Se guardan para el tablero de Gerencia, que los vuelve a leer en vez
    // de pedirlos otra vez.
    this._ausentismoMeses = filas;
    this._renderTableroGerencia();
    if (!filas.length) {
      msg.textContent = 'Todavía no hay turnos programados en este periodo.';
      msg.className = 'form-msg';
      tbody.innerHTML = '';
      return;
    }
    msg.className = 'form-msg hidden';

    const dec = (v, n) => (v === null || v === undefined
      ? '—'
      : Number(v).toFixed(n).replace('.', ','));
    // El mes en curso se decide en hora de Colombia. Con toISOString() --
    // que es UTC -- el último día del mes, pasadas las 7 de la noche, el mes
    // que sigue abierto perdía su marca de "en curso" y su porcentaje
    // parcial se leía como cerrado.
    const mesActual = prHoyEnColombia().slice(0, 7);
    // Hasta dónde alcanza la medición: el último día completo. Decirlo es
    // parte del dato, no una nota al pie -- un mes medido hasta el día 28
    // no es comparable con uno cerrado.
    const corte = res.hasta ? prFechaLarga(res.hasta) : null;

    tbody.innerHTML = filas.map((f) => {
      const enCurso = f.key === mesActual;
      const ok = f.pct !== null && f.pct <= 3;
      const tag = f.pct === null
        ? '<span class="muted">—</span>'
        : `<span class="tag ${ok ? 'activo' : 'pendiente'}">${dec(f.pct, 2)}%</span>`;
      return `
      <tr>
        <td>${prEscapeHtml(prEtiquetaMesLarga(f.key))}${enCurso
          ? ` <span class="muted">(en curso, hasta el ${prEscapeHtml(corte || '—')})</span>`
          : ''}</td>
        <td>${dec(f.horasProgramadas, 1)}</td>
        <td>${f.personas}</td>
        <td>${dec(f.horasAusencia, 1)}</td>
        <td>${tag}</td>
      </tr>`;
    }).join('');

    // La cobertura va en rojo y arriba, igual que en los otros indicadores:
    // este porcentaje solo mide al personal que se programa en la app, que
    // es una parte de la planta. Sin eso al lado, un 0,4% se lee como "casi
    // nadie falta" cuando puede ser "casi nadie está medido".
    const cob = document.getElementById('pr-aus-cobertura');
    const ultimoCerrado = filas.find((f) => f.key !== mesActual) || filas[0];
    if (cob && res.activos && ultimoCerrado) {
      const pctCob = Math.round((ultimoCerrado.personas / res.activos) * 100);
      cob.textContent = `Solo cubre al personal que se programa en la app: ${ultimoCerrado.personas} personas de ${res.activos} activos (${pctCob}%). `
        + 'No es el ausentismo de toda la empresa.';
      cob.classList.remove('hidden');
    }

    document.getElementById('pr-aus-nota').textContent =
      `${res.definicion || ''} Este número NO distingue incapacidad, permiso ni falta injustificada: `
      + 'solo dice que había turno y no hubo marcación, así que una marcación que falló pesa igual que una ausencia real. '
      + 'Desde el 21/12/2026 NO es el indicador 2 que sube al tablero — ese sale de las novedades de nómina, arriba, y cubre a toda la planta. '
      + 'Este queda como referencia de cuánto turno se dejó de cubrir, que es otra pregunta. '
      + 'El mes en curso se mide hasta el último día COMPLETO: los turnos de hoy todavía no se pueden juzgar, '
      + 'porque a media mañana nadie del turno de la tarde ha marcado. '
      + 'El registro de asistencia arrancó en mayo de 2026: los primeros meses miden la puesta en marcha del sistema, no el ausentismo real.';
  },

  // Indicador 2b: ausentismo por INCAPACIDAD MEDICA.
  //
  // Es distinto del 2 de arriba y los dos tienen que convivir. El 2 mide
  // turnos programados contra asistencia registrada: solo cubre al personal
  // que se programa en la app (cerca de un tercio de la planta) y no
  // distingue una incapacidad de una falta. Este mide dias de incapacidad
  // con soporte, de TODA la planta, desde la base que lleva Gestion Humana
  // (ver js/views/incapacidades.js). Ninguno de los dos sustituye al otro:
  // uno dice cuanto turno se dejo de cubrir, el otro cuanta ausencia estaba
  // justificada medicamente.
  //
  // La formula es la de siempre en Gestion Humana:
  //   dias perdidos / (planta promedio x dias del mes) x 100
  // Se usa la planta promedio del mismo mes, que ya se calcula para los
  // demas indicadores, en vez de la planta de hoy: con una planta que
  // cambia, dividir todos los meses por el numero actual desplaza la serie
  // entera.
  async _renderAusentismoIncapacidad() {
    const tbody = document.getElementById('pr-inc-tbody');
    const msg = document.getElementById('pr-inc-msg');
    if (!tbody || !msg) return;

    let filas;
    try {
      filas = await DB.getIndicadorAusentismo(12);
    } catch (err) {
      // Que falte el permiso no es un error que haya que arreglar: es que a
      // esta cuenta no le toca. Se dice distinto.
      msg.textContent = /42501|permiso/i.test(err.message || '')
        ? 'Tu cuenta no tiene permiso para ver el ausentismo.'
        : 'No se pudo consultar el ausentismo: ' + err.message;
      msg.className = 'form-msg error';
      return;
    }

    // Se guardan para el tablero de Gerencia, que lee de acá en vez de
    // volver a preguntar, y se repinta porque el tablero pudo haberse
    // dibujado antes de que llegara esta respuesta.
    this._novedadesMeses = filas;
    this._renderTableroGerencia();

    if (!filas.length) {
      msg.textContent = 'Todavía no hay novedades cargadas. Se suben desde el reporte de Buk.';
      msg.className = 'form-msg';
      tbody.innerHTML = '';
      return;
    }
    msg.className = 'form-msg hidden';

    // Acá ya no se calcula nada: el servidor manda el mes armado, con su
    // planta, su denominador y el desglose por tipo. Repetir la cuenta en el
    // navegador sería tener dos fórmulas para el mismo número.
    const porMes = new Map(filas.map((f) => [f.mes, f]));
    const mesActual = prHoyEnColombia().slice(0, 7);
    const dec = (v, n) => (v === null || v === undefined ? '—' : Number(v).toFixed(n).replace('.', ','));

    // El desglose viene como {"Incapacidad": 42, "Licencia": 18}. Se arma el
    // texto en el orden de siempre y se deja fuera lo que valga cero, que
    // solo alarga la celda.
    const detalle = (d) => {
      if (!d) return '';
      const partes = Object.entries(d)
        .filter(([, n]) => Number(n) > 0)
        .sort((a, b) => Number(b[1]) - Number(a[1]))
        .map(([t, n]) => `${prEscapeHtml(t)} ${Number(n)}`);
      return partes.length ? `<span class="muted">${partes.join(' · ')}</span>` : '';
    };

    const renglones = this._meses12.map((k) => {
      const m = porMes.get(k);
      if (!m) return { key: k, vacio: true };
      return {
        key: k,
        plantaProm: Number(m.planta),
        personas: Number(m.personas),
        dias: Number(m.dias_ausencia),
        desglose: m.desglose,
        parcial: !!m.parcial,
        cubiertos: Number(m.dias_cubiertos),
        delMes: Number(m.dias_del_mes),
        pct: m.pct === null || m.pct === undefined ? null : Number(m.pct),
      };
    });

    tbody.innerHTML = renglones.map((f) => {
      if (f.vacio) {
        return `<tr data-mes="${prEscapeHtml(f.key)}"><td>${prEscapeHtml(prEtiquetaMesLarga(f.key))}</td>`
          + '<td colspan="4" class="muted">Sin novedades cargadas para ese mes</td></tr>';
      }
      const enCurso = f.key === mesActual;
      const ok = f.pct !== null && f.pct <= 3;
      const tag = f.pct === null
        ? '<span class="muted">—</span>'
        : `<span class="tag ${ok ? 'activo' : 'pendiente'}">${dec(f.pct, 2)}%</span>`;
      // Un mes que el archivo cubre a medias se dice en la misma celda del
      // mes. Un 1,00% medido hasta el día 15 no es comparable con uno de mes
      // cerrado, y sin la marca al lado se lee igual.
      const aviso = f.parcial
        ? ` <span class="muted">(medido ${f.cubiertos} de ${f.delMes} días)</span>`
        : (enCurso ? ' <span class="muted">(en curso)</span>' : '');
      return `
      <tr data-mes="${prEscapeHtml(f.key)}">
        <td>${prEscapeHtml(prEtiquetaMesLarga(f.key))}${aviso}</td>
        <td>${dec(f.plantaProm, 1)}</td>
        <td>${f.personas}</td>
        <td>${f.dias}${f.desglose ? '<br>' + detalle(f.desglose) : ''}</td>
        <td>${tag}</td>
      </tr>`;
    }).join('');

    document.getElementById('pr-inc-nota').textContent =
      'Días de ausencia ÷ (planta promedio × días cubiertos del mes) × 100. '
      + 'Sale del reporte de novedades de nómina, así que cubre a TODA la planta, no solo al personal programado en la app. '
      + 'Las novedades que cruzan de un mes a otro se reparten día a día entre los dos meses, no se cargan enteras al mes en que empezaron. '
      + 'Las suspensiones quedan por fuera: son sanción disciplinaria, no ausencia, y ya se miden en procesos disciplinarios. '
      + 'Un mes "medido N de M días" es un mes que el último archivo cargado solo cubre en parte: su porcentaje es real pero no es comparable con el de un mes cerrado.';
  },

  _porMes(items) {
    const porMes = new Map();
    items.forEach((it) => {
      const key = `${it.fecha.getFullYear()}-${String(it.fecha.getMonth() + 1).padStart(2, '0')}`;
      if (!porMes.has(key)) porMes.set(key, []);
      porMes.get(key).push(it);
    });
    return porMes;
  },

  // Lo que necesitan las DOS pantallas. Se calcula una vez al cargar y no
  // toca el DOM: así el tablero no depende de que alguien haya abierto antes
  // Rotación de personal.
  _calcular() {
    this._porMesIngresos = this._porMes(this._ingresos);
    this._porMesEgresos = this._porMes(this._egresos);

    // Ventana rodante fija de 12 meses (no "solo meses con datos"): el mes
    // actual primero, igual de vacíos que con datos -- así siempre se ve el
    // mismo período completo, sin que un mes sin movimientos desaparezca.
    const hoy = new Date();
    this._meses12 = [];
    for (let i = 0; i < 12; i++) {
      const d = new Date(hoy.getFullYear(), hoy.getMonth() - i, 1);
      this._meses12.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    }
  },

  // ---- Pantalla 1: Rotación de personal -------------------------------
  _renderRotacion() {
    const totalIngresos = this._meses12.reduce((s, k) => s + (this._porMesIngresos.get(k) || []).length, 0);
    const totalEgresos = this._meses12.reduce((s, k) => s + (this._porMesEgresos.get(k) || []).length, 0);
    const neto = totalIngresos - totalEgresos;

    document.getElementById('pr-kpi-ingresos').textContent = totalIngresos;
    document.getElementById('pr-kpi-egresos').textContent = totalEgresos;
    document.getElementById('pr-kpi-neto').textContent = (neto > 0 ? '+' : '') + neto;
    document.getElementById('pr-kpi-plantilla').textContent = this._activosHoy;

    const nota = document.getElementById('pr-nota-sin-fecha');
    // El aviso viene con por donde arreglarlo: la fecha se llenaba empleado
    // por empleado desde su ficha, y son decenas.
    const puedeCompletar = window.FechasIngreso && FechasIngreso.puedeEditar();
    nota.innerHTML = this._sinFechaIngreso
      ? `${this._sinFechaIngreso} empleado(s) sin fecha de ingreso en su perfil sociodemográfico `
        + `— no cuentan en "Ingresos" hasta que se complete.`
        + (puedeCompletar
          ? ' <button type="button" class="btn-secondary" id="pr-completar-fechas">Completar fechas de ingreso</button>'
          : '')
      : '';
    nota.classList.toggle('hidden', !this._sinFechaIngreso);
    document.getElementById('pr-completar-fechas')?.addEventListener('click', () => {
      FechasIngreso.abrir(this._empleadosCrudos || [], async () => {
        await this._load();
        this._renderRotacion();
      });
    });

    // Gráfica principal en orden cronológico (el array va del mes actual
    // hacia atrás, así que se invierte para leer de izquierda a derecha).
    const cronologico = [...this._meses12].reverse();
    prRenderColumnas('pr-col-chart', cronologico.map((k) => ({
      label: prEtiquetaMesCorta(k),
      titulo: prEtiquetaMesLarga(k),
      ingresos: (this._porMesIngresos.get(k) || []).length,
      egresos: (this._porMesEgresos.get(k) || []).length,
    })));

    const sel = document.getElementById('pr-mes-select');
    const seleccionPrevia = sel.value;
    sel.innerHTML = `<option value="todos">Últimos 12 meses</option>`
      + this._meses12.map((k) => `<option value="${k}">${prEtiquetaMesLarga(k)}</option>`).join('');
    sel.value = (seleccionPrevia === 'todos' || this._meses12.includes(seleccionPrevia)) ? seleccionPrevia : 'todos';

    this._renderPeriodo();
  },

  // ---- Pantalla 2: Tablero de Gerencia --------------------------------
  _renderTablero() {
    this._renderFichas();
    this._renderIndicadores();
    // Sin await: tardan mas que el resto (consultan otras fuentes) y no
    // tienen por que retrasar el pintado de lo que ya esta en memoria.
    this._renderAusentismo();
    this._renderAusentismoIncapacidad();
    this._renderEvaluacionContratos();
    this._renderEvaluaciones();
    this._renderPlanesMejora();
    this._renderCoberturaVacantes();
    this._renderVacantesRegla();
    this._renderCapacitacion();
    this._renderAccidentalidad();
    this._cargarMedicionesGH();
    // El tablero se pinta ya con lo que se calcula en el cliente (1, 9 y 10)
    // y lo vuelven a llamar las consultas de arriba cuando responden, para
    // llenar el 2, el 3, el 4, el 5 y el 6. Asi no hay que coordinar varias
    // asincronias: cada una rellena lo suyo cuando llega.
    this._renderTableroGerencia();
  },

  // ---- Tablero mensual para Gerencia General --------------------------
  //
  // Las columnas y las metas son las del documento "Indicadores Mensuales GH
  // CB": Indicador, Meta, Anterior, Actual y Variación, los diez en su orden.
  //
  // POR QUE HAY CELDAS VACIAS Y NO CEROS
  // De los diez, hoy salen solos cinco (1, 2, 4, 9 y 10). Los otros no tienen
  // de donde salir: el ERP no registra evaluaciones de desempeño, planes de
  // mejora, fecha de aprobación de requisición ni programa de capacitación.
  // Un cero ahi se leeria como "no se cumplio nada", que es una afirmacion
  // distinta de "no se mide". Por eso van vacias, como dice el propio
  // documento: "las celdas vacias se diligencian con datos verificados; no
  // representan resultados reales".
  //
  // LA VARIACION NO SE PINTA IGUAL PARA TODOS
  // En rotacion y ausentismo bajar es mejorar; en retencion y cumplimiento es
  // empeorar. Por eso cada indicador declara hacia donde quiere ir y el color
  // sale de ahi, en vez de pintar de verde todo lo que suba.
  TABLERO: [
    { n: 1, nombre: 'Rotación de personal', meta: '≤ 3%', unidad: '%', mejor: 'menor', fuente: 'rotacion' },
    { n: 2, nombre: 'Ausentismo laboral', meta: '≤ 3%', unidad: '%', mejor: 'menor', fuente: 'ausentismo' },
    // Lo mide el ERP contra la planta activa: todo empleado debe una
    // evaluación mensual y el plazo es fin de mes. Sigue siendo `reportable`
    // por lo mismo que el 5 y el 6 -- un mes anterior a que existiera el
    // módulo no tiene medición y el número de GH es el único que hay.
    { n: 3, nombre: 'Cumplimiento de evaluaciones de desempeño', meta: '100%', unidad: '%', mejor: 'mayor', fuente: 'evaluaciones', reportable: true },
    { n: 4, nombre: 'Seguimiento a contratos de 3 meses', meta: '100%', unidad: '%', mejor: 'mayor', fuente: 'contratos' },
    // Como el 6: lo mide el ERP sobre las acciones registradas, pero un mes
    // sin acciones registradas no tiene medición, y ahí el número de
    // Gestión Humana sigue siendo el único que hay.
    { n: 5, nombre: 'Cumplimiento de planes de mejora', meta: '≥ 90%', unidad: '%', mejor: 'mayor', fuente: 'planes', reportable: true },
    // El 6 es el único que se mide Y se puede reportar a mano. Lo mide
    // kardex_vacantes, pero esa tabla solo conoce las vacantes que alguien
    // registró: un mes sin vacantes registradas no tiene medición, y ahí el
    // número que reportó Gestión Humana sigue siendo el único que hay.
    { n: 6, nombre: 'Tiempo de cobertura de vacantes', meta: '≤ 15 días', unidad: 'días', mejor: 'menor', fuente: 'vacantes', reportable: true },
    // Lo mide el ERP contra los ingresos del mes (ver js/views/capacitacion.js).
  // Sigue `reportable` por lo mismo que el 3, el 5 y el 6: un mes sin ningun
  // ingreso no tiene denominador, y ahi el numero de Gestion Humana es el
  // unico que hay.
  { n: 7, nombre: 'Cumplimiento de capacitación', meta: '≥ 95%', unidad: '%', mejor: 'mayor', fuente: 'capacitacion', reportable: true },
    // Sube la FRECUENCIA (accidentes / planta x 100), que es "cuánta gente se
    // accidentó". La severidad vive en la pantalla de Accidentalidad: mide
    // otra cosa (cuántos días costaron) y un solo accidente grave la dispara,
    // así que como número único del tablero diría más del caso que del mes.
    { n: 8, nombre: 'Accidentalidad laboral', meta: '≤ 1%', unidad: '%', mejor: 'menor', fuente: 'accidentalidad' },
    { n: 9, nombre: 'Retención de personal nuevo', meta: '≥ 90%', unidad: '%', mejor: 'mayor', fuente: 'retencion' },
    { n: 10, nombre: 'Rotación temprana del personal contratado', meta: '≤ 10%', unidad: '%', mejor: 'menor', fuente: 'temprana' },
  ],

  // La ficha de cada indicador: qué mide, cómo se calcula y de dónde sale.
  // Se pinta desde PR_FICHAS en vez de escribirse en el HTML para que el
  // nombre y la meta salgan de TABLERO -- la misma lista que alimenta las
  // filas de arriba. Así no puede pasar que el tablero diga una meta y la
  // explicación de abajo diga otra.
  _renderFichas() {
    document.querySelectorAll('[data-ind-ficha]').forEach((caja) => {
      const html = this._fichaHtml(caja.dataset.indFicha);
      if (html) caja.innerHTML = html;
    });
  },

  // El contenido de la ficha de un indicador. Lo usan la ficha de cada
  // sección y el detalle que se abre al hacer clic en el indicador general:
  // una sola fuente, para que los dos no puedan explicar distinto.
  _fichaHtml(clave) {
    const f = PR_FICHAS[clave];
    if (!f) return '';
    const ind = this.TABLERO.find((i) => String(i.n) === String(clave));
    const meta = f.meta || (ind && ind.meta) || '—';
    const celda = (rotulo, texto, clase) => (texto
      ? `<div${clase ? ` class="${clase}"` : ''}>
           <span class="ind-ficha-rot">${rotulo}</span><p>${texto}</p>
         </div>`
      : '');

    return `
      <div class="ind-ficha-meta">
        <span class="ind-ficha-rot">Meta</span><strong>${prEscapeHtml(meta)}</strong>
        ${f.meta_nota ? `<p class="muted small">${prEscapeHtml(f.meta_nota)}</p>` : ''}
      </div>
      ${celda('Qué mide', prEscapeHtml(f.mide))}
      ${celda('Cómo se calcula', f.formula)}
      ${celda('De dónde sale el número', f.origen)}
      ${celda('Todavía no se mide', f.falta, 'ind-ficha-falta')}`;
  },

  // Valor de un indicador en un mes, o null si no se puede calcular.
  _valorTablero(fuente, key) {
    if (!fuente || !key) return null;
    if (fuente === 'rotacion') return this._indicadoresDe(key).rotacion;
    if (fuente === 'retencion' || fuente === 'temprana') {
      // En el informe de un mes van los que INGRESARON ese mes, medidos al
      // terminar la prueba de 18 dias (PR_DIAS_COHORTE). Con 90 dias el
      // informe de diciembre usaba a los de septiembre.
      const c = this._cohorteDelInforme(key);
      if (!c) return null;
      return fuente === 'retencion' ? c.retencion : c.temprana;
    }
    if (fuente === 'ausentismo') {
      // Desde el 2026-12-21 el indicador 2 sale de las NOVEDADES DE NÓMINA
      // (incapacidades, licencias, permisos e inasistencias ya aprobadas),
      // no de los turnos sin marcación. Los turnos solo cubrían a 136 de 372
      // personas -- el 37% de la planta -- y no distinguían una incapacidad
      // de una marcación que falló. Ver sql/novedades_ausentismo_2026-12-21.sql.
      const f = (this._novedadesMeses || []).find((m) => m.mes === key);
      return f && f.pct !== null && f.pct !== undefined ? Number(f.pct) : null;
    }
    if (fuente === 'contratos') {
      // Antes de PR_CONTRATOS_DESDE el registro estaba incompleto: lo que hay
      // es lo que declaro Gestion Humana (PR_DADOS_POR_GH).
      if (key < PR_CONTRATOS_DESDE) return null;
      const f = (this._evalMeses || []).find((m) => String(m.mes || '').slice(0, 7) === key);
      return f && f.pct !== null && f.pct !== undefined ? Number(f.pct) : null;
    }
    if (fuente === 'evaluaciones') {
      const f = (this._evaluacionesMeses || []).find(
        (m) => String(m.mes || '').slice(0, 7) === key);
      return f && f.pct !== null && f.pct !== undefined ? Number(f.pct) : null;
    }
    if (fuente === 'planes') {
      const f = (this._planesMeses || []).find(
        (m) => String(m.mes || '').slice(0, 7) === key);
      return f && f.pct !== null && f.pct !== undefined ? Number(f.pct) : null;
    }
    if (fuente === 'accidentalidad') {
      const f = (this._accidentalidadMeses || []).find((m) => m.mes === key);
      return f && f.frecuencia !== null && f.frecuencia !== undefined
        ? Number(f.frecuencia) : null;
    }
    if (fuente === 'capacitacion') {
      const f = (this._capacitacionMeses || []).find((m) => m.mes === key);
      return f && f.pct !== null && f.pct !== undefined ? Number(f.pct) : null;
    }
    if (fuente === 'vacantes') {
      // La fila 'total' del mes. Si no hay, el mes no tiene vacantes
      // cerradas registradas: se devuelve null para que el tablero caiga en
      // lo que Gestión Humana reportó, en vez de pintar un cero.
      const f = (this._coberturaMeses || []).find(
        (m) => m.ambito === 'total' && String(m.mes || '').slice(0, 7) === key);
      return f && f.promedio !== null && f.promedio !== undefined ? Number(f.promedio) : null;
    }
    return null;
  },

  // La cohorte que se reporta en el mes `key`: la que ingresó ese mes. Si ya
  // cerró (el último que entró terminó la prueba), es definitiva. Si no, se
  // calcula con lo que se sabe hoy y se marca provisional: los que se fueron
  // en la prueba ya cuentan, y los que siguen en prueba cuentan como que se
  // quedaron. La rotación temprana solo puede SUBIR hasta el cierre, y la
  // pantalla lo dice. Una cohorte abierta es siempre la del mes en curso o
  // la del anterior (la prueba dura 18 días), y la del anterior hace falta:
  // el informe de diciembre se entrega en los primeros días de enero.
  _cohorteDelInforme(key) {
    const ind = this._indicadoresDe(key);
    if (!ind.cohorte) return null;
    if (ind.cerrada) {
      return { clave: key, ingresos: ind.cohorte, retencion: ind.retencion,
        temprana: ind.temprana, provisional: false };
    }
    const [a, m] = key.split('-').map(Number);
    const primero = new Date(a, m - 1, 1);
    const ultimo = new Date(a, m, 0);
    const cohorte = this._personas.filter((p) => p.ingreso && p.ingreso >= primero && p.ingreso <= ultimo);
    const temprana = (this._seFueronEnPrueba(cohorte) / cohorte.length) * 100;
    return { clave: key, ingresos: cohorte.length, retencion: 100 - temprana, temprana,
      provisional: true, cierre: ind.cierreCohorte };
  },

  // Cuántos de la cohorte se fueron durante la prueba: 18 días contando el
  // de ingreso, así que salir el día 18 (ingreso + 17) todavía es en prueba.
  _seFueronEnPrueba(cohorte) {
    return cohorte.filter((p) => p.salida
      && Math.round((p.salida - p.ingreso) / 86400000) < PR_DIAS_COHORTE).length;
  },

  // Por qué un indicador no tiene valor en un mes, cuando se sabe. Un null
  // del tablero puede querer decir tres cosas muy distintas, y una raya muda
  // las pinta iguales:
  //   - 'plazo': hay compromisos, pero ninguno ha vencido. No es ni
  //     cumplimiento ni incumplimiento TODAVÍA, y si no se hacen a tiempo lo
  //     será. Es la que más importa decir, porque sacarla del promedio sin
  //     avisar se lee como "todo bien".
  //   - 'sin_medicion': el mes es anterior a que existiera dónde registrarlo.
  //   - 'sin_registro': nadie ha cargado nada (accidentalidad).
  // Desde sql/indicadores_solo_lo_vencido_2026-12-22.sql las funciones de
  // los indicadores 3, 4, 5 y 7 solo juzgan lo que ya venció y traen la
  // columna `vencieron`. Si la base todavía no tiene ese arreglo, la columna
  // no llega y esto devuelve null: la pantalla queda como estaba.
  _motivoSinValor(fuente, key) {
    if (!fuente || !key) return null;
    const delMes = (lista) => (lista || []).find(
      (m) => String(m.mes || '').slice(0, 7) === key);
    const n = (v) => Number(v) || 0;
    const plural = (k, uno, varios) => `${k} ${k === 1 ? uno : varios}`;
    // "31 de diciembre", sin el año: el mes ya está en la fila.
    const finDeMes = () => {
      const [a, m] = key.split('-').map(Number);
      const d = new Date(a, m, 0);
      return d.toLocaleDateString('es-CO', { day: 'numeric', month: 'long' });
    };

    if (fuente === 'evaluaciones') {
      const f = delMes(this._evaluacionesMeses);
      if (!f || f.vencieron === undefined) return null;
      if (f.antes_del_corte) {
        return {
          tipo: 'sin_medicion',
          corto: 'Se mide desde diciembre de 2026',
          largo: 'la medición empieza en diciembre de 2026, el primer mes completo con el módulo '
            + 'de evaluaciones (se creó el 29 de noviembre)',
        };
      }
      if (n(f.vencieron) === 0 && n(f.debian) > 0) {
        const hechas = n(f.en_plazo) + n(f.tarde);
        return {
          tipo: 'plazo',
          avance: (hechas / n(f.debian)) * 100,
          corto: `Van ${hechas} de ${n(f.debian)} · vence el ${finDeMes()}`,
          largo: `van ${hechas} de ${n(f.debian)} evaluaciones y el plazo vence el ${finDeMes()}`,
        };
      }
      return null;
    }
    // Agosto a diciembre de 2026 los declaro Gestion Humana y el ERP manda
    // desde enero de 2027 (PR_CONTRATOS_DESDE). Un mes de antes de agosto no
    // tiene dato porque no se seguia, no porque falte cargar algo.
    if (fuente === 'contratos' && key < PR_CONTRATOS_DESDE) {
      return {
        tipo: 'sin_medicion',
        corto: 'Sin seguimiento antes de agosto de 2026',
        largo: 'el seguimiento a contratos se cuenta desde agosto de 2026: de agosto a diciembre lo '
          + 'declaró Gestión Humana y desde enero de 2027 lo mide el ERP',
      };
    }
    if (fuente === 'planes' || fuente === 'contratos') {
      const f = delMes(fuente === 'planes' ? this._planesMeses : this._evalMeses);
      if (!f || f.vencieron === undefined) return null;
      if (n(f.vencieron) === 0 && n(f.debian) > 0) {
        const cosa = fuente === 'planes'
          ? plural(n(f.debian), 'acción', 'acciones')
          : plural(n(f.debian), 'evaluación de contrato (prueba o prórroga)', 'evaluaciones de contrato (prueba o prórroga)');
        return {
          tipo: 'plazo',
          corto: 'Ninguna ha vencido todavía',
          largo: `tiene ${cosa} en el mes y ninguna ha vencido todavía`,
        };
      }
      return null;
    }
    if (fuente === 'capacitacion') {
      const f = delMes(this._capacitacionMeses);
      if (!f || f.vencieron === undefined) return null;
      if (n(f.vencieron) === 0 && n(f.por_vencer) > 0) {
        return {
          tipo: 'plazo',
          corto: 'Los ingresos son de hoy',
          largo: `${plural(n(f.por_vencer), 'persona ingresó', 'personas ingresaron')} hoy y la `
            + 'inducción vence el día de ingreso: se cuentan desde mañana',
        };
      }
      return null;
    }
    if (fuente === 'accidentalidad') {
      const f = (this._accidentalidadMeses || []).find((m) => m.mes === key);
      if (f && f.sin_registro) {
        return {
          tipo: 'sin_registro',
          corto: 'Sin accidentes registrados',
          largo: 'todavía no hay accidentes registrados en el ERP',
        };
      }
      return null;
    }
    // Con la regla de la prueba (PR_DADOS_POR_GH.vacantes), un mes sin nadie
    // que la haya pasado no tiene vacantes cubiertas que contar. Si hay gente
    // en prueba es plazo abierto: en cuanto la primera la termine, cumple.
    if (fuente === 'vacantes') {
      const v = this._reglaVacantes(key);
      if (!v || v.pasaron) return null;
      const fecha = (d) => d.toLocaleDateString('es-CO', { day: 'numeric', month: 'long' });
      if (v.enPrueba) {
        return {
          tipo: 'plazo',
          corto: `${v.enPrueba} en prueba · la primera termina el ${fecha(v.primerFin)}`,
          largo: `${plural(v.enPrueba, 'contratación está', 'contrataciones están')} en el periodo de `
            + `prueba y ninguna lo ha terminado: la primera lo termina el ${fecha(v.primerFin)}`,
        };
      }
      if (v.ingresos) {
        return {
          tipo: 'sin_medicion',
          corto: 'Ninguna pasó la prueba',
          largo: `${v.ingresos === 1 ? 'la contratación del mes se fue' : `las ${v.ingresos} contrataciones del mes se fueron`} `
            + 'durante el periodo de prueba, así que no hay vacantes cubiertas que contar',
        };
      }
      return {
        tipo: 'sin_medicion',
        corto: 'Sin contrataciones en el mes',
        largo: 'no hay ingresos con fecha en el mes, así que no hay vacantes cubiertas que contar',
      };
    }
    return null;
  },

  _mesAnterior(key) {
    const [a, m] = key.split('-').map(Number);
    const d = new Date(a, m - 2, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  },

  // Las mediciones que Gestión Humana reportó a mano. Van aparte y sin
  // bloquear: si esta consulta falla, el tablero sigue mostrando los cinco
  // indicadores que el ERP calcula solo.
  async _cargarMedicionesGH() {
    try {
      this._medicionesGH = await DB.getMedicionesGH(18);
    } catch {
      this._medicionesGH = [];
    }
    this._renderTableroGerencia();
  },

  // La medición que Gestión Humana reportó a mano para ese indicador y mes,
  // o null. Se usa SOLO cuando el ERP no puede calcularlo: el valor medido
  // manda siempre sobre el reportado.
  _medicionReportada(n, key) {
    return (this._medicionesGH || []).find(
      (m) => Number(m.indicador) === n && String(m.mes || '').slice(0, 7) === key) || null;
  },

  // Qué mostrar en la celda. Devuelve el texto y de dónde salió, porque un
  // número medido y uno recordado no se pueden leer igual.
  _celdaTablero(ind, key) {
    const medido = this._valorTablero(ind.fuente, key);
    if (medido !== null && medido !== undefined) {
      const celda = { valor: Number(medido), texto: this._formatoValor(medido, ind.unidad), fuente: 'medido' };
      // En 9 y 10 el número es de OTRO mes de ingreso: sin decirlo, el que
      // lee "retención de diciembre" piensa en los que entraron en diciembre.
      if (ind.fuente === 'retencion' || ind.fuente === 'temprana') {
        const c = this._cohorteDelInforme(key);
        if (c) {
          celda.nota = `Ingresos de ${prEtiquetaMesLarga(c.clave).toLowerCase()} (${c.ingresos})`
            + (c.provisional
              ? ` · provisional hasta el ${c.cierre.toLocaleDateString('es-CO', { day: 'numeric', month: 'long' })}`
              : '');
        }
      }
      return celda;
    }
    const rep = this._medicionReportada(ind.n, key);
    if (!rep) {
      // Ni medido ni reportado: lo que Gestion Humana dio por cumplido o
      // declaro (PR_DADOS_POR_GH).
      const dado = this._dadoPorGH(ind, key);
      if (dado) return dado;
      return { valor: null, texto: '', fuente: null };
    }

    const unidad = rep.unidad === 'dias' ? 'días' : ind.unidad;
    // Un rango se muestra como rango. Guardarlo como su punto medio y
    // pintarlo como "4,5 días" le inventa una precisión que nadie midió.
    const texto = rep.es_rango
      ? `${this._numero(rep.valor_min)} a ${this._numero(rep.valor_max)}${unidad === 'días' ? ' días' : (unidad === '%' ? '%' : '')}`
      : this._formatoValor(rep.valor, unidad);
    const celda = { valor: Number(rep.valor), texto, fuente: rep.origen, rango: rep.es_rango, obs: rep.observacion };
    // Los días reportados mandan, pero la cuenta de la regla de la prueba va
    // debajo: es lo que el ERP sí sabe de ese mes.
    if (ind.fuente === 'vacantes') {
      const v = this._reglaVacantes(key);
      if (v && v.ingresos) {
        celda.nota = `Con la regla de la prueba: ${this._cubiertasTexto(v.pasaron)} (${this._notaReglaVacantes(v)})`;
      }
    }
    return celda;
  },

  // Indicador 6 con la regla de Gestión Humana (PR_DADOS_POR_GH.vacantes):
  // las contrataciones del mes y en qué quedó cada una frente al periodo de
  // prueba, 18 días contando el de ingreso (PR_DIAS_COHORTE). La cuenta es
  // la misma de _seFueronEnPrueba: salir el día 18 todavía es en prueba.
  // Quien sigue dentro de la prueba todavía no cubre nada: se cuenta cuando
  // la termine. null si el mes está antes de la regla.
  _reglaVacantes(key) {
    const r = PR_DADOS_POR_GH.vacantes;
    if (!r || !r.regla || !key || key < r.desde || (r.hasta && key > r.hasta)) return null;
    const [a, m] = key.split('-').map(Number);
    const primero = new Date(a, m - 1, 1);
    const ultimo = new Date(a, m, 0);
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    const v = { ingresos: 0, pasaron: 0, seFueron: 0, enPrueba: 0, primerFin: null, ultimoFin: null };
    (this._personas || []).forEach((p) => {
      if (!p.ingreso || p.ingreso < primero || p.ingreso > ultimo) return;
      v.ingresos += 1;
      // Último día de la prueba: el de ingreso más 17.
      const fin = new Date(p.ingreso.getFullYear(), p.ingreso.getMonth(), p.ingreso.getDate() + PR_DIAS_COHORTE - 1);
      if (p.salida && Math.round((p.salida - p.ingreso) / 86400000) < PR_DIAS_COHORTE) {
        v.seFueron += 1;
      } else if (hoy > fin) {
        v.pasaron += 1;
      } else {
        v.enPrueba += 1;
        if (!v.primerFin || fin < v.primerFin) v.primerFin = fin;
        if (!v.ultimoFin || fin > v.ultimoFin) v.ultimoFin = fin;
      }
    });
    return v;
  },

  _cubiertasTexto(n) {
    return `${n} ${n === 1 ? 'vacante cubierta' : 'vacantes cubiertas'} a tiempo`;
  },

  // "22 entraron · 2 se fueron en la prueba · 3 todavía en prueba".
  _notaReglaVacantes(v) {
    const p = [`${v.ingresos} ${v.ingresos === 1 ? 'entró' : 'entraron'}`];
    if (v.seFueron) p.push(`${v.seFueron} se ${v.seFueron === 1 ? 'fue' : 'fueron'} en la prueba`);
    if (v.enPrueba) p.push(`${v.enPrueba} todavía en prueba`);
    return p.join(' · ');
  },

  // De donde sale el resultado del año cuando no todo lo midio el ERP.
  _avisoResultado(f) {
    const p = [];
    const k = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
    if (f.mesesDeclarados) p.push(`${k(f.mesesDeclarados, 'mes declarado', 'meses declarados')} por Gestión Humana`);
    if (f.mesesReportados) p.push('incluye meses reportados');
    if (f.mesesDados) {
      p.push(f.reglaPrueba
        ? `más ${k(f.mesesDados, 'mes declarado', 'meses declarados')} con la regla de la prueba`
        : `más ${f.mesesDados} mes(es) dado(s) por cumplido`);
    }
    return p.join(' · ');
  },

  // Un mes dado por cumplido no trae `valor` (no hay numero que poner) y
  // `dado` es lo que lo cuenta como 100%. Una excepcion declarada si trae su
  // numero, y se juzga contra la meta como uno medido.
  _dadoPorGH(ind, key) {
    const r = PR_DADOS_POR_GH[ind.fuente];
    if (!r || key < r.desde || (r.hasta && key > r.hasta)) return null;
    if (r.regla === 'prueba') {
      // Sin nadie que haya pasado la prueba no hay nada cubierto que dar por
      // cumplido: _motivoSinValor dice por qué el mes queda sin dato.
      const v = this._reglaVacantes(key);
      if (!v || !v.pasaron) return null;
      const resultado = this._cubiertasTexto(v.pasaron);
      return {
        valor: null,
        dado: true,
        texto: `Cumple · ${resultado}`,
        fuente: 'dado',
        etiqueta: 'declarado por Gestión Humana',
        resultado,
        nota: this._notaReglaVacantes(v),
        cuenta: v,
      };
    }
    const ex = (r.excepciones || {})[key];
    if (ex) {
      const valor = (ex.aTiempo / ex.debian) * 100;
      return {
        valor,
        texto: this._formatoValor(valor, ind.unidad),
        fuente: 'declarado',
        nota: `${ex.aTiempo} de ${ex.debian} a tiempo, según Gestión Humana`,
      };
    }
    return { valor: null, dado: true, texto: 'Cumple', fuente: 'dado' };
  },

  // Las notas de lo dado por cumplido o declarado, una por indicador, en el
  // orden del tablero.
  _notasDadas(filas) {
    return filas
      .filter((f) => PR_DADOS_POR_GH[f.fuente])
      .map((f) => PR_DADOS_POR_GH[f.fuente].nota);
  },

  _numero(v) {
    if (v === null || v === undefined) return '';
    const n = Number(v);
    return (n % 1 === 0 ? String(n) : n.toFixed(1)).replace('.', ',');
  },

  // `decimales` existe para el cuadro del indicador general: alli el
  // cumplimiento se calcula con el valor EXACTO, y con un solo decimal la
  // division impresa no cuadraba a mano (3 / 5,1 da 58,8, pero el
  // cumplimiento decia 59,7, que sale de 3 / 5,0179). Con dos decimales el
  // numero impreso y la cuenta vuelven a ser el mismo.
  _formatoValor(v, unidad, decimales = 1) {
    if (v === null || v === undefined) return '';
    const t = Number(v).toFixed(decimales).replace('.', ',');
    if (unidad === 'días') return `${t} días`;
    if (unidad === 'numero') return t;
    return `${t}%`;
  },

  _montarSelectorTablero() {
    const sel = document.getElementById('pr-tablero-mes');
    if (!sel || sel.dataset.listo) return;
    // El mes por defecto es el ANTERIOR al actual, no el actual: el informe
    // se entrega en los primeros 8 dias del mes y reporta el mes cerrado.
    const porDefecto = this._mesAnterior(this._meses12[0]);
    sel.innerHTML = this._meses12
      .map((k) => `<option value="${k}"${k === porDefecto ? ' selected' : ''}>${prEscapeHtml(prEtiquetaMesLarga(k))}</option>`)
      .join('');
    sel.addEventListener('change', () => this._renderTableroGerencia());
    sel.dataset.listo = '1';

    const btn = document.getElementById('pr-tablero-imprimir');
    if (btn) btn.addEventListener('click', () => this._imprimirTablero());

    const reg = document.getElementById('pr-tablero-registrar');
    if (reg) {
      reg.classList.toggle('hidden', !this._puedeRegistrar());
      reg.addEventListener('click', () => this._abrirRegistrarMedicion());
    }
  },

  _puedeRegistrar() {
    if (window.APP_ROLE === 'admin') return true;
    if (window.APP_GRUPO === 'GESTION HUMANA') return true;
    const p = (window.APP_PERMISOS_MODULOS || {})['personal-rotacion'];
    return !!(p && (p.agregar || p.editar));
  },

  // Registrar a mano la medición de un mes. Solo se ofrecen los indicadores
  // que el ERP NO calcula solo: para los otros, dejar escribir un número a
  // mano seria abrir la puerta a que alguien "corrija" una medición real.
  // La excepción es el 6, marcado `reportable`: se mide, pero solo sobre las
  // vacantes registradas, así que un mes sin registrar sigue necesitando el
  // número de Gestión Humana. Aun así el medido manda: lo que se escriba a
  // mano no tapa un promedio calculado (ver _celdaTablero).
  _abrirRegistrarMedicion() {
    const candidatos = this.TABLERO.filter((i) => !i.fuente || i.reportable);
    const sel = document.getElementById('pr-tablero-mes');
    const mes = (sel && sel.value) || this._mesAnterior(this._meses12[0]);

    document.getElementById('modal-box').classList.add('modal-wide');
    document.getElementById('modal-backdrop').classList.remove('hidden');
    document.getElementById('modal-body').innerHTML = `
      <div class="detalle-header">
        <div class="detalle-header-info">
          <div class="detalle-nombre">Registrar medición</div>
          <div class="detalle-sub">Para los indicadores que el ERP todavía no calcula solo.</div>
        </div>
      </div>
      <div class="modal-section">
        <form class="form" id="pr-med-form">
          <div class="form-row">
            <label>Indicador <span class="req-star">*</span>
              <select id="pr-med-indicador">
                ${candidatos.map((i) => `<option value="${i.n}" data-unidad="${i.unidad}">${i.n}. ${prEscapeHtml(i.nombre)}</option>`).join('')}
              </select>
            </label>
            <label>Mes <span class="req-star">*</span>
              <select id="pr-med-mes">
                ${this._meses12.map((k) => `<option value="${k}"${k === mes ? ' selected' : ''}>${prEscapeHtml(prEtiquetaMesLarga(k))}</option>`).join('')}
              </select>
            </label>
          </div>

          <label>Cómo viene el dato
            <select id="pr-med-forma">
              <option value="conteo">Un conteo: X de Y cumplieron</option>
              <option value="rango">Un rango: entre X e Y</option>
              <option value="unico">Un solo número</option>
            </select>
          </label>

          <div class="form-row" id="pr-med-conteo">
            <label>Cuántos cumplieron
              <input type="number" id="pr-med-num" min="0" step="1" />
            </label>
            <label>De cuántos
              <input type="number" id="pr-med-den" min="1" step="1" />
            </label>
          </div>

          <div class="form-row hidden" id="pr-med-rango">
            <label>Desde
              <input type="number" id="pr-med-min" min="0" step="0.1" />
            </label>
            <label>Hasta
              <input type="number" id="pr-med-max" min="0" step="0.1" />
            </label>
          </div>

          <label>Qué tan firme es
            <select id="pr-med-origen">
              <option value="reportado">Reportado: está contado por fuera del ERP</option>
              <option value="estimado">Estimado: es un cálculo grueso o un recuerdo</option>
            </select>
          </label>
          <p class="empty-note">La diferencia sale impresa en el tablero de Gerencia. Un número
            estimado que se presenta como medido es peor que una celda vacía.</p>

          <label>Observación
            <textarea id="pr-med-obs" rows="2" placeholder="De dónde salió el dato."></textarea>
          </label>

          <div style="display:flex; gap:0.6rem; flex-wrap:wrap; margin-top:0.8rem">
            <button type="submit" id="pr-med-guardar">Guardar</button>
            <button type="button" class="btn-secondary" id="pr-med-cerrar">Cancelar</button>
          </div>
          <p id="pr-med-msg" class="form-msg"></p>
        </form>
      </div>`;

    const forma = document.getElementById('pr-med-forma');
    const cajaConteo = document.getElementById('pr-med-conteo');
    const cajaRango = document.getElementById('pr-med-rango');
    const etiquetaMax = cajaRango.querySelectorAll('label')[1];
    const pintarForma = () => {
      const v = forma.value;
      cajaConteo.classList.toggle('hidden', v !== 'conteo');
      cajaRango.classList.toggle('hidden', v === 'conteo');
      // "Un solo número" es un rango de ancho cero: se reusa el mismo campo
      // en vez de un tercer juego de inputs.
      etiquetaMax.classList.toggle('hidden', v === 'unico');
    };
    forma.addEventListener('change', pintarForma);
    // El 6 viene en días, así que para él el conteo no aplica.
    document.getElementById('pr-med-indicador').addEventListener('change', (e) => {
      const unidad = e.target.selectedOptions[0].dataset.unidad;
      if (unidad === 'días' && forma.value === 'conteo') {
        forma.value = 'rango';
        pintarForma();
      }
    });
    pintarForma();

    document.getElementById('pr-med-cerrar').addEventListener('click', () => {
      document.getElementById('modal-backdrop').classList.add('hidden');
    });
    document.getElementById('pr-med-form')
      .addEventListener('submit', (e) => this._guardarMedicion(e));
  },

  async _guardarMedicion(evento) {
    evento.preventDefault();
    const msg = document.getElementById('pr-med-msg');
    const fallar = (t) => { msg.textContent = t; msg.className = 'form-msg error'; };
    msg.textContent = '';
    msg.className = 'form-msg';

    const opcion = document.getElementById('pr-med-indicador').selectedOptions[0];
    const indicador = Number(opcion.value);
    const unidad = opcion.dataset.unidad === 'días' ? 'dias' : 'porcentaje';
    const mes = document.getElementById('pr-med-mes').value + '-01';
    const forma = document.getElementById('pr-med-forma').value;

    const datos = { indicador, mes, unidad, origen: document.getElementById('pr-med-origen').value,
      observacion: document.getElementById('pr-med-obs').value.trim() || null };

    if (forma === 'conteo') {
      const num = Number(document.getElementById('pr-med-num').value);
      const den = Number(document.getElementById('pr-med-den').value);
      if (!Number.isFinite(den) || den <= 0) return fallar('El total tiene que ser mayor que cero.');
      if (!Number.isFinite(num) || num < 0) return fallar('Cuántos cumplieron no puede ir vacío.');
      if (num > den) return fallar('No pueden cumplir más de los que había.');
      datos.numerador = num;
      datos.denominador = den;
      datos.unidad = 'porcentaje';
    } else {
      const min = Number(document.getElementById('pr-med-min').value);
      const max = forma === 'unico' ? min : Number(document.getElementById('pr-med-max').value);
      if (!Number.isFinite(min) || min < 0) return fallar('Falta el valor.');
      if (!Number.isFinite(max) || max < min) return fallar('El "hasta" no puede ser menor que el "desde".');
      datos.valorMin = min;
      datos.valorMax = max;
    }

    const boton = document.getElementById('pr-med-guardar');
    boton.disabled = true;
    Loading.show('Guardando…');
    try {
      await DB.guardarMedicionGH(datos);
      document.getElementById('modal-backdrop').classList.add('hidden');
      await this._cargarMedicionesGH();
    } catch (err) {
      const texto = String((err && err.message) || err || '');
      fallar(/42501|permiso/i.test(texto)
        ? 'Tu cuenta no tiene permiso para registrar mediciones.'
        : texto || 'No se pudo guardar.');
    } finally {
      boton.disabled = false;
      Loading.hide();
    }
  },

  _filasTablero() {
    const sel = document.getElementById('pr-tablero-mes');
    const actual = (sel && sel.value) || this._mesAnterior(this._meses12[0]);
    const anterior = this._mesAnterior(actual);

    return {
      actual,
      anterior,
      filas: this.TABLERO.map((ind) => {
        const cActual = this._celdaTablero(ind, actual);
        const cAnterior = this._celdaTablero(ind, anterior);
        const variacion = (cActual.valor === null || cAnterior.valor === null)
          ? null : cActual.valor - cAnterior.valor;
        // La variación entre dos números medidos es un hecho; entre uno
        // reportado de memoria y otro, es un orden de magnitud. Se calcula
        // igual, pero se marca, y la pantalla no la pinta de verde.
        const exacta = cActual.fuente === 'medido' && cAnterior.fuente === 'medido';
        return { ...ind, cActual, cAnterior, variacion, exacta };
      }),
    };
  },

  _renderTableroGerencia() {
    const tbody = document.getElementById('pr-tablero-tbody');
    if (!tbody || !this._meses12) return;
    this._montarSelectorTablero();

    const { actual, anterior, filas } = this._filasTablero();
    const celdaVacia = '<span class="muted">—</span>';

    // El origen va pegado al numero y no en una nota al pie: quien lee el
    // tablero tiene que ver ahi mismo si eso se midio o se recordo.
    const conOrigen = (c) => {
      if (!c.texto) return celdaVacia;
      if (c.fuente === 'medido') return prEscapeHtml(c.texto);
      if (c.fuente === 'dado') {
        return `${prEscapeHtml(c.texto)} <span class="muted">(${prEscapeHtml(c.etiqueta || 'dado por cumplido')})</span>`;
      }
      if (c.fuente === 'declarado') {
        return `${prEscapeHtml(c.texto)} <span class="muted">(declarado por Gestión Humana)</span>`;
      }
      const etiqueta = c.fuente === 'estimado' ? 'estimado' : 'reportado';
      return `${prEscapeHtml(c.texto)} <span class="muted">(${etiqueta})</span>`;
    };

    tbody.innerHTML = filas.map((f) => {
      let variacion = celdaVacia;
      if (f.variacion !== null) {
        const sube = f.variacion > 0;
        const plano = Math.abs(f.variacion) < 0.05;
        const sufijo = f.unidad === 'días' ? ' días' : ' p.p.';
        // Sin signo cuando no se movio: un "+0,0" se lee como que subio.
        if (plano) {
          variacion = '<span class="muted">sin cambio</span>';
        } else if (!f.exacta) {
          // Alguno de los dos meses no se midio: se muestra el movimiento
          // pero sin el verde/rojo, que afirmaria mas de lo que se sabe.
          const signo = sube ? '+' : '−';
          variacion = `<span class="muted">≈ ${signo}${Math.abs(f.variacion).toFixed(1).replace('.', ',')}${sufijo}</span>`;
        } else {
          const mejora = (f.mejor === 'menor') ? !sube : sube;
          const signo = sube ? '+' : '−';
          variacion = `<span class="tag ${mejora ? 'activo' : 'pendiente'}">`
            + `${signo}${Math.abs(f.variacion).toFixed(1).replace('.', ',')}${sufijo}</span>`;
        }
      }
      return `
      <tr>
        <td data-label="Indicador">${f.n}. ${prEscapeHtml(f.nombre)}</td>
        <td data-label="Meta">${prEscapeHtml(f.meta)}</td>
        <td data-label="Anterior">${conOrigen(f.cAnterior)}</td>
        <td data-label="Actual">${conOrigen(f.cActual)}</td>
        <td data-label="Variación">${variacion}</td>
      </tr>`;
    }).join('');

    const enc = document.getElementById('pr-tablero-encabezado');
    if (enc) {
      enc.textContent = `Mes de corte: ${prEtiquetaMesLarga(actual)} · `
        + `Comparado con: ${prEtiquetaMesLarga(anterior)} · `
        + `Ámbito: consolidado · Generado el ${new Date().toLocaleDateString('es-CO')}`;
    }

    const vacios = filas.filter((f) => !f.cActual.texto).map((f) => f.n);
    const reportados = filas
      .filter((f) => f.cActual.fuente && !['medido', 'dado', 'declarado'].includes(f.cActual.fuente))
      .map((f) => f.n);
    const esDado = (c) => c.fuente === 'dado' || c.fuente === 'declarado';
    const dados = filas.filter((f) => esDado(f.cActual) || esDado(f.cAnterior));

    // "El indicador 6, 7 viene" no se puede leer. La lista y el verbo
    // concuerdan, igual que se hizo con los días en las sanciones.
    const lista = (ns) => (ns.length === 1
      ? String(ns[0])
      : `${ns.slice(0, -1).join(', ')} y ${ns[ns.length - 1]}`);

    const partes = [];
    if (vacios.length) {
      partes.push(vacios.length === 1
        ? `El indicador ${lista(vacios)} sale vacío porque el ERP todavía no registra ese dato y nadie `
          + 'lo ha reportado. Vacío no es cero: se diligencia con datos verificados.'
        : `Los indicadores ${lista(vacios)} salen vacíos porque el ERP todavía no registra ese dato y `
          + 'nadie los ha reportado. Vacío no es cero: se diligencian con datos verificados.');
    }
    if (reportados.length) {
      partes.push((reportados.length === 1
        ? `El indicador ${lista(reportados)} viene reportado a mano por Gestión Humana, no medido `
        : `Los indicadores ${lista(reportados)} vienen reportados a mano por Gestión Humana, no medidos `)
        + 'por el sistema: por eso pueden venir como rango y su variación va con «≈» y sin color. '
        + 'Cuando el ERP empiece a medirlos, el valor medido reemplaza al reportado.');
    }
    partes.push(...this._notasDadas(dados));
    partes.push('La variación se pinta en verde solo cuando los dos meses están medidos y el indicador '
      + 'se movió hacia su meta.');
    partes.push('El ámbito es consolidado: el documento pide una vista por ruta 700 y aeropuerto, rutas '
      + 'urbanas y administrativo, y eso no se puede separar todavía porque el campo de área está '
      + 'incompleto en Empleados.');
    document.getElementById('pr-tablero-nota').textContent = partes.join(' ');

    // El consolidado del año sale del MISMO mes de corte y de las mismas
    // celdas, así que se repinta acá y no por su cuenta: dos pinturas
    // separadas del mismo dato terminan diciendo cosas distintas.
    this._renderAnualGerencia();
  },

  // ---- Consolidado del año corrido ------------------------------------
  //
  // POR QUE NO SE PROMEDIAN LOS RESULTADOS
  // Los diez indicadores no comparten unidad ni dirección: 3% de rotación,
  // 15 días de cobertura y 90% de retención no se pueden sumar, y su promedio
  // no significaría nada. Lo que se promedia es el CUMPLIMIENTO de cada uno
  // contra SU meta. El tope de 100% no es cosmético: sin él, un indicador que
  // se pasó de bueno taparía a otro que no llegó, y el promedio diría
  // «cumplimos» encima de un incumplimiento.
  //
  // QUE QUEDA POR FUERA DEL PROMEDIO
  // Un indicador sin un solo mes con dato no entra: meterlo como cero
  // afirmaría que no se cumplió, que es distinto de no saberlo. Tampoco
  // entra uno cuya meta no sea un número, porque no hay contra qué medirle
  // un porcentaje.
  //
  // El 8 (accidentalidad) estuvo en ese segundo grupo mientras su meta decía
  // «Decreciente». Desde que se le puso la meta real de SST (1% de
  // frecuencia) sí entra, y conviene saber qué hace: viene cumpliéndola con
  // holgura, así que mete un 100% al promedio y lo sube. No es un truco --
  // es un indicador que se está cumpliendo -- pero sí significa que el
  // general del año no es comparable con el de antes del cambio.

  // La meta numérica se saca del MISMO texto que se imprime en la columna
  // «Meta», no de un campo aparte: así no puede pasar que la tabla diga
  // «≤ 3%» y el cálculo use otro número.
  _metaNumero(ind) {
    const m = String(ind.meta || '').match(/(\d+(?:[.,]\d+)?)/);
    return m ? Number(m[1].replace(',', '.')) : null;
  },

  // Qué tanto le pegó el indicador a su meta, de 0 a 100. Vale exactamente
  // 100 cuando la meta se cumplió, así que el veredicto y el porcentaje no se
  // pueden contradecir.
  _cumplimiento(ind, valor) {
    const meta = this._metaNumero(ind);
    if (meta === null || valor === null || valor === undefined) return null;
    const v = Number(valor);
    if (!Number.isFinite(v)) return null;
    if (ind.mejor === 'menor') {
      // Estar en la meta o por debajo la cumple del todo; pasarse la incumple
      // en proporción a cuánto se pasó.
      if (v <= meta) return 100;
      return Math.max(0, Math.min(100, (meta / v) * 100));
    }
    if (meta <= 0) return null;
    return Math.max(0, Math.min(100, (v / meta) * 100));
  },

  // Se redondea SIEMPRE hacia abajo: un 99,96% impreso como «100%» al lado de
  // un «No cumple» sería justo la contradicción que este tablero existe para
  // no tener.
  _piso1(v) {
    return Math.floor(Number(v) * 10 + 1e-9) / 10;
  },

  _pct1(v) {
    return `${Number(v).toFixed(1).replace('.', ',')}%`;
  },

  // El resultado del año se redondea hacia el lado que NO puede afirmar de
  // más: hacia abajo cuando subir es mejorar, hacia arriba cuando lo es
  // bajar. Un 94,95% impreso como «95,0%» al lado de una meta «≥ 95%» y de
  // un «No cumple» sería la misma contradicción que evita el tope del
  // cumplimiento, pero en la columna de al lado.
  _valorAnual(ind, v, decimales = 1) {
    if (v === null || v === undefined) return null;
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    const f = 10 ** decimales;
    return ind.mejor === 'menor'
      ? Math.ceil(n * f - 1e-9) / f
      : Math.floor(n * f + 1e-9) / f;
  },

  // Enero del año del corte hasta el mes de corte, en orden.
  _mesesDelAnio(corte) {
    const [anio, mes] = corte.split('-').map(Number);
    const out = [];
    for (let m = 1; m <= mes; m += 1) out.push(`${anio}-${String(m).padStart(2, '0')}`);
    return out;
  },

  _filasAnuales() {
    const sel = document.getElementById('pr-tablero-mes');
    const corte = (sel && sel.value) || this._mesAnterior(this._meses12[0]);
    const meses = this._mesesDelAnio(corte);

    const filas = this.TABLERO.map((ind) => {
      const todas = meses.map((k) => this._celdaTablero(ind, k));
      const celdas = todas
        .filter((c) => c.valor !== null && c.valor !== undefined && Number.isFinite(Number(c.valor)));
      // Los meses dados por cumplido (ver PR_DADOS_POR_GH)
      // no tienen numero: no entran al promedio de dias, que seria mezclar
      // dias medidos con dias que nadie midio. Entran al CUMPLIMIENTO, cada uno
      // como un mes al 100%.
      const dados = todas.filter((c) => c.dado).length;
      // Los del 6 con la regla de la prueba traen cuántas vacantes se
      // cubrieron: sumadas, son el resultado del año cuando ningún mes tiene
      // días (y si no, van en el aviso).
      const conCuenta = todas.filter((c) => c.dado && c.cuenta);
      const cubiertasAnio = conCuenta.reduce((s, c) => s + c.cuenta.pasaron, 0);
      // Los declarados SI tienen numero y entran al promedio como los demas;
      // se cuentan para decir de donde salio el resultado.
      const declarados = celdas.filter((c) => c.fuente === 'declarado').length;
      // Promedio de los meses que SI tienen dato. No se suman numeradores y
      // denominadores como hace el informe de gestión porque acá no llegan:
      // cada indicador los resuelve en su propia pantalla y de allá solo baja
      // el porcentaje ya hecho.
      const valor = celdas.length
        ? celdas.reduce((s, c) => s + Number(c.valor), 0) / celdas.length
        : null;
      const metaNum = this._metaNumero(ind);
      const cumplMedido = this._cumplimiento(ind, valor);
      let cumpl = cumplMedido;
      if (dados && metaNum !== null) {
        // Promedio ponderado por meses: los medidos con su cumplimiento, los
        // dados con 100. Sin meses medidos queda en 100.
        cumpl = cumplMedido === null
          ? 100
          : (cumplMedido * celdas.length + 100 * dados) / (celdas.length + dados);
      }
      const cumpleMedido = (valor === null || metaNum === null)
        ? null
        : (ind.mejor === 'menor' ? valor <= metaNum : valor >= metaNum);
      return {
        ...ind,
        metaNum,
        valor,
        mesesConDato: celdas.length + dados,
        mesesDados: dados,
        mesesDeclarados: declarados,
        mesesReportados: celdas.filter((c) => !['medido', 'declarado'].includes(c.fuente)).length,
        dado: dados > 0 && celdas.length === 0,
        reglaPrueba: conCuenta.length > 0 && conCuenta.length === dados,
        resultadoDado: (conCuenta.length && conCuenta.length === dados) ? this._cubiertasTexto(cubiertasAnio) : null,
        todoMedido: celdas.length > 0 && dados === 0 && celdas.every((c) => c.fuente === 'medido'),
        // Sin ningún mes con dato, el porqué se busca en el mes de corte: es
        // el último del rango y el que decide si el plazo sigue abierto.
        motivo: (valor === null && !dados) ? this._motivoSinValor(ind.fuente, corte) : null,
        // Los meses dados cumplen por definicion, asi que el veredicto lo
        // deciden los medidos; sin medidos, cumple.
        cumple: cumpleMedido !== null ? cumpleMedido : ((dados && metaNum !== null) ? true : null),
        cumpl,
        // Lo que se muestra Y lo que entra al promedio son el mismo número,
        // para que la fórmula impresa se pueda rehacer a mano y dé igual.
        cumplMostrado: cumpl === null ? null : this._piso1(cumpl),
      };
    });

    const evaluables = filas.filter((f) => f.cumplMostrado !== null);
    const general = evaluables.length
      ? evaluables.reduce((s, f) => s + f.cumplMostrado, 0) / evaluables.length
      : null;

    return {
      corte,
      anio: Number(corte.slice(0, 4)),
      meses,
      filas,
      evaluables,
      aparte: filas.filter((f) => f.metaNum === null),
      sinDato: filas.filter((f) => f.metaNum !== null && f.valor === null && !f.mesesDados),
      general,
    };
  },

  // ---- El mismo indicador general, pero de UN mes --------------------
  //
  // Gerencia califica por mes, y el numero del ano no sirve para eso: un mal
  // enero se diluye en el promedio y deja de verse. Esto vuelve a hacer la
  // cuenta del consolidado, pero con el dato de UN mes, y es lo que pinta el
  // bloque cuando el selector "Ver" esta en un mes.
  //
  // POR QUE NO DA EL MISMO NUMERO QUE EL AÑO
  // Arriba cada indicador se promedia primero sobre sus meses con dato y se
  // mide despues contra su meta; aca se mide primero y se promedia al final.
  // Medir topa el cumplimiento en 100% y promediar no, asi que el orden
  // cambia el resultado: los dos numeros son correctos y responden a
  // preguntas distintas. Por eso la pantalla imprime los dos y dice cual es
  // cual, en vez de escoger uno y dejar al lector creyendo que es el otro.
  _generalDeMes(key) {
    const filas = this.TABLERO.map((ind) => this._filaDeMes(ind, key));

    const evaluables = filas.filter((f) => f.cumplMostrado !== null);
    return {
      key,
      // Un mes es un "periodo de un mes": corte, anio y meses se llaman igual
      // que en el consolidado para que el render no tenga que preguntar cual
      // de los dos le llego.
      corte: key,
      anio: Number(String(key).slice(0, 4)),
      meses: [key],
      filas,
      evaluables,
      aparte: filas.filter((f) => f.metaNum === null),
      sinDato: filas.filter((f) => f.metaNum !== null && f.valor === null && !f.dado),
      general: evaluables.length
        ? evaluables.reduce((s, f) => s + f.cumplMostrado, 0) / evaluables.length
        : null,
    };
  },

  // Un indicador en un mes, con su veredicto. Aparte de _generalDeMes porque
  // el detalle del año corrido lo necesita mes por mes para UN indicador, y
  // calcularlo de otra manera ahí sería abrir la puerta a que el detalle y la
  // tabla del mes digan cosas distintas.
  _filaDeMes(ind, key) {
    const c = this._celdaTablero(ind, key);
    const bruto = Number(c.valor);
    const valor = (c.valor === null || c.valor === undefined || !Number.isFinite(bruto))
      ? null
      : bruto;
    const metaNum = this._metaNumero(ind);
    // Un mes dado por cumplido no tiene numero pero si veredicto: 100%.
    const dado = !!c.dado && metaNum !== null;
    const cumpl = dado ? 100 : this._cumplimiento(ind, valor);
    return {
      ...ind,
      metaNum,
      valor,
      // El nombre no puede ser `fuente`: en TABLERO esa palabra ya significa
      // de que pantalla sale el dato ('rotacion', 'ausentismo'), no si se
      // midio o se reporto a mano.
      origen: c.fuente,
      // Los nombres son los MISMOS de _filasAnuales a proposito: la pantalla
      // pinta el ano y el mes con el mismo codigo, y dos juegos de nombres
      // para lo mismo terminan en dos pinturas que se contradicen.
      mesesConDato: (valor === null && !dado) ? 0 : 1,
      mesesDados: dado ? 1 : 0,
      mesesDeclarados: c.fuente === 'declarado' ? 1 : 0,
      mesesReportados: (valor !== null && !['medido', 'declarado'].includes(c.fuente)) ? 1 : 0,
      dado,
      todoMedido: c.fuente === 'medido',
      motivo: (valor === null && !dado) ? this._motivoSinValor(ind.fuente, key) : null,
      nota: c.nota || null,
      // Lo que trae un mes del 6 con la regla de la prueba: el texto del
      // resultado, de quién es el veredicto y la cuenta de personas.
      resultadoDado: (dado && c.resultado) || null,
      etiquetaDado: (dado && c.etiqueta) || null,
      reglaPrueba: dado && !!c.cuenta,
      cuenta: (dado && c.cuenta) || null,
      cumple: dado
        ? true
        : ((valor === null || metaNum === null)
          ? null
          : (ind.mejor === 'menor' ? valor <= metaNum : valor >= metaNum)),
      // El mismo piso del consolidado: el porcentaje que se imprime y el que
      // entra al promedio son el mismo numero, o la cuenta no se puede
      // rehacer a mano.
      cumplMostrado: cumpl === null ? null : this._piso1(cumpl),
    };
  },

  // Que periodo esta mostrando el bloque del indicador general: el ano
  // corrido o UN mes. Tiene selector propio y no reusa el "Mes de corte" de
  // abajo a proposito: aquel manda sobre el ano corrido Y sobre el tablero
  // comparativo, asi que amarrarlos haria que mirar un mes aca mueva dos
  // cuadros mas sin que nadie lo haya pedido.
  _montarSelectorPeriodo(corte) {
    const sel = document.getElementById('pr-anual-periodo');
    if (!sel) return 'anio';
    const anio = Number(String(corte).slice(0, 4));
    const hoy = new Date();
    const mesEnCurso = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
    // Se pueden mirar TODOS los meses del ano que ya empezaron, no solo los
    // del ano corrido. El mes de corte cierra el CONSOLIDADO -- el informe se
    // entrega sobre el mes cerrado -- pero el mes que va corriendo tambien se
    // quiere mirar, y obligar a bajar a cambiar el corte moveria ademas el
    // tablero comparativo de abajo.
    const tope = anio === hoy.getFullYear() ? hoy.getMonth() + 1 : 12;
    const paraVer = [];
    for (let m = 1; m <= tope; m += 1) paraVer.push(`${anio}-${String(m).padStart(2, '0')}`);
    const firma = `${corte}|${paraVer.join(',')}`;
    if (sel.dataset.firma !== firma) {
      const previo = sel.value;
      // La opcion del ano dice hasta donde llega, porque ya no coincide con
      // el ultimo mes de la lista: sin eso, ver diciembre al lado de un ano
      // corrido que cierra en noviembre parece un error.
      sel.innerHTML = [`<option value="anio">Año corrido (enero a ${prEtiquetaMesLarga(corte)})</option>`]
        .concat([...paraVer].reverse()
          .map((k) => `<option value="${k}">${prEscapeHtml(prEtiquetaMesLarga(k))}`
            + `${k === mesEnCurso ? ' (en curso)' : ''}</option>`))
        .join('');
      // Si cambian el mes de corte a otro ano, el mes que estaba elegido
      // puede dejar de estar en la lista: se vuelve al ano corrido en vez de
      // quedar mostrando un mes que ya no aparece.
      sel.value = (previo && (previo === 'anio' || paraVer.includes(previo))) ? previo : 'anio';
      sel.dataset.firma = firma;
    }
    if (!sel.dataset.listo) {
      sel.addEventListener('change', () => this._renderAnualGerencia());
      sel.dataset.listo = '1';
    }
    return sel.value || 'anio';
  },

  _renderAnualGerencia() {
    const tbody = document.getElementById('pr-anual-tbody');
    if (!tbody || !this._meses12) return;

    // El bloque muestra el ano corrido o UN mes, segun el selector. Los dos
    // casos salen de las MISMAS celdas y se pintan con el MISMO codigo: dos
    // caminos distintos al mismo dato terminan diciendo cosas distintas.
    const anual = this._filasAnuales();
    const periodo = this._montarSelectorPeriodo(anual.corte);
    const esMes = periodo !== 'anio';
    const d = esMes ? this._generalDeMes(periodo) : anual;
    const { filas, evaluables, aparte, sinDato, general } = d;
    // La serie de abajo es siempre la del ano corrido: es el panorama desde
    // donde se escoge el mes, no el detalle de lo escogido.
    const { corte, anio, meses } = anual;
    const vacia = '<span class="muted">&mdash;</span>';
    // Mirando un solo mes, la columna de "Meses" no diria nada (siempre seria
    // "1 de 1"): de ese mes lo que hay que saber es si el numero lo midio el
    // ERP o lo reporto alguien a mano.
    const origenTexto = (f) => {
      if (!f.origen) return vacia;
      if (f.origen === 'medido') return 'Medido por el ERP';
      if (f.origen === 'estimado') return '<span class="muted">Estimado por Gestión Humana</span>';
      if (f.origen === 'dado') {
        // El 6 con la regla de la prueba: el ERP cuenta a las personas y el
        // "a tiempo" lo pone Gestión Humana.
        return f.etiquetaDado
          ? '<span class="muted">Declarado por Gestión Humana; las personas las cuenta el ERP</span>'
          : '<span class="muted">Dado por cumplido por Gestión Humana</span>';
      }
      if (f.origen === 'declarado') return '<span class="muted">Declarado por Gestión Humana</span>';
      return '<span class="muted">Reportado por Gestión Humana</span>';
    };
    const lista = (ns) => (ns.length === 1
      ? String(ns[0])
      : `${ns.slice(0, -1).join(', ')} y ${ns[ns.length - 1]}`);

    // ---- La dona: lo logrado y lo que falta para el 100% ----
    const donut = document.getElementById('pr-anual-donut');
    const leyenda = document.getElementById('pr-anual-leyenda');
    const centro = document.getElementById('pr-anual-pct');
    const VERDE = '#0f8a4f';
    const GRIS = '#cbd5e1';
    if (general === null) {
      donut.style.background = 'var(--slate-200)';
      centro.textContent = '—';
      leyenda.innerHTML = `<li class="empty-note">Todavía ningún indicador tiene medición en `
        + `${esMes ? prEtiquetaMesLarga(periodo) : 'el año'}.</li>`;
    } else {
      const brecha = 100 - general;
      donut.style.background = `conic-gradient(${VERDE} 0% ${general}%, ${GRIS} ${general}% 100%)`;
      centro.textContent = this._pct1(general);
      leyenda.innerHTML = `
        <li>
          <span class="dot" style="background:${VERDE}"></span>
          <span class="legend-label">Cumplimiento general de Gestión Humana</span>
          <span class="legend-value">${this._pct1(general)}</span>
        </li>
        <li>
          <span class="dot" style="background:${GRIS}"></span>
          <span class="legend-label">Brecha frente al 100%</span>
          <span class="legend-value">${this._pct1(brecha)}</span>
        </li>
        <li>
          <span class="dot" style="background:#94a3b8"></span>
          <span class="legend-label">Indicadores dentro del promedio</span>
          <span class="legend-value">${evaluables.length} de ${filas.length}</span>
        </li>`;
    }

    const pie = document.getElementById('pr-anual-dona-pie');
    if (pie) pie.textContent = esMes ? 'del mes' : 'del año';

    // ---- La tabla: de dónde sale cada sumando ----
    tbody.innerHTML = filas.map((f) => {
      // Dado por cumplido y sin ningun mes medido: no hay numero que poner,
      // y una raya se leeria como "sin dato".
      // El 6 con la regla de la prueba sí trae algo que poner: cuántas
      // vacantes se cubrieron.
      const sinNumero = f.dado
        ? (f.resultadoDado ? prEscapeHtml(f.resultadoDado) : '<span class="muted">Dado por cumplido</span>')
        : (f.motivo ? `<span class="muted">${prEscapeHtml(f.motivo.corto)}</span>` : vacia);
      const resultado = (f.valor === null
        ? sinNumero
        : prEscapeHtml(this._formatoValor(this._valorAnual(f, f.valor, 2), f.unidad, 2))
          // El aviso va en renglón aparte y no pegado al número: pegado
          // ensancha la columna del resultado y aprieta a las demás.
          // Mirando un mes el aviso sobraria: la columna de al lado ya dice
          // de donde salio el numero, y decirlo dos veces aprieta la tabla.
          + ((esMes || f.todoMedido)
            ? ''
            : `<span class="muted" style="display:block">${prEscapeHtml(this._avisoResultado(f))}</span>`))
        + (esMes && f.nota
          ? `<span class="muted" style="display:block; font-size:0.8rem">${prEscapeHtml(f.nota)}</span>`
          : '');

      let cumplimiento = vacia;
      if (f.metaNum === null) {
        cumplimiento = '<span class="muted">Se analiza aparte</span>';
      } else if (f.cumplMostrado === null && f.motivo && f.motivo.tipo === 'plazo') {
        // Ni "Cumple" ni "No cumple": todavía no venció. La etiqueta va en
        // ámbar y no en gris porque es lo único de la tabla que todavía se
        // puede cambiar.
        // El avance va con número: una casilla sin cifra se lee como vacía.
        // No entra al promedio hasta que venza, y por eso dice "avance" y no
        // "cumplimiento".
        cumplimiento = (f.motivo.avance !== undefined
          ? `<span style="display:block">Avance ${this._pct1(Math.round(f.motivo.avance * 10) / 10)}</span>`
          : '')
          + '<span class="tag pendiente" style="display:block; width:max-content; margin-top:0.25rem">'
          + 'Plazo abierto</span>';
      } else if (f.cumplMostrado === null && f.motivo) {
        cumplimiento = '<span class="tag anulado-tag" style="display:block; width:max-content">'
          + 'Sin medición</span>';
      } else if (f.cumplMostrado !== null) {
        // El veredicto va debajo del porcentaje y no al lado para que la
        // columna quepa sin scroll horizontal en una pantalla angosta:
        // es justo la columna que no puede quedar fuera de la vista.
        cumplimiento = `${this._pct1(f.cumplMostrado)}`
          + `<span class="tag ${f.cumple ? 'completo' : 'novedad'}"`
          + ` style="display:block; width:max-content; margin-top:0.25rem">`
          + `${f.cumple ? 'Cumple' : 'No cumple'}</span>`;
      }

      // La fila entera abre el detalle (ver _pintarDetalleAnual), pero el que
      // recibe el foco y el teclado es un botón de verdad: una fila con
      // role="button" deja de leerse como fila de tabla.
      return `
      <tr class="pr-anual-fila" data-ind="${f.n}">
        <td data-label="Indicador"><button type="button" class="pr-anual-abrir" aria-expanded="false"
          aria-controls="pr-anual-det"><span class="pr-anual-flecha" aria-hidden="true"></span><span>${f.n}. ${prEscapeHtml(f.nombre)}</span></button></td>
        <td data-label="Meta">${prEscapeHtml(f.meta)}</td>
        <td data-label="${esMes ? 'Resultado del mes' : 'Resultado del año'}"><span class="pr-anual-res">${resultado}</span></td>
        <td data-label="${esMes ? 'Origen del número' : 'Meses'}">${esMes ? origenTexto(f) : `${f.mesesConDato} de ${meses.length}`}</td>
        <td data-label="Cumplimiento">${cumplimiento}</td>
      </tr>`;
    }).join('');

    const thResultado = document.getElementById('pr-anual-th-resultado');
    if (thResultado) thResultado.textContent = esMes ? 'Resultado del mes' : 'Resultado del año';
    const thMeses = document.getElementById('pr-anual-th-meses');
    if (thMeses) thMeses.textContent = esMes ? 'Origen del número' : 'Meses';

    // El detalle abierto sobrevive al repintado (cambiar de periodo, o que
    // llegue un dato tarde): se vuelve a armar con lo que ahora muestra la
    // tabla, en vez de cerrarse o quedarse con las cifras del periodo viejo.
    this._anualVista = { esMes, periodo, d, anual };
    this._montarDetalleAnual();
    this._pintarDetalleAnual();

    // ---- La fórmula, con los sumandos a la vista ----
    const formulaEl = document.getElementById('pr-anual-formula');
    formulaEl.textContent = evaluables.length
      ? `Promedio simple: (${evaluables.map((f) => this._pct1(f.cumplMostrado).replace('%', '')).join(' + ')})`
        + ` ÷ ${evaluables.length} = ${this._pct1(general)}`
      : `Todavía no se puede calcular el porcentaje general: ningún indicador tiene medición en `
        + `${esMes ? prEtiquetaMesLarga(periodo) : 'el año'}.`;
    formulaEl.classList.toggle('ok', evaluables.length > 0);
    formulaEl.classList.toggle('tip', evaluables.length === 0);

    const enc = document.getElementById('pr-anual-encabezado');
    if (enc) {
      enc.textContent = (esMes
        ? `Mes de ${prEtiquetaMesLarga(periodo)} · Solo ese mes, no el año corrido `
        : `Año corrido ${anio} · Corte a ${prEtiquetaMesLarga(corte)} · ${meses.length} mes(es) `)
        + `· Ámbito: consolidado · Generado el ${new Date().toLocaleDateString('es-CO')}`;
    }

    // ---- Lo que va aparte del promedio ----
    const cajaAparte = document.getElementById('pr-anual-aparte');
    const trozos = [];
    if (aparte.length) {
      const nombres = aparte.map((f) => `${f.n}. ${prEscapeHtml(f.nombre)}`).join(', ');
      const valores = aparte.map((f) => {
        if (f.valor === null) {
          return `${f.n}: sin medición en ${esMes ? prEtiquetaMesLarga(periodo) : 'el año'}`;
        }
        const v = prEscapeHtml(this._formatoValor(this._valorAnual(f, f.valor, 2), f.unidad, 2));
        return esMes ? `${f.n}: ${v}` : `${f.n}: ${v} en ${f.mesesConDato} mes(es)`;
      }).join(' · ');
      trozos.push(`<p class="callout tip"><span><strong>Se analiza por separado: ${nombres}</strong>`
        + 'Su meta no es un número contra el cual medir un porcentaje de cumplimiento, así que no entra '
        + `al promedio de gestión. ${valores}.</span></p>`);
    }
    // Los de plazo abierto van primero y en su propio recuadro: son los
    // únicos que todavía se pueden cambiar, y si se mezclaran con los "sin
    // dato" el que lee concluiría que no hay nada que hacer.
    const abiertos = sinDato.filter((f) => f.motivo && f.motivo.tipo === 'plazo');
    const sinDatoReal = sinDato.filter((f) => !(f.motivo && f.motivo.tipo === 'plazo'));
    if (abiertos.length) {
      trozos.push('<p class="callout warn"><span><strong>Con plazo abierto: todavía no se juzgan</strong>'
        + abiertos.map((f) => `${f.n}. ${prEscapeHtml(f.nombre)}: ${prEscapeHtml(f.motivo.largo)}.`).join(' ')
        + ' Lo que no ha vencido no cuenta ni como cumplido ni como incumplido, así que no entra al '
        + `promedio. <strong>Cuando venza, entra</strong>: lo que no esté hecho para esa fecha contará `
        + 'como incumplido.</span></p>');
    }
    if (sinDatoReal.length) {
      const porque = sinDatoReal.filter((f) => f.motivo)
        .map((f) => `el ${f.n}, porque ${prEscapeHtml(f.motivo.largo)}`);
      trozos.push('<p class="callout warn"><span><strong>Fuera del promedio por falta de dato</strong>'
        + `${sinDatoReal.length === 1 ? 'El indicador' : 'Los indicadores'} ${lista(sinDatoReal.map((f) => f.n))} `
        + (esMes
          ? `${sinDatoReal.length === 1 ? 'no tiene' : 'no tienen'} dato en ${prEtiquetaMesLarga(periodo)}. `
          : `${sinDatoReal.length === 1 ? 'no tiene' : 'no tienen'} ningún mes con dato en el año corrido. `)
        + (porque.length ? `Se sabe por qué en ${porque.length === 1 ? 'uno' : 'algunos'}: ${porque.join('; ')}. ` : '')
        + 'Contarlo como cero diría que no se cumplió, que no es lo mismo que no saberlo.</span></p>');
    }
    cajaAparte.innerHTML = trozos.join('');

    // ---- La letra chica ----
    const notas = [];
    notas.push('El porcentaje general NO es el promedio de los resultados: los indicadores no comparten '
      + 'unidad ni dirección. Lo que se promedia es qué tanto le pegó cada uno a SU meta, topado en 100%, '
      + 'y ese tope evita que uno muy bueno tape a uno que no llegó.');
    if (esMes) {
      notas.push('Este es el resultado de ese mes, no un promedio de meses: cada indicador se calcula en '
        + 'su propia pantalla y de allá solo baja el porcentaje del mes.');
      if (anual.general !== null && general !== null) {
        notas.push(`El año corrido va en ${this._pct1(anual.general)}. No tiene por qué ser el promedio `
          + 'de los meses: allá cada indicador se promedia primero sobre sus meses con dato y se mide '
          + 'después contra su meta, y acá se mide el mes solo. Los dos números son correctos.');
      }
    } else {
      notas.push('El resultado del año es el promedio de los meses con dato, no la suma de numeradores y '
        + 'denominadores: cada indicador se calcula en su propia pantalla y de allá solo baja el porcentaje.');
    }
    const hoy = new Date();
    const mesEnCurso = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
    if (esMes ? periodo === mesEnCurso : meses.includes(mesEnCurso)) {
      notas.push(`${prEtiquetaMesLarga(mesEnCurso)} todavía está en curso: su dato es parcial`
        + `${esMes ? '.' : ' y está dentro del consolidado.'}`);
    }
    notas.push(...this._notasDadas(filas.filter((f) => f.mesesDados || f.mesesDeclarados)));
    if (evaluables.filter((f) => f.n === 9 || f.n === 10).length === 2) {
      notas.push('Los indicadores 9 y 10 son complementos exactos (suman 100 por construcción), así que '
        + 'el mismo hecho pesa dos veces en el promedio. Van los dos porque así se reportan.');
    }
    document.getElementById('pr-anual-nota').textContent = notas.join(' ');
  },

  // ---- Lo que hay detrás de cada fila del indicador general ------------
  //
  // Al hacer clic en un indicador se abre, debajo de su fila, de dónde sale
  // el número: la cuenta del cumplimiento con los números a la vista, las
  // cifras del mes (leídas de la tabla de su sección, ver PR_SECCIONES),
  // quiénes son cuando el número es de personas, y la ficha del indicador.
  // Uno abierto a la vez: con varios, la tabla deja de leerse como tabla.
  // Solo en pantalla: el informe impreso arma su propio HTML.
  _montarDetalleAnual() {
    const tbody = document.getElementById('pr-anual-tbody');
    if (!tbody || tbody.dataset.detalleListo) return;
    tbody.dataset.detalleListo = '1';
    tbody.addEventListener('click', (ev) => {
      const ir = ev.target.closest('[data-pr-ir-seccion]');
      if (ir) {
        this._irASeccion(Number(ir.dataset.prIrSeccion), ir.dataset.mes || null);
        return;
      }
      // Un mes del detalle del año lleva a ese mes en el mismo bloque, con
      // el mismo indicador abierto.
      const verMes = ev.target.closest('[data-pr-ver-mes]');
      if (verMes) {
        const sel = document.getElementById('pr-anual-periodo');
        if (!sel) return;
        sel.value = verMes.dataset.prVerMes;
        this._renderAnualGerencia();
        tbody.querySelector(`tr.pr-anual-fila[data-ind="${this._anualAbierto}"] .pr-anual-abrir`)?.focus();
        return;
      }
      const fila = ev.target.closest('tr.pr-anual-fila');
      if (!fila) return;
      // Arrastrar el ratón para copiar un número no abre ni cierra nada. Con
      // el teclado (detail 0) el clic cuenta siempre.
      if (ev.detail > 0 && window.getSelection && String(window.getSelection()) !== '') return;
      const n = Number(fila.dataset.ind);
      this._anualAbierto = this._anualAbierto === n ? null : n;
      this._pintarDetalleAnual();
    });
  },

  _pintarDetalleAnual() {
    const tbody = document.getElementById('pr-anual-tbody');
    const vista = this._anualVista;
    if (!tbody || !vista) return;
    tbody.querySelectorAll('tr.pr-anual-detalle').forEach((tr) => tr.remove());
    tbody.querySelectorAll('tr.pr-anual-fila').forEach((tr) => {
      const abierta = Number(tr.dataset.ind) === this._anualAbierto;
      tr.classList.toggle('abierta', abierta);
      tr.querySelector('.pr-anual-abrir')?.setAttribute('aria-expanded', abierta ? 'true' : 'false');
    });
    const fila = this._anualAbierto
      ? tbody.querySelector(`tr.pr-anual-fila[data-ind="${this._anualAbierto}"]`)
      : null;
    const f = fila ? vista.d.filas.find((x) => x.n === this._anualAbierto) : null;
    if (!fila || !f) {
      this._anualAbierto = null;
      return;
    }
    const det = document.createElement('tr');
    det.className = 'pr-anual-detalle';
    det.id = 'pr-anual-det';
    det.innerHTML = `<td colspan="5" class="pr-det-celda">${this._detalleAnualHtml(f, vista)}</td>`;
    fila.after(det);
    // Las actividades del indicador 5 llegan después: son consultas aparte
    // (planes, acciones, fotos) y el resto del detalle no debe esperarlas.
    const act = det.querySelector('[data-pr-act-mes]');
    if (act) this._llenarActividadesMes(act);
    const ct = det.querySelector('[data-pr-ct-mes]');
    if (ct) this._llenarContratosMes(ct);
  },

  _detalleAnualHtml(f, vista) {
    const { esMes, periodo, anual } = vista;
    const ind = this.TABLERO.find((t) => t.n === f.n) || f;
    const partes = [`<p class="pr-det-cuenta">${this._explicaCumplimiento(f, vista)}</p>`];
    if (esMes) {
      // Las cifras de la sección son las que registra el ERP. Si el número lo
      // declaró o lo reportó Gestión Humana, esas cifras son justo las que no
      // sirvieron para medirlo, y ponerlas al lado lo contradirían.
      if (!f.origen || f.origen === 'medido') partes.push(this._cifrasDeSeccion(f.n, periodo));
      if (f.n === 5) partes.push(this._actividadesBloqueHtml(periodo));
      // El 4 va con lo anotado sea cual sea el origen: en un mes dado por
      // cumplido es lo único que el ERP sabe de él, y el bloque lo dice.
      if (f.n === 4 && periodo >= PR_CONTRATOS_REGISTRO_DESDE) {
        partes.push(this._contratosBloqueHtml(periodo, Boolean(f.dado)));
      }
      // Con días reportados a mano o con la regla de la prueba, lo que el ERP
      // sí sabe del mes son las contrataciones: van con su cuenta.
      if (f.n === 6 && f.origen !== 'medido') partes.push(this._vacantesReglaHtml(periodo, !f.reglaPrueba));
      if (f.origen === 'medido' && f.n === 1) partes.push(this._salidasDelMesHtml(periodo));
      if (f.origen === 'medido' && (f.n === 9 || f.n === 10)) partes.push(this._cohorteDetalleHtml(periodo));
    } else {
      partes.push(this._mesesDelIndicadorHtml(ind, anual));
    }
    const ficha = this._fichaHtml(String(f.n));
    if (ficha) {
      partes.push(`<div class="pr-det-bloque"><h4>Qué mide y cómo se calcula</h4><div class="ind-ficha">${ficha}</div></div>`);
    }
    partes.push(`<div><button type="button" class="btn-secondary pr-det-ir" data-pr-ir-seccion="${f.n}"`
      + `${esMes ? ` data-mes="${prEscapeHtml(periodo)}"` : ''}>Ir a la sección del indicador ${f.n}</button></div>`);
    return `<div class="pr-det">${partes.filter(Boolean).join('')}</div>`;
  },

  // La cuenta del cumplimiento en palabras, con los números de la fila, para
  // que se pueda rehacer a mano. La división va con el resultado sin
  // redondear (hasta 4 decimales): con el de 2 decimales de la columna, a
  // mano daría una décima distinta del cumplimiento impreso.
  _explicaCumplimiento(f, vista) {
    const { esMes, periodo } = vista;
    const cuando = esMes ? `en ${prEtiquetaMesLarga(periodo).toLowerCase()}` : 'en el año corrido';
    const meta = `<strong>${prEscapeHtml(f.meta)}</strong>`;
    const num = (v) => Number(v).toFixed(4).replace(/\.?0+$/, '').replace('.', ',');
    const dados = PR_DADOS_POR_GH[f.fuente];

    if (f.metaNum === null) {
      return 'Su meta no es un número contra el cual medir un porcentaje de cumplimiento, así que se '
        + 'analiza aparte y no entra al promedio de gestión.';
    }
    if (f.dado && f.reglaPrueba) {
      const regla = `Gestión Humana cuenta cada contratación que pasa los ${PR_DIAS_COHORTE} días del periodo `
        + 'de prueba como una vacante cubierta a tiempo, dentro de la meta';
      const quien = 'El ERP cuenta a las personas; que fueran a tiempo lo declara Gestión Humana, porque '
        + 'nadie registra la fecha de aprobación de la vacante, y por eso no hay número de días.';
      if (esMes) {
        const v = f.cuenta;
        return `${regla} (${meta}). ${cuando[0].toUpperCase()}${cuando.slice(1)} fueron `
          + `<strong>${this._cubiertasTexto(v.pasaron)}</strong>: cumple, y en el promedio cuenta como 100%. `
          + `${quien}${v.enPrueba
            ? ` ${v.enPrueba === 1 ? 'Una persona sigue' : `${v.enPrueba} personas siguen`} en prueba: se `
              + 'cuentan cuando la terminen.'
            : ''}`;
      }
      return `${regla} (${meta}). Con esa regla, ${f.mesesDados === 1 ? 'el único mes' : `los ${f.mesesDados} meses`} `
        + `con dato del año corrido suman <strong>${prEscapeHtml(f.resultadoDado)}</strong> y cumplen: en el `
        + `promedio cuenta como 100%. ${quien}`;
    }
    if (f.dado) {
      const alcance = esMes
        ? cuando
        : `en ${f.mesesDados === 1 ? 'un mes' : `${f.mesesDados} meses`} del año corrido, y ningún mes tiene un número medido`;
      return `Gestión Humana lo dio por cumplido ${alcance}: en el promedio cuenta como 100%.`
        + `${dados ? ` ${prEscapeHtml(dados.nota)}` : ''}`;
    }
    if (f.valor === null) {
      if (f.motivo && f.motivo.tipo === 'plazo') {
        return `Todavía no se juzga: ${prEscapeHtml(f.motivo.largo)}. No entra al promedio hasta que `
          + 'venza, y lo que no esté hecho para esa fecha contará como incumplido.';
      }
      return `No tiene dato ${cuando}${f.motivo ? `: ${prEscapeHtml(f.motivo.largo)}` : ''}. Por eso no `
        + 'entra al promedio: contarlo como cero diría que no se cumplió, que no es lo mismo que no saberlo.';
    }

    const partes = [];
    if (esMes) {
      const c = this._celdaTablero(f, periodo);
      if (f.origen === 'declarado') {
        partes.push(`Lo declaró Gestión Humana${f.nota ? ` (${prEscapeHtml(f.nota)})` : ''}; el ERP no lo midió.`);
      } else if (f.origen && f.origen !== 'medido') {
        partes.push(`Lo ${f.origen === 'estimado' ? 'estimó' : 'reportó'} Gestión Humana a mano; el ERP no lo midió`
          + `${c.obs ? `. Observación: «${prEscapeHtml(c.obs)}»` : ''}.`);
      }
    } else {
      const medidos = f.mesesConDato - f.mesesDados;
      partes.push(medidos === 1
        ? 'El resultado del año es el del único mes con número.'
        : `El resultado del año es el promedio de los ${medidos} meses con número.`);
    }

    const res = prEscapeHtml(this._formatoValor(this._valorAnual(f, f.valor, 2), f.unidad, 2));
    const cumplNum = this._cumplimiento(f, f.valor);
    const cumplTxt = this._pct1(this._piso1(cumplNum));
    if (f.mejor === 'menor') {
      partes.push(f.valor <= f.metaNum
        ? `${res} está dentro de la meta (${meta}): cumple del todo, 100%.`
        : `${res} se pasa de la meta (${meta}). Cumplimiento = meta ÷ resultado = `
          + `${num(f.metaNum)} ÷ ${num(f.valor)} = <strong>${cumplTxt}</strong>.`);
    } else {
      partes.push(f.valor >= f.metaNum
        ? `${res} alcanza la meta (${meta}): cumple del todo, 100%.`
        : `${res} no llega a la meta (${meta}). Cumplimiento = resultado ÷ meta = `
          + `${num(f.valor)} ÷ ${num(f.metaNum)} = <strong>${cumplTxt}</strong>.`);
    }
    if (!esMes && f.mesesDados) {
      const medidos = f.mesesConDato - f.mesesDados;
      const cuales = f.reglaPrueba
        ? `${f.mesesDados === 1 ? 'el mes declarado' : `los ${f.mesesDados} meses declarados`} con la regla de la `
          + `prueba (${prEscapeHtml(f.resultadoDado)})`
        : `${f.mesesDados === 1 ? 'el mes dado' : `los ${f.mesesDados} meses dados`} por cumplido`;
      partes.push(`Con ${cuales}, `
        + `que cuentan como 100%: (${num(cumplNum)} × ${medidos} + 100 × ${f.mesesDados}) ÷ `
        + `${medidos + f.mesesDados} = <strong>${this._pct1(f.cumplMostrado)}</strong>.`);
    }
    return partes.join(' ');
  },

  // Las cifras del mes, leídas de la fila de ese mes en la tabla de la
  // sección del indicador (más abajo en esta misma página).
  _cifrasDeSeccion(n, key) {
    const conf = PR_SECCIONES[n];
    const tbody = conf ? document.getElementById(conf.tbody) : null;
    const fila = tbody ? tbody.querySelector(`tr[data-mes="${CSS.escape(key)}"]`) : null;
    if (!fila) return '';
    const ths = [...tbody.closest('table').querySelectorAll('thead th')];
    const tds = [...fila.children];
    // Una fila de "sin datos" trae una sola celda con colspan: emparejar sus
    // celdas con los títulos de las columnas las mezclaría.
    if (tds.length !== ths.length) return '';
    const items = ths.map((th, i) => [i, th, tds[i]])
      .filter(([i]) => i > 0 && !(conf.quitar || []).includes(i));
    return '<div class="pr-det-bloque">'
      + `<h4>Las cifras de ${prEscapeHtml(prEtiquetaMesLarga(key).toLowerCase())}</h4>`
      + '<dl class="pr-det-cifras">'
      + items.map(([, th, td]) => `<div><dt>${th.innerHTML}</dt><dd>${td.innerHTML}</dd></div>`).join('')
      + '</dl></div>';
  },

  _tiempoEnEmpresa(ingreso, salida) {
    if (!ingreso) return '<span class="muted">Sin fecha de ingreso</span>';
    const dias = Math.round((salida - ingreso) / 86400000);
    if (dias < 0) return '<span class="muted">Salida antes del ingreso</span>';
    if (dias === 0) return 'El mismo día';
    if (dias < 61) return `${dias} ${dias === 1 ? 'día' : 'días'}`;
    if (dias < 731) return `${Math.floor(dias / 30.44)} meses`;
    return `${Math.floor(dias / 365.25)} años`;
  },

  // Las salidas del mes: las mismas que cuenta la rotación (las fichas
  // erradas ya quedaron fuera en _load).
  _salidasDelMesHtml(key) {
    const [a, m] = key.split('-').map(Number);
    const primero = new Date(a, m - 1, 1);
    const ultimo = new Date(a, m, 0);
    const mes = prEscapeHtml(prEtiquetaMesLarga(key).toLowerCase());
    const lista = (this._egresos || [])
      .filter((e) => e.fecha >= primero && e.fecha <= ultimo)
      .sort((x, y) => (x.fecha - y.fecha) || String(x.nombre || '').localeCompare(String(y.nombre || ''), 'es'));
    const titulo = `<h4>Quiénes salieron en ${mes} (${lista.length})</h4>`;
    if (!lista.length) return `<div class="pr-det-bloque">${titulo}<p class="muted">Nadie salió en ${mes}.</p></div>`;
    const TIPO = { voluntario: 'Voluntario', involuntario: 'Involuntario' };
    const filas = lista.map((e) => `
      <tr>
        <td data-label="Salida">${prFormatFecha(e.fecha)}</td>
        <td data-label="Persona">${prEscapeHtml(e.nombre || '—')}</td>
        <td data-label="Cargo">${prEscapeHtml(e.cargo || '—')}</td>
        <td data-label="Tiempo en la empresa">${this._tiempoEnEmpresa(e.fechaIngreso, e.fecha)}</td>
        <td data-label="Motivo">${prEscapeHtml(e.motivo || '—')}</td>
        <td data-label="Tipo">${TIPO[prClasificaMotivo(e.motivo)] || 'Sin clasificar'}</td>
      </tr>`).join('');
    return `<div class="pr-det-bloque">${titulo}<div class="pr-det-tabla-wrap"><table class="pr-det-tabla">`
      + '<thead><tr><th>Salida</th><th>Persona</th><th>Cargo</th><th>Tiempo en la empresa</th>'
      + `<th>Motivo</th><th>Tipo</th></tr></thead><tbody>${filas}</tbody></table></div></div>`;
  },

  // La cohorte de los indicadores 9 y 10: quiénes entraron en el mes y
  // quiénes de ellos se fueron durante la prueba. La misma cuenta de
  // _seFueronEnPrueba, pero con los nombres.
  _cohorteDetalleHtml(key) {
    const c = this._cohorteDelInforme(key);
    if (!c) return '';
    const [a, m] = key.split('-').map(Number);
    const primero = new Date(a, m - 1, 1);
    const ultimo = new Date(a, m, 0);
    const mes = prEscapeHtml(prEtiquetaMesLarga(key).toLowerCase());
    const gente = (this._empleadosCrudos || []).map((e) => ({
      e,
      ingreso: prParseFechaIso(e.perfil_sociodemografico?.fecha_ingreso),
      salida: prParseFechaIso(e.fecha_salida),
    })).filter((p) => p.ingreso && p.ingreso >= primero && p.ingreso <= ultimo);
    const fueron = gente
      .map((p) => ({ ...p, dias: p.salida ? Math.round((p.salida - p.ingreso) / 86400000) : null }))
      .filter((p) => p.dias !== null && p.dias < PR_DIAS_COHORTE)
      .sort((x, y) => x.salida - y.salida);
    const cierre = c.cierre ? c.cierre.toLocaleDateString('es-CO', { day: 'numeric', month: 'long' }) : '';
    const resumen = `Ingresaron <strong>${gente.length}</strong> en ${mes} y <strong>${fueron.length}</strong> `
      + `${fueron.length === 1 ? 'se fue' : 'se fueron'} durante el periodo de prueba (${PR_DIAS_COHORTE} días `
      + 'contando el de ingreso). '
      + (c.provisional
        ? `La cohorte sigue abierta hasta el ${cierre}: quien entró a fin de mes todavía está en prueba, así `
          + 'que el número puede cambiar.'
        : 'La cohorte ya cerró: el número no cambia.');
    const titulo = '<h4>La cohorte del mes</h4>';
    if (!fueron.length) {
      return `<div class="pr-det-bloque">${titulo}<p class="pr-det-texto">${resumen}</p></div>`;
    }
    const filas = fueron.map((p) => `
      <tr>
        <td data-label="Persona">${prEscapeHtml(p.e.nombre || '—')}</td>
        <td data-label="Cargo">${prEscapeHtml(p.e.cargo || '—')}</td>
        <td data-label="Ingreso">${prFormatFecha(p.ingreso)}</td>
        <td data-label="Salida">${prFormatFecha(p.salida)}</td>
        <td data-label="Salió">el día ${p.dias + 1} de ${PR_DIAS_COHORTE}</td>
        <td data-label="Motivo">${prEscapeHtml(p.e.motivo_renuncia || '—')}</td>
      </tr>`).join('');
    return `<div class="pr-det-bloque">${titulo}<p class="pr-det-texto">${resumen}</p>`
      + '<div class="pr-det-tabla-wrap"><table class="pr-det-tabla"><thead><tr><th>Persona</th><th>Cargo</th>'
      + `<th>Ingreso</th><th>Salida</th><th>Salió</th><th>Motivo</th></tr></thead><tbody>${filas}</tbody></table></div></div>`;
  },

  // Indicador 6: las contrataciones del mes con la regla de la prueba
  // (_reglaVacantes). Sin nombres: quiénes se fueron en la prueba ya está en
  // el detalle de los indicadores 9 y 10. `conRegla`: decir la regla aquí,
  // porque la explicación de arriba no la dijo (días reportados, sin dato).
  _vacantesReglaHtml(key, conRegla = true) {
    const v = this._reglaVacantes(key);
    if (!v) return '';
    const mes = prEscapeHtml(prEtiquetaMesLarga(key).toLowerCase());
    const fecha = (d) => d.toLocaleDateString('es-CO', { day: 'numeric', month: 'long' });
    const items = [
      ['Entraron', v.ingresos, 'con fecha de ingreso en el mes'],
      ['Pasaron la prueba', v.pasaron, v.pasaron === 1 ? 'vacante cubierta a tiempo' : 'vacantes cubiertas a tiempo'],
      ['Se fueron en la prueba', v.seFueron, 'no cubren la vacante'],
      ['Todavía en prueba', v.enPrueba, v.enPrueba
        ? `se cuentan al terminarla; la última, el ${fecha(v.ultimoFin)}`
        : 'nadie'],
    ];
    return `<div class="pr-det-bloque"><h4>Las contrataciones de ${mes}</h4>`
      + '<p class="pr-det-texto">'
      + (conRegla
        ? `Gestión Humana cuenta cada contratación que pasa los ${PR_DIAS_COHORTE} días del periodo de prueba, `
          + 'contando el de ingreso, como una vacante cubierta a tiempo. '
        : '')
      + 'El ERP las cuenta con la fecha de ingreso del perfil sociodemográfico.</p>'
      + '<dl class="pr-det-cifras">'
      + items.map(([t, n, s]) => `<div><dt>${t}</dt><dd>${n}<span class="pr-det-sub">${prEscapeHtml(s)}</span></dd></div>`).join('')
      + '</dl></div>';
  },

  // Mirando el año corrido: qué meses cumplieron y cuáles no, sin otra tabla
  // de meses (la tabla mes a mes del bloque se quitó a pedido del usuario el
  // 2026-12-21). Cada mes lleva a ese mes en el mismo bloque.
  _mesesDelIndicadorHtml(ind, anual) {
    if (this._metaNumero(ind) === null) return '';
    const items = anual.meses.map((k) => ({ k, x: this._filaDeMes(ind, k) }));
    const nombreMes = (k) => prEtiquetaMesLarga(k).replace(/ de \d{4}$/, '');
    const chip = ({ k, x }) => {
      let valor;
      // En la pastilla del mes, la forma corta: "20 cubiertas".
      if (x.dado) valor = x.cuenta ? `${x.cuenta.pasaron} ${x.cuenta.pasaron === 1 ? 'cubierta' : 'cubiertas'}` : 'Dado por cumplido';
      else if (x.valor !== null) valor = this._formatoValor(this._valorAnual(x, x.valor, 2), x.unidad, 2);
      else valor = x.motivo ? x.motivo.corto : 'Sin dato';
      return `<button type="button" class="pr-det-mes" data-pr-ver-mes="${prEscapeHtml(k)}"`
        + ` title="Ver ${prEscapeHtml(prEtiquetaMesLarga(k).toLowerCase())} en el indicador general">`
        + `<span>${prEscapeHtml(nombreMes(k))}</span><strong>${prEscapeHtml(valor)}</strong></button>`;
    };
    const grupo = (titulo, lista, clase) => (lista.length
      ? `<div class="pr-det-grupo ${clase}"><span class="pr-det-grupo-rot">${titulo} (${lista.length})</span>`
        + `<div class="pr-det-meses">${lista.map(chip).join('')}</div></div>`
      : '');
    const plazo = (x) => x.cumplMostrado === null && x.motivo && x.motivo.tipo === 'plazo';
    const no = items.filter(({ x }) => x.cumplMostrado !== null && !x.cumple);
    const si = items.filter(({ x }) => x.cumplMostrado !== null && x.cumple);
    const abiertos = items.filter(({ x }) => plazo(x));
    const sin = items.filter(({ x }) => x.cumplMostrado === null && !plazo(x));
    return `<div class="pr-det-bloque"><h4>Mes a mes en el año corrido</h4>`
      + grupo('No cumplieron', no, 'no')
      + grupo('Cumplieron', si, 'si')
      + grupo('Con plazo abierto', abiertos, 'plazo')
      + (sin.length
        ? `<p class="muted small">Sin dato: ${sin.map(({ k }) => nombreMes(k).toLowerCase()).join(', ')}.</p>`
        : '')
      + '<p class="muted small">Cada mes abre ese mes en este mismo cuadro.</p></div>';
  },

  // ---- Indicador 4: las evaluaciones de contrato del mes ------------------
  //
  // Pedido del usuario el 2026-12-24 («falta la información en el indicador
  // 4»): el detalle de diciembre salía solo con el texto del dado por
  // cumplido, sin una sola de las evaluaciones que ya estaban cargadas, y la
  // sección del indicador corta antes de PR_CONTRATOS_DESDE.
  //
  // Es la misma cuenta de kardex_contratos_indicador_evaluacion, con los
  // nombres: cada contrato a término fijo pone su evaluación de prueba (vence
  // el último día de la prueba) y la de prórroga (vence en la fecha interna);
  // a tiempo = anotada a más tardar en el plazo; quien se retiró antes del
  // plazo sin evaluación no cuenta. Cuando el indicador tiene la fila del mes
  // se compara el total: si no cuadra se dice, en vez de pintar dos números
  // distintos sin aviso.
  //
  // `dado`: el mes lo dio por cumplido Gestión Humana. La lista no cambia el
  // resultado, y eso va escrito al lado.
  _contratosBloqueHtml(key, dado = false) {
    const mes = prEscapeHtml(prEtiquetaMesLarga(key).toLowerCase());
    return `<div class="pr-det-bloque" data-pr-ct-mes="${prEscapeHtml(key)}"${dado ? ' data-pr-ct-dado="1"' : ''}>`
      + `<h4>Las evaluaciones de contrato de ${mes}</h4>`
      + '<p class="muted">Cargando las evaluaciones…</p></div>';
  },

  // Una consulta por mes y por visita (se vacía en _load).
  _contratosDelMes(key) {
    this._ctMesCache = this._ctMesCache || {};
    if (this._ctMesCache[key]) return this._ctMesCache[key];
    const [a, m] = key.split('-').map(Number);
    const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const p = DB.getEvaluacionesContratosDelMes(iso(new Date(a, m - 1, 1)), iso(new Date(a, m, 1)));
    this._ctMesCache[key] = p;
    p.catch(() => { if (this._ctMesCache[key] === p) delete this._ctMesCache[key]; });
    return p;
  },

  // Los puntos de evaluación del mes, clasificados como los clasifica la base.
  _puntosDeContratos(contratos, key) {
    const h = new Date();
    const hoy = `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}-${String(h.getDate()).padStart(2, '0')}`;
    const dia = (v) => String(v || '').slice(0, 10);
    const puntos = [];
    (contratos || []).forEach((c) => {
      const e = (this._empleadosPorId && this._empleadosPorId.get(c.employee_id)) || null;
      const poner = (que, plazo, hecha, resultado) => {
        if (!plazo || plazo.slice(0, 7) !== key) return;
        const salida = e ? dia(e.fecha_salida) : '';
        let estado;
        if (!hecha && salida && salida < plazo) estado = 'retiro';
        else if (hecha && hecha <= plazo) estado = 'a_tiempo';
        else if (hecha) estado = 'tarde';
        else if (plazo < hoy) estado = 'sin_anotar';
        else estado = 'por_vencer';
        puntos.push({ c, e, que, plazo, hecha, resultado, salida, estado });
      };
      poner('prueba', dia(c.fin_periodo_prueba), dia(c.prueba_evaluada_en), c.prueba_resultado);
      poner('prorroga', dia(c.fecha_evaluacion_interna), dia(c.evaluacion_realizada_en), c.evaluacion_recomendacion);
    });
    return puntos.sort((x, y) => x.plazo.localeCompare(y.plazo)
      || String((x.e && x.e.nombre) || '').localeCompare(String((y.e && y.e.nombre) || ''), 'es')
      || (x.que === y.que ? 0 : x.que === 'prueba' ? -1 : 1));
  },

  async _llenarContratosMes(caja) {
    const key = caja.dataset.prCtMes;
    const dado = caja.dataset.prCtDado === '1';
    const mes = prEscapeHtml(prEtiquetaMesLarga(key).toLowerCase());
    const titulo = `<h4>Las evaluaciones de contrato de ${mes}</h4>`;
    const sinPermiso = titulo + '<p class="form-msg error">Tu cuenta no tiene permiso para ver los contratos, '
      + 'así que aquí no se pueden mostrar sus evaluaciones.</p>';
    // El indicador ya respondió que esta cuenta no puede ver: ni se pregunta.
    if (this._evalError && /42501|permiso/i.test(this._evalError)) {
      caja.innerHTML = sinPermiso;
      return;
    }
    let contratos;
    try {
      contratos = await this._contratosDelMes(key);
    } catch (err) {
      if (!caja.isConnected) return;
      const t = String((err && err.message) || err || '');
      caja.innerHTML = /42501|permiso|permission/i.test(t)
        ? sinPermiso
        : `${titulo}<p class="form-msg error">No se pudieron cargar las evaluaciones: ${prEscapeHtml(t)}</p>`;
      return;
    }
    // El detalle pudo cerrarse, o pintarse otra vez, mientras se cargaba.
    if (!caja.isConnected) return;

    const puntos = this._puntosDeContratos(contratos, key);
    const cuentan = puntos.filter((p) => p.estado !== 'retiro');
    const filaInd = Array.isArray(this._evalMeses)
      ? this._evalMeses.find((m) => String(m.mes || '').slice(0, 7) === key) : null;
    // La base devuelve los meses desde su corte hasta el en curso: dentro de
    // ese rango, un mes sin fila es un mes en que no vencía nada.
    const hoyKey = (() => { const h = new Date(); return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}`; })();
    const delIndicador = Array.isArray(this._evalMeses) && key <= hoyKey
      ? (filaInd ? Number(filaInd.debian) || 0 : 0) : null;

    if (!puntos.length) {
      // La RLS le devuelve una lista vacía, sin error, a quien no puede ver
      // los contratos: vacía solo quiere decir "no vencía nada" si el
      // indicador, que sí falla sin permiso, ya respondió.
      if (!Array.isArray(this._evalMeses)) {
        caja.innerHTML = titulo + (this._evalError
          ? `<p class="form-msg error">No se pudo leer el indicador de contratos (${prEscapeHtml(this._evalError)}), `
            + 'así que una lista vacía no prueba que no venciera nada.</p>'
          : '<p class="muted">Cargando las evaluaciones…</p>');
        return;
      }
      if (delIndicador) {
        caja.innerHTML = titulo + `<p class="form-msg error">El indicador cuenta ${delIndicador} evaluaciones en ${mes}, `
          + 'pero la lista llegó vacía. Vuelve a entrar a la pantalla para leer las dos otra vez.</p>';
        return;
      }
      caja.innerHTML = `${titulo}<p class="muted">Ninguna evaluación de contrato vencía en ${mes}.</p>`;
      return;
    }

    const n = (estado) => cuentan.filter((p) => p.estado === estado).length;
    const pruebas = cuentan.filter((p) => p.que === 'prueba').length;
    const prorrogas = cuentan.length - pruebas;
    const retiros = puntos.length - cuentan.length;
    const resumen = (cuentan.length === 1 ? 'Vencía <strong>1</strong> evaluación' : `Vencían <strong>${cuentan.length}</strong> evaluaciones`)
      + ` en ${mes}: ${pruebas} de periodo de prueba y ${prorrogas} de prórroga. `
      + `Anotadas a tiempo: <strong>${n('a_tiempo')}</strong> · tarde: <strong>${n('tarde')}</strong> · `
      + `sin anotar: <strong>${n('sin_anotar')}</strong>`
      + (n('por_vencer') ? ` · con el plazo por delante: <strong>${n('por_vencer')}</strong>` : '')
      + '.'
      + (retiros ? ` ${retiros === 1 ? 'Otra no cuenta' : `Otras ${retiros} no cuentan`}: la persona se retiró antes del plazo.` : '');
    const notaDado = dado
      ? '<p class="pr-det-texto">Esto es lo que tiene anotado el ERP y <strong>no cambia el resultado del mes</strong>: '
        + 'Gestión Humana lo dio por cumplido porque las evaluaciones se hicieron pero no se anotaban. '
        + 'Si se anotan con la fecha real (Personal → Alertas, o el contrato en la ficha del empleado), quedan registradas aquí.</p>'
      : '';
    const cuadra = delIndicador === null || delIndicador === cuentan.length
      ? ''
      : `<p class="form-msg error">El indicador cuenta ${delIndicador} y esta lista ${cuentan.length}: alguien pudo `
        + 'anotar o cambiar un contrato mientras tanto. Vuelve a entrar a la pantalla para leer las dos otra vez.</p>';

    const RESULTADO = {
      prueba: { CONTINUAR: 'se queda', NO_CONTINUAR: 'sale' },
      prorroga: { CONTINUAR: 'se prorroga', NO_CONTINUAR: 'no se prorroga' },
    };
    const fecha = (iso) => prFormatFecha(prParseFechaIso(iso));
    const ESTADO = {
      a_tiempo: '<span class="tag activo">A tiempo</span>',
      tarde: '<span class="tag pendiente">Tarde</span>',
      sin_anotar: '<span class="tag pendiente">Sin anotar</span>',
      por_vencer: '<span class="tag">Por vencer</span>',
    };
    const filas = puntos.map((p) => {
      const res = p.resultado && RESULTADO[p.que][p.resultado];
      // En un solo span: en el celular cada celda es flex, y con dos hijos el
      // fin del contrato se iba a otra columna.
      const evaluacion = p.que === 'prueba'
        ? 'Periodo de prueba'
        : `<span>Prórroga${p.c.fecha_fin ? ` <span class="muted">· contrato hasta ${fecha(p.c.fecha_fin)}</span>` : ''}</span>`;
      const estado = p.estado === 'retiro'
        ? `<span class="muted">Se retiró el ${fecha(p.salida)}: no cuenta</span>`
        : ESTADO[p.estado];
      return `
      <tr${p.estado === 'retiro' ? ' class="muted"' : ''}>
        <td data-label="Plazo">${fecha(p.plazo)}</td>
        <td data-label="Persona">${prEscapeHtml((p.e && p.e.nombre) || '—')}</td>
        <td data-label="Cargo">${prEscapeHtml((p.e && p.e.cargo) || '—')}</td>
        <td data-label="Evaluación">${evaluacion}</td>
        <td data-label="Anotada">${p.hecha ? `${fecha(p.hecha)}${res ? ` · ${res}` : ''}` : '—'}</td>
        <td data-label="Estado">${estado}</td>
      </tr>`;
    }).join('');
    caja.innerHTML = `${titulo}<p class="pr-det-texto">${resumen}</p>${notaDado}${cuadra}`
      + '<div class="pr-det-tabla-wrap"><table class="pr-det-tabla"><thead><tr><th>Plazo</th><th>Persona</th>'
      + '<th>Cargo</th><th>Evaluación</th><th>Anotada</th><th>Estado</th></tr></thead>'
      + `<tbody>${filas}</tbody></table></div>`;
  },

  // ---- Indicador 5: las actividades del mes, con sus fotos ---------------
  //
  // El indicador cuenta ACCIONES por el mes en que vencían (igual que
  // kardex_gh_indicador_planes), así que aquí van las acciones con fecha de
  // compromiso en ese mes, sea cual sea el mes de su plan. Las que se prueban
  // con fotos muestran la portada y, al elegirlas, el carrusel. Solo para
  // ver: quitar o subir fotos se hace en Planes de mejora.
  _actividadesBloqueHtml(key) {
    const mes = prEscapeHtml(prEtiquetaMesLarga(key).toLowerCase());
    return `<div class="pr-det-bloque pr-act-bloque" data-pr-act-mes="${prEscapeHtml(key)}">`
      + `<h4>Las actividades de ${mes}</h4>`
      + '<p class="muted">Cargando las actividades y sus fotos…</p></div>';
  },

  // Una consulta por mes y por visita. Las URL firmadas duran una hora: pasada
  // media hora larga se vuelven a pedir, para no pintar fotos que ya no abren.
  _actividadesDelMes(key) {
    this._actCache = this._actCache || {};
    const previo = this._actCache[key];
    if (previo && Date.now() - previo.t < 40 * 60 * 1000) return previo.p;
    const p = (async () => {
      const planes = await DB.getPlanesMejora(14);
      const porPlan = await Promise.all(planes.map(async (pl) => ({
        pl, lista: await DB.getAccionesPlan(pl.id),
      })));
      const acciones = [];
      porPlan.forEach(({ pl, lista }) => (lista || []).forEach((a) => {
        if (String(a.fecha_compromiso || '').slice(0, 7) === key) acciones.push({ ...a, plan_nombre: pl.nombre });
      }));
      acciones.sort((x, y) => String(x.fecha_compromiso).localeCompare(String(y.fecha_compromiso))
        || String(x.descripcion || '').localeCompare(String(y.descripcion || ''), 'es'));
      const ids = [...new Set(acciones.filter((a) => a.actividad_id).map((a) => a.actividad_id))];
      const fotos = ids.length ? await DB.getFotosDeActividades(ids) : {};
      const rutas = Object.values(fotos).flat().map((f) => f.storage_path);
      const urls = rutas.length ? await DB.getSignedUrls('actividades-fotos', rutas) : {};
      return { acciones, fotos, urls };
    })();
    this._actCache[key] = { t: Date.now(), p };
    p.catch(() => { if (this._actCache[key] && this._actCache[key].p === p) delete this._actCache[key]; });
    return p;
  },

  _estadoAccionTag(a) {
    const h = new Date();
    const hoy = `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}-${String(h.getDate()).padStart(2, '0')}`;
    if (a.estado === 'cumplida') {
      return a.cuenta_en_el_indicador
        ? '<span class="tag activo">Cumplida en plazo</span>'
        : '<span class="tag pendiente">Cumplida, no cuenta</span>';
    }
    if (a.estado === 'no_cumplida') return '<span class="tag descartado">No cumplida</span>';
    return String(a.fecha_compromiso) < hoy
      ? '<span class="tag pendiente">Vencida</span>'
      : '<span class="tag">Pendiente</span>';
  },

  async _llenarActividadesMes(caja) {
    const key = caja.dataset.prActMes;
    const mes = prEscapeHtml(prEtiquetaMesLarga(key).toLowerCase());
    const titulo = `<h4>Las actividades de ${mes}</h4>`;
    let datos;
    try {
      datos = await this._actividadesDelMes(key);
    } catch (err) {
      if (!caja.isConnected) return;
      const t = String((err && err.message) || err || '');
      caja.innerHTML = titulo + '<p class="form-msg error">'
        + (/42501|permiso|permission/i.test(t)
          ? 'Tu cuenta no tiene permiso para ver los planes de mejora, así que aquí no se pueden mostrar sus actividades.'
          : `No se pudieron cargar las actividades: ${prEscapeHtml(t)}`)
        + '</p>';
      return;
    }
    // El detalle pudo cerrarse, o pintarse otra vez, mientras se cargaba.
    if (!caja.isConnected) return;
    const { acciones, fotos, urls } = datos;
    if (!acciones.length) {
      caja.innerHTML = `${titulo}<p class="muted">Ninguna acción de los planes de mejora vence en ${mes}.</p>`;
      return;
    }
    const nFotos = (a) => ((a.actividad_id && fotos[a.actividad_id]) || []).length;
    const conFotos = acciones.filter((a) => nFotos(a)).length;
    const tarjeta = (a, k) => {
      const lista = (a.actividad_id && fotos[a.actividad_id]) || [];
      const n = lista.length;
      const portada = n
        ? `<img src="${prEscapeHtml(urls[lista[0].storage_path] || '')}" alt="" loading="lazy" />`
          + `<span class="pr-act-n">${n} foto${n === 1 ? '' : 's'}</span>`
        : `<span class="pr-act-vacia">${a.actividad_id ? 'Sin fotos todavía' : 'No se prueba con fotos'}</span>`;
      const cuerpo = `<span class="pr-act-portada">${portada}</span>`
        + `<span class="pr-act-nombre">${prEscapeHtml(a.descripcion)}</span>`
        + `<span class="pr-act-meta">${prEscapeHtml(a.plan_nombre)} · ${prFormatFecha(prParseFechaIso(a.fecha_compromiso))}</span>`
        + `<span class="pr-act-estado">${this._estadoAccionTag(a)}</span>`;
      return n
        ? `<button type="button" class="pr-act" data-pr-act="${k}" aria-pressed="false">${cuerpo}</button>`
        : `<div class="pr-act sin-fotos">${cuerpo}</div>`;
    };
    caja.innerHTML = titulo
      + `<p class="pr-det-texto">${acciones.length === 1
        ? 'Vence <strong>1</strong> acción'
        : `Vencen <strong>${acciones.length}</strong> acciones`} en ${mes} y `
      + `${conFotos === 1 ? '<strong>1</strong> tiene fotos' : `<strong>${conFotos}</strong> tienen fotos`}.`
      + `${conFotos ? ' Haga clic en una para ver sus fotos.' : ''}</p>`
      + `<div class="pr-act-grid">${acciones.map(tarjeta).join('')}</div>`
      + '<div class="pr-act-visor hidden"></div>';

    caja.addEventListener('click', (ev) => {
      if (ev.target.closest('[data-pr-act-cerrar]')) {
        this._actAbierta = null;
        this._pintarVisorActividad(caja, datos);
        return;
      }
      const b = ev.target.closest('[data-pr-act]');
      if (!b) return;
      const a = acciones[Number(b.dataset.prAct)];
      const yaAbierta = this._actAbierta && this._actAbierta.key === key && this._actAbierta.id === a.id;
      this._actAbierta = yaAbierta ? null : { key, id: a.id, indice: 0 };
      this._pintarVisorActividad(caja, datos);
      const visor = caja.querySelector('.pr-act-visor');
      if (!yaAbierta && visor) {
        const quieto = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        visor.scrollIntoView({ behavior: quieto ? 'auto' : 'smooth', block: 'nearest' });
      }
    });
    // Si el tablero se volvió a pintar con una actividad abierta (otra
    // sección terminó de cargar), se reabre en la misma foto.
    this._pintarVisorActividad(caja, datos);
  },

  _pintarVisorActividad(caja, { acciones, fotos, urls }) {
    const visor = caja.querySelector('.pr-act-visor');
    if (!visor) return;
    const sel = this._actAbierta;
    const k = sel && sel.key === caja.dataset.prActMes ? acciones.findIndex((a) => a.id === sel.id) : -1;
    caja.querySelectorAll('[data-pr-act]').forEach((b) => {
      b.setAttribute('aria-pressed', Number(b.dataset.prAct) === k ? 'true' : 'false');
    });
    if (this._carruselTablero) {
      this._carruselTablero.destruir();
      this._carruselTablero = null;
    }
    const a = k >= 0 ? acciones[k] : null;
    const lista = a ? ((a.actividad_id && fotos[a.actividad_id]) || []) : [];
    if (!a || !lista.length) {
      visor.classList.add('hidden');
      visor.innerHTML = '';
      return;
    }
    visor.classList.remove('hidden');
    visor.innerHTML = `
      <div class="pr-act-visor-cab">
        <div>
          <strong>${prEscapeHtml(a.descripcion)}</strong>
          <span class="pr-act-meta">${prEscapeHtml(a.plan_nombre)} · ${prFormatFecha(prParseFechaIso(a.fecha_compromiso))}
            · ${lista.length} foto${lista.length === 1 ? '' : 's'}</span>
        </div>
        <button type="button" class="btn-secondary btn-sm" data-pr-act-cerrar>Cerrar las fotos</button>
      </div>
      <div class="pr-act-carrusel"></div>`;
    this._carruselTablero = CarruselFotos.montar(visor.querySelector('.pr-act-carrusel'), {
      fotos: lista.map((f) => ({ id: f.id, url: urls[f.storage_path] || '', descripcion: f.descripcion || '' })),
      titulo: a.descripcion,
      inicio: sel.indice || 0,
      onCambio: (i) => { if (this._actAbierta) this._actAbierta.indice = i; },
    });
  },

  // Lleva a la sección del indicador, más abajo en la página, y marca un
  // momento la fila del mes que se estaba mirando.
  _irASeccion(n, mes) {
    const card = document.querySelector(`[data-ind-ficha="${n}"]`)?.closest('.panel-card');
    if (!card) return;
    const quieto = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    card.scrollIntoView({ behavior: quieto ? 'auto' : 'smooth', block: 'start' });
    const conf = PR_SECCIONES[n];
    const buscar = (id) => {
      const tb = (mes && id) ? document.getElementById(id) : null;
      return tb ? tb.querySelector(`tr[data-mes="${CSS.escape(mes)}"]`) : null;
    };
    const fila = conf ? (buscar(conf.tbody) || buscar(conf.alterno)) : null;
    if (!fila) return;
    fila.classList.remove('pr-fila-resaltada');
    void fila.offsetWidth; // reinicia la animación si se pide dos veces seguidas
    fila.classList.add('pr-fila-resaltada');
    setTimeout(() => fila.classList.remove('pr-fila-resaltada'), 3200);
  },

  async _imprimirTablero() {
    const { actual, anterior, filas } = this._filasTablero();
    // "Elaboró" lo pone el sistema con la sesión, no un campo en blanco:
    // el documento pide la firma de quien lo elabora y así no queda al azar
    // de quién lo escriba a mano después de imprimirlo.
    let elaboro = '';
    try { elaboro = await DB.getMyDisplayName(); } catch { elaboro = ''; }
    // En el papel el origen va igual que en pantalla: si Gerencia lee
    // "4 a 5 días" sin saber que nadie lo midió, lo trata como una medición.
    const celda = (c) => {
      if (!c.texto) return '';
      if (c.fuente === 'medido') return c.texto;
      if (c.fuente === 'dado') return `${c.texto} (${c.etiqueta || 'dado por cumplido'})`;
      if (c.fuente === 'declarado') return `${c.texto} (declarado por Gestión Humana)`;
      return `${c.texto} (${c.fuente === 'estimado' ? 'estimado' : 'reportado'})`;
    };
    const variacionTexto = (f) => {
      if (f.variacion === null) return '';
      if (Math.abs(f.variacion) < 0.05) return 'sin cambio';
      const signo = f.variacion > 0 ? '+' : '−';
      const sufijo = f.unidad === 'días' ? ' días' : ' p.p.';
      return `${f.exacta ? '' : '≈ '}${signo}`
        + `${Math.abs(f.variacion).toFixed(1).replace('.', ',')}${sufijo}`;
    };

    // El consolidado del año va en la MISMA hoja y sale de la misma función
    // que la pantalla: si se armara aparte, el papel y la pantalla podrían
    // terminar con dos porcentajes generales distintos del mismo año.
    const anual = this._filasAnuales();
    const bloqueAnual = anual.general === null
      ? '<p class="pie">Todavía no se puede calcular el cumplimiento general del año: ningún indicador '
        + 'tiene medición.</p>'
      : `
      <p class="general"><strong>${this._pct1(anual.general)}</strong> de cumplimiento general
        &middot; Brecha frente al 100%: ${this._pct1(100 - anual.general)}
        &middot; ${anual.evaluables.length} de ${anual.filas.length} indicadores dentro del promedio</p>
      <table class="tablero">
        <thead><tr><th>Indicador</th><th>Meta</th><th>Resultado del año</th><th>Meses</th><th>Cumplimiento</th></tr></thead>
        <tbody>
          ${anual.filas.map((f) => `<tr>
            <td>${f.n}. ${prEscapeHtml(f.nombre)}</td>
            <td>${prEscapeHtml(f.meta)}</td>
            <td class="n">${f.valor === null
              ? (f.dado ? prEscapeHtml(f.resultadoDado || 'Dado por cumplido') : '')
              : prEscapeHtml(this._formatoValor(this._valorAnual(f, f.valor, 2), f.unidad, 2))
                + (f.todoMedido ? '' : ` (${prEscapeHtml(this._avisoResultado(f))})`)}</td>
            <td class="n">${f.mesesConDato} de ${anual.meses.length}</td>
            <td class="n">${f.metaNum === null
              ? 'Se analiza aparte'
              : (f.cumplMostrado === null ? '' : `${this._pct1(f.cumplMostrado)} · ${f.cumple ? 'Cumple' : 'No cumple'}`)}</td>
          </tr>`).join('')}
        </tbody>
      </table>
      <p class="pie">Promedio simple: (${anual.evaluables.map((f) => this._pct1(f.cumplMostrado).replace('%', '')).join(' + ')})
        &divide; ${anual.evaluables.length} = ${this._pct1(anual.general)}. El porcentaje general no es el
        promedio de los resultados &mdash; los indicadores no comparten unidad ni dirección &mdash; sino el
        promedio de qué tanto le pegó cada uno a su propia meta, topado en 100%. Los que no tienen un número
        por meta, o no tienen ningún mes con dato, quedan por fuera del promedio.${
  this._notasDadas(anual.filas.filter((f) => f.mesesDados || f.mesesDeclarados))
    .map((x) => ` ${prEscapeHtml(x)}`).join('')}</p>`;

    const cuerpo = `
      <h1>Tablero mensual de Gestión Humana</h1>
      <p class="sub">Gerencia General · COMBUSES S.A.</p>
      <table class="campos">
        <tr><td>Mes de corte</td><td>${prEscapeHtml(prEtiquetaMesLarga(actual))}</td></tr>
        <tr><td>Comparado con</td><td>${prEscapeHtml(prEtiquetaMesLarga(anterior))}</td></tr>
        <tr><td>Año corrido</td><td>Enero a ${prEscapeHtml(prEtiquetaMesLarga(actual))} (${anual.meses.length} mes(es))</td></tr>
        <tr><td>Ámbito</td><td>Consolidado</td></tr>
        <tr><td>Elaboró</td><td>${prEscapeHtml(elaboro)}</td></tr>
        <tr><td>Fecha</td><td>${new Date().toLocaleDateString('es-CO')}</td></tr>
      </table>
      <h2>Indicador general de cumplimiento del año</h2>
      ${bloqueAnual}
      <h2>Detalle del mes de corte</h2>
      <table class="tablero">
        <thead><tr><th>Indicador</th><th>Meta</th><th>Anterior</th><th>Actual</th><th>Variación</th></tr></thead>
        <tbody>
          ${filas.map((f) => `<tr>
            <td>${f.n}. ${prEscapeHtml(f.nombre)}</td>
            <td>${prEscapeHtml(f.meta)}</td>
            <td class="n">${prEscapeHtml(celda(f.cAnterior))}</td>
            <td class="n">${prEscapeHtml(celda(f.cActual))}</td>
            <td class="n">${prEscapeHtml(variacionTexto(f))}</td>
          </tr>`).join('')}
        </tbody>
      </table>
      <p class="pie">Las celdas vacías corresponden a indicadores que el ERP todavía no mide; se diligencian
        a mano con datos verificados y no representan resultados reales.</p>`;

    // paginaImprimible() DEVUELVE el html, no abre nada: hay que escribirlo
    // en una ventana. Sin esto el botón armaba la hoja y la botaba.
    const ventana = window.open('', '_blank');
    if (!ventana) {
      alert('El navegador bloqueó la ventana de impresión. Permite las ventanas emergentes de este sitio.');
      return;
    }
    ventana.document.open();
    ventana.document.write(paginaImprimible({
      titulo: `Tablero GH ${actual}`,
      archivo: `tablero-gh-${actual}`,
      estilos: `
        body{font-family:Arial,Helvetica,sans-serif;color:#111;font-size:11pt}
        h1{font-size:15pt;margin:0 0 2px}
        h2{font-size:12pt;margin:16px 0 6px;color:#1f3864}
        .sub{margin:0 0 14px;color:#555;font-size:10pt}
        .general{margin:0 0 8px;font-size:11pt}
        .general strong{font-size:16pt;color:#0f8a4f}
        table{border-collapse:collapse;width:100%}
        .campos{margin-bottom:14px;width:auto}
        .campos td{padding:2px 14px 2px 0;font-size:10pt}
        .campos td:first-child{color:#555}
        .tablero th,.tablero td{border:1px solid #bbb;padding:5px 7px;font-size:10pt;text-align:left}
        .tablero th{background:#1f3864;color:#fff}
        .tablero td.n{text-align:right;white-space:nowrap}
        .pie{margin-top:12px;font-size:9pt;color:#555}
      `,
      cuerpoHtml: cuerpo,
    }));
    ventana.document.close();
  },

  // Indicador 4: seguimiento a contratos de 3 meses. Lo calcula la base
  // (kardex_contratos_indicador_evaluacion) porque el "en plazo" no lo puede
  // decidir el reloj del equipo de quien mira la pantalla.
  async _renderEvaluacionContratos() {
    const tbody = document.getElementById('pr-eval-tbody');
    const msg = document.getElementById('pr-eval-msg');
    if (!tbody || !msg) return;

    let filas;
    try {
      filas = await DB.getIndicadorEvaluacionContratos(12);
      this._evalError = null;
    } catch (err) {
      const texto = String((err && err.message) || err || '');
      // El detalle del 4 en el tablero lo necesita: sin permiso, la lista de
      // contratos llega vacía en vez de fallar, y sin esto diría "no vencía
      // nada". Si está abierto, se repinta con el aviso.
      this._evalError = texto;
      if (this._anualAbierto === 4) this._pintarDetalleAnual();
      // Que falte el permiso no es un error que haya que arreglar, y que
      // falte la tabla tampoco se dice como "fallo": se dice que hacer.
      if (/42501|permiso/i.test(texto)) {
        msg.textContent = 'Tu cuenta no tiene permiso para ver los contratos.';
      } else if (/does not exist|not find|PGRST202|PGRST205/i.test(texto)) {
        msg.textContent = 'Falta correr sql/contratos_evaluacion_interna_2026-11-28.sql en la base de datos.';
      } else {
        msg.textContent = 'No se pudo consultar el indicador de contratos: ' + texto;
      }
      msg.className = 'form-msg error';
      tbody.innerHTML = '';
      return;
    }

    // Igual que el ausentismo: el tablero de Gerencia los relee de aquí.
    this._evalMeses = filas;
    this._renderTableroGerencia();

    // La tabla muestra lo mismo que cuenta el tablero: desde enero de 2027.
    // Lo de antes lo declaró Gestión Humana (PR_DADOS_POR_GH).
    filas = filas.filter((f) => String(f.mes || '').slice(0, 7) >= PR_CONTRATOS_DESDE);
    if (!filas.length) {
      msg.textContent = 'El ERP mide este indicador desde enero de 2027 y todavía no ha vencido ninguna '
        + 'evaluación en ese periodo. De agosto a diciembre de 2026 está dado por cumplido por Gestión '
        + 'Humana, salvo noviembre (11 de 12 a tiempo): ver el tablero de Gerencia. Las evaluaciones salen '
        + 'de los contratos a término fijo registrados en Personal → Alertas: la de prueba, del fin del '
        + 'periodo de prueba, y la de prórroga, de la fecha interna.';
      msg.className = 'form-msg';
      tbody.innerHTML = '';
      document.getElementById('pr-eval-nota').textContent = '';
      return;
    }
    msg.className = 'form-msg hidden';

    const dec = (v, n) => (v === null || v === undefined
      ? '—' : Number(v).toFixed(n).replace('.', ','));

    tbody.innerHTML = filas.slice().reverse().map((f) => {
      const debian = Number(f.debian) || 0;
      const enPlazo = Number(f.en_plazo) || 0;
      const tarde = Number(f.tarde) || 0;
      const vencidos = Number(f.pendientes_vencidos) || 0;
      const porVencer = Number(f.pendientes_por_vencer) || 0;
      const pct = f.pct === null || f.pct === undefined ? null : Number(f.pct);
      // Cuántas de las vencidas de cada clase se hicieron a tiempo. Con la
      // base vieja estas columnas no llegan y la celda queda en raya.
      const parte = (hechas, vencidas) => (vencidas === undefined
        ? '—' : `${Number(hechas) || 0} de ${Number(vencidas) || 0}`);
      // La meta es 100%: cualquier cosa por debajo es incumplimiento.
      const tag = pct === null
        ? '<span class="muted">—</span>'
        : `<span class="tag ${pct >= 100 ? 'activo' : 'pendiente'}">${dec(pct, 1)}%</span>`;
      const mes = String(f.mes || '').slice(0, 7);
      return `
      <tr data-mes="${prEscapeHtml(mes)}">
        <td>${prEscapeHtml(prEtiquetaMesLarga(mes))}${f.mes_en_curso ? ' <span class="muted">(en curso)</span>' : ''}</td>
        <td>${debian}</td>
        <td>${enPlazo}</td>
        <td>${tarde}</td>
        <td>${vencidos + porVencer} <span class="muted">(${vencidos} / ${porVencer})</span></td>
        <td>${parte(f.prueba_en_plazo, f.prueba_vencieron)} <span class="muted">·</span> ${parte(f.prorroga_en_plazo, f.prorroga_vencieron)}</td>
        <td>${tag}</td>
      </tr>`;
    }).join('');

    const curso = filas.find((f) => f.mes_en_curso);
    document.getElementById('pr-eval-nota').textContent =
      'Evaluaciones hechas en plazo ÷ evaluaciones que vencían en el mes. Cada contrato a término fijo '
      + 'tiene dos: la del periodo de prueba (vence el último día de la prueba) y la de la prórroga '
      + '(vence en la fecha interna, 5 días antes del vencimiento si el preaviso se entregó al firmar). '
      + 'Evaluar después cuenta como incumplimiento: pasada la prueba ya no se puede terminar por ella, '
      + 'y pasada la fecha interna no queda tiempo para firmar la prórroga. '
      + 'La de prórroga solo se exige al contrato que TIENE fecha interna. El ERP lo mide desde enero de '
      + '2027; agosto a diciembre de 2026 los declaró Gestión Humana. '
      + (curso && Number(curso.pendientes_por_vencer) > 0
        ? (curso.vencieron !== undefined
          ? `El mes en curso tiene ${curso.pendientes_por_vencer} con plazo por delante: no entran al `
            + 'porcentaje hasta que venzan, ni como cumplidos ni como incumplidos.'
          : `El mes en curso todavía tiene ${curso.pendientes_por_vencer} con plazo por delante, así que su porcentaje va a subir.`)
        : '');
  },

  // Indicador 3: cumplimiento de evaluaciones de desempeño. El denominador
  // no se digita: Gerencia confirmó que se evalúa a todo el mundo todos los
  // meses, así que son los empleados activos, y el plazo es fin de mes.
  async _renderEvaluaciones() {
    const tbody = document.getElementById('pr-ev-tbody');
    const msg = document.getElementById('pr-ev-msg');
    if (!tbody || !msg) return;

    let filas;
    try {
      filas = await DB.getIndicadorEvaluaciones(12);
    } catch (err) {
      const texto = String((err && err.message) || err || '');
      if (/42501|permiso/i.test(texto)) {
        msg.textContent = 'Tu cuenta no tiene permiso para ver las evaluaciones.';
      } else if (/does not exist|not find|PGRST202|PGRST205/i.test(texto)) {
        msg.textContent = 'Falta correr sql/evaluaciones_desempeno_2026-11-29.sql en la base de datos.';
      } else {
        msg.textContent = 'No se pudo consultar el indicador de evaluaciones: ' + texto;
      }
      msg.className = 'form-msg error';
      tbody.innerHTML = '';
      return;
    }

    this._evaluacionesMeses = filas;
    this._renderTableroGerencia();

    if (!filas.length) {
      msg.textContent = 'Todavía no hay empleados activos que deban evaluación.';
      msg.className = 'form-msg';
      tbody.innerHTML = '';
      document.getElementById('pr-ev-nota').textContent = '';
      return;
    }
    msg.className = 'form-msg hidden';

    const dec = (v) => (v === null || v === undefined
      ? '—' : Number(v).toFixed(1).replace('.', ','));

    // Sin reverse: esta función ya devuelve los meses del más viejo al más
    // nuevo, que es el orden en el que se leen los otros paneles. Las demás
    // sí se invierten porque vienen al revés.
    tbody.innerHTML = filas.map((f) => {
      const pct = f.pct === null || f.pct === undefined ? null : Number(f.pct);
      // Con el arreglo de sql/indicadores_solo_lo_vencido_2026-12-22.sql
      // llegan `vencieron` y `antes_del_corte`. Sin él, se pinta como antes.
      const nuevo = f.vencieron !== undefined;
      const antes = nuevo && !!f.antes_del_corte;
      const abierto = nuevo && !antes && pct === null && (Number(f.debian) || 0) > 0;
      let tag;
      if (antes) tag = '<span class="tag anulado-tag">Sin medición</span>';
      else if (abierto) tag = '<span class="tag pendiente">Plazo abierto</span>';
      else if (pct === null) tag = '<span class="muted">—</span>';
      else tag = `<span class="tag ${pct >= 100 ? 'activo' : 'pendiente'}">${dec(pct)}%</span>`;
      const sinEval = Number(f.sin_evaluador) || 0;
      const mes = String(f.mes || '').slice(0, 7);
      return `
      <tr data-mes="${prEscapeHtml(mes)}"${antes ? ' class="fila-apagada"' : ''}>
        <td>${prEscapeHtml(prEtiquetaMesLarga(mes))}${f.mes_en_curso ? ' <span class="muted">(en curso)</span>' : ''}</td>
        <td>${Number(f.debian) || 0}</td>
        <td>${Number(f.en_plazo) || 0}</td>
        <td>${Number(f.tarde) || 0}</td>
        <td>${Number(f.pendientes) || 0}</td>
        <td>${sinEval ? `<span class="tag pendiente">${sinEval}</span>` : '0'}</td>
        <td>${tag}</td>
      </tr>`;
    }).join('');

    const curso = filas.find((f) => f.mes_en_curso);
    const sinEvalCurso = curso ? (Number(curso.sin_evaluador) || 0) : 0;
    document.getElementById('pr-ev-nota').textContent =
      'Evaluaciones completadas en plazo ÷ evaluaciones que vencían en el mes. '
      + 'Se evalúa a todo empleado activo una vez al mes, y el plazo es el último día del mes. '
      + 'Quien tiene varios evaluadores debe una evaluación por cada uno: al Gerente General lo evalúan '
      + 'los líderes de proceso, así que su mes son seis y no una. '
      + '"Sin evaluador asignado" se cuenta aparte porque no es lo mismo que un jefe no evaluó a que no hay jefe que evalúe. '
      + 'La evaluación de período de prueba no entra aquí: esa la mide el indicador 4.'
      + (sinEvalCurso
        ? ` Este mes hay ${sinEvalCurso} evaluaciones que hoy no tienen a quién pedírselas.`
        : '')
      + (curso && Number(curso.pendientes) > 0
        ? (curso.vencieron !== undefined
          // Todas las del mes vencen el mismo día, así que hasta ese día no
          // hay ninguna que juzgar. El avance se dice para que el "Plazo
          // abierto" no se lea como "va bien".
          ? ` El mes en curso no tiene porcentaje todavía: todas sus evaluaciones vencen el último día `
            + 'del mes y hasta entonces ninguna se cuenta, ni como hecha ni como faltante. '
            + `Van ${(Number(curso.en_plazo) || 0) + (Number(curso.tarde) || 0)} de `
            + `${Number(curso.debian) || 0}; las que falten ese día contarán como incumplidas.`
          : ' El mes en curso todavía está dentro del plazo, así que su porcentaje va a cambiar.')
        : '')
      + (filas.some((f) => f.antes_del_corte)
        ? ' Los meses anteriores a diciembre de 2026 no se miden: el módulo de evaluaciones se creó '
          + 'el 29 de noviembre, y antes no había dónde registrarlas.'
        : '');
  },

  // Indicador 5: cumplimiento de planes de mejora. Lo calcula la base
  // (kardex_gh_indicador_planes) sobre las ACCIONES, no sobre los planes: un
  // plan no vence, lo que vence es cada acción.
  async _renderPlanesMejora() {
    const tbody = document.getElementById('pr-plan-tbody');
    const msg = document.getElementById('pr-plan-msg');
    if (!tbody || !msg) return;

    let filas;
    try {
      filas = await DB.getIndicadorPlanes(12);
    } catch (err) {
      const texto = String((err && err.message) || err || '');
      if (/42501|permiso/i.test(texto)) {
        msg.textContent = 'Tu cuenta no tiene permiso para ver los planes de mejora.';
      } else if (/does not exist|not find|PGRST202|PGRST205/i.test(texto)) {
        msg.textContent = 'Falta correr sql/planes_mejora_2026-11-29.sql en la base de datos.';
      } else {
        msg.textContent = 'No se pudo consultar el indicador de planes: ' + texto;
      }
      msg.className = 'form-msg error';
      tbody.innerHTML = '';
      return;
    }

    this._planesMeses = filas;
    this._renderTableroGerencia();

    if (!filas.length) {
      msg.textContent = 'Todavía no hay acciones de planes de mejora con fecha de compromiso. '
        + 'Se registran en Personal → Planes de mejora, y desde ahí empieza a medirse.';
      msg.className = 'form-msg';
      tbody.innerHTML = '';
      document.getElementById('pr-plan-nota').textContent = '';
      return;
    }
    msg.className = 'form-msg hidden';

    const dec = (v) => (v === null || v === undefined
      ? '—' : Number(v).toFixed(1).replace('.', ','));

    tbody.innerHTML = filas.slice().reverse().map((f) => {
      const pct = f.pct === null || f.pct === undefined ? null : Number(f.pct);
      const tag = pct === null
        ? '<span class="muted">—</span>'
        : `<span class="tag ${pct >= 90 ? 'activo' : 'pendiente'}">${dec(pct)}%</span>`;
      const vencidas = Number(f.pendientes_vencidas) || 0;
      const porVencer = Number(f.pendientes_por_vencer) || 0;
      const repro = Number(f.reprogramadas_hacia_el_mes) || 0;
      const mes = String(f.mes || '').slice(0, 7);
      return `
      <tr data-mes="${prEscapeHtml(mes)}">
        <td>${prEscapeHtml(prEtiquetaMesLarga(mes))}${f.mes_en_curso ? ' <span class="muted">(en curso)</span>' : ''}
          ${repro ? `<br><span class="muted">${repro} reprogramada${repro === 1 ? '' : 's'}</span>` : ''}</td>
        <td>${Number(f.debian) || 0}</td>
        <td>${Number(f.cumplidas_en_plazo) || 0}</td>
        <td>${Number(f.cumplidas_tarde) || 0}</td>
        <td>${Number(f.cumplidas_sin_evidencia) || 0}</td>
        <td>${Number(f.no_cumplidas) || 0}</td>
        <td>${vencidas + porVencer} <span class="muted">(${vencidas} / ${porVencer})</span></td>
        <td>${tag}</td>
      </tr>`;
    }).join('');

    const curso = filas.find((f) => f.mes_en_curso);
    document.getElementById('pr-plan-nota').textContent =
      'Acciones que vencían en el mes cerradas en plazo y con evidencia ÷ acciones que vencían en el mes. '
      + 'Cerrar tarde y cerrar sin evidencia salen en columnas aparte porque las dos cosas cuentan como incumplimiento, '
      + 'pero no son el mismo problema: una es de tiempo y la otra de soporte. '
      + 'Las reprogramadas se cuentan debajo del mes: mover la fecha saca la acción del mes en que vencía, '
      + 'y sin esa cuenta un 100% conseguido corriendo plazos se leería igual que uno limpio.'
      + (curso && Number(curso.pendientes_por_vencer) > 0
        ? (curso.vencieron !== undefined
          ? ` El mes en curso tiene ${curso.pendientes_por_vencer} con plazo por delante: no entran al `
            + 'porcentaje hasta que venzan, ni como cumplidas ni como incumplidas.'
          : ` El mes en curso todavía tiene ${curso.pendientes_por_vencer} con plazo por delante, así que su porcentaje va a cambiar.`)
        : '');
  },

  // Indicador 6: tiempo de cobertura de vacantes. El reloj lo llevan las dos
  // fechas de kardex_vacantes (aprobación de la requisición e ingreso
  // efectivo); aquí solo se pinta. Va separado en los tres ámbitos que pide
  // el documento, y con las vacantes abiertas al lado, porque un promedio
  // bajo puede convivir con una vacante que lleva tres meses sin cubrirse:
  // esa todavía no entró a ningún promedio.
  async _renderCoberturaVacantes() {
    const tbody = document.getElementById('pr-vac-tbody');
    const msg = document.getElementById('pr-vac-msg');
    if (!tbody || !msg) return;

    let filas = [];
    let abiertas = [];
    try {
      [filas, abiertas] = await Promise.all([
        DB.getIndicadorCoberturaVacantes(12),
        DB.getVacantes(12, false),
      ]);
    } catch (err) {
      const texto = String((err && err.message) || err || '');
      if (/42501|permiso/i.test(texto)) {
        msg.textContent = 'Tu cuenta no tiene permiso para ver las vacantes.';
      } else if (/does not exist|not find|PGRST202|PGRST205/i.test(texto)) {
        msg.textContent = 'Falta correr sql/vacantes_cobertura_2026-11-29.sql en la base de datos.';
      } else {
        msg.textContent = 'No se pudo consultar el indicador de vacantes: ' + texto;
      }
      msg.className = 'form-msg error';
      tbody.innerHTML = '';
      return;
    }

    // El tablero de Gerencia relee de aquí, igual que el ausentismo y los
    // contratos: cada consulta rellena lo suyo cuando llega.
    this._coberturaMeses = filas;
    this._renderTableroGerencia();

    const AMBITOS = ['conductores', 'operativos', 'administrativos'];
    const porMes = new Map();
    filas.forEach((f) => {
      const k = String(f.mes || '').slice(0, 7);
      if (!porMes.has(k)) porMes.set(k, { mes: k, enCurso: !!f.mes_en_curso });
      porMes.get(k)[f.ambito] = f;
    });

    const dec = (v) => (v === null || v === undefined
      ? '—' : Number(v).toFixed(1).replace('.', ','));
    const celda = (f) => (f
      ? `${dec(f.promedio)} <span class="muted">(${Number(f.cubiertas) || 0})</span>`
      : '<span class="muted">—</span>');

    // Orden cronológico: la función devuelve del mes más reciente hacia
    // atrás, igual que el indicador 4.
    const meses = [...porMes.values()].reverse();

    tbody.innerHTML = meses.map((m) => {
      const total = m.total;
      const prom = total && total.promedio !== null && total.promedio !== undefined
        ? Number(total.promedio) : null;
      const tag = prom === null
        ? '<span class="muted">—</span>'
        : `<span class="tag ${prom <= 15 ? 'activo' : 'pendiente'}">${dec(prom)} días</span>`;
      return `
      <tr data-mes="${prEscapeHtml(String(m.mes || '').slice(0, 7))}">
        <td>${prEscapeHtml(prEtiquetaMesLarga(m.mes))}${m.enCurso ? ' <span class="muted">(en curso)</span>' : ''}</td>
        ${AMBITOS.map((a) => `<td>${celda(m[a])}</td>`).join('')}
        <td>${tag} <span class="muted">(${total ? (Number(total.cubiertas) || 0) : 0})</span></td>
      </tr>`;
    }).join('');

    // Las vacantes abiertas y su antigüedad, que es lo que el documento pide
    // reportar para que el promedio no oculte demoras.
    const notaAbiertas = document.getElementById('pr-vac-abiertas');
    if (notaAbiertas) {
      if (!abiertas.length) {
        notaAbiertas.textContent = 'No hay vacantes abiertas sin cubrir.';
      } else {
        const ordenadas = abiertas.slice()
          .sort((a, b) => (Number(b.dias) || 0) - (Number(a.dias) || 0));
        const detalle = ordenadas.slice(0, 5).map((v) => {
          const d = Number(v.dias) || 0;
          return `${prEscapeHtml(v.cargo || 'Sin cargo')} (${d} ${d === 1 ? 'día' : 'días'})`;
        }).join(' · ');
        const resto = ordenadas.length > 5 ? ` y ${ordenadas.length - 5} más` : '';
        notaAbiertas.innerHTML = `<strong>${ordenadas.length} `
          + `${ordenadas.length === 1 ? 'vacante abierta' : 'vacantes abiertas'} sin cubrir:</strong> `
          + detalle + resto + '. Ninguna entra al promedio hasta que se cubra.';
      }
    }

    const nota = document.getElementById('pr-vac-nota');
    if (!meses.length) {
      msg.textContent = 'Todavía no hay vacantes cubiertas registradas. '
        + 'Se registran en Aspirantes → Vacantes autorizadas: la fecha de aprobación de la '
        + 'requisición cuando se autoriza, y la de ingreso cuando entra la persona. '
        + 'Mientras tanto el tablero muestra los días que Gestión Humana reportó a mano y, en los meses '
        + 'sin reporte desde agosto de 2026, la regla de Gestión Humana: cada contratación que pasa la '
        + 'prueba es una vacante cubierta a tiempo (la tabla de abajo).';
      msg.className = 'form-msg';
      if (nota) nota.textContent = '';
      return;
    }
    msg.className = 'form-msg hidden';

    if (nota) {
      nota.textContent = 'Suma de días calendario entre la aprobación de la requisición y el '
        + 'ingreso efectivo ÷ vacantes cubiertas en el mes. Entre paréntesis, cuántas vacantes '
        + 'hay detrás de cada promedio: un mes con una sola vacante no es un promedio, es esa '
        + 'vacante. Solo cuenta lo que esté registrado aquí — una vacante que se cubra sin '
        + 'registrarse no aparece ni en el promedio ni entre las demoras. Las anuladas (se cayó '
        + 'la requisición, se cubrió con un traslado interno) no entran.';
    }
  },

  // Indicador 6 con la regla de la prueba: una fila por mes desde que rige
  // (PR_DADOS_POR_GH.vacantes), en orden cronológico. Sale de las fechas de
  // ingreso y salida que ya están en memoria, así que no espera consultas.
  _renderVacantesRegla() {
    const tbody = document.getElementById('pr-vac-regla-tbody');
    const nota = document.getElementById('pr-vac-regla-nota');
    if (!tbody || !this._meses12) return;
    const hoy = new Date();
    const mesEnCurso = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
    const fecha = (d) => d.toLocaleDateString('es-CO', { day: 'numeric', month: 'long' });
    const meses = [...this._meses12].reverse()
      .map((k) => ({ k, v: this._reglaVacantes(k) }))
      .filter((x) => x.v);
    if (!meses.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="muted">La regla rige desde agosto de 2026.</td></tr>';
      if (nota) nota.textContent = '';
      return;
    }
    tbody.innerHTML = meses.map(({ k, v }) => `
      <tr data-mes="${prEscapeHtml(k)}">
        <td data-label="Mes">${prEscapeHtml(prEtiquetaMesLarga(k))}${k === mesEnCurso ? ' <span class="muted">(en curso)</span>' : ''}</td>
        <td data-label="Entraron">${v.ingresos}</td>
        <td data-label="Pasaron la prueba">${v.pasaron
          ? `<span class="tag activo">${v.pasaron}</span>`
          : '<span class="muted">0</span>'}</td>
        <td data-label="Se fueron en la prueba">${v.seFueron || '<span class="muted">0</span>'}</td>
        <td data-label="Todavía en prueba">${v.enPrueba
          ? `${v.enPrueba} <span class="muted">(hasta el ${fecha(v.ultimoFin)})</span>`
          : '<span class="muted">0</span>'}</td>
      </tr>`).join('');
    if (nota) {
      nota.textContent = `Gestión Humana cuenta cada contratación que pasa los ${PR_DIAS_COHORTE} días del periodo `
        + 'de prueba, contando el de ingreso, como una vacante cubierta a tiempo; la que se va durante la '
        + 'prueba no cubre la vacante. El ERP cuenta a las personas con la fecha de ingreso del perfil '
        + 'sociodemográfico, la misma de los indicadores 1, 7, 9 y 10, así que quien no tiene esa fecha no '
        + 'aparece. Que fueran a tiempo lo declara Gestión Humana: nadie registra la fecha de aprobación de '
        + 'la vacante, y por eso no hay número de días. En el tablero mandan, cuando los hay, los días '
        + 'medidos arriba y los que Gestión Humana reporte a mano.';
    }
  },

  // Tramos de antigüedad al momento de salir. El orden es el de los
  // tramos, no por magnitud (ver prRenderTramos).
  // Indicador 7: capacitación de ingreso.
  //
  // El panel no deja registrar nada: para eso está la pantalla Capacitación
  // de ingreso, donde se ve a quién le falta por nombre. Acá solo va la
  // Indicador 8. Sube la frecuencia al tablero; la tabla de acá muestra
  // además la severidad, porque las dos juntas son las que cuentan la
  // historia: la frecuencia dice a cuánta gente le pasó y la severidad cuánto
  // costó. Ver sql/accidentalidad_2026-12-21.sql y js/views/accidentalidad.js.
  async _renderAccidentalidad() {
    const tbody = document.getElementById('pr-acc-tbody');
    const msg = document.getElementById('pr-acc-msg');
    if (!tbody || !msg) return;

    let filas;
    try {
      filas = await DB.getIndicadorAccidentalidad(12);
    } catch (err) {
      const texto = String((err && err.message) || err || '');
      if (/42501|permiso/i.test(texto)) {
        msg.textContent = 'Tu cuenta no tiene permiso para ver la accidentalidad.';
      } else if (/does not exist|not find|PGRST202|PGRST205/i.test(texto)) {
        msg.textContent = 'Falta correr sql/accidentalidad_2026-12-21.sql en la base de datos.';
      } else {
        msg.textContent = 'No se pudo consultar la accidentalidad: ' + texto;
      }
      msg.className = 'form-msg error';
      return;
    }

    this._accidentalidadMeses = filas || [];
    this._renderTableroGerencia();
    msg.className = 'form-msg hidden';

    const dec = (v, n) => (v === null || v === undefined
      ? '—' : Number(v).toFixed(n).replace('.', ','));

    const conDatos = (filas || []).filter((f) => f.accidentes > 0 || f.dias_perdidos > 0);
    if (!conDatos.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="muted">Todavía no hay accidentes '
        + 'registrados, así que este indicador no entra al porcentaje general: contarlo en cero '
        + 'diría que no hubo accidentes, que no es lo mismo que no haberlos cargado. '
        + 'Se registran en Personal → Accidentalidad laboral.</td></tr>';
      return;
    }

    tbody.innerHTML = [...filas].reverse().map((f) => {
      // Un mes con días pero sin accidentes no es un error: son los días de
      // una incapacidad que empezó antes. Sin decirlo, el lector busca el
      // accidente que falta.
      const arrastre = f.accidentes === 0 && f.dias_perdidos > 0
        ? ' <span class="muted">(de un accidente anterior)</span>' : '';
      // Un mes anterior al primer accidente cargado no dice "no hubo": dice
      // que nadie estaba registrando. Mostrar 0,00% ahi seria afirmar algo
      // que no se sabe, y encima el tablero lo tomaria como meta cumplida.
      const indices = f.sin_registro
        ? '<span class="muted">sin registro todavía</span>'
        : `${dec(f.frecuencia, 2)}% <span class="muted">/ ${dec(f.severidad, 2)}%</span>`;
      return `<tr data-mes="${prEscapeHtml(String(f.mes || '').slice(0, 7))}"${f.sin_registro ? ' class="fila-apagada"' : ''}>
        <td>${prEscapeHtml(prEtiquetaMesLarga(f.mes))}${f.parcial ? ' <span class="muted">(en curso)</span>' : ''}</td>
        <td>${f.sin_registro ? '<span class="muted">—</span>' : f.accidentes}</td>
        <td>${f.mortales ? `<span class="tag pendiente">${f.mortales}</span>` : '<span class="muted">0</span>'}</td>
        <td>${f.sin_registro ? '<span class="muted">—</span>' : `${f.dias_perdidos}${arrastre}`}</td>
        <td>${dec(f.planta, 1)}</td>
        <td>${indices}</td>
      </tr>`;
    }).join('');

    const sinReg = (filas || []).filter((f) => f.sin_registro).length;
    document.getElementById('pr-acc-nota').textContent =
      (sinReg
        ? `${sinReg === 1 ? 'Un mes aparece' : `${sinReg} meses aparecen`} como «sin registro todavía»: `
          + 'son anteriores al primer accidente cargado. No se puede afirmar que no hubo accidentes, '
          + 'así que esos meses quedan fuera del indicador en vez de contarse como meta cumplida. '
        : '')
      + 'Frecuencia = accidentes del mes ÷ planta promedio × 100. Severidad = (días perdidos + días '
      + 'cargados) ÷ planta promedio × 100. Al tablero sube la frecuencia. Los días de incapacidad '
      + 'se reparten día a día desde la fecha del accidente, así que le suman a los meses '
      + 'siguientes; los días cargados (muerte o pérdida de capacidad) se imputan al mes del '
      + 'accidente.';
  },

  // serie, igual que en los demás indicadores del tablero.
  async _renderCapacitacion() {
    const tbody = document.getElementById('pr-cap-tbody');
    const msg = document.getElementById('pr-cap-msg');
    if (!tbody || !msg) return;

    let filas;
    let cobertura = null;
    try {
      [filas, cobertura] = await Promise.all([
        DB.getIndicadorCapacitacion(12),
        DB.getCapacitacionSinFecha().catch(() => null),
      ]);
    } catch (err) {
      const texto = String((err && err.message) || err || '');
      msg.textContent = /does not exist|not find|PGRST202|PGRST205/i.test(texto)
        ? 'Falta correr sql/capacitacion_ingreso_2026-12-02.sql en la base de datos.'
        : 'No se pudo consultar la capacitación: ' + texto;
      msg.className = 'form-msg error';
      return;
    }

    this._capacitacionMeses = filas || [];
    this._renderTableroGerencia();
    msg.className = 'form-msg hidden';

    const dec = (v, n) => (v === null || v === undefined
      ? '—' : Number(v).toFixed(n).replace('.', ','));

    tbody.innerHTML = (filas || []).length
      ? [...filas].reverse().map((f) => {
        const pct = f.pct === null || f.pct === undefined ? null : Number(f.pct);
        const ok = pct !== null && pct >= 95;
        return `<tr data-mes="${prEscapeHtml(String(f.mes || '').slice(0, 7))}">
          <td>${prEscapeHtml(prEtiquetaMesLarga(f.mes))}${f.mes_en_curso ? ' <span class="muted">(en curso)</span>' : ''}</td>
          <td>${f.ingresaron}</td>
          <td>${f.capacitados}</td>
          <td>${f.pendientes}</td>
          <td>${dec(f.dias_promedio, 1)}${
            Number(f.dias_base) && Number(f.dias_base) < Number(f.capacitados)
              ? ` <span class="muted" style="font-size:0.78rem">(de ${f.dias_base})</span>` : ''}</td>
          <td>${pct === null ? '<span class="muted">—</span>'
            : `<span class="tag ${ok ? 'activo' : 'pendiente'}">${dec(pct, 2)}%</span>`}</td>
        </tr>`;
      }).join('')
      : '<tr><td colspan="6" class="muted">Todavía no hay ingresos en el período.</td></tr>';

    const bloque = (filas || []).reduce((s, f) => s + (Number(f.en_bloque) || 0), 0);
    const hechos = (filas || []).reduce((s, f) => s + (Number(f.capacitados) || 0), 0);

    const sin = Number(cobertura?.activos_sin_fecha) || 0;
    const act = Number(cobertura?.activos) || 0;
    const cob = document.getElementById('pr-cap-cobertura');
    if (cob && sin > 0 && act > 0) {
      cob.textContent = `${sin} de ${act} activos (${Math.round((sin / act) * 100)}%) no tienen fecha de `
        + 'ingreso: no caen en ningún mes, así que no entran en este indicador ni lo bajan.';
      cob.classList.remove('hidden');
    }

    document.getElementById('pr-cap-nota').textContent =
      'Ingresos del mes que recibieron la inducción ÷ ingresos del mes. El denominador no se digita: '
      + 'sale de la fecha de ingreso del perfil sociodemográfico, la misma del indicador 1. '
      + 'El mes se cuenta por la fecha de INGRESO, no por la de la capacitación, así que el porcentaje '
      + 'de un mes puede subir después si se registra una inducción que se dio tarde. '
      + 'La inducción la recibe toda persona que ingresa: lo que cuenta este indicador es si quedó '
      + 'la constancia. A quién le falta, por nombre, está en la pantalla Capacitación de ingreso.'
      // Si parte de los capacitados vienen del cargue en bloque, el promedio de
      // días no está calculado sobre todos: decirlo acá evita que el número se
      // cite en un comité como si lo estuviera.
      + (bloque > 0
        ? ` De los ${hechos} capacitados, ${bloque} se registraron en bloque a partir del programa `
          + 'de inducción: ahí la fecha es la de ingreso, no la de la planilla, así que esas '
          + 'personas no entran en el promedio de días. El paréntesis dice sobre cuántas se calculó.'
        : '')
      + (() => {
        // Quien entró hoy no puede estar atrasado: la inducción vence el día
        // de ingreso y la constancia la crea el sistema a la 1 a. m.
        const hoy = (filas || []).find((f) => f.mes_en_curso);
        const k = hoy ? Number(hoy.por_vencer) || 0 : 0;
        return k > 0
          ? ` ${k === 1 ? 'Una persona ingresó' : `${k} personas ingresaron`} hoy: la inducción vence el `
            + 'día de ingreso, así que se cuentan desde mañana, cuando el sistema ya les haya creado la '
            + 'constancia (lo hace a la 1 a. m.).'
          : '';
      })();
  },

  _tramosAntiguedad(egresos) {
    const tramos = [
      { label: 'Menos de 1 mes', count: 0, test: (d) => d < 30 },
      { label: 'De 1 a 3 meses', count: 0, test: (d) => d < 90 },
      { label: 'De 3 a 6 meses', count: 0, test: (d) => d < 180 },
      { label: 'De 6 a 12 meses', count: 0, test: (d) => d < 365 },
      { label: 'Más de 1 año', count: 0, test: () => true },
    ];
    const sinDato = { label: 'Sin fecha de ingreso', count: 0 };
    egresos.forEach((e) => {
      if (!e.fechaIngreso) { sinDato.count++; return; }
      const dias = Math.floor((e.fecha - e.fechaIngreso) / 86400000);
      // Una salida anterior al ingreso es un dato inconsistente: no se
      // fuerza al tramo más corto, se reporta aparte como dato faltante.
      if (dias < 0) { sinDato.count++; return; }
      tramos.find((t) => t.test(dias)).count++;
    });
    return sinDato.count ? [...tramos, sinDato] : tramos;
  },

  // Une las dos series (entraron / salieron) sobre la misma etiqueta, para
  // poder compararlas fila por fila.
  _comparadas(ingresos, egresos, getKey) {
    const mapa = new Map();
    const sumar = (items, campo) => {
      prDistribucion(items, getKey).forEach(({ label, count }) => {
        if (!mapa.has(label)) mapa.set(label, { label, ingresos: 0, egresos: 0 });
        mapa.get(label)[campo] = count;
      });
    };
    sumar(ingresos, 'ingresos');
    sumar(egresos, 'egresos');
    return [...mapa.values()].sort((a, b) => (b.ingresos + b.egresos) - (a.ingresos + a.egresos));
  },

  _renderPeriodo() {
    const key = document.getElementById('pr-mes-select').value;
    const claves = key === 'todos' ? this._meses12 : [key];

    const ingresos = claves
      .flatMap((k) => this._porMesIngresos.get(k) || [])
      .sort((a, b) => a.fecha - b.fecha);
    const egresos = claves
      .flatMap((k) => this._porMesEgresos.get(k) || [])
      .sort((a, b) => a.fecha - b.fecha);

    prRenderRankeadas('pr-bars-motivos', prDistribucion(egresos, (e) => e.motivo));
    prRenderTramos('pr-bars-antiguedad', this._tramosAntiguedad(egresos));
    prRenderComparadas('pr-bars-area', this._comparadas(ingresos, egresos, (p) => p.area));
    prRenderComparadas('pr-bars-cargo', this._comparadas(ingresos, egresos, (p) => p.cargo));

    document.getElementById('pr-contador-ingresos').textContent = `${ingresos.length} ingreso(s)`;
    document.getElementById('pr-contador-egresos').textContent = `${egresos.length} egreso(s)`;
    document.getElementById('pr-detalle-resumen').textContent = `${ingresos.length} ingreso(s) · ${egresos.length} egreso(s)`;
    prRenderTablaPersonas('pr-tabla-ingresos', ingresos, 'ingreso');
    prRenderTablaPersonas('pr-tabla-egresos', egresos, 'egreso');
  },
};

Router.register('personal-rotacion', PersonalRotacion);

// El Tablero de Gerencia delega en el mismo objeto en vez de duplicarlo: no
// es otro módulo, es otra lectura de los mismos datos. Vuelve a cargar el
// maestro en cada entrada, igual que Rotación, porque entre una visita y
// otra alguien pudo entrar o salir y un tablero con datos viejos es peor
// que uno que tarda medio segundo más.
Router.register('tablero-gerencia', {
  title: 'Tablero de Gerencia',

  async onEnter() {
    await PersonalRotacion._load();
    PersonalRotacion._renderTablero();
  },
});

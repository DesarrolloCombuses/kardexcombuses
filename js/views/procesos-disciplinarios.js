// Procesos disciplinarios: citación a descargos → diligencia de descargos →
// decisión. Reemplaza al programa aparte "Procesos Disciplinarios", que vivía
// en el mismo Supabase pero guardaba el proceso entero en una columna jsonb y
// sacaba los empleados de un Google Sheet publicado.
//
// Los documentos los arma js/documentos-disciplinarios.js (window.PD_DOCS),
// portado literal de ese programa: el texto es jurídico y ya se usó en
// procesos reales. Acá solo cambia de dónde salen los datos.
//
// Ver sql/procesos_disciplinarios_2026-10-01.sql.

const PD_ESTADOS = {
  citacion: { label: 'Citación a descargos', tag: 'pendiente' },
  descargos: { label: 'Descargos rendidos', tag: 'pendiente' },
  decision: { label: 'Con decisión', tag: 'completo' },
  finalizado: { label: 'Finalizado', tag: 'completo' },
  cancelado: { label: 'Cancelado', tag: 'descartado' },
};

// Un proceso sin estado es una citación: es el estado con el que nace (ver
// _submit) y es como lo pinta el listado desde siempre. Se dice en un solo
// sitio para que las pestañas y la etiqueta no puedan discrepar.
const pdEstadoDe = (p) => (p && p.estado) || 'citacion';

// Las pestañas del listado.
//
// Casi todo lo que hay en el módulo son citaciones, así que una sola lista
// era una pared donde prácticamente todas las filas decían lo mismo: lo que
// falta por atender no se distinguía de lo que ya se resolvió.
//
// «Procesos» se define por exclusión y no enumerando estados a propósito: si
// mañana aparece un estado nuevo, cae ahí y se ve. Enumerando, se quedaría
// fuera de las dos pestañas y desaparecería de la pantalla sin que nada lo
// dijera.
const PD_PESTANAS = {
  citacion: {
    label: 'Citaciones',
    unidad: 'citación(es)',
    incluye: (p) => pdEstadoDe(p) === 'citacion',
    // En esta pestaña todo tiene el mismo estado: no hay nada que elegir.
    estados: [],
  },
  proceso: {
    label: 'Procesos',
    unidad: 'proceso(s)',
    incluye: (p) => pdEstadoDe(p) !== 'citacion',
    estados: ['descargos', 'decision', 'finalizado', 'cancelado'],
  },
  todos: {
    label: 'Todos',
    unidad: 'registro(s)',
    incluye: () => true,
    estados: ['citacion', 'descargos', 'decision', 'finalizado', 'cancelado'],
  },
};

// El tipo de novedad del informe se guarda como «N. texto de la falta» (ver
// disFaltaTexto en js/views/informes-disciplinarios.js). Para traer la falta
// al proceso hace falta el número, no la frase: se saca de ahí y se
// comprueba contra el catálogo -- un número que el catálogo no tiene vendría
// de un informe viejo, de cuando el campo era texto libre.
function pdFaltaDeTipoNovedad(texto) {
  const m = /^\s*(\d{1,3})\s*\./.exec(String(texto || ''));
  if (!m) return null;
  const n = Number(m[1]);
  return (window.CATALOGO_FALTAS || []).some((f) => f.n === n) ? n : null;
}

const PD_DECISIONES = [
  { valor: 'invitacion', label: 'Invitación al mejoramiento' },
  { valor: 'llamado', label: 'Llamado de atención escrito' },
  { valor: 'suspension', label: 'Suspensión disciplinaria' },
  { valor: 'terminacion', label: 'Terminación del contrato por justa causa' },
];

// Datos fijos del membrete. En el programa viejo vivían en una tabla de
// configuración editable; acá son constantes porque en año y medio de uso
// nunca cambiaron, y quien firma sí se resuelve en vivo (ver _firmante).
const PD_EMPRESA = 'COMPAÑÍA METROPOLITANA DE BUSES S.A. (COMBUSES S.A.)';
const PD_CIUDAD = 'Medellín';
const PD_CARGO_FIRMA = 'Coordinación de Procesos Disciplinarios';

function pdFecha(iso) {
  if (!iso) return '—';
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return '—';
  return new Date(y, m - 1, d).toLocaleDateString('es-CO');
}

function pdHora(v) {
  return v ? String(v).slice(0, 5) : '';
}

function pdEsc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function pdMensajeError(err) {
  const texto = err?.message || '';
  if (/row-level security|violates row/i.test(texto)) {
    return 'Tu cuenta no tiene permiso para esta acción en Procesos disciplinarios. Pídele a Gestión Humana que te lo habilite en Usuarios.';
  }
  return texto || 'Error desconocido.';
}

/* ---- La escala del Art. 108 del RIT -------------------------------------
   El catálogo escribe la escala en palabras ("Llamado de atención por
   escrito", "Suspensión de 8 días", "Falta grave y justa causa..."). Para
   poder contrastarla con la decisión que eligió Gestión Humana hay que
   traducirla a los mismos valores que guarda tipo_decision.
-------------------------------------------------------------------------- */

// De menos a más grave. Sirve para decir si la sanción elegida se pasa o se
// queda corta frente a lo que prevé el reglamento.
const PD_GRAVEDAD = { invitacion: 0, llamado: 1, suspension: 2, terminacion: 3 };

function pdNorm(v) {
  return String(v ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function pdDecisionDeEscala(texto) {
  const t = pdNorm(texto).trim();
  if (!t) return null;
  if (t.includes('justa causa') || t.includes('falta grave')) return { tipo: 'terminacion', dias: null };
  if (t.includes('suspension')) {
    const m = t.match(/(\d+)/);
    return { tipo: 'suspension', dias: m ? Number(m[1]) : null };
  }
  if (t.includes('llamado')) return { tipo: 'llamado', dias: null };
  return null;
}

// Las preguntas con que se abre y se cierra una diligencia de descargos.
//
// No son del RIT: son la practica de Gestion Humana, leida de los 298
// cuestionarios ya escritos. Se ofrecen de un clic porque son las mismas
// siempre y escribirlas a mano cada vez es como se terminan omitiendo --
// y la que de verdad importa es la ultima: sin preguntarle si quiere
// agregar algo, el acta no muestra que se le dio la ultima palabra.
const PD_PREGUNTAS_APERTURA = [
  'Manifieste sus generales de ley: nombre completo, numero de cedula, edad, cargo que desempena y antiguedad en la empresa.',
  '¿Conoce el motivo por el cual fue citado a esta diligencia de descargos?',
  'Manifieste de manera libre y espontanea su version sobre los hechos por los cuales fue citado.',
];

const PD_PREGUNTAS_CIERRE = [
  '¿Tiene pruebas que aportar para su defensa? Indique cuales y como las allega.',
  '¿Desea agregar algo mas a la presente diligencia?',
];

// Intenta partir un acta de texto libre en preguntas y respuestas.
//
// Los 298 cuestionarios viejos usan cuatro convenciones distintas: 137
// marcan la respuesta con "R/", 93 escriben "RESPUESTA", 43 "PREGUNTA" y
// 103 no marcan nada. Por eso esto NO se corre solo sobre la base: parte el
// texto, lo muestra, y se guarda unicamente si quien lo lee lo aprueba. Una
// respuesta debajo de la pregunta equivocada en un acta firmada es peor que
// el texto corrido que ya esta.
//
// Devuelve null cuando no reconoce al menos dos preguntas: con una sola no
// hay nada que partir y vale mas dejar el texto quieto.
function pdPartirActa(texto) {
  const lineas = String(texto || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lineas.length) return null;
  const esRespuesta = (l) => /^(r\s*\/|r\s*:|rta\.?\s*:?|respuesta\s*:?)/i.test(l);
  const esPregunta = (l) => /^(pregunta\s*(n[°o]?\s*)?\d*\s*[:.\-)]?|p\s*\/|p\s*:)/i.test(l)
    || /^\d+\s*[.)\-]\s*[¿\w]/.test(l)
    || /\?\s*$/.test(l);
  const limpiar = (l) => l
    .replace(/^(pregunta\s*(n[°o]?\s*)?\d*\s*[:.\-)]?|p\s*\/|p\s*:)\s*/i, '')
    .replace(/^(r\s*\/|r\s*:|rta\.?\s*:?|respuesta\s*:?)\s*/i, '')
    // El numero de la pregunta se quita: el acta las vuelve a numerar y
    // si no, imprime "PREGUNTA 1: 1. ¿Donde estaba?".
    .replace(/^\d+\s*[.)\-]\s*/, '')
    .trim();
  const filas = [];
  let suelto = [];
  lineas.forEach((l) => {
    if (esRespuesta(l)) {
      const txt = limpiar(l);
      if (filas.length) {
        filas[filas.length - 1].respuesta = [filas[filas.length - 1].respuesta, txt].filter(Boolean).join(' ');
      } else if (txt) {
        filas.push({ pregunta: '(sin pregunta en el texto original)', respuesta: txt });
      }
      return;
    }
    if (esPregunta(l)) {
      filas.push({ pregunta: limpiar(l), respuesta: '' });
      return;
    }
    // Linea sin marca: es la continuacion de la ultima respuesta si ya hay
    // una pregunta abierta, y si no, texto de encabezado que se guarda
    // aparte para no perderlo.
    if (filas.length) {
      const u = filas[filas.length - 1];
      u.respuesta = [u.respuesta, l].filter(Boolean).join(' ');
    } else {
      suelto.push(l);
    }
  });
  const conPregunta = filas.filter((f) => f.pregunta && !/^\(sin pregunta/.test(f.pregunta));
  if (conPregunta.length < 2) return null;
  return { filas, suelto: suelto.join(' ') };
}

// Número de la falta dentro del Art. 108. `falta` se guarda como texto
// ("12. No reportar las novedades…") porque así venía del programa anterior.
function pdNumeroFalta(texto) {
  const t = String(texto ?? '').trim();
  if (!t) return null;
  const m = t.match(/^(\d+)\s*[.\-)]/);
  if (m) return Number(m[1]);
  const porTexto = (window.CATALOGO_FALTAS || []).find((f) => pdNorm(f.d) === pdNorm(t));
  return porTexto ? porTexto.n : null;
}

// TODAS las faltas de un proceso, como numeros.
//
// Son dos sitios, y hay que mirar los dos: la columna `falta` (la principal,
// y la unica que traen los 471 procesos importados) y la tabla
// kardex_procesos_disc_faltas, donde van las demas desde que la ficha
// permite poner varias.
//
// Si esto mirara solo la columna, una falta registrada como secundaria no
// contaria como antecedente y la escala del Art. 108 se quedaria corta sin
// avisar: primera vez donde iba tercera.
function pdFaltasDe(x) {
  const nums = new Set();
  const principal = pdNumeroFalta(x.falta);
  if (principal) nums.add(principal);
  (x.faltas || []).forEach((f) => {
    const n = Number(f && f.falta_num !== undefined ? f.falta_num : f);
    if (Number.isFinite(n) && n > 0) nums.add(n);
  });
  return nums;
}

// La escala que le aplica a ESTE proceso.
//
// Se prefiere la copia que se guardó al crearlo (sancion_primera..cuarta):
// es la que estaba vigente ese día, y el RIT puede cambiar. Solo si no hay
// copia -- los 443 procesos importados no la traen -- se va al catálogo.
function pdEscalaDe(p) {
  const copia = [p.sancion_primera, p.sancion_segunda, p.sancion_tercera, p.sancion_cuarta];
  if (copia.some((s) => s && String(s).trim())) return copia.map((s) => s || '');
  const falta = (window.CATALOGO_FALTAS || []).find((f) => f.n === pdNumeroFalta(p.falta));
  return falta ? falta.s.slice() : null;
}

// Qué vez le corresponde a esta persona POR ESTA MISMA FALTA.
//
// La escala del Art. 108 va por falta, no por total de procesos: alguien con
// tres procesos de faltas distintas que comete la falta 1 por primera vez va
// por primera vez -- llamado de atención -- y no por tercera con suspensión
// de 8 días. Contar el total es lo que produce una sanción mal escalada.
//
// Solo cuentan los ANTERIORES por fecha de citación: un proceso no se escala
// a sí mismo ni con lo que vino después.
//
// `sinClasificar` no es un detalle de adorno: 386 de los 443 procesos
// importados no dicen en qué falta se fundaron, así que el conteo puede
// quedarse corto. Decirlo en voz alta es lo que evita aplicar una primera
// vez donde en realidad iba una tercera.
function pdVezPorFalta(p, todos) {
  const cedula = p.empleado_cedula;
  if (!cedula) return null;
  const n = pdNumeroFalta(p.falta);
  const otros = (todos || []).filter((x) => x.empleado_cedula === cedula
    && x.id !== p.id
    && (!p.fecha_citacion || !x.fecha_citacion || x.fecha_citacion < p.fecha_citacion));
  const mismos = n ? otros.filter((x) => pdFaltasDe(x).has(n)) : [];
  return {
    falta: n,
    vez: mismos.length + 1,
    anteriores: mismos.length,
    otros: otros.length,
    sinClasificar: otros.filter((x) => pdFaltasDe(x).size === 0).length,
  };
}

// Que extensiones se pueden incrustar en el anexo de la citacion. Un PDF o
// un video quedan nombrados, no dibujados: el documento se imprime y se
// firma en papel.
const PD_IMG_EXT = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp'];
function pdEsImagen(nombreOPath) {
  const ext = String(nombreOPath || '').split('.').pop().toLowerCase();
  return PD_IMG_EXT.indexOf(ext) !== -1;
}

const PD_VIDEO_EXT = ['mp4', 'mov', 'avi', 'mkv', 'webm', '3gp', 'm4v', 'mpg', 'mpeg'];

function pdEsVideo(nombreOPath) {
  const ext = String(nombreOPath || '').split('.').pop().toLowerCase();
  return PD_VIDEO_EXT.indexOf(ext) !== -1;
}

// a), b), c)... y después de la z, aa). La letra es el único nombre con el
// que el resto del expediente se refiere a una prueba ("controvierta la
// prueba c)"), así que tiene que existir para cuantas haya: quedarse en 26
// dejaría la 27 sin forma de nombrarse.
// El peso del archivo, al lado del nombre. Un video de 300 MB falla al
// subir, y el mensaje de Storage no dice cuanto pesaba: hay que poder verlo
// ANTES de darle guardar.
function pdPeso(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

// Una marca de tiempo del servidor viene en UTC. Recortarle los diez primeros
// caracteres -- lo que hace pdFecha, que recibe fechas sueltas, no marcas de
// tiempo -- da el día equivocado para todo lo que pase después de las 7 p.m.
// en Colombia: una firma de las 8:30 p.m. del 11 saldría como del 12.
function pdFechaHoraBogota(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  if (isNaN(d.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat('es-CO', {
      timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', year: 'numeric',
      hour: 'numeric', minute: '2-digit', hour12: true,
    }).format(d).replace(',', '');
  } catch (e) {
    return pdFecha(new Date(d.getTime() - 5 * 3600 * 1000).toISOString());
  }
}

function pdLetra(i) {
  let n = Number(i);
  if (!Number.isFinite(n) || n < 0) return '?';
  let s = '';
  do {
    s = String.fromCharCode(97 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

// El orden de esta lista es el que decide las letras, así que tiene que ser
// el MISMO en la ficha y en el documento, y el mismo cada vez.
//
// Las pruebas subidas antes de que esta pantalla existiera tienen todas
// orden 0 y empatan: se desempata por fecha de subida y luego por nombre,
// que son estables. Sin desempate el orden lo decide lo que devuelva la
// base, y las letras bailan entre una impresión y la siguiente.
function pdOrdenarPruebas(pruebas) {
  return (pruebas || []).slice().sort((a, b) => {
    const oa = Number(a.orden || 0);
    const ob = Number(b.orden || 0);
    if (oa !== ob) return oa - ob;
    const ca = String(a.created_at || '');
    const cb = String(b.created_at || '');
    if (ca !== cb) return ca < cb ? -1 : 1;
    return String(a.archivo_nombre || a.archivo_url || '')
      .localeCompare(String(b.archivo_nombre || b.archivo_url || ''));
  });
}

function pdFechaISO(v) {
  const s = String(v ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split('-').map(Number);
  const f = new Date(y, m - 1, d);
  return isNaN(f.getTime()) ? null : f;
}

// Dias habiles entre dos fechas, como los cuenta el RIT: "cinco (5) dias
// habiles (entendida de lunes a viernes)" (art. 106 num. 7).
//
// Desde el 2026-12-09 SI descuenta los festivos de Colombia: el calendario
// lo trae js/fechas-proceso.js, que es el port del que usa Gestion Humana
// para fechar las citaciones. Antes se contaba "todo lo que no sea fin de
// semana" y el comentario de aca lo decia: en una semana con festivo eso
// cuenta un dia de mas y el aviso de plazo vencido salia antes de tiempo.
// Un aviso que grita cuando no debe es un aviso que la gente aprende a
// ignorar, y entonces no sirve el dia que de verdad haya un proceso fuera
// de plazo.
function pdHabilesEntre(desdeIso, hastaIso) {
  if (window.FechasProceso) return window.FechasProceso.habilesEntre(desdeIso, hastaIso);
  // Sin el calendario, se cuenta de lunes a viernes y se sigue avisando:
  // quedarse callado por no tener festivos seria peor que contar de mas.
  const a = pdFechaISO(desdeIso);
  const b = pdFechaISO(hastaIso);
  if (!a || !b || b < a) return null;
  let n = 0;
  const d = new Date(a.getTime());
  while (d < b) {
    d.setDate(d.getDate() + 1);
    const dia = d.getDay();
    if (dia !== 0 && dia !== 6) n += 1;
  }
  return n;
}

function pdCorridosEntre(desdeIso, hastaIso) {
  const a = pdFechaISO(desdeIso);
  const b = pdFechaISO(hastaIso);
  if (!a || !b || b < a) return null;
  return Math.round((b - a) / 86400000);
}

// Los plazos del articulo 106 del RIT. Un proceso que se sale de ellos no se
// cae en el momento: se cae despues, cuando alguien lo discute y ya no hay
// como devolverse. Por eso se avisa mientras todavia se puede hacer algo.
//
// Avisa, no bloquea: el plazo puede estar justificado, por ejemplo cuando la
// empresa se entero tarde de los hechos.
// Proceso que abrió solo el biométrico al llegar la persona a 3 informes
// confirmados en 30 días (sql/informes_auto_gestion_2026-12-17.sql). La
// decisión que se propone es la que decidió la empresa el 2026-12-17; no se
// escribe en tipo_decision: la decisión se toma después de los descargos.
function pdAvisoAutomaticoHtml(p) {
  if (p.origen !== 'biometrico') return '';
  const d = p.origen_datos || {};
  const n = Array.isArray(d.informes) ? d.informes.length : 0;
  const puntos = [
    `Se abrió al confirmarse ${n ? `${n} informes` : 'varios informes'} del biométrico en ${d.ventana_dias || 30} días `
      + '(no marcar la salida o la entrada, o llegar tarde). Los hechos y las pruebas ya están en la ficha; '
      + 'el informe del último hecho es la prueba a).',
  ];
  if (d.decision_propuesta === 'llamado') {
    puntos.push(Number(p.falta_numero) === 119
      ? 'Decisión propuesta: llamado de atención escrito. La escala del RIT para la falta 119 dice suspensión de 2 días '
        + 'la primera vez: quedarse en el llamado de atención, o no, lo decide Gestión Humana después de los descargos.'
      : 'Decisión propuesta: llamado de atención escrito. La decide Gestión Humana después de los descargos.');
  }
  if (!p.fecha_citacion) {
    puntos.push('Falta poner la fecha de la citación (botón «Editar el proceso»). El plazo para entregarla está en «Plazos del Art. 106».');
  }
  return `
    <div class="dis-aviso-auto">
      <strong>Abierto automáticamente por el biométrico de asistencia</strong>
      <ul>${puntos.map((t) => `<li>${pdEsc(t)}</li>`).join('')}</ul>
    </div>`;
}

function pdAvisosPlazos(p, hoyIso) {
  // Lo anterior a que el modulo se empezara a usar de verdad no se mide:
  // se da por cumplido (decision del 2026-12-13, ver agSeMide en
  // js/agenda-diligencias.js). Son los 467 importados del archivo y las
  // cuatro filas de prueba de octubre. Medirlos tenia la ficha en rojo
  // permanente por plazos que ya nadie puede corregir, y un aviso que
  // siempre esta encendido es un aviso que se deja de leer -- y entonces
  // no sirve el dia que de verdad haya un proceso fuera de plazo.
  //
  // No los esconde: siguen en el listado, en el calendario y en los
  // tableros. Lo unico que no hacen es levantar avisos de plazo.
  // Sin guard `window.AgendaDiligencias &&` a proposito: js/agenda-diligencias.js
  // se carga antes que esta vista, asi que esta. Con el guard, el dia que ese
  // archivo no cargara la condicion se volveria falsa y la ficha avisaria nada
  // -- callada -- sobre los 467 importados otra vez.
  if (!AgendaDiligencias.seMide(p)) return [];
  const avisos = [];
  const hechos = p.fecha_hechos || '';
  const cit = p.fecha_citacion || '';
  const desc = p.fecha_descargos || '';

  // 1. La citacion sale dentro de los 5 dias habiles siguientes a los hechos,
  //    O de los 4 siguientes a que la empresa se entere (art. 106 num. 2).
  //    Son dos ramas alternativas, no acumulativas: basta cumplir una.
  //
  //    Si hay fecha de conocimiento se mide contra ella, que es la rama que
  //    de verdad aplica cuando la empresa se entera tarde. Si no la hay
  //    -- los 443 procesos importados no la traen -- se mide contra los
  //    hechos y el aviso lo dice, para no acusar de algo que no se sabe.
  const conoc = p.fecha_conocimiento || '';

  // 0. Todavia sin fecha de citacion. Es como nacen los que abre solo el
  //    biometrico al acumular informes (sql/informes_auto_gestion_2026-12-17.sql):
  //    la fecha la pone Gestion Humana, pero los 4 habiles para entregar la
  //    citacion ya estan corriendo desde que la empresa se entero. Solo con
  //    fecha de conocimiento: contar desde los hechos seria otra regla (5
  //    habiles) y el aviso diria un limite que no es.
  if (!cit && !desc && conoc && hoyIso && !p.tipo_decision) {
    const pz = FechasProceso.plazos(conoc, hoyIso);
    if (pz) {
      avisos.push(hoyIso > pz.limite_entrega_citacion
        ? 'Todavía no tiene fecha de citación, y el plazo para entregarla venció el ' + pz.limite_entrega_citacion_texto + ' (el Art. 106 del RIT da 4 días hábiles desde que la empresa se enteró, el ' + pdFecha(conoc) + ').'
        : 'Todavía no tiene fecha de citación. Hay que entregarla a más tardar el ' + pz.limite_entrega_citacion_texto + ' (el Art. 106 del RIT da 4 días hábiles desde que la empresa se enteró, el ' + pdFecha(conoc) + ').');
    }
  }

  if (conoc && cit) {
    if (cit < conoc) {
      avisos.push('La citación (' + cit + ') es anterior a la fecha en que la empresa se enteró (' + conoc + '). Una de las dos está mal.');
    } else {
      const h = pdHabilesEntre(conoc, cit);
      if (h !== null && h > 4) {
        avisos.push('Desde que la empresa se enteró hasta la citación pasaron ' + h + ' días hábiles. El Art. 106 del RIT da 4 hábiles contados desde el conocimiento.');
      }
    }
  }

  if (hechos && cit) {
    if (cit < hechos) {
      avisos.push('La citación (' + cit + ') tiene fecha anterior a los hechos (' + hechos + '). Una de las dos está mal.');
    } else if (!conoc) {
      const h = pdHabilesEntre(hechos, cit);
      if (h !== null && h > 5) {
        avisos.push('Entre los hechos y la citación pasaron ' + h + ' días hábiles. El Art. 106 del RIT da 5 hábiles desde los hechos, o 4 desde que la empresa se entera. Si la empresa se enteró después, ponlo en «Se enteró la empresa» y este aviso se recalcula.');
      }
    }
  }

  // 2. Los descargos se rinden "finalizados los (5) dias" que el trabajador
  //    tiene para allegar pruebas (art. 106 num. 2 y 3).
  //
  //    OJO: el RIT escribe ahi "(5) dias", sin "habiles", y en otros
  //    numerales si lo dice. Aun asi se cuentan HABILES, por decision del
  //    2026-11-18: la citacion que salio ese dia ya prometio habiles, y los
  //    dos documentos tienen que prometer lo mismo. Pendiente de que
  //    juridica lo confirme; si dice corridos, esto y el texto de la
  //    citacion en js/documentos-disciplinarios.js cambian juntos.
  if (cit && desc) {
    if (desc < cit) {
      avisos.push('Los descargos (' + desc + ') quedaron antes de la citación (' + cit + '). Una de las dos fechas está mal.');
    } else {
      const c = pdHabilesEntre(cit, desc);
      if (c !== null && c < 5) {
        avisos.push('Entre la citación y los descargos pasaron ' + c + ' día(s) hábil(es). El Art. 106 del RIT dice que los descargos se rinden finalizados los 5 días hábiles que el trabajador tiene para allegar pruebas.');
      }
    }
  }

  // 3. La decision se toma dentro de los 5 dias habiles siguientes a los
  //    descargos (art. 106 num. 7). Solo se mira mientras siga sin decidir:
  //    de una decision ya tomada no guardamos en que fecha se tomo, y acusar
  //    sin saberlo seria inventar.
  if (desc && !p.tipo_decision && hoyIso) {
    const h = pdHabilesEntre(desc, hoyIso);
    if (h !== null && h > 5) {
      avisos.push('Desde los descargos han pasado ' + h + ' días hábiles sin decisión. El Art. 106 del RIT da 5 hábiles para decidir, y pasarse debilita la inmediatez de la sanción.');
    }
  }

  return avisos;
}

Router.register('procesos-disciplinarios', {
  title: 'Procesos disciplinarios',

  _editandoId: null,

  // Las faltas del Art. 108 de la ficha que se esté escribiendo, por número.
  // La PRIMERA es la principal: es la que va a la columna `falta` y la que
  // manda en el listado, los filtros y la escala.
  _faltasSel: [],
  // Los numerales marcados: [{articulo, num}].
  _normasSel: [],
  // Las conductas marcadas. No se guardan: solo sirven para proponer.
  _conductasSel: [],
  // El texto que tenía el campo de normas antes de marcar nada. Sin esto,
  // marcar un numeral en uno de los 463 procesos importados se lleva por
  // delante el texto que alguien escribió a mano, sin preguntar.
  _normasLibres: '',
  // Lo último que compuso el programa. Es lo que permite distinguir el
  // texto que escribió la máquina del que escribió una persona, y por
  // tanto saber cuál se puede limpiar y cuál no.
  _normasCompuesto: '',
  // Las pruebas en archivo que esperan a que el proceso exista. No se
  // pueden subir antes: la ruta en el bucket y la fila llevan el id del
  // proceso. Suben en _submit(), apenas hay id y ANTES de abrir la
  // citacion, que es el documento que las imprime.
  _pruebasNuevas: [],
  // Se entra por las citaciones, que es lo que está por atender. Vive en el
  // objeto de la vista y no en el DOM, así que abrir una ficha y volver deja
  // la pestaña donde estaba.
  _pestana: 'citacion',
  _pruebaSeq: 0,

  // Los hechos de la citación que se esté escribiendo: uno por falta, con su
  // título «Presunto…» y su relato. Vacío = la citación usa el campo de
  // hechos reportados como el relato de un único hecho, que es lo que hacen
  // los 471 procesos importados.
  _hechos: [],
  _hechoSeq: 0,

  async onEnter() {
    if (!this._bound) {
      document.getElementById('pd-form').addEventListener('submit', (e) => this._submit(e));
      document.getElementById('pd-falta-agregar').addEventListener('change', () => this._agregarFalta());
      document.getElementById('pd-hecho-agregar').addEventListener('click', () => this._agregarHecho());
      document.getElementById('pd-hechos-proponer').addEventListener('click', () => this._proponerHechos());
      // La fecha de citación decide qué procesos cuentan como anteriores.
      document.getElementById('pd-fecha-citacion').addEventListener('change', () => this._pintarEscala());
      document.getElementById('pd-normas-libre').addEventListener('click', () => this._devolverNormasLibres());
      document.getElementById('pd-cancelar-edicion').addEventListener('click', () => this._salirDeEdicion());
      document.getElementById('pd-search').addEventListener('input', () => this._render());
      ['pd-filtro-estado', 'pd-filtro-desde', 'pd-filtro-hasta'].forEach((id) => {
        document.getElementById(id).addEventListener('change', () => this._render());
      });
      document.getElementById('pd-filtros-limpiar').addEventListener('click', () => this._limpiarFiltros());
      document.getElementById('pd-tabs').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-tab]');
        if (btn) this._verPestana(btn.dataset.tab);
      });
      document.getElementById('pd-importar').addEventListener('click', () => this._importar());
      document.getElementById('pd-prueba-nueva').addEventListener('change', (e) => {
        this._agregarPruebasNuevas(e.target.files);
        // Sin esto, volver a elegir EL MISMO archivo no dispara 'change' y
        // parece que el boton dejo de funcionar.
        e.target.value = '';
      });
      this._llenarCatalogos();
      // La ficha arranca vacia pero diciendolo: sin esto el hueco de
      // las faltas y el del resumen de numerales se ven como si
      // faltara algo por cargar.
      this._pintarFaltas();
      this._pintarHechos();
      this._recomponerNormas();
      // Deja marcada la pestaña y el desplegable de Estado acordes entre sí.
      // El HTML trae «Citaciones» ya seleccionada, pero el desplegable viene
      // con los cinco estados: sin esto, la primera pantalla ofrecería filtrar
      // por estados que ahí no existen.
      this._verPestana(this._pestana);
      this._bound = true;
    }
    await this._load();
    await this._atenderEnlaceProfundo();
  },

  // ---- Entrar desde el informe o desde la ficha de la persona -----------
  //
  // Tres puertas, todas desde donde el usuario ya está parado:
  //
  //   ?ver=<id>      abrir la ficha de un proceso (desde Empleados)
  //   ?informe=<id>  abrir un proceso NUEVO que sale de ese informe
  //   ?cedula=<cc>   abrir un proceso nuevo para esa persona
  //
  // El router parte el hash en el "?" (ver js/router.js), así que la vista
  // se monta normal y esto corre después de _load().
  async _atenderEnlaceProfundo() {
    const hash = location.hash;
    const ver = /[?&]ver=([^&]+)/.exec(hash);
    const informe = /[?&]informe=([^&]+)/.exec(hash);
    const cedula = /[?&]cedula=([^&]+)/.exec(hash);
    if (!ver && !informe && !cedula) return;
    // Se limpia ANTES de actuar para que volver a esta pantalla no repita
    // solo el prellenado. Cambiar el hash a la misma vista no la vuelve a
    // montar: el router corta cuando current ya es esta.
    location.hash = '#/procesos-disciplinarios';

    if (ver) {
      await this._abrirDetalle(decodeURIComponent(ver[1]));
      return;
    }
    if (informe) {
      this._precargarDesdeInforme(decodeURIComponent(informe[1]));
      return;
    }
    this._precargarPersona(decodeURIComponent(cedula[1]));
  },

  // Abre el formulario con la persona puesta. El formulario vive dentro de
  // un <details> cerrado: dejar datos puestos en un formulario invisible es
  // lo mismo que no haberlos puesto.
  // Vacía el formulario antes de llenarlo. Es el mismo DOM que quedó de la
  // última vez, y lo que arrastra NO es inocente: _faltasSel es una lista, y
  // sin limpiarla la falta del informe anterior se SUMA a la del nuevo. Las
  // faltas deciden los numerales que se imprimen y la escala de sanciones,
  // así que la citación saldría imputando una falta que este informe no dice.
  // Llegar por un enlace de estos es siempre un proceso NUEVO.
  _abrirFormulario() {
    this._salirDeEdicion();
    const detalle = document.getElementById('pd-registrar-detalle');
    if (detalle) {
      detalle.open = true;
      detalle.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    return detalle;
  },

  // Devuelve el empleado o deja dicho por qué no se pudo. El buscador solo
  // lista ACTIVOS (ver _load): a un retirado no se le abre un proceso nuevo.
  _ponerPersona(cedula) {
    const empleado = (this._empleados || []).find((e) => e.cedula === cedula);
    const msg = document.getElementById('pd-msg');
    if (!empleado) {
      msg.className = 'form-msg error';
      msg.textContent = 'Esa persona no aparece entre los empleados activos, '
        + 'así que no se le puede abrir un proceso nuevo.';
      return null;
    }
    document.getElementById('pd-empleado-id').value = empleado.id;
    document.getElementById('pd-empleado-input').value =
      `${empleado.nombre} — CC ${empleado.cedula}`;
    // Esto es lo que dispara el resto de la ficha: los datos del empleado, la
    // escala del art. 108 y la lista de SUS informes (_llenarInformes).
    this._pintarDatosEmpleado(empleado);
    return empleado;
  },

  _precargarPersona(cedula) {
    this._abrirFormulario();
    const empleado = this._ponerPersona(cedula);
    if (!empleado) return;
    const msg = document.getElementById('pd-msg');
    msg.className = 'form-msg';
    msg.textContent = 'Persona puesta. Si el proceso sale de un informe '
      + 'disciplinario, elígelo abajo: así el informe entra como prueba a) '
      + 'de la citación.';
  },

  // Lo que el informe ya decidió NO se vuelve a decidir acá. Quien llenó el
  // FO-GH-06 eligió la falta viendo su escala de sanciones; que al abrir el
  // proceso ese trabajo se tirara y hubiera que elegirla otra vez es
  // justamente lo que hacía que los dos módulos no estuvieran conectados.
  //
  // Se trae: la persona, el informe (que es la prueba a) de la citación), la
  // fecha de los hechos y la falta. NO se trae la narración de los hechos:
  // el texto que se imprime en la citación es jurídico y tiene su propio
  // botón ("Proponer uno por falta"), que lo arma como el formato lo pide.
  _precargarDesdeInforme(informeId) {
    this._abrirFormulario();
    const msg = document.getElementById('pd-msg');
    // Los informes son otro módulo con otro permiso: this._informes es null
    // cuando esta cuenta no los puede leer (ver _load).
    if (!this._informes) {
      msg.className = 'form-msg error';
      msg.textContent = 'Tu cuenta no tiene el módulo de informes '
        + 'disciplinarios, así que no se puede traer el informe de origen. '
        + 'El proceso se puede abrir igual, a mano.';
      return;
    }
    const informe = this._informes.find((i) => i.id === informeId);
    if (!informe) {
      msg.className = 'form-msg error';
      msg.textContent = 'Ese informe disciplinario ya no está. Abre el '
        + 'proceso a mano o vuelve a Informes disciplinarios.';
      return;
    }

    const empleado = this._ponerPersona(informe.empleado_cedula);
    if (!empleado) return;

    // _ponerPersona ya llamó a _llenarInformes con esta persona, así que la
    // opción existe en el select.
    document.getElementById('pd-informe').value = informe.id;
    if (informe.fecha_hechos) {
      document.getElementById('pd-fecha-hechos').value = informe.fecha_hechos;
    }

    const traidos = ['la persona', 'el informe como prueba a)'];
    if (informe.fecha_hechos) traidos.push('la fecha de los hechos');

    // Los hechos ya están escritos en el informe. Antes no se traían a
    // propósito -- el texto que se imprime en la citación es jurídico y se
    // pule-- pero eso salía caro de los dos lados: era pedir dos veces el
    // mismo trabajo, y abría la puerta a que la citación contara algo
    // distinto del papel que la origina. Se traen tal cual y quedan
    // editables, que es lo que de verdad hacía falta.
    const traeHechos = !!String(informe.descripcion_hechos || '').trim();
    if (traeHechos) {
      document.getElementById('pd-motivo').value = informe.descripcion_hechos;
      traidos.push('los hechos reportados');
    }

    const n = pdFaltaDeTipoNovedad(informe.tipo_novedad);
    if (n && this._faltasSel.indexOf(n) === -1) {
      this._faltasSel.push(n);
      this._pintarFaltas();
      this._pintarEscala();
      // Marca el numeral del art. 108 en el texto que se imprime -- lo mismo
      // que hace _agregarFalta cuando la falta se elige a mano.
      this._cambiarNumerales();
      traidos.push(`la falta ${n} del Art. 108`);
    }

    // Por qué no vino la falta. Decirlo mal es peor que no decirlo: antes
    // se culpaba siempre al texto libre "de antes del catálogo", y a un
    // informe recién montado sin clasificar esa explicación le queda falsa.
    let sinFalta = '';
    if (!n) {
      const texto = String(informe.tipo_novedad || '').trim().slice(0, 80);
      sinFalta = texto
        ? ' La falta no se pudo traer: el tipo de novedad de ese informe no'
          + ` es una falta del catálogo del Art. 108, sino el texto`
          + ` «${texto}». Elige la falta abajo.`
        : ' La falta no se pudo traer: ese informe se guardó sin tipo de'
          + ' novedad. Elígela abajo, y clasifícala también en el informe'
          + ' para que no quede incompleto.';
    }

    msg.className = 'form-msg';
    msg.textContent = `Del informe se trajo ${traidos.join(', ')}. `
      + (traeHechos
        ? 'Los hechos quedaron como los escribiste en el informe: ajústalos '
          + 'si la citación los necesita de otro modo, porque lo que se '
          + 'imprime es lo que quede aquí.'
        : 'Escribe los hechos: son el cuerpo de la citación.')
      + ' Revisa la escala de sanciones.'
      + sinFalta;
  },

  async _load() {
    const [procesos, empleados] = await Promise.all([
      DB.getProcesosDisciplinarios(),
      DB.getEmployees({ onlyActive: true }),
    ]);
    this._procesos = procesos;
    this._empleados = empleados;
    // Los informes son otro módulo con otro permiso. Si esta cuenta no los
    // puede leer, el campo no aparece y el proceso se crea igual: pedir un
    // dato que la cuenta no puede ver es una pantalla que no se puede usar.
    try {
      this._informes = await DB.getInformesDisciplinarios();
    } catch {
      this._informes = null;
    }
    this._setupCombobox();
    this._pintarStats();
    this._pintarPendientes();
    this._render();
    if (window.actualizarProcesosSinCitacion) window.actualizarProcesosSinCitacion();
  },

  // ---- Informes que todavía esperan proceso -----------------------------
  //
  // Marcar un informe como revisado NO abre el proceso: revisar es el visto
  // bueno del papel y nada más. Pero quien lo marca viene a esta pantalla a
  // ver qué sigue, y hasta ahora acá no había una sola palabra sobre los
  // informes que esperan -- tocaba acordarse de volver al informe o a la
  // ficha de la persona y entrar por allá.
  _pintarPendientes() {
    const franja = document.getElementById('pd-pendientes');
    if (!franja) return;
    // null = esta cuenta no puede leer informes (ver _load). Callar es lo
    // correcto: no se puede decir que no hay pendientes sin haber mirado.
    if (!this._informes) {
      franja.classList.add('hidden');
      return;
    }

    const conProceso = new Set(
      (this._procesos || []).map((p) => p.informe_id).filter(Boolean));
    // Los del biométrico no esperan proceso uno por uno: el sistema lo abre
    // solo al acumular 3 confirmados en 30 días. Listarlos aquí ponía un
    // botón «Abrir proceso» al lado de cada retardo de 20 minutos.
    const pendientes = this._informes
      .filter((i) => !conProceso.has(i.id) && i.origen !== 'biometrico')
      .sort((a, b) => String(b.fecha_hechos || '').localeCompare(String(a.fecha_hechos || '')));

    if (!pendientes.length) {
      franja.classList.add('hidden');
      return;
    }
    franja.classList.remove('hidden');

    document.getElementById('pd-pendientes-titulo').textContent = pendientes.length === 1
      ? 'Hay 1 informe disciplinario sin proceso'
      : `Hay ${pendientes.length} informes disciplinarios sin proceso`;

    // A un retirado no se le abre proceso nuevo (ver _ponerPersona), así que
    // ahí el botón sería un botón que no lleva a ninguna parte.
    const activos = new Set((this._empleados || []).map((e) => e.cedula));
    const VISIBLES = 6;
    const filas = pendientes.slice(0, VISIBLES).map((i) => {
      const falta = String(i.tipo_novedad || '').trim();
      // Cortar a lo bruto parte la última palabra por la mitad; se corta en
      // el espacio anterior y los puntos suspensivos dicen que sigue.
      const corto = falta.length > 60
        ? `${falta.slice(0, 60).replace(/\s+\S*$/, '')}…`
        : falta;
      const sub = [
        `Hechos: ${pdFecha(i.fecha_hechos)}`,
        corto ? pdEsc(corto) : 'Sin clasificar',
        i.revisado_en ? 'Revisado' : 'Sin revisar',
      ].join(' · ');
      return `
        <div class="pd-pend-item">
          <span>
            <span class="pd-pend-nombre">${pdEsc(i.empleado_nombre || 'Sin nombre')}</span>
            <span class="pd-pend-sub">${sub}</span>
          </span>
          ${activos.has(i.empleado_cedula)
            ? `<button type="button" class="btn-secondary" data-pend="${pdEsc(i.id)}">Abrir proceso</button>`
            : '<span class="pd-pend-sub">Ya no está activo</span>'}
        </div>`;
    }).join('');

    const resto = pendientes.length - VISIBLES;
    const lista = document.getElementById('pd-pendientes-lista');
    lista.innerHTML = filas + (resto > 0
      ? `<p class="pd-pend-sub" style="margin:0.5rem 0 0">y ${resto} más — están todos en <a href="#/informes-disciplinarios">Informes disciplinarios</a>.</p>`
      : '');

    lista.querySelectorAll('[data-pend]').forEach((btn) => {
      btn.addEventListener('click', () => this._precargarDesdeInforme(btn.dataset.pend));
    });
  },

  // ---- Catálogos del Reglamento Interno ---------------------------------

  _llenarCatalogos() {
    const faltas = window.CATALOGO_FALTAS || [];
    document.getElementById('pd-falta-agregar').innerHTML =
      '<option value="">Agregar una falta del Art. 108…</option>'
      + faltas.map((f) => `<option value="${f.n}">${f.n}. ${pdEsc(f.d)}</option>`).join('');

    // Las conductas que proponen numerales. Vienen de js/rit-numerales.js,
    // que las deriva del criterio que entregó Gestión Humana.
    document.getElementById('pd-conductas').innerHTML = RIT.SUGERENCIAS
      .map((s) => `<label class="pd-chip" data-conducta="${pdEsc(s.id)}">`
        + `<input type="checkbox" value="${pdEsc(s.id)}" />`
        + `<span>${pdEsc(s.conducta)}</span></label>`)
      .join('');
    document.getElementById('pd-conductas').addEventListener('change', (e) => {
      if (e.target.type === 'checkbox') this._cambiarConductas();
    });

    // Los numerales, artículo por artículo y en el orden del reglamento.
    // Van dentro de <details> cerrados: son 291 numerales y abrirlos todos
    // es la pantalla que había antes, donde no se encontraba nada.
    const arts = RIT.articulos();
    document.getElementById('pd-numerales').innerHTML = arts
      .map((a) => `
        <details class="pd-art-grupo" data-art="${pdEsc(a.art)}">
          <summary>${pdEsc(a.etiqueta)}<span class="pd-art-total">${a.items.length} ${a.items.length === 1 ? 'numeral' : 'numerales'}</span><span class="pd-art-cuenta" data-cuenta="${pdEsc(a.art)}"></span></summary>
          <div class="pd-numeral-lista">${a.items.map((i) => `
            <label class="pd-numeral" data-art="${pdEsc(a.art)}" data-num="${pdEsc(i.num)}">
              <input type="checkbox" />
              <span><span class="pd-numeral-n">${pdEsc(i.num)}.</span>
                ${pdEsc(i.texto)}
                <span class="pd-numeral-porque" data-porque="${pdEsc(a.art)}#${pdEsc(i.num)}"></span></span>
            </label>`).join('')}</div>
        </details>`)
      .join('');
    document.getElementById('pd-numerales').addEventListener('change', (e) => {
      if (e.target.type === 'checkbox') this._cambiarNumerales();
    });
    document.getElementById('pd-solo-marcados').addEventListener('change', () => this._filtrarNumerales());

    // El texto de cada numeral, ya sin tildes y en minúscula: la búsqueda
    // corre sobre los 293 en cada tecla y no es momento de normalizar.
    // No se lee del DOM a propósito: ahí el numeral lleva pegado el
    // «porqué» de la sugerencia, y buscar encontraría numerales por un
    // texto que no es el suyo.
    this._textoNumeral = {};
    arts.forEach((a) => a.items.forEach((i) => {
      this._textoNumeral[`${a.art}.${i.num}`] = pdNorm(i.texto);
    }));

    const buscar = document.getElementById('pd-numeral-buscar');
    buscar.addEventListener('input', () => this._buscarNumerales());
    // Enter en un campo dentro del formulario lo envía: buscar un numeral
    // no puede guardar el proceso y descargar la citación.
    buscar.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
    document.getElementById('pd-numerales-abrir')
      .addEventListener('click', () => this._abrirCerrarArticulos());
    // `toggle` no burbujea; con captura sí llega. Hace falta porque el
    // botón dice «Abrir todos» o «Cerrar todos» según cómo estén, y se
    // abren también a mano y desde la búsqueda.
    document.getElementById('pd-numerales')
      .addEventListener('toggle', () => this._pintarBotonArticulos(), true);
    this._pintarCuentaNumerales();

    // OJO: el select de tipo de decisión NO se llena acá. Vive dentro del
    // modal de detalle (_bloquePasos), que no existe hasta que se abre una
    // ficha -- buscarlo al arrancar tiraba onEnter antes de cargar los datos.
  },

  // Solo los informes de ESTA persona: una lista con todos los informes de
  // la empresa es imposible de usar, y escoger el de otra persona es
  // imputarle a alguien un informe que no es suyo.
  _llenarInformes(empleado) {
    const campo = document.getElementById('pd-informe-campo');
    const sel = document.getElementById('pd-informe');
    if (!this._informes) {
      campo.classList.add('hidden');
      return;
    }
    const cedula = empleado ? empleado.cedula : (this._informeCedula || null);
    const suyos = cedula
      ? this._informes.filter((i) => i.empleado_cedula === cedula)
      : [];
    sel.innerHTML = '<option value="">Ninguno — el proceso no sale de un informe</option>'
      + suyos.map((i) => `<option value="${i.id}">${pdFecha(i.fecha_hechos)} — ${pdEsc(
        (i.tipo_novedad || i.descripcion_hechos || '').slice(0, 70))}</option>`).join('');
    campo.classList.toggle('hidden', !cedula);
    if (!suyos.length && cedula) {
      sel.innerHTML = '<option value="">Esta persona no tiene informes registrados</option>';
    }
  },

  // ---- Las faltas del Art. 108: varias ----------------------------------

  _agregarFalta() {
    const sel = document.getElementById('pd-falta-agregar');
    const n = Number(sel.value);
    sel.value = '';
    if (!Number.isFinite(n) || n <= 0) return;
    if (this._faltasSel.indexOf(n) !== -1) return;
    this._faltasSel.push(n);
    this._pintarFaltas();
    this._pintarEscala();
    // Agregar la falta la cita: _pintarFaltas() ya marcó su numeral del
    // art. 108, y esto es lo que lo baja al texto que se imprime.
    this._cambiarNumerales();
  },

  _quitarFalta(n) {
    this._faltasSel = this._faltasSel.filter((x) => x !== Number(n));
    this._pintarFaltas();
    this._pintarEscala();
    this._cambiarNumerales();
  },

  // Subir una falta no es cosmético: la primera de la lista es la principal,
  // y de la principal dependen la columna `falta`, el listado y la escala
  // que se le va a aplicar a la persona.
  _moverFalta(n, paso) {
    const i = this._faltasSel.indexOf(Number(n));
    const j = i + paso;
    if (i === -1 || j < 0 || j >= this._faltasSel.length) return;
    const copia = this._faltasSel.slice();
    copia[i] = copia[j];
    copia[j] = Number(n);
    this._faltasSel = copia;
    this._pintarFaltas();
    this._pintarEscala();
  },

  _pintarFaltas() {
    this._reflejarFaltasEn108();
    const caja = document.getElementById('pd-faltas-lista');
    caja.className = 'pd-faltas-lista';
    if (!this._faltasSel.length) {
      caja.innerHTML = '<p class="muted" style="margin:0">Sin clasificar todavía. Puedes guardar el proceso sin falta, pero entonces no se puede contrastar con la escala del Art. 108.</p>';
      return;
    }
    const faltas = window.CATALOGO_FALTAS || [];
    caja.innerHTML = this._faltasSel.map((n, i) => {
      const f = faltas.find((x) => x.n === n);
      return `<div class="pd-falta-fila${i === 0 ? ' pd-falta-principal' : ''}">
        <span class="pd-falta-num">${n}.</span>
        <span class="pd-falta-texto">${pdEsc(f ? f.d : 'Falta ' + n + ', que no está en el catálogo')}
          <span class="pd-falta-rol">${i === 0
            ? 'Principal: es la que manda en la escala y en el listado.'
            : 'Se cita también en la citación.'}</span></span>
        <span class="pd-falta-botones">
          ${i > 0 ? `<button type="button" class="btn-secondary" data-subir-falta="${n}" title="Hacerla principal o subirla">↑</button>` : ''}
          ${i < this._faltasSel.length - 1 ? `<button type="button" class="btn-secondary" data-bajar-falta="${n}" title="Bajarla">↓</button>` : ''}
          <button type="button" class="btn-secondary" data-quitar-falta="${n}" style="color:var(--danger-text)" title="Quitarla">✕</button>
        </span>
      </div>`;
    }).join('');
    caja.querySelectorAll('[data-quitar-falta]').forEach((b) => {
      b.addEventListener('click', () => this._quitarFalta(b.dataset.quitarFalta));
    });
    // Cuántas faltas hay cambia lo que dice la caja de los hechos: con dos
    // faltas y un solo hecho, el documento sale fuera del formato aprobado.
    this._pistaHechos();
    caja.querySelectorAll('[data-subir-falta]').forEach((b) => {
      b.addEventListener('click', () => this._moverFalta(b.dataset.subirFalta, -1));
    });
    caja.querySelectorAll('[data-bajar-falta]').forEach((b) => {
      b.addEventListener('click', () => this._moverFalta(b.dataset.bajarFalta, 1));
    });
  },

  // Marca en la lista de numerales del art. 108 exactamente las faltas de
  // la lista de arriba. Asignar `.checked` no dispara el evento `change`,
  // así que esto no se llama a sí mismo.
  _reflejarFaltasEn108() {
    document.querySelectorAll('#pd-numerales .pd-numeral[data-art="108"]').forEach((l) => {
      const marcado = this._faltasSel.indexOf(Number(l.dataset.num)) !== -1;
      const input = l.querySelector('input');
      if (input.checked !== marcado) input.checked = marcado;
    });
  },

  // ---- Los numerales del RIT --------------------------------------------

  // Las conductas PROPONEN. Se marcan los numerales que sugieren y se
  // enseña de dónde sale cada uno, pero no se desmarca nada de lo que la
  // persona haya puesto a mano: el programa sugiere, decide quien instruye.
  _cambiarConductas() {
    this._conductasSel = Array.from(
      document.querySelectorAll('#pd-conductas input:checked')
    ).map((i) => i.value);

    document.querySelectorAll('#pd-conductas .pd-chip').forEach((l) => {
      l.classList.toggle('pd-chip-on', !!l.querySelector('input').checked);
    });

    const sugeridos = RIT.sugerir(this._conductasSel);
    const porId = {};
    sugeridos.forEach((s) => { porId[s.articulo + '#' + s.num] = s.porque; });

    document.querySelectorAll('#pd-numerales .pd-numeral').forEach((l) => {
      const clave = l.dataset.art + '#' + l.dataset.num;
      const porque = porId[clave];
      const nota = l.querySelector('[data-porque]');
      if (porque) {
        l.querySelector('input').checked = true;
        l.classList.add('pd-numeral-sug');
        nota.textContent = 'Propuesto por: ' + porque.join('; ');
      } else {
        l.classList.remove('pd-numeral-sug');
        nota.textContent = '';
      }
    });

    // Los avisos de las conductas con condición. No se resuelven solos a
    // propósito: si la falta 36 aplica solo pasadas 24 horas, eso lo sabe
    // quien instruye el proceso, no el programa.
    const avisos = RIT.avisos(this._conductasSel);
    document.getElementById('pd-conductas-avisos').innerHTML =
      avisos.map((a) => `<li>${pdEsc(a)}</li>`).join('');

    // Las faltas del Art. 108 que proponen las conductas NO se empujan a la
    // lista a mano: ya quedaron marcadas arriba, y _cambiarNumerales() es
    // el único sitio donde una casilla del 108 se convierte en falta. Dos
    // caminos para lo mismo es como se acaba con la lista y el documento
    // diciendo cosas distintas.
    this._cambiarNumerales();
  },

  _cambiarNumerales() {
    this._normasSel = Array.from(
      document.querySelectorAll('#pd-numerales .pd-numeral')
    )
      .filter((l) => l.querySelector('input').checked)
      .map((l) => ({ articulo: l.dataset.art, num: l.dataset.num }));

    // Lo que se marque en el art. 108 es una falta, y tiene que entrar en
    // la lista de arriba o no contaría para la escala. Se conserva el orden
    // que ya tenía (la principal sigue siendo la principal) y lo nuevo
    // entra al final.
    const del108 = this._normasSel
      .filter((s) => s.articulo === '108')
      .map((s) => Number(s.num))
      .filter((n) => Number.isFinite(n) && n > 0);
    const siguen = this._faltasSel.filter((n) => del108.indexOf(n) !== -1);
    const combinada = siguen.concat(del108.filter((n) => this._faltasSel.indexOf(n) === -1));
    if (combinada.join(',') !== this._faltasSel.join(',')) {
      this._faltasSel = combinada;
      this._pintarFaltas();
      this._pintarEscala();
    }

    // La cuenta por artículo, en el resumen del desplegable: sin esto hay
    // que abrir los siete para saber qué quedó marcado.
    document.querySelectorAll('#pd-numerales [data-cuenta]').forEach((s) => {
      const n = this._normasSel.filter((x) => x.articulo === s.dataset.cuenta).length;
      s.textContent = n ? `${n} marcado${n === 1 ? '' : 's'}` : '';
    });

    // Quién está marcado, para poder enseñar solo esos.
    document.querySelectorAll('#pd-numerales .pd-numeral').forEach((l) => {
      l.classList.toggle('pd-numeral-on', !!l.querySelector('input').checked);
    });
    document.querySelectorAll('#pd-numerales .pd-art-grupo').forEach((d) => {
      d.classList.toggle('pd-grupo-marcado', !!d.querySelector('input:checked'));
    });

    this._filtrarNumerales();
    this._recomponerNormas();
  },

  // Enseña solo los marcados, o la lista entera.
  _filtrarNumerales() {
    const caja = document.getElementById('pd-numerales');
    // Mientras se busca manda la búsqueda: el filtro de marcados escondería
    // justo el numeral que se está buscando, que por definición todavía no
    // está marcado.
    if (caja.classList.contains('pd-buscando')) return;
    const campo = document.getElementById('pd-solo-campo');
    const solo = document.getElementById('pd-solo-marcados').checked;
    // Sin nada marcado no hay nada que filtrar, y un interruptor que no
    // hace nada es un interruptor que se prueba por curiosidad.
    campo.classList.toggle('hidden', !this._normasSel.length);
    caja.classList.toggle('pd-solo', solo && this._normasSel.length > 0);
    // Filtrando hay que abrir los grupos: lo marcado tiene que verse, con
    // su porqué, sin un clic de por medio.
    if (solo && this._normasSel.length) {
      document.querySelectorAll('#pd-numerales .pd-grupo-marcado').forEach((d) => { d.open = true; });
    }
  },

  // Vuelca lo marcado al campo de texto, que es lo que de verdad imprime el
  // documento. Mientras no haya nada marcado el campo no se toca: es el modo
  // en que están los 463 procesos importados, con las normas escritas a mano.
  // ---- Ver el reglamento completo ---------------------------------------
  //
  // Los siete artículos con sus numerales estaban acá desde la v1.207.0,
  // pero plegados y sin anunciar nada: en pantalla eran siete renglones de
  // título y había que hacer clic a ciegas para descubrir que detrás hay
  // 293 numerales. Plegarlos fue lo correcto -- abiertos no se encuentra
  // nada --, pero faltaba lo otro: decir cuántos hay y poder buscarlos.

  _pintarCuentaNumerales() {
    const arts = RIT.articulos();
    const total = arts.reduce((s, a) => s + a.items.length, 0);
    document.getElementById('pd-numerales-cuenta').textContent =
      `El reglamento completo: ${total} numerales en ${arts.length} artículos. `
      + 'Ábrelos, o búscalos por una palabra de los hechos o por su número.';
  },

  _pintarBotonArticulos() {
    const grupos = Array.from(document.querySelectorAll('#pd-numerales .pd-art-grupo'));
    const abiertos = grupos.length > 0 && grupos.every((d) => d.open);
    document.getElementById('pd-numerales-abrir').textContent =
      abiertos ? 'Cerrar todos' : 'Abrir todos';
  },

  _abrirCerrarArticulos() {
    const grupos = Array.from(document.querySelectorAll('#pd-numerales .pd-art-grupo'));
    const abrir = !grupos.every((d) => d.open);
    grupos.forEach((d) => { d.open = abrir; });
    // Abrir los siete para que no se vea nada porque está puesto el filtro
    // de marcados es abrir para nada.
    if (abrir) {
      document.getElementById('pd-solo-marcados').checked = false;
      this._filtrarNumerales();
    }
    this._pintarBotonArticulos();
  },

  _buscarNumerales() {
    const campo = document.getElementById('pd-numeral-buscar');
    const caja = document.getElementById('pd-numerales');
    const q = pdNorm(campo.value).trim();

    if (!q) {
      caja.classList.remove('pd-buscando');
      caja.querySelectorAll('.pd-numeral').forEach((l) => l.classList.remove('pd-numeral-hit'));
      caja.querySelectorAll('.pd-art-grupo').forEach((d) => d.classList.remove('pd-grupo-hit'));
      // Los artículos que abrió la búsqueda se quedan abiertos: cerrarlos
      // al borrar la palabra deshace el camino que la persona venía
      // haciendo. El botón «Cerrar todos» está ahí para eso.
      this._pintarCuentaNumerales();
      this._pintarBotonArticulos();
      this._filtrarNumerales();
      return;
    }

    // Buscar «42» tiene que traer el numeral 42 de cada artículo, no solo
    // los textos donde aparezca un 42. Las dos cosas sirven, así que se
    // buscan las dos.
    const porNumero = /^\d+$/.test(q);
    const arts = new Set();
    let hits = 0;
    caja.querySelectorAll('.pd-numeral').forEach((l) => {
      const texto = this._textoNumeral[`${l.dataset.art}.${l.dataset.num}`] || '';
      const hit = (porNumero && l.dataset.num === q) || texto.indexOf(q) !== -1;
      l.classList.toggle('pd-numeral-hit', hit);
      if (hit) { hits += 1; arts.add(l.dataset.art); }
    });
    caja.querySelectorAll('.pd-art-grupo').forEach((d) => {
      const hit = arts.has(d.dataset.art);
      d.classList.toggle('pd-grupo-hit', hit);
      if (hit) d.open = true;
    });

    // Buscando no se puede estar además viendo «solo los marcados»: lo que
    // se busca es justamente lo que falta por marcar.
    caja.classList.add('pd-buscando');
    caja.classList.remove('pd-solo');
    document.getElementById('pd-solo-campo').classList.add('hidden');
    this._pintarBotonArticulos();

    const escrito = campo.value.trim();
    document.getElementById('pd-numerales-cuenta').textContent = hits
      ? `${hits} ${hits === 1 ? 'numeral' : 'numerales'} en ${arts.size} `
        + `${arts.size === 1 ? 'artículo' : 'artículos'}, con «${escrito}».`
      : `Ningún numeral dice «${escrito}». Prueba con una sola palabra, o con `
        + 'el número del numeral.';
  },

  _recomponerNormas() {
    const campo = document.getElementById('pd-normas');
    const resumen = document.getElementById('pd-normas-resumen');
    const boton = document.getElementById('pd-normas-libre');

    if (!this._normasSel.length) {
      campo.readOnly = false;
      // Si lo que hay en el campo lo escribió el programa, se va con lo
      // último que se desmarcó: dejarlo ahí es imputar en el documento una
      // falta que en la pantalla ya no está marcada en ninguna parte.
      // Si lo escribió una persona, no se toca.
      if (this._normasCompuesto && campo.value === this._normasCompuesto) {
        campo.value = this._normasLibres;
      }
      this._normasCompuesto = '';
      resumen.textContent = 'Nada marcado: lo que escribas acá es lo que sale impreso.';
      boton.classList.add('hidden');
      return;
    }

    const texto = RIT.componer(this._normasSel);
    campo.value = texto;
    this._normasCompuesto = texto;
    campo.readOnly = true;
    resumen.textContent = `${this._normasSel.length} numeral(es) marcado(s). El texto de abajo se arma solo, en el orden del reglamento.`;
    // El texto que había antes no desaparece sin más: queda a un clic.
    boton.classList.toggle('hidden', !this._normasLibres.trim()
      || this._normasLibres.trim() === texto.trim());
  },

  _devolverNormasLibres() {
    document.querySelectorAll('#pd-numerales input:checked').forEach((i) => { i.checked = false; });
    document.querySelectorAll('#pd-conductas input:checked').forEach((i) => { i.checked = false; });
    this._conductasSel = [];
    document.querySelectorAll('#pd-conductas .pd-chip').forEach((l) => l.classList.remove('pd-chip-on'));
    document.getElementById('pd-conductas-avisos').innerHTML = '';
    document.querySelectorAll('#pd-numerales .pd-numeral').forEach((l) => {
      l.classList.remove('pd-numeral-sug');
      l.querySelector('[data-porque]').textContent = '';
    });
    this._normasSel = [];
    document.querySelectorAll('#pd-numerales [data-cuenta]').forEach((s) => { s.textContent = ''; });
    document.querySelectorAll('#pd-numerales .pd-numeral').forEach((l) => l.classList.remove('pd-numeral-on'));
    document.querySelectorAll('#pd-numerales .pd-art-grupo').forEach((d) => {
      d.classList.remove('pd-grupo-marcado');
      d.open = false;
    });
    document.getElementById('pd-solo-marcados').checked = true;
    // La búsqueda también se suelta: si no, se vuelve al texto libre y la
    // lista sigue enseñando lo que quedó de una palabra que ya no viene
    // a cuento.
    const buscar = document.getElementById('pd-numeral-buscar');
    if (buscar) { buscar.value = ''; this._buscarNumerales(); }
    this._filtrarNumerales();
    const campo = document.getElementById('pd-normas');
    campo.value = this._normasLibres;
    this._normasCompuesto = '';
    campo.readOnly = false;
    document.getElementById('pd-normas-resumen').textContent =
      'Nada marcado: lo que escribas acá es lo que sale impreso.';
    document.getElementById('pd-normas-libre').classList.add('hidden');
  },

  // La escala de la falta (1ª, 2ª, 3ª, 4ª vez) se muestra al elegirla: es lo
  // que le dice a Gestión Humana qué sanción corresponde según cuántas veces
  // lleva la persona, que es la decisión difícil de este proceso.
  _pintarEscala() {
    const caja = document.getElementById('pd-escala');
    const faltas = (this._faltasSel || [])
      .map((n) => (window.CATALOGO_FALTAS || []).find((f) => f.n === n))
      .filter(Boolean);
    if (!faltas.length) {
      caja.classList.add('hidden');
      caja.innerHTML = '';
      return;
    }
    // Una escala por falta: cada una tiene la suya, y la persona puede ir
    // por primera vez en una y por tercera en otra. Enseñar solo la de la
    // principal esconde justo la que más pesa.
    caja.innerHTML = faltas
      .map((f, i) => this._bloqueEscala(f, i, faltas.length))
      .join('');
    caja.classList.remove('hidden');
  },

  // La escala de UNA falta: qué vez le corresponde a esta persona por ella.
  _bloqueEscala(falta, indice, total) {
    const emp = this._empleadoElegido;
    const conteo = emp ? pdVezPorFalta({
      empleado_cedula: emp.cedula,
      falta: `${falta.n}. ${falta.d}`,
      // Al corregir un proceso ya guardado hay que excluirlo: si no, se
      // cuenta a sí mismo como antecedente y se escala una vez de más.
      id: this._editandoId,
      // La fecha de citación que se esté escribiendo. Sin ella cuentan
      // todos los que ya existen, que es el lado prudente del error: de los
      // dos, quedarse corto es el que deja una falta sin escalar.
      fecha_citacion: (document.getElementById('pd-fecha-citacion') || {}).value || null,
    }, this._procesos) : null;

    const disponibles = falta.s.filter((s) => s && String(s).trim()).length;
    const agotada = !!conteo && conteo.vez > disponibles;
    const vez = conteo && !agotada ? conteo.vez : 0;

    const veces = ['Primera vez', 'Segunda vez', 'Tercera vez', 'Cuarta vez'];
    const filas = falta.s
      .map((s, i) => (s
        ? `<div class="detalle-fact${i + 1 === vez ? ' pd-vez-actual' : ''}">`
          + `<div class="detalle-fact-value">${pdEsc(s)}</div>`
          + `<div class="detalle-fact-label">${veces[i]}${i + 1 === vez ? ' · le corresponde' : ''}</div></div>`
        : ''))
      .join('');

    let nota;
    let alarma = false;
    if (!emp) {
      nota = 'Elige primero a la persona y te digo qué vez le corresponde por esta falta.';
    } else if (agotada) {
      nota = `Esta persona ya tiene ${conteo.anteriores} proceso(s) por esta misma falta: la escala del Art. 108 no prevé otra vez más.`;
      alarma = true;
    } else {
      nota = conteo.anteriores
        ? `Tiene ${conteo.anteriores} proceso(s) anterior(es) por esta misma falta, así que le corresponde la ${veces[vez - 1].toLowerCase()}.`
        : 'No tiene procesos anteriores por esta misma falta: le corresponde la primera vez.';
      if (conteo.otros - conteo.anteriores > 0) {
        nota += ` Tiene ${conteo.otros - conteo.anteriores} proceso(s) por otras faltas, que no cuentan para esta escala.`;
      }
      if (conteo.sinClasificar) {
        nota += ` OJO: hay ${conteo.sinClasificar} proceso(s) suyo(s) sin clasificar, así que podría corresponderle una vez más alta.`;
        alarma = true;
      }
    }

    // Que a esta falta le corresponda la TERMINACIÓN del contrato no puede
    // leerse igual que un llamado de atención: es la diferencia entre una
    // anotación en la hoja de vida y quedarse sin trabajo. Sale del
    // catálogo con la misma función que contrasta la decisión ya tomada, no
    // de una lista aparte que mañana diga otra cosa.
    const prevista = vez ? pdDecisionDeEscala(falta.s[vez - 1] || '') : null;
    if (prevista && prevista.tipo === 'terminacion') {
      nota = `A esta falta, por la ${veces[vez - 1].toLowerCase()}, el RIT le prevé la `
        + `TERMINACIÓN del contrato por justa causa. ${nota}`;
      alarma = true;
    }

    const titulo = total > 1
      ? `Falta ${falta.n}${indice === 0 ? ' (principal)' : ''} — escala del Art. 108 del RIT`
      : 'Escala del Art. 108 del RIT para esta falta.';
    return `
      <div style="margin-top:${indice ? '0.9rem' : '0'}">
        <p class="muted" style="margin:0 0 0.4rem">${pdEsc(titulo)}</p>
        <div class="detalle-facts">${filas}</div>
        <p class="${alarma ? 'form-msg error' : 'muted'}" style="margin:0.4rem 0 0">${pdEsc(nota)}</p>
      </div>`;
  },

  // ---- Buscador de empleado ---------------------------------------------

  _setupCombobox() {
    const search = document.getElementById('pd-empleado-input');
    const hidden = document.getElementById('pd-empleado-id');
    const list = document.getElementById('pd-empleado-list');
    const MAX = 40;

    const renderLista = (query) => {
      const q = query.trim().toLowerCase();
      const matches = q
        ? this._empleados.filter((e) => e.nombre.toLowerCase().includes(q) || (e.cedula || '').includes(q))
        : this._empleados;
      list.innerHTML = matches.length === 0
        ? '<li class="combobox-empty">Sin resultados.</li>'
        : matches.slice(0, MAX).map((e) => `<li data-id="${e.id}">${pdEsc(e.nombre)} <span class="combobox-cedula">· CC ${pdEsc(e.cedula)}</span></li>`).join('')
          + (matches.length > MAX ? `<li class="combobox-empty">Y ${matches.length - MAX} más… sigue escribiendo.</li>` : '');
      list.classList.remove('hidden');
    };

    if (search.dataset.comboboxBound) return;
    search.dataset.comboboxBound = '1';
    search.addEventListener('focus', () => { search.select(); renderLista(search.value); });
    search.addEventListener('input', () => { hidden.value = ''; this._pintarDatosEmpleado(null); renderLista(search.value); });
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
      list.classList.add('hidden');
      this._pintarDatosEmpleado(empleado);
    });
  },

  _pintarDatosEmpleado(empleado) {
    const caja = document.getElementById('pd-datos-empleado');
    // Se guarda para que la escala del Art. 108 pueda decir qué vez le
    // corresponde: hace falta saber la persona Y la falta a la vez, y cada
    // una se elige en un campo distinto.
    this._empleadoElegido = empleado || null;
    this._pintarEscala();
    this._llenarInformes(empleado);
    if (!empleado) {
      caja.classList.add('hidden');
      caja.innerHTML = '';
      return;
    }
    const previos = (this._procesos || []).filter((p) => p.empleado_cedula === empleado.cedula);
    const fichas = [
      ['Nombre', empleado.nombre],
      ['Cédula', empleado.cedula],
      ['Cargo', empleado.cargo || '—'],
      ['Área', empleado.area || '—'],
      ['Interno', empleado.numero_interno || '—'],
      ['Ruta', empleado.ruta || '—'],
    ].map(([l, v]) => `<div class="detalle-fact"><div class="detalle-fact-value">${pdEsc(v)}</div><div class="detalle-fact-label">${l}</div></div>`).join('');
    caja.innerHTML = `
      <div class="detalle-facts">${fichas}</div>
      <p class="muted" style="margin:0.4rem 0 0">
        ${previos.length
          ? `Tiene ${previos.length} proceso(s) disciplinario(s) en total. El total NO decide la sanción:`
            + ' la escala del Art. 108 va por falta, y abajo se dice cuántos hay por la que elijas.'
          : 'Sin procesos disciplinarios anteriores.'}
      </p>`;
    caja.classList.remove('hidden');
  },

  // ---- KPIs, filtros y listado ------------------------------------------

  _pintarStats() {
    const procesos = this._procesos || [];
    const mes = new Date().toISOString().slice(0, 7);
    const porPersona = new Map();
    procesos.forEach((p) => porPersona.set(p.empleado_cedula, (porPersona.get(p.empleado_cedula) || 0) + 1));

    document.getElementById('pd-stat-total').textContent = procesos.length;
    document.getElementById('pd-stat-abiertos').textContent =
      procesos.filter((p) => p.estado !== 'finalizado' && p.estado !== 'cancelado').length;
    document.getElementById('pd-stat-mes').textContent =
      procesos.filter((p) => (p.fecha_citacion || '').slice(0, 7) === mes).length;
    document.getElementById('pd-stat-reincidentes').textContent =
      [...porPersona.values()].filter((n) => n >= 2).length;
  },

  // La pestaña NO se toca acá: es por dónde se entra al módulo, no un filtro.
  // Devolver a alguien a «Citaciones» por limpiar una búsqueda es sacarlo de
  // donde estaba trabajando.
  _limpiarFiltros() {
    document.getElementById('pd-search').value = '';
    document.getElementById('pd-filtro-estado').value = '';
    document.getElementById('pd-filtro-desde').value = '';
    document.getElementById('pd-filtro-hasta').value = '';
    this._render();
  },

  // Cambiar de pestaña. El desplegable de Estado es el filtro fino DENTRO de
  // la pestaña, así que se repone con lo que ahí tiene sentido: dejarle
  // «Finalizado» estando en Citaciones solo sirve para vaciar la lista y
  // hacer creer que no hay nada.
  _verPestana(clave) {
    if (!PD_PESTANAS[clave]) return;
    this._pestana = clave;
    document.querySelectorAll('#pd-tabs [data-tab]').forEach((b) => {
      b.setAttribute('aria-selected', String(b.dataset.tab === clave));
    });
    this._reponerEstados();
    this._render();
  },

  _reponerEstados() {
    const pest = PD_PESTANAS[this._pestana] || PD_PESTANAS.todos;
    const sel = document.getElementById('pd-filtro-estado');
    const caja = document.getElementById('pd-filtro-estado-caja');
    if (!sel) return;
    const antes = sel.value;
    sel.innerHTML = ['<option value="">Todos</option>']
      .concat(pest.estados.map((e) => `<option value="${e}">${pdEsc(PD_ESTADOS[e].label)}</option>`))
      .join('');
    // Lo que estaba elegido se respeta si sigue existiendo; si no, se suelta.
    // Mantenerlo dejaría un filtro puesto que ya no se ve en ninguna parte.
    sel.value = pest.estados.includes(antes) ? antes : '';
    if (caja) caja.classList.toggle('hidden', !pest.estados.length);
  },

  _iniciales(nombre) {
    const partes = (nombre || '').trim().split(/\s+/);
    return ((partes[0]?.[0] || '') + (partes[1]?.[0] || '')).toUpperCase();
  },

  _render() {
    const q = document.getElementById('pd-search').value.trim().toLowerCase();
    const estado = document.getElementById('pd-filtro-estado').value;
    const desde = document.getElementById('pd-filtro-desde').value;
    const hasta = document.getElementById('pd-filtro-hasta').value;

    // La búsqueda y las fechas primero, porque de ahí salen los números de
    // las pestañas: buscando una persona, cada pestaña dice cuántas tiene ella
    // y no cuántas hay en toda la empresa.
    let base = this._procesos || [];
    if (desde) base = base.filter((p) => (p.fecha_citacion || '') >= desde);
    if (hasta) base = base.filter((p) => (p.fecha_citacion || '') <= hasta);
    if (q) {
      base = base.filter((p) =>
        (p.empleado_nombre || '').toLowerCase().includes(q)
        || (p.empleado_cedula || '').includes(q)
        || (p.motivo || '').toLowerCase().includes(q));
    }

    Object.entries(PD_PESTANAS).forEach(([clave, pest]) => {
      const el = document.querySelector(`[data-tab-n="${clave}"]`);
      if (el) el.textContent = base.filter(pest.incluye).length;
    });

    const pest = PD_PESTANAS[this._pestana] || PD_PESTANAS.todos;
    let filtrados = base.filter(pest.incluye);
    const enLaPestana = filtrados.length;
    if (estado) filtrados = filtrados.filter((p) => pdEstadoDe(p) === estado);

    const total = (this._procesos || []).filter(pest.incluye).length;
    document.getElementById('pd-contador').textContent =
      filtrados.length === total
        ? `${total} ${pest.unidad}`
        : `Mostrando ${filtrados.length} de ${total} ${pest.unidad}`;

    const conteo = new Map();
    (this._procesos || []).forEach((p) => conteo.set(p.empleado_cedula, (conteo.get(p.empleado_cedula) || 0) + 1));

    const lista = document.getElementById('pd-lista');
    if (filtrados.length === 0) {
      // Tres huecos distintos, y decir cuál es importa: «sin resultados»
      // cuando lo que pasa es que esa pestaña está vacía manda a pelear con
      // unos filtros que no tienen la culpa.
      lista.innerHTML = (this._procesos || []).length === 0
        ? '<p class="empty-note">Todavía no hay procesos. Si vienes del programa anterior, usa “Traer los procesos del programa anterior”.</p>'
        : (enLaPestana === 0
          ? `<p class="empty-note">No hay nada en «${pdEsc(pest.label)}» con esta búsqueda. Mira en las otras pestañas.</p>`
          : '<p class="empty-note">Sin resultados con estos filtros.</p>');
      return;
    }

    lista.innerHTML = filtrados.map((p) => {
      const est = PD_ESTADOS[pdEstadoDe(p)] || PD_ESTADOS.citacion;
      const n = conteo.get(p.empleado_cedula) || 1;
      const meta = [
        `Citación: ${pdFecha(p.fecha_citacion)}`,
        p.falta ? pdEsc(p.falta) : null,
        (p.pruebas || []).length ? `${p.pruebas.length} prueba(s)` : null,
      ].filter(Boolean).join(' · ');
      return `
        <div class="person-row">
          <span class="person-avatar">${this._iniciales(p.empleado_nombre)}</span>
          <div class="person-info">
            <div class="person-name">${pdEsc(p.empleado_nombre || 'Sin nombre')}</div>
            <div class="person-meta"><span>${meta}</span></div>
          </div>
          ${n >= 2 ? `<span class="tag pendiente">${n} procesos</span>` : ''}
          ${p.origen === 'biometrico' ? '<span class="tag automatico" title="Lo abrió el biométrico al acumular informes confirmados">Automático</span>' : ''}
          ${!p.fecha_citacion && pdEstadoDe(p) === 'citacion' && AgendaDiligencias.seMide(p) ? '<span class="tag pendiente">Sin fecha de citación</span>' : ''}
          <span class="tag ${est.tag}">${est.label}</span>
          <button type="button" class="btn-secondary" data-detalle="${p.id}">Ver detalle</button>
        </div>`;
    }).join('');

    lista.querySelectorAll('[data-detalle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this._abrirDetalle(btn.dataset.detalle);
      });
    });
  },

  // ---- Detalle y pasos ---------------------------------------------------

  // El listado viene sin los campos largos (acta de descargos, normas,
  // consideraciones…). Al abrir una ficha se pide el proceso completo: es
  // una fila, se trae en nada, y evita que el listado cargue 435 actas que
  // nadie va a leer.
  async _abrirDetalle(id) {
    Loading.show('Abriendo…');
    try {
      this._verDetalle(await DB.getProcesoDisciplinario(id));
    } catch (err) {
      alert('No se pudo abrir el proceso: ' + pdMensajeError(err));
    } finally {
      Loading.hide();
    }
  },

  _verDetalle(p) {
    const est = PD_ESTADOS[p.estado] || PD_ESTADOS.citacion;
    const pruebas = p.pruebas || [];
    const previos = (this._procesos || []).filter(
      (x) => x.empleado_cedula === p.empleado_cedula && x.id !== p.id);

    document.getElementById('modal-body').innerHTML = `
      <div class="detalle-header">
        <span class="person-avatar detalle-avatar">${this._iniciales(p.empleado_nombre)}</span>
        <div class="detalle-header-info">
          <div class="detalle-nombre">${pdEsc(p.empleado_nombre || 'Sin nombre')}</div>
          <div class="detalle-sub">CC ${pdEsc(p.empleado_cedula)} · ${pdEsc(p.empleado_cargo || 'Sin cargo')}${p.empleado_interno ? ` · Interno ${pdEsc(p.empleado_interno)}` : ''}</div>
        </div>
        <div class="detalle-tags"><span class="tag ${est.tag}">${est.label}</span></div>
      </div>

      ${pdAvisoAutomaticoHtml(p)}

      <div class="detalle-facts">
        <div class="detalle-fact"><div class="detalle-fact-value">${pdFecha(p.fecha_hechos)}</div><div class="detalle-fact-label">Hechos</div></div>
        <div class="detalle-fact"><div class="detalle-fact-value">${pdFecha(p.fecha_citacion)} ${pdHora(p.hora_citacion)}</div><div class="detalle-fact-label">Citación</div></div>
        <div class="detalle-fact"><div class="detalle-fact-value">${p.asistencia === 'si' ? 'Asistió' : p.asistencia === 'no' ? 'No asistió' : '—'}</div><div class="detalle-fact-label">Descargos</div></div>
        <div class="detalle-fact"><div class="detalle-fact-value">${pdEsc(PD_DECISIONES.find((d) => d.valor === p.tipo_decision)?.label || '—')}</div><div class="detalle-fact-label">Decisión</div></div>
      </div>

      <div class="modal-section">
        <h3 class="modal-section-title">Hechos</h3>
        <p class="prose-p" style="white-space:pre-wrap">${pdEsc(p.motivo || 'Sin describir.')}</p>
        ${p.falta ? `<p class="muted">Falta: ${pdEsc(p.falta)}</p>` : ''}
        ${p.informe_id
          ? '<button type="button" class="btn-secondary" id="pd-ver-informe" style="margin-top:0.5rem">Ver el informe que lo originó</button>'
          : ''}
      </div>

      <div class="modal-section">
        <h3 class="modal-section-title">Documentos</h3>
        <div style="display:flex; gap:0.6rem; flex-wrap:wrap">
          <button type="button" class="btn-secondary" id="pd-citacion-word">Citación a descargos (Word)</button>
          <button type="button" class="btn-secondary" data-doc="acta">${p.asistencia === 'no' ? 'Acta de no comparecencia' : p.asistencia === 'si' ? 'Diligencia de descargos' : 'Acta de la diligencia'}</button>
          <button type="button" class="btn-secondary" data-doc="sancion"${p.tipo_decision ? '' : ' disabled title="Registra primero la decisión"'}>Decisión / sanción</button>
        </div>
      </div>

      <div class="modal-section">
        <h3 class="modal-section-title">Notificación por link</h3>
        <!-- El correo lleva la citación que Gestión Humana ya revisó en Word,
             no la que arma el ERP: esa sale con el párrafo de las cláusulas en
             amarillo, que se completa a mano. -->
        <div class="pd-correo">
          <div style="display:flex; gap:0.6rem; flex-wrap:wrap; align-items:center">
            <button type="button" class="btn-primary" id="pd-citacion-correo">Enviar la citación por correo</button>
            <input type="file" id="pd-correo-input" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" class="hidden" />
          </div>
          <p class="muted pd-correo-ayuda">Se sube la citación <strong>ya revisada en Word</strong>: la del botón «Citación a descargos (Word)», con las cláusulas completas y sin nada en amarillo. El correo lleva ese texto y un botón para descargar el Word; la persona lo abre con su cédula y firma el recibido.</p>
          <p class="muted pd-correo-destino" id="pd-correo-destino">Buscando el correo de la persona…</p>
        </div>
        <p class="muted" style="margin:0 0 0.7rem">Al celular le llega un mensaje que no cuenta de qué se trata, con un link. Lo abre con su cédula, lee el documento y firma ahí mismo. Queda la hora del servidor, el aparato y la huella del documento exacto que vio.</p>
        <!-- Firmar el acta por link NO es rendir descargos por link: la
             diligencia del Art. 106 es presencial y la conduce quien la
             dirige. Esto sirve para la constancia de que lo escrito es lo
             que declaró, y para la firma cuando se fue sin firmar. -->
        <p class="muted" style="margin:0 0 0.7rem">En el acta la firma dice algo distinto: que lo que quedó escrito es lo que él declaró. La diligencia sigue siendo presencial — esto es para la constancia, o para cuando se fue sin firmar.</p>
        <div style="display:flex; gap:0.6rem; flex-wrap:wrap">
          <button type="button" class="btn-secondary" data-pd-notificar="citacion">Notificar la citación</button>
          <button type="button" class="btn-secondary" data-pd-notificar="recordatorio"${p.fecha_citacion ? '' : ' disabled title="Primero ponle fecha a la citación"'}>Recordarle la cita</button>
          <button type="button" class="btn-secondary" data-pd-notificar="descargos"${p.asistencia ? '' : ' disabled title="Registra primero si compareció"'}>Firmar el acta de descargos</button>
          <button type="button" class="btn-secondary" data-pd-notificar="decision"${p.tipo_decision ? '' : ' disabled title="Registra primero la decisión"'}>Notificar la decisión</button>
        </div>
        <div id="pd-notif-lista" class="pd-notifs"><p class="muted" style="margin:0.8rem 0 0">Cargando…</p></div>
      </div>

      <div class="modal-section">
        <h3 class="modal-section-title">Pruebas</h3>
        ${p.informe_id
          ? '<p class="muted" style="margin:0 0 0.5rem">La prueba a) de la citación es el informe disciplinario FO-GH-06 que dio origen al proceso: el Word pone sola la hoja completa, con sus fotos, en el anexo. No hace falta subirle una captura. Las de abajo van desde la b).</p>'
          : '<p class="muted" style="margin:0 0 0.5rem">Este proceso no está enlazado a ningún informe disciplinario: la citación empieza por la prueba a) de esta lista.</p>'}
        ${p.pruebas_texto ? `<p class="prose-p" style="white-space:pre-wrap">${pdEsc(p.pruebas_texto)}</p>` : ''}
        ${pruebas.length
          ? `<div class="pd-pruebas-lista">${pdOrdenarPruebas(pruebas).map((a, i) => `
              <div class="pd-prueba" data-id="${a.id}">
                <span class="pd-prueba-letra">${pdLetra(i + (p.informe_id ? 1 : 0))})</span>
                <span class="pd-prueba-vista" data-vista="${pdEsc(a.archivo_url)}">${pdEsImagen(a.archivo_nombre || a.archivo_url)
                  ? '<span class="pd-prueba-tipo">foto</span>'
                  : `<span class="pd-prueba-tipo">${pdEsVideo(a.archivo_nombre || a.archivo_url) ? 'video' : 'PDF'}</span>`}</span>
                <span class="pd-prueba-datos">
                  <input type="text" class="pd-prueba-desc" data-desc="${a.id}"
                         value="${pdEsc(a.descripcion || '')}"
                         placeholder="Qué es esta prueba — es lo que se imprime en la citación" />
                  <span class="pd-prueba-archivo">${pdEsc(a.archivo_nombre || a.archivo_url)}</span>
                  ${p.informe_id && window.DatosCitacion && DatosCitacion.pareceElInforme(a)
                    ? '<span class="pd-prueba-aviso">Parece una captura del mismo informe técnico, que ya va solo como prueba a). Si es eso, quítala para que no salga repetido.</span>'
                    : ''}
                </span>
                <span class="pd-prueba-botones">
                  ${i > 0 ? `<button type="button" class="btn-secondary" data-subir-prueba="${a.id}" title="Subirla">↑</button>` : ''}
                  ${i < pruebas.length - 1 ? `<button type="button" class="btn-secondary" data-bajar-prueba="${a.id}" title="Bajarla">↓</button>` : ''}
                  <button type="button" class="btn-secondary" data-prueba="${pdEsc(a.archivo_url)}">Ver</button>
                  <button type="button" class="btn-secondary" data-borrar-prueba="${a.id}" style="color:var(--danger-text)">Quitar</button>
                </span>
              </div>`).join('')}</div>
             <p class="muted" style="margin:0.5rem 0 0">La letra la pone el orden de esta lista, y es la que se imprime en la citación y en el anexo.</p>`
          : '<p class="muted">Sin archivos adjuntos.</p>'}
        <div class="foto-picker-row" style="margin-top:0.5rem">
          <label class="file-picker" for="pd-prueba-input">
            <svg viewBox="0 0 20 20" fill="none"><path d="M5 2.5h7l3 3V17a.5.5 0 01-.5.5h-9a.5.5 0 01-.5-.5V3a.5.5 0 01.5-.5z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M10 8.5v5M7.5 11h5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
            <span>Adjuntar prueba (foto, video o PDF)</span>
          </label>
          <input type="file" id="pd-prueba-input" accept=".pdf,image/*,video/*" multiple class="hidden" />
        </div>
      </div>

      <!-- Es la sección misma, no un envoltorio: el margen entre secciones
           sale de '.modal-section + .modal-section' y un div de por medio
           rompe esa adyacencia. -->
      <div id="pd-anexos-origen" class="modal-section hidden"></div>

      ${this._bloquePasos(p)}

      ${previos.length ? `
        <div class="modal-section">
          <h3 class="modal-section-title">Otros procesos de esta persona (${previos.length})</h3>
          <div class="detalle-list">${previos.map((x) => `
            <div class="detalle-list-item">
              <span class="lc-item-texto">
                <span class="detalle-list-item-main">${pdFecha(x.fecha_citacion)} — ${pdEsc(PD_ESTADOS[x.estado]?.label || x.estado)}</span>
                <span class="detalle-list-item-sub">${pdEsc((x.motivo || '').slice(0, 110))}</span>
              </span>
            </div>`).join('')}</div>
        </div>` : ''}

      <div class="modal-section">
        <h3 class="modal-section-title">Acciones</h3>
        <div style="display:flex; gap:0.6rem; flex-wrap:wrap">
          <button type="button" class="btn-secondary" id="pd-editar">Editar el proceso</button>
          <button type="button" class="btn-secondary" id="pd-borrar" style="color:var(--danger-text)">Eliminar</button>
        </div>
        <p id="pd-detalle-msg" class="form-msg"></p>
      </div>
    `;
    document.getElementById('modal-box').classList.add('modal-wide');
    document.getElementById('modal-backdrop').classList.remove('hidden');

    document.querySelectorAll('[data-doc]').forEach((b) => {
      b.addEventListener('click', () => this._generarDocumento(p, b.dataset.doc));
    });
    document.querySelectorAll('[data-prueba]').forEach((b) => {
      b.addEventListener('click', () => this._verPrueba(b.dataset.prueba));
    });
    document.querySelectorAll('[data-borrar-prueba]').forEach((b) => {
      b.addEventListener('click', () => this._borrarPrueba(p, b.dataset.borrarPrueba));
    });
    // La descripción se guarda al salir del campo, no con un botón de
    // guardar: es un renglón por prueba, y un botón más es un paso que se
    // olvida -- y entonces la citación sale con el nombre del archivo.
    document.querySelectorAll('[data-desc]').forEach((i) => {
      i.addEventListener('change', () => this._guardarDescripcionPrueba(p, i.dataset.desc, i.value));
    });
    document.querySelectorAll('[data-subir-prueba]').forEach((b) => {
      b.addEventListener('click', () => this._moverPrueba(p, b.dataset.subirPrueba, -1));
    });
    document.querySelectorAll('[data-bajar-prueba]').forEach((b) => {
      b.addEventListener('click', () => this._moverPrueba(p, b.dataset.bajarPrueba, 1));
    });
    this._pintarMiniaturas(p);
    document.getElementById('pd-prueba-input').addEventListener('change', (e) => this._subirPruebas(p, e.target.files));
    document.getElementById('pd-citacion-word').addEventListener('click', () => this._citacionWord(p));
    document.querySelectorAll('[data-pd-notificar]').forEach((b) => {
      b.addEventListener('click', () => this._notificar(p, b.dataset.pdNotificar));
    });
    // El selector de archivo se abre DENTRO del clic, sin nada en medio: si
    // antes hubiera una consulta o un confirm(), el navegador ya no lo
    // considera un gesto de la persona y no abre la ventana.
    const inputCorreo = document.getElementById('pd-correo-input');
    document.getElementById('pd-citacion-correo').addEventListener('click', () => {
      inputCorreo.value = '';
      inputCorreo.click();
    });
    inputCorreo.addEventListener('change', () => {
      const archivo = inputCorreo.files && inputCorreo.files[0];
      inputCorreo.value = '';
      if (archivo) this._enviarCitacionCorreo(p, archivo);
    });
    const verInforme = document.getElementById('pd-ver-informe');
    if (verInforme) {
      verInforme.addEventListener('click', () => {
        // La ficha se cierra antes de cambiar el hash: la otra vista se
        // montaría debajo de este modal abierto.
        document.getElementById('modal-backdrop').classList.add('hidden');
        document.getElementById('modal-box').classList.remove('modal-wide');
        location.hash = `#/informes-disciplinarios?ver=${encodeURIComponent(p.informe_id)}`;
      });
    }

    document.getElementById('pd-editar').addEventListener('click', () => this._editar(p));
    document.getElementById('pd-borrar').addEventListener('click', () => this._borrar(p));
    document.getElementById('pd-paso-descargos').addEventListener('submit', (e) => this._guardarDescargos(e, p));
    this._montarPreguntas(p);
    document.getElementById('pd-paso-decision').addEventListener('submit', (e) => this._guardarDecision(e, p));
    document.getElementById('pd-decision-tipo').addEventListener('change', () => {
      this._toggleSuspension();
      this._avisarEscala(p);
    });
    document.getElementById('pd-dias').addEventListener('input', () => this._avisarEscala(p));
    // Y una vez al abrir la ficha: si la decisión ya estaba guardada fuera
    // de la escala, hay que verlo sin tener que tocar nada.
    this._avisarEscala(p);
    this._toggleSuspension();
    this._cargarAnexosOrigen(p);
    this._cargarNotificaciones(p);
    this._cargarCorreoDestino(p);
  },

  // Archivos que la hoja menciona pero que no se pudieron traer: viven en el
  // Drive del programa anterior y el CSV solo da el nombre, no un enlace. Se
  // muestran igual, porque saber que existe un video de la prueba (y cómo se
  // llama) es lo que permite ir a buscarlo. Cuando se suba al ERP queda como
  // prueba normal, acá arriba.
  _ANEXOS_ORIGEN: [
    ['firma_citacion', 'Firma de la citación'],
    ['firma_sancion', 'Firma de la sanción'],
    ['pruebas', 'Prueba'],
    ['pruebas_videos', 'Prueba en video'],
    ['archivos_finales', 'Documento final firmado'],
  ],

  // La fila cruda no viaja con la lista (pesa), así que se pide al abrir la
  // ficha y el bloque se pinta después. Si falla, no se dice nada: es
  // información de apoyo, no vale romper la ficha por ella.
  async _cargarAnexosOrigen(p) {
    const caja = document.getElementById('pd-anexos-origen');
    if (!caja || !p.origen_key) return;
    let origen = p.origen_fila;
    if (!origen) {
      try {
        origen = await DB.getOrigenProceso(p.id);
      } catch (err) {
        return;
      }
      p.origen_fila = origen;
    }
    if (!origen) return;
    const items = this._ANEXOS_ORIGEN
      .map(([clave, etiqueta]) => [etiqueta, String(origen[clave] || '').trim()])
      .filter(([, valor]) => valor);
    if (!items.length) return;
    // La ficha pudo cerrarse mientras llegaba la respuesta.
    if (!document.body.contains(caja)) return;
    caja.innerHTML = `
      <h3 class="modal-section-title">Archivos del programa anterior (${items.length})</h3>
      <p class="muted">Están en el Drive del programa anterior; la hoja solo trae el nombre. Para tenerlos acá, súbelos como prueba.</p>
      <div class="detalle-list">${items.map(([etiqueta, valor]) => `
        <div class="detalle-list-item">
          <span class="lc-item-texto">
            <span class="detalle-list-item-main">${pdEsc(etiqueta)}</span>
            <span class="detalle-list-item-sub">${pdEsc(valor.split('/').pop())}</span>
          </span>
        </div>`).join('')}</div>`;
    caja.classList.remove('hidden');
  },

  // Los dos pasos que siguen a la citación, como formularios dentro del
  // detalle: así se avanza el proceso sin salir de la ficha.
  _bloquePasos(p) {
    const sel = (valor, opciones) => opciones
      .map((o) => `<option value="${o.v}"${valor === o.v ? ' selected' : ''}>${o.t}</option>`).join('');

    // El número de la falta ES el numeral del Art. 108 en que se funda la
    // sanción: no hay por qué volver a escribirlo a mano. Se propone, no se
    // impone -- una sanción puede fundarse en más de un numeral.
    const nFalta = pdNumeroFalta(p.falta);
    const numerales = p.numerales_sancion
      || (nFalta ? `numeral ${nFalta} del artículo 108 del Reglamento Interno de Trabajo` : '');

    // Los días de suspensión llegaban de la hoja como texto libre y vienen
    // hechos un desorden: 394 dicen "1 días", otros "Dos", "2", "3 días", y
    // uno dice "-23 días". El campo pasa a ser un número para no repetir el
    // problema, pero lo que trajo la hoja no se tira: si no se puede leer
    // como número se muestra aparte, porque es lo único que queda de lo que
    // se decidió ese día.
    // El mismo lector que usa el documento (PD_DOCS.leerDias): tenerlo
    // escrito dos veces fue justo lo que dejó que el documento imprimiera
    // "1 días día(s)" mientras la ficha mostraba 1.
    const { crudo: diasCrudo, num: diasNum } = PD_DOCS.leerDias(p.dias_suspension);
    const diasOk = diasNum === null ? '' : String(diasNum);
    // Dos cosas distintas: que lo de la hoja no se parezca a lo que queda en
    // el campo ("1 días" -> 1), y que no se pueda leer en absoluto ("Dos",
    // "-23 días"). La primera es un dato de contexto; la segunda hay que
    // arreglarla antes de emitir la sanción, y decir "no se puede leer"
    // cuando sí se pudo sería mentir.
    const diasRaro = !!diasCrudo && diasCrudo !== diasOk;
    const diasIlegible = !!diasCrudo && !diasOk;

    // En hora local, no en UTC. `toISOString()` da el dia en UTC y Colombia
    // va cinco horas atras: a las 7 de la noche ya devolvia el dia siguiente,
    // y los plazos se contaban con un dia de mas durante toda la tarde-noche.
    const hoyIso = AgendaDiligencias.hoyIso();
    const plazos = pdAvisosPlazos(p, hoyIso);

    return `
      ${plazos.length ? `<div class="modal-section">
        <h3 class="modal-section-title">Plazos del Art. 106 del RIT</h3>
        <ul class="pd-plazos">${plazos.map((t) => `<li>${pdEsc(t)}</li>`).join('')}</ul>
        <p class="form-msg">Son avisos, no bloqueos: el plazo puede estar justificado. Los días hábiles se cuentan de lunes a viernes, descontando los festivos de Colombia.</p>
      </div>` : ''}

      <div class="modal-section">
        <h3 class="modal-section-title">2. Diligencia de descargos</h3>
        <form id="pd-paso-descargos" class="form">
          <div class="fieldset-grid">
            <label>¿Compareció?<select id="pd-asistencia">${sel(p.asistencia || '', [
              { v: '', t: 'Todavía no se hizo' }, { v: 'si', t: 'Sí, compareció' }, { v: 'no', t: 'No compareció' },
            ])}</select></label>
            <label>Fecha<input type="date" id="pd-fecha-descargos" value="${p.fecha_descargos || ''}" /></label>
            <label>Hora de inicio<input type="time" id="pd-hora-ini" value="${pdHora(p.hora_descargos_inicio)}" /></label>
            <label>Hora de cierre<input type="time" id="pd-hora-fin" value="${pdHora(p.hora_descargos_fin)}" /></label>
          </div>
          <label>Quién dirige la diligencia<input type="text" id="pd-dirige" value="${pdEsc(p.dirige_descargos || '')}" /></label>
          <!-- El cuestionario, pregunta por pregunta. Lo pinta
               _pintarPreguntas() desde this._preguntas, no desde el DOM:
               añadir o mover una fila repinta la lista, y leer los valores
               del DOM antes de repintar es lo que evita perder lo que se
               está escribiendo. -->
          <div class="pd-cuest">
            <span class="er-label">Cuestionario de descargos</span>
            <p class="pd-pista" style="margin:0.1rem 0 0.6rem">Una pregunta por cada hecho: el Art. 106 num. 2 del RIT da derecho a ser oído sobre todos, y con un solo párrafo no hay cómo mostrar que se preguntó por cada uno.</p>
            <div id="pd-preguntas"></div>
            <div class="pd-cuest-botones">
              <button type="button" class="btn-secondary" id="pd-preg-add">Añadir pregunta</button>
              <button type="button" class="btn-secondary" id="pd-preg-arranque">Poner las de apertura y cierre</button>
              <button type="button" class="btn-secondary" id="pd-preg-faltas">Una por cada falta</button>
            </div>
            <details class="pd-cuest-libre"${(p.acta_descargos || '').trim() && !(p.preguntas || []).length ? ' open' : ''}>
              <summary>Texto libre del acta${(p.acta_descargos || '').trim() ? ' — este proceso tiene uno escrito' : ''}</summary>
              <textarea id="pd-acta" rows="7" placeholder="Pregunta…&#10;R/ …">${pdEsc(p.acta_descargos || '')}</textarea>
              <div class="pd-cuest-botones">
                <button type="button" class="btn-secondary" id="pd-preg-partir">Partirlo en preguntas y respuestas</button>
              </div>
              <p class="form-msg" id="pd-msg-partir">Si arriba hay preguntas, el acta se imprime con ellas y este texto no sale. Se conserva igual: es el acta de los procesos que vienen del programa anterior.</p>
            </details>
          </div>
          <div><button type="submit" class="btn-secondary">Guardar descargos</button><p id="pd-msg-descargos" class="form-msg"></p></div>
        </form>
      </div>

      <div class="modal-section">
        <h3 class="modal-section-title">3. Decisión</h3>
        <form id="pd-paso-decision" class="form">
          <label>Tipo de decisión<select id="pd-decision-tipo">
            <option value="">Sin decidir todavía…</option>
            ${PD_DECISIONES.map((d) => `<option value="${d.valor}"${p.tipo_decision === d.valor ? ' selected' : ''}>${d.label}</option>`).join('')}
          </select></label>
          <!-- Contrasta la decisión con la escala del Art. 108 para la vez
               que le corresponde a esta persona por esta falta. Avisa, no
               bloquea: la sanción la decide Gestión Humana. -->
          <p id="pd-escala-aviso" class="form-msg"></p>
          <label>Antecedentes<textarea id="pd-antecedentes" rows="3" placeholder="Si se deja vacío, el documento usa los hechos.">${pdEsc(p.antecedentes || '')}</textarea></label>
          <label>Resumen de los descargos del trabajador<textarea id="pd-resumen" rows="3">${pdEsc(p.resumen_descargos || '')}</textarea></label>
          <label>Consideraciones<textarea id="pd-consideraciones" rows="3" placeholder="Si se deja vacío, el documento trae el texto estándar.">${pdEsc(p.consideraciones || '')}</textarea></label>
          <label>Compromisos de mejora <span class="pd-pista">(solo salen en la invitación al mejoramiento y en el llamado de atención)</span><textarea id="pd-compromisos" rows="2">${pdEsc(p.compromisos || '')}</textarea></label>
          <label>Numerales del RIT en que se funda la sanción<input type="text" id="pd-numerales" value="${pdEsc(numerales)}" /></label>
          <div id="pd-bloque-suspension" class="fieldset-grid hidden">
            <label>Días de suspensión<input type="number" id="pd-dias" min="1" max="90" step="1" value="${pdEsc(diasOk)}" /></label>
            <label>Inicio<input type="date" id="pd-ini-sancion" value="${p.fecha_inicio_sancion || ''}" /></label>
            <label>Fin<input type="date" id="pd-fin-sancion" value="${p.fecha_fin_sancion || ''}" /></label>
            <label>Reintegro<input type="date" id="pd-reintegro" value="${p.fecha_reintegro || ''}" /></label>
            <!-- RIT art. 106 num. 9: el recurso se presenta "ante la misma
                 area que notifico la sancion", que es la que firma el
                 documento, y el termino es de 1 dia contado desde la
                 notificacion -- dia corrido, no habil: el RIT dice "dias
                 habiles" cuando lo son, y aca no lo dice. -->
            <label>Recurso ante<input type="text" id="pd-recurso-ante" value="${pdEsc(p.recurso_ante || this._areaQueNotifica())}" /></label>
            <label>Días para el recurso<input type="number" id="pd-recurso-dias" min="1" max="30" step="1" value="${pdEsc(p.recurso_dias || '1')}" /></label>
          </div>
          ${diasRaro ? `<p class="form-msg${diasIlegible ? ' error' : ''}">El programa anterior traía «${pdEsc(diasCrudo)}» en los días de suspensión.${diasIlegible ? ' No se pudo leer como un número de días: escribe el correcto antes de emitir la sanción.' : ''}</p>` : ''}
          <label>Estado del proceso<select id="pd-estado">${sel(p.estado, [
            { v: 'citacion', t: 'Citación a descargos' }, { v: 'descargos', t: 'Descargos rendidos' },
            { v: 'decision', t: 'Con decisión' }, { v: 'finalizado', t: 'Finalizado' },
            { v: 'cancelado', t: 'Cancelado' },
          ])}</select></label>
          <div><button type="submit" class="btn-secondary">Guardar decisión</button><p id="pd-msg-decision" class="form-msg"></p></div>
        </form>
      </div>`;
  },

  _toggleSuspension() {
    const tipo = document.getElementById('pd-decision-tipo').value;
    document.getElementById('pd-bloque-suspension').classList.toggle('hidden', tipo !== 'suspension');
  },

  // Contrasta la decisión elegida con la escala del Art. 108 para la vez que
  // le corresponde a esta persona POR ESTA FALTA.
  //
  // Avisa, no bloquea. La sanción la decide Gestión Humana con los
  // antecedentes delante, y hay motivos legítimos para apartarse de la
  // escala -- atenuantes, acuerdos, un hecho que no encaja del todo. Lo que
  // no puede pasar es apartarse sin darse cuenta.
  _avisarEscala(p) {
    const caja = document.getElementById('pd-escala-aviso');
    if (!caja) return;
    const poner = (texto, clase) => { caja.textContent = texto; caja.className = 'form-msg ' + clase; };

    const elegida = document.getElementById('pd-decision-tipo').value;
    if (!elegida) { caja.textContent = ''; caja.className = 'form-msg'; return; }

    const escala = pdEscalaDe(p);
    const conteo = pdVezPorFalta(p, this._procesos);
    if (!escala || !conteo || !conteo.falta) {
      poner('Este proceso no dice en qué falta del Art. 108 se funda, así que no se puede'
        + ' contrastar con la escala del RIT. Clasifícala con «Editar» para que el sistema pueda ayudarte.', '');
      return;
    }

    const veces = ['primera', 'segunda', 'tercera', 'cuarta'];
    const disponibles = escala.filter((s) => s && String(s).trim()).length;
    const nombre = (v) => (PD_DECISIONES.find((d) => d.valor === v) || {}).label || v;
    const coletilla = conteo.sinClasificar
      ? ` (y ${conteo.sinClasificar} proceso(s) suyo(s) sin clasificar que no se pudieron contar)`
      : '';
    const base = `Es la ${veces[Math.min(conteo.vez, 4) - 1]} vez de esta persona por esta falta${coletilla}. `;

    if (conteo.vez > disponibles) {
      poner(base + 'La escala del Art. 108 no prevé otra vez más para esta falta: las anteriores'
        + ' ya llegaban hasta la sanción máxima.', 'error');
      return;
    }

    const texto = escala[conteo.vez - 1] || '';
    const esperada = pdDecisionDeEscala(texto);
    if (!esperada) {
      poner(base + 'No se pudo leer qué sanción prevé la escala para esta vez.', '');
      return;
    }

    const dif = PD_GRAVEDAD[elegida] - PD_GRAVEDAD[esperada.tipo];
    if (dif > 0) {
      poner(base + `El Art. 108 prevé «${texto}» y estás imponiendo ${nombre(elegida).toLowerCase()},`
        + ' que es MÁS GRAVE. Si es a propósito, déjalo explicado en las consideraciones.', 'error');
      return;
    }
    if (dif < 0) {
      poner(base + `El Art. 108 prevé «${texto}» y estás imponiendo algo más leve. Se puede,`
        + ' pero conviene que quede explicado en las consideraciones.', '');
      return;
    }
    if (elegida === 'suspension' && esperada.dias) {
      const puestos = Number(document.getElementById('pd-dias').value);
      if (puestos && puestos !== esperada.dias) {
        poner(base + `El Art. 108 prevé ${esperada.dias} día(s) de suspensión y pusiste ${puestos}.`, 'error');
        return;
      }
    }
    poner(base + `Coincide con lo que prevé el Art. 108: «${texto}».`, 'success');
  },

  // ---- Documentos --------------------------------------------------------

  // Quien firma los documentos disciplinarios.
  //
  // Primero, quien Gestión Humana marcó en su ficha (Empleados → la persona →
  // «Firma para documentos»). Eso es una decisión escrita, y es la única de
  // las tres que alguien tomó a propósito.
  //
  // Las dos búsquedas por cargo se quedan debajo, de respaldo, para mientras
  // nadie esté marcado. Pero adivinar por el cargo es frágil y ya falló:
  // dependía de que alguien hubiera escrito «procesos disciplinarios» o
  // «gestión humana» en esa casilla, y a quien de verdad cita a descargos el
  // cargo podía decirle otra cosa. Así fue como la citación salió firmada por
  // quien no era, sin que nada lo avisara.
  _firmante() {
    const activos = (this._empleados || []).filter((e) => e.activo);
    return activos.find((e) => e.firma_disciplinarios)
      || activos.find((e) => /procesos?\s+disciplinarios?/i.test(e.cargo || ''))
      || activos.find((e) => /gesti[oó]n\s+humana/i.test(e.cargo || ''))
      || null;
  },

  // El RIT no nombra un area fija para el recurso: dice "la misma area que
  // notifico la sancion" (art. 106 num. 9). La que notifica es la que firma,
  // asi que se propone el cargo del firmante y no una constante.
  _areaQueNotifica() {
    const f = this._firmante();
    return (f && f.cargo) ? f.cargo : PD_CARGO_FIRMA;
  },

  // Traduce una fila del ERP al objeto que esperan las plantillas portadas
  // (nombres del programa viejo: fechaCitacion, horaCitacion, ...). Es el
  // único punto de contacto entre los dos mundos; las plantillas no se tocan.
  _aProcesoDoc(p, firmaTrabajador) {
    return {
      nombre: p.empleado_nombre || '',
      cc: p.empleado_cedula || '',
      cargo: p.empleado_cargo || '',
      area: p.empleado_area || '',
      interno: p.empleado_interno || '',
      ruta: p.empleado_ruta || '',
      propietario: p.vehiculo_propietario || '',
      celular: p.celular || '',
      correoNotificacion: p.correo || '',
      motivo: p.motivo || '',
      reglamento: p.normas || '',
      pruebas: p.pruebas_texto || '',
      falta: p.falta || '',
      fechaHechos: p.fecha_hechos || '',
      fechaConocimiento: p.fecha_conocimiento || '',
      fechaCitacion: p.fecha_citacion || '',
      horaCitacion: pdHora(p.hora_citacion),
      asistencia: p.asistencia || '',
      fechaActaDescargos: p.fecha_descargos || '',
      horaActaDescargos: pdHora(p.hora_descargos_inicio),
      horaDiligenciamiento: pdHora(p.hora_descargos_fin),
      acta: p.acta_descargos || '',
      // El cuestionario estructurado. La plantilla lo prefiere sobre `acta`
      // cuando viene con algo; los 298 procesos que solo tienen texto libre
      // llegan con la lista vacía y se imprimen igual que siempre.
      preguntas: (p.preguntas || [])
        .slice()
        .sort((a, b) => (a.orden || 0) - (b.orden || 0))
        .map((q) => ({ pregunta: q.pregunta || '', respuesta: q.respuesta || '' })),
      disciplinario: p.dirige_descargos || '',
      tipoDecision: p.tipo_decision || '',
      antecedentes: p.antecedentes || '',
      resumenDescargos: p.resumen_descargos || '',
      consideraciones: p.consideraciones || '',
      compromisos: p.compromisos || '',
      numeralesSancion: p.numerales_sancion || '',
      diasSuspension: p.dias_suspension || '',
      fechaInicioSancion: p.fecha_inicio_sancion || '',
      fechaFinSancion: p.fecha_fin_sancion || '',
      fechaReintegro: p.fecha_reintegro || '',
      recursoAnte: p.recurso_ante || '',
      recursoDias: p.recurso_dias || '',
      ...firmaTrabajador,
    };
  },

  // Se pregunta porque el documento AFIRMA la asistencia, no por llenar un
  // campo. Ojo con dos cosas al tocar esto: este modal reemplaza la ficha
  // (comparten #modal-body), así que quien llama tiene que reponerla; y la
  // promesa se resuelve dentro del clic de un botón, que es la activación
  // que después abre la ventana del documento.
  _pedirAsistencia(p) {
    return new Promise((resolve) => {
      const backdrop = document.getElementById('modal-backdrop');
      const quien = p.empleado_nombre || p.empleado_cedula || 'este proceso';
      document.getElementById('modal-body').innerHTML = `
        <div class="modal-section">
          <h3 class="modal-section-title">¿Compareció a la diligencia?</h3>
          <p class="prose-p">De <strong>${pdEsc(quien)}</strong> no hay constancia de si asistió a la diligencia de descargos${p.fecha_citacion ? ` citada para el ${pdEsc(pdFecha(p.fecha_citacion))}` : ''}.</p>
          <p class="muted">El documento afirma que el trabajador compareció, así que no se puede imprimir sin saberlo. La respuesta queda guardada en el proceso.</p>
          <div style="display:flex; gap:0.6rem; flex-wrap:wrap">
            <button type="button" id="pd-asis-si">Sí compareció</button>
            <button type="button" class="btn-secondary" id="pd-asis-no">No compareció</button>
            <button type="button" class="btn-secondary" id="pd-asis-cancelar">Cancelar</button>
          </div>
        </div>`;
      backdrop.classList.remove('hidden');

      // La × del modal y el clic en el fondo los maneja js/app.js, que solo
      // le pone la clase `hidden` al backdrop. Si se cerraba por ahí, esta
      // promesa se quedaba sin resolver PARA SIEMPRE y _generarDocumento
      // colgado: clic en la ×, desaparece todo, y nunca vuelve a pasar nada.
      // Se vigila la clase en vez de engancharse a cada forma de cerrar,
      // que hoy son tres (×, fondo, Cancelar) y mañana pueden ser más.
      let vigia = null;
      const cerrar = (valor) => {
        if (vigia) vigia.disconnect();
        resolve(valor);
      };
      vigia = new MutationObserver(() => {
        if (backdrop.classList.contains('hidden')) cerrar('cerrado');
      });
      vigia.observe(backdrop, { attributes: true, attributeFilter: ['class'] });

      document.getElementById('pd-asis-si').addEventListener('click', () => cerrar('si'));
      document.getElementById('pd-asis-no').addEventListener('click', () => cerrar('no'));
      document.getElementById('pd-asis-cancelar').addEventListener('click', () => cerrar('cancelar'));
    });
  },

  // ---- Notificación por link ---------------------------------------------

  _urlNotificacion(token) {
    return `${location.origin}${location.pathname.replace(/[^/]*$/, '')}notificacion.html?t=${encodeURIComponent(token)}`;
  },

  async _cargarNotificaciones(p) {
    const caja = document.getElementById('pd-notif-lista');
    if (!caja) return;
    this._notifProceso = p;

    // Primero se van a buscar los resultados de los envíos que quedaron
    // encolados: net.http_post no devuelve el resultado, aparece después. Si
    // esto falla no importa -- se pinta con el estado que haya.
    try {
      await DB.refrescarEnviosProceso(p.id);
    } catch (err) {
      /* se pinta con lo que esté guardado */
    }

    let lista;
    try {
      lista = await DB.getNotificacionesProceso(p.id);
    } catch (err) {
      // La ficha pudo cerrarse mientras llegaba la respuesta.
      if (!document.getElementById('pd-notif-lista')) return;
      document.getElementById('pd-notif-lista').innerHTML =
        `<p class="form-msg error" style="margin:0.8rem 0 0">${pdEsc(pdMensajeError(err))}</p>`;
      return;
    }
    if (!document.getElementById('pd-notif-lista')) return;
    this._notifs = lista;
    this._pintarNotificaciones();
  },

  // Lo que se muestra de cada notificación es su DESENLACE, no lo que se
  // pidió: firmada, negada, abierta sin responder, o ni abierta. Decir
  // "enviada" y nada más es justo lo que hoy no sirve de nada.
  _pintarNotificaciones() {
    const caja = document.getElementById('pd-notif-lista');
    if (!caja) return;
    const lista = this._notifs || [];

    if (!lista.length) {
      caja.innerHTML = '<p class="muted" style="margin:0.8rem 0 0">Todavía no se ha notificado nada por este medio.</p>';
      return;
    }

    caja.innerHTML = lista.map((n) => {
      const cual = { decision: 'Decisión', descargos: 'Acta de descargos', recordatorio: 'Recordatorio de la cita' }[n.documento]
        || 'Citación';
      const tags = [];
      let detalle;

      if (n.firmada_at) {
        tags.push('<span class="tag completo">Firmada</span>');
        detalle = `Firmó el recibido el ${pdEsc(pdFechaHoraBogota(n.firmada_at))}.`;
      } else if (n.rechazada_at) {
        tags.push('<span class="tag pendiente">No quiso firmar</span>');
        detalle = `El ${pdEsc(pdFechaHoraBogota(n.rechazada_at))} se negó a firmar.`
          + (n.rechazo_motivo ? ` Dijo: «${pdEsc(n.rechazo_motivo)}»` : ' No dio motivo.')
          + ' La notificación vale igual (Art. 106 num. 10 del RIT).';
      } else if (n.anulada_at) {
        tags.push('<span class="tag anulado-tag">Anulada</span>');
        detalle = `El link se apagó el ${pdEsc(pdFechaHoraBogota(n.anulada_at))}`
          + (n.anulada_por_email ? ` (${pdEsc(n.anulada_por_email)})` : '') + '.';
      } else if (n.vencida) {
        tags.push('<span class="tag anulado-tag">Vencida</span>');
        detalle = 'El link venció sin que lo firmara. Si hace falta la constancia, hay que notificar otra vez o entregarlo en físico.';
      } else if (n.primer_ingreso_at) {
        tags.push('<span class="tag pendiente">Abierta, sin firmar</span>');
        detalle = `Lo abrió el ${pdEsc(pdFechaHoraBogota(n.primer_ingreso_at))}`
          + (n.ingresos > 1 ? ` y volvió ${n.ingresos - 1} ${n.ingresos - 1 === 1 ? 'vez' : 'veces'}` : '')
          + ', pero todavía no ha firmado.';
      } else {
        tags.push('<span class="tag anulado-tag">Sin abrir</span>');
        detalle = 'Todavía no ha abierto el link.';
      }

      const envio = this._etiquetaEnvio(n);
      const viva = !n.firmada_at && !n.rechazada_at && !n.anulada_at && !n.vencida;
      // Lo que cuenta es si bajó el Word, no que estuviera disponible.
      let archivo = '';
      if (n.tiene_archivo) {
        archivo = n.archivo_descargas > 0
          ? `Descargó el Word ${n.archivo_descargas === 1 ? 'una vez' : `${n.archivo_descargas} veces`}`
            + (n.archivo_primera_descarga_at ? ` (la primera, el ${pdEsc(pdFechaHoraBogota(n.archivo_primera_descarga_at))})` : '') + '.'
          : 'Todavía no ha descargado el Word.';
      }

      return `<div class="pd-notif">
        <div class="pd-notif-cab">
          <strong>${pdEsc(cual)}</strong>
          <span class="pd-notif-fecha">${pdEsc(pdFechaHoraBogota(n.created_at))}</span>
          ${tags.join('')}
        </div>
        <p class="pd-notif-detalle">${detalle}</p>
        <p class="pd-notif-envio">${envio}</p>
        ${archivo ? `<p class="pd-notif-envio">${archivo}</p>` : ''}
        <div class="pd-notif-acciones">
          ${viva ? `<button type="button" class="btn-primary btn-sm" data-pd-wa="${pdEsc(n.token)}">Mandar por WhatsApp</button>` : ''}
          ${viva ? `<button type="button" class="btn-secondary btn-sm" data-pd-copiar="${pdEsc(n.token)}">Copiar el link</button>` : ''}
          <button type="button" class="btn-secondary btn-sm" data-pd-ver-notif="${pdEsc(n.id)}">Ver lo que se le mandó</button>
          ${viva ? `<button type="button" class="btn-secondary btn-sm" data-pd-anular="${pdEsc(n.id)}">Apagar el link</button>` : ''}
        </div>
      </div>`;
    }).join('');

    caja.querySelectorAll('[data-pd-wa]').forEach((b) => {
      b.addEventListener('click', () => this._whatsappNotificacion(b.dataset.pdWa));
    });
    caja.querySelectorAll('[data-pd-copiar]').forEach((b) => {
      b.addEventListener('click', () => this._copiarLinkNotificacion(b.dataset.pdCopiar, b));
    });
    caja.querySelectorAll('[data-pd-anular]').forEach((b) => {
      b.addEventListener('click', () => this._anularNotificacion(b.dataset.pdAnular));
    });
    caja.querySelectorAll('[data-pd-ver-notif]').forEach((b) => {
      b.addEventListener('click', () => this._verDocumentoNotificado(b.dataset.pdVerNotif));
    });
  },

  // Por dónde salió, y si salió. El destino viene tapado desde el servidor.
  // Con el correo una notificación puede tener envíos por dos canales: se
  // muestra el último de cada uno. `envios` no existe si la base todavía no
  // tiene sql/pd_correo_citacion_2026-12-29.sql: entonces, el último envío.
  _etiquetaEnvio(n) {
    const sinRegistro = 'No quedó registro del envío. El link sirve igual: cópialo y mándalo.';
    if (!Array.isArray(n.envios)) {
      return this._etiquetaUnEnvio({ canal: n.canal, estado: n.envio_estado, destino_tapado: n.destino_tapado,
        destino_fuente: n.destino_fuente, error: n.envio_error }) || sinRegistro;
    }
    const vistos = new Set();
    const lineas = [];
    n.envios.forEach((e) => {   // vienen del más nuevo al más viejo
      if (!e || vistos.has(e.canal)) return;
      vistos.add(e.canal);
      const linea = this._etiquetaUnEnvio(e);
      if (linea) lineas.push(linea);
    });
    return lineas.length ? lineas.join('<br>') : sinRegistro;
  },

  _etiquetaUnEnvio(e) {
    if (!e.canal) return '';
    // '(sin correo)' es lo que guarda la base cuando no había a dónde mandarlo.
    const tapado = e.destino_tapado && !String(e.destino_tapado).startsWith('(') ? pdEsc(e.destino_tapado) : '';
    if (e.canal === 'correo') {
      const a = tapado ? ` a ${tapado}` : '';
      const fuente = e.destino_fuente === 'expediente' ? ' (el correo del expediente, puede estar viejo)'
        : e.destino_fuente === 'hoja_de_vida' ? ' (el de la hoja de vida)' : '';
      // Pabbly contesta que RECIBIÓ el pedido. Que el correo llegó a la
      // bandeja no lo confirma nadie: decir "entregado" sería inventarlo.
      if (['aceptado', 'entregado', 'leido'].includes(e.estado)) {
        return `Correo enviado${a}${fuente}: Pabbly lo recibió para mandarlo. Que llegó a la bandeja no lo confirma nadie; lo que sí queda es si abre el link.`;
      }
      if (e.estado === 'encolado') return `Correo en camino${a}${fuente}. Todavía no hay confirmación de Pabbly.`;
      return `No se pudo enviar el correo${a}: ${pdEsc(e.error || 'sin detalle')} Copia el link y mándalo tú.`;
    }
    const donde = tapado ? ` al ${tapado}` : '';
    const fuente = e.destino_fuente === 'agenda' ? ' (el número que confirmó en el biométrico)'
      : e.destino_fuente === 'hoja_de_vida' ? ' (el número de la hoja de vida, puede estar viejo)' : '';
    if (e.estado === 'aceptado') return `WhatsApp enviado${donde}${fuente}.`;
    if (e.estado === 'entregado') return `WhatsApp entregado${donde}${fuente}.`;
    if (e.estado === 'leido') return `WhatsApp leído${donde}${fuente}.`;
    if (e.estado === 'encolado') return `WhatsApp en camino${donde}${fuente}. Todavía no hay confirmación.`;
    return `No se pudo enviar por WhatsApp${donde}: ${pdEsc(e.error || 'sin detalle')} `
      + 'Copia el link y mándalo tú.';
  },

  // Resuelve el celular y abre WhatsApp con el link ya escrito. Devuelve
  // false cuando no se pudo, para que quien llama ofrezca copiar el link a
  // mano en vez de dejar a la persona sin salida.
  async _mandarPorWhatsapp(proceso, url, motivo = '') {
    let datos;
    try {
      datos = await DB.getWhatsappProceso(proceso.id);
    } catch (err) {
      if (/42501|permiso/i.test(String(err.message || err))) {
        alert('Tu cuenta no tiene permiso para ver los datos de contacto de los procesos.');
      }
      return false;
    }
    if (!datos || !datos.ok) {
      if (datos && datos.motivo === 'sin_celular') {
        alert('Esta persona no tiene celular en ninguna parte: ni en la agenda del biométrico, '
          + 'ni en la hoja de vida, ni en el expediente. Cárgaselo en Empleados y vuelve a intentar.');
      }
      return false;
    }
    if (!confirm((motivo ? `${motivo}\n\n` : '') + WhatsappPD.confirmacion(datos))) return false;
    if (!WhatsappPD.abrir(datos, url)) {
      alert('El navegador bloqueó la ventana de WhatsApp. Permite las ventanas emergentes '
        + 'de esta página, o copia el link y mándalo a mano.');
      return false;
    }
    return true;
  },

  // Desde una notificación que ya existe: el link ya está hecho.
  async _whatsappNotificacion(token) {
    // El proceso de la ficha abierta lo guarda _cargarNotificaciones.
    const p = this._notifProceso;
    if (!p) return;
    await this._mandarPorWhatsapp(p, this._urlNotificacion(token));
  },

  async _copiarLinkNotificacion(token, boton) {
    const url = this._urlNotificacion(token);
    const antes = boton.textContent;
    try {
      await navigator.clipboard.writeText(url);
      boton.textContent = 'Copiado';
    } catch (err) {
      // Sin permiso de portapapeles (o en una pestaña sin foco) no se puede
      // copiar: se muestra el link para copiarlo a mano, que es mejor que
      // decir "no se pudo" y dejarlo sin salida.
      window.prompt('Copia el link y mándalo por WhatsApp:', url);
      boton.textContent = antes;
      return;
    }
    setTimeout(() => { boton.textContent = antes; }, 1800);
  },
  // PD_DOCS tiene tres plantillas: la citación, el acta y la decisión (que
  // llama "sancion"). En la base el documento notificado se llama por lo que
  // es -- citacion o decision --, así que acá se traduce. Son dos nombres para
  // lo mismo y no se unifican: el de la base es el del RIT, y el de PD_DOCS
  // viene del programa anterior, donde ya hay 471 procesos escritos.
  _PLANTILLA: { citacion: 'citacion', descargos: 'acta', decision: 'sancion', recordatorio: 'recordatorio' },

  // El tope del documento que se puede notificar. Una citación con las seis
  // pruebas incrustadas pesa un par de megas; por encima de esto la persona
  // estaría bajando un documento imposible por datos móviles, y la base lo
  // rechaza. En ese caso se entrega en físico.
  _TOPE_DOC: 6000000,

  async _notificar(p, documento) {
    const plantilla = this._PLANTILLA[documento];
    if (!plantilla) return;
    const cual = { decision: 'la decisión', descargos: 'el acta de la diligencia de descargos',
      recordatorio: 'el recordatorio de su diligencia' }[documento]
      || 'la citación';

    // Un recordatorio sin fecha de cita no recuerda nada: diria "su
    // diligencia es el ____ a las ____". Y uno de una cita que ya paso
    // manda a la persona a una reunion que no existe.
    if (documento === 'recordatorio') {
      const cita = String(p.fecha_citacion || '').slice(0, 10);
      if (!cita) {
        alert('Este proceso todavía no tiene fecha de citación. Ponle fecha y hora en el paso 1 '
          + 'antes de mandar el recordatorio.');
        return;
      }
      const hoy = AgendaDiligencias.hoyIso();
      if (cita < hoy) {
        alert(`La diligencia era el ${cita}, que ya pasó. Un recordatorio de una cita vencida `
          + 'manda a la persona a una reunión que no existe. Si se reprogramó, cambia primero '
          + 'la fecha en el paso 1.');
        return;
      }
      if (!String(p.hora_citacion || '').trim()
          && !confirm('Este proceso no tiene hora de citación, así que el recordatorio va a decir '
            + '«a las ____». ¿Lo mandas igual?')) return;
    }

    if (documento === 'decision' && !String(p.tipo_decision || '').trim()) {
      alert('Primero hay que registrar la decisión en el paso 3. Sin eso no hay documento que notificar.');
      return;
    }
    // El acta AFIRMA que la persona compareció (o que no lo hizo). Mandarla
    // a firmar sin eso registrado seria pedirle que firme un documento que
    // afirma un hecho que nadie anotó.
    if (documento === 'descargos' && !String(p.asistencia || '').trim()) {
      alert('Falta registrar si el trabajador compareció a la diligencia. '
        + 'Está en el paso 2, en «¿Compareció?».');
      return;
    }
    // Un acta de comparecencia sin cuestionario es una hoja que dice que la
    // diligencia se hizo y no muestra ni una pregunta. Firmarla no prueba
    // nada y deja escrito que no se le preguntó nada.
    if (documento === 'descargos' && p.asistencia === 'si'
        && !(p.preguntas || []).length && !String(p.acta_descargos || '').trim()) {
      alert('El acta no tiene ni una pregunta escrita. Llena el cuestionario del paso 2 '
        + 'antes de mandarla a firmar: un acta en blanco firmada deja escrito que no se le preguntó nada.');
      return;
    }
    // El acta y la decisión AFIRMAN que la persona compareció. Notificar una
    // decisión sin saberlo mandaría un documento que afirma un hecho que
    // nadie registró -- el mismo motivo por el que PD_DOCS se niega a armarlo.
    if (documento === 'decision' && !String(p.asistencia || '').trim()) {
      alert('Falta registrar si el trabajador compareció a la diligencia. '
        + 'Genera primero el acta desde Documentos: ahí se pregunta y queda guardado.');
      return;
    }

    const previa = (this._notifs || []).find((n) => n.documento === documento
      && !n.firmada_at && !n.rechazada_at && !n.anulada_at && !n.vencida);

    if (!confirm(`Se le va a mandar ${cual} a ${p.empleado_nombre || 'esta persona'} por WhatsApp.\n\n`
      + 'El mensaje no cuenta de qué se trata: lleva un link que solo se abre con su cédula. '
      + ({
        descargos: 'Ahí lee el acta completa, pregunta por pregunta, y la firma. Su firma dice que eso es lo que declaró.',
        recordatorio: 'Ahí ve el día, la hora y dónde es la diligencia, y puede dejar constancia de que quedó enterado. '
          + 'No repite los cargos ni reemplaza la citación.',
      }[documento] || 'Ahí lee el documento y firma el recibido, y queda la hora del servidor.')
      + '\n\n'
      + 'El link dura 30 días.'
      + (previa ? '\n\nOJO: ya hay un link de este mismo documento sin firmar. Se va a apagar y queda solo el nuevo.' : '')
      + '\n\n¿Seguir?')) return;

    Loading.show('Armando el documento…');
    let titulo, html;
    try {
      const { cf, datos } = await this._armarDocumento(p, plantilla);
      const armado = window.PD_DOCS.construir(plantilla, datos, cf);
      titulo = armado.titulo;
      html = window.PD_DOCS.documentoHTML(armado.titulo, armado.cuerpo, armado.showTitle, cf);
    } catch (err) {
      Loading.hide();
      alert('No se pudo armar el documento: ' + (err.message || err));
      return;
    }

    if (html.length > this._TOPE_DOC) {
      Loading.hide();
      alert(`El documento pesa ${pdPeso(html.length)} y no se puede mandar por este medio: `
        + 'son demasiadas pruebas incrustadas. Entrégalo en físico, o quita alguna prueba '
        + 'de las que no sean imprescindibles y vuelve a intentar.');
      return;
    }

    Loading.setMessage('Notificando…');
    let r;
    try {
      r = await DB.notificarProcesoDisciplinario(p.id, documento, titulo, html);
    } catch (err) {
      Loading.hide();
      alert(/42501|permiso/i.test(String(err.message || err))
        ? 'Tu cuenta no tiene permiso para notificar procesos disciplinarios. '
          + 'Pídele a Gestión Humana que te lo habilite en Usuarios.'
        : 'No se pudo notificar: ' + pdMensajeError(err));
      return;
    }
    Loading.hide();

    if (!r || !r.ok) {
      const motivos = {
        documento_invalido: 'Ese documento no se puede notificar por este medio.',
        documento_vacio: 'El documento salió vacío. Avisa de esto antes de volver a intentar.',
        proceso_no_existe: 'El proceso ya no existe. Recarga la pantalla.',
        sin_cedula: 'Este proceso no tiene la cédula de la persona, y sin ella el link no se puede abrir.',
      };
      alert(motivos[r && r.motivo] || 'No se pudo notificar.');
      return;
    }

    // Se informa lo que PASÓ, no lo que se pidió. Si WhatsApp no salió, lo
    // que sirve es el link para mandarlo a mano -- no un "listo" que deje
    // creyendo que la persona ya fue notificada.
    const url = this._urlNotificacion(r.token);
    if (r.enviado) {
      alert('Listo: el mensaje salió por WhatsApp.\n\n'
        + 'Mientras la persona no responda, el estado queda abajo, y ahí mismo está el link '
        + 'por si hace falta reenviarlo a mano.');
    } else {
      const porque = {
        wati_apagado: 'El envío automático por WhatsApp todavía no está encendido (falta la plantilla aprobada).',
        sin_celular: 'Esta persona no tiene celular registrado, ni en la agenda del biométrico ni en la hoja de vida.',
        sin_credenciales: 'No están las credenciales de WhatsApp.',
      }[r.motivo_envio] || 'El envío automático falló.';
      // Antes esto era solo un prompt para copiar el link a mano. Ahora se
      // ofrece abrir WhatsApp de una vez: es el mismo envío manual, sin el
      // paso de copiar y pegar, y sin esperar la plantilla de Meta. Si no se
      // puede (sin celular, o ventana bloqueada), queda el prompt de siempre.
      const mandado = await this._mandarPorWhatsapp(p, url,
        porque + ' La notificación SÍ quedó creada.');
      if (!mandado) {
        window.prompt(porque + ' La notificación SÍ quedó creada: copia este link y mándaselo tú '
          + 'por WhatsApp o por donde lo tengas.', url);
      }
    }

    await this._cargarNotificaciones(p);
  },

  // ---- La citación por CORREO (v1.271.0) -----------------------------------
  // Va el Word que subió Gestión Humana, ya revisado. El correo y la página
  // del link llevan el texto de ESE Word (no el de PD_DOCS, que dice otra
  // cosa), y la página deja descargarlo con la cédula. A qué correo sale lo
  // decide la base, no esta pantalla. Ver sql/pd_correo_citacion_2026-12-29.sql.
  _TOPE_WORD: 25 * 1024 * 1024,
  // El link firmado del Word dura más que el de la notificación (30 días):
  // la base no lo acepta si vence antes.
  _DIAS_ARCHIVO: 31,
  _NOMBRE_WORD: 'Citacion_a_descargos_COMBUSES.docx',
  _TITULO_CORREO: 'Citación a diligencia de descargos',

  // Al abrir la ficha: a dónde saldría, antes de que alguien suba el Word
  // para nada.
  async _cargarCorreoDestino(p) {
    const linea = document.getElementById('pd-correo-destino');
    if (!linea) return;
    this._correoPara = p.id;
    let d;
    try {
      d = await DB.getCorreoProceso(p.id);
    } catch (err) {
      if (this._correoPara !== p.id || !document.getElementById('pd-correo-destino')) return;
      linea.textContent = /42501|permiso/i.test(String(err.message || err))
        ? 'Tu cuenta no puede ver a qué correo saldría la citación.'
        : 'No se pudo averiguar el correo de la persona.';
      return;
    }
    if (this._correoPara !== p.id || !document.getElementById('pd-correo-destino')) return;
    if (d && d.ok) {
      linea.innerHTML = `Saldría a <strong>${pdEsc(d.tapado)}</strong> (${d.fuente === 'expediente'
        ? 'el correo que quedó en el expediente' : 'el correo de la hoja de vida'}).`;
      return;
    }
    linea.textContent = this._porQueNoCorreo(d);
    linea.classList.add('pd-correo-no');
    const boton = document.getElementById('pd-citacion-correo');
    if (boton) {
      boton.disabled = true;
      boton.title = 'Esta persona no tiene un correo al que se le pueda mandar';
    }
  },

  _porQueNoCorreo(d) {
    const donde = d && d.fuente === 'expediente' ? 'el que quedó en el expediente' : 'el de la hoja de vida';
    const tapado = d && d.tapado ? ` (${d.tapado}, ${donde})` : '';
    switch (d && d.motivo) {
      case 'sin_correo':
        return 'Esta persona no tiene correo ni en la hoja de vida ni en el expediente. '
          + 'Cárgaselo en Empleados y vuelve a abrir la ficha.';
      case 'correo_invalido':
        return `El correo de esta persona está mal escrito${tapado}. Corrígelo en Empleados y vuelve a abrir la ficha.`;
      case 'correo_compartido': {
        const otros = Number(d.otros) || 1;
        return `El correo de esta persona${tapado} también lo ${otros === 1 ? 'tiene otra persona activa' : `tienen otras ${otros} personas activas`} `
          + 'en su hoja de vida: la citación le podría llegar a alguien más, así que no se manda. '
          + 'Corrige el correo en Empleados, o notifícala por WhatsApp o en físico.';
      }
      case 'sin_cedula':
        return 'Este proceso no tiene la cédula de la persona: sin ella no se sabe su correo ni se abre el link.';
      case 'proceso_no_existe':
        return 'El proceso ya no existe. Recarga la pantalla.';
      default:
        return 'No se pudo averiguar el correo de la persona.';
    }
  },

  // El recuadro con la fecha va arriba en el correo. Sale del proceso, pero
  // solo si el Word dice la misma fecha: un correo con una fecha arriba y otra
  // en el texto de la citación es peor que uno sin recuadro.
  _citaDelCorreo(p, leido, avisos) {
    const F = window.FechasProceso;
    const iso = String(p.fecha_citacion || '').slice(0, 10);
    if (!iso || !F || !F.textoCorto(iso)) {
      avisos.push('El proceso no tiene la fecha de la diligencia: el correo no lleva el recuadro con la fecha '
        + '(la fecha va en el texto del Word).');
      return { cita: '', pasada: false };
    }
    const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/\s+/g, ' ');
    if (!norm(leido.textoPlano).includes(norm(F.textoCorto(iso)))) {
      avisos.push(`La fecha de la diligencia que tiene el proceso (${F.texto(iso)}) no aparece en el Word. `
        + 'El correo no lleva el recuadro con la fecha: revisa cuál de las dos es la buena antes de enviar.');
      return { cita: '', pasada: false };
    }
    const hora = window.DatosCitacion ? DatosCitacion.horaColombiana(p.hora_citacion) : '';
    return {
      cita: F.texto(iso) + (hora ? ` a las ${hora}` : ''),
      pasada: iso < AgendaDiligencias.hoyIso(),
      fecha: F.texto(iso),
    };
  },

  _fechaCortaBogota(fecha) {
    return fecha.toLocaleDateString('es-CO', {
      timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', year: 'numeric',
    });
  },

  async _huellaArchivo(buf) {
    const h = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, '0')).join('');
  },

  async _enviarCitacionCorreo(p, archivo) {
    if (this._enviandoCorreo) return;
    this._enviandoCorreo = true;
    let cargando = false;
    const cargar = (m) => {
      if (cargando) Loading.setMessage(m);
      else { Loading.show(m); cargando = true; }
    };
    const soltar = () => {
      if (cargando) { Loading.hide(); cargando = false; }
    };
    try {
      await this._enviarCitacionCorreoPasos(p, archivo, cargar, soltar);
    } finally {
      soltar();
      this._enviandoCorreo = false;
    }
  },

  async _enviarCitacionCorreoPasos(p, archivo, cargar, soltar) {
    if (typeof CorreoCitacion === 'undefined') {
      alert('No cargó la parte del ERP que arma el correo. Recarga la página (Ctrl+F5) e intenta de nuevo.');
      return;
    }
    if (!/\.docx$/i.test(archivo.name || '')) {
      alert('Tiene que ser el Word (.docx). Si lo tienes en .doc o en PDF, ábrelo en Word y guárdalo '
        + 'como «Documento de Word (.docx)».');
      return;
    }
    if (archivo.size > this._TOPE_WORD) {
      alert(`El Word pesa ${pdPeso(archivo.size)} y el tope es 25 MB. Reduce las fotos del anexo `
        + '(en Word: Archivo › Comprimir imágenes) y vuelve a subirlo.');
      return;
    }

    // 1. A dónde sale. Se vuelve a preguntar aunque la ficha ya lo diga: el
    //    correo pudo cambiar mientras estaba abierta.
    cargar('Revisando el correo de la persona…');
    let dest;
    try {
      dest = await DB.getCorreoProceso(p.id);
    } catch (err) {
      soltar();
      alert(/42501|permiso/i.test(String(err.message || err))
        ? 'Tu cuenta no tiene permiso para ver los datos de contacto de los procesos.'
        : 'No se pudo averiguar el correo de la persona: ' + pdMensajeError(err));
      return;
    }
    if (!dest || !dest.ok) {
      soltar();
      alert(this._porQueNoCorreo(dest));
      return;
    }

    // 2. Que sea la citación de ESTA persona y que esté terminada.
    cargar('Leyendo el Word…');
    let leido;
    try {
      leido = await CorreoCitacion.leerDocx(archivo);
    } catch (err) {
      soltar();
      alert('No se pudo leer el Word: ' + (err.message || err)
        + '\n\nRevisa que sea un .docx que abra bien en Word.');
      return;
    }
    soltar();
    const problemas = CorreoCitacion.verificar(leido, { cedula: p.empleado_cedula, nombre: p.empleado_nombre });
    if (problemas.length) {
      alert('Este Word todavía no se puede mandar:\n\n• ' + problemas.join('\n\n• '));
      return;
    }

    const avisos = [];
    const { cita, pasada, fecha } = this._citaDelCorreo(p, leido, avisos);
    if (pasada) {
      alert(`La diligencia es el ${fecha}, que ya pasó. Una citación a una diligencia vencida manda a la `
        + 'persona a una reunión que no existe. Si se reprogramó, cambia la fecha en el paso 1 y en el Word.');
      return;
    }
    const firmada = (this._notifs || []).find((n) => n.documento === 'citacion' && n.firmada_at);
    if (firmada) {
      avisos.push(`Esta persona ya firmó el recibido de una citación (${pdFechaHoraBogota(firmada.firmada_at)}). `
        + 'Envía esta solo si es una citación nueva o corregida.');
    }
    const viva = (this._notifs || []).find((n) => n.documento === 'citacion'
      && !n.firmada_at && !n.rechazada_at && !n.anulada_at && !n.vencida);
    if (viva) avisos.push('Ya hay un link de la citación sin firmar. Al enviar se apaga y queda solo el de este correo.');

    // 3. La vista previa, con el destino tapado.
    const muestra = CorreoCitacion.armar({
      nombre: p.empleado_nombre, cuerpoHtml: leido.html, cuerpoTexto: leido.texto,
      link: '#', vence: this._fechaCortaBogota(new Date(Date.now() + 30 * 86400000)),
      cita, imagenes: leido.imagenes,
    });
    if (muestra.html.length > 300000) {
      alert(`El correo quedaría de ${pdPeso(muestra.html.length)}, y el tope es 300 KB. `
        + 'El texto del Word es demasiado largo para un correo: entrégala por WhatsApp o en físico.');
      return;
    }
    if (muestra.html.length > 95000) {
      avisos.push('El correo es largo: Gmail lo va a recortar y la persona tendrá que tocar «Ver mensaje completo». '
        + 'El botón para descargar va arriba, así que se ve igual.');
    }
    if (!(await this._previaCorreo({ dest, archivo, asunto: muestra.asunto, html: muestra.html, avisos }))) return;

    // 4. La página del link: el mismo texto, con las fotos del anexo.
    cargar('Preparando el documento del link…');
    let pagina;
    try {
      const conFotos = await CorreoCitacion.leerDocx(archivo, { imagenes: true });
      pagina = CorreoCitacion.paginaHtml(this._TITULO_CORREO, conFotos.html);
      if (pagina.length > this._TOPE_DOC) {
        pagina = CorreoCitacion.paginaHtml(this._TITULO_CORREO, leido.html
          + '<p style="margin-top:16px;color:#4a5a53"><em>Las imágenes del anexo están en el Word, '
          + 'que se descarga con el botón «Descargar la citación (Word)».</em></p>');
      }
    } catch (err) {
      soltar();
      alert('No se pudo preparar el documento del link: ' + (err.message || err));
      return;
    }

    // 5. El Word al bucket ANTES de crear la notificación: si la subida
    //    falla no queda un link a medias.
    cargar('Subiendo el Word…');
    let ruta, url, huella, expira, buf;
    try {
      buf = await archivo.arrayBuffer();
      huella = await this._huellaArchivo(buf);
      const idArchivo = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      ruta = await DB.subirCitacionNotificacion(p.id, idArchivo, archivo);
      // Se calcula ANTES de firmar: así lo que se guarda vence un poco antes
      // que el link de verdad, nunca después.
      expira = new Date(Date.now() + this._DIAS_ARCHIVO * 86400000).toISOString();
      url = await DB.firmarCitacionNotificacion(ruta, this._DIAS_ARCHIVO * 86400, this._NOMBRE_WORD);
    } catch (err) {
      soltar();
      alert((/42501|permiso|row-level|security|403/i.test(String(err.message || err))
        ? 'Tu cuenta no tiene permiso para subir archivos a los procesos disciplinarios.'
        : 'No se pudo subir el Word: ' + pdMensajeError(err)) + '\n\nNo se mandó nada.');
      return;
    }

    // 6. La notificación (el link). Apaga la citación anterior sin firmar.
    cargar('Creando el link…');
    let r;
    try {
      r = await DB.notificarProcesoDisciplinario(p.id, 'citacion', this._TITULO_CORREO, pagina);
    } catch (err) {
      soltar();
      alert(/42501|permiso/i.test(String(err.message || err))
        ? 'Tu cuenta no tiene permiso para notificar procesos disciplinarios. '
          + 'Pídele a Gestión Humana que te lo habilite en Usuarios.'
        : 'No se pudo crear el link: ' + pdMensajeError(err) + '\n\nNo se mandó el correo.');
      return;
    }
    if (!r || !r.ok) {
      soltar();
      alert(({
        documento_invalido: 'Ese documento no se puede notificar por este medio.',
        documento_vacio: 'El documento salió vacío. Avisa de esto antes de volver a intentar.',
        proceso_no_existe: 'El proceso ya no existe. Recarga la pantalla.',
        sin_cedula: 'Este proceso no tiene la cédula de la persona, y sin ella el link no se puede abrir.',
      }[r && r.motivo] || 'No se pudo crear el link.') + '\n\nNo se mandó el correo.');
      return;
    }
    const linkUrl = this._urlNotificacion(r.token);

    // 7. El Word, pegado a esa notificación.
    cargar('Guardando el Word en el link…');
    let a;
    try {
      a = await DB.adjuntarArchivoNotificacion(r.id, {
        ruta, nombre: this._NOMBRE_WORD, url, expira, huella, bytes: buf.byteLength,
      });
    } catch (err) {
      a = { ok: false, motivo: pdMensajeError(err) };
    }
    if (!a || !a.ok) {
      soltar();
      const porque = {
        url_invalida: 'el link de descarga no es el del archivo que se subió',
        url_corta: 'el link de descarga vence antes que la notificación',
        ruta_invalida: 'el archivo quedó en una carpeta que no es la del proceso',
        huella_invalida: 'la huella del archivo salió mal',
        no_viva: 'el link ya se apagó',
        vencida: 'el link ya venció',
      }[a && a.motivo] || (a && a.motivo) || 'sin detalle';
      alert(`El link quedó creado pero no se le pudo pegar el Word (${porque}), así que NO se mandó el correo.\n\n`
        + 'Vuelve a intentarlo: se apaga este link y se hace uno nuevo.');
      await this._cargarNotificaciones(p);
      return;
    }

    // 8. El correo. Las marcas {{LINK}} y {{VENCE}} las pone la base.
    cargar('Enviando el correo…');
    const correo = CorreoCitacion.armar({
      nombre: p.empleado_nombre, cuerpoHtml: leido.html, cuerpoTexto: leido.texto,
      link: '{{LINK}}', vence: '{{VENCE}}', cita, imagenes: leido.imagenes,
    });
    let c;
    try {
      c = await DB.notificarCorreoProceso(r.id, correo.asunto, correo.html, correo.texto);
    } catch (err) {
      c = { ok: false, motivo: 'excepcion', detalle: pdMensajeError(err) };
    }
    soltar();

    const tambienWa = r.enviado ? '\n\nTambién salió por WhatsApp, con el mismo link.' : '';
    if (c && c.ok && c.enviado) {
      // Se dice lo que pasó: quedó en manos de Pabbly. Que llegue a la
      // bandeja no lo confirma nadie.
      const listo = `Listo: el correo quedó en camino a ${c.destino_tapado}.${tambienWa}\n\n`
        + 'Abajo queda el estado. Cuando Pabbly confirme que lo recibió dirá «Pabbly lo recibió»; '
        + 'que llegó a la bandeja no lo confirma nadie. Lo que sí queda es cuándo abre el link, si '
        + 'descarga el Word y si firma.';
      let wa = null;
      if (!r.enviado) {
        try { wa = await DB.getWhatsappProceso(p.id); } catch (err) { wa = null; }
      }
      if (wa && wa.ok) {
        if (confirm(listo + '\n\n¿Le mandas también el link por WhatsApp?\n\n' + WhatsappPD.confirmacion(wa))
            && !WhatsappPD.abrir(wa, linkUrl)) {
          alert('El navegador bloqueó la ventana de WhatsApp. Permite las ventanas emergentes '
            + 'de esta página, o copia el link desde la lista de abajo.');
        }
      } else {
        alert(listo);
      }
    } else if (c && c.ok) {
      const porque = {
        sin_webhook: 'El envío de correos todavía no está conectado: falta el webhook de Pabbly en la base.',
        error_envio: 'El correo falló al salir hacia Pabbly.',
        sin_correo: 'La persona no tiene correo.',
        correo_invalido: 'El correo de la persona está mal escrito.',
        correo_compartido: 'Ese correo lo tiene otra persona activa: la citación le llegaría a ella.',
      }[c.motivo] || 'El correo no salió.';
      const mandado = r.enviado ? true : await this._mandarPorWhatsapp(p, linkUrl,
        porque + ' La notificación SÍ quedó creada, con el Word para descargar.');
      if (r.enviado) {
        alert(porque + ' La notificación SÍ quedó creada, y salió por WhatsApp.');
      } else if (!mandado) {
        window.prompt(porque + ' La notificación SÍ quedó creada, con el Word: copia este link y '
          + 'mándaselo tú por donde lo tengas.', linkUrl);
      }
    } else {
      const porque = {
        ya_enviado_recien: 'Ya salió un correo de esta citación hace menos de dos minutos.',
        sin_archivo: 'El link no tiene el Word pegado.',
        html_sin_link: 'El correo salió sin el botón del link.',
        html_muy_grande: 'El correo es demasiado grande.',
        asunto_invalido: 'El asunto del correo salió vacío.',
        no_viva: 'El link ya se apagó.',
        vencida: 'El link ya venció.',
        no_existe: 'La notificación ya no existe.',
        excepcion: `Error: ${c && c.detalle}`,
      }[c && c.motivo] || 'No se pudo mandar el correo.';
      window.prompt(porque + ' La notificación SÍ quedó creada, con el Word: copia este link y '
        + 'mándaselo tú, o vuelve a intentar.', linkUrl);
    }

    await this._cargarNotificaciones(p);
  },

  // La vista previa: el correo tal como le llega. Va en un iframe con sandbox
  // vacío (sin scripts ni ventanas): el texto viene de un Word que alguien
  // escribió y no tiene por qué poder correr nada.
  _previaCorreo({ dest, archivo, asunto, html, avisos }) {
    return new Promise((resolve) => {
      const fondo = document.createElement('div');
      fondo.className = 'pd-previa';
      fondo.setAttribute('role', 'dialog');
      fondo.setAttribute('aria-modal', 'true');
      fondo.setAttribute('aria-labelledby', 'pd-previa-titulo');
      const fuente = dest.fuente === 'expediente' ? 'el correo que quedó en el expediente' : 'el correo de la hoja de vida';
      fondo.innerHTML = `<div class="pd-previa-caja">
        <div class="pd-previa-cab">
          <h3 id="pd-previa-titulo">Así le llega el correo</h3>
          <dl class="pd-previa-datos">
            <div><dt>Para</dt><dd>${pdEsc(dest.tapado)} <span class="muted">(${fuente})</span></dd></div>
            <div><dt>Asunto</dt><dd>${pdEsc(asunto)}</dd></div>
            <div><dt>Word</dt><dd>${pdEsc(archivo.name)} · ${pdEsc(pdPeso(archivo.size))}</dd></div>
          </dl>
          ${avisos.length ? `<ul class="pd-previa-avisos">${avisos.map((x) => `<li>${pdEsc(x)}</li>`).join('')}</ul>` : ''}
        </div>
        <div class="pd-previa-marco"><iframe sandbox="" title="Vista previa del correo"></iframe></div>
        <div class="pd-previa-pie">
          <span class="muted pd-previa-nota">Acá el botón del correo no abre nada; en el correo de verdad lleva al link de la notificación.</span>
          <button type="button" class="btn-secondary" data-previa="no">Cancelar</button>
          <button type="button" class="btn-primary" data-previa="si">Enviar el correo</button>
        </div>
      </div>`;
      fondo.querySelector('iframe').srcdoc = html;
      const tecla = (ev) => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
          cerrar(false);
        }
      };
      const cerrar = (valor) => {
        document.removeEventListener('keydown', tecla, true);
        fondo.remove();
        resolve(valor);
      };
      document.addEventListener('keydown', tecla, true);
      fondo.querySelector('[data-previa="no"]').addEventListener('click', () => cerrar(false));
      fondo.querySelector('[data-previa="si"]').addEventListener('click', () => cerrar(true));
      document.body.appendChild(fondo);
      fondo.querySelector('[data-previa="no"]').focus();
    });
  },

  async _anularNotificacion(id) {
    if (!confirm('El link deja de abrirse y la persona ya no podrá firmar por ahí.\n\n'
      + 'Lo que ya se mandó NO se deshace: queda el registro de que se notificó. '
      + 'Esto se usa cuando el documento salió con un error y hay que mandar otro.\n\n'
      + '¿Apagar el link?')) return;

    let r;
    try {
      r = await DB.anularNotificacionProceso(id);
    } catch (err) {
      alert(/42501|permiso/i.test(String(err.message || err))
        ? 'Tu cuenta no tiene permiso para apagar links de notificación.'
        : 'No se pudo apagar: ' + pdMensajeError(err));
      return;
    }
    if (!r || !r.ok) {
      alert({
        ya_firmada: 'No se puede apagar: la persona ya firmó el recibido. Esa firma es la constancia y no se borra.',
        ya_anulada: 'Ese link ya estaba apagado.',
        no_existe: 'Esa notificación ya no existe. Recarga la pantalla.',
      }[r && r.motivo] || 'No se pudo apagar el link.');
    }
    // El proceso de la ficha abierta lo guarda _cargarNotificaciones: la lista
    // se pinta sin él a la vista, y sin esto no habría a qué recargar.
    if (this._notifProceso) await this._cargarNotificaciones(this._notifProceso);
  },

  // Lo que se le mandó, con su huella. Va en un iframe con sandbox y sin
  // allow-scripts, igual que en la página del trabajador: el documento lleva
  // texto que alguien escribió en un formulario, y no tiene por qué poder
  // correr nada.
  async _verDocumentoNotificado(id) {
    const ventana = window.open('', '_blank');
    if (!ventana) {
      alert('El navegador bloqueó la ventana emergente. Habilítala para este sitio e intenta de nuevo.');
      return;
    }
    ventana.document.write('<p style="font-family:Arial,Helvetica,sans-serif;padding:2rem;color:#445">Abriendo…</p>');

    let r;
    try {
      r = await DB.getNotificacionDocumento(id);
    } catch (err) {
      ventana.document.body.innerHTML =
        `<p style="font-family:Arial,Helvetica,sans-serif;padding:2rem;color:#a4262c">${pdEsc(pdMensajeError(err))}</p>`;
      return;
    }
    if (!r || !r.ok) {
      ventana.document.body.innerHTML =
        '<p style="font-family:Arial,Helvetica,sans-serif;padding:2rem;color:#a4262c">Esa notificación ya no existe.</p>';
      return;
    }

    const estado = r.firmada_at ? `Firmada el ${pdFechaHoraBogota(r.firmada_at)}`
      : r.rechazada_at ? `Se negó a firmar el ${pdFechaHoraBogota(r.rechazada_at)}`
        + (r.rechazo_motivo ? ` — «${r.rechazo_motivo}»` : '')
      : 'Sin firmar';

    ventana.document.open();
    ventana.document.write([
      '<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8">',
      `<title>${pdEsc(r.titulo || 'Documento notificado')}</title>`,
      '<style>body{margin:0;font-family:Arial,Helvetica,sans-serif;background:#dde3ec}',
      '.cab{padding:14px 18px;background:#fff;border-bottom:1px solid #cbd5e1;font-size:13px;color:#334155}',
      '.cab strong{display:block;font-size:15px;color:#0f172a;margin-bottom:3px}',
      '.cab code{font-size:11px;color:#64748b;word-break:break-all}',
      'iframe{display:block;width:100%;height:calc(100vh - 92px);border:0;background:#fff}</style>',
      '</head><body><div class="cab">',
      `<strong>${pdEsc(r.titulo || 'Documento')} — ${pdEsc(estado)}</strong>`,
      `Notificado a ${pdEsc(r.destinatario || '—')} el ${pdEsc(pdFechaHoraBogota(r.created_at))}.`,
      `<br><code>Huella SHA-256 del documento: ${pdEsc(r.huella || '—')}</code>`,
      '</div>',
      `<iframe sandbox="allow-same-origin" srcdoc="${pdEsc(r.html || '')}"></iframe>`,
      '</body></html>',
    ].join(''));
    ventana.document.close();
  },
  // Arma el documento: quién firma, el membrete, los datos del proceso y, en
  // la citación, el anexo con las pruebas incrustadas.
  //
  // Está aparte de _generarDocumento porque ahora hay dos destinos para el
  // mismo documento -- la ventana de impresión y la notificación por link --
  // y lo que se notifica tiene que ser exactamente lo que se imprime. Con el
  // armado duplicado, la primera corrección a una de las dos copias dejaría
  // al trabajador firmando un documento distinto del que queda en la carpeta.
  async _armarDocumento(p, tipo) {
    const firmante = this._firmante();
    // La firma va incrustada como data URI y NO como enlace del bucket, por la
    // misma razón que las evidencias (ver más abajo): el enlace firmado expira
    // en una hora. Mientras el documento se imprimía de inmediato eso no se
    // notaba; una notificación guarda el documento y se abre días después, y
    // con el enlace quedaría firmada por un cuadro roto.
    let firmaImg = null;
    if (firmante?.firma_url) {
      try {
        const urlFirma = await DB.getSignedUrl('firmas', firmante.firma_url);
        firmaImg = await imagenComoDataUri(urlFirma, 1100, 0.9, 'image/png');
      } catch {
        firmaImg = null;   // sin firma guardada se deja el espacio en blanco
      }
    }

    // El membrete. Todos los formatos que usa Gestion Humana salen en hoja
    // membreteada; estos salian en blanco porque la plantilla ya sabia
    // pintarlo (cf.logo) pero nadie se lo pasaba. Si todavia no hay logo
    // subido, dataUri() devuelve null y el documento sale como hasta hoy.
    let logoUri = null;
    try {
      if (typeof LogoEmpresa !== 'undefined') logoUri = await LogoEmpresa.dataUri();
    } catch {
      logoUri = null;
    }

    const cf = {
      empresa: PD_EMPRESA,
      ciudad: PD_CIUDAD,
      responsable: p.responsable || PD_CARGO_FIRMA,
      nombreFirma: firmante ? firmante.nombre : '',
      cargoFirma: firmante ? firmante.cargo : PD_CARGO_FIRMA,
      firmaImg,
      logo: logoUri,
    };

    const datos = this._aProcesoDoc(p, {});

    // El anexo de evidencias, solo en la citación: es ahí donde las pruebas
    // se "ponen de presente" para que el trabajador pueda controvertirlas
    // (art. 106 del RIT). Nombrarlas sin mostrarlas no es ponerlas de
    // presente.
    //
    // Van incrustadas como data URI y no como enlace al bucket: el enlace
    // firmado expira en una hora y el documento se quedaba sin evidencia al
    // reabrirlo, y html2canvas deja en blanco lo que venga de otro dominio.
    if (tipo === 'citacion') {
      // La letra sale del ORDEN, acá, que es donde está la lista completa.
      // No se guarda en la base a propósito: así borrar una prueba del
      // medio no puede dejar dos "b)" ni un hueco en la serie.
      // El informe FO-GH-06 va PRIMERO: el formato aprobado lo cita como
      // prueba a) de toda citación, porque es el papel con el que la
      // empresa se enteró de los hechos.
      const delInforme = await this._pruebasDelInforme(p);
      const adjuntos = delInforme
        .concat(pdOrdenarPruebas(p.pruebas || []).map((a) => ({
          fila: a,
          descripcion: a.descripcion || '',
          archivo: a.archivo_nombre || a.archivo_url || '',
          esImagen: pdEsImagen(a.archivo_nombre || a.archivo_url),
        })))
        // La letra se pone al final, sobre la lista ya completa y ordenada:
        // ponerla antes de juntar las dos listas dejaba dos "a)".
        .map((x, i) => Object.assign({}, x, { letra: pdLetra(i) }));
      datos.pruebasLista = adjuntos.map((x) => ({
        letra: x.letra, descripcion: x.descripcion,
        archivo: x.archivo, esImagen: x.esImagen,
      }));
      datos.evidencias = [];
      const imagenes = adjuntos.filter((x) => x.esImagen);
      let hechas = 0;
      if (imagenes.length) Loading.show(`Preparando prueba… 1 de ${imagenes.length}`);
      try {
        for (const x of imagenes) {
          Loading.setMessage(`Preparando prueba… ${hechas + 1} de ${imagenes.length}`);
          try {
            const url = await DB.getSignedUrl(x.bucket || 'procesos-disciplinarios',
                                              x.fila.archivo_url);
            datos.evidencias.push({
              src: await imagenComoDataUri(url),
              letra: x.letra,
              // Lo que se lee bajo la foto es QUÉ ES, no cómo se llama el
              // archivo. Si nadie la describió, el nombre es mejor que nada.
              leyenda: x.descripcion || x.archivo,
            });
          } catch {
            // Una prueba que no se pudo leer no bota la citación: se queda
            // en la lista con su letra, marcada, y el documento sale con
            // las demás. Callarlo sería imprimir un anexo al que le falta
            // una letra sin decir por qué.
            const enLista = datos.pruebasLista.find((y) => y.letra === x.letra);
            if (enLista) {
              enLista.esImagen = false;
              enLista.descripcion = (x.descripcion || x.archivo)
                + ' — no se pudo incrustar la imagen; se pone de presente en la diligencia';
            }
          }
          hechas += 1;
        }
      } finally {
        if (imagenes.length) Loading.hide();
      }
    }
    return { cf, datos };
  },
  async _generarDocumento(p, tipo) {
    // La citación YA NO sale de acá. El kit de Gestión Humana prohíbe
    // producirla con HTML -- es lo que reportaron como "sale sin el formato
    // correcto" -- y la hace la Edge Function, montando el cuerpo dentro de
    // la hoja membrete (ver _citacionWord).
    //
    // Esto revienta en vez de imprimir: el camino de HTML sigue escrito más
    // abajo porque el acta y la decisión lo usan, y un botón que vuelva a
    // apuntar acá con 'citacion' sacaría otra vez el documento equivocado,
    // sin que nadie lo note hasta que lo vea Gestión Humana.
    if (tipo === 'citacion') {
      throw new Error('La citación se genera con _citacionWord(): el formato '
        + 'aprobado sale de la hoja membrete, no de HTML.');
    }
    let asistenciaNueva = null;
    if (tipo !== 'citacion' && !String(p.asistencia || '').trim()) {
      if (String(p.acta_descargos || '').trim()) {
        // Hay acta con el cuestionario y las respuestas de la diligencia:
        // eso ES la constancia de que compareció, no hace falta preguntar.
        // Son 60 de los importados; se deja escrito lo que ya estaba dicho.
        asistenciaNueva = 'si';
      } else {
        const respuesta = await this._pedirAsistencia(p);
        if (respuesta !== 'si' && respuesta !== 'no') {
          // "Cancelar" vuelve a la ficha que el modal tapó; cerrar con la ×
          // o con el fondo se respeta como lo que es, un cerrar, y no se
          // reabre nada encima.
          if (respuesta === 'cancelar') this._verDetalle(p);
          return;
        }
        asistenciaNueva = respuesta;
      }
      p = { ...p, asistencia: asistenciaNueva };
      // Reponer la ficha ANTES de abrir la ventana: _verDetalle es
      // sincrónico y no gasta la activación del clic; el guardado sí, y por
      // eso va después del window.open.
      this._verDetalle(p);
    }

    // El popup se abre en el mismo tick del clic; después de un await el
    // navegador lo bloquea por no venir de una acción del usuario.
    const ventana = window.open('', '_blank');
    if (!ventana) {
      alert('El navegador bloqueó la ventana emergente. Habilítala para este sitio e intenta de nuevo.');
      return;
    }
    ventana.document.write('<p style="font-family:Arial,Helvetica,sans-serif;padding:2rem;color:#445">Generando documento…</p>');

    // Acá y no antes: guardar va a la red, y una ida a la red le consume al
    // clic la activación con la que se abre la ventana. Si el guardado
    // falla, el documento sale bien igual -- el dato lo acabó de dar la
    // persona -- y la próxima vez se vuelve a preguntar.
    if (asistenciaNueva) {
      try {
        await DB.guardarProcesoDisciplinario({ asistencia: asistenciaNueva }, p.id);
        this._load();
      } catch {
        /* se imprime igual; lo que no quedó es el dato escrito */
      }
    }

    const { cf, datos } = await this._armarDocumento(p, tipo);

    let armado;
    try {
      armado = window.PD_DOCS.construir(tipo, datos, cf);
    } catch (err) {
      // La ventana ya dice "Generando documento…"; sin esto se quedaría ahí
      // para siempre y el motivo no llegaría a ninguna parte.
      ventana.document.write(`<p style="font-family:Arial,Helvetica,sans-serif;padding:2rem;color:#a4262c">${pdEsc(err.message || 'No se pudo armar el documento.')}</p>`);
      ventana.document.close();
      return;
    }
    const { titulo, cuerpo, showTitle } = armado;

    // Los márgenes del documento viven en el @page de PRINT_CSS, y la hoja de
    // paginaImprimible fija @page margin 0 -- se reponen como padding de la
    // hoja para que el PDF salga con los mismos márgenes de siempre.
    const estilos = `${window.PD_DOCS.PRINT_CSS}
  body { padding: 26px 16px; background: #dde3ec; }
  .page { padding: 2cm 1.7cm 2.4cm; }
  .print-actions button { font-size: 14px; }`;

    const html = paginaImprimible({
      titulo,
      estilos,
      // El membrete va acá y no en documentoInner porque esta ruta arma su
      // propia hoja para paginaImprimible. Sin esta línea cf.logo viajaba
      // hasta la plantilla y nadie lo pintaba.
      cuerpoHtml: `<div class="doc-wrap">${cf.logo ? `<div class="doc-header"><img src="${cf.logo}" alt="logo"></div>` : ''}${showTitle ? `<h1>${pdEsc(titulo)}</h1>` : ''}${cuerpo}</div>`,
      archivo: `${slugArchivo(titulo)}-${slugArchivo(p.empleado_nombre || p.empleado_cedula)}.pdf`,
    });

    ventana.document.open();
    ventana.document.write(html);
    ventana.document.close();
  },

  // ---- Pruebas -----------------------------------------------------------

  async _verPrueba(path) {
    try {
      const url = await DB.getSignedUrl('procesos-disciplinarios', path);
      window.open(url, '_blank', 'noopener');
    } catch (err) {
      alert('No se pudo abrir el archivo: ' + pdMensajeError(err));
    }
  },

  // El informe de origen, como prueba a), y sus archivos detrás.
  //
  // Si el informe no se puede leer -- otro módulo, otro permiso, o se borró
  // -- la citación NO sale sin prueba a) en silencio: lo dice. El formato
  // aprobado afirma que la prueba a) es el informe, y una citación que
  // afirma eso y no lo lleva es justo la contradicción que sirve para pedir
  // la nulidad de la sanción.
  async _pruebasDelInforme(p) {
    if (!p.informe_id) return [];
    let informe = null;
    try {
      informe = await DB.getInformeDisciplinario(p.informe_id);
    } catch {
      return [{
        fila: {}, descripcion: 'Informe disciplinario (FO-GH-06) que dio origen al '
          + 'proceso — no se pudo traer del sistema; se pone de presente en la diligencia',
        archivo: '', esImagen: false,
      }];
    }
    const quien = informe.creado_por_nombre || informe.creado_por_email || '';
    const salida = [{
      fila: {},
      descripcion: `Informe disciplinario (FO-GH-06) de los hechos del ${pdFecha(informe.fecha_hechos)}`
        + (quien ? `, reportados por ${quien}` : ''),
      archivo: '',
      esImagen: false,
    }];
    (informe.archivos || []).forEach((a) => {
      salida.push({
        fila: a,
        // Las fotos del informe viven en su propio bucket.
        bucket: 'informes-disciplinarios',
        // Sin el nombre del archivo: lo pone el documento entre
        // parentesis, y repetirlo salia 'foto.jpg (foto.jpg)'.
        descripcion: 'Evidencia del informe disciplinario',
        archivo: a.archivo_nombre || a.archivo_url || '',
        esImagen: pdEsImagen(a.archivo_nombre || a.archivo_url),
      });
    });
    return salida;
  },

  // Las fotos se ven en la ficha sin tener que abrirlas una por una: con
  // seis pruebas, comprobar que la foto correcta quedó en la letra correcta
  // eran seis pestañas.
  async _pintarMiniaturas(p) {
    for (const a of pdOrdenarPruebas(p.pruebas || [])) {
      if (!pdEsImagen(a.archivo_nombre || a.archivo_url)) continue;
      const caja = document.querySelector(`[data-vista="${CSS.escape(a.archivo_url)}"]`);
      if (!caja) continue;
      try {
        const url = await DB.getSignedUrl('procesos-disciplinarios', a.archivo_url);
        // La ficha puede haberse cerrado mientras llegaba la firma.
        if (!caja.isConnected) return;
        caja.innerHTML = `<img src="${url}" alt="Prueba" class="pd-prueba-mini">`;
      } catch {
        // Una foto que no se puede mostrar no deja la ficha a medias: se
        // queda con su rótulo y el botón «Ver» sigue estando.
        if (caja.isConnected) caja.innerHTML = '<span class="pd-prueba-tipo">foto</span>';
      }
    }
  },

  async _guardarDescripcionPrueba(p, pruebaId, texto) {
    try {
      await DB.actualizarPruebaProceso(pruebaId, { descripcion: texto.trim() || null });
      const fila = (p.pruebas || []).find((x) => x.id === pruebaId);
      if (fila) fila.descripcion = texto.trim() || null;
    } catch (err) {
      alert('No se pudo guardar la descripción: ' + pdMensajeError(err));
    }
  },

  // Mover una prueba cambia su letra, y la letra es con la que el resto del
  // expediente se refiere a ella. Se renumera la lista entera: intercambiar
  // solo dos `orden` deja empates en las pruebas que vienen de antes de
  // esta pantalla, donde todas valen 0.
  async _moverPrueba(p, pruebaId, paso) {
    const lista = pdOrdenarPruebas(p.pruebas || []);
    const i = lista.findIndex((x) => x.id === pruebaId);
    const j = i + paso;
    if (i === -1 || j < 0 || j >= lista.length) return;
    const movida = lista.splice(i, 1)[0];
    lista.splice(j, 0, movida);
    Loading.show('Reordenando…');
    try {
      for (let k = 0; k < lista.length; k += 1) {
        if (lista[k].orden !== k) {
          await DB.actualizarPruebaProceso(lista[k].id, { orden: k });
          lista[k].orden = k;
        }
      }
      await this._abrirDetalle(p.id);
    } catch (err) {
      alert('No se pudo reordenar: ' + pdMensajeError(err));
    } finally {
      Loading.hide();
    }
  },

  async _subirPruebas(p, files) {
    if (!files || !files.length) return;
    Loading.show('Subiendo pruebas…');
    try {
      // Las nuevas van al final de la lista, no todas con orden 0: si no,
      // qué letra le toca a cada una lo decide el orden en que la base de
      // datos devuelva las filas.
      let siguiente = (p.pruebas || []).reduce((m, x) => Math.max(m, (x.orden || 0) + 1), 0);
      for (const file of files) {
        await DB.subirPruebaProceso(p.id, file, siguiente);
        siguiente += 1;
      }
      await this._load();
      await this._abrirDetalle(p.id);
    } catch (err) {
      alert('No se pudo subir: ' + pdMensajeError(err));
    } finally {
      Loading.hide();
    }
  },

  // ---- Las pruebas que se adjuntan en el formulario ----------------------

  _agregarPruebasNuevas(files) {
    Array.from(files || []).forEach((file) => {
      this._pruebaSeq += 1;
      const item = { clave: `n${this._pruebaSeq}`, file, descripcion: '', url: null };
      // La miniatura sale del archivo que ya esta en el navegador: todavia
      // no hay nada subido que firmar.
      if (pdEsImagen(file.name)) item.url = URL.createObjectURL(file);
      this._pruebasNuevas.push(item);
    });
    this._pintarPruebasNuevas();
  },

  _quitarPruebaNueva(clave) {
    const i = this._pruebasNuevas.findIndex((x) => x.clave === clave);
    if (i === -1) return;
    if (this._pruebasNuevas[i].url) URL.revokeObjectURL(this._pruebasNuevas[i].url);
    this._pruebasNuevas.splice(i, 1);
    this._pintarPruebasNuevas();
  },

  _moverPruebaNueva(clave, paso) {
    const i = this._pruebasNuevas.findIndex((x) => x.clave === clave);
    const j = i + Number(paso);
    if (i === -1 || j < 0 || j >= this._pruebasNuevas.length) return;
    const [x] = this._pruebasNuevas.splice(i, 1);
    this._pruebasNuevas.splice(j, 0, x);
    this._pintarPruebasNuevas();
  },

  _limpiarPruebasNuevas() {
    this._pruebasNuevas.forEach((x) => { if (x.url) URL.revokeObjectURL(x.url); });
    this._pruebasNuevas = [];
    const campo = document.getElementById('pd-prueba-nueva');
    if (campo) campo.value = '';
    this._pintarPruebasNuevas();
  },

  // Se numeran, NO se les pone letra. La letra depende de si el proceso
  // queda enlazado a un informe: la a) es del informe y sus evidencias van
  // delante. Poner "a)" aca seria escribir una letra que el documento no le
  // va a dar a esa foto.
  _pintarPruebasNuevas() {
    const caja = document.getElementById('pd-pruebas-nuevas-lista');
    if (!caja) return;
    const total = this._pruebasNuevas.length;
    caja.innerHTML = this._pruebasNuevas.map((x, i) => {
      const peso = pdPeso(x.file.size);
      const tipo = pdEsVideo(x.file.name) ? 'video' : (pdEsImagen(x.file.name) ? 'foto' : 'PDF');
      return `
      <div class="pd-prueba" data-nueva="${pdEsc(x.clave)}">
        <span class="pd-prueba-letra">${i + 1}.</span>
        <span class="pd-prueba-vista">${x.url
          ? `<img src="${pdEsc(x.url)}" alt="Prueba" class="pd-prueba-mini">`
          : `<span class="pd-prueba-tipo">${tipo}</span>`}</span>
        <span class="pd-prueba-datos">
          <input type="text" class="pd-prueba-desc" data-desc-nueva="${pdEsc(x.clave)}"
                 value="${pdEsc(x.descripcion)}"
                 placeholder="Qué es esta prueba — es lo que se imprime en la citación" />
          <span class="pd-prueba-archivo">${pdEsc(x.file.name)}${peso ? ` · ${peso}` : ''}</span>
        </span>
        <span class="pd-prueba-botones">
          ${i > 0 ? `<button type="button" class="btn-secondary" data-subir-nueva="${pdEsc(x.clave)}" title="Subirla">↑</button>` : ''}
          ${i < total - 1 ? `<button type="button" class="btn-secondary" data-bajar-nueva="${pdEsc(x.clave)}" title="Bajarla">↓</button>` : ''}
          <button type="button" class="btn-secondary" data-quitar-nueva="${pdEsc(x.clave)}" style="color:var(--danger-text)">Quitar</button>
        </span>
      </div>`;
    }).join('');

    // La descripcion se guarda mientras se escribe, no al salir del campo:
    // mover o quitar una prueba vuelve a pintar la lista, y lo que no este
    // en el estado se pierde sin que nadie lo note.
    caja.querySelectorAll('[data-desc-nueva]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const x = this._pruebasNuevas.find((y) => y.clave === inp.dataset.descNueva);
        if (x) x.descripcion = inp.value;
      });
    });
    caja.querySelectorAll('[data-quitar-nueva]').forEach((b) => {
      b.addEventListener('click', () => this._quitarPruebaNueva(b.dataset.quitarNueva));
    });
    caja.querySelectorAll('[data-subir-nueva]').forEach((b) => {
      b.addEventListener('click', () => this._moverPruebaNueva(b.dataset.subirNueva, -1));
    });
    caja.querySelectorAll('[data-bajar-nueva]').forEach((b) => {
      b.addEventListener('click', () => this._moverPruebaNueva(b.dataset.bajarNueva, 1));
    });
  },

  // ---- Los hechos de la citación ----------------------------------------
  //
  // El formato aprobado pide UN HECHO POR CADA FALTA, numerado, con un título
  // en negrita que empieza por «Presunto» o «Presunta» y termina con la
  // fecha, seguido del relato. El campo de «Hechos reportados» de arriba es
  // uno solo y de texto libre: con varias faltas no se puede repartir sin
  // inventar, porque quién escribe la citación es quien sabe qué parte de los
  // hechos corresponde a qué falta.

  _nuevoHecho(datos = {}) {
    this._hechoSeq += 1;
    return {
      clave: `h${this._hechoSeq}`,
      titulo: datos.titulo || '',
      texto: datos.texto || '',
      falta_num: Number.isFinite(Number(datos.falta_num)) && Number(datos.falta_num) > 0
        ? Number(datos.falta_num) : null,
    };
  },

  _agregarHecho(datos) {
    this._hechos.push(this._nuevoHecho(datos));
    this._pintarHechos();
  },

  _quitarHecho(clave) {
    this._hechos = this._hechos.filter((h) => h.clave !== clave);
    this._pintarHechos();
  },

  _moverHecho(clave, paso) {
    const i = this._hechos.findIndex((h) => h.clave === clave);
    const j = i + paso;
    if (i < 0 || j < 0 || j >= this._hechos.length) return;
    const copia = this._hechos.slice();
    [copia[i], copia[j]] = [copia[j], copia[i]];
    this._hechos = copia;
    this._pintarHechos();
  },

  _limpiarHechos() {
    this._hechos = [];
    this._pintarHechos();
  },

  // Propone un hecho por cada falta marcada. El título sale de la CONDUCTA
  // que se marcó arriba, cuando la hay: así el documento dice «Presunto
  // incumplimiento del protocolo de comunicación» y no «Presunta falta del
  // artículo 108, numeral 109», que es verdad pero no se entiende.
  //
  // El relato NO se reparte: se deja vacío y la persona lo escribe. Partir el
  // texto libre de arriba en pedazos sería adivinar qué frase va con qué
  // falta, y lo que saliera mal nadie lo vería hasta que lo discutieran.
  _proponerHechos() {
    const fecha = (document.getElementById('pd-fecha-hechos') || {}).value || '';
    const cola = fecha ? ` (${window.DatosCitacion ? window.DatosCitacion.fechaCorta(fecha) : fecha})` : '';
    const porConducta = (this._conductasSel || [])
      .map((id) => (window.RIT && window.RIT.hechoDe ? window.RIT.hechoDe(id) : null))
      .filter(Boolean);

    const nuevos = [];
    this._faltasSel.forEach((n, i) => {
      // Las conductas marcadas se reparten en orden entre las faltas. Es una
      // propuesta, no una correspondencia real: la persona la corrige.
      const base = porConducta[i] || porConducta[0]
        || `Presunta falta del artículo 108, numeral ${n}`;
      nuevos.push(this._nuevoHecho({ titulo: `${base}${cola}`, falta_num: n }));
    });
    if (!nuevos.length) {
      const base = porConducta[0] || 'Presunta falta disciplinaria';
      nuevos.push(this._nuevoHecho({ titulo: `${base}${cola}` }));
    }
    // Lo que ya estuviera escrito NO se pisa: se conservan los hechos que
    // tengan relato, y se agregan los que falten.
    const conRelato = this._hechos.filter((h) => h.texto.trim());
    this._hechos = conRelato.concat(
      nuevos.filter((x) => !conRelato.some((h) => h.falta_num === x.falta_num && x.falta_num !== null)),
    );
    this._pintarHechos();
  },

  _pintarHechos() {
    const caja = document.getElementById('pd-hechos-lista');
    if (!caja) return;
    const faltas = window.CATALOGO_FALTAS || [];
    const total = this._hechos.length;
    caja.innerHTML = this._hechos.map((h, i) => {
      const f = h.falta_num ? faltas.find((x) => x.n === h.falta_num) : null;
      const malTitulo = h.titulo.trim() && !/^Presunt[oa] /.test(h.titulo.trim());
      return `
      <div class="pd-hecho" data-hecho="${pdEsc(h.clave)}">
        <span class="pd-hecho-num">${i + 1}.</span>
        <span class="pd-hecho-campos">
          <input type="text" data-hecho-titulo="${pdEsc(h.clave)}" value="${pdEsc(h.titulo)}"
                 placeholder="Presunto incumplimiento de… (25/11/2026)" />
          ${malTitulo ? '<span class="pd-hecho-aviso">El título tiene que empezar por «Presunto» o «Presunta»: mientras no haya decisión, los hechos son presuntos.</span>' : ''}
          <textarea rows="3" data-hecho-texto="${pdEsc(h.clave)}"
                    placeholder="El 25 de noviembre de 2026, siendo las 12:28, usted presuntamente…">${pdEsc(h.texto)}</textarea>
          ${h.falta_num ? `<span class="pd-hecho-falta">Falta ${h.falta_num}${f ? ` · ${pdEsc(f.d)}` : ''}</span>` : ''}
        </span>
        <span class="pd-hecho-botones">
          ${i > 0 ? `<button type="button" class="btn-secondary" data-subir-hecho="${pdEsc(h.clave)}" title="Subirlo">↑</button>` : ''}
          ${i < total - 1 ? `<button type="button" class="btn-secondary" data-bajar-hecho="${pdEsc(h.clave)}" title="Bajarlo">↓</button>` : ''}
          <button type="button" class="btn-secondary" data-quitar-hecho="${pdEsc(h.clave)}" style="color:var(--danger-text)" title="Quitarlo">✕</button>
        </span>
      </div>`;
    }).join('');

    // El título y el relato se guardan mientras se escribe, no al salir del
    // campo: mover o quitar un hecho vuelve a pintar la lista, y lo que no
    // esté en el estado se pierde sin que nadie lo note.
    caja.querySelectorAll('[data-hecho-titulo]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const h = this._hechos.find((x) => x.clave === inp.dataset.hechoTitulo);
        if (h) h.titulo = inp.value;
      });
      // El aviso de «Presunto» aparece al salir del campo, no en cada letra:
      // mientras se escribe «Pre…» todavía no está mal.
      inp.addEventListener('blur', () => { this._pintarHechos(); this._pistaHechos(); });
    });
    caja.querySelectorAll('[data-hecho-texto]').forEach((ta) => {
      ta.addEventListener('input', () => {
        const h = this._hechos.find((x) => x.clave === ta.dataset.hechoTexto);
        if (h) h.texto = ta.value;
      });
    });
    caja.querySelectorAll('[data-quitar-hecho]').forEach((b) => {
      b.addEventListener('click', () => { this._quitarHecho(b.dataset.quitarHecho); this._pistaHechos(); });
    });
    caja.querySelectorAll('[data-subir-hecho]').forEach((b) => {
      b.addEventListener('click', () => this._moverHecho(b.dataset.subirHecho, -1));
    });
    caja.querySelectorAll('[data-bajar-hecho]').forEach((b) => {
      b.addEventListener('click', () => this._moverHecho(b.dataset.bajarHecho, 1));
    });
    this._pistaHechos();
  },

  // Dice en qué queda la citación con lo que hay escrito. Sin esto, dejar la
  // caja vacía no se distingue de haberla llenado: el documento sale igual y
  // solo leyéndolo entero se nota qué trae.
  _pistaHechos() {
    const pista = document.getElementById('pd-hechos-pista');
    if (!pista) return;
    const escritos = this._hechos.filter((h) => h.titulo.trim() && h.texto.trim()).length;
    const incompletos = this._hechos.length - escritos;
    const nFaltas = this._faltasSel.length;
    if (!this._hechos.length) {
      pista.textContent = nFaltas > 1
        ? `Vacío: la citación va a contar los hechos como UNO solo, con el texto de «Hechos reportados» como relato, aunque hay ${nFaltas} faltas marcadas. El formato aprobado pide uno por falta.`
        : 'Vacío: la citación va a usar el texto de «Hechos reportados» como el relato de un único hecho.';
      pista.className = nFaltas > 1 ? 'form-msg error' : 'muted';
      return;
    }
    let texto = `${escritos} hecho${escritos === 1 ? '' : 's'} para la citación`;
    if (nFaltas) texto += `, para ${nFaltas} falta${nFaltas === 1 ? '' : 's'} marcada${nFaltas === 1 ? '' : 's'}`;
    texto += '.';
    if (incompletos) {
      texto += ` ${incompletos} sin título o sin relato: ${incompletos === 1 ? 'ese no sale' : 'esos no salen'} en el documento.`;
    }
    pista.textContent = texto;
    pista.className = incompletos ? 'form-msg error' : 'muted';
  },

  _pistaPruebas(p) {
    const pista = document.getElementById('pd-pruebas-pista');
    if (!pista) return;
    const ya = ((p && p.pruebas) || []).length;
    // El informe de origen no se sube: lo pone solo la citación. Antes se
    // subía una captura de la hoja y salía dos veces.
    const informe = ' El informe disciplinario de origen no se sube: la citaci\u00f3n lo pone solo como prueba a), con la hoja entera.';
    pista.textContent = (ya
      ? `Este proceso ya tiene ${ya} prueba${ya === 1 ? '' : 's'} adjunta${ya === 1 ? '' : 's'}; `
        + 'esas se mueven y se describen en la ficha. Las que adjuntes ac\u00e1 se agregan al final.'
      : 'Entran a la citaci\u00f3n que se genera al guardar: cada una con su letra, y las fotos en el anexo.')
      + informe;
  },

  // Sube las que esperaban y devuelve las que NO se pudieron subir. Una que
  // falle no se lleva por delante a las demas: con seis fotos, perder las
  // cinco buenas por una mala es volver a adjuntarlas todas.
  async _subirPruebasNuevas(procesoId, yaTenia) {
    const nombres = this._pruebasNuevas.map((x) => x.file.name);
    let orden = 0;
    if (yaTenia) {
      // Al editar hay pruebas de antes, y su `orden` no viene en el listado.
      // Si no se puede leer, NO se sube nada: empezar en 0 dejaria empates y
      // las letras del expediente cambiarian de prueba sin avisar.
      try {
        const actual = await DB.getProcesoDisciplinario(procesoId);
        orden = (actual.pruebas || []).reduce((m, x) => Math.max(m, (x.orden || 0) + 1), 0);
      } catch (err) {
        return nombres.map((n) => `${n}: no se pudo leer el orden de las pruebas que ya tiene `
          + `(${pdMensajeError(err)})`);
      }
    }
    const fallaron = [];
    // Suben de a una, y una foto de celular pesa varios MB: con seis
    // pruebas eso es un minuto largo de spinner quieto. El número es la
    // diferencia entre «está trabajando» y «se colgó».
    const cuantas = this._pruebasNuevas.length;
    let hechas = 0;
    for (const x of this._pruebasNuevas) {
      Loading.setMessage(cuantas === 1
        ? 'Subiendo la prueba\u2026'
        : `Subiendo prueba ${hechas + 1} de ${cuantas}\u2026`);
      try {
        await DB.subirPruebaProceso(procesoId, x.file, orden, x.descripcion.trim() || null);
        orden += 1;
      } catch (err) {
        fallaron.push(`${x.file.name}: ${pdMensajeError(err)}`);
      }
      hechas += 1;
    }
    // La lista de espera la vacia _salirDeEdicion(), que corre siempre
    // justo despues: vaciarla tambien aqui era codigo muerto.
    return fallaron;
  },

  async _borrarPrueba(p, pruebaId) {
    if (!confirm('¿Quitar esta prueba del proceso?')) return;
    Loading.show('Quitando…');
    try {
      await DB.borrarPruebaProceso(pruebaId);
      await this._load();
      await this._abrirDetalle(p.id);
    } catch (err) {
      alert('No se pudo quitar: ' + pdMensajeError(err));
    } finally {
      Loading.hide();
    }
  },

  // ---- Guardar los pasos -------------------------------------------------

  // `extra` es trabajo que va en el mismo clic y en otra tabla (hoy, el
  // cuestionario de descargos). Se corre DESPUES de guardar la fila: si
  // falla, lo de la fila ya quedó y el mensaje tiene que decir qué parte
  // no se guardó, no un "no se pudo" que deja sin saber qué hay en la base.
  async _guardarPaso(e, p, campos, msgId, extra) {
    e.preventDefault();
    const msg = document.getElementById(msgId);
    msg.textContent = '';
    msg.className = 'form-msg';
    Loading.show('Guardando…');
    try {
      await DB.guardarProcesoDisciplinario(campos, p.id);
      if (extra) {
        try {
          await extra();
        } catch (err) {
          msg.textContent = 'Se guardaron las fechas, pero el cuestionario no: '
            + pdMensajeError(err) + ' Vuelve a darle a Guardar.';
          msg.className = 'form-msg error';
          return;
        }
      }
      await this._load();
      msg.textContent = 'Guardado.';
      msg.className = 'form-msg success';
      await this._abrirDetalle(p.id);
    } catch (err) {
      msg.textContent = 'No se pudo guardar: ' + pdMensajeError(err);
      msg.className = 'form-msg error';
    } finally {
      Loading.hide();
    }
  },

  // ---- El cuestionario de descargos, pregunta por pregunta -------------
  //
  // La fuente es this._preguntas, no el DOM. Toda operacion que cambie la
  // lista (añadir, mover, quitar) lee primero el DOM con _leerPreguntas()
  // y luego repinta: sin eso, mover la fila 3 borra lo que se estaba
  // escribiendo en la 1.
  _montarPreguntas(p) {
    this._preguntas = (p.preguntas || [])
      .slice()
      .sort((a, b) => (a.orden || 0) - (b.orden || 0))
      .map((q) => ({ pregunta: q.pregunta || '', respuesta: q.respuesta || '' }));
    this._pintarPreguntas();
    document.getElementById('pd-preg-add').addEventListener('click', () => {
      this._leerPreguntas();
      this._preguntas.push({ pregunta: '', respuesta: '' });
      this._pintarPreguntas(this._preguntas.length - 1);
    });
    document.getElementById('pd-preg-arranque').addEventListener('click', () => this._preguntasDeArranque());
    document.getElementById('pd-preg-faltas').addEventListener('click', () => this._preguntasPorFalta(p));
    const partir = document.getElementById('pd-preg-partir');
    if (partir) partir.addEventListener('click', () => this._partirActa());
  },

  _leerPreguntas() {
    const filas = Array.from(document.querySelectorAll('#pd-preguntas .pd-preg'));
    if (!filas.length) { this._preguntas = this._preguntas || []; return; }
    this._preguntas = filas.map((f) => ({
      pregunta: f.querySelector('.pd-preg-q').value,
      respuesta: f.querySelector('.pd-preg-r').value,
    }));
  },

  // `foco` es el indice de la fila cuya pregunta recibe el cursor. Se usa al
  // añadir: una fila nueva sin cursor adentro obliga a buscarla con el raton
  // justo cuando se esta escribiendo a toda prisa en una diligencia.
  _pintarPreguntas(foco) {
    const caja = document.getElementById('pd-preguntas');
    if (!caja) return;
    const qs = this._preguntas || [];
    if (!qs.length) {
      caja.innerHTML = '<p class="muted" style="margin:0 0 0.4rem">Todavía no hay preguntas. '
        + 'Las de apertura y cierre son las mismas de siempre: ponlas de un clic y añade las de los hechos.</p>';
      return;
    }
    caja.innerHTML = qs.map((q, i) => `
      <div class="pd-preg" data-i="${i}">
        <div class="pd-preg-num">${i + 1}</div>
        <div class="pd-preg-campos">
          <textarea class="pd-preg-q" rows="2" placeholder="¿Qué se le pregunta?">${pdEsc(q.pregunta || '')}</textarea>
          <div class="pd-preg-rta">
            <span class="pd-preg-marca">R/</span>
            <textarea class="pd-preg-r" rows="3" placeholder="Lo que contestó, en sus palabras">${pdEsc(q.respuesta || '')}</textarea>
          </div>
        </div>
        <div class="pd-preg-botones">
          ${i > 0 ? `<button type="button" class="btn-secondary" data-preg-subir="${i}" title="Subirla">↑</button>` : ''}
          ${i < qs.length - 1 ? `<button type="button" class="btn-secondary" data-preg-bajar="${i}" title="Bajarla">↓</button>` : ''}
          <button type="button" class="btn-secondary" data-preg-quitar="${i}" style="color:var(--danger-text)" title="Quitarla">✕</button>
        </div>
      </div>`).join('');
    caja.querySelectorAll('[data-preg-subir]').forEach((b) => {
      b.addEventListener('click', () => this._moverPregunta(Number(b.dataset.pregSubir), -1));
    });
    caja.querySelectorAll('[data-preg-bajar]').forEach((b) => {
      b.addEventListener('click', () => this._moverPregunta(Number(b.dataset.pregBajar), 1));
    });
    caja.querySelectorAll('[data-preg-quitar]').forEach((b) => {
      b.addEventListener('click', () => {
        this._leerPreguntas();
        const i = Number(b.dataset.pregQuitar);
        const q = this._preguntas[i];
        // Solo se pregunta si hay algo escrito que se perderia. Confirmar el
        // borrado de una fila vacia es ruido.
        const tiene = String(q && (q.pregunta || q.respuesta) || '').trim();
        if (tiene && !confirm('¿Quitar la pregunta ' + (i + 1) + ' y lo que contestó?')) return;
        this._preguntas.splice(i, 1);
        this._pintarPreguntas();
      });
    });
    if (Number.isInteger(foco)) {
      const campo = caja.querySelector(`.pd-preg[data-i="${foco}"] .pd-preg-q`);
      if (campo) campo.focus();
    }
  },

  _moverPregunta(i, d) {
    this._leerPreguntas();
    const j = i + d;
    const qs = this._preguntas;
    if (j < 0 || j >= qs.length) return;
    [qs[i], qs[j]] = [qs[j], qs[i]];
    this._pintarPreguntas();
  },

  // Las de siempre: las de apertura arriba y las de cierre al final. Se
  // salta las que ya esten puestas -- darle dos veces al boton no deja el
  // cuestionario con las generales de ley repetidas.
  _preguntasDeArranque() {
    this._leerPreguntas();
    const yaEsta = (txt) => (this._preguntas || [])
      .some((q) => pdNorm(q.pregunta) === pdNorm(txt));
    const apertura = PD_PREGUNTAS_APERTURA.filter((x) => !yaEsta(x)).map((x) => ({ pregunta: x, respuesta: '' }));
    const cierre = PD_PREGUNTAS_CIERRE.filter((x) => !yaEsta(x)).map((x) => ({ pregunta: x, respuesta: '' }));
    if (!apertura.length && !cierre.length) {
      const msg = document.getElementById('pd-msg-descargos');
      msg.textContent = 'Las de apertura y cierre ya están puestas.';
      msg.className = 'form-msg';
      return;
    }
    this._preguntas = [...apertura, ...this._preguntas, ...cierre];
    this._pintarPreguntas();
  },

  // Una pregunta por cada falta del Art. 108 que tenga el proceso, con el
  // texto de la falta adentro. Es lo que hace que el acta muestre que se
  // pregunto por TODOS los hechos y no solo por el principal.
  _preguntasPorFalta(p) {
    this._leerPreguntas();
    const msg = document.getElementById('pd-msg-descargos');
    const nums = Array.from(pdFaltasDe(p)).sort((a, b) => a - b);
    if (!nums.length) {
      msg.textContent = 'Este proceso no tiene faltas del Art. 108 marcadas, así que no hay de dónde sacarlas.';
      msg.className = 'form-msg error';
      return;
    }
    const faltas = window.CATALOGO_FALTAS || [];
    const nuevas = [];
    nums.forEach((n) => {
      const f = faltas.find((x) => x.n === n);
      const txt = 'Sobre la presunta falta N° ' + n + (f ? ' («' + f.d + '»)' : '')
        + ', ¿qué tiene usted que manifestar?';
      if (!(this._preguntas || []).some((q) => pdNorm(q.pregunta) === pdNorm(txt))) {
        nuevas.push({ pregunta: txt, respuesta: '' });
      }
    });
    if (!nuevas.length) {
      msg.textContent = 'Ya hay una pregunta por cada falta del proceso.';
      msg.className = 'form-msg';
      return;
    }
    // Van antes de las de cierre: preguntarle si quiere agregar algo y
    // despues seguir preguntando por los hechos no es una diligencia.
    const iCierre = (this._preguntas || [])
      .findIndex((q) => PD_PREGUNTAS_CIERRE.some((c) => pdNorm(c) === pdNorm(q.pregunta)));
    if (iCierre < 0) this._preguntas = [...this._preguntas, ...nuevas];
    else this._preguntas.splice(iCierre, 0, ...nuevas);
    msg.textContent = 'Se añadieron ' + nuevas.length + ' pregunta(s), una por falta. Revisa la redacción antes de guardar.';
    msg.className = 'form-msg success';
    this._pintarPreguntas();
  },

  // Partir el acta vieja. No guarda nada: deja las filas en pantalla para
  // que quien las lee las corrija, y se guardan con el boton de siempre.
  _partirActa() {
    const msg = document.getElementById('pd-msg-partir');
    const texto = document.getElementById('pd-acta').value;
    this._leerPreguntas();
    if ((this._preguntas || []).some((q) => String(q.pregunta || '').trim())
        && !confirm('Arriba ya hay preguntas escritas y se van a reemplazar por lo que salga del texto. ¿Seguir?')) return;
    const r = pdPartirActa(texto);
    if (!r) {
      msg.textContent = 'No se reconocieron al menos dos preguntas en el texto. '
        + 'Este acta no marca las preguntas de una forma que el programa pueda separar: '
        + 'déjala como está, o escribe las preguntas arriba a mano.';
      msg.className = 'form-msg error';
      return;
    }
    this._preguntas = r.filas.map((f) => ({ pregunta: f.pregunta, respuesta: f.respuesta }));
    this._pintarPreguntas();
    msg.textContent = 'Quedaron ' + r.filas.length + ' pregunta(s). REVÍSALAS una por una antes de guardar: '
      + 'el texto viejo no marca siempre dónde empieza cada respuesta.'
      + (r.suelto ? ' Lo que había antes de la primera pregunta no se repartió, y sigue en el texto libre.' : '');
    msg.className = 'form-msg success';
  },

  _guardarDescargos(e, p) {
    const asistencia = document.getElementById('pd-asistencia').value || null;
    // El cuestionario va en su propia tabla y se guarda en el mismo clic:
    // dos botones de guardar en un mismo paso es como se queda a medias.
    this._leerPreguntas();
    const preguntas = (this._preguntas || []).filter((q) => String(q.pregunta || '').trim());
    return this._guardarPaso(e, p, {
      asistencia,
      fecha_descargos: document.getElementById('pd-fecha-descargos').value || null,
      hora_descargos_inicio: document.getElementById('pd-hora-ini').value || null,
      hora_descargos_fin: document.getElementById('pd-hora-fin').value || null,
      dirige_descargos: document.getElementById('pd-dirige').value.trim() || null,
      acta_descargos: document.getElementById('pd-acta').value.trim() || null,
      // Si ya se hizo la diligencia, el proceso deja de estar "en citación".
      ...(asistencia && p.estado === 'citacion' ? { estado: 'descargos' } : {}),
    }, 'pd-msg-descargos', () => DB.guardarPreguntasProceso(p.id, preguntas));
  },

  _guardarDecision(e, p) {
    return this._guardarPaso(e, p, {
      tipo_decision: document.getElementById('pd-decision-tipo').value || null,
      antecedentes: document.getElementById('pd-antecedentes').value.trim() || null,
      resumen_descargos: document.getElementById('pd-resumen').value.trim() || null,
      consideraciones: document.getElementById('pd-consideraciones').value.trim() || null,
      compromisos: document.getElementById('pd-compromisos').value.trim() || null,
      numerales_sancion: document.getElementById('pd-numerales').value.trim() || null,
      dias_suspension: document.getElementById('pd-dias').value.trim() || null,
      fecha_inicio_sancion: document.getElementById('pd-ini-sancion').value || null,
      fecha_fin_sancion: document.getElementById('pd-fin-sancion').value || null,
      fecha_reintegro: document.getElementById('pd-reintegro').value || null,
      recurso_ante: document.getElementById('pd-recurso-ante').value.trim() || null,
      recurso_dias: document.getElementById('pd-recurso-dias').value.trim() || null,
      estado: document.getElementById('pd-estado').value,
    }, 'pd-msg-decision');
  },

  async _borrar(p) {
    if (!confirm(`¿Eliminar el proceso de ${p.empleado_nombre} del ${pdFecha(p.fecha_citacion)}? No se puede deshacer.`)) return;
    const msg = document.getElementById('pd-detalle-msg');
    Loading.show('Eliminando…');
    try {
      await DB.borrarProcesoDisciplinario(p.id);
      document.getElementById('modal-backdrop').classList.add('hidden');
      await this._load();
    } catch (err) {
      msg.textContent = 'No se pudo eliminar: ' + pdMensajeError(err);
      msg.className = 'form-msg error';
    } finally {
      Loading.hide();
    }
  },

  // ---- Alta y edición de la citación -------------------------------------

  _editar(p) {
    document.getElementById('modal-backdrop').classList.add('hidden');
    this._editandoId = p.id;
    const set = (id, v) => { document.getElementById(id).value = v ?? ''; };
    set('pd-empleado-input', `${p.empleado_nombre || ''} — CC ${p.empleado_cedula}`);
    set('pd-empleado-id', p.employee_id || '');
    set('pd-fecha-hechos', (p.fecha_hechos || '').slice(0, 10));
    set('pd-fecha-conocimiento', (p.fecha_conocimiento || '').slice(0, 10));
    set('pd-motivo', p.motivo);
    set('pd-normas', p.normas);
    set('pd-pruebas-texto', p.pruebas_texto);
    // Las que ya estan adjuntas se administran en la ficha; aca solo se
    // agregan nuevas, y la lista de espera arranca vacia.
    this._limpiarPruebasNuevas();
    this._pistaPruebas(p);
    // Los hechos que ya tenga, en su orden. No se inventa ninguno: un proceso
    // sin hechos escritos se edita igual de vacío que como se guardó.
    this._hechos = (p.hechos || []).slice()
      .sort((a, b) => (a.orden || 0) - (b.orden || 0))
      .map((h) => this._nuevoHecho(h));
    this._pintarHechos();
    set('pd-fecha-citacion', (p.fecha_citacion || '').slice(0, 10));
    set('pd-hora-citacion', pdHora(p.hora_citacion));
    // Las faltas: la principal sale de la columna `falta` (texto, como
    // venía del programa anterior) y las demás de la tabla nueva. Se
    // ordenan por `orden` para que la principal quede primera.
    const principal = pdNumeroFalta(p.falta);
    const extra = (p.faltas || [])
      .slice()
      .sort((a, b) => (a.orden || 0) - (b.orden || 0))
      .map((f) => Number(f.falta_num))
      .filter((n) => Number.isFinite(n) && n > 0);
    this._faltasSel = [];
    [principal].concat(extra).forEach((n) => {
      if (n && this._faltasSel.indexOf(n) === -1) this._faltasSel.push(n);
    });
    this._pintarFaltas();
    this._pintarEscala();

    // La cédula del proceso, no la del buscador: al editar, el combobox
    // queda bloqueado y _pintarDatosEmpleado() no corre.
    this._informeCedula = p.empleado_cedula || null;
    this._llenarInformes(null);
    set('pd-informe', p.informe_id || '');

    // El texto que trae el proceso se guarda ANTES de marcar nada: es el
    // que devuelve el botón si alguien marca un numeral sin querer.
    this._normasLibres = p.normas || '';
    this._marcarNumerales((p.normas_sel || [])
      .slice()
      .sort((a, b) => (a.orden || 0) - (b.orden || 0)));

    const buscador = document.getElementById('pd-empleado-input');
    buscador.readOnly = true;
    buscador.classList.add('input-bloqueado');
    document.getElementById('pd-datos-empleado').classList.add('hidden');

    document.getElementById('pd-form-titulo').textContent = 'Editar la citación';
    document.getElementById('pd-submit').textContent = 'Guardar cambios';
    document.getElementById('pd-cancelar-edicion').classList.remove('hidden');
    document.getElementById('pd-registrar-detalle').open = true;
    document.getElementById('pd-registrar-detalle').scrollIntoView({ behavior: 'smooth', block: 'start' });
  },

  // Marca en la pantalla los numerales que trae un proceso guardado.
  // Si uno ya no existe en el catálogo -- el RIT puede cambiar -- no se
  // pierde en silencio: se avisa, porque es texto que la citación imprimió.
  _marcarNumerales(seleccion) {
    document.querySelectorAll('#pd-numerales input:checked').forEach((i) => { i.checked = false; });
    const perdidos = [];
    (seleccion || []).forEach((s) => {
      const l = document.querySelector(
        `#pd-numerales .pd-numeral[data-art="${CSS.escape(String(s.articulo))}"]`
        + `[data-num="${CSS.escape(String(s.num))}"]`);
      if (!l) {
        perdidos.push(`${s.articulo}.${s.num}`);
        return;
      }
      l.querySelector('input').checked = true;
    });
    this._cambiarNumerales();
    if (perdidos.length) {
      document.getElementById('pd-conductas-avisos').innerHTML =
        `<li>Este proceso cita ${perdidos.length} numeral(es) que ya no están en el catálogo del RIT (${pdEsc(perdidos.join(', '))}). El texto guardado se conserva; revísalo antes de reimprimir.</li>`;
    }
  },

  _salirDeEdicion() {
    this._editandoId = null;
    document.getElementById('pd-form').reset();
    document.getElementById('pd-empleado-id').value = '';
    const buscador = document.getElementById('pd-empleado-input');
    buscador.readOnly = false;
    buscador.classList.remove('input-bloqueado');
    this._faltasSel = [];
    this._normasLibres = '';
    this._informeCedula = null;
    this._limpiarPruebasNuevas();
    this._pistaPruebas(null);
    this._limpiarHechos();
    this._llenarInformes(null);
    this._devolverNormasLibres();
    this._pintarFaltas();
    this._pintarDatosEmpleado(null);
    this._pintarEscala();
    document.getElementById('pd-form-titulo').textContent = 'Nuevo proceso (citación a descargos)';
    document.getElementById('pd-submit').textContent = 'Guardar y generar la citación';
    document.getElementById('pd-cancelar-edicion').classList.add('hidden');
    document.getElementById('pd-msg').textContent = '';
    document.getElementById('pd-msg').className = 'form-msg';
  },

  async _submit(e) {
    e.preventDefault();
    const msg = document.getElementById('pd-msg');
    msg.textContent = '';
    msg.className = 'form-msg';
    const fallar = (t) => { msg.textContent = t; msg.className = 'form-msg error'; };

    const employeeId = document.getElementById('pd-empleado-id').value;
    const fechaHechos = document.getElementById('pd-fecha-hechos').value;
    const fechaConoc = document.getElementById('pd-fecha-conocimiento').value;
    const motivo = document.getElementById('pd-motivo').value.trim();
    const fechaCitacion = document.getElementById('pd-fecha-citacion').value;

    if (!this._editandoId && !employeeId) return fallar('Busca y selecciona al empleado.');
    if (!motivo) return fallar('Describe los hechos — es el cuerpo de la citación.');
    if (!fechaCitacion) return fallar('La fecha de citación es obligatoria.');
    // El día de hoy en Colombia. `new Date().toISOString()` da el día en UTC,
    // que desde las 7 p. m. ya es el de mañana: con ese valor, «no puede ser
    // futura» dejaba pasar la fecha de mañana toda la noche.
    const hoy = FechasProceso.hoy();
    if (fechaHechos && fechaHechos > hoy) return fallar('La fecha de los hechos no puede ser futura.');
    if (fechaHechos && fechaCitacion < fechaHechos) {
      return fallar('No se puede citar a descargos antes de que ocurran los hechos — revisa las dos fechas.');
    }
    if (fechaConoc && fechaConoc > hoy) return fallar('La empresa no puede haberse enterado en una fecha futura.');
    if (fechaConoc && fechaHechos && fechaConoc < fechaHechos) {
      return fallar('La empresa no pudo enterarse antes de que ocurrieran los hechos — revisa las dos fechas.');
    }

    // --- Plazo del Art. 106: la diligencia no puede quedar antes de que al
    //     trabajador se le venzan los cinco días hábiles para aportar
    //     pruebas. Hasta ahora esto solo se avisaba al GENERAR la citación
    //     desde el ERP; si la carta se hacía por fuera, nadie decía nada, y
    //     así entraron siete citaciones de diciembre fuera de plazo.
    //
    //     Avisa y deja seguir, igual que el generador: hay citaciones ya
    //     entregadas que toca registrar tal como salieron, y quien decide el
    //     proceso es Gestión Humana, no el programa.
    //
    //     Solo se avisa si la diligencia todavía no ha pasado. Advertir sobre
    //     una fecha vencida no evita nada y vuelve ruido el aviso.
    //
    //     El plazo se cuenta desde hoy porque hoy es cuando se abre el
    //     proceso, que es el día en que la citación sale. Si se está
    //     registrando una citación entregada antes, la cuenta sale larga —
    //     otra razón para preguntar en vez de bloquear.
    if (fechaCitacion >= hoy) {
      const desdeCuando = fechaConoc || fechaHechos;
      const pz = desdeCuando ? FechasProceso.plazos(desdeCuando, hoy) : null;
      if (pz && fechaCitacion < pz.primer_dia_descargos) {
        const seguir = confirm(`La diligencia quedaría el ${pdFecha(fechaCitacion)}, antes `
          + 'de que al trabajador se le venzan los cinco días hábiles para aportar '
          + 'pruebas que le da el Art. 106 del RIT.\n\n'
          + `Si la citación se entrega hoy, el primer día posible es el ${pz.primer_dia_descargos_texto}.\n\n`
          + 'Citar antes de ese plazo es lo que después tumba la sanción.\n\n'
          + '¿Guardar de todos modos?');
        if (!seguir) return;
      }
    }

    // La PRIMERA de la lista es la principal, y es la que va a la columna
    // `falta` con su escala copiada. Las demás van a la tabla de faltas.
    const faltaN = Number(this._faltasSel[0]);
    const falta = (window.CATALOGO_FALTAS || []).find((f) => f.n === faltaN);
    const empleado = this._empleados.find((x) => x.id === employeeId);

    const campos = {
      fecha_hechos: fechaHechos || null,
      fecha_conocimiento: fechaConoc || null,
      motivo,
      normas: document.getElementById('pd-normas').value.trim() || null,
      informe_id: document.getElementById('pd-informe').value || null,
      pruebas_texto: document.getElementById('pd-pruebas-texto').value.trim() || null,
      falta: falta ? `${falta.n}. ${falta.d}` : null,
      falta_numero: falta ? falta.n : null,
      sancion_primera: falta ? (falta.s[0] || null) : null,
      sancion_segunda: falta ? (falta.s[1] || null) : null,
      sancion_tercera: falta ? (falta.s[2] || null) : null,
      sancion_cuarta: falta ? (falta.s[3] || null) : null,
      fecha_citacion: fechaCitacion,
      hora_citacion: document.getElementById('pd-hora-citacion').value || null,
    };

    if (!this._editandoId) {
      Object.assign(campos, {
        employee_id: employeeId,
        empleado_cedula: empleado.cedula,
        empleado_nombre: empleado.nombre,
        empleado_cargo: empleado.cargo || null,
        empleado_area: empleado.area || null,
        empleado_interno: empleado.numero_interno || null,
        empleado_ruta: empleado.ruta || null,
        estado: 'citacion',
      });
    }

    const editando = this._editandoId;
    const btn = document.getElementById('pd-submit');
    btn.disabled = true;
    Loading.show('Guardando…');
    try {
      const id = await DB.guardarProcesoDisciplinario(campos, editando);
      // Las faltas y los numerales van después: necesitan el id del
      // proceso. Si esto falla, el proceso YA quedó guardado -- se dice,
      // en vez de dejar creer que se guardó todo.
      try {
        await DB.guardarFaltasProceso(id, this._faltasSel);
        await DB.guardarNormasProceso(id, this._normasSel);
        await DB.guardarHechosProceso(id, this._hechos);
      } catch (errDetalle) {
        Loading.hide();
        btn.disabled = false;
        msg.textContent = 'El proceso se guardó, pero no se pudieron guardar las faltas, los numerales o los hechos: '
          + pdMensajeError(errDetalle) + ' Ábrelo con «Editar» y vuelve a marcarlos.';
        msg.className = 'form-msg error';
        await this._load();
        return;
      }
      // Las pruebas en archivo, apenas el proceso existe y ANTES de abrir
      // la citacion: la citacion las imprime con su letra y pone las fotos
      // en el anexo, y una citacion que sale sin ellas hay que volver a
      // hacerla.
      let pruebasFallidas = [];
      if (this._pruebasNuevas.length) {
        // setMessage, no show: el overlay YA está abierto desde
        // «Guardando…». Con un segundo show() el contador de
        // js/loading-overlay.js subía a dos y el finally de aquí abajo
        // solo baja uno, así que el overlay se quedaba encima de todo,
        // con el letrero «Subiendo las pruebas…» para siempre. Y lo
        // peor: todo había salido bien -- el proceso guardado, las
        // pruebas subidas, la lista recargada detrás -- pero la pantalla
        // quedaba tapada, la única salida era recargar la página, y nadie
        // podía saber si las pruebas habían quedado o no.
        Loading.setMessage('Subiendo las pruebas\u2026');
        pruebasFallidas = await this._subirPruebasNuevas(id, !!editando);
        Loading.setMessage('Guardando\u2026');
      }

      this._salirDeEdicion();
      document.getElementById('pd-registrar-detalle').open = false;
      await this._load();
      msg.textContent = editando ? 'Proceso actualizado.' : 'Proceso creado.';
      msg.className = 'form-msg success';
      // Una prueba que no subio no se puede quedar callada: la citacion que
      // esta a punto de abrirse NO la lleva, y eso solo se ve leyendo el
      // documento entero.
      if (pruebasFallidas.length) {
        msg.textContent = (editando ? 'Proceso actualizado' : 'Proceso creado')
          + `, pero ${pruebasFallidas.length === 1 ? 'una prueba no se pudo subir' : `${pruebasFallidas.length} pruebas no se pudieron subir`}`
          + ` \u2014 ${pruebasFallidas.join(' | ')}. `
          // Al editar no se genera ninguna citacion: decir que "la que se
          // genera no las lleva" seria afirmar algo que no pasa.
          + (editando
            ? 'Adj\u00fantalas desde \u00abVer detalle\u00bb y vuelve a generar la citaci\u00f3n.'
            : 'La citaci\u00f3n que se genera NO las lleva: adjunt\u00e1ndolas desde '
              + '\u00abVer detalle\u00bb y volviendo a generarla, s\u00ed.');
        msg.className = 'form-msg error';
      }
      // Al crear se genera la citación de una: el proceso existe para citar.
      // Se pide completo porque el documento usa los campos largos y los
      // hechos, que el listado no trae.
      //
      // Va en su propio try: el proceso YA quedó guardado, y si falla generar
      // el documento, el mensaje no puede decir "no se pudo guardar". Eso
      // haría que alguien lo volviera a crear y quedara duplicado.
      if (!editando && id) {
        try {
          await this._citacionWord(await DB.getProcesoDisciplinario(id));
        } catch (err) {
          msg.textContent = 'Proceso creado, pero no se pudo generar la citación: '
            + pdMensajeError(err) + ' Genérala desde “Ver detalle”.';
          msg.className = 'form-msg error';
        }
      }
    } catch (err) {
      msg.textContent = 'No se pudo guardar: ' + pdMensajeError(err);
      msg.className = 'form-msg error';
    } finally {
      btn.disabled = false;
      Loading.hide();
    }
  },

  // ---- La citación en Word ------------------------------------------------
  //
  // El documento lo arma la Edge Function kardex-citacion-docx, montando el
  // cuerpo dentro de la hoja membrete. Acá se junta lo que la función
  // necesita y que solo el navegador sabe: el informe vinculado, quién firma,
  // si hay reincidencia, y las evidencias reducidas.
  //
  // No se imprime en pantalla y no se abre ninguna ventana: se descarga el
  // .docx. El PDF lo saca la persona desde Word, que es lo que manda el kit
  // (el PDF es la conversión de ese .docx, no un PDF dibujado aparte).

  // Si la persona ya viene por segunda vez por alguna de las faltas del
  // proceso. Con reincidencia, la citación agrega la nota de los arts. 102 y
  // 103 del RIT, que es la que sirve para calificar la falta como grave.
  //
  // Se cuenta sobre los procesos que la cuenta puede ver. Si viera menos de
  // los que hay, el número saldría corto -- que es el lado prudente: de los
  // dos errores, afirmar una reincidencia que no existe es el que se puede
  // discutir.
  _hayReincidencia(p) {
    const nums = pdFaltasDe(p);
    if (!nums || !nums.size) return false;
    return [...nums].some((n) => {
      const conteo = pdVezPorFalta({
        empleado_cedula: p.empleado_cedula,
        falta: `${n}. `,
        id: p.id,
        fecha_citacion: p.fecha_citacion || null,
      }, this._procesos);
      return !!conteo && conteo.vez > 1;
    });
  },

  async _citacionWord(p) {
    if (!window.CitacionWord) {
      alert('No se cargó el generador de la citación. Recarga la página.');
      return;
    }
    const msg = document.getElementById('pd-detalle-msg');
    const decir = (texto, clase) => {
      if (msg) {
        msg.textContent = texto;
        msg.className = `form-msg ${clase || ''}`.trim();
      } else if (clase === 'error') {
        alert(texto);
      }
    };

    // El informe, cuando lo hay. Puede fallar por permisos: los informes son
    // otro módulo con otro permiso, y una cuenta puede ver el proceso sin
    // poder ver el informe. En ese caso la citación sale SIN decir que exista
    // un FO-GH-06, en vez de nombrar un documento que no se pudo leer.
    let informe = null;
    if (p.informe_id) {
      try {
        informe = await DB.getInformeDisciplinario(p.informe_id);
      } catch {
        informe = null;
      }
    }

    Loading.show('Armando la citación\u2026');
    decir('');
    try {
      const r = await CitacionWord.generar(p, {
        informe,
        firmante: this._firmante(),
        reincidencia: this._hayReincidencia(p),
        // Dibujar la hoja del informe tarda un par de segundos; que se
        // sepa en qué va.
        progreso: (texto) => Loading.setMessage(texto),
      });
      Loading.hide();
      this._avisosCitacion(r, p);
    } catch (err) {
      Loading.hide();
      decir('No se pudo generar la citación: ' + CitacionWord.mensajeError(err)
        + ' El documento NO se descargó.', 'error');
    }
  },

  // Los avisos son los datos que el ERP no tiene y el documento sí nombra. El
  // documento ya está descargado: no son un bloqueo, son la lista de lo que
  // hay que revisar antes de firmarlo. Van en un modal y no en una línea
  // porque suelen ser cuatro o cinco, y una línea de cuatro avisos no se lee.
  // El botón de WhatsApp aparece al terminar de generar el Word, que es
  // cuando la persona está pensando en cómo hacérselo llegar. No manda el
  // documento -- WhatsApp no deja adjuntar desde un enlace -- sino que crea
  // la notificación y manda su link, que además deja constancia de que lo
  // abrió y lo firmó. Ver js/whatsapp-pd.js.
  _botonWhatsappCitacion(p) {
    return `<button type="button" class="btn-primary btn-sm" id="pd-wa-citacion">`
      + `Mandarle el link por WhatsApp</button>`;
  },

  _engancharWhatsappCitacion(p, alHacerClic) {
    const b = document.getElementById('pd-wa-citacion');
    if (!b || !p) return;
    b.addEventListener('click', () => {
      if (alHacerClic) alHacerClic();
      this._notificar(p, 'citacion');
    });
  },

  _avisosCitacion(r, p) {
    if (!r.avisos.length) {
      const msg = document.getElementById('pd-detalle-msg');
      if (msg) {
        msg.innerHTML = `Se descargó ${pdEsc(r.nombre)}. Ábrelo en Word y expórtalo a PDF. `
          + this._botonWhatsappCitacion(p);
        msg.className = 'form-msg success';
        this._engancharWhatsappCitacion(p);
      }
      return;
    }
    const backdrop = document.getElementById('modal-backdrop');
    document.getElementById('modal-body').innerHTML = `
      <div class="modal-section">
        <h3 class="modal-section-title">Se descargó ${pdEsc(r.nombre)}</h3>
        <p class="muted">Ábrelo en Word y expórtalo a PDF. Antes de firmarlo, revisa
          ${r.avisos.length === 1 ? 'esto' : 'estas ' + r.avisos.length + ' cosas'}:</p>
        <ul class="pd-avisos-numerales">
          ${r.avisos.map((a) => `<li>${pdEsc(a)}</li>`).join('')}
        </ul>
        <div style="display:flex; gap:0.6rem; flex-wrap:wrap">
          <button type="button" id="pd-avisos-cerrar">Entendido</button>
          ${this._botonWhatsappCitacion(p)}
        </div>
      </div>`;
    backdrop.classList.remove('hidden');
    document.getElementById('pd-avisos-cerrar').addEventListener('click', () => {
      backdrop.classList.add('hidden');
    });
    // Se cierra el modal de avisos antes de notificar: _notificar abre sus
    // propios diálogos y dos modales encimados no dejan ver cuál responde.
    this._engancharWhatsappCitacion(p, () => backdrop.classList.add('hidden'));
  },

  // ---- Importación del programa anterior ---------------------------------

  // La URL de la hoja publicada no vive en el código: el repo es público y la
  // hoja trae cédulas, celulares y las actas completas. Se pega una vez y
  // queda en este navegador.
  _CLAVE_URL_HOJA: 'pd_url_hoja',

  // Se pide en el modal del ERP y no con un prompt del navegador: así se ve
  // igual que el resto, cabe un enlace largo y se puede explicar qué es.
  _pedirUrlHoja() {
    const guardada = localStorage.getItem(this._CLAVE_URL_HOJA) || '';
    return new Promise((resolve) => {
      const backdrop = document.getElementById('modal-backdrop');
      document.getElementById('modal-body').innerHTML = `
        <div class="modal-section">
          <h3 class="modal-section-title">Traer los procesos anteriores</h3>
          <p class="muted">Se traen los del programa anterior y los de la hoja que lleva Gestión Humana. No se borra nada allá, lo ya traído se completa en vez de duplicarse, y lo que se haya editado acá no se pisa.</p>
          <form id="pd-hoja-form" class="form">
            <label>Enlace CSV de la hoja
              <input type="url" id="pd-hoja-url" required placeholder="https://docs.google.com/spreadsheets/d/e/…/pub?gid=0&amp;single=true&amp;output=csv" value="${pdEsc(guardada)}" />
            </label>
            <p class="muted">En el Sheet: Archivo → Compartir → Publicar en la Web → CSV.</p>
            <div>
              <button type="submit">Traer los procesos</button>
              <button type="button" class="btn-secondary" id="pd-hoja-cancelar">Cancelar</button>
              <p id="pd-hoja-msg" class="form-msg"></p>
            </div>
          </form>
        </div>`;
      backdrop.classList.remove('hidden');

      const cerrar = (valor) => { backdrop.classList.add('hidden'); resolve(valor); };
      document.getElementById('pd-hoja-cancelar').addEventListener('click', () => cerrar(null));
      document.getElementById('pd-hoja-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const limpia = document.getElementById('pd-hoja-url').value.trim();
        if (!/^https:\/\/docs\.google\.com\/spreadsheets\//.test(limpia)) {
          document.getElementById('pd-hoja-msg').textContent = 'Ese no parece el enlace publicado de un Google Sheet.';
          return;
        }
        localStorage.setItem(this._CLAVE_URL_HOJA, limpia);
        cerrar(limpia);
      });
    });
  },

  async _importar() {
    const url = await this._pedirUrlHoja();
    if (!url) return;

    // Un solo show para toda la importacion; las etapas y el progreso van
    // por setMessage. Con un show por lote el contador quedaba en decenas y
    // el overlay no se cerraba al terminar -- la pantalla se veia colgada
    // cuando en realidad ya habia acabado.
    Loading.show('Trayendo procesos…');
    const partes = [];
    try {
      // 1) La tabla del programa anterior. Si falla (por ejemplo, si ya la
      //    apagaron) no se detiene la importación: la hoja es la fuente buena.
      try {
        Loading.setMessage('Leyendo el programa anterior…');
        const r = await DB.importarProcesosDisciplinarios((hechas, total) => {
          Loading.setMessage(`Leyendo el programa anterior… ${hechas} de ${total}`);
        });
        partes.push(`Del programa anterior: ${r.copiados} de ${r.total} proceso(s).`);
      } catch (err) {
        partes.push('Del programa anterior: no se pudo leer (' + pdMensajeError(err) + ').');
      }

      // 2) La hoja.
      Loading.setMessage('Descargando la hoja…');
      const { filas, descartadas, faltantes, desconocidas } = await window.HOJA_PROCESOS.traer(url);

      // Si la hoja cambió de columnas, se pregunta ANTES de subir nada.
      // Lo ya guardado no corre peligro (el RPC actualiza con coalesce y
      // nunca pisa un valor con vacío), pero los procesos nuevos entrarían
      // sin ese dato, y una columna vacía no se distingue después de un
      // dato que nunca existió.
      if (faltantes.length) {
        Loading.hide();
        const sigue = confirm(
          'La hoja ya no trae estas columnas:\n\n  ' + faltantes.join('\n  ')
          + '\n\nLo que ya está guardado no se toca, pero los procesos nuevos'
          + ' entrarán sin esos datos.\n\n¿Traerlos de todas formas?');
        if (!sigue) {
          partes.push('No se trajo nada: la hoja cambió de columnas.');
          alert(partes.join('\n'));
          return;
        }
        Loading.show('Trayendo procesos…');
      }
      const r = await DB.importarProcesosDeHoja(filas, (hechas, total) => {
        Loading.setMessage(`Subiendo procesos… ${hechas} de ${total}`);
      });
      partes.push(
        `De la hoja: ${r.insertados} nuevo(s) y ${r.actualizados} completado(s).`
        + (r.respetados ? `\n${r.respetados} no se tocaron porque ya se editaron acá en el ERP.` : '')
        + (descartadas ? `\n${descartadas} fila(s) de la hoja se saltaron por no tener cédula o identificador.` : '')
        + (faltantes.length ? `\nOJO: la hoja ya no trae ${faltantes.join(', ')}.` : '')
        // No es un error: es que Gestión Humana está llevando información que
        // el ERP todavía no guarda. Vale la pena saberlo.
        + (desconocidas.length ? `\nLa hoja trae columnas que el ERP no usa: ${desconocidas.join(', ')}.` : '')
      );

      await this._load();
      const resumen = await DB.getResumenProcesos();
      partes.push(
        `\nEn total quedan ${resumen.total} procesos de ${resumen.personas} personas.\n`
        + `${resumen.con_empleado} están enlazados a una ficha de Empleados y ${resumen.sin_empleado} no `
        + '(gente que ya no está en la tabla; el proceso se guarda igual).'
      );
      alert(partes.join('\n'));
    } catch (err) {
      alert([...partes, '', 'No se pudo terminar: ' + pdMensajeError(err)].join('\n'));
      await this._load();
    } finally {
      Loading.hide();
    }
  },
});

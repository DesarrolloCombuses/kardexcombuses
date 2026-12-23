// Contratos a termino fijo: fin del periodo de prueba y entrega del preaviso.
//
// Vive aparte de personal-alertas.js (que lo monta) porque es un bloque
// autonomo -- su propio filtro, su propio modal, su propia tabla -- y ese
// archivo ya carga con cinco alertas distintas.
//
// LAS DOS FECHAS
//   1. Fin del periodo de prueba: pasada esa fecha ya no se puede terminar
//      el contrato alegando el periodo de prueba.
//   2. Fecha limite del preaviso: el vencimiento menos 30 dias. Si el
//      preaviso no se entrega antes, el contrato se prorroga solo. Por eso
//      los vencidos se muestran de primeros y marcados: no es "se paso la
//      fecha", es una renovacion que nadie decidio.
//
// El plazo de 30 dias es el minimo legal y NO se toca desde la pantalla. El
// filtro de arriba decide cuanto se quiere ver por delante, que es otra cosa.
const CT_DIAS_PREAVISO_LEY = 30;

// REGLAS DE LA EMPRESA PARA QUIEN ENTRA NUEVO
//   - el periodo de prueba es de 18 dias;
//   - el primer contrato dura 3 meses;
//   - y se renueva de 3 en 3 meses.
//
// Hasta el 2026-12-23 el primer contrato se proponia de 2 meses. Gestion
// Humana lo corrigio: es de 3, que es como estan firmados los contratos
// registrados. Con 3 meses los 18 dias de prueba caben en el tope legal
// (la quinta parte de 90 dias), y el aviso ambar dejo de salir en cada
// contrato nuevo.
//
// Son politica de la empresa, no ley, y por eso la pantalla las PROPONE y
// deja las tres fechas editables: manda lo que diga el contrato firmado.
// La unica que si es ley es el tope de la prueba (ver ctTopePruebaLegal).
const CT_PRUEBA_DIAS = 18;
const CT_MESES_PRIMER_CONTRATO = 3;
const CT_MESES_PRORROGA = 3;

// EL PROCESO DE SEGUIMIENTO (Gestion Humana, desde diciembre de 2026)
//   1. El preaviso de terminacion se entrega CON EL CONTRATO, al firmar. Asi
//      el contrato puede terminar en su fecha sin depender de que alguien
//      avise 30 dias antes.
//   2. Cinco dias antes de que termine la prueba sale la alerta: el lider
//      evalua, Gestion Humana anota el resultado y la persona sale o se
//      queda.
//   3. Cinco dias antes del vencimiento, con la evaluacion del lider, se
//      decide la prorroga.
// Los dos seguimientos (2 y 3) son los que cuenta el indicador 4. Ver
// sql/contratos_prueba_prorroga_2026-12-23.sql.
const CT_DIAS_ALERTA_PRUEBA = 5;

// Cuanto tiempo atras cuenta alguien como "persona nueva" para la alerta de
// contratos sin registrar. 90 dias cubren los 18 de prueba y el primer
// contrato de 3 meses: mas atras de eso lo que hay no es una persona nueva
// sino un registro atrasado, y eso se ve en "Contratos registrados".
const CT_DIAS_NUEVO = 90;

// Los tipos van en un solo sitio porque se usan en dos: el selector del
// formulario y la tabla de registrados. Escritos dos veces, un dia uno dice
// "Obra o labor" y el otro "OBRA_LABOR".
const CT_TIPOS = {
  FIJO: 'Término fijo',
  INDEFINIDO: 'Indefinido',
  OBRA_LABOR: 'Obra o labor',
  APRENDIZAJE: 'Aprendizaje',
};

function ctEscapeHtml(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Se parsea por componentes y no con new Date(iso): con la zona horaria de
// Colombia (UTC-5), new Date('2026-08-01') cae el 31 de julio.
function ctParseFecha(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function ctFormatFecha(iso) {
  const d = ctParseFecha(iso);
  return d ? d.toLocaleDateString('es-CO') : '—';
}

function ctAIso(fecha) {
  if (!fecha) return '';
  const mm = String(fecha.getMonth() + 1).padStart(2, '0');
  const dd = String(fecha.getDate()).padStart(2, '0');
  return `${fecha.getFullYear()}-${mm}-${dd}`;
}

function ctSumarMeses(fecha, meses) {
  const d = new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate());
  const dia = d.getDate();
  d.setMonth(d.getMonth() + meses);
  // Si el mes destino no tiene ese dia (31 de enero + 1 mes), JavaScript se
  // pasa al mes siguiente. Se devuelve el ultimo dia del mes que tocaba.
  if (d.getDate() !== dia) d.setDate(0);
  return d;
}

function ctDiasEntre(desde, hasta) {
  return Math.round((hasta - desde) / 86400000);
}

// Los plazos se cuentan como los cuenta nomina: el dia en que empiezan ES el
// primer dia. Un contrato de 3 meses que arranca el 2 de septiembre termina el
// 1 de diciembre, y una prueba de 18 dias que arranca ese 2 termina el 19.
//
// Hasta el 2026-12-23 la pantalla sumaba sin descontar ese dia y proponia un
// dia de mas en las dos fechas (2 de diciembre, 20 de septiembre). Asi
// quedaron los 5 contratos que habia registrados, y no cuadraban con el Excel
// de nomina: la fecha interna de evaluacion y el limite del preaviso salian
// corridos un dia hacia adelante, que es el lado en que se pierde un plazo.
function ctFinPlazoMeses(inicio, meses) {
  const d = ctSumarMeses(inicio, meses);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1);
}

function ctFinPlazoDias(inicio, dias) {
  return new Date(inicio.getFullYear(), inicio.getMonth(), inicio.getDate() + dias - 1);
}

// Dias de un plazo contando el primero: del 2 al 19 de septiembre son 18.
// ctDiasEntre es la resta y da 17; para "cuantos dias dura" va esta.
function ctDiasCorridos(desde, hasta) {
  return ctDiasEntre(desde, hasta) + 1;
}

// ---- Como se ve cada fila de alerta ----------------------------------
//
// Los nombres llegan de la nomina en MAYUSCULA SOSTENIDA, que en una lista
// larga es un bloque gris dificil de barrer. Se capitalizan solo para
// pintarlos -- el dato guardado no se toca -- y se dejan en minuscula las
// particulas que en espanol no se capitalizan (de, del, la, los, y...),
// salvo cuando abren el nombre.
const CT_PARTICULAS = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e', 'da', 'do', 'dos', 'van', 'von']);

function ctNombreBonito(nombre) {
  const bruto = String(nombre || '').trim();
  if (!bruto) return '';
  // Si ya viene en minusculas o mezclado, se respeta como esta: solo se
  // arregla lo que viene todo en mayusculas.
  if (bruto !== bruto.toUpperCase()) return bruto;
  return bruto.toLowerCase().split(/\s+/).map((palabra, i) => {
    if (i > 0 && CT_PARTICULAS.has(palabra)) return palabra;
    return palabra.charAt(0).toUpperCase() + palabra.slice(1);
  }).join(' ');
}

// El estado de un plazo, en tres escalones. El corte de 7 dias es el mismo
// que ya usaban las etiquetas: lo de esta semana aprieta, lo de mas alla
// todavia da espera.
const CT_DIAS_URGENTE = 7;

function ctTono(dias) {
  if (dias === null || dias === undefined) return 'neutro';
  if (dias < 0) return 'vencido';
  if (dias <= CT_DIAS_URGENTE) return 'urgente';
  return 'proximo';
}

// El plazo como dato principal de la fila: numero grande y rotulo corto,
// para poder barrer la columna de arriba abajo sin leer cada frase. El
// signo y el rotulo dicen lo mismo que el color, para quien no lo distinga.
function ctChipDias(dias) {
  if (dias === null || dias === undefined) {
    return '<div class="alerta-dias"><b>—</b><span>sin fecha</span></div>';
  }
  if (dias < 0) return `<div class="alerta-dias"><b>-${Math.abs(dias)}</b><span>vencido</span></div>`;
  if (dias === 0) return '<div class="alerta-dias"><b>HOY</b><span>se vence</span></div>';
  return `<div class="alerta-dias"><b>${dias}</b><span>${dias === 1 ? 'día' : 'días'}</span></div>`;
}

// Una fila de alerta. Se arma en un solo sitio para que los cuatro paneles
// se vean igual y las acciones queden alineadas entre ellos.
function ctFilaAlerta({ dias, tono, chip, nombre, extra, sub, detalle, detalleAviso, acciones }) {
  return `
    <div class="alerta-item" data-tono="${tono || ctTono(dias)}">
      ${chip || ctChipDias(dias)}
      <div>
        <div class="alerta-nombre">${ctEscapeHtml(ctNombreBonito(nombre))}${extra || ''}</div>
        ${sub && sub.length
          ? `<div class="alerta-sub">${sub.filter(Boolean).map((t) => `<span>${t}</span>`).join('')}</div>`
          : ''}
        ${detalle ? `<p class="alerta-detalle${detalleAviso ? ' aviso' : ''}">${detalle}</p>` : ''}
      </div>
      <div class="alerta-acciones">${acciones || ''}</div>
    </div>`;
}

// El panel sin pendientes afirma que esta al dia en vez de dejar una
// tarjeta alta y vacia, que se lee como que algo no cargo.
function ctPanelVacio(texto) {
  return `<div class="alerta-vacio">
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="7.6" stroke="currentColor" stroke-width="1.5"/><path d="M6.6 10.2l2.3 2.3 4.5-4.8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
    <span>${ctEscapeHtml(texto)}</span>
  </div>`;
}

// Cuando la carga fallo, el renglon NO puede ser el mismo visto verde: una
// lista vacia por no haber nada que hacer y una lista vacia por no haber
// podido leer se ven igual, y la primera lectura es la tranquilizadora. Este
// se pinta en rojo y con triangulo, y dice el motivo.
function ctPanelFallo(texto) {
  return `<div class="alerta-vacio fallo">
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M10 3.2l7 12.3H3l7-12.3z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M10 8v3.1M10 13.3v.1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>
    <span>${ctEscapeHtml(texto)}</span>
  </div>`;
}

// El periodo de prueba que propone la pantalla: los 18 dias de la empresa,
// contados desde el dia de ingreso. Antes proponia la quinta parte del plazo
// pactado, que en un contrato de 2 meses son 12 dias y no 18.
//
// Es una PROPUESTA y la fecha queda editable: manda lo que diga el contrato
// firmado. Cuando 18 dias se pasan del tope legal, la pantalla lo avisa (ver
// ctAvisoPrueba) en vez de corregir la fecha por su cuenta -- quien registra
// tiene que ver lo que esta pasando, no encontrarse otro numero.
function ctSugerirFinPrueba(isoInicio) {
  const inicio = ctParseFecha(isoInicio);
  if (!inicio) return '';
  return ctAIso(ctFinPlazoDias(inicio, CT_PRUEBA_DIAS));
}

// El tope que si es ley: en los contratos a termino fijo INFERIORES A UN AÑO
// el periodo de prueba no puede exceder la quinta parte del termino pactado,
// y en ningun caso dos meses (art. 78 del Codigo Sustantivo del Trabajo).
// Lo que se pacte por encima de ese tope no vale, aunque este firmado.
//
// Con los 18 dias de la empresa esto solo aprieta en contratos de menos de
// 90 dias corridos: un contrato de 2 meses tiene un tope de 12. El primer
// contrato de la empresa es de 3 meses, asi que en el caso corriente no salta.
// Puede saltar cuando el contrato arranca un 29, 30 o 31 y el trimestre
// termina en un mes mas corto (31 de enero al 29 de abril): suma 89 dias, la
// quinta parte son 17, y el aviso es cierto.
//
// Todo en dias corridos (ver ctDiasCorridos): la prueba y el contrato se
// cuentan igual, contando el primer dia.
// Devuelve null cuando no hay con que calcularlo (sin fecha de terminacion).
function ctTopePruebaLegal(isoInicio, isoFin) {
  const inicio = ctParseFecha(isoInicio);
  const fin = ctParseFecha(isoFin);
  if (!inicio || !fin || fin <= inicio) return null;
  const dias = ctDiasCorridos(inicio, fin);
  const quintaParte = Math.floor(dias / 5);
  const dosMeses = ctDiasCorridos(inicio, ctFinPlazoMeses(inicio, 2));
  const tope = Math.min(quintaParte, dosMeses);
  return {
    dias: tope,
    iso: ctAIso(ctFinPlazoDias(inicio, tope)),
    duracion: dias,
  };
}

// El aviso cuando la fecha de prueba escrita se pasa del tope legal.
// Devuelve { texto, grave } -- texto vacio cuando no hay nada que decir.
//
// No bloquea el guardado: lo que se registra es lo que se firmo, y si lo
// firmado excede el tope eso es justamente lo que hay que saber -- y
// corregir en el contrato, no en la pantalla.
//
// Hay dos niveles a proposito. Cuando el primer contrato se proponia de 2
// meses, el tope de la quinta parte se pasaba SIEMPRE: si eso saliera en
// rojo, el rojo dejaria de significar nada a los tres contratos. Ese caso
// se informa en ambar. El rojo se guarda para lo que de verdad es
// excepcional: pasarse de los dos meses, que es el techo absoluto del
// articulo 78, o poner la prueba despues de que el contrato ya se acabo.
function ctAvisoPrueba(isoInicio, isoFin, isoPrueba) {
  const vacio = { texto: '', grave: false };
  const tope = ctTopePruebaLegal(isoInicio, isoFin);
  if (!tope || !isoPrueba) return vacio;
  const prueba = ctParseFecha(isoPrueba);
  const inicio = ctParseFecha(isoInicio);
  const fin = ctParseFecha(isoFin);
  if (!prueba || !inicio) return vacio;
  const dias = ctDiasCorridos(inicio, prueba);
  if (dias <= tope.dias) return vacio;

  if (fin && prueba > fin) {
    return {
      grave: true,
      texto: `El periodo de prueba termina DESPUÉS de que se acaba el contrato `
        + `(${ctFormatFecha(isoFin)}). Revisa las fechas.`,
    };
  }
  const finDosMeses = ctFinPlazoMeses(inicio, 2);
  const dosMeses = ctDiasCorridos(inicio, finDosMeses);
  if (dias > dosMeses) {
    return {
      grave: true,
      texto: `Son ${dias} días de prueba. En ningún contrato puede pasar de dos meses `
        + `(${dosMeses} días, hasta el ${ctFormatFecha(ctAIso(finDosMeses))}), `
        + `sea cual sea el plazo pactado — art. 78 del Código Sustantivo del Trabajo.`,
    };
  }
  const sobran = dias - tope.dias;
  // "Con 3 meses si caben" solo es cierto si el contrato es MAS CORTO que 3
  // meses. El trimestre de 89 dias (arranca un 29, 30 o 31) ya es de 3 meses
  // y ahi la frase decia lo contrario de lo que pasaba.
  const masCortoQueTres = fin
    && ctDiasCorridos(inicio, ctFinPlazoMeses(inicio, 3)) > tope.duracion;
  return {
    grave: false,
    texto: `Son ${dias} días de prueba en un contrato de ${tope.duracion} días. La ley la topa `
      + `en la quinta parte del plazo: ${tope.dias} días, hasta el ${ctFormatFecha(tope.iso)} `
      + `(art. 78 del Código Sustantivo del Trabajo). Se guarda lo que se firmó; ten en cuenta `
      + `que ${sobran === 1 ? 'el día de más no es exigible' : `los ${sobran} días de más no son exigibles`}`
      + (masCortoQueTres ? `, y que con un contrato de 3 meses los ${CT_PRUEBA_DIAS} días sí caben.` : '.'),
  };
}

// Margen entre la fecha interna de evaluacion y el dia en que hay que
// decidir. Cinco dias calendario: es lo que fijo Gestion Humana para la
// prorroga, NO una regla legal, y por eso la fecha queda editable y se
// guarda como dato.
const CT_DIAS_MARGEN_EVALUACION = 5;

// La fecha interna de evaluacion que propone la pantalla (indicador 4 de
// Gestion Humana): 5 dias antes del dia en que hay que decidir. Ese dia
// depende del preaviso:
//   - entregado (al firmar, que es el proceso desde diciembre de 2026): se
//     decide al vencimiento, porque el contrato ya puede terminar en su
//     fecha. Se evalua 5 dias antes del vencimiento.
//   - sin entregar: se decide en el limite del preaviso (30 dias antes),
//     porque pasado ese dia el contrato se prorroga solo. Se evalua 35 dias
//     antes del vencimiento.
//
// Si el contrato no tiene vencimiento no hay nada que preavisar ni que
// decidir: devuelve vacio, y ese contrato no entra en el indicador.
function ctSugerirFechaEvaluacion(isoInicio, isoFin, preavisoEntregado = false) {
  const inicio = ctParseFecha(isoInicio);
  const fin = ctParseFecha(isoFin);
  if (!inicio || !fin) return '';
  const limite = new Date(fin.getFullYear(), fin.getMonth(),
    fin.getDate() - (preavisoEntregado ? 0 : CT_DIAS_PREAVISO_LEY) - CT_DIAS_MARGEN_EVALUACION);
  // En un contrato muy corto la cuenta se va antes del inicio. Ahi no hay
  // margen que repartir: se propone el dia siguiente al inicio, que es lo
  // primero que la restriccion de la base acepta, y queda a la vista para
  // que Gestion Humana la corrija.
  if (limite <= inicio) {
    return ctAIso(new Date(inicio.getFullYear(), inicio.getMonth(), inicio.getDate() + 1));
  }
  return ctAIso(limite);
}

// Un termino fijo INFERIOR A UN AÑO solo puede prorrogarse tres veces por
// periodos iguales o menores; de ahi en adelante la renovacion no puede
// bajar de un año (art. 46 del Codigo Sustantivo del Trabajo). Con contratos
// de tres meses ese techo llega al cumplir el primer año, y es facil pasarlo
// por alto justo porque cada prorroga se siente igual a la anterior.
//
// LA CUENTA ES DE PRORROGAS, NO DE CONTRATOS
// El contrato 1 es el inicial; las prorrogas son el 2, el 3 y el 4. O sea
// que el tope lo toca quien va en el contrato 4 (la tercera prorroga): la
// renovacion SIGUIENTE es la que ya no puede ser corta.
//
// Antes esto estaba corrido en uno: llamaba "tercera prorroga" al contrato
// 3 -- que es la segunda -- y en el mismo renglon afirmaba que la proxima
// renovacion ya no podia ser inferior a un año, lo cual era falso: todavia
// quedaba una prorroga corta por derecho. Avisar antes de tiempo no es
// prudencia cuando lo que se dice no es cierto, porque lleva a firmar un
// año donde cabian tres meses.
//
// Devuelve el aviso cuando aplica, o cadena vacia.
function ctAvisoProrrogas(contrato) {
  if (!contrato || !contrato.fecha_fin) return '';
  // En dias corridos, y no con duracion_dias de la base (que es la resta
  // fin - inicio): con la cuenta de nomina un contrato de un año va del 1 de
  // enero al 31 de diciembre, la resta da 364 y se leia como "menos de un año".
  const ini = ctParseFecha(contrato.fecha_inicio);
  const fin = ctParseFecha(contrato.fecha_fin);
  const dias = ini && fin ? ctDiasCorridos(ini, fin) : (Number(contrato.duracion_dias) || 0);
  if (!dias || dias >= 365) return '';
  const prorrogas = (Number(contrato.numero_contrato) || 1) - 1;
  if (prorrogas > 3) {
    return `Van ${prorrogas} prórrogas de menos de un año y la ley permite tres: de la cuarta en adelante la renovación no podía bajar de un año (art. 46 CST).`;
  }
  if (prorrogas === 3) {
    return 'Es la tercera prórroga, la última que puede ser de menos de un año: la renovación siguiente ya no puede bajar de un año (art. 46 CST).';
  }
  if (prorrogas === 2) {
    return 'Es la segunda prórroga. Queda una más de menos de un año; después de esa, la renovación ya no puede bajar de un año (art. 46 CST).';
  }
  return '';
}

// El plazo del contrato en una linea. En dos pantallas, asi que en un sitio.
function ctPlazoContrato(c) {
  return c.fecha_fin
    ? `${ctFormatFecha(c.fecha_inicio)} — ${ctFormatFecha(c.fecha_fin)}`
    : `desde ${ctFormatFecha(c.fecha_inicio)}, sin fecha de terminación`;
}

// El preaviso se entrego al firmar cuando su fecha es la del inicio del
// contrato: la base no deja ponerlo antes (preaviso_despues_inicio), y el
// formulario lo anota asi cuando se marca la casilla.
function ctPreavisoAlFirmar(c) {
  return Boolean(c && c.preaviso_entregado_en && c.fecha_inicio
    && c.preaviso_entregado_en === c.fecha_inicio);
}

// El estado de un contrato en palabras: prueba, preaviso y evaluacion. Vive
// aqui y no dentro de la pantalla porque es la LECTURA del contrato, y la
// leen dos sitios -- la tabla de registrados y la ficha del empleado.
// Escrito dos veces, un dia uno de los dos se queda viejo.
//
// Los dias los cuenta la base (dias_para_prueba, ver
// kardex_contratos_alertas) y ese es el dato bueno: si el reloj del equipo
// esta corrido, un plazo "a tiempo" podria estar pasado de verdad. La ficha
// del empleado lee la tabla directo y no los trae, asi que ahi se compara
// contra la fecha del navegador. Para decir "vencida" o "hasta" un dia de
// corrimiento no cambia nada; el plazo que si importa es el del preaviso, y
// la ficha no lo cuenta -- solo muestra la fecha limite.
function ctEstadosContrato(c) {
  const hoy = ctAIso(new Date());
  const yaPaso = (iso, dias) => (dias === null || dias === undefined ? iso < hoy : dias < 0);
  const estados = [];

  if (c.fin_periodo_prueba) {
    if (c.prueba_evaluada_en) {
      estados.push(`prueba evaluada el ${ctFormatFecha(c.prueba_evaluada_en)}${
        c.prueba_resultado ? ` (${c.prueba_resultado === 'CONTINUAR' ? 'se queda' : 'sale'})` : ''}`);
    } else {
      estados.push(yaPaso(c.fin_periodo_prueba, c.dias_para_prueba)
        ? `prueba vencida el ${ctFormatFecha(c.fin_periodo_prueba)}`
        : `prueba hasta el ${ctFormatFecha(c.fin_periodo_prueba)}`);
    }
  } else {
    estados.push('sin periodo de prueba registrado');
  }
  // El preaviso tiene tres estados sin entregar, no uno. Antes todos
  // decian "pendiente, antes del X", y en la ficha del empleado -- que
  // muestra TODOS los contratos, no solo el ultimo -- eso ponia un
  // "preaviso pendiente" en cada contrato viejo, con una fecha limite de
  // hace meses y que ya no hay como cumplir.
  if (c.fecha_fin) {
    if (c.preaviso_entregado_en && ctPreavisoAlFirmar(c)) {
      estados.push('preaviso entregado al firmar');
    } else if (c.preaviso_entregado_en) {
      estados.push(`preaviso entregado el ${ctFormatFecha(c.preaviso_entregado_en)}${
        c.decision ? ` (${c.decision === 'RENOVAR' ? 'renovar' : 'no renovar'})` : ''}`);
    } else if (c.fecha_fin < hoy) {
      // El contrato ya se acabo: lo que falta no es avisar, es el registro
      // de si se aviso. Decirle "pendiente" a eso manda a buscar una
      // tarea que no existe.
      estados.push('sin preaviso registrado');
    } else if (c.fecha_limite_preaviso && c.fecha_limite_preaviso < hoy) {
      // Todavia corre, pero el plazo de los 30 dias ya paso: si nadie
      // aviso, el contrato se prorroga solo. Eso no es un pendiente, es
      // una renovacion que nadie decidio.
      estados.push(`preaviso sin entregar, el plazo venció el ${ctFormatFecha(c.fecha_limite_preaviso)}`);
    } else {
      estados.push(`preaviso pendiente, antes del ${ctFormatFecha(c.fecha_limite_preaviso)}`);
    }
  }
  if (c.evaluacion_realizada_en) {
    estados.push(`evaluado para la prórroga el ${ctFormatFecha(c.evaluacion_realizada_en)}${
      c.evaluacion_recomendacion
        ? ` (${c.evaluacion_recomendacion === 'CONTINUAR' ? 'se prorroga' : 'no se prorroga'})` : ''}`);
  } else if (c.fecha_evaluacion_interna) {
    estados.push(`evaluar para la prórroga antes del ${ctFormatFecha(c.fecha_evaluacion_interna)}`);
  } else if (c.tipo === 'FIJO' && c.fecha_fin) {
    estados.push('sin fecha interna de evaluación');
  }
  return estados;
}

function ctPuedeEditar() {
  if (window.APP_ROLE === 'admin') return true;
  if (window.APP_GRUPO === 'GESTION HUMANA') return true;
  const p = (window.APP_PERMISOS_MODULOS || {})['personal-alertas'];
  return !!(p && (p.agregar || p.editar));
}

// Espejo de kardex_contratos_puede_ver() (ver
// sql/contratos_laborales_2026-10-22.sql): el permiso de leer contratos es
// el de la pantalla de alertas, aunque se lean desde la ficha del empleado.
//
// Hace falta del lado del navegador para una sola cosa: a quien no pueda
// verlos, la base le devuelve cero filas, y "sin contratos registrados" es
// falso -- lo que pasa es que no los puede ver. Con el espejo la ficha
// esconde el bloque en vez de mentir.
function ctPuedeVer() {
  if (window.APP_ROLE === 'admin') return true;
  if (window.APP_GRUPO === 'GESTION HUMANA') return true;
  const p = (window.APP_PERMISOS_MODULOS || {})['personal-alertas'];
  return !!(p && p.ver);
}

function ctMensajeError(err) {
  const codigo = String((err && err.code) || '');
  const texto = [err && err.message, err && err.hint, err && err.details]
    .filter(Boolean).join(' ') || String(err || '');
  if (/relation .* does not exist|PGRST205|PGRST202|kardex_contratos/i.test(texto) && /does not exist|not find/i.test(texto)) {
    return 'Falta correr sql/contratos_laborales_2026-10-22.sql y sql/contratos_evaluacion_interna_2026-11-28.sql en la base de datos.';
  }
  if (codigo === '42501' || /permission denied|row-level security|policy/i.test(texto)) {
    // El servidor ya dice QUE es lo que no se puede, y son cosas distintas:
    // "ver los contratos", "registrar preavisos", "registrar evaluaciones de
    // contrato". Aplanarlas todas a "registrar contratos" mandaba a buscar el
    // problema al lado equivocado -- la pantalla hablaba de registrar cuando
    // lo que faltaba era permiso de VER, y entonces esto no se leia como un
    // problema de permisos sino como que las alertas no existian.
    const propio = String((err && err.message) || '');
    if (/^Tu cuenta no tiene permiso/i.test(propio)) return propio;
    return 'Tu cuenta no tiene permiso para registrar contratos.';
  }
  if (/kardex_contratos_fin_despues_inicio/i.test(texto)) {
    return 'La fecha de terminación tiene que ser posterior a la de inicio.';
  }
  if (/kardex_contratos_prueba_dentro/i.test(texto)) {
    return 'El fin del periodo de prueba tiene que caer dentro del contrato.';
  }
  if (/kardex_contratos_eval_interna_dentro_chk/i.test(texto)) {
    return 'La fecha interna de evaluación tiene que caer dentro del contrato.';
  }
  if (/kardex_contratos_eval_hecha_despues_chk/i.test(texto)) {
    return 'La evaluación no puede tener fecha anterior al inicio del contrato.';
  }
  if (/kardex_contratos_eval_necesita_interna_chk/i.test(texto)
      || /fecha interna de evaluacion/i.test(texto)) {
    return 'Primero hay que ponerle al contrato la fecha interna de evaluación, que es el plazo contra el que se mide.';
  }
  if (/kardex_contratos_evaluacion_recomendacion_chk/i.test(texto)) {
    return 'La recomendación solo puede ser continuar o no continuar.';
  }
  return texto || 'No se pudo completar.';
}

const ContratosAlertas = {
  // Lo monta personal-alertas.js en su onEnter, y le pasa los empleados que
  // ya cargo con su perfil: de ahi sale la fecha de ingreso, que es lo unico
  // que permite saber quien es nuevo. No se vuelven a pedir aqui para no
  // traer 374 filas dos veces en la misma pantalla.
  async montar(empleados) {
    if (Array.isArray(empleados)) this._personas = empleados;
    if (!document.getElementById('ct-prueba-lista')) return;
    if (!this._bound) {
      document.getElementById('ct-ventana')
        .addEventListener('change', () => this._pintar());
      // El buscador solo repinta la tabla de registrados: no toca las tres
      // alertas de arriba, que son el trabajo pendiente y no se filtran por
      // nombre.
      document.getElementById('ct-buscar')
        ?.addEventListener('input', () => this._pintarTodos());
      const nuevo = document.getElementById('ct-nuevo-btn');
      nuevo.addEventListener('click', () => this._abrirModal(null));
      nuevo.classList.toggle('hidden', !ctPuedeEditar());
      // Cada indicador lleva al panel que lo explica. Son cinco numeros
      // arriba y cinco paneles repartidos en una pantalla larga; sin esto
      // hay que bajar buscando a cual corresponde el que uno miro.
      document.querySelectorAll('[data-ct-ir]').forEach((tarjeta) => {
        const ir = () => this._irAPanel(tarjeta.dataset.ctIr);
        tarjeta.addEventListener('click', ir);
        tarjeta.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ir(); }
        });
      });
      this._bound = true;
    }
    await this._cargar();
  },

  _irAPanel(id) {
    const panel = document.getElementById(id);
    if (!panel) return;
    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    panel.classList.remove('ct-resaltado');
    // Se fuerza el reflujo para que la animacion vuelva a correr cuando se
    // hace clic dos veces seguidas en el mismo indicador.
    void panel.offsetWidth;
    panel.classList.add('ct-resaltado');
  },

  async _cargar() {
    const mensaje = document.getElementById('ct-mensaje');
    try {
      this._contratos = await DB.getAlertasContratos(CT_DIAS_PREAVISO_LEY);
      this._fallo = null;
      mensaje.textContent = '';
      mensaje.className = 'muted';
    } catch (err) {
      this._contratos = [];
      // Se guarda el motivo, no solo se muestra: _pintar lo necesita para no
      // afirmar que no hay nada pendiente. Ver el comentario de _pintar.
      this._fallo = ctMensajeError(err);
      mensaje.textContent = this._fallo;
      mensaje.className = 'muted form-msg error';
    }
    this._pintar();
  },

  _ventana() {
    return Number(document.getElementById('ct-ventana').value) || 45;
  },

  _pintar() {
    // Si no se pudo leer, no hay nada que clasificar -- y sobre todo no se
    // puede pintar "al dia".
    //
    // Antes esto no se distinguia: la lista quedaba vacia y con la lista
    // vacia los cinco indicadores daban 0 y los tres paneles mostraban el
    // visto verde de "Ningun preaviso pendiente en este plazo". O sea que la
    // pantalla AFIRMABA que no habia nada que hacer cuando lo que habia
    // pasado es que la cuenta no tenia permiso de ver los contratos. El unico
    // rastro era un texto chico al lado del filtro. Por eso esto se reportaba
    // como "no me salen las alertas" y no como "no tengo permiso", y por eso
    // ningun cambio en como se clasifican las alertas lo podia arreglar.
    if (this._fallo) { this._pintarFallo(); return; }
    const todos = this._contratos || [];
    const ventana = this._ventana();
    const activos = todos.filter((c) => c.activo !== false);

    // Periodo de prueba: solo los que todavia no han vencido o vencieron
    // hace poco -- uno de hace seis meses ya no es una alerta, es historia.
    //
    // Con el filtro en "Todo" ese tope de 15 dias se levanta. Antes no: el
    // filtro decia "Todo" y seguia escondiendo los vencidos hace mas de
    // quince dias, asi que quien no veia su contrato lo ponia en Todo -- que
    // es lo unico que se puede hacer desde la pantalla -- y seguia sin verlo.
    //
    // Desde diciembre de 2026 el panel es la lista de evaluaciones de prueba
    // por hacer (indicador 4): la que ya se anoto sale, igual que en el
    // panel de la prorroga.
    const sinTope = ventana >= 9999;
    const prueba = activos
      .filter((c) => c.dias_para_prueba !== null && !c.prueba_evaluada_en
        && c.dias_para_prueba <= ventana
        && (sinTope || c.dias_para_prueba >= -15))
      .sort((a, b) => a.dias_para_prueba - b.dias_para_prueba);

    // Preaviso: los que no se han entregado. Los vencidos van de primeros y
    // nunca se esconden, aunque el filtro sea corto: ese plazo ya se paso y
    // esconderlo seria taparlo.
    const preaviso = activos
      .filter((c) => c.fecha_fin && !c.preaviso_entregado_en)
      .filter((c) => c.dias_para_preaviso <= ventana)
      .sort((a, b) => a.dias_para_preaviso - b.dias_para_preaviso);

    // Evaluacion de contrato (indicador 4): los que tienen fecha interna y
    // todavia no se han evaluado. Igual que el preaviso, los vencidos no se
    // esconden nunca: evaluar tarde ya cuenta como incumplimiento.
    const evaluacion = activos
      .filter((c) => c.fecha_evaluacion_interna && !c.evaluacion_realizada_en)
      .filter((c) => c.dias_para_evaluacion <= ventana)
      .sort((a, b) => a.dias_para_evaluacion - b.dias_para_evaluacion);

    const fijos = todos.filter((c) => c.tipo === 'FIJO' && c.activo !== false).length;
    document.getElementById('ct-kpi-prueba').textContent = prueba.filter((c) => c.dias_para_prueba >= 0).length;
    document.getElementById('ct-kpi-preaviso').textContent = preaviso.length;
    document.getElementById('ct-kpi-evaluacion').textContent = evaluacion.length;
    document.getElementById('ct-kpi-total').textContent = fijos;

    const vencidos = preaviso.filter((c) => c.dias_para_preaviso < 0).length;
    // Se dice cuantos ya vencieron, igual que en los otros dos paneles: el
    // KPI de arriba cuenta solo los que estan POR vencer, asi que puede decir
    // 0 mientras esta lista muestra cinco. Sin esta aclaracion los dos
    // numeros se contradicen a la vista.
    const pruebaVencidos = prueba.filter((c) => c.dias_para_prueba < 0).length;
    document.getElementById('ct-prueba-subtitulo').textContent = prueba.length
      ? `${prueba.length} contrato(s)${pruebaVencidos ? ` — ${pruebaVencidos} con el plazo ya vencido` : ''}`
      : '';
    document.getElementById('ct-preaviso-subtitulo').textContent = preaviso.length
      ? `${preaviso.length} contrato(s)${vencidos ? ` — ${vencidos} con el plazo ya vencido` : ''}`
      : '';

    const evalVencidos = evaluacion.filter((c) => c.dias_para_evaluacion < 0).length;
    document.getElementById('ct-eval-subtitulo').textContent = evaluacion.length
      ? `${evaluacion.length} contrato(s)${evalVencidos ? ` — ${evalVencidos} con el plazo ya vencido` : ''}`
      : '';

    // Los contratos a termino fijo SIN fecha interna son el agujero del
    // indicador 4: no aparecen como incumplimiento, simplemente no se
    // cuentan. Se dice aqui para que no pase inadvertido.
    const notaEval = document.getElementById('ct-eval-nota');
    if (notaEval) {
      const sinFecha = todos.filter((c) => c.activo !== false && c.tipo === 'FIJO'
        && c.fecha_fin && !c.fecha_evaluacion_interna).length;
      notaEval.textContent = sinFecha
        ? `${sinFecha} contrato(s) a término fijo no tienen fecha interna de evaluación, así que no cuentan en el indicador 4.`
        : '';
    }

    this._pintarLista('ct-prueba-lista', prueba, 'prueba');
    this._pintarLista('ct-preaviso-lista', preaviso, 'preaviso');
    this._pintarLista('ct-eval-lista', evaluacion, 'evaluacion');
    this._pintarNuevos();
    this._pintarTodos();
  },

  // Lo que se pinta cuando no se pudo leer. Los indicadores van a "—" y no a
  // 0, que es un dato y seria mentira; cada panel dice el motivo.
  //
  // El panel de personas nuevas tambien: sale de los empleados MENOS los que
  // tienen contrato, y sin la lista de contratos todo el mundo parece estar
  // sin contrato. Pintarlo con lo que hay inflaria esa alerta justo cuando
  // menos se puede confiar en ella.
  _pintarFallo() {
    const motivo = this._fallo || 'No se pudieron leer los contratos.';
    ['ct-kpi-nuevos', 'ct-kpi-prueba', 'ct-kpi-evaluacion', 'ct-kpi-preaviso',
      'ct-kpi-total'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.textContent = '—';
    });
    ['ct-nuevos-subtitulo', 'ct-prueba-subtitulo', 'ct-eval-subtitulo',
      'ct-preaviso-subtitulo', 'ct-todos-subtitulo', 'ct-nuevos-nota',
      'ct-eval-nota'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.textContent = '';
    });
    ['ct-nuevos-lista', 'ct-prueba-lista', 'ct-eval-lista', 'ct-preaviso-lista',
      'ct-todos-lista'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = ctPanelFallo(motivo);
    });
  },

  // ---- Personas nuevas sin contrato registrado --------------------------
  //
  // Es el principio de la cadena y faltaba entero: las otras tres alertas
  // salen de un contrato registrado, asi que de alguien a quien nadie le
  // registro el contrato no avisaban nada -- ni de su periodo de prueba, ni
  // de su preaviso. El 2026-12-03 eso eran 54 de las 57 personas que habian
  // entrado en los ultimos 90 dias.
  //
  // El periodo de prueba de esta gente se calcula desde la fecha de ingreso
  // (18 dias), sin esperar a que exista el contrato: la fecha se vence igual
  // aunque nadie lo haya registrado.
  _personasNuevas() {
    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);
    const conContrato = new Set((this._contratos || []).map((c) => c.employee_id));
    return (this._personas || [])
      .filter((e) => e.activo !== false && !conContrato.has(e.id))
      .map((e) => {
        const iso = (e.perfil_sociodemografico || {}).fecha_ingreso || null;
        const ingreso = ctParseFecha(iso);
        if (!ingreso) return null;
        const dias = ctDiasEntre(ingreso, hoy);
        if (dias < 0 || dias > CT_DIAS_NUEVO) return null;
        const finPrueba = ctFinPlazoDias(ingreso, CT_PRUEBA_DIAS);
        return {
          id: e.id,
          nombre: e.nombre,
          cedula: e.cedula,
          cargo: e.cargo,
          fecha_ingreso: iso,
          dias_desde_ingreso: dias,
          fin_prueba: ctAIso(finPrueba),
          dias_para_prueba: ctDiasEntre(hoy, finPrueba),
          fin_primer_contrato: ctAIso(ctFinPlazoMeses(ingreso, CT_MESES_PRIMER_CONTRATO)),
        };
      })
      .filter(Boolean)
      .sort((a, b) => a.dias_para_prueba - b.dias_para_prueba);
  },

  _pintarNuevos() {
    const caja = document.getElementById('ct-nuevos-lista');
    if (!caja) return;
    const nuevas = this._personasNuevas();
    const kpi = document.getElementById('ct-kpi-nuevos');
    if (kpi) kpi.textContent = nuevas.length;

    const subtitulo = document.getElementById('ct-nuevos-subtitulo');
    if (subtitulo) {
      const sinPrueba = nuevas.filter((p) => p.dias_para_prueba < 0).length;
      subtitulo.textContent = nuevas.length
        ? `${nuevas.length} persona(s) de los últimos ${CT_DIAS_NUEVO} días${
          sinPrueba ? ` — a ${sinPrueba} ya se le pasó el periodo de prueba` : ''}`
        : '';
    }

    // Sin fecha de ingreso no hay forma de saber si alguien es nuevo. Se
    // dice cuantos son, porque son gente que esta alerta no puede ver: el
    // dato se llena en el perfil sociodemografico del empleado.
    const nota = document.getElementById('ct-nuevos-nota');
    if (nota) {
      const conContrato = new Set((this._contratos || []).map((c) => c.employee_id));
      const sinFecha = (this._personas || []).filter((e) => e.activo !== false
        && !conContrato.has(e.id)
        && !(e.perfil_sociodemografico || {}).fecha_ingreso).length;
      // El aviso no sirve de nada si no viene con por donde arreglarlo: el
      // dato se llena en el perfil de cada empleado, uno por uno, y eran 93.
      // El boton abre la pantalla que las completa en bloque.
      nota.innerHTML = sinFecha
        ? `${sinFecha} persona(s) activas no tienen fecha de ingreso en su perfil, así que `
          + `esta alerta no las puede mirar.`
          + (window.FechasIngreso && ctPuedeEditar()
            ? ' <button type="button" class="btn-secondary" id="ct-completar-fechas">Completar fechas de ingreso</button>'
            : '')
        : '';
      document.getElementById('ct-completar-fechas')?.addEventListener('click', () => {
        FechasIngreso.abrir(this._personas, async () => {
          // Se vuelven a pedir los empleados: lo que acaba de guardarse no
          // esta en la copia que tiene la pantalla, y sin esto la alerta
          // seguiria diciendo que a esa gente le falta la fecha.
          try {
            this._personas = await DB.getEmployeesConPerfil({ onlyActive: false });
          } catch (e) { /* se queda con la copia vieja hasta la proxima carga */ }
          this._pintar();
        });
      });
    }

    if (!nuevas.length) {
      caja.innerHTML = ctPanelVacio(
        `Todo el que entró en los últimos ${CT_DIAS_NUEVO} días tiene contrato registrado.`);
      return;
    }

    caja.innerHTML = nuevas.map((p) => {
      const d = p.dias_para_prueba;
      // El chip de la izquierda cuenta los dias de PRUEBA que quedan, que es
      // el plazo que corre; la frase de abajo dice hasta cuando van la
      // prueba y el primer contrato, por si hay que escribirlo en el papel.
      const detalle = d < 0
        ? `La prueba se venció el ${ctFormatFecha(p.fin_prueba)}. Si se registra ahora, `
          + `el primer contrato de ${CT_MESES_PRIMER_CONTRATO} meses iría hasta el `
          + `${ctFormatFecha(p.fin_primer_contrato)}.`
        : `Prueba de ${CT_PRUEBA_DIAS} días hasta el ${ctFormatFecha(p.fin_prueba)} · `
          + `primer contrato de ${CT_MESES_PRIMER_CONTRATO} meses hasta el `
          + `${ctFormatFecha(p.fin_primer_contrato)}`;
      return ctFilaAlerta({
        dias: d,
        nombre: p.nombre,
        sub: [
          ctEscapeHtml(p.cargo || 'Sin cargo'),
          `Entró el <b>${ctFormatFecha(p.fecha_ingreso)}</b> (hace ${p.dias_desde_ingreso} día(s))`,
        ],
        detalle,
        detalleAviso: d < 0,
        acciones: ctPuedeEditar()
          ? `<button type="button" data-nuevo="${p.id}">Registrar contrato</button>`
          : '',
      });
    }).join('');

    caja.querySelectorAll('[data-nuevo]').forEach((b) => {
      b.addEventListener('click', () => this._registrarDeNuevo(
        nuevas.find((p) => p.id === b.dataset.nuevo)));
    });
  },

  // Abre el formulario ya diligenciado con la politica: empieza el dia que
  // entro, dura 3 meses, la prueba son 18 dias y el preaviso se entrega al
  // firmar. Todo queda editable.
  async _registrarDeNuevo(persona) {
    if (!persona) return;
    await this._abrirModal(null);
    const buscar = document.getElementById('ct-empleado-buscar');
    const oculto = document.getElementById('ct-empleado-id');
    if (!buscar || !oculto) return;
    oculto.value = persona.id;
    buscar.value = `${persona.nombre} — CC ${persona.cedula || ''}`.trim();
    buscar.readOnly = true;
    document.getElementById('ct-tipo').value = 'FIJO';
    document.getElementById('ct-inicio').value = persona.fecha_ingreso;
    const duracion = document.getElementById('ct-duracion');
    duracion.value = String(CT_MESES_PRIMER_CONTRATO);
    // Dispara el mismo recalculo que si lo hubiera elegido una persona, para
    // que la terminacion, la prueba y la evaluacion salgan de un solo sitio.
    duracion.dispatchEvent(new Event('change'));
  },

  // ---- Lo que hay registrado --------------------------------------------
  //
  // Esta tabla no depende del filtro de arriba ni de ninguna fecha: lista
  // todo lo que devuelve la base. Es la que responde "registre el contrato,
  // ¿donde quedo?", que es la pregunta que las tres alertas no contestan
  // cuando el contrato ya no cae en ninguna.
  //
  // La funcion de la base devuelve UN contrato por persona, el mas reciente
  // (ver el "distinct on (employee_id)" de kardex_contratos_alertas): las
  // prorrogas anteriores no vienen y por eso aca no se prometen.
  _pintarTodos() {
    const caja = document.getElementById('ct-todos-lista');
    if (!caja) return;
    const subtitulo = document.getElementById('ct-todos-subtitulo');
    const todos = (this._contratos || [])
      .slice()
      .sort((a, b) => String(b.fecha_fin || '').localeCompare(String(a.fecha_fin || '')));

    const busca = (document.getElementById('ct-buscar')?.value || '').trim().toLowerCase();
    const filas = !busca ? todos : todos.filter((c) => {
      const heno = `${c.nombre || ''} ${c.cedula || ''}`.toLowerCase();
      return busca.split(/\s+/).every((t) => heno.includes(t));
    });

    if (subtitulo) {
      subtitulo.textContent = !todos.length
        ? 'Todavía no hay contratos registrados.'
        : busca
          ? `${filas.length} de ${todos.length} contrato(s)`
          : `${todos.length} contrato(s) — el más reciente de cada persona`;
    }

    if (!todos.length) {
      caja.innerHTML = `<p class="empty-note">Nada registrado todavía. Con el botón
        <strong>Registrar contrato</strong> se crea el primero, y de sus fechas salen
        las alertas de arriba.</p>`;
      return;
    }
    if (!filas.length) {
      caja.innerHTML = '<p class="empty-note">Ningún contrato coincide con lo buscado.</p>';
      return;
    }

    caja.innerHTML = filas.map((c) => {
      const partes = [CT_TIPOS[c.tipo] || c.tipo || 'Sin tipo', ctPlazoContrato(c)];

      // El estado se escribe en palabras y no con colores: esta tabla se lee
      // para saber que falta, no para alarmar -- de alarmar se encargan los
      // tres paneles de arriba.
      const estados = ctEstadosContrato(c);

      const accion = ctPuedeEditar()
        ? `<button type="button" class="btn-secondary" data-contrato="${c.id}">Abrir</button>`
        : '';

      const n = Number(c.numero_contrato) || 1;
      return ctFilaAlerta({
        tono: 'neutro',
        // "2º contrato" y no "2ª vez": el mismo numero sale en la ficha del
        // empleado, y ahi hay tres contratos en pantalla a la vez. Que la
        // etiqueta diga lo mismo en los dos sitios es lo que evita que
        // alguien lea "2" en una pantalla y "2" en la otra creyendo que
        // hablan del mismo sitio en la cuenta.
        chip: `<div class="alerta-dias"><b>${n}</b><span>${n === 1 ? 'er contrato' : 'º contrato'}</span></div>`,
        nombre: c.nombre,
        extra: c.activo === false ? ' <span class="item-retirado">retirado</span>' : '',
        sub: [
          `CC ${ctEscapeHtml(c.cedula || '—')}`,
          ctEscapeHtml(c.cargo || 'Sin cargo'),
          ...partes.map((t) => ctEscapeHtml(t)),
        ],
        detalle: ctEscapeHtml(estados.join(' · ')),
        acciones: accion,
      });
    }).join('');

    caja.querySelectorAll('[data-contrato]').forEach((b) => {
      b.addEventListener('click', () => this._abrirModal(
        (this._contratos || []).find((c) => c.id === b.dataset.contrato)));
    });
  },

  _pintarLista(elId, filas, clase) {
    const caja = document.getElementById(elId);
    if (!caja) return;
    const VACIO = {
      prueba: 'Ninguna evaluación de periodo de prueba pendiente en este plazo.',
      preaviso: 'Ningún preaviso pendiente en este plazo.',
      evaluacion: 'Ninguna evaluación pendiente en este plazo.',
    };
    if (!filas.length) {
      caja.innerHTML = ctPanelVacio(VACIO[clase] || 'Nada pendiente por ahora.');
      return;
    }

    const DIAS = {
      prueba: 'dias_para_prueba',
      preaviso: 'dias_para_preaviso',
      evaluacion: 'dias_para_evaluacion',
    };
    const FECHA = {
      prueba: 'fin_periodo_prueba',
      preaviso: 'fecha_limite_preaviso',
      evaluacion: 'fecha_evaluacion_interna',
    };
    const ROTULO = {
      prueba: 'El líder evalúa antes del',
      preaviso: 'Avisar antes del',
      evaluacion: 'Evaluar antes del',
    };
    // La alerta de la prueba se abre 5 dias antes de que termine (es lo que
    // fijo Gestion Humana). Se dice en la fila: antes de esa fecha la
    // persona lleva muy poco tiempo para que el lider la pueda evaluar.
    const desdeAlerta = (c) => {
      const fin = ctParseFecha(c.fin_periodo_prueba);
      if (!fin) return '';
      return ctAIso(new Date(fin.getFullYear(), fin.getMonth(), fin.getDate() - CT_DIAS_ALERTA_PRUEBA));
    };

    caja.innerHTML = filas.map((c) => {
      const dias = c[DIAS[clase]];
      const fecha = c[FECHA[clase]];
      let accion = '';
      if (ctPuedeEditar()) {
        if (clase === 'preaviso') {
          accion = `<button type="button" data-preaviso="${c.id}">Registrar entrega</button>
                    <button type="button" class="btn-secondary" data-contrato="${c.id}">Contrato</button>`;
        } else if (clase === 'evaluacion') {
          accion = `<button type="button" data-evaluacion="${c.id}">Registrar evaluación</button>
                    <button type="button" class="btn-secondary" data-contrato="${c.id}">Contrato</button>`;
        } else if (clase === 'prueba' && 'prueba_evaluada_en' in c) {
          // Solo si la base ya devuelve la evaluacion de prueba: con la base
          // de antes de sql/contratos_prueba_prorroga_2026-12-23.sql el boton
          // llamaria a una funcion que no existe.
          accion = `<button type="button" data-eval-prueba="${c.id}">Registrar evaluación</button>
                    <button type="button" class="btn-secondary" data-contrato="${c.id}">Contrato</button>`;
        } else {
          accion = `<button type="button" class="btn-secondary" data-contrato="${c.id}">Ver contrato</button>`;
        }
      }
      const aviso = clase === 'preaviso' ? ctAvisoProrrogas(c) : '';

      return ctFilaAlerta({
        dias,
        nombre: c.nombre,
        sub: [
          ctEscapeHtml(c.cargo || 'Sin cargo'),
          `${ROTULO[clase]} <b>${ctFormatFecha(fecha)}</b>`,
          (clase === 'prueba' && dias > CT_DIAS_ALERTA_PRUEBA)
            ? `alerta desde el ${ctFormatFecha(desdeAlerta(c))}` : '',
          (clase === 'preaviso' || clase === 'evaluacion')
            ? `Vence ${ctFormatFecha(c.fecha_fin)}` : '',
          // Con el preaviso entregado al firmar ya no hay plazo de preaviso
          // que mostrar: el contrato puede terminar en su fecha.
          (clase === 'evaluacion' && c.fecha_limite_preaviso && !c.preaviso_entregado_en)
            ? `Preaviso ${ctFormatFecha(c.fecha_limite_preaviso)}` : '',
        ],
        detalle: aviso ? ctEscapeHtml(aviso) : '',
        detalleAviso: Boolean(aviso),
        acciones: accion,
      });
    }).join('');

    caja.querySelectorAll('[data-preaviso]').forEach((b) => {
      b.addEventListener('click', () => this._registrarPreaviso(
        (this._contratos || []).find((c) => c.id === b.dataset.preaviso)));
    });
    caja.querySelectorAll('[data-evaluacion]').forEach((b) => {
      b.addEventListener('click', () => this._registrarEvaluacion(
        (this._contratos || []).find((c) => c.id === b.dataset.evaluacion)));
    });
    caja.querySelectorAll('[data-eval-prueba]').forEach((b) => {
      b.addEventListener('click', () => this._registrarEvalPrueba(
        (this._contratos || []).find((c) => c.id === b.dataset.evalPrueba)));
    });
    caja.querySelectorAll('[data-contrato]').forEach((b) => {
      b.addEventListener('click', () => this._abrirModal(
        (this._contratos || []).find((c) => c.id === b.dataset.contrato)));
    });
  },

  // ---- Registrar o corregir un contrato ---------------------------------

  // `alGuardar` lo pasa quien abra el formulario desde OTRA pantalla (la
  // ficha del empleado): al guardar hay que refrescar esa, no repintar los
  // paneles de alertas, que no son lo que la persona esta mirando. Va de
  // parametro y no guardado en el objeto a proposito -- asi viaja en la
  // cadena de llamadas (un contrato abre una prorroga, que abre otro
  // formulario) y no se queda pegado para el siguiente que abra el
  // formulario desde la pantalla de alertas.
  async _abrirModal(contrato, alGuardar = null) {
    const esNuevo = !contrato;
    if (esNuevo && !this._empleados) {
      this._empleados = await DB.getEmployees({ onlyActive: true });
    }

    document.getElementById('modal-box').classList.add('modal-wide');
    document.getElementById('modal-backdrop').classList.remove('hidden');
    document.getElementById('modal-body').innerHTML = `
      <div class="detalle-header">
        <div class="detalle-header-info">
          <div class="detalle-nombre">${esNuevo ? 'Registrar contrato' : ctEscapeHtml(contrato.nombre)}</div>
          <div class="detalle-sub">${esNuevo
            ? 'Contrato a término fijo: de aquí salen las alertas de periodo de prueba y preaviso.'
            : `CC ${ctEscapeHtml(contrato.cedula)} · ${ctEscapeHtml(contrato.cargo || 'Sin cargo')}`}</div>
        </div>
      </div>

      <div class="modal-section">
        <form class="form" id="ct-form">
          ${esNuevo ? `
          <label>Empleado <span class="req-star">*</span>
            <div class="combobox" id="ct-combobox">
              <input type="text" id="ct-empleado-buscar" autocomplete="off" placeholder="Buscar por nombre o cédula…" />
              <input type="hidden" id="ct-empleado-id" />
              <ul class="combobox-list hidden" id="ct-empleado-lista"></ul>
            </div>
          </label>` : ''}

          <div class="form-row">
            <label>Tipo de contrato
              <select id="ct-tipo">
                ${Object.entries(CT_TIPOS).map(([v, t]) =>
                  `<option value="${v}">${ctEscapeHtml(t)}</option>`).join('')}
              </select>
            </label>
            <label>Fecha de inicio <span class="req-star">*</span>
              <input type="date" id="ct-inicio" value="${ctEscapeHtml(contrato?.fecha_inicio || '')}" required />
            </label>
          </div>

          <div class="form-row">
            <label>Duración
              <select id="ct-duracion">
                <option value="">Elegir para calcular…</option>
                <option value="2">2 meses</option>
                <option value="3">3 meses (primer contrato y prórroga)</option>
                <option value="4">4 meses</option>
                <option value="6">6 meses</option>
                <option value="12">1 año</option>
              </select>
            </label>
            <label>Fecha de terminación
              <input type="date" id="ct-fin" value="${ctEscapeHtml(contrato?.fecha_fin || '')}" />
            </label>
          </div>
          <p class="empty-note">La duración solo propone la fecha; manda lo que diga el contrato firmado.</p>

          <label>Fin del periodo de prueba
            <input type="date" id="ct-prueba" value="${ctEscapeHtml(contrato?.fin_periodo_prueba || '')}" />
          </label>
          <p class="empty-note" id="ct-prueba-nota"></p>

          ${esNuevo ? `
          <label class="checkbox-label">
            <input type="checkbox" id="ct-preaviso-firma" checked />
            El preaviso de terminación se entrega con el contrato, al firmar
          </label>
          <p class="empty-note">Es el proceso de Gestión Humana desde diciembre de 2026: con el preaviso
            entregado, el contrato puede terminar en su fecha, y la evaluación del líder decide la
            prórroga ${CT_DIAS_MARGEN_EVALUACION} días antes del vencimiento.</p>` : ''}

          <label>Fecha interna de evaluación (prórroga)
            <input type="date" id="ct-eval-interna" value="${ctEscapeHtml(contrato?.fecha_evaluacion_interna || '')}" />
          </label>
          <p class="empty-note" id="ct-eval-nota-form"></p>

          <label>Observaciones
            <textarea id="ct-observaciones" rows="2">${ctEscapeHtml(contrato?.observaciones || '')}</textarea>
          </label>

          <div style="display:flex; gap:0.6rem; flex-wrap:wrap; margin-top:0.8rem">
            <button type="submit" id="ct-guardar">${esNuevo ? 'Registrar' : 'Guardar cambios'}</button>
            <button type="button" class="btn-secondary" id="ct-cerrar">Cancelar</button>
          </div>
          <p id="ct-form-msg" class="form-msg"></p>
        </form>
      </div>

      ${!esNuevo && contrato.fecha_fin ? `
      <div class="modal-section">
        <h3 class="modal-section-title">Prórroga</h3>
        <p class="prose-p">Al prorrogarlo se crea el contrato siguiente, que arranca el día
          después de ${ctFormatFecha(contrato.fecha_fin)} y trae su propia alerta de preaviso.
          El contrato actual queda en el historial.</p>
        ${ctAvisoProrrogas(contrato) ? `<p class="form-msg error">${ctEscapeHtml(ctAvisoProrrogas(contrato))}</p>` : ''}
        <button type="button" class="btn-secondary" id="ct-prorrogar">Registrar prórroga</button>
      </div>` : ''}

      ${!esNuevo && contrato.fin_periodo_prueba ? `
      <div class="modal-section">
        <h3 class="modal-section-title">Evaluación del periodo de prueba</h3>
        ${contrato.prueba_evaluada_en
          ? `<p class="prose-p">Evaluada el ${ctFormatFecha(contrato.prueba_evaluada_en)}: ${
            contrato.prueba_resultado === 'CONTINUAR' ? 'se queda' : 'sale'}${
            contrato.prueba_evaluada_en > contrato.fin_periodo_prueba
              ? ' — fuera de plazo (la prueba terminaba el ' + ctFormatFecha(contrato.fin_periodo_prueba) + ')' : ''}.</p>`
          : `<p class="prose-p">Sin evaluación anotada. La prueba ${
            ctAIso(new Date()) > contrato.fin_periodo_prueba ? 'terminó' : 'termina'} el ${ctFormatFecha(contrato.fin_periodo_prueba)}.</p>
            ${ctPuedeEditar() ? '<button type="button" class="btn-secondary" id="ct-eval-prueba-abrir">Registrar evaluación de prueba</button>' : ''}`}
      </div>` : ''}

      ${!esNuevo && contrato.preaviso_entregado_en ? `
      <div class="modal-section">
        <h3 class="modal-section-title">Preaviso</h3>
        <p class="prose-p">${ctPreavisoAlFirmar(contrato) ? 'Entregado al firmar el contrato' : `Entregado el ${ctFormatFecha(contrato.preaviso_entregado_en)}`}${
          contrato.preaviso_entregado_por_nombre ? ` (lo anotó ${ctEscapeHtml(contrato.preaviso_entregado_por_nombre)})` : ''}.</p>
        ${contrato.decision ? `<p class="prose-p">Decisión: ${contrato.decision === 'RENOVAR' ? 'renovar' : 'no renovar'}.</p>` : ''}
      </div>` : ''}
    `;

    if (contrato) document.getElementById('ct-tipo').value = contrato.tipo || 'FIJO';
    if (esNuevo) this._montarCombobox();

    const inicio = document.getElementById('ct-inicio');
    const fin = document.getElementById('ct-fin');
    const duracion = document.getElementById('ct-duracion');
    const prueba = document.getElementById('ct-prueba');
    const evalInterna = document.getElementById('ct-eval-interna');
    const preavisoFirma = document.getElementById('ct-preaviso-firma');

    const proponer = () => {
      const meses = Number(duracion.value);
      const d = ctParseFecha(inicio.value);
      if (meses && d) fin.value = ctAIso(ctFinPlazoMeses(d, meses));
      if (inicio.value && !prueba.dataset.tocado) {
        prueba.value = ctSugerirFinPrueba(inicio.value);
      }
      if (inicio.value && !evalInterna.dataset.tocado) {
        evalInterna.value = ctSugerirFechaEvaluacion(inicio.value, fin.value,
          this._preavisoEntregado(contrato));
      }
      this._notaPrueba();
      this._notaEvaluacion(contrato);
    };
    duracion.addEventListener('change', proponer);
    inicio.addEventListener('change', proponer);
    fin.addEventListener('change', () => {
      if (!prueba.dataset.tocado || !evalInterna.dataset.tocado) proponer();
      else { this._notaPrueba(); this._notaEvaluacion(contrato); }
    });
    prueba.addEventListener('input', () => { prueba.dataset.tocado = '1'; this._notaPrueba(); });
    evalInterna.addEventListener('input', () => {
      evalInterna.dataset.tocado = '1';
      this._notaEvaluacion(contrato);
    });
    // La casilla mueve la fecha propuesta 30 dias: con el preaviso entregado
    // se decide al vencimiento, sin el, en el limite del preaviso.
    if (preavisoFirma) preavisoFirma.addEventListener('change', proponer);
    this._notaPrueba();
    this._notaEvaluacion(contrato);

    document.getElementById('ct-cerrar').addEventListener('click', () => {
      document.getElementById('modal-backdrop').classList.add('hidden');
    });
    document.getElementById('ct-form')
      .addEventListener('submit', (e) => this._guardar(e, contrato, alGuardar));
    const btnProrroga = document.getElementById('ct-prorrogar');
    if (btnProrroga) btnProrroga.addEventListener('click', () => this._prorrogar(contrato, alGuardar));
    const btnEvalPrueba = document.getElementById('ct-eval-prueba-abrir');
    if (btnEvalPrueba) btnEvalPrueba.addEventListener('click', () => this._registrarEvalPrueba(contrato, alGuardar));
  },

  // Si el preaviso esta (o va a quedar) entregado. En un contrato nuevo lo
  // dice la casilla; en uno registrado, la base.
  _preavisoEntregado(contrato) {
    if (contrato) return Boolean(contrato.preaviso_entregado_en);
    const casilla = document.getElementById('ct-preaviso-firma');
    return Boolean(casilla && casilla.checked);
  },

  // ---- Entrada desde la ficha del empleado ------------------------------
  //
  // El historial de contratos de una persona se ve en su ficha, y desde ahi
  // se registra o se corrige uno. El formulario es este mismo: no hay dos.
  //
  // Para un contrato nuevo el empleado viene fijado -- quien abre desde una
  // ficha ya eligio de quien es el contrato, y volver a buscarlo en el
  // combobox es la via de equivocarse de persona. Mismo gesto que
  // _prorrogar y _registrarDeNuevo.
  async abrirDesdeFicha(contrato, { empleado = null, alGuardar = null } = {}) {
    await this._abrirModal(contrato, alGuardar);
    if (contrato || !empleado) return;
    const buscar = document.getElementById('ct-empleado-buscar');
    const oculto = document.getElementById('ct-empleado-id');
    if (!buscar || !oculto) return;
    oculto.value = empleado.id;
    buscar.value = `${empleado.nombre} — CC ${empleado.cedula || ''}`.trim();
    buscar.readOnly = true;
  },

  // El preaviso y la evaluacion tambien se registran desde la ficha, con el
  // mismo formulario y el mismo aviso de vuelta.
  async registrarPreavisoDesdeFicha(contrato, alGuardar = null) {
    return this._registrarPreaviso(contrato, alGuardar);
  },

  async registrarEvaluacionDesdeFicha(contrato, alGuardar = null) {
    return this._registrarEvaluacion(contrato, alGuardar);
  },

  async registrarEvalPruebaDesdeFicha(contrato, alGuardar = null) {
    return this._registrarEvalPrueba(contrato, alGuardar);
  },

  // La prorroga es un contrato NUEVO, no una fecha cambiada: asi queda
  // cuando vencio el anterior y si se preaviso. Arranca el dia siguiente al
  // vencimiento y, por defecto, dura lo mismo que el que termina.
  //
  // Sin periodo de prueba: solo cabe en el primer contrato con la persona.
  async _prorrogar(contrato, alGuardar = null) {
    const fin = ctParseFecha(contrato.fecha_fin);
    if (!fin) return;
    const inicio = new Date(fin.getFullYear(), fin.getMonth(), fin.getDate() + 1);
    // La prorroga es de 3 meses, que es lo que renueva la empresa, y ya no
    // "lo mismo que duro el anterior": el primer contrato dura 2 meses, de
    // modo que copiar su duracion renovaba de 2 en 2.
    const nuevoFin = ctFinPlazoMeses(inicio, CT_MESES_PRORROGA);

    // Se espera al modal en vez de confiar en el siguiente tick. _abrirModal
    // carga la lista de empleados la primera vez, y esa espera es de red: el
    // setTimeout(0) de antes corria con el formulario todavia sin pintar, no
    // encontraba los campos y se devolvia sin llenar nada. O sea que la
    // primera prorroga de cada sesion abria el formulario en blanco.
    await this._abrirModal(null, alGuardar);
    {
      const buscar = document.getElementById('ct-empleado-buscar');
      const oculto = document.getElementById('ct-empleado-id');
      if (!buscar || !oculto) return;
      oculto.value = contrato.employee_id;
      buscar.value = `${contrato.nombre} — CC ${contrato.cedula}`;
      buscar.readOnly = true;
      document.getElementById('ct-tipo').value = contrato.tipo || 'FIJO';
      document.getElementById('ct-duracion').value = String(CT_MESES_PRORROGA);
      document.getElementById('ct-inicio').value = ctAIso(inicio);
      document.getElementById('ct-fin').value = ctAIso(nuevoFin);
      // La prueba se deja vacia y marcada como tocada, para que el
      // recalculo automatico no la vuelva a llenar.
      const prueba = document.getElementById('ct-prueba');
      prueba.value = '';
      prueba.dataset.tocado = '1';
      const nota = document.getElementById('ct-prueba-nota');
      if (nota) {
        nota.className = 'empty-note';
        nota.textContent = 'En una prórroga no hay periodo de prueba: solo cabe en el primer contrato.';
      }
      // La fecha interna de la prorroga. Antes quedaba vacia (estos campos se
      // llenan sin disparar el recalculo), y una prorroga sin fecha interna
      // no cuenta en el indicador 4: justo la evaluacion que decide si la
      // persona sigue se quedaba sin medir.
      const evalInterna = document.getElementById('ct-eval-interna');
      evalInterna.value = ctSugerirFechaEvaluacion(ctAIso(inicio), ctAIso(nuevoFin),
        this._preavisoEntregado(null));
      this._notaEvaluacion(null);
      const aviso = ctAvisoProrrogas(contrato);
      if (aviso) {
        const msg = document.getElementById('ct-form-msg');
        msg.textContent = aviso;
        msg.className = 'form-msg error';
      }
    }
  },

  _notaPrueba() {
    const nota = document.getElementById('ct-prueba-nota');
    if (!nota) return;
    const inicio = document.getElementById('ct-inicio').value;
    const fin = document.getElementById('ct-fin').value;
    const prueba = document.getElementById('ct-prueba').value;
    const sugerido = ctSugerirFinPrueba(inicio);
    // El aviso del tope legal pesa mas que la nota de donde sale el numero,
    // asi que cuando aparece se queda con el renglon. En ambar si es el
    // caso corriente de la empresa, en rojo solo si es excepcional.
    const aviso = ctAvisoPrueba(inicio, fin, prueba || sugerido);
    if (aviso.texto) {
      nota.textContent = aviso.texto;
      nota.className = aviso.grave ? 'form-msg error' : 'form-msg aviso';
      return;
    }
    nota.className = 'empty-note';
    nota.textContent = sugerido
      ? `${CT_PRUEBA_DIAS} días desde el ingreso, que es la regla de la empresa: daría ${ctFormatFecha(sugerido)}.`
      : 'Pon la fecha de inicio para calcularlo.';
  },

  // La nota del indicador 4. Dice de donde sale la fecha propuesta y, sobre
  // todo, que pasa si se deja vacia: ese contrato sale del indicador.
  _notaEvaluacion(contrato = null) {
    const nota = document.getElementById('ct-eval-nota-form');
    if (!nota) return;
    const inicio = document.getElementById('ct-inicio').value;
    const fin = document.getElementById('ct-fin').value;
    const puesta = document.getElementById('ct-eval-interna').value;
    const entregado = this._preavisoEntregado(contrato);

    if (!puesta) {
      nota.textContent = !fin
        ? 'Sin fecha de terminación no hay nada que decidir: este contrato no entra en el indicador 4.'
        : 'Si la dejas vacía, la evaluación de la prórroga de este contrato no cuenta en el indicador 4 de Gestión Humana.';
      return;
    }

    const sugerido = ctSugerirFechaEvaluacion(inicio, fin, entregado);
    const f = ctParseFecha(fin);
    const limite = f
      ? ctAIso(new Date(f.getFullYear(), f.getMonth(), f.getDate() - CT_DIAS_PREAVISO_LEY))
      : '';
    const partes = [];
    if (entregado) {
      partes.push(`Con el preaviso entregado, la prórroga se decide ${CT_DIAS_MARGEN_EVALUACION} días antes del vencimiento.`);
    } else if (limite) {
      partes.push(`El preaviso se vence el ${ctFormatFecha(limite)}.`);
    }
    if (sugerido && sugerido !== puesta) {
      partes.push(`Lo propuesto era ${ctFormatFecha(sugerido)}.`);
    }
    // Sin preaviso entregado, evaluar despues de su limite no sirve para
    // decidir: cuando llegue la evaluacion el contrato ya se prorrogo solo.
    if (!entregado && limite && puesta > limite) {
      partes.push('Ojo: queda DESPUÉS del límite del preaviso, así que la evaluación llegaría tarde para decidir.');
    }
    nota.textContent = partes.join(' ');
  },

  _montarCombobox() {
    const buscar = document.getElementById('ct-empleado-buscar');
    const oculto = document.getElementById('ct-empleado-id');
    const lista = document.getElementById('ct-empleado-lista');
    const MAX = 40;

    const pintar = () => {
      const q = buscar.value.trim().toLowerCase();
      if (!q) { lista.classList.add('hidden'); return; }
      const encontrados = (this._empleados || []).filter((e) =>
        String(e.nombre || '').toLowerCase().includes(q)
        || String(e.cedula || '').includes(q)).slice(0, MAX);
      lista.innerHTML = encontrados.length
        ? encontrados.map((e) => `<li data-id="${e.id}">${ctEscapeHtml(e.nombre)} — CC ${ctEscapeHtml(e.cedula)}</li>`).join('')
        : '<li class="combobox-vacio">Nadie coincide</li>';
      lista.classList.remove('hidden');
      lista.querySelectorAll('[data-id]').forEach((li) => {
        li.addEventListener('click', () => {
          const emp = this._empleados.find((e) => e.id === li.dataset.id);
          oculto.value = emp.id;
          buscar.value = `${emp.nombre} — CC ${emp.cedula}`;
          lista.classList.add('hidden');
        });
      });
    };
    buscar.addEventListener('input', () => { oculto.value = ''; pintar(); });
  },

  // Refresca lo que la persona esta mirando: la ficha del empleado si el
  // formulario se abrio desde ahi, o los paneles de alertas si no. Uno solo
  // de los dos -- la pantalla de alertas vuelve a cargar sola cada vez que
  // se entra (ver montar), asi que repintarla ahora seria un viaje de red
  // para algo que esta tapado por el modal.
  async _refrescar(alGuardar) {
    return alGuardar ? alGuardar() : this._cargar();
  },

  async _guardar(evento, contrato, alGuardar = null) {
    evento.preventDefault();
    const msg = document.getElementById('ct-form-msg');
    msg.textContent = '';
    msg.className = 'form-msg';
    const fallar = (t) => { msg.textContent = t; msg.className = 'form-msg error'; };

    const employeeId = contrato ? contrato.employee_id : document.getElementById('ct-empleado-id').value;
    const inicio = document.getElementById('ct-inicio').value;
    const fin = document.getElementById('ct-fin').value;
    const prueba = document.getElementById('ct-prueba').value;
    const evalInterna = document.getElementById('ct-eval-interna').value;
    const tipo = document.getElementById('ct-tipo').value;

    if (!employeeId) return fallar('Busca y selecciona al empleado.');
    if (!inicio) return fallar('La fecha de inicio es obligatoria.');
    // Un termino fijo sin vencimiento no genera la alerta que se pidio: es
    // justo el dato que hace falta, asi que no se deja pasar en silencio.
    if (tipo === 'FIJO' && !fin) return fallar('Un contrato a término fijo necesita fecha de terminación — de ahí sale el preaviso.');
    if (fin && fin <= inicio) return fallar('La fecha de terminación tiene que ser posterior a la de inicio.');
    if (prueba && (prueba <= inicio || (fin && prueba > fin))) {
      return fallar('El fin del periodo de prueba tiene que caer dentro del contrato.');
    }
    if (evalInterna && (evalInterna <= inicio || (fin && evalInterna > fin))) {
      return fallar('La fecha interna de evaluación tiene que caer dentro del contrato.');
    }
    // Quitar la fecha interna de un contrato que YA se evaluo borraria el
    // plazo contra el que se midio, y el indicador del mes cambiaria hacia
    // atras. La base lo rechaza; aca se dice antes y con nombre propio.
    if (!evalInterna && contrato && contrato.evaluacion_realizada_en) {
      return fallar('Este contrato ya tiene la evaluación registrada: no se puede quitar la fecha interna contra la que se midió.');
    }

    // La casilla solo existe en un contrato nuevo, y solo cuenta si hay
    // vencimiento: sin fecha de terminacion no hay nada que preavisar.
    const casilla = document.getElementById('ct-preaviso-firma');
    const preavisoAlFirmar = !contrato && Boolean(casilla && casilla.checked) && Boolean(fin);

    const boton = document.getElementById('ct-guardar');
    boton.disabled = true;
    Loading.show('Guardando…');
    let id = null;
    try {
      id = await DB.guardarContrato({
        id: contrato ? contrato.id : null,
        employeeId,
        tipo,
        fechaInicio: inicio,
        fechaFin: fin || null,
        finPeriodoPrueba: prueba || null,
        fechaEvaluacionInterna: evalInterna || null,
        observaciones: document.getElementById('ct-observaciones').value.trim() || null,
      });
    } catch (err) {
      fallar(ctMensajeError(err));
      boton.disabled = false;
      Loading.hide();
      return;
    }

    // El preaviso va por la misma funcion de la base que el boton "Registrar
    // entrega", para que el correo de quien lo anota lo ponga el servidor. Si
    // falla, el contrato YA quedo creado: no se deja el formulario abierto
    // (volver a oprimir Registrar lo duplicaria), se cierra y se dice que
    // falta, para registrarlo desde "Preaviso por entregar".
    let avisoPreaviso = '';
    if (preavisoAlFirmar) {
      try {
        await DB.marcarPreavisoContrato(id, { fecha: inicio });
      } catch (err) {
        avisoPreaviso = 'El contrato quedó registrado, pero el preaviso no se pudo anotar: '
          + ctMensajeError(err) + ' Regístralo desde "Preaviso por entregar".';
      }
    }
    document.getElementById('modal-backdrop').classList.add('hidden');
    boton.disabled = false;
    Loading.hide();
    await this._refrescar(alGuardar);
    if (avisoPreaviso) window.alert(avisoPreaviso);
  },

  // ---- Registrar la entrega del preaviso --------------------------------

  async _registrarPreaviso(contrato, alGuardar = null) {
    if (!contrato) return;
    document.getElementById('modal-box').classList.add('modal-wide');
    document.getElementById('modal-backdrop').classList.remove('hidden');
    document.getElementById('modal-body').innerHTML = `
      <div class="detalle-header">
        <div class="detalle-header-info">
          <div class="detalle-nombre">${ctEscapeHtml(contrato.nombre)}</div>
          <div class="detalle-sub">Contrato hasta ${ctFormatFecha(contrato.fecha_fin)} · avisar antes del ${ctFormatFecha(contrato.fecha_limite_preaviso)}</div>
        </div>
      </div>
      <div class="modal-section">
        <h3 class="modal-section-title">Entrega del preaviso</h3>
        <form class="form" id="ct-preaviso-form">
          <div class="form-row">
            <label>Fecha de entrega
              <input type="date" id="ct-preaviso-fecha" value="${ctAIso(new Date())}" />
            </label>
            <label>Decisión
              <select id="ct-preaviso-decision">
                <option value="">Sin definir todavía</option>
                <option value="NO_RENOVAR">No renovar</option>
                <option value="RENOVAR">Renovar</option>
              </select>
            </label>
          </div>
          <p class="empty-note">Si se renueva, la prórroga se registra después como un contrato nuevo, con su propio vencimiento.</p>
          <div style="display:flex; gap:0.6rem; flex-wrap:wrap; margin-top:0.8rem">
            <button type="submit" id="ct-preaviso-guardar">Registrar entrega</button>
            <button type="button" class="btn-secondary" id="ct-preaviso-cerrar">Cancelar</button>
          </div>
          <p id="ct-preaviso-msg" class="form-msg"></p>
        </form>
      </div>`;

    document.getElementById('ct-preaviso-cerrar').addEventListener('click', () => {
      document.getElementById('modal-backdrop').classList.add('hidden');
    });
    document.getElementById('ct-preaviso-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const msg = document.getElementById('ct-preaviso-msg');
      const boton = document.getElementById('ct-preaviso-guardar');
      boton.disabled = true;
      Loading.show('Guardando…');
      try {
        await DB.marcarPreavisoContrato(contrato.id, {
          fecha: document.getElementById('ct-preaviso-fecha').value || null,
          decision: document.getElementById('ct-preaviso-decision').value || null,
        });
        document.getElementById('modal-backdrop').classList.add('hidden');
        await this._refrescar(alGuardar);
      } catch (err) {
        msg.textContent = ctMensajeError(err);
        msg.className = 'form-msg error';
      } finally {
        boton.disabled = false;
        Loading.hide();
      }
    });
  },

  // ---- Registrar la evaluacion del periodo de prueba (indicador 4) -------
  //
  // La hace el lider; la anota Gestion Humana, porque los lideres no tienen
  // cuenta en el ERP. Esta en plazo si la fecha es a mas tardar el ultimo dia
  // de la prueba: pasado ese dia ya no se puede terminar alegando la prueba.
  // El resultado es obligatorio -- es justamente lo que se pide (sale o se
  // queda) -- y la base lo exige igual.
  async _registrarEvalPrueba(contrato, alGuardar = null) {
    if (!contrato || !contrato.fin_periodo_prueba) return;
    const hoy = ctAIso(new Date());
    const limite = contrato.fin_periodo_prueba;

    document.getElementById('modal-box').classList.add('modal-wide');
    document.getElementById('modal-backdrop').classList.remove('hidden');
    document.getElementById('modal-body').innerHTML = `
      <div class="detalle-header">
        <div class="detalle-header-info">
          <div class="detalle-nombre">${ctEscapeHtml(contrato.nombre || 'Contrato')}</div>
          <div class="detalle-sub">Periodo de prueba hasta el ${ctFormatFecha(limite)}</div>
        </div>
      </div>
      <div class="modal-section">
        <h3 class="modal-section-title">Evaluación del periodo de prueba</h3>
        <form class="form" id="ct-ep-form">
          <div class="form-row">
            <label>Fecha de la evaluación
              <input type="date" id="ct-ep-fecha" value="${hoy}" max="${hoy}" />
            </label>
            <label>Resultado <span class="req-star">*</span>
              <select id="ct-ep-resultado" required>
                <option value="">Elegir…</option>
                <option value="CONTINUAR">Se queda (supera la prueba)</option>
                <option value="NO_CONTINUAR">Sale (no supera la prueba)</option>
              </select>
            </label>
          </div>
          <label>Observación
            <textarea id="ct-ep-observacion" rows="3" placeholder="Quién evaluó y en qué se sustenta."></textarea>
          </label>
          <p class="empty-note">La evaluación la hace el líder; aquí se anota lo que decidió. La fecha
            es la de la evaluación, no la de hoy si son distintas.</p>
          <p class="form-msg aviso hidden" id="ct-ep-sale">Si sale, la terminación tiene que comunicarse a más
            tardar el ${ctFormatFecha(limite)}, mientras dura la prueba. Después regístrale el retiro en Empleados.</p>
          <div style="display:flex; gap:0.6rem; flex-wrap:wrap; margin-top:0.8rem">
            <button type="submit" id="ct-ep-guardar">Registrar evaluación</button>
            <button type="button" class="btn-secondary" id="ct-ep-cerrar">Cancelar</button>
          </div>
          <p id="ct-ep-msg" class="form-msg"></p>
        </form>
      </div>`;

    const fechaEl = document.getElementById('ct-ep-fecha');
    const resultadoEl = document.getElementById('ct-ep-resultado');
    const msg = document.getElementById('ct-ep-msg');
    // Avisa ANTES de guardar si con esa fecha queda fuera de plazo: despues
    // ya no se puede corregir sin que se note en el indicador.
    const avisarPlazo = () => {
      const puesta = fechaEl.value;
      if (puesta && puesta > limite) {
        msg.textContent = `La prueba terminaba el ${ctFormatFecha(limite)}: con esa fecha la evaluación cuenta como fuera de plazo en el indicador 4.`;
        msg.className = 'form-msg error';
      } else {
        msg.textContent = '';
        msg.className = 'form-msg';
      }
    };
    fechaEl.addEventListener('change', avisarPlazo);
    resultadoEl.addEventListener('change', () => {
      document.getElementById('ct-ep-sale')
        .classList.toggle('hidden', resultadoEl.value !== 'NO_CONTINUAR');
    });
    avisarPlazo();

    document.getElementById('ct-ep-cerrar').addEventListener('click', () => {
      document.getElementById('modal-backdrop').classList.add('hidden');
    });
    document.getElementById('ct-ep-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fecha = fechaEl.value || null;
      const resultado = resultadoEl.value || null;
      const fallar = (texto) => { msg.textContent = texto; msg.className = 'form-msg error'; };
      if (!resultado) return fallar('Elige el resultado: si la persona se queda o sale.');
      if (fecha && contrato.fecha_inicio && fecha < contrato.fecha_inicio) {
        return fallar(`La evaluación no puede tener fecha anterior al inicio del contrato (${ctFormatFecha(contrato.fecha_inicio)}).`);
      }
      if (fecha && fecha > hoy) return fallar('La fecha de la evaluación no puede ser posterior a hoy.');
      const boton = document.getElementById('ct-ep-guardar');
      boton.disabled = true;
      Loading.show('Guardando…');
      try {
        await DB.registrarEvalPruebaContrato(contrato.id, {
          fecha,
          resultado,
          observacion: document.getElementById('ct-ep-observacion').value.trim() || null,
        });
        document.getElementById('modal-backdrop').classList.add('hidden');
        await this._refrescar(alGuardar);
      } catch (err) {
        fallar(ctMensajeError(err));
      } finally {
        boton.disabled = false;
        Loading.hide();
      }
    });
  },

  // ---- Registrar la evaluacion del contrato (indicador 4) ---------------

  async _registrarEvaluacion(contrato, alGuardar = null) {
    if (!contrato) return;
    const hoy = ctAIso(new Date());
    const tarde = contrato.fecha_evaluacion_interna
      && hoy > contrato.fecha_evaluacion_interna;

    document.getElementById('modal-box').classList.add('modal-wide');
    document.getElementById('modal-backdrop').classList.remove('hidden');
    document.getElementById('modal-body').innerHTML = `
      <div class="detalle-header">
        <div class="detalle-header-info">
          <div class="detalle-nombre">${ctEscapeHtml(contrato.nombre)}</div>
          <div class="detalle-sub">Contrato hasta ${ctFormatFecha(contrato.fecha_fin)} · evaluar antes del ${ctFormatFecha(contrato.fecha_evaluacion_interna)}</div>
        </div>
      </div>
      <div class="modal-section">
        <h3 class="modal-section-title">Evaluación del líder para la prórroga</h3>
        <form class="form" id="ct-eval-form">
          <div class="form-row">
            <label>Fecha de la evaluación
              <input type="date" id="ct-eval-fecha" value="${hoy}" />
            </label>
            <label>Resultado
              <select id="ct-eval-recomendacion">
                <option value="">Sin definir todavía</option>
                <option value="CONTINUAR">Se prorroga</option>
                <option value="NO_CONTINUAR">No se prorroga</option>
              </select>
            </label>
          </div>
          <label>Observación
            <textarea id="ct-eval-observacion" rows="3" placeholder="En qué se sustenta la recomendación."></textarea>
          </label>
          <p class="empty-note">${contrato.preaviso_entregado_en
            ? 'El preaviso ya está entregado: si no se prorroga, el contrato termina en su fecha. Si se prorroga, registra después la prórroga desde el contrato.'
            : 'Sin preaviso entregado, la decisión de no prorrogar se comunica con el preaviso.'}
            La fecha es la de la evaluación del líder, no la de hoy si son distintas.</p>
          ${tarde ? `<p class="form-msg error">La fecha interna era el ${ctFormatFecha(contrato.fecha_evaluacion_interna)}:
            registrada con fecha de hoy, esta evaluación cuenta como fuera de plazo en el indicador 4.</p>` : ''}
          <div style="display:flex; gap:0.6rem; flex-wrap:wrap; margin-top:0.8rem">
            <button type="submit" id="ct-eval-guardar">Registrar evaluación</button>
            <button type="button" class="btn-secondary" id="ct-eval-cerrar">Cancelar</button>
          </div>
          <p id="ct-eval-msg" class="form-msg"></p>
        </form>
      </div>`;

    const avisarPlazo = () => {
      const msg = document.getElementById('ct-eval-msg');
      const puesta = document.getElementById('ct-eval-fecha').value;
      if (puesta && contrato.fecha_evaluacion_interna
          && puesta > contrato.fecha_evaluacion_interna) {
        msg.textContent = 'Con esa fecha la evaluación queda fuera de plazo.';
        msg.className = 'form-msg error';
      } else {
        msg.textContent = '';
        msg.className = 'form-msg';
      }
    };
    document.getElementById('ct-eval-fecha').addEventListener('change', avisarPlazo);

    document.getElementById('ct-eval-cerrar').addEventListener('click', () => {
      document.getElementById('modal-backdrop').classList.add('hidden');
    });
    document.getElementById('ct-eval-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const msg = document.getElementById('ct-eval-msg');
      const fecha = document.getElementById('ct-eval-fecha').value || null;
      // Una evaluacion fechada antes del contrato no es de este contrato.
      if (fecha && contrato.fecha_inicio && fecha < contrato.fecha_inicio) {
        msg.textContent = `La evaluación no puede tener fecha anterior al inicio del contrato (${ctFormatFecha(contrato.fecha_inicio)}).`;
        msg.className = 'form-msg error';
        return;
      }
      const boton = document.getElementById('ct-eval-guardar');
      boton.disabled = true;
      Loading.show('Guardando…');
      try {
        await DB.registrarEvaluacionContrato(contrato.id, {
          fecha,
          recomendacion: document.getElementById('ct-eval-recomendacion').value || null,
          observacion: document.getElementById('ct-eval-observacion').value.trim() || null,
        });
        document.getElementById('modal-backdrop').classList.add('hidden');
        await this._refrescar(alGuardar);
      } catch (err) {
        msg.textContent = ctMensajeError(err);
        msg.className = 'form-msg error';
      } finally {
        boton.disabled = false;
        Loading.hide();
      }
    });
  },
};

window.ContratosAlertas = ContratosAlertas;

// Lo que la ficha del empleado necesita para pintar el historial de
// contratos con la misma lectura que la pantalla de alertas. Se exponen
// explicitamente (y no se confia en que el alcance global los alcance)
// para que se vea desde aqui que hay otro archivo usandolos.
window.ctPuedeVer = ctPuedeVer;
window.ctPuedeEditarContratos = ctPuedeEditar;
window.ctEstadosContrato = ctEstadosContrato;
window.ctPlazoContrato = ctPlazoContrato;
window.ctAvisoProrrogas = ctAvisoProrrogas;
window.ctFilaAlerta = ctFilaAlerta;
window.ctFormatFecha = ctFormatFecha;
window.ctEscapeHtml = ctEscapeHtml;
window.ctParseFecha = ctParseFecha;
window.ctAIso = ctAIso;
window.ctDiasEntre = ctDiasEntre;
window.CT_TIPOS_CONTRATO = CT_TIPOS;
window.CT_DIAS_PREAVISO_LEY = CT_DIAS_PREAVISO_LEY;

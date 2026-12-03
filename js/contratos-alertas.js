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
//   - el primer contrato dura 2 meses;
//   - cumplidos esos 2 meses, se renueva de 3 en 3 meses.
//
// Son politica de la empresa, no ley, y por eso la pantalla las PROPONE y
// deja las tres fechas editables: manda lo que diga el contrato firmado.
// La unica que si es ley es el tope de la prueba (ver ctTopePruebaLegal).
const CT_PRUEBA_DIAS = 18;
const CT_MESES_PRIMER_CONTRATO = 2;
const CT_MESES_PRORROGA = 3;

// Cuanto tiempo atras cuenta alguien como "persona nueva" para la alerta de
// contratos sin registrar. 90 dias cubre de sobra los 18 de prueba y los 2
// meses del primer contrato: mas atras de eso lo que hay no es una persona
// nueva sino un registro atrasado, y eso se ve en "Contratos registrados".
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
  return ctAIso(new Date(inicio.getFullYear(), inicio.getMonth(),
    inicio.getDate() + CT_PRUEBA_DIAS));
}

// El tope que si es ley: en los contratos a termino fijo INFERIORES A UN AÑO
// el periodo de prueba no puede exceder la quinta parte del termino pactado,
// y en ningun caso dos meses (art. 78 del Codigo Sustantivo del Trabajo).
// Lo que se pacte por encima de ese tope no vale, aunque este firmado.
//
// Con los 18 dias de la empresa esto solo aprieta en contratos de menos de
// 90 dias: en el primer contrato, que es de 2 meses, la quinta parte son 12.
// Devuelve null cuando no hay con que calcularlo (sin fecha de terminacion).
function ctTopePruebaLegal(isoInicio, isoFin) {
  const inicio = ctParseFecha(isoInicio);
  const fin = ctParseFecha(isoFin);
  if (!inicio || !fin) return null;
  const dias = ctDiasEntre(inicio, fin);
  if (dias <= 0) return null;
  const quintaParte = Math.floor(dias / 5);
  const dosMeses = ctDiasEntre(inicio, ctSumarMeses(inicio, 2));
  const tope = Math.min(quintaParte, dosMeses);
  return {
    dias: tope,
    iso: ctAIso(new Date(inicio.getFullYear(), inicio.getMonth(), inicio.getDate() + tope)),
    duracion: dias,
  };
}

// El aviso cuando la fecha de prueba escrita se pasa del tope legal, o
// cadena vacia. No bloquea el guardado: lo que se registra es lo que se
// firmo, y si lo firmado excede el tope eso es justamente lo que hay que
// saber -- y corregir en el contrato, no en la pantalla.
function ctAvisoPrueba(isoInicio, isoFin, isoPrueba) {
  const tope = ctTopePruebaLegal(isoInicio, isoFin);
  if (!tope || !isoPrueba) return '';
  const prueba = ctParseFecha(isoPrueba);
  const inicio = ctParseFecha(isoInicio);
  if (!prueba || !inicio) return '';
  const dias = ctDiasEntre(inicio, prueba);
  if (dias <= tope.dias) return '';
  return `El contrato dura ${tope.duracion} día(s), así que el periodo de prueba no puede pasar `
    + `de ${tope.dias} día(s) — hasta el ${ctFormatFecha(tope.iso)}. Lo que se pacte por encima `
    + `de ese tope no vale aunque esté firmado (art. 78 del Código Sustantivo del Trabajo). `
    + `Con los 18 días de la empresa, el contrato tendría que ser de 3 meses.`;
}

// Margen entre la fecha interna de evaluacion y el limite del preaviso.
// La evaluacion tiene que estar lista ANTES de que haya que entregar el
// preaviso, porque es la que sustenta la decision que el preaviso comunica.
// Cinco dias calendario es un margen chico y explicable, NO una regla legal:
// por eso la fecha queda editable y se guarda como dato.
const CT_DIAS_MARGEN_EVALUACION = 5;

// La fecha interna de evaluacion que propone la pantalla (indicador 4 de
// Gestion Humana). Se cuenta hacia atras desde el limite del preaviso, que es
// el dia en que el contrato se prorroga solo si nadie avisa.
//
// Si el contrato no tiene vencimiento no hay nada que preavisar ni que
// decidir: devuelve vacio, y ese contrato no entra en el indicador.
function ctSugerirFechaEvaluacion(isoInicio, isoFin) {
  const inicio = ctParseFecha(isoInicio);
  const fin = ctParseFecha(isoFin);
  if (!inicio || !fin) return '';
  const limite = new Date(fin.getFullYear(), fin.getMonth(),
    fin.getDate() - CT_DIAS_PREAVISO_LEY - CT_DIAS_MARGEN_EVALUACION);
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
// Devuelve el aviso cuando aplica, o cadena vacia.
function ctAvisoProrrogas(contrato) {
  if (!contrato || !contrato.fecha_fin) return '';
  const dias = Number(contrato.duracion_dias) || 0;
  if (!dias || dias >= 365) return '';
  const numero = Number(contrato.numero_contrato) || 1;
  if (numero >= 4) {
    return 'Ya van ' + numero + ' contratos seguidos de menos de un año: la renovación siguiente no puede ser inferior a un año.';
  }
  if (numero === 3) {
    return 'Esta es la tercera prórroga. La próxima renovación ya no puede ser inferior a un año.';
  }
  return '';
}

function ctPuedeEditar() {
  if (window.APP_ROLE === 'admin') return true;
  if (window.APP_GRUPO === 'GESTION HUMANA') return true;
  const p = (window.APP_PERMISOS_MODULOS || {})['personal-alertas'];
  return !!(p && (p.agregar || p.editar));
}

function ctMensajeError(err) {
  const codigo = String((err && err.code) || '');
  const texto = [err && err.message, err && err.hint, err && err.details]
    .filter(Boolean).join(' ') || String(err || '');
  if (/relation .* does not exist|PGRST205|PGRST202|kardex_contratos/i.test(texto) && /does not exist|not find/i.test(texto)) {
    return 'Falta correr sql/contratos_laborales_2026-10-22.sql y sql/contratos_evaluacion_interna_2026-11-28.sql en la base de datos.';
  }
  if (codigo === '42501' || /permission denied|row-level security|policy/i.test(texto)) {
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
      this._bound = true;
    }
    await this._cargar();
  },

  async _cargar() {
    const mensaje = document.getElementById('ct-mensaje');
    try {
      this._contratos = await DB.getAlertasContratos(CT_DIAS_PREAVISO_LEY);
      mensaje.textContent = '';
      mensaje.className = 'muted';
    } catch (err) {
      this._contratos = [];
      mensaje.textContent = ctMensajeError(err);
      mensaje.className = 'muted form-msg error';
    }
    this._pintar();
  },

  _ventana() {
    return Number(document.getElementById('ct-ventana').value) || 45;
  },

  _pintar() {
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
    const sinTope = ventana >= 9999;
    const prueba = activos
      .filter((c) => c.dias_para_prueba !== null && c.dias_para_prueba <= ventana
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
      : 'Ningún periodo de prueba vence en este plazo.';
    document.getElementById('ct-preaviso-subtitulo').textContent = preaviso.length
      ? `${preaviso.length} contrato(s)${vencidos ? ` — ${vencidos} con el plazo ya vencido` : ''}`
      : 'Ningún preaviso pendiente en este plazo.';

    const evalVencidos = evaluacion.filter((c) => c.dias_para_evaluacion < 0).length;
    document.getElementById('ct-eval-subtitulo').textContent = evaluacion.length
      ? `${evaluacion.length} contrato(s)${evalVencidos ? ` — ${evalVencidos} con el plazo ya vencido` : ''}`
      : 'Ninguna evaluación pendiente en este plazo.';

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
        const finPrueba = new Date(ingreso.getFullYear(), ingreso.getMonth(),
          ingreso.getDate() + CT_PRUEBA_DIAS);
        return {
          id: e.id,
          nombre: e.nombre,
          cedula: e.cedula,
          cargo: e.cargo,
          fecha_ingreso: iso,
          dias_desde_ingreso: dias,
          fin_prueba: ctAIso(finPrueba),
          dias_para_prueba: ctDiasEntre(hoy, finPrueba),
          fin_primer_contrato: ctAIso(ctSumarMeses(ingreso, CT_MESES_PRIMER_CONTRATO)),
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
        : `Nadie entró en los últimos ${CT_DIAS_NUEVO} días sin contrato registrado.`;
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
      nota.textContent = sinFecha
        ? `${sinFecha} persona(s) activas no tienen fecha de ingreso en su perfil, así que esta alerta no las puede mirar.`
        : '';
    }

    if (!nuevas.length) {
      caja.innerHTML = '<p class="empty-note">Nadie pendiente por ahora.</p>';
      return;
    }

    caja.innerHTML = nuevas.map((p) => {
      const d = p.dias_para_prueba;
      const etiqueta = d < 0 ? `Prueba vencida hace ${Math.abs(d)} día(s)`
        : d === 0 ? 'La prueba termina hoy'
          : `Quedan ${d} día(s) de prueba`;
      const tag = d <= 3 ? 'pendiente' : 'activo';
      const accion = ctPuedeEditar()
        ? `<button type="button" data-nuevo="${p.id}">Registrar contrato</button>`
        : '';
      return `
        <div class="detalle-list-item">
          <div style="min-width:0">
            <div class="lc-item-texto"><strong>${ctEscapeHtml(p.nombre)}</strong></div>
            <div class="person-meta">
              <span>${ctEscapeHtml(p.cargo || 'Sin cargo')}</span>
              <span>Entró el ${ctFormatFecha(p.fecha_ingreso)} (hace ${p.dias_desde_ingreso} día(s))</span>
            </div>
            <p class="empty-note" style="margin-top:0.2rem">Prueba de ${CT_PRUEBA_DIAS} días hasta el
              ${ctFormatFecha(p.fin_prueba)} · primer contrato de ${CT_MESES_PRIMER_CONTRATO} meses
              hasta el ${ctFormatFecha(p.fin_primer_contrato)}</p>
          </div>
          <div class="pa-doc-cell">
            <span class="tag ${tag}">${ctEscapeHtml(etiqueta)}</span>
            ${accion}
          </div>
        </div>`;
    }).join('');

    caja.querySelectorAll('[data-nuevo]').forEach((b) => {
      b.addEventListener('click', () => this._registrarDeNuevo(
        nuevas.find((p) => p.id === b.dataset.nuevo)));
    });
  },

  // Abre el formulario ya diligenciado con la politica: empieza el dia que
  // entro, dura 2 meses y la prueba son 18 dias. Todo queda editable.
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
      const partes = [];
      partes.push(CT_TIPOS[c.tipo] || c.tipo || 'Sin tipo');
      partes.push(c.fecha_fin
        ? `${ctFormatFecha(c.fecha_inicio)} — ${ctFormatFecha(c.fecha_fin)}`
        : `desde ${ctFormatFecha(c.fecha_inicio)}, sin fecha de terminación`);
      if (c.numero_contrato > 1) partes.push(`contrato n.º ${c.numero_contrato}`);

      // El estado se escribe en palabras y no con colores: esta tabla se lee
      // para saber que falta, no para alarmar -- de alarmar se encargan los
      // tres paneles de arriba.
      const estados = [];
      if (c.fin_periodo_prueba) {
        estados.push(c.dias_para_prueba < 0
          ? `prueba vencida el ${ctFormatFecha(c.fin_periodo_prueba)}`
          : `prueba hasta el ${ctFormatFecha(c.fin_periodo_prueba)}`);
      } else {
        estados.push('sin periodo de prueba registrado');
      }
      if (c.fecha_fin) {
        estados.push(c.preaviso_entregado_en
          ? `preaviso entregado el ${ctFormatFecha(c.preaviso_entregado_en)}${
            c.decision ? ` (${c.decision === 'RENOVAR' ? 'renovar' : 'no renovar'})` : ''}`
          : `preaviso pendiente, antes del ${ctFormatFecha(c.fecha_limite_preaviso)}`);
      }
      if (c.evaluacion_realizada_en) {
        estados.push(`evaluado el ${ctFormatFecha(c.evaluacion_realizada_en)}${
          c.evaluacion_recomendacion
            ? ` (${c.evaluacion_recomendacion === 'CONTINUAR' ? 'continuar' : 'no continuar'})` : ''}`);
      } else if (c.fecha_evaluacion_interna) {
        estados.push(`evaluar antes del ${ctFormatFecha(c.fecha_evaluacion_interna)}`);
      } else if (c.tipo === 'FIJO' && c.fecha_fin) {
        estados.push('sin fecha interna de evaluación');
      }

      const accion = ctPuedeEditar()
        ? `<button type="button" class="btn-secondary" data-contrato="${c.id}">Abrir</button>`
        : '';

      return `
        <div class="detalle-list-item">
          <div style="min-width:0">
            <div class="lc-item-texto">
              <strong>${ctEscapeHtml(c.nombre)}</strong>${c.activo === false
                ? ' <span class="item-retirado">retirado</span>' : ''}
            </div>
            <div class="person-meta">
              <span>CC ${ctEscapeHtml(c.cedula || '—')}</span>
              <span>${ctEscapeHtml(c.cargo || 'Sin cargo')}</span>
            </div>
            <div class="person-meta">${partes.map((t) => `<span>${ctEscapeHtml(t)}</span>`).join('')}</div>
            <p class="empty-note" style="margin-top:0.2rem">${ctEscapeHtml(estados.join(' · '))}</p>
          </div>
          <div class="pa-doc-cell">${accion}</div>
        </div>`;
    }).join('');

    caja.querySelectorAll('[data-contrato]').forEach((b) => {
      b.addEventListener('click', () => this._abrirModal(
        (this._contratos || []).find((c) => c.id === b.dataset.contrato)));
    });
  },

  _pintarLista(elId, filas, clase) {
    const caja = document.getElementById(elId);
    if (!caja) return;
    if (!filas.length) {
      caja.innerHTML = '<p class="empty-note">Nada pendiente por ahora.</p>';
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
      prueba: 'Prueba hasta',
      preaviso: 'Avisar antes del',
      evaluacion: 'Evaluar antes del',
    };

    caja.innerHTML = filas.map((c) => {
      const dias = c[DIAS[clase]];
      const fecha = c[FECHA[clase]];
      let etiqueta;
      let tag;
      if (dias < 0) {
        etiqueta = `Se pasó hace ${Math.abs(dias)} día(s)`;
        tag = 'pendiente';
      } else if (dias === 0) {
        etiqueta = 'Es hoy';
        tag = 'pendiente';
      } else {
        etiqueta = `En ${dias} día(s)`;
        tag = dias <= 7 ? 'pendiente' : 'activo';
      }
      let accion = '';
      if (ctPuedeEditar()) {
        if (clase === 'preaviso') {
          accion = `<button type="button" class="btn-secondary" data-preaviso="${c.id}">Registrar entrega</button>
                    <button type="button" class="btn-secondary" data-contrato="${c.id}">Contrato</button>`;
        } else if (clase === 'evaluacion') {
          accion = `<button type="button" class="btn-secondary" data-evaluacion="${c.id}">Registrar evaluación</button>
                    <button type="button" class="btn-secondary" data-contrato="${c.id}">Contrato</button>`;
        } else {
          accion = `<button type="button" class="btn-secondary" data-contrato="${c.id}">Ver contrato</button>`;
        }
      }
      const aviso = clase === 'preaviso' ? ctAvisoProrrogas(c) : '';

      return `
        <div class="detalle-list-item">
          <div style="min-width:0">
            <div class="lc-item-texto"><strong>${ctEscapeHtml(c.nombre)}</strong></div>
            <div class="person-meta">
              <span>${ctEscapeHtml(c.cargo || 'Sin cargo')}</span>
              <span>${ROTULO[clase]} ${ctFormatFecha(fecha)}</span>
              ${clase === 'preaviso' || clase === 'evaluacion' ? `<span>Vence ${ctFormatFecha(c.fecha_fin)}</span>` : ''}
              ${clase === 'evaluacion' && c.fecha_limite_preaviso ? `<span>Preaviso ${ctFormatFecha(c.fecha_limite_preaviso)}</span>` : ''}
            </div>
            ${aviso ? `<p class="empty-note" style="margin-top:0.25rem">${ctEscapeHtml(aviso)}</p>` : ''}
          </div>
          <div class="pa-doc-cell">
            <span class="tag ${tag}">${ctEscapeHtml(etiqueta)}</span>
            ${accion}
          </div>
        </div>`;
    }).join('');

    caja.querySelectorAll('[data-preaviso]').forEach((b) => {
      b.addEventListener('click', () => this._registrarPreaviso(
        (this._contratos || []).find((c) => c.id === b.dataset.preaviso)));
    });
    caja.querySelectorAll('[data-evaluacion]').forEach((b) => {
      b.addEventListener('click', () => this._registrarEvaluacion(
        (this._contratos || []).find((c) => c.id === b.dataset.evaluacion)));
    });
    caja.querySelectorAll('[data-contrato]').forEach((b) => {
      b.addEventListener('click', () => this._abrirModal(
        (this._contratos || []).find((c) => c.id === b.dataset.contrato)));
    });
  },

  // ---- Registrar o corregir un contrato ---------------------------------

  async _abrirModal(contrato) {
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
                <option value="2">2 meses (primer contrato)</option>
                <option value="3">3 meses (prórroga)</option>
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

          <label>Fecha interna de evaluación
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

      ${!esNuevo && contrato.preaviso_entregado_en ? `
      <div class="modal-section">
        <h3 class="modal-section-title">Preaviso</h3>
        <p class="prose-p">Entregado el ${ctFormatFecha(contrato.preaviso_entregado_en)}${
          contrato.preaviso_entregado_por_nombre ? ` por ${ctEscapeHtml(contrato.preaviso_entregado_por_nombre)}` : ''}.</p>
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

    const proponer = () => {
      const meses = Number(duracion.value);
      const d = ctParseFecha(inicio.value);
      if (meses && d) fin.value = ctAIso(ctSumarMeses(d, meses));
      if (inicio.value && !prueba.dataset.tocado) {
        prueba.value = ctSugerirFinPrueba(inicio.value);
      }
      if (inicio.value && !evalInterna.dataset.tocado) {
        evalInterna.value = ctSugerirFechaEvaluacion(inicio.value, fin.value);
      }
      this._notaPrueba();
      this._notaEvaluacion();
    };
    duracion.addEventListener('change', proponer);
    inicio.addEventListener('change', proponer);
    fin.addEventListener('change', () => {
      if (!prueba.dataset.tocado || !evalInterna.dataset.tocado) proponer();
      else { this._notaPrueba(); this._notaEvaluacion(); }
    });
    prueba.addEventListener('input', () => { prueba.dataset.tocado = '1'; this._notaPrueba(); });
    evalInterna.addEventListener('input', () => {
      evalInterna.dataset.tocado = '1';
      this._notaEvaluacion();
    });
    this._notaPrueba();
    this._notaEvaluacion();

    document.getElementById('ct-cerrar').addEventListener('click', () => {
      document.getElementById('modal-backdrop').classList.add('hidden');
    });
    document.getElementById('ct-form')
      .addEventListener('submit', (e) => this._guardar(e, contrato));
    const btnProrroga = document.getElementById('ct-prorrogar');
    if (btnProrroga) btnProrroga.addEventListener('click', () => this._prorrogar(contrato));
  },

  // La prorroga es un contrato NUEVO, no una fecha cambiada: asi queda
  // cuando vencio el anterior y si se preaviso. Arranca el dia siguiente al
  // vencimiento y, por defecto, dura lo mismo que el que termina.
  //
  // Sin periodo de prueba: solo cabe en el primer contrato con la persona.
  async _prorrogar(contrato) {
    const fin = ctParseFecha(contrato.fecha_fin);
    if (!fin) return;
    const inicio = new Date(fin.getFullYear(), fin.getMonth(), fin.getDate() + 1);
    // La prorroga es de 3 meses, que es lo que renueva la empresa, y ya no
    // "lo mismo que duro el anterior": el primer contrato dura 2 meses, de
    // modo que copiar su duracion renovaba de 2 en 2.
    const nuevoFin = ctSumarMeses(inicio, CT_MESES_PRORROGA);

    // Se espera al modal en vez de confiar en el siguiente tick. _abrirModal
    // carga la lista de empleados la primera vez, y esa espera es de red: el
    // setTimeout(0) de antes corria con el formulario todavia sin pintar, no
    // encontraba los campos y se devolvia sin llenar nada. O sea que la
    // primera prorroga de cada sesion abria el formulario en blanco.
    await this._abrirModal(null);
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
    // asi que cuando aparece se queda con el renglon y se pinta en rojo.
    const aviso = ctAvisoPrueba(inicio, fin, prueba || sugerido);
    if (aviso) {
      nota.textContent = aviso;
      nota.className = 'form-msg error';
      return;
    }
    nota.className = 'empty-note';
    nota.textContent = sugerido
      ? `${CT_PRUEBA_DIAS} días desde el ingreso, que es la regla de la empresa: daría ${ctFormatFecha(sugerido)}.`
      : 'Pon la fecha de inicio para calcularlo.';
  },

  // La nota del indicador 4. Dice de donde sale la fecha propuesta y, sobre
  // todo, que pasa si se deja vacia: ese contrato sale del indicador.
  _notaEvaluacion() {
    const nota = document.getElementById('ct-eval-nota-form');
    if (!nota) return;
    const inicio = document.getElementById('ct-inicio').value;
    const fin = document.getElementById('ct-fin').value;
    const puesta = document.getElementById('ct-eval-interna').value;

    if (!puesta) {
      nota.textContent = !fin
        ? 'Sin fecha de terminación no hay nada que decidir: este contrato no entra en el indicador 4.'
        : 'Si la dejas vacía, este contrato no cuenta en el indicador 4 de Gestión Humana.';
      return;
    }

    const sugerido = ctSugerirFechaEvaluacion(inicio, fin);
    const limite = ctParseFecha(fin)
      ? ctAIso(new Date(ctParseFecha(fin).getFullYear(), ctParseFecha(fin).getMonth(),
          ctParseFecha(fin).getDate() - CT_DIAS_PREAVISO_LEY))
      : '';
    const partes = [];
    if (limite) partes.push(`El preaviso se vence el ${ctFormatFecha(limite)}.`);
    if (sugerido && sugerido !== puesta) {
      partes.push(`Lo propuesto era ${ctFormatFecha(sugerido)} (${CT_DIAS_MARGEN_EVALUACION} días antes).`);
    }
    // Evaluar despues del limite del preaviso no sirve para decidir: cuando
    // llegue la evaluacion el contrato ya se prorrogo solo.
    if (limite && puesta > limite) {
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

  async _guardar(evento, contrato) {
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

    const boton = document.getElementById('ct-guardar');
    boton.disabled = true;
    Loading.show('Guardando…');
    try {
      await DB.guardarContrato({
        id: contrato ? contrato.id : null,
        employeeId,
        tipo,
        fechaInicio: inicio,
        fechaFin: fin || null,
        finPeriodoPrueba: prueba || null,
        fechaEvaluacionInterna: evalInterna || null,
        observaciones: document.getElementById('ct-observaciones').value.trim() || null,
      });
      document.getElementById('modal-backdrop').classList.add('hidden');
      await this._cargar();
    } catch (err) {
      fallar(ctMensajeError(err));
    } finally {
      boton.disabled = false;
      Loading.hide();
    }
  },

  // ---- Registrar la entrega del preaviso --------------------------------

  async _registrarPreaviso(contrato) {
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
        await this._cargar();
      } catch (err) {
        msg.textContent = ctMensajeError(err);
        msg.className = 'form-msg error';
      } finally {
        boton.disabled = false;
        Loading.hide();
      }
    });
  },

  // ---- Registrar la evaluacion del contrato (indicador 4) ---------------

  async _registrarEvaluacion(contrato) {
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
        <h3 class="modal-section-title">Evaluación y recomendación de continuidad</h3>
        <form class="form" id="ct-eval-form">
          <div class="form-row">
            <label>Fecha de la evaluación
              <input type="date" id="ct-eval-fecha" value="${hoy}" />
            </label>
            <label>Recomendación
              <select id="ct-eval-recomendacion">
                <option value="">Sin definir todavía</option>
                <option value="CONTINUAR">Continuar</option>
                <option value="NO_CONTINUAR">No continuar</option>
              </select>
            </label>
          </div>
          <label>Observación
            <textarea id="ct-eval-observacion" rows="3" placeholder="En qué se sustenta la recomendación."></textarea>
          </label>
          <p class="empty-note">Es la recomendación de Gestión Humana, no la decisión contractual:
            esa se registra con el preaviso. La fecha es la del documento de evaluación, no la de hoy
            si son distintas.</p>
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
        await this._cargar();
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

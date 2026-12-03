// Definición del formulario de la entrevista de retiro, compartida por los DOS
// lugares donde se llena exactamente lo mismo:
//  - entrevista-retiro.html -- link sin login, se valida con un token (lo
//    contesta la persona que se va, desde su celular).
//  - #/entrevistas-retiro dentro de la app -- la entrevista presencial, que la
//    registra el entrevistador.
// Mismo criterio que js/perfil-campos.js: una sola definición, dos
// consumidores. Cuando eran dos copias se desincronizaron a la primera
// pregunta que alguien agregó.
//
// El contenido sale del documento "ENTREVISTA RETIRO COMBUSES" (formato de
// Gestión Humana). No se le agregan preguntas ni se le quitan: si el formato
// cambia, se cambia acá y las dos pantallas lo reflejan solas, sin migración
// de base de datos -- las calificaciones viven en una tabla llave/valor
// justamente para eso (ver sql/entrevista_retiro_2026-12-02.sql).
//
// Tipos de pregunta:
//   'opciones' -- una sola respuesta entre varias (radio). Con `otro`, la
//                 última opción abre un campo de texto libre.
//   'texto'    -- respuesta abierta (textarea).
//   'escala'   -- la rejilla de 1 a 5 de las secciones 3 y 4.
//
// `obligatoria: true` marca lo que hay que contestar para poder enviar. Lo son
// las de marcar -- las que alimentan el tablero (razones, promedios, % que
// recomendaría) y se contestan de un toque -- y NO los textos abiertos:
// obligar a escribir párrafos desde un celular es la forma más rápida de que
// alguien que ya se fue cierre la pestaña y no quede ninguna respuesta. Media
// entrevista contestada sirve; una abandonada no.

function erEsc(v) {
  return String(v === null || v === undefined ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Los 11 aspectos que se califican, en el orden del documento. El `id` es lo
// que queda guardado (kardex_entrevista_retiro_calificacion.aspecto) y lo que
// agrupa los promedios, así que NO se cambia una vez en uso -- cambiarlo
// partiría la serie histórica en dos aspectos distintos.
const ER_ASPECTOS_TRABAJO = [
  { id: 'horarios_turnos', label: 'Horarios y turnos' },
  { id: 'pago_beneficios', label: 'Pago y beneficios' },
  { id: 'estado_buses', label: 'Estado y mantenimiento de los buses' },
  { id: 'rutas_asignadas', label: 'Rutas asignadas' },
  { id: 'capacitacion_recibida', label: 'Capacitación recibida' },
  { id: 'dotacion', label: 'Dotación y elementos de trabajo' },
];

const ER_ASPECTOS_EQUIPO = [
  { id: 'trato_jefe', label: 'Trato recibido de su jefe inmediato o coordinador' },
  { id: 'relacion_companeros', label: 'Relación con los compañeros' },
  { id: 'comunicacion', label: 'Comunicación con la empresa (¿se sintió escuchado?)' },
  { id: 'reconocimiento', label: 'Reconocimiento por su trabajo' },
  { id: 'seguridad_bienestar', label: 'Seguridad y bienestar durante la operación' },
];

const ER_ASPECTOS = ER_ASPECTOS_TRABAJO.concat(ER_ASPECTOS_EQUIPO);

const ER_SECCIONES = [
  {
    id: 'motivo',
    titulo: 'Motivo del retiro',
    preguntas: [
      {
        id: 'tipo_salida', tipo: 'opciones', label: 'Tipo de salida',
        obligatoria: true,
        opciones: ['Renuncia voluntaria', 'Terminación de contrato'],
        otro: { id: 'tipo_salida_otro', label: 'Otra' },
      },
      {
        id: 'razon_principal', tipo: 'opciones',
        label: 'Razón principal de su retiro',
        obligatoria: true,
        ayuda: 'Marque la que más pesó en su decisión.',
        opciones: [
          'Mejor oferta laboral', 'Horarios y turnos', 'Salario',
          'Ambiente de trabajo', 'Motivos personales o familiares', 'Salud',
        ],
        otro: { id: 'razon_principal_otro', label: 'Otro' },
      },
      { id: 'influyo', tipo: 'texto', label: '¿Qué fue lo que más influyó en su decisión?' },
      { id: 'pudo_hacer', tipo: 'texto', label: '¿Hubo algo que la compañía pudo hacer para que usted se quedara?' },
    ],
  },
  {
    id: 'experiencia',
    titulo: 'Su experiencia en el trabajo',
    nota: 'Califique de 1 a 5, donde 1 es muy mala y 5 es excelente. '
        + 'Si algo no corresponde a su cargo, marque "No aplica".',
    preguntas: [{ tipo: 'escala', aspectos: ER_ASPECTOS_TRABAJO, obligatoria: true }],
  },
  {
    id: 'equipo',
    titulo: 'Relación con el equipo y la compañía',
    nota: 'Use la misma escala: 1 es muy mala y 5 es excelente. '
        + 'Si algo no corresponde a su cargo, marque "No aplica".',
    preguntas: [{ tipo: 'escala', aspectos: ER_ASPECTOS_EQUIPO, obligatoria: true }],
  },
  {
    id: 'opiniones',
    titulo: 'Sus opiniones',
    preguntas: [
      { id: 'lo_mejor', tipo: 'texto', label: '¿Qué fue lo mejor de trabajar en COMBUSES?' },
      { id: 'cambiaria', tipo: 'texto', label: '¿Qué cambiaría o mejoraría?' },
      {
        id: 'recomendaria', tipo: 'opciones',
        label: '¿Recomendaría COMBUSES como lugar de trabajo a un conocido?',
        obligatoria: true,
        opciones: ['Sí', 'No'], enLinea: true,
      },
      { id: 'recomendaria_por_que', tipo: 'texto', label: '¿Por qué?' },
      {
        id: 'volveria', tipo: 'opciones',
        label: '¿Volvería a trabajar con nosotros en el futuro?',
        obligatoria: true,
        opciones: ['Sí', 'No', 'Tal vez'], enLinea: true,
      },
      { id: 'comentario', tipo: 'texto', label: '¿Algún comentario o sugerencia adicional?' },
    ],
  },
];

// Todas las preguntas que no son escala, aplanadas. Sirve para leer y para
// pintar el documento imprimible sin volver a recorrer la estructura.
function erPreguntasPlanas() {
  const salida = [];
  ER_SECCIONES.forEach((s) => s.preguntas.forEach((p) => {
    if (p.tipo === 'escala') return;
    salida.push(p);
    if (p.otro) salida.push({ id: p.otro.id, tipo: 'texto', label: p.otro.label, esOtro: true });
  }));
  return salida;
}

// ---------------------------------------------------------------------------
// Pintar
// ---------------------------------------------------------------------------
// `prefijo` evita que los ids choquen: el link público usa 'pub' y la pantalla
// interna 'er'. Hoy nunca coexisten (son páginas distintas), pero el día que
// alguien ponga el formulario dentro de un modal al lado de otro, no se
// enredan los name= de los radios.

// El asterisco de "hay que contestarla". Es el mismo .req-star del resto del
// ERP, para que signifique lo mismo en todas las pantallas.
function erEstrella(obligatoria) {
  return obligatoria ? ' <span class="req-star" title="Hay que contestarla">*</span>' : '';
}

function erOpcionesHtml(pregunta, valor, prefijo) {
  const nombre = `${prefijo}-${pregunta.id}`;
  const opciones = pregunta.opciones.map((o, i) => `
    <label class="er-opcion">
      <input type="radio" name="${nombre}" id="${nombre}-${i}" value="${erEsc(o)}" ${valor === o ? 'checked' : ''} />
      <span>${erEsc(o)}</span>
    </label>`).join('');
  // "Otra: ____" del documento: es una opción más del radio, y al marcarla se
  // habilita el texto. Así no quedan las dos cosas contestadas a la vez.
  const otro = pregunta.otro ? `
    <label class="er-opcion">
      <input type="radio" name="${nombre}" id="${nombre}-otro" value="__otro__" ${valor && !pregunta.opciones.includes(valor) ? 'checked' : ''} />
      <span>${erEsc(pregunta.otro.label)}:</span>
    </label>
    <input type="text" class="er-opcion-otro" id="${prefijo}-${pregunta.otro.id}"
           placeholder="¿Cuál?" value="${erEsc(valor && !pregunta.opciones.includes(valor) ? valor : '')}" />` : '';
  return `
    <div class="er-pregunta" data-er-pregunta="${pregunta.id}">
      <p class="er-label">${erEsc(pregunta.label)}${erEstrella(pregunta.obligatoria)}</p>
      ${pregunta.ayuda ? `<p class="er-ayuda">${erEsc(pregunta.ayuda)}</p>` : ''}
      <div class="er-opciones ${pregunta.enLinea ? 'er-opciones-linea' : ''}">${opciones}${otro}</div>
    </div>`;
}

function erTextoHtml(pregunta, valor, prefijo) {
  return `
    <div class="er-pregunta" data-er-pregunta="${pregunta.id}">
      <label class="er-label" for="${prefijo}-${pregunta.id}">${erEsc(pregunta.label)}</label>
      <textarea id="${prefijo}-${pregunta.id}" rows="3" maxlength="5000">${erEsc(valor)}</textarea>
    </div>`;
}

// La rejilla de 1 a 5. En pantalla angosta (un celular) cada aspecto se
// convierte en su propia tarjeta con los cinco botones debajo: una tabla de 6
// columnas en 360px no se puede marcar con el dedo.
// El "No aplica" de cada fila existe porque las 11 calificaciones son
// obligatorias y no todas corresponden a todos: un AUXILIAR ADMINISTRATIVO no
// tiene por qué calificar "Estado y mantenimiento de los buses". Sin esta
// casilla, para poder enviar tendría que inventarse un número, y ese número
// entraría al promedio de la empresa como si fuera una opinión.
//
// Marcarlo NO guarda fila, que es exactamente lo que ya significaba la tabla:
// "sin fila = no entra al promedio". Por eso no hace falta tocar la base, ni
// el detalle, ni el documento imprimible: los tres ya contaban filas.
//
// Lo que se pierde: al reabrir una entrevista con "Corregir", esas filas salen
// en blanco, porque sin fila no hay cómo distinguir "no aplica" de "no
// contestó". Hay que volver a marcarlas. Se acepta a cambio de no inventar un
// valor nuevo en una columna que solo admite 1 a 5.
function erEscalaHtml(pregunta, calificaciones, prefijo) {
  const filas = pregunta.aspectos.map((a) => {
    const valor = calificaciones?.[a.id];
    const celdas = [1, 2, 3, 4, 5].map((n) => `
      <label class="er-esc-celda" title="${n}">
        <input type="radio" name="${prefijo}-cal-${a.id}" value="${n}" ${String(valor) === String(n) ? 'checked' : ''} />
        <span>${n}</span>
      </label>`).join('');
    // Va en el mismo grupo de radios a propósito: así "ya contestó esta fila"
    // lo resuelve el propio navegador con :checked, y erFaltantes no necesita
    // saber que el "No aplica" existe.
    const na = `
      <label class="er-esc-celda er-esc-na" title="No aplica a mi cargo">
        <input type="radio" name="${prefijo}-cal-${a.id}" value="" />
        <span>No aplica</span>
      </label>`;
    return `
      <div class="er-esc-fila" data-er-aspecto="${a.id}">
        <div class="er-esc-aspecto">${erEsc(a.label)}${erEstrella(pregunta.obligatoria)}</div>
        <div class="er-esc-celdas">${celdas}${na}</div>
      </div>`;
  }).join('');
  return `
    <div class="er-escala">
      <div class="er-esc-encabezado">
        <span>1 · Muy mala</span>
        <span>5 · Excelente</span>
      </div>
      ${filas}
    </div>`;
}

function erSeccionHtml(seccion, datos, calificaciones, prefijo, numero) {
  const cuerpo = seccion.preguntas.map((p) => {
    if (p.tipo === 'escala') return erEscalaHtml(p, calificaciones, prefijo);
    if (p.tipo === 'opciones') return erOpcionesHtml(p, datos?.[p.id], prefijo);
    return erTextoHtml(p, datos?.[p.id], prefijo);
  }).join('');
  return `
    <fieldset class="er-seccion" data-er-seccion="${seccion.id}">
      <legend>${numero ? `${numero}. ` : ''}${erEsc(seccion.titulo)}</legend>
      ${seccion.nota ? `<p class="er-nota">${erEsc(seccion.nota)}</p>` : ''}
      ${cuerpo}
    </fieldset>`;
}

// La leyenda va acá y no en cada página: así el link público y la entrevista
// presencial explican la misma regla con las mismas palabras.
function erFormularioHtml(datos, calificaciones, prefijo, desdeNumero) {
  const base = desdeNumero || 1;
  const leyenda = `<p class="er-nota er-leyenda">Las preguntas con
    <span class="req-star">*</span> hay que contestarlas. Las de escribir son
    opcionales — pero son las que más nos sirven.</p>`;
  return leyenda
    + ER_SECCIONES.map((s, i) => erSeccionHtml(s, datos, calificaciones, prefijo, base + i)).join('');
}

// Engancha el comportamiento que el HTML solo no puede: marcar "Otra" cuando
// alguien escribe en su campo de texto, y limpiar ese texto si vuelve a una
// opción de la lista. Sin esto se puede enviar "Renuncia voluntaria" con un
// texto suelto en "Otra" que nadie sabe cómo interpretar.
function erEngancharOtros(prefijo, raiz) {
  const contenedor = raiz || document;
  ER_SECCIONES.forEach((s) => s.preguntas.forEach((p) => {
    if (!p.otro) return;
    const texto = contenedor.querySelector(`#${prefijo}-${p.otro.id}`);
    const radioOtro = contenedor.querySelector(`#${prefijo}-${p.id}-otro`);
    if (!texto || !radioOtro) return;
    texto.addEventListener('input', () => { if (texto.value.trim()) radioOtro.checked = true; });
    contenedor.querySelectorAll(`input[name="${prefijo}-${p.id}"]`).forEach((radio) => {
      radio.addEventListener('change', () => {
        if (radio.checked && radio !== radioOtro) texto.value = '';
        if (radio === radioOtro && radio.checked) texto.focus();
      });
    });
  }));
}

// ---------------------------------------------------------------------------
// Leer de vuelta
// ---------------------------------------------------------------------------
// Devuelve { datos, calificaciones } listos para la RPC. Lo que quedó sin
// contestar sale como null (no como cadena vacía): en la base "sin responder"
// y "respondió en blanco" tienen que ser lo mismo, null.
function erLeerFormulario(prefijo, raiz) {
  const contenedor = raiz || document;
  const datos = {};
  const calificaciones = {};

  ER_SECCIONES.forEach((s) => s.preguntas.forEach((p) => {
    if (p.tipo === 'escala') {
      p.aspectos.forEach((a) => {
        const marcado = contenedor.querySelector(`input[name="${prefijo}-cal-${a.id}"]:checked`);
        // El "No aplica" vale '' y no se guarda: sin fila es como la tabla ya
        // dice que se representa "esto no entra al promedio".
        if (marcado && marcado.value) calificaciones[a.id] = marcado.value;
      });
      return;
    }
    if (p.tipo === 'texto') {
      const el = contenedor.querySelector(`#${prefijo}-${p.id}`);
      datos[p.id] = el && el.value.trim() ? el.value.trim() : null;
      return;
    }
    // opciones
    const marcado = contenedor.querySelector(`input[name="${prefijo}-${p.id}"]:checked`);
    if (!marcado) {
      datos[p.id] = null;
      if (p.otro) datos[p.otro.id] = null;
      return;
    }
    if (marcado.value === '__otro__') {
      const texto = contenedor.querySelector(`#${prefijo}-${p.otro.id}`);
      const libre = texto && texto.value.trim() ? texto.value.trim() : null;
      // La respuesta ES lo que escribió. Se guarda también en su columna
      // propia para poder separar después "los Otro" de las opciones fijas
      // sin tener que adivinar por el texto.
      datos[p.id] = libre;
      datos[p.otro.id] = libre;
      return;
    }
    datos[p.id] = marcado.value;
    if (p.otro) datos[p.otro.id] = null;
  }));

  return { datos, calificaciones };
}

// ---------------------------------------------------------------------------
// Qué falta por contestar
// ---------------------------------------------------------------------------
// Vive acá, y no en cada pantalla, por la misma razón que las preguntas: lo
// que es obligatorio no puede depender de por dónde se conteste. Si el link
// público exige algo y la entrevista presencial no, la cobertura sale
// despareja según quién la haya hecho, y eso no se nota hasta que alguien
// compara dos entrevistas del mismo mes.
//
// Devuelve una entrada por cada respuesta obligatoria que falta, con el trozo
// de pantalla al que hay que llevar a la persona.
function erFaltantes(prefijo, raiz) {
  const contenedor = raiz || document;
  const faltan = [];

  ER_SECCIONES.forEach((s) => s.preguntas.forEach((p) => {
    if (!p.obligatoria) return;

    if (p.tipo === 'escala') {
      p.aspectos.forEach((a) => {
        const nombre = `${prefijo}-cal-${a.id}`;
        if (contenedor.querySelector(`input[name="${nombre}"]:checked`)) return;
        const alguno = contenedor.querySelector(`input[name="${nombre}"]`);
        faltan.push({
          id: a.id,
          label: a.label,
          el: alguno ? alguno.closest('.er-esc-fila') : null,
        });
      });
      return;
    }

    // Se busca por el name (que lleva el prefijo) y se sube al contenedor, en
    // vez de buscar el data-er-pregunta suelto: así nunca se marca la caja del
    // otro formulario si algún día los dos conviven en la misma página.
    const nombre = `${prefijo}-${p.id}`;
    const alguno = contenedor.querySelector(`input[name="${nombre}"]`);
    const caja = alguno ? alguno.closest('.er-pregunta') : null;
    const marcado = contenedor.querySelector(`input[name="${nombre}"]:checked`);

    if (!marcado) {
      faltan.push({ id: p.id, label: p.label, el: caja });
      return;
    }
    // Marcó "Otra" y no escribió cuál: erLeerFormulario guardaría null, o sea
    // lo mismo que si no hubiera contestado nada.
    if (marcado.value === '__otro__' && p.otro) {
      const texto = contenedor.querySelector(`#${prefijo}-${p.otro.id}`);
      if (!texto || !texto.value.trim()) {
        faltan.push({ id: p.otro.id, label: `${p.label} (escriba cuál)`, el: caja });
      }
    }
  }));

  return faltan;
}

// Cuántas respuestas obligatorias tiene el formato en total.
function erTotalObligatorias() {
  let total = 0;
  ER_SECCIONES.forEach((s) => s.preguntas.forEach((p) => {
    if (!p.obligatoria) return;
    total += p.tipo === 'escala' ? p.aspectos.length : 1;
  }));
  return total;
}

// Pinta en rojo lo que falta y devuelve el mensaje que se le muestra. Decir
// solo "faltan 3" obliga a buscarlas a mano en un formulario largo.
function erMarcarFaltantes(faltan, raiz) {
  const contenedor = raiz || document;
  contenedor.querySelectorAll('.er-falta').forEach((el) => el.classList.remove('er-falta'));
  if (!faltan.length) return '';
  faltan.forEach((f) => { if (f.el) f.el.classList.add('er-falta'); });
  if (faltan.length === 1) return `Falta contestar: ${faltan[0].label}.`;
  return `Faltan ${faltan.length} respuestas obligatorias, marcadas en rojo. `
    + `La primera es "${faltan[0].label}".`;
}

// Quita la marca roja apenas se conteste, sin esperar a que lo intente enviar
// otra vez. Un solo oyente delegado en el documento: el formulario presencial
// se vuelve a pintar cada vez que se abre el modal, y enganchar uno nuevo cada
// vez los iría acumulando.
let erMarcasEnganchadas = false;
function erEngancharMarcas() {
  if (erMarcasEnganchadas) return;
  erMarcasEnganchadas = true;
  document.addEventListener('change', (e) => {
    const caja = e.target && e.target.closest && e.target.closest('.er-pregunta, .er-esc-fila');
    if (caja) caja.classList.remove('er-falta');
  });
}

// Cuántas de las preguntas del formato quedaron contestadas. Se muestra a
// quien contesta ("faltan 3") y a Gestión Humana al revisar: una entrevista
// con dos respuestas de catorce no sirve para concluir nada, y conviene que
// se vea.
function erContarRespondidas(datos, calificaciones) {
  const abiertas = erPreguntasPlanas().filter((p) => !p.esOtro);
  const respondidas = abiertas.filter((p) => datos?.[p.id]).length;
  const cal = Object.keys(calificaciones || {}).length;
  return {
    preguntas: abiertas.length,
    respondidas,
    aspectos: ER_ASPECTOS.length,
    calificados: cal,
  };
}

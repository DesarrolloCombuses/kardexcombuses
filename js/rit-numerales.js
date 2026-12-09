// El Reglamento Interno de Trabajo, numeral por numeral.
//
// Hasta hoy el ERP solo sabía insertar ARTÍCULOS ENTEROS en el campo de
// normas: elegir el art. 96 metía sus 27 numerales en la citación aunque
// aplicaran tres. El formato que entregó Gestión Humana pide lo contrario --
// los numerales que soportan los hechos, y nada más -- y en un orden fijo:
// 96 → 98 → 100 → 108 → 112 → Código Sustantivo del Trabajo.
//
// Los textos NO se copian acá. Se parten de js/catalogo-rit.js, que es la
// transcripción del RIT que el ERP ya usa e imprime. Tener una segunda copia
// de 168 numerales jurídicos es garantizar que un día digan cosas distintas:
// es exactamente lo que pasó con los días de suspensión, que los leía bien la
// ficha y mal el documento.
//
// Las faltas del art. 108 vienen de js/catalogo-faltas.js por la misma razón:
// ahí están las 122 con su escala de 1.ª/2.ª/3.ª/4.ª vez, y es lo que la
// pantalla de la escala ya usa.

window.RIT = (function () {
  // El orden del formato aprobado. No es alfabético ni numérico por
  // casualidad: es cómo están ordenados los capítulos del RIT, de los
  // deberes a las faltas graves, y así salen en todas las citaciones que
  // Gestión Humana tiene archivadas.
  const ORDEN = ['96', '98', '100', '108', '112', 'cst58', 'cst62'];

  // El art. 108 no está en catalogo-rit.js (sus 122 faltas viven en
  // catalogo-faltas.js, con la escala). Su encabezado sí hace falta para
  // imprimirlo, y es el mismo que traen las citaciones ya archivadas.
  const ENCABEZADO_108 = [
    'CAPITULO XVII - SANCIONES Y ESCALA DE FALTAS',
    'ARTÍCULO 108. Se establecen las siguientes clases de faltas y sus sanciones disciplinarias',
  ];

  const ETIQUETAS = {
    96: 'Art. 96 · Deberes generales',
    98: 'Art. 98 · Obligaciones especiales',
    100: 'Art. 100 · Prohibiciones',
    108: 'Art. 108 · Faltas y sanciones',
    112: 'Art. 112 · Faltas graves',
    cst58: 'CST Art. 58 · Obligaciones del trabajador',
    cst62: 'CST Art. 62 · Justa causa de terminación',
  };

  // Una línea es un numeral cuando empieza por "N." o "N-". Lo que venga
  // debajo sin número pertenece al numeral anterior: en el RIT hay numerales
  // de varias líneas.
  const ES_NUMERAL = /^\s*(\d+)\s*[.\-]\s*(.*)$/;

  function partir(texto) {
    const encabezado = [];
    const items = [];
    let actual = null;
    String(texto || '').split('\n').forEach((linea) => {
      const m = linea.match(ES_NUMERAL);
      if (m) {
        actual = { num: m[1], texto: m[2].trim() };
        items.push(actual);
        return;
      }
      if (!linea.trim()) return;
      if (actual) {
        actual.texto += ` ${linea.trim()}`;
        return;
      }
      // Antes del primer numeral: capítulo y artículo. La línea
      // "REGLAMENTO INTERNO DE TRABAJO" no se guarda porque el documento ya
      // dice, justo antes, que las conductas transgreden el reglamento:
      // repetirla en cada artículo es ruido, y las citaciones archivadas no
      // la traen.
      if (!/^REGLAMENTO INTERNO DE TRABAJO$/i.test(linea.trim())) {
        encabezado.push(linea.trim());
      }
    });
    return { encabezado, items };
  }

  // Se arma una sola vez, cuando alguien lo pide por primera vez: los
  // catálogos son `window.X` y puede que todavía no estén cargados cuando se
  // evalúa este archivo.
  let indice = null;

  function construir() {
    const bloques = window.CATALOGO_ARTICULOS || [];
    const faltas = window.CATALOGO_FALTAS || [];
    const salida = {};

    [['96', 'rit96'], ['98', 'rit98'], ['100', 'rit100'], ['112', 'rit112'],
      ['cst58', 'cst58'], ['cst62', 'cst62']].forEach(([art, id]) => {
      const bloque = bloques.find((b) => b.id === id);
      if (!bloque) return;
      const { encabezado, items } = partir(bloque.texto);
      salida[art] = { art, id, etiqueta: ETIQUETAS[art], encabezado, items };
    });

    if (faltas.length) {
      salida['108'] = {
        art: '108',
        id: 'rit108',
        etiqueta: ETIQUETAS['108'],
        encabezado: ENCABEZADO_108.slice(),
        // El texto de la falta se imprime en mayúsculas y con guion, que es
        // como está en el RIT y en las citaciones archivadas ("119-NO
        // REGISTRAR..."). En catalogo-faltas.js está en minúscula sostenida
        // porque ahí se lee en pantalla.
        items: faltas.map((f) => ({ num: String(f.n), texto: f.d, escala: f.s })),
      };
    }
    return salida;
  }

  function todos() {
    if (!indice) indice = construir();
    return indice;
  }

  // Para el selector: los artículos en el orden aprobado, cada uno con sus
  // numerales.
  function articulos() {
    const idx = todos();
    return ORDEN.map((a) => idx[a]).filter(Boolean);
  }

  function articulo(art) {
    return todos()[String(art)] || null;
  }

  function numeral(art, num) {
    const a = articulo(art);
    if (!a) return null;
    return a.items.find((i) => i.num === String(num)) || null;
  }

  // Cómo se escribe un numeral dentro del documento. Los del art. 108 van en
  // mayúsculas y con guion; los demás, con punto. No es decoración: así
  // están en el RIT y así salen en las citaciones que ya existen.
  function lineaDe(art, item) {
    return String(art) === '108'
      ? `${item.num}-${item.texto.toUpperCase()}`
      : `${item.num}. ${item.texto}`;
  }

  // Convierte la selección en el texto literal que va al documento, en el
  // orden del formato aprobado. La selección es [{articulo, num}].
  //
  // Devuelve texto y no HTML a propósito: el documento recibe este campo
  // como `p.reglamento` desde hace año y medio y los 463 procesos importados
  // traen ahí su propio texto libre. Mientras los dos caminos produzcan
  // texto, los dos imprimen igual y no hay que tocar las plantillas.
  function componer(seleccion) {
    const elegidos = {};
    (seleccion || []).forEach((s) => {
      const art = String(s.articulo);
      (elegidos[art] = elegidos[art] || []).push(String(s.num));
    });
    const partes = [];
    ORDEN.forEach((art) => {
      const nums = elegidos[art];
      const a = articulo(art);
      if (!nums || !nums.length || !a) return;
      // En el orden del reglamento, no en el que los fue marcando la
      // persona: una citación que salta del numeral 19 al 5 se lee como un
      // descuido.
      const lineas = a.items
        .filter((i) => nums.indexOf(i.num) !== -1)
        .map((i) => lineaDe(art, i));
      if (!lineas.length) return;
      partes.push(a.encabezado.concat(lineas).join('\n'));
    });
    return partes.join('\n\n');
  }

  // Cuántos numerales hay elegidos de verdad (los que existen en el
  // catálogo): sirve para saber si un proceso ya está en el modo nuevo.
  function validos(seleccion) {
    return (seleccion || []).filter((s) => numeral(s.articulo, s.num));
  }

  // ---- Sugerencias ------------------------------------------------------
  //
  // Del documento `criterios_numerales.md` que entregó Gestión Humana. El
  // programa SUGIERE y la persona decide: por eso cada conducta dice por qué
  // propone esos numerales, y las que tienen condición las llevan escritas
  // en `ojo` en vez de resolverlas solas. Una sugerencia que no se puede
  // explicar no se marca.
  const SUGERENCIAS = [
    { id: 'procedimiento',
      hecho: 'Presunto incumplimiento de un procedimiento, directriz o protocolo socializado',
      conducta: 'No seguir un procedimiento, directriz o protocolo socializado',
      num: { 96: [1, 14, 27], 98: [1], 100: [19], 108: [107, 109], 112: [38, 40] },
      ojo: 'La falta 107 y el num. 38 del art. 112 necesitan que la directriz exista por escrito y se haya socializado. Si no consta, no la marques.' },
    { id: 'orden-jefe',
      hecho: 'Presunto incumplimiento de una orden del jefe o coordinador',
      conducta: 'No acatar una orden del jefe o coordinador',
      num: { 96: [9, 19], 98: [1, 2], 100: [26], 108: [8], 112: [39], cst58: ['1'] },
      ojo: 'La falta 8 es para órdenes de jefes inmediatos; si quien dio la orden fue un gestor de movilidad o un líder, va la 7.' },
    { id: 'orden-gestor',
      hecho: 'Presunto incumplimiento de una orden de un gestor de movilidad o líder',
      conducta: 'No acatar una orden de un gestor de movilidad o líder',
      num: { 96: [9, 19], 98: [1, 2], 100: [26], 108: [7], 112: [39], cst58: ['1'] } },
    { id: 'informacion-falsa',
      hecho: 'Presunta entrega de información falsa o inexacta a un superior',
      conducta: 'Dar información falsa o inexacta a un superior',
      num: { 96: [13], 100: [20], 108: [112], 112: [32] },
      ojo: 'El num. 32 del art. 112 solo va si con la información buscaba una decisión o una aprobación.' },
    { id: 'no-responde',
      hecho: 'Presunta omisión de respuesta o de rendición de cuentas',
      conducta: 'No responder ni rendir cuentas cuando se le pide',
      num: { 96: [5, 9], 98: [21], 100: [20, 26], 108: [112] } },
    { id: 'dinero',
      hecho: 'Presunta irregularidad en el manejo de dinero',
      conducta: 'Manejo de dinero: entrega sin conteo, consignación tardía',
      num: { 96: [7], 98: [4, 24], 100: [56], 108: [36, 37], 112: [2] },
      ojo: 'La falta 36 solo si pasó de 24 horas. La 37 y el num. 2 del art. 112 solo si no lo entregó o le dio otro destino.' },
    { id: 'delegar',
      hecho: 'Presunta delegación del trabajo sin autorización',
      conducta: 'Delegar su trabajo sin autorización',
      num: { 108: [75] } },
    { id: 'ausentarse',
      hecho: 'Presunta ausencia del puesto de trabajo sin autorización',
      conducta: 'Ausentarse del puesto sin informar',
      num: { 96: [10], 98: [7], 100: [8, 43], 108: [5] } },
    { id: 'lider-no-supervisa',
      hecho: 'Presunta omisión en la supervisión y el control del personal a cargo',
      conducta: 'Líder que no supervisa ni controla a su personal',
      num: { 96: [27], 98: [31, 32, 36], 100: [19], 108: [102, 116], 112: [34] },
      ojo: 'Los numerales 31 a 36 del art. 98 son para cargos de dirección, manejo o confianza.' },
    { id: 'funciones',
      hecho: 'Presunto incumplimiento de las funciones del cargo',
      conducta: 'Incumplir funciones del cargo',
      num: { 96: [27], 98: [1], 100: [19], 108: [51, 108, 121], 112: [39, 46] } },
    { id: 'irrespeto',
      hecho: 'Presunto irrespeto hacia jefes, líderes o compañeros',
      conducta: 'Irrespeto o expresiones ofensivas hacia jefes, líderes o compañeros',
      num: { 96: [2, 3, 5, 6, 8], 98: [10], 100: [10], 108: [16, 38], 112: [3],
        cst62: ['2'] } },
    { id: 'usuarios',
      hecho: 'Presunto mal trato a los usuarios',
      conducta: 'Mal trato a usuarios',
      num: { 96: [4, 6], 98: [10], 100: [31], 108: [15, 16] } },
    { id: 'retardo',
      hecho: 'Presunto retardo o inasistencia injustificada',
      conducta: 'Retardo o inasistencia',
      num: { 96: [15, 18], 98: [7], 100: [5, 6], 108: [1, 2, 4] },
      ojo: 'La falta 1 es el retardo al iniciar labores, la 2 el incumplimiento del horario y la 4 la inasistencia a la jornada: marca la que corresponda, no las tres.' },
    { id: 'grupo-corporativo',
      hecho: 'Presunto incumplimiento del protocolo de comunicación',
      conducta: 'No responder en el grupo corporativo o no confirmar un llamado de apoyo',
      num: { 96: [1, 9, 14, 19], 98: [1, 2], 100: [26], 108: [7, 107, 108], 112: [38, 39] } },
    { id: 'negarse-apoyo',
      hecho: 'Presunta negativa a realizar un apoyo o servicio ordenado',
      conducta: 'Negarse a hacer un apoyo o servicio ordenado',
      num: { 96: [1, 9, 19], 98: [1, 2], 100: [26], 108: [7, 108], 112: [39] },
      ojo: 'Usa la falta 7 u 8 del art. 108 según quién dio la orden: gestor o líder (7), jefe inmediato (8).' },
    { id: 'ingreso-tardio',
      hecho: 'Presunto ingreso tardío al servicio',
      conducta: 'Ingreso tardío a un servicio o apoyo',
      num: { 96: [9, 19], 98: [1], 100: [26], 108: [108] },
      ojo: 'La falta 1 del art. 108 solo si el retardo fue al inicio de la jornada.' },
    { id: 'biometrico',
      hecho: 'Presunta marcación biométrica indebida',
      conducta: 'Marcación biométrica de salida tardía o indebida',
      num: { 96: [1, 13, 14, 19], 98: [1], 100: [28], 108: [119] },
      ojo: 'La falta 96 del art. 108 y el num. 28 del art. 112 son tiempo anotado COMO HORAS EXTRAS: solo si la jornada registrada pasó de 8 horas.' },
    { id: 'conduccion',
      hecho: 'Presunto incumplimiento de las normas de conducción y tránsito',
      conducta: 'Conducción, tránsito o siniestros (conductores)',
      num: { 96: [26], 98: [15], 100: [4, 44, 46, 52, 53], 108: [6, 52, 61, 65, 70], 112: [6, 7] } },
  ];

  // Siempre, según el formato aprobado: la violación grave de obligaciones
  // del art. 62 lit. a) num. 6 del CST cierra el bloque legal de toda
  // citación. Se propone marcada, no se impone.
  const SIEMPRE = [{ articulo: 'cst62', num: '6' }];

  function sugerir(ids) {
    const vistos = {};
    const salida = [];
    const añadir = (articulo, num, porque) => {
      const clave = `${articulo}#${num}`;
      if (vistos[clave]) {
        if (porque && salida[vistos[clave].i].porque.indexOf(porque) === -1) {
          salida[vistos[clave].i].porque.push(porque);
        }
        return;
      }
      vistos[clave] = { i: salida.length };
      salida.push({ articulo: String(articulo), num: String(num), porque: porque ? [porque] : [] });
    };
    (ids || []).forEach((id) => {
      const s = SUGERENCIAS.find((x) => x.id === id);
      if (!s) return;
      Object.keys(s.num).forEach((art) => {
        s.num[art].forEach((n) => añadir(art, n, s.conducta));
      });
    });
    SIEMPRE.forEach((s) => añadir(s.articulo, s.num, 'Va en toda citación'));
    // Las que no existan en el catálogo no se proponen: un numeral que no se
    // puede mostrar no se puede revisar.
    return salida.filter((s) => numeral(s.articulo, s.num));
  }

  // Con que titulo se nombra el hecho de esta conducta en la citacion. El
  // formato aprobado numera los hechos y pide un titulo que empiece por
  // "Presunto" o "Presunta": no es estilo, es que un hecho afirmado en
  // indicativo antes de la decision es lo que despues sirve para pedir la
  // nulidad de la sancion.
  function hechoDe(id) {
    const s = SUGERENCIAS.find((x) => x.id === id);
    return s ? s.hecho : null;
  }

  function avisos(ids) {
    return (ids || [])
      .map((id) => (SUGERENCIAS.find((x) => x.id === id) || {}).ojo)
      .filter(Boolean);
  }

  return {
    ORDEN, SUGERENCIAS, articulos, articulo, numeral, lineaDe,
    componer, validos, sugerir, avisos, hechoDe,
    // Se expone solo para poder medirlo: hoy ningún numeral del
    // catálogo ocupa dos líneas, así que la rama que las une no la pisa
    // nadie. El día que alguien parta un numeral largo en dos, sin esa
    // rama la segunda mitad no sale impresa y nadie se entera.
    _partir: partir,
  };
})();

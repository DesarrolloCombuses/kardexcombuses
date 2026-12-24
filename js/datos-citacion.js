// Traduce un proceso disciplinario del ERP al `datos.json` que espera el
// generador de la citación (la Edge Function kardex-citacion-docx, que es el
// port del generador del kit de Gestión Humana).
//
// ESTE ARCHIVO NO DIBUJA NI PIDE NADA. Entra un proceso, sale un objeto. Así
// se puede medir contra el caso de referencia del kit sin red, sin sesión y
// sin navegador de verdad -- y lo que se mide es lo que después se manda.
//
// Devuelve también AVISOS. Son los datos que el ERP no tiene y el documento
// sí necesita: la citación se arma igual, con un valor propuesto, y el aviso
// dice qué hay que revisar antes de firmarla. Un documento que sale callado
// con un dato inventado es peor que uno que sale pidiendo que lo revisen.

const DatosCitacion = (() => {
  // ---- Encabezados de los artículos, como van IMPRESOS ------------------
  //
  // No salen del catálogo del ERP a propósito. En el documento aprobado los
  // arts. 98 y 100 llevan el capítulo metido en la misma línea del artículo
  // ("CAPÍTULO XIV – ARTÍCULO 98. ..."), mientras los arts. 96, 108 y 112 lo
  // llevan en una línea aparte; y el art. 62 del CST no se encabeza con su
  // título sino con el literal y el numeral que se citan. El catálogo del
  // ERP es la transcripción del RIT para leerla en pantalla; esto es cómo se
  // imprime. Son dos cosas distintas y mezclarlas rompe una de las dos.
  //
  // Transcritos de `referencias/rit_catalogo.json` del kit. El capítulo se
  // separa del artículo en ". ARTÍCULO ", que es como están escritos ahí.
  const ENCABEZADOS = {
    96: 'CAPÍTULO XIII – PRESCRIPCIONES DE ORDEN. ARTÍCULO 96. LOS TRABAJADORES TIENEN COMO DEBERES GENERALES LOS SIGUIENTES:',
    98: 'CAPÍTULO XIV – ARTÍCULO 98. OBLIGACIONES ESPECIALES DEL TRABAJADOR.',
    100: 'CAPÍTULO XV – ARTÍCULO 100. SE PROHÍBE A LOS TRABAJADORES.',
    108: 'CAPÍTULO XVII – SANCIONES Y ESCALA DE FALTAS. ARTÍCULO 108. Se establecen las siguientes clases de faltas y sus sanciones disciplinarias:',
    112: 'CAPÍTULO XVIII – FALTAS GRAVES DEL EMPLEADO. ARTÍCULO 112. Serán consideradas como faltas graves del empleado las siguientes conductas, que darán lugar a la terminación del contrato de trabajo por parte del empleador en términos de ley:',
    cst58: 'ARTÍCULO 58. OBLIGACIONES ESPECIALES DEL TRABAJADOR.',
    // El del 62 se arma con los numerales que se hayan citado.
  };

  const ARTS_RIT = ['96', '98', '100', '108', '112'];
  const ARTS_CST = ['cst58', 'cst62'];

  // El id de la prueba a) cuando es el informe FO-GH-06. No es una fila de
  // kardex_procesos_disc_pruebas: es para que las hojas del informe que
  // dibuja js/citacion-word.js queden en el anexo con la letra a).
  const PRUEBA_INFORME = 'informe';

  // Una prueba subida a mano que parece ser el mismo informe técnico. Hasta
  // la v1.264.0 la citación solo NOMBRABA el informe, y Gestión Humana subía
  // una captura de la hoja para que se viera («INF TEC.png», «INF TC.png»).
  // Ahora la hoja va sola en la prueba a), y esa captura la repetiría. Se
  // mira el nombre del archivo y la descripción. No se quita sola: puede ser
  // otro informe, y eso lo sabe quien la subió.
  const RE_INFORME = [
    /(?:^|[^a-z])inf(?:orme)?[\s._-]*t[eé]?c(?:nico)?(?![a-z])/i,
    /(?:^|[^a-z])fo[\s._-]*gh[\s._-]*0?6(?!\d)/i,
    /informe[\s._-]+(?:t[eé]cnico[\s._-]+)?disciplinario/i,
  ];
  function pareceElInforme(prueba) {
    const nombre = String((prueba && prueba.archivo_nombre) || '');
    const desc = String((prueba && prueba.descripcion) || '');
    return RE_INFORME.some((re) => re.test(nombre) || re.test(desc));
  }

  // La nota de los arts. 102 y 103, cuando hay reincidencia. Del art. 102 se
  // cita el fragmento literal; del 103 se nombran los criterios y su numeral
  // en vez de citarlos, porque el literal del RIT trae ahí una errata
  // ("necesitad") y meterle un [sic] al propio reglamento en un documento
  // que se le entrega al trabajador queda peor que nombrarlo.
  const NOTA_REINCIDENCIA = 'Se advierte que, conforme al artículo 102 del '
    + 'Reglamento Interno de Trabajo, una conducta puede calificarse como falta '
    + 'grave «cuando el trabajador ha incurrido en forma repetida en la misma '
    + 'falta sin demostrar interés en corregir la conducta reprochable», y que '
    + 'el artículo 103 del mismo reglamento incluye, entre los criterios para '
    + 'determinar la gravedad de la falta, la reiteración de la conducta dentro '
    + 'de la empresa y la necesidad de contrarrestarla, desestimularla o '
    + 'corregirla (numeral 9), y haber sido sancionado disciplinariamente '
    + 'dentro del año anterior a la comisión de la conducta que se investiga '
    + '(numeral 13).';

  const MINUSCULAS = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y', 'e',
    'o', 'u', 'a', 'al', 'en', 'para', 'por', 'con', 'sin', 'su', 'sus']);

  const sinTildes = (s) => String(s || '').normalize('NFD')
    .replace(/[̀-ͯ]/g, '').toUpperCase().trim();

  // 'GESTOR DE SERVICIOS Y EMBARQUE' -> 'Gestor de Servicios y Embarque'.
  // Los cargos y las áreas están guardados en mayúscula sostenida, que es
  // como vienen del sistema de nómina; en mitad de una frase ("Cargo: ...")
  // una mayúscula sostenida se lee como un grito.
  function tituloCase(s) {
    const t = String(s || '').trim();
    if (!t) return '';
    // Si ya viene en mayúsculas y minúsculas mezcladas, alguien la escribió
    // así: no se le toca.
    if (t !== t.toUpperCase()) return t;
    return t.toLowerCase().split(/\s+/).map((pal, i) => {
      if (i > 0 && MINUSCULAS.has(pal)) return pal;
      return pal.charAt(0).toUpperCase() + pal.slice(1);
    }).join(' ');
  }

  // '1234567890' -> '1.234.567.890'. Devuelve lo que entró si no parece una
  // cédula: inventarle puntos a un dato roto lo esconde.
  // El ejemplo es un número inventado, comprobado contra la planta: el que
  // estaba antes era la cédula de un empleado de verdad, y este repositorio
  // es público.
  function cedulaConPuntos(v) {
    const d = String(v ?? '').replace(/\D/g, '');
    if (d.length < 4) return String(v ?? '').trim();
    return d.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  // '16:00:00' -> '4:00 p. m.' (con espacio y puntos, norma colombiana).
  function horaColombiana(v) {
    const m = String(v ?? '').match(/^(\d{1,2}):(\d{2})/);
    if (!m) return '';
    let h = Number(m[1]);
    const min = m[2];
    if (!Number.isFinite(h) || h < 0 || h > 23) return '';
    const sufijo = h < 12 ? 'a. m.' : 'p. m.';
    if (h === 0) h = 12;
    else if (h > 12) h -= 12;
    return `${h}:${min} ${sufijo}`;
  }

  // '2026-11-25' -> '25/11/2026', como van las fechas dentro de los hechos.
  function fechaCorta(v) {
    const s = String(v ?? '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
    const [y, m, d] = s.split('-');
    return `${d}/${m}/${y}`;
  }

  // 'Conductor – Área Operativo'. El área NO se imprime cuando viene vacía o
  // cuando repite el cargo: en 224 de los 471 procesos importados el área
  // dice "CONDUCTOR", igual que el cargo, y "Conductor – Área Conductor" es
  // una línea que nadie escribiría a mano.
  function cargoConArea(cargo, area) {
    const c = tituloCase(cargo);
    const a = tituloCase(area);
    if (!a) return c;
    if (!c) return a ? `Área ${a}` : '';
    if (sinTildes(a) === sinTildes(c)) return c;
    return `${c} – Área ${a}`;
  }

  // Cómo se escribe un numeral DENTRO DE LA CITACIÓN. Medido contra
  // `citacion_esperada.txt`, que es el criterio de aceptación del kit:
  // los del art. 108 van en mayúscula sostenida, con guion y con punto
  // final; los demás, con punto después del número y su texto tal cual.
  function itemImpreso(art, item) {
    if (String(art) === '108') {
      const t = String(item.texto || '').trim().replace(/\.+$/, '');
      return { num: `${item.num}-`, texto: `${t.toUpperCase()}.` };
    }
    return { num: `${item.num}.`, texto: String(item.texto || '').trim() };
  }

  // 'ARTÍCULO 62. Literal a), numeral 6.' / '..., numerales 2 y 6.'
  function encabezado62(nums) {
    const n = (nums || []).slice().sort((a, b) => Number(a) - Number(b));
    if (!n.length) return 'ARTÍCULO 62. Literal a).';
    if (n.length === 1) return `ARTÍCULO 62. Literal a), numeral ${n[0]}.`;
    const lista = `${n.slice(0, -1).join(', ')} y ${n[n.length - 1]}`;
    return `ARTÍCULO 62. Literal a), numerales ${lista}.`;
  }

  function partirEncabezado(texto) {
    const t = String(texto || '');
    const i = t.indexOf('. ARTÍCULO ');
    if (i < 0) return { capitulo: null, encabezado: t };
    return { capitulo: t.slice(0, i), encabezado: t.slice(i + 2) };
  }

  // ---- Normas -----------------------------------------------------------
  //
  // Reúne los numerales de TODAS las faltas una sola vez por artículo, en
  // orden ascendente y sin repetir (así lo pide el formato aprobado: con
  // varias faltas no se repiten los artículos hecho por hecho).
  function armarNormas(seleccion, opciones) {
    const RIT = window.RIT;
    if (!RIT) return [];
    const por = {};
    (seleccion || []).forEach((s) => {
      if (!s) return;
      const art = String(s.articulo);
      (por[art] = por[art] || new Set()).add(String(s.num));
    });

    const seccionesDe = (arts) => {
      const salida = [];
      arts.forEach((art) => {
        const elegidos = por[art];
        if (!elegidos || !elegidos.size) return;
        const a = RIT.articulo(art);
        if (!a) return;
        // En el orden del catálogo, no en el que los marcó la persona.
        const items = a.items.filter((i) => elegidos.has(i.num))
          .map((i) => itemImpreso(art, i));
        if (!items.length) return;
        const cab = art === 'cst62'
          ? { capitulo: null, encabezado: encabezado62([...elegidos]) }
          : partirEncabezado(ENCABEZADOS[art]);
        salida.push({ capitulo: cab.capitulo, encabezado: cab.encabezado, items });
      });
      return salida;
    };

    const bloques = [];
    const rit = seccionesDe(ARTS_RIT);
    if (rit.length) {
      const b = { titulo: 'REGLAMENTO INTERNO DE TRABAJO', secciones: rit };
      if (opciones.reincidencia) b.nota = NOTA_REINCIDENCIA;
      bloques.push(b);
    }
    const cst = seccionesDe(ARTS_CST);
    if (cst.length) {
      bloques.push({ titulo: 'CÓDIGO SUSTANTIVO DEL TRABAJO', secciones: cst });
    }
    return bloques;
  }

  // ---- Hechos -----------------------------------------------------------

  // Cuando el proceso no tiene hechos escritos uno por uno -- los 471
  // importados no los tienen -- se arma UNO con el motivo. El título no se
  // adivina a partir del texto de la falta: "Presunta no registrar la
  // planilla" no es español. Se nombra el numeral, que es verdad y se lee,
  // y el aviso pide escribirlo bien.
  function hechoDeRespaldo(p) {
    const fecha = fechaCorta(p.fecha_hechos);
    const nums = (p.faltas || []).slice()
      .sort((a, b) => (a.orden || 0) - (b.orden || 0))
      .map((f) => f.falta_num)
      .filter((n) => Number.isFinite(Number(n)));
    const n = nums.length ? nums[0] : Number(p.falta_numero);
    const cola = fecha ? ` (${fecha})` : '';
    const titulo = Number.isFinite(Number(n)) && Number(n) > 0
      ? `Presunta falta del artículo 108, numeral ${n}${cola}`
      : `Presunta falta disciplinaria${cola}`;
    return { titulo, texto: String(p.motivo || '').trim() };
  }

  // ---- Pruebas ----------------------------------------------------------

  // Quita la letra o el número con que venga escrita una prueba en el texto
  // libre: el generador pone las letras, y "a) a) Informe..." es lo que sale
  // si no se quitan.
  function sinViñeta(linea) {
    return String(linea || '')
      .replace(/^\s*(?:[a-zA-Z]\s*[).]|\d+\s*[).]|[-•*])\s*/, '')
      .trim();
  }

  const EXT_VIDEO = /\.(mp4|mov|avi|mkv|webm|3gp|m4v|wmv|mpg|mpeg)$/i;
  const EXT_PDF = /\.pdf$/i;

  function tipoDeArchivo(nombre) {
    if (EXT_PDF.test(nombre || '')) return 'pdf';
    if (EXT_VIDEO.test(nombre || '')) return 'video';
    return 'imagen';
  }

  // ---- El armado -------------------------------------------------------

  function armar(proceso, opciones = {}) {
    const p = proceso || {};
    const F = window.FechasProceso;
    const avisos = [];
    const hoy = F ? F.hoy() : new Date().toISOString().slice(0, 10);
    const fechaCarta = opciones.fechaCarta || hoy;

    // --- Trabajador
    const cedula = cedulaConPuntos(p.empleado_cedula);
    if (!/^\d{1,3}(\.\d{3})+$/.test(cedula)) {
      avisos.push('La cédula no tiene la forma que espera el documento '
        + `(${cedula || 'está vacía'}). Revísala en Empleados antes de firmar.`);
    }
    const trabajador = {
      tratamiento: opciones.tratamiento || 'Señor(a)',
      nombre: String(p.empleado_nombre || '').trim(),
      cedula,
      cargo: opciones.cargo || cargoConArea(p.empleado_cargo, p.empleado_area),
      ciudad: opciones.ciudad || 'Medellín',
    };
    if (!opciones.tratamiento) {
      avisos.push('El tratamiento sale como «Señor(a)»: el ERP no guarda el '
        + 'sexo de la persona. Si lo cambias a «Señor» o «Señora», el documento '
        + 'queda como las citaciones archivadas.');
    }
    if (!trabajador.nombre) avisos.push('El proceso no tiene el nombre del trabajador.');

    // --- Fechas de la diligencia. OJO: el `fecha_citacion` del ERP es la
    //     fecha de la DILIGENCIA, que en el kit se llama `fecha_descargos`.
    //     El `fecha_citacion` del kit es la fecha de la CARTA.
    const fechaDescargos = F ? F.texto(p.fecha_citacion) : '';
    const horaDescargos = horaColombiana(p.hora_citacion);
    if (!fechaDescargos) avisos.push('El proceso no tiene fecha de la diligencia de descargos.');
    if (!horaDescargos) avisos.push('El proceso no tiene hora de la diligencia de descargos.');

    // --- Conocimiento y origen
    const conocIso = String(p.fecha_conocimiento || opciones.informe?.fecha_entrega || '').slice(0, 10);
    const fechaConocimiento = F ? F.textoCorto(conocIso) : '';
    if (!fechaConocimiento) {
      avisos.push('No hay fecha en que la empresa se enteró de los hechos, y el '
        + 'documento la nombra. Llena «Se enteró la empresa» o vincula el informe.');
    }

    const areaOrigen = opciones.origenArea
      || tituloCase(opciones.informe?.empleado_area || p.empleado_area || '');
    // Un informe que generó solo el biométrico de asistencia no lo remitió
    // ningún área: decir "remitido por el área X" (que además es el área del
    // propio trabajador) sería afirmar algo que no pasó. Ver
    // sql/informes_auto_biometrico_2026-12-17.sql.
    const informeAuto = opciones.informe?.origen === 'biometrico';
    let origenInforme;
    if (informeAuto) {
      origenInforme = 'mediante informe técnico disciplinario (formato FO-GH-06) '
        + 'generado por el sistema biométrico de asistencia';
    } else if (opciones.informe) {
      origenInforme = 'mediante informe técnico disciplinario (formato FO-GH-06)'
        + (areaOrigen ? ` remitido por el área ${areaOrigen}` : '');
      avisos.push('El área que remite el informe no se registra en el ERP: se '
        + `propone «${areaOrigen || 'sin área'}», que es el área del trabajador. `
        + 'Cámbiala si el informe lo remitió otra.');
    } else {
      origenInforme = areaOrigen ? `mediante reporte del área ${areaOrigen}` : 'por reporte interno';
      avisos.push('Este proceso no tiene informe FO-GH-06 vinculado, así que el '
        + 'documento NO dice que exista uno. Si el informe existe, vincúlalo y '
        + 'vuelve a generar la citación.');
    }

    // --- Hechos
    const hechos = (p.hechos || []).slice()
      .sort((a, b) => (a.orden || 0) - (b.orden || 0))
      .filter((h) => String(h.titulo || '').trim() && String(h.texto || '').trim())
      .map((h) => ({ titulo: String(h.titulo).trim().replace(/\.+$/, ''), texto: String(h.texto).trim() }));
    if (!hechos.length) {
      const h = hechoDeRespaldo(p);
      if (!h.texto) {
        avisos.push('El proceso no tiene hechos ni motivo: el documento saldría '
          + 'sin contar qué pasó.');
      } else {
        avisos.push(`Los hechos salen como uno solo, titulado «${h.titulo}», con el `
          + 'motivo como relato. El formato aprobado pide un hecho por cada falta, '
          + 'con su propio título. Escríbelos en el formulario del proceso.');
      }
      hechos.push(h);
    }
    const malTitulados = hechos.filter((h) => !/^Presunt[oa] /.test(h.titulo));
    if (malTitulados.length) {
      avisos.push('Hay hechos cuyo título no empieza por «Presunto» o «Presunta»: '
        + malTitulados.map((h) => `«${h.titulo}»`).join(', ')
        + '. El generador los rechaza, y afirmar un hecho en indicativo antes de '
        + 'la decisión es lo que después sirve para pedir la nulidad.');
    }

    // --- Normas
    const seleccion = (p.normas_sel || []).slice()
      .sort((a, b) => (a.orden || 0) - (b.orden || 0));
    const normas = armarNormas(seleccion, opciones);
    if (!normas.length) {
      avisos.push('No hay numerales del reglamento marcados en el proceso: el '
        + 'documento saldría sin la sección de normas, que es la que dice qué se '
        + 'le imputa. Márcalos en el formulario.');
    }

    // --- Pruebas, en el orden en que se letran
    const pruebas = [];
    if (opciones.informe) {
      pruebas.push({
        prueba_id: PRUEBA_INFORME,
        texto: 'Informe técnico disciplinario, formato FO-GH-06'
          + (informeAuto
            ? ', generado por el sistema biométrico de asistencia'
            : (areaOrigen ? `, remitido por el área ${areaOrigen}` : '')) + '.',
      });
    }
    const adjuntas = (p.pruebas || []).slice()
      .sort((a, b) => (a.orden || 0) - (b.orden || 0));
    const sinDescripcion = [];
    adjuntas.forEach((x) => {
      const d = String(x.descripcion || '').trim();
      if (d) {
        pruebas.push({ prueba_id: x.id, texto: /[.!?]$/.test(d) ? d : `${d}.`,
          archivo: x.archivo_nombre, tipo: tipoDeArchivo(x.archivo_nombre) });
        return;
      }
      sinDescripcion.push(x.archivo_nombre || 'sin nombre');
      pruebas.push({ prueba_id: x.id,
        texto: `Archivo «${x.archivo_nombre || 'sin nombre'}» aportado como prueba.`,
        archivo: x.archivo_nombre, tipo: tipoDeArchivo(x.archivo_nombre) });
    });
    if (sinDescripcion.length) {
      avisos.push('Estas pruebas van al documento nombradas por su archivo, que '
        + 'no dice qué prueban: ' + sinDescripcion.join(', ')
        + '. Escríbeles una descripción en la ficha del proceso.');
    }
    String(p.pruebas_texto || '').split('\n').map(sinViñeta).filter(Boolean)
      .forEach((t) => pruebas.push({ prueba_id: null, texto: /[.!?]$/.test(t) ? t : `${t}.` }));
    if (!pruebas.length) {
      avisos.push('El proceso no tiene ninguna prueba. El documento la exige: sin '
        + 'pruebas de presente no hay derecho de defensa que ejercer.');
    }
    // La letra con la que queda cada una, para que la ficha la pueda mostrar
    // y para que las leyendas del anexo empiecen por la letra correcta.
    pruebas.forEach((x, i) => { x.letra = String.fromCharCode(97 + i); });

    // La captura del informe que se subía a mano, ahora que la hoja va sola
    // en la a). Solo si el informe entró: sin él, esa captura es la única
    // forma en que el documento lo muestra.
    if (opciones.informe) {
      const repetidas = adjuntas.filter(pareceElInforme).map((x) => {
        const suya = pruebas.find((y) => y.prueba_id === x.id);
        return `${suya ? `${suya.letra}) ` : ''}«${x.archivo_nombre || 'sin nombre'}»`;
      });
      if (repetidas.length) {
        const una = repetidas.length === 1;
        avisos.push(`${una ? 'La prueba' : 'Las pruebas'} ${repetidas.join(', ')} `
          + `${una ? 'parece ser' : 'parecen ser'} el mismo informe técnico, que ahora va `
          + 'solo como prueba a), con la hoja completa en el anexo. Si es así, '
          + `${una ? 'quítala' : 'quítalas'} en la ficha del proceso (Pruebas → Quitar) y `
          + 'vuelve a generar la citación, para que el informe no salga repetido.');
      }
    }

    // --- Evidencias del anexo. Las arma quien rasteriza (el navegador); acá
    //     solo se les pone la letra de la prueba que soportan.
    const porId = {};
    pruebas.forEach((x) => { if (x.prueba_id) porId[x.prueba_id] = x; });
    const evidencias = (opciones.evidencias || []).map((e) => {
      const dueña = e.prueba_id ? porId[e.prueba_id] : null;
      const base = String(e.leyenda || '').replace(/^\s*[a-z]\)\s*/i, '').trim();
      const letra = dueña ? dueña.letra : null;
      if (!dueña && e.prueba_id) {
        avisos.push('Hay una evidencia que no corresponde a ninguna prueba de la '
          + 'lista y el anexo la mostraría sin letra.');
      }
      return Object.assign({}, e, {
        leyenda: letra ? `${letra}) ${base}` : base,
      });
    });

    // El párrafo de los videos va aunque el video no se haya podido adjuntar
    // al anexo: lo que dice es que el original está a disposición en Gestión
    // Humana, y eso es cierto igual.
    const hayVideo = pruebas.some((x) => x.tipo === 'video')
      || evidencias.some((e) => e.tipo === 'video');

    // --- Firmante
    const f = opciones.firmante || null;
    const firmante = {
      nombre: f ? String(f.nombre || '').trim() : '',
      cedula: f ? cedulaConPuntos(f.cedula) : '',
    };
    // La firma escaneada, cuando la pantalla alcanzó a traerla del bucket.
    // Es opcional: sin ella el documento sale con la raya en blanco.
    if (opciones.firmaImagen) firmante.firma = opciones.firmaImagen;
    if (!firmante.nombre) {
      avisos.push('No hay quién firme: en Empleados nadie está marcado como quien '
        + 'firma los documentos disciplinarios, y tampoco hay una persona activa con '
        + 'un cargo de procesos disciplinarios ni de Gestión Humana. El documento '
        + 'saldría con la firma en blanco.');
    } else if (!firmante.cedula) {
      avisos.push(`${firmante.nombre} no tiene cédula en Empleados, y el documento `
        + 'la nombra debajo de la firma.');
    }
    // Que la citación salga para firmar a mano no es un error -- así salió
    // siempre --, pero si nadie lo dice se descubre con el documento ya
    // impreso. No se avisa cuando no hay firmante: el aviso de arriba ya dijo
    // todo lo que hay que decir de ese caso.
    if (firmante.nombre && !firmante.firma) {
      avisos.push(`${firmante.nombre} no tiene firma cargada en Empleados: el `
        + 'documento sale con la raya en blanco para firmarlo a mano. Se carga en '
        + 'Empleados → su ficha → «Agregar firma».');
    }

    // --- Plazos del art. 106: avisar, no bloquear
    if (F && conocIso) {
      const pz = F.plazos(conocIso, fechaCarta);
      if (pz && !pz.entrega_a_tiempo) {
        avisos.push('La citación sale fuera del plazo del Art. 106 del RIT: el '
          + `límite para entregarla era el ${pz.limite_entrega_citacion_texto}.`);
      }
      const diligencia = String(p.fecha_citacion || '').slice(0, 10);
      if (pz && diligencia && diligencia < pz.primer_dia_descargos) {
        avisos.push('La diligencia quedó antes de que se le venza al trabajador el '
          + 'plazo de cinco días hábiles para aportar pruebas. El primer día '
          + `posible es el ${pz.primer_dia_descargos_texto}.`);
      }
    }

    const contrato = (opciones.contrato || []).filter((t) => String(t || '').trim());
    if (!contrato.length) {
      avisos.push('Las cláusulas del contrato no están en el ERP: el documento sale '
        + 'con el párrafo resaltado en amarillo para que Gestión Humana las pegue.');
    }

    const datos = {
      fecha_citacion: F ? F.textoCorto(fechaCarta) : '',
      trabajador,
      fecha_descargos: fechaDescargos,
      hora_descargos: horaDescargos,
      lugar: opciones.lugar
        || 'las instalaciones de COMBUSES S.A., ante la Coordinación de Gestión Humana',
      fecha_conocimiento: fechaConocimiento,
      origen_informe: origenInforme,
      incluir_manual: false,
      hechos,
      contrato,
      normas,
      pruebas: pruebas.map((x) => x.texto),
      evidencias,
      hay_video: hayVideo,
      firmante,
    };

    return { datos, avisos, pruebas };
  }

  return {
    armar,
    ENCABEZADOS,
    NOTA_REINCIDENCIA,
    PRUEBA_INFORME,
    pareceElInforme,
    // Expuestos para poder medirlos uno por uno y para que la pantalla
    // muestre lo mismo que va a salir impreso.
    tituloCase,
    cedulaConPuntos,
    horaColombiana,
    fechaCorta,
    cargoConArea,
    itemImpreso,
    encabezado62,
    sinViñeta,
    tipoDeArchivo,
  };
})();

window.DatosCitacion = DatosCitacion;

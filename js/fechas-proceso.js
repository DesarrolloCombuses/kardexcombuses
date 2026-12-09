// Los plazos del Art. 106 del RIT en días hábiles de Colombia.
//
// Port del `scripts/fechas_proceso.js` del kit de citaciones de Gestión
// Humana, línea por línea: el cálculo de Pascua, los festivos fijos, los
// trasladables al lunes de la Ley 51 de 1983 (Ley Emiliani) y la suma de
// hábiles son los mismos. Lo que cambia es la forma de llamarlo: el kit es
// un programa de consola con `module.exports`, y acá hace falta un objeto
// global que reciba y devuelva fechas en texto AAAA-MM-DD, que es como las
// guarda y las lee el ERP.
//
// POR QUÉ IMPORTA QUE DESCUENTE FESTIVOS. Hasta ahora el módulo contaba los
// hábiles como "todo lo que no sea sábado ni domingo", y lo decía: no había
// calendario de festivos. En una semana con festivo eso cuenta un día de
// más, así que el aviso de "se pasó del plazo" salía uno o dos días antes de
// tiempo. Avisar de más es preferible a dejar pasar un proceso vencido, pero
// un aviso que grita cuando no debe es un aviso que la gente aprende a
// ignorar -- y el día que de verdad haya un proceso fuera de plazo, nadie lo
// va a mirar.
//
// TODO EN UTC a propósito. Son fechas de calendario, no instantes: sumarlas
// en hora local hace que el día cambie en los cambios de hora y que la misma
// fecha dé distinto según el reloj del equipo.

const FechasProceso = (() => {
  const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
    'septiembre', 'octubre', 'noviembre', 'diciembre'];

  const D = (y, m, d) => new Date(Date.UTC(y, m - 1, d));
  const add = (f, n) => new Date(f.getTime() + n * 86400000);
  const iso = (f) => f.toISOString().slice(0, 10);

  // Devuelve null en vez de una fecha inválida: así quien llama decide qué
  // hacer sin que un NaN se propague hasta la pantalla.
  function parse(v) {
    const s = String(v ?? '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
    const [y, m, d] = s.split('-').map(Number);
    const f = D(y, m, d);
    // Atrapa el 31 de febrero: Date lo corre al mes siguiente en silencio.
    return (f.getUTCFullYear() === y && f.getUTCMonth() === m - 1 && f.getUTCDate() === d)
      ? f : null;
  }

  // Domingo de Pascua (algoritmo de Gauss/Butcher). De él salen los festivos
  // móviles: Jueves y Viernes Santo (-3 y -2), Ascensión (+43), Corpus
  // Christi (+64) y Sagrado Corazón (+71), estos tres ya trasladados al
  // lunes por la Ley Emiliani.
  function pascua(y) {
    const a = y % 19; const b = Math.floor(y / 100); const c = y % 100;
    const d = Math.floor(b / 4); const e = b % 4;
    const f = Math.floor((b + 8) / 25); const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4); const k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const mes = Math.floor((h + l - 7 * m + 114) / 31);
    const dia = ((h + l - 7 * m + 114) % 31) + 1;
    return D(y, mes, dia);
  }

  // El lunes siguiente, y el mismo día si ya es lunes.
  const alLunes = (f) => add(f, (8 - f.getUTCDay()) % 7);

  function festivos(y) {
    const P = pascua(y);
    const fijos = [D(y, 1, 1), D(y, 5, 1), D(y, 7, 20), D(y, 8, 7), D(y, 12, 8), D(y, 12, 25),
      add(P, -3), add(P, -2)];
    const trasladables = [D(y, 1, 6), D(y, 3, 19), D(y, 6, 29), D(y, 8, 15), D(y, 10, 12),
      D(y, 11, 1), D(y, 11, 11), add(P, 43), add(P, 64), add(P, 71)].map(alLunes);
    return new Set([...fijos, ...trasladables].map(iso));
  }

  const cache = {};
  function esHabilF(f) {
    const y = f.getUTCFullYear();
    cache[y] = cache[y] || festivos(y);
    return f.getUTCDay() !== 0 && f.getUTCDay() !== 6 && !cache[y].has(iso(f));
  }

  // Cuenta los hábiles QUE SIGUEN a `f`: el día de partida no cuenta, que es
  // como el RIT cuenta los plazos ("dentro de los cuatro días hábiles
  // siguientes").
  function sumarHabilesF(f, n) {
    let x = f;
    let c = 0;
    while (c < n) {
      x = add(x, 1);
      if (esHabilF(x)) c += 1;
    }
    return x;
  }

  return {
    festivos,

    esHabil(v) {
      const f = parse(v);
      return f ? esHabilF(f) : null;
    },

    // `n` hábiles después de `v`, en AAAA-MM-DD.
    sumarHabiles(v, n) {
      const f = parse(v);
      if (!f || !Number.isFinite(Number(n)) || Number(n) < 0) return null;
      return iso(sumarHabilesF(f, Math.floor(Number(n))));
    },

    // Hábiles entre dos fechas, sin contar la de partida y contando la de
    // llegada si es hábil. Null si falta una o si van al revés.
    habilesEntre(desde, hasta) {
      const a = parse(desde);
      const b = parse(hasta);
      if (!a || !b || b < a) return null;
      let n = 0;
      let d = a;
      while (d < b) {
        d = add(d, 1);
        if (esHabilF(d)) n += 1;
      }
      return n;
    },

    // 'lunes 7 de diciembre de 2026' -- como va en el cuerpo de la citación.
    texto(v) {
      const f = parse(v);
      if (!f) return '';
      return `${DIAS[f.getUTCDay()]} ${f.getUTCDate()} de ${MESES[f.getUTCMonth()]} de ${f.getUTCFullYear()}`;
    },

    // '7 de diciembre de 2026' -- como va la fecha de la carta.
    textoCorto(v) {
      const f = parse(v);
      if (!f) return '';
      return `${f.getUTCDate()} de ${MESES[f.getUTCMonth()]} de ${f.getUTCFullYear()}`;
    },

    // Hoy en Bogotá (UTC-5), no en el reloj del equipo. Importa de verdad:
    // entre las 7 y las 12 de la noche el UTC ya es el día siguiente, y la
    // carta saldría fechada mañana.
    hoy() {
      const b = new Date(Date.now() - 5 * 3600000);
      return iso(D(b.getUTCFullYear(), b.getUTCMonth() + 1, b.getUTCDate()));
    },

    // Los plazos del Art. 106 a partir de la fecha en que la empresa se
    // enteró, y de la fecha en que se entrega la citación (por defecto hoy).
    //
    //   limite_entrega_citacion: 4 hábiles desde el conocimiento.
    //   plazo_pruebas_hasta:     5 hábiles desde el recibo de la citación,
    //                            que es el plazo del trabajador para aportar
    //                            pruebas.
    //   primer_dia_descargos:    el primer hábil DESPUÉS de ese plazo. Citar
    //                            antes es citar a una diligencia a la que el
    //                            trabajador no pudo prepararse, y eso es lo
    //                            que después tumba la sanción.
    plazos(conocimiento, entrega) {
      const fc = parse(conocimiento);
      const fe = parse(entrega) || parse(this.hoy());
      if (!fc || !fe) return null;
      const limite = sumarHabilesF(fc, 4);
      const pruebasHasta = sumarHabilesF(fe, 5);
      const descargos = sumarHabilesF(pruebasHasta, 1);
      return {
        fecha_conocimiento: iso(fc),
        fecha_conocimiento_texto: this.textoCorto(iso(fc)),
        limite_entrega_citacion: iso(limite),
        limite_entrega_citacion_texto: this.texto(iso(limite)),
        fecha_entrega_citacion: iso(fe),
        entrega_a_tiempo: fe <= limite,
        plazo_pruebas_hasta: iso(pruebasHasta),
        primer_dia_descargos: iso(descargos),
        primer_dia_descargos_texto: this.texto(iso(descargos)),
      };
    },
  };
})();

window.FechasProceso = FechasProceso;

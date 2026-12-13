// Agenda de diligencias de descargos: las reglas, sin DOM.
//
// POR QUE ESTA SEPARADO
// Estas mismas reglas las usan DOS pantallas -- la vista «Agenda de
// diligencias» y la franja de aviso que sale al arrancar la app -- y una
// tercera cosa las va a usar mañana (el recordatorio por WhatsApp, cuando
// Meta apruebe la plantilla). Si cada una contara los días por su cuenta,
// la franja diría «mañana tienes 2» y el calendario pintaría 3, y no habría
// forma de saber cuál de las dos miente. Al estar acá se pueden probar sin
// navegador, que es como se probaron.
//
// QUE ES UNA DILIGENCIA AGENDADA
// Un proceso con `fecha_citacion`: esa fecha y esa hora son la cita a la que
// el trabajador tiene que presentarse. No es la fecha en que se firmó la
// citación ni la de los hechos.
//
// EL DIA DE HOY SE SACA DE LA HORA LOCAL, NO DE UTC
// `new Date().toISOString().slice(0,10)` da el día en UTC, y Colombia va
// cinco horas atrás: a las 7 de la noche del lunes eso ya dice martes. Una
// agenda que a las 7 p. m. empieza a llamar «hoy» al día siguiente manda a
// la gente a una diligencia que es mañana.

const AG_CORTE_MEDICION = '2026-12-01';

// Dia de hoy en hora local (la de Colombia en los equipos de la empresa),
// como 'YYYY-MM-DD'.
function agHoyIso(ref) {
  const d = ref ? new Date(ref) : new Date();
  if (isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Suma dias a una fecha 'YYYY-MM-DD' sin pasar por UTC.
function agSumarDias(iso, dias) {
  const s = String(iso ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
  const [y, m, d] = s.split('-').map(Number);
  const f = new Date(y, m - 1, d);
  if (isNaN(f.getTime())) return '';
  f.setDate(f.getDate() + Number(dias || 0));
  return agHoyIso(f);
}

// Dias corridos entre dos fechas ISO. Negativo si `hasta` ya pasó.
function agDiasHasta(desdeIso, hastaIso) {
  const a = String(desdeIso ?? '').slice(0, 10);
  const b = String(hastaIso ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a) || !/^\d{4}-\d{2}-\d{2}$/.test(b)) return null;
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  const fa = new Date(ay, am - 1, ad);
  const fb = new Date(by, bm - 1, bd);
  if (isNaN(fa.getTime()) || isNaN(fb.getTime())) return null;
  return Math.round((fb - fa) / 86400000);
}

// 'HH:MM:SS' -> '8:00 a. m.'. Sin hora devuelve '' y el llamador decide qué
// escribir: inventarse las 12:00 pondría a la gente a esperar a deshoras.
function agHora(v) {
  const s = String(v ?? '').trim();
  const m = /^(\d{1,2}):(\d{2})/.exec(s);
  if (!m) return '';
  let h = Number(m[1]);
  const min = m[2];
  if (!Number.isFinite(h) || h < 0 || h > 23) return '';
  const sufijo = h < 12 ? 'a. m.' : 'p. m.';
  h = h % 12;
  if (h === 0) h = 12;
  return `${h}:${min} ${sufijo}`;
}

// Minutos desde medianoche, para ordenar el día por hora. Sin hora va al
// final: una cita sin hora no se puede meter entre dos que sí la tienen.
function agMinutos(v) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(v ?? '').trim());
  if (!m) return 24 * 60 + 1;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min)) return 24 * 60 + 1;
  return h * 60 + min;
}

// ¿Este proceso entra en la medición de cumplimiento?
//
// El 2026-12-13 se decidió que NO se mide lo anterior a que el módulo se
// empezara a usar de verdad: esos procesos se dan por cumplidos. Son dos
// grupos:
//   - los 467 importados del archivo histórico (`importado_en` con valor);
//   - los que nacieron en Kardex antes del corte, que son las cuatro filas
//     de prueba del 14 de octubre de 2026, cuando se estaba armando.
// Medirlos solo servía para tener la pantalla en rojo permanente por cosas
// que nadie puede ya corregir, y una alerta que siempre está encendida es
// una alerta que nadie lee.
//
// Esto NO los esconde: siguen en el listado, en el calendario y en los
// tableros. Lo único que no hacen es levantar avisos de plazo.
function agSeMide(p) {
  if (!p) return false;
  if (p.importado_en) return false;
  const nacio = String(p.created_at || '').slice(0, 10);
  if (nacio && nacio < AG_CORTE_MEDICION) return false;
  // Sin created_at no se puede fechar su origen. Se mide: dejar de medir
  // por un dato que falta es la forma de que un proceso real se escape.
  return true;
}

// En qué va el recordatorio de la cita.
//
// Se mira el ÚLTIMO no anulado: mandar un recordatorio nuevo apaga el
// anterior (lo hace kardex_pd_notificar), así que el que cuenta es el
// vigente. Los estados, en el orden en que importan:
//   'enterado'   la persona abrió el link y dejó constancia;
//   'no_puede'   dijo que no va a poder, con su motivo;
//   'visto'      lo abrió pero no contestó nada;
//   'enviado'    tiene link vigente y no lo ha abierto;
//   'vencido'    el link se venció sin que lo abriera;
//   'sin_enviar' nunca se le mandó.
//
// 'visto' existe aparte de 'enviado' porque no son lo mismo para quien
// prepara la diligencia: uno sabe que la persona vio el día, el otro no.
function agRecordatorio(p) {
  const todos = (p && p.recordatorios) || [];
  const vivos = todos.filter((n) => n && !n.anulada_at);
  if (!vivos.length) return { estado: 'sin_enviar' };
  // El más reciente manda.
  const n = vivos.slice().sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))[0];
  if (n.firmada_at) return { estado: 'enterado', cuando: n.firmada_at };
  if (n.rechazada_at) return { estado: 'no_puede', cuando: n.rechazada_at };
  const vencido = n.token_expira_at && new Date(n.token_expira_at) < new Date();
  if (n.primer_ingreso_at) return { estado: 'visto', cuando: n.primer_ingreso_at };
  if (vencido) return { estado: 'vencido', cuando: n.token_expira_at };
  return { estado: 'enviado', cuando: n.created_at };
}

const AG_RECORDATORIO_TEXTO = {
  enterado: 'Quedó enterado',
  no_puede: 'Dijo que no puede',
  visto: 'Lo abrió, sin contestar',
  enviado: 'Enviado, sin abrir',
  vencido: 'El link se venció',
  sin_enviar: 'Sin recordar',
};

// Normaliza una fila del listado a lo que la agenda necesita, y nada más.
function agFila(p) {
  if (!p || !p.fecha_citacion) return null;
  return {
    id: p.id,
    fecha: String(p.fecha_citacion).slice(0, 10),
    hora: String(p.hora_citacion || '').slice(0, 8),
    nombre: String(p.empleado_nombre || '').trim(),
    cedula: String(p.empleado_cedula || '').trim(),
    cargo: String(p.empleado_cargo || '').trim(),
    area: String(p.empleado_area || '').trim(),
    estado: String(p.estado || 'citacion'),
    asistencia: p.asistencia || null,
    falta: String(p.falta || '').trim(),
    celular: String(p.celular || '').trim(),
    recordatorio: agRecordatorio(p),
    seMide: agSeMide(p),
  };
}

// Las diligencias con cita, ordenadas por día y hora.
function agAgendadas(procesos) {
  return (procesos || [])
    .map(agFila)
    .filter(Boolean)
    .sort((a, b) => (a.fecha === b.fecha
      ? agMinutos(a.hora) - agMinutos(b.hora)
      : a.fecha.localeCompare(b.fecha)));
}

// Reparte la agenda en los grupos que de verdad cambian lo que hay que
// hacer hoy.
//
// `sinResolver` es la que duele: la cita ya pasó y nadie registró si la
// persona se presentó. Mientras eso siga así el proceso no avanza, y es
// justo lo que había en producción -- 224 procesos sin asistencia anotada.
function agClasificar(procesos, hoyIso) {
  const hoy = String(hoyIso || agHoyIso()).slice(0, 10);
  const manana = agSumarDias(hoy, 1);
  const grupos = { hoy: [], manana: [], proximas: [], sinResolver: [], pasadas: [] };

  for (const f of agAgendadas(procesos)) {
    if (f.fecha === hoy) grupos.hoy.push(f);
    else if (f.fecha === manana) grupos.manana.push(f);
    else if (f.fecha > manana) grupos.proximas.push(f);
    else if (f.estado === 'citacion' && !f.asistencia) grupos.sinResolver.push(f);
    else grupos.pasadas.push(f);
  }
  // La más vieja primero: es la que lleva más tiempo trancada.
  grupos.sinResolver.sort((a, b) => a.fecha.localeCompare(b.fecha));
  return grupos;
}

// Las diligencias de un día, por día, para pintar el calendario.
function agPorDia(procesos) {
  const mapa = new Map();
  for (const f of agAgendadas(procesos)) {
    if (!mapa.has(f.fecha)) mapa.set(f.fecha, []);
    mapa.get(f.fecha).push(f);
  }
  return mapa;
}

// La rejilla de un mes: semanas de lunes a domingo, con los días del mes
// vecino que completan la primera y la última fila. La semana arranca en
// lunes porque es como se lee un calendario acá, y porque las diligencias
// se citan en día hábil.
function agRejillaMes(anio, mes) {
  const primero = new Date(Number(anio), Number(mes) - 1, 1);
  if (isNaN(primero.getTime())) return [];
  // getDay(): 0 domingo … 6 sábado. Se quiere 0 lunes … 6 domingo.
  const corrimiento = (primero.getDay() + 6) % 7;
  const inicio = new Date(primero.getTime());
  inicio.setDate(inicio.getDate() - corrimiento);

  const semanas = [];
  const cursor = new Date(inicio.getTime());
  for (let s = 0; s < 6; s += 1) {
    const semana = [];
    for (let d = 0; d < 7; d += 1) {
      semana.push({
        iso: agHoyIso(cursor),
        dia: cursor.getDate(),
        delMes: (cursor.getMonth() + 1) === Number(mes) && cursor.getFullYear() === Number(anio),
      });
      cursor.setDate(cursor.getDate() + 1);
    }
    semanas.push(semana);
    // Seis filas solo cuando hacen falta: un mes que cabe en cinco no deja
    // una fila vacía al final.
    if (!semana.some((c) => c.delMes) && semanas.length > 4) {
      semanas.pop();
      break;
    }
  }
  return semanas;
}

window.AgendaDiligencias = {
  CORTE_MEDICION: AG_CORTE_MEDICION,
  hoyIso: agHoyIso,
  sumarDias: agSumarDias,
  diasHasta: agDiasHasta,
  hora: agHora,
  minutos: agMinutos,
  seMide: agSeMide,
  recordatorio: agRecordatorio,
  RECORDATORIO_TEXTO: AG_RECORDATORIO_TEXTO,
  fila: agFila,
  agendadas: agAgendadas,
  clasificar: agClasificar,
  porDia: agPorDia,
  rejillaMes: agRejillaMes,
};

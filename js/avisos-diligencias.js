// Aviso de diligencias de descargos al entrar a la app.
//
// POR QUE EXISTE
// La agenda vive en su propia pantalla, pero hay que acordarse de entrar, y
// una diligencia tiene hora: no sirve enterarse a las once de que había una
// citada a las siete y media. El 13 de diciembre de 2026 había siete
// diligencias citadas para la semana siguiente -- dos el lunes a las 8:00 y
// 9:00, cinco el miércoles desde las 7:30 -- y nada en la app las anunciaba.
//
// A QUIEN LE SALE
// A quien tenga permiso sobre el módulo de procesos disciplinarios, que hoy
// es quien dirige las diligencias. No se nombra a nadie en el código ni se
// pregunta por un cargo: la propia RLS resuelve quién ve esto -- a quien no
// tiene permiso la consulta le devuelve cero filas y la franja no se levanta.
// Así sigue siendo correcto el día que cambie la persona del puesto.
//
// QUE AVISA Y QUE NO
//   - Lo de HOY, con la hora de cada una. Aunque ya haya pasado la hora: que
//     la cita fuera a las 7:30 no quiere decir que se haya atendido.
//   - Lo de MAÑANA, para poder preparar el expediente y confirmar.
//   - Las citas PASADAS sin asistencia registrada, que son las que tienen el
//     proceso trancado.
// Lo que es de pasado mañana en adelante NO levanta la franja: se queda en
// la agenda. Si avisara de todo, la franja estaría puesta siempre y en dos
// semanas nadie la vería -- que es la forma más segura de perder la de
// mañana a las 7:30.
//
// SE PUEDE CERRAR, PERO VUELVE MAÑANA
// La marca de cerrado lleva la fecha del día. Se cierra para poder trabajar
// hoy, no para silenciarla.
//
// Nunca rompe el arranque: se traga sus propios errores.

function avDiligEsc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

// Solo el nombre y el apellido: la franja es una línea, no un listado, y el
// nombre completo de cinco personas no cabe.
function avDiligNombreCorto(nombre) {
  const partes = String(nombre || '').trim().split(/\s+/).filter(Boolean);
  if (!partes.length) return 'sin nombre';
  return partes.slice(0, 2).join(' ');
}

// Separada del DOM a propósito, para poder probar la regla sin navegador.
// Devuelve null cuando no hay nada que anunciar.
function avDiligDecidir(procesos, hoyIso) {
  const A = window.AgendaDiligencias;
  const hoy = hoyIso || A.hoyIso();
  const g = A.clasificar(procesos, hoy);

  if (!g.hoy.length && !g.manana.length && !g.sinResolver.length) return null;

  const partes = [];
  if (g.hoy.length) {
    partes.push(g.hoy.length === 1
      ? '1 diligencia de descargos hoy'
      : `${g.hoy.length} diligencias de descargos hoy`);
  }
  if (g.manana.length) {
    partes.push(g.manana.length === 1
      ? '1 mañana'
      : `${g.manana.length} mañana`);
  }

  // El detalle es la lista de horas: es lo único que de verdad cambia lo que
  // hay que hacer en el día. Primero hoy; mañana solo si hoy no hay nada,
  // porque una franja con dos listas de horas ya no se lee de un vistazo.
  const conHora = g.hoy.length ? g.hoy : g.manana;
  const cuando = g.hoy.length ? 'Hoy' : 'Mañana';
  const detalle = conHora.length
    ? `${cuando}: ${conHora.map((f) => {
      const h = A.hora(f.hora);
      return `${h ? `${h} ` : ''}${avDiligNombreCorto(f.nombre)}`;
    }).join(' · ')}.`
    : '';

  let trancadas = '';
  if (g.sinResolver.length) {
    const n = g.sinResolver.length;
    const vieja = g.sinResolver[0];
    const dias = Math.abs(A.diasHasta(hoy, vieja.fecha) || 0);
    trancadas = n === 1
      ? `Hay 1 cita pasada sin registrar la asistencia, de hace ${dias} día${dias === 1 ? '' : 's'}.`
      : `Hay ${n} citas pasadas sin registrar la asistencia; la más vieja, de hace ${dias} día${dias === 1 ? '' : 's'}.`;
  }

  return {
    // Cuando no hay nada hoy ni mañana pero sí citas trancadas, el titular
    // es eso: la franja no puede decir "0 diligencias hoy".
    titulo: partes.length
      ? `${partes.join(' y ')}.`
      : 'Hay diligencias de descargos sin resolver.',
    detalle,
    trancadas,
    total: g.hoy.length + g.manana.length + g.sinResolver.length,
  };
}

function avDiligClaveHoy() {
  return `kardex_aviso_diligencias_${window.AgendaDiligencias.hoyIso()}`;
}

function avDiligCerradoHoy() {
  try { return localStorage.getItem(avDiligClaveHoy()) === '1'; } catch { return false; }
}

function avDiligMarcarCerrado() {
  try { localStorage.setItem(avDiligClaveHoy(), '1'); } catch { /* sin almacenamiento */ }
}

function avDiligPintar(aviso) {
  const caja = document.getElementById('aviso-diligencias');
  if (!caja) return;

  caja.innerHTML = `
    <div class="aviso-contratos-icono" aria-hidden="true">
      <svg viewBox="0 0 20 20" fill="none"><rect x="3" y="4.5" width="14" height="13" rx="1.6" stroke="currentColor" stroke-width="1.5"/><path d="M3 8h14M7 2.5v4M13 2.5v4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M10 11v2.6l1.8 1.1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </div>
    <div class="aviso-contratos-texto">
      <strong>${avDiligEsc(aviso.titulo)}</strong>
      ${aviso.detalle ? `<span>${avDiligEsc(aviso.detalle)}</span>` : ''}
      ${aviso.trancadas ? `<span>${avDiligEsc(aviso.trancadas)}</span>` : ''}
    </div>
    <div class="aviso-contratos-acciones">
      <button type="button" id="aviso-diligencias-ir">Ver la agenda</button>
      <button type="button" class="btn-secondary" id="aviso-diligencias-cerrar">Cerrar por hoy</button>
    </div>`;
  caja.classList.remove('hidden');
  caja.setAttribute('role', 'alert');

  // Sin guard `if (window.Router)`: eso es falso SIEMPRE (Router es un
  // `const`, no una propiedad de window) y el botón se quedaría en esconder
  // la franja -- clic, desaparece, la pantalla no se mueve. js/router.js se
  // carga antes que este archivo.
  document.getElementById('aviso-diligencias-ir').addEventListener('click', () => {
    Router.navigate('agenda-diligencias');
    caja.classList.add('hidden');
  });
  document.getElementById('aviso-diligencias-cerrar').addEventListener('click', () => {
    caja.classList.add('hidden');
    avDiligMarcarCerrado();
  });
}

// Punto de entrada, lo llama js/app.js al final del arranque.
async function avDiligAvisarSiCorresponde() {
  try {
    if (avDiligCerradoHoy()) return;
    const hoy = window.AgendaDiligencias.hoyIso();
    // Hacia atrás se piden 120 días: es de donde salen las citas trancadas.
    // Más atrás que eso ya no es un pendiente de esta semana, es historia, y
    // la agenda la muestra completa.
    const desde = window.AgendaDiligencias.sumarDias(hoy, -120);
    const hasta = window.AgendaDiligencias.sumarDias(hoy, 1);
    const procesos = await DB.getAgendaDiligencias(desde, hasta);
    const aviso = avDiligDecidir(procesos, hoy);
    if (!aviso) return;
    avDiligPintar(aviso);
  } catch {
    // Sin permiso sobre el módulo, sin conexión, tabla sin aplicar: nada de
    // eso justifica romper el arranque de la app.
  }
}

window.avDiligDecidir = avDiligDecidir;
window.avDiligAvisarSiCorresponde = avDiligAvisarSiCorresponde;

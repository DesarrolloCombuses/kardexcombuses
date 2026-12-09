// Aviso de contratos al entrar a la app.
//
// POR QUE EXISTE
// El panel de Personal -> Alertas ya muestra los vencimientos de contrato,
// pero hay que acordarse de entrar. El 28 de noviembre de 2026 se encontraron
// cinco contratos a termino fijo con el limite del preaviso pasado -- dos de
// ellos vencian cuatro dias despues. Nadie habia entrado a mirar. Una pantalla
// que hay que ir a buscar no sirve para un plazo que, cuando se pasa, renueva
// el contrato solo.
//
// QUE AVISA Y QUE NO
// Solo lo que YA se vencio: preavisos sin entregar con el plazo cumplido y
// evaluaciones de contrato sin emitir con la fecha interna pasada. Lo que
// vence la semana entrante NO levanta la franja y se queda en el panel. Si
// avisara de todo, la franja estaria puesta siempre y en dos semanas nadie
// la veria -- que es la forma mas segura de volver a perder un preaviso.
//
// SE PUEDE CERRAR, PERO VUELVE MAÑANA
// La marca de cerrado lleva la fecha del dia. Un preaviso vencido no deja de
// estarlo porque alguien cerro un aviso, asi que al dia siguiente vuelve a
// salir. Se cierra para poder trabajar hoy, no para silenciarlo.
//
// Nunca rompe el arranque: se traga sus propios errores. Una cuenta sin
// permiso para ver contratos recibe un 42501 y no pasa nada.

function avContratosEsc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

// Separada del DOM a proposito, para poder probar la regla sin navegador.
// Devuelve null cuando no hay nada vencido.
function avContratosDecidir(contratos) {
  const activos = (contratos || []).filter((c) => c && c.activo !== false);

  const preaviso = activos.filter((c) => c.fecha_fin
    && !c.preaviso_entregado_en
    && Number.isFinite(Number(c.dias_para_preaviso))
    && Number(c.dias_para_preaviso) < 0);

  const evaluacion = activos.filter((c) => c.fecha_evaluacion_interna
    && !c.evaluacion_realizada_en
    && Number.isFinite(Number(c.dias_para_evaluacion))
    && Number(c.dias_para_evaluacion) < 0);

  if (!preaviso.length && !evaluacion.length) return null;

  const partes = [];
  if (preaviso.length) {
    partes.push(preaviso.length === 1
      ? '1 contrato con el plazo del preaviso vencido'
      : `${preaviso.length} contratos con el plazo del preaviso vencido`);
  }
  if (evaluacion.length) {
    partes.push(evaluacion.length === 1
      ? '1 evaluación de contrato sin emitir fuera de plazo'
      : `${evaluacion.length} evaluaciones de contrato sin emitir fuera de plazo`);
  }

  // El que vence primero manda el detalle: es el que de verdad apura.
  const todos = preaviso.concat(evaluacion)
    .filter((c) => c.fecha_fin)
    .sort((a, b) => String(a.fecha_fin).localeCompare(String(b.fecha_fin)));
  const primero = todos[0] || null;

  let detalle = '';
  if (primero) {
    const dias = Math.round(
      (new Date(primero.fecha_fin + 'T00:00:00') - new Date(new Date().toDateString()))
      / 86400000);
    if (dias < 0) {
      detalle = `El más urgente ya venció: ${primero.nombre}.`;
    } else if (dias === 0) {
      detalle = `El más urgente vence hoy: ${primero.nombre}.`;
    } else {
      detalle = `El más urgente vence en ${dias} día${dias === 1 ? '' : 's'}: ${primero.nombre}.`;
    }
  }

  return {
    titulo: partes.join(' y ') + '.',
    detalle,
    // Si el preaviso no se entrega a tiempo el contrato se prorroga solo:
    // esa consecuencia es la que hay que decir, no "hay alertas pendientes".
    consecuencia: preaviso.length
      ? 'Si no se entrega el preaviso, el contrato se prorroga solo por otro período igual.'
      : 'Pasado el límite del preaviso la evaluación ya no sirve para decidir la continuidad.',
    total: preaviso.length + evaluacion.length,
  };
}

function avContratosClaveHoy() {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `kardex_aviso_contratos_${d.getFullYear()}-${mm}-${dd}`;
}

function avContratosCerradoHoy() {
  try { return localStorage.getItem(avContratosClaveHoy()) === '1'; } catch { return false; }
}

function avContratosMarcarCerrado() {
  try { localStorage.setItem(avContratosClaveHoy(), '1'); } catch { /* sin almacenamiento */ }
}

function avContratosPintar(aviso) {
  const caja = document.getElementById('aviso-contratos');
  if (!caja) return;

  caja.innerHTML = `
    <div class="aviso-contratos-icono" aria-hidden="true">
      <svg viewBox="0 0 20 20" fill="none"><path d="M10 3.2l7 12.3H3l7-12.3z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M10 8v3.1M10 13.3v.1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>
    </div>
    <div class="aviso-contratos-texto">
      <strong>${avContratosEsc(aviso.titulo)}</strong>
      ${aviso.detalle ? `<span>${avContratosEsc(aviso.detalle)}</span>` : ''}
      <span>${avContratosEsc(aviso.consecuencia)}</span>
    </div>
    <div class="aviso-contratos-acciones">
      <button type="button" id="aviso-contratos-ir">Ver los contratos</button>
      <button type="button" class="btn-secondary" id="aviso-contratos-cerrar">Cerrar por hoy</button>
    </div>`;
  caja.classList.remove('hidden');
  caja.setAttribute('role', 'alert');

  document.getElementById('aviso-contratos-ir').addEventListener('click', () => {
    // Sin guard a propósito. Antes decía `if (window.Router)`, y eso era
    // falso SIEMPRE (ver el final de js/router.js), así que el botón se
    // quedaba en esconder la franja: clic, la alerta desaparece y la
    // pantalla no se mueve. Un guard cuyo camino de respaldo es "no hacer
    // nada, callado" esconde su propio defecto; js/router.js se carga
    // antes que este archivo, así que Router está.
    Router.navigate('personal-alertas');
    caja.classList.add('hidden');
  });
  document.getElementById('aviso-contratos-cerrar').addEventListener('click', () => {
    caja.classList.add('hidden');
    avContratosMarcarCerrado();
  });
}

// Punto de entrada, lo llama js/app.js al final del arranque.
async function avContratosAvisarSiCorresponde() {
  try {
    if (avContratosCerradoHoy()) return;
    const contratos = await DB.getAlertasContratos(30);
    const aviso = avContratosDecidir(contratos);
    if (!aviso) return;
    avContratosPintar(aviso);
  } catch {
    // Sin permiso para ver contratos, sin conexión, tabla sin aplicar: nada
    // de eso justifica romper el arranque de la app.
  }
}

window.avContratosDecidir = avContratosDecidir;
window.avContratosAvisarSiCorresponde = avContratosAvisarSiCorresponde;

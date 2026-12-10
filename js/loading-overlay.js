// Overlay de carga global: se muestra mientras se guarda/registra algo, en
// cualquier vista de la app (empleados, aspirantes, entrada, salida,
// facturas, perfil público...). Antes la única señal era un texto chico
// "Guardando…" dentro del formulario -- fácil de no ver, sobre todo en
// celular -- y con conexión lenta o inestable la persona no sabía si su
// clic había hecho algo o no.
//
// Uso: Loading.show('Guardando…') / Loading.hide(). Lleva un contador para
// que llamadas anidadas (ej. sube una foto y despues guarda el resto) no
// oculten el overlay antes de tiempo -- solo se oculta cuando el contador
// vuelve a cero. Para cambiar de etapa dentro de una misma operación está
// setMessage(), que NO abre un nivel nuevo.
//
// Ese contador es también el punto débil: un show() al que le falta su
// hide() no se nota al escribirlo, pero en pantalla deja el overlay encima
// de todo, sin botones y sin forma de cerrarlo -- la única salida es
// recargar la página, y quien lo sufre no sabe si lo que estaba haciendo
// alcanzó a quedar. Ya pasó una vez (al adjuntar pruebas a un proceso
// disciplinario). Por eso, cuando el overlay lleva un minuto sin que el
// mensaje cambie, ofrece una salida: no se cierra solo -- eso sería decir
// "listo" sin saberlo -- pero deja salir y avisa qué revisar.
(function () {
  // Un minuto es tiempo de sobra para cualquier paso normal: la subida de
  // archivos va de a uno y cambia el mensaje en cada uno, así que el reloj
  // se reinicia mientras haya avance de verdad.
  const ESPERA_RARA_MS = 60000;
  const REVISION_MS = 5000;

  let contador = 0;
  let overlayEl = null;
  let ultimoCambio = 0;
  let vigia = null;

  function escapeEl() {
    return document.getElementById('loading-overlay-escape');
  }

  function ocultarEscape() {
    const el = escapeEl();
    if (el) el.classList.add('hidden');
  }

  // Cada vez que el mensaje cambia hay avance: el reloj vuelve a cero y, si
  // la salida estaba a la vista, se guarda.
  function marcarAvance() {
    ultimoCambio = Date.now();
    ocultarEscape();
  }

  function pararVigia() {
    if (vigia) { clearInterval(vigia); vigia = null; }
  }

  function arrancarVigia() {
    if (vigia) return;
    vigia = setInterval(() => {
      if (!overlayEl || overlayEl.classList.contains('hidden')) return;
      if (Date.now() - ultimoCambio < ESPERA_RARA_MS) return;
      const el = escapeEl();
      if (el) el.classList.remove('hidden');
    }, REVISION_MS);
  }

  // Cierra pase lo que pase: el contador se pone en cero porque el problema
  // es justamente que no está cuadrado.
  function cerrarAlaFuerza() {
    contador = 0;
    pararVigia();
    ocultarEscape();
    if (overlayEl) overlayEl.classList.add('hidden');
  }

  function crearOverlay() {
    if (overlayEl) return overlayEl;
    overlayEl = document.createElement('div');
    overlayEl.id = 'loading-overlay';
    overlayEl.className = 'loading-overlay hidden';
    overlayEl.innerHTML = `
      <div class="loading-overlay-box">
        <span class="loading-spinner" aria-hidden="true"></span>
        <span class="loading-overlay-msg" id="loading-overlay-msg">Guardando…</span>
        <div class="loading-overlay-escape hidden" id="loading-overlay-escape">
          <p>Esto lleva más de un minuto sin avanzar. Puedes cerrarlo y seguir
          usando la página, pero antes de repetir la operación revisa si
          alcanzó a quedar registrada.</p>
          <button type="button" id="loading-overlay-cerrar">Cerrar y seguir</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlayEl);
    const btn = document.getElementById('loading-overlay-cerrar');
    if (btn) btn.addEventListener('click', cerrarAlaFuerza);
    return overlayEl;
  }

  window.Loading = {
    show(mensaje) {
      contador++;
      const el = crearOverlay();
      document.getElementById('loading-overlay-msg').textContent = mensaje || 'Guardando…';
      el.classList.remove('hidden');
      marcarAvance();
      arrancarVigia();
    },
    // Cambia el mensaje sin abrir un nivel nuevo -- para cuando una misma
    // operación pasa por varias etapas (ej. "Subiendo foto…" y después
    // "Guardando…") y ya se llamó show() una vez para toda la operación.
    setMessage(mensaje) {
      const msgEl = document.getElementById('loading-overlay-msg');
      if (!msgEl) return;
      msgEl.textContent = mensaje;
      marcarAvance();
    },
    hide() {
      contador = Math.max(0, contador - 1);
      if (contador === 0) {
        pararVigia();
        ocultarEscape();
        if (overlayEl) overlayEl.classList.add('hidden');
      }
    },
  };
})();

// Carrusel de las fotos de una actividad.
//
// Lo usan dos pantallas: Planes de mejora (ver, subir y quitar fotos de la
// actividad que prueba una acción) y el Tablero de Gerencia (solo verlas,
// dentro del indicador 5). Una foto grande sobre fondo oscuro -- las fotos
// vienen verticales y horizontales, y así ninguna se recorta --, flechas,
// la cuenta "3 de 7", miniaturas debajo y un botón para verla en grande.
// Se recorre también con las flechas del teclado y deslizando el dedo.
//
// Quitar es opcional: solo aparece si quien lo monta pasa onQuitar, y
// siempre pregunta antes, en el mismo carrusel y con el "No" seleccionado.
// La pregunta es por la foto que se está viendo: si se cambia de foto con
// la pregunta abierta, la pregunta se cierra.

function cfEscape(v) {
  return String(v === null || v === undefined ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const CF_ICONO = {
  ant: '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M12.5 4.5L7 10l5.5 5.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  sig: '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M7.5 4.5L13 10l-5.5 5.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  ampliar: '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M12 3.5h4.5V8M8 16.5H3.5V12M16.5 3.5L11 9M3.5 16.5L9 11" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  quitar: '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M4 6h12M8.5 6V4.5h3V6M6 6l.7 9.5a1 1 0 001 .9h4.6a1 1 0 001-.9L14 6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

const CarruselFotos = {
  // contenedor: el elemento donde se pinta (se reemplaza su contenido).
  // opciones:
  //   fotos       [{ id, url, descripcion }]
  //   titulo      nombre de la actividad, para el texto alternativo
  //   inicio      índice de la primera foto que se muestra
  //   onCambio    (indice) => void, cada vez que cambia la foto
  //   onQuitar    async (foto, indice) => void. Sin esto no hay botón de
  //               quitar. Si lanza un error, el carrusel lo muestra.
  //   avisoQuitar (foto, total) => texto con lo que pasa al quitarla
  // Devuelve { ir(i), actual(), destruir() }.
  montar(contenedor, opciones) {
    const fotos = (opciones && opciones.fotos) || [];
    const total = fotos.length;
    const titulo = (opciones && opciones.titulo) || 'la actividad';
    const onCambio = opciones && opciones.onCambio;
    const onQuitar = opciones && opciones.onQuitar;
    const avisoQuitar = opciones && opciones.avisoQuitar;
    if (!contenedor) return null;
    if (!total) {
      contenedor.innerHTML = '<p class="empty-note">Esta actividad todavía no tiene fotos.</p>';
      return null;
    }
    let i = Math.min(Math.max(Number(opciones.inicio) || 0, 0), total - 1);
    const varias = total > 1;
    const alt = (k) => (fotos[k].descripcion || `Foto ${k + 1} de ${total} de ${titulo}`);

    contenedor.innerHTML = `
      <div class="cf" tabindex="0" role="region" aria-roledescription="carrusel"
           aria-label="${cfEscape(`Fotos de ${titulo}`)}">
        <div class="cf-escena">
          <img class="cf-img" alt="" />
          ${varias ? `
          <button type="button" class="cf-flecha cf-ant" aria-label="Foto anterior">${CF_ICONO.ant}</button>
          <button type="button" class="cf-flecha cf-sig" aria-label="Foto siguiente">${CF_ICONO.sig}</button>` : ''}
          <span class="cf-contador" aria-live="polite"></span>
          <button type="button" class="cf-ampliar" aria-label="Ver en grande" title="Ver en grande">${CF_ICONO.ampliar}</button>
        </div>
        <p class="cf-pie hidden"></p>
        ${varias || onQuitar ? `
        <div class="cf-controles">
          ${varias ? `<div class="cf-miniaturas">${fotos.map((f, k) => `
            <button type="button" class="cf-mini" data-cf-ir="${k}" aria-label="Ver la foto ${k + 1} de ${total}">
              <img src="${cfEscape(f.url)}" alt="" loading="lazy" />
            </button>`).join('')}</div>` : ''}
          ${onQuitar ? `
          <div class="cf-barra">
            <button type="button" class="cf-quitar">${CF_ICONO.quitar}<span>Quitar esta foto</span></button>
            <div class="cf-confirma hidden" role="alertdialog" aria-label="Quitar la foto">
              <span class="cf-confirma-texto"></span>
              <span class="cf-confirma-botones">
                <button type="button" class="btn-secondary btn-sm cf-no">No, dejarla</button>
                <button type="button" class="btn-sm cf-si">Sí, quitarla</button>
              </span>
            </div>
            <p class="cf-msg hidden" role="alert"></p>
          </div>` : ''}
        </div>` : ''}
      </div>`;

    const raiz = contenedor.querySelector('.cf');
    const img = raiz.querySelector('.cf-img');
    const contador = raiz.querySelector('.cf-contador');
    const pie = raiz.querySelector('.cf-pie');
    const tira = raiz.querySelector('.cf-miniaturas');
    const barra = raiz.querySelector('.cf-barra');
    const confirma = barra ? barra.querySelector('.cf-confirma') : null;
    const btnQuitar = barra ? barra.querySelector('.cf-quitar') : null;
    const msg = barra ? barra.querySelector('.cf-msg') : null;
    const quieto = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let lightbox = null;

    // La barra de quitar va al lado de las miniaturas; cuando pregunta o
    // muestra un error pasa a su propio renglón, a lo ancho.
    const ajustarBarra = () => {
      if (!barra) return;
      barra.classList.toggle('abierta',
        !confirma.classList.contains('hidden') || !msg.classList.contains('hidden'));
    };
    const cerrarPregunta = () => {
      if (!confirma) return;
      confirma.classList.add('hidden');
      btnQuitar.classList.remove('hidden');
      ajustarBarra();
    };

    const pintar = (animar) => {
      img.src = fotos[i].url || '';
      img.alt = alt(i);
      contador.textContent = `${i + 1} de ${total}`;
      pie.textContent = fotos[i].descripcion || '';
      pie.classList.toggle('hidden', !fotos[i].descripcion);
      if (animar && !quieto) {
        img.classList.remove('cf-entra');
        void img.offsetWidth; // reinicia la animación
        img.classList.add('cf-entra');
      }
      if (tira) {
        tira.querySelectorAll('.cf-mini').forEach((b) => {
          const activa = Number(b.dataset.cfIr) === i;
          b.classList.toggle('activa', activa);
          if (activa) b.setAttribute('aria-current', 'true');
          else b.removeAttribute('aria-current');
        });
        // Se corre la tira a mano y no con scrollIntoView: ese también
        // movería el modal o la página hacia arriba o hacia abajo.
        const b = tira.querySelector(`.cf-mini[data-cf-ir="${i}"]`);
        if (b) {
          const meta = b.offsetLeft - (tira.clientWidth - b.offsetWidth) / 2;
          tira.scrollLeft = Math.max(0, meta);
        }
      }
      if (lightbox) {
        const li = lightbox.querySelector('img');
        li.src = img.src;
        li.alt = img.alt;
        lightbox.querySelector('.cf-lb-contador').textContent = `${i + 1} de ${total}`;
      }
    };

    const ir = (k) => {
      const nuevo = ((k % total) + total) % total;
      if (nuevo === i) return;
      i = nuevo;
      cerrarPregunta();
      if (msg) msg.classList.add('hidden');
      ajustarBarra();
      pintar(true);
      if (onCambio) onCambio(i);
    };

    // --- En grande: pegado al body, como el visor de Actividades ---------
    const alTeclaGrande = (ev) => {
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); cerrarGrande(); }
      else if (ev.key === 'ArrowLeft' && varias) { ev.preventDefault(); ir(i - 1); }
      else if (ev.key === 'ArrowRight' && varias) { ev.preventDefault(); ir(i + 1); }
    };
    const cerrarGrande = () => {
      if (!lightbox) return;
      lightbox.remove();
      lightbox = null;
      document.removeEventListener('keydown', alTeclaGrande, true);
      raiz.focus({ preventScroll: true });
    };
    const abrirGrande = () => {
      cerrarGrande();
      lightbox = document.createElement('div');
      lightbox.className = 'ac-lightbox cf-lb';
      lightbox.innerHTML = `<img alt="" />
        <span class="cf-contador cf-lb-contador"></span>
        ${varias ? `
        <button type="button" class="cf-flecha cf-ant" aria-label="Foto anterior">${CF_ICONO.ant}</button>
        <button type="button" class="cf-flecha cf-sig" aria-label="Foto siguiente">${CF_ICONO.sig}</button>` : ''}
        <button type="button" class="ac-lightbox-cerrar" aria-label="Cerrar">×</button>`;
      lightbox.addEventListener('click', (ev) => {
        if (ev.target.closest('.cf-ant')) { ir(i - 1); return; }
        if (ev.target.closest('.cf-sig')) { ir(i + 1); return; }
        if (ev.target.tagName === 'IMG') return;
        cerrarGrande();
      });
      document.addEventListener('keydown', alTeclaGrande, true);
      document.body.appendChild(lightbox);
      pintar(false);
    };

    // --- Eventos del carrusel --------------------------------------------
    raiz.addEventListener('click', (ev) => {
      if (ev.target.closest('.cf-ant')) { ir(i - 1); return; }
      if (ev.target.closest('.cf-sig')) { ir(i + 1); return; }
      if (ev.target.closest('.cf-ampliar') || ev.target === img) { abrirGrande(); return; }
      const mini = ev.target.closest('[data-cf-ir]');
      if (mini) { ir(Number(mini.dataset.cfIr)); return; }
    });
    raiz.addEventListener('keydown', (ev) => {
      if (ev.target.closest('.cf-barra')) return; // los botones de quitar usan sus teclas
      if (ev.key === 'ArrowLeft' && varias) { ev.preventDefault(); ir(i - 1); }
      if (ev.key === 'ArrowRight' && varias) { ev.preventDefault(); ir(i + 1); }
    });

    // Deslizar con el dedo. touch-action: pan-y (en el CSS) deja el
    // desplazamiento vertical al navegador y el horizontal a esto.
    const escena = raiz.querySelector('.cf-escena');
    let x0 = null;
    let y0 = null;
    escena.addEventListener('pointerdown', (ev) => {
      if (ev.pointerType === 'mouse') return;
      x0 = ev.clientX;
      y0 = ev.clientY;
    });
    escena.addEventListener('pointerup', (ev) => {
      if (x0 === null) return;
      const dx = ev.clientX - x0;
      const dy = ev.clientY - y0;
      x0 = null;
      if (varias && Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) ir(i + (dx < 0 ? 1 : -1));
    });
    escena.addEventListener('pointercancel', () => { x0 = null; });

    // --- Quitar ------------------------------------------------------------
    if (barra) {
      const texto = barra.querySelector('.cf-confirma-texto');
      const no = barra.querySelector('.cf-no');
      const si = barra.querySelector('.cf-si');
      btnQuitar.addEventListener('click', () => {
        const extra = avisoQuitar ? avisoQuitar(fotos[i], total) : '';
        texto.innerHTML = `<strong>¿Quitar la foto ${i + 1} de ${total}?</strong> `
          + 'Deja de verse aquí y en el módulo Actividades.'
          + (extra ? ` ${cfEscape(extra)}` : '');
        msg.classList.add('hidden');
        btnQuitar.classList.add('hidden');
        confirma.classList.remove('hidden');
        ajustarBarra();
        no.focus();
      });
      no.addEventListener('click', () => {
        cerrarPregunta();
        btnQuitar.focus();
      });
      confirma.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); cerrarPregunta(); btnQuitar.focus(); }
      });
      si.addEventListener('click', async () => {
        const foto = fotos[i];
        const indice = i;
        si.disabled = true;
        no.disabled = true;
        si.textContent = 'Quitando…';
        let error = null;
        try {
          await onQuitar(foto, indice);
        } catch (err) {
          error = String((err && err.message) || err || '') || 'No se pudo quitar la foto.';
        }
        // Si salió bien, lo normal es que quien llamó ya haya vuelto a pintar
        // el carrusel y estos botones ya no existan. Si siguen, se dejan como
        // estaban y, si falló, se dice por qué.
        if (!raiz.isConnected) return;
        si.disabled = false;
        no.disabled = false;
        si.textContent = 'Sí, quitarla';
        cerrarPregunta();
        if (error) {
          msg.textContent = error;
          msg.classList.remove('hidden');
          ajustarBarra();
        }
      });
    }

    pintar(false);
    return {
      ir,
      actual: () => i,
      destruir: () => cerrarGrande(),
    };
  },
};

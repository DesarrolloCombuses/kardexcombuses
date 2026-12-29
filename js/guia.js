// Recorrido guiado ("Ver cómo funciona"): un recuadro resalta una parte real
// de la pantalla y una burbuja explica qué se puede hacer ahí; el recuadro
// se va moviendo de una parte a la siguiente. Mientras dura, la pantalla de
// atrás no recibe clics ni teclas: la guía enseña, no hace nada, y nada de
// lo que abre se guarda. La usa Parque automotor
// (js/views/parque-automotor.js), pero no sabe nada de ese módulo: sirve
// igual para cualquier otro.
//
//   Guia.iniciar({ id, pasos, alSalir })
//   paso = { el: () => Element|null, titulo, html, antes: async () => {} }
//
// `antes` deja la pantalla como la necesita el paso (abrir una ficha, un
// formulario) y tiene que poder correr dos veces: con «Anterior» se vuelve a
// correr. `el` se busca DESPUÉS de `antes`. Si no está o no se ve, el paso
// sale en el centro sin resaltar nada, en vez de señalar un hueco.
// `html` lo escribe el módulo (no viene de la base): lo que lleve datos
// tiene que ir ya escapado.
//
// Guia.vista(id) / Guia.marcarVista(id): si esta cuenta ya terminó o saltó
// la guía en este navegador. Va en localStorage, por correo: en otro
// navegador sale una vez más, que es preferible a guardar esto en la base.
const Guia = {
  _g: null,

  _clave(id) {
    return `kardex-guia:${id}:${String(window.APP_EMAIL || '').toLowerCase()}`;
  },

  vista(id) {
    try { return localStorage.getItem(this._clave(id)) === '1'; } catch { return false; }
  },

  marcarVista(id) {
    try { localStorage.setItem(this._clave(id), '1'); } catch { /* sin almacenamiento */ }
  },

  activa() {
    return !!this._g;
  },

  // Cierra sin marcarla como vista (por ejemplo, si el módulo se va).
  cerrar() {
    this._cerrar(false);
  },

  iniciar({ id, pasos, alSalir = null }) {
    if (this._g) this._cerrar(false);
    const lista = (pasos || []).filter(Boolean);
    if (!lista.length) return;

    const raiz = document.createElement('div');
    raiz.className = 'guia guia--centro';
    raiz.innerHTML = `
      <div class="guia-bloqueo"></div>
      <div class="guia-foco"></div>
      <section class="guia-burbuja" role="dialog" aria-modal="true" aria-labelledby="guia-titulo" aria-describedby="guia-texto">
        <div class="guia-avance" aria-hidden="true"><span></span></div>
        <div class="guia-paso" aria-live="polite"></div>
        <h3 class="guia-titulo" id="guia-titulo"></h3>
        <div class="guia-texto" id="guia-texto"></div>
        <div class="guia-acciones">
          <button type="button" class="btn-link guia-saltar">Saltar la guía</button>
          <span class="guia-espacio"></span>
          <button type="button" class="btn-secondary guia-anterior">Anterior</button>
          <button type="button" class="guia-siguiente">Siguiente</button>
        </div>
      </section>`;
    document.body.append(raiz);

    const g = {
      id, pasos: lista, alSalir, raiz, i: -1, el: null, turno: 0,
      foco: raiz.querySelector('.guia-foco'),
      burbuja: raiz.querySelector('.guia-burbuja'),
      volverA: document.activeElement,
    };
    this._g = g;

    raiz.querySelector('.guia-saltar').addEventListener('click', () => this._cerrar(true));
    raiz.querySelector('.guia-anterior').addEventListener('click', () => this._ir(g.i - 1));
    raiz.querySelector('.guia-siguiente').addEventListener('click', () => this._siguiente());

    // En captura y antes que nadie: la pantalla de atrás no se entera de
    // ninguna tecla mientras la guía está abierta (ni Escape, que cerraría
    // el modal de atrás en vez de la guía).
    g.onTecla = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this._cerrar(true); return; }
      const enBurbuja = g.burbuja.contains(e.target);
      if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); this._siguiente(); return; }
      if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); this._ir(g.i - 1); return; }
      if (e.key === 'Tab') {
        const botones = [...g.burbuja.querySelectorAll('button')].filter((b) => !b.hidden);
        if (!botones.length) return;
        const pos = botones.indexOf(document.activeElement);
        const sig = e.shiftKey
          ? (pos <= 0 ? botones.length - 1 : pos - 1)
          : (pos === -1 || pos === botones.length - 1 ? 0 : pos + 1);
        e.preventDefault();
        botones[sig].focus();
        return;
      }
      if (!enBurbuja) { e.preventDefault(); e.stopPropagation(); }
    };
    g.onMover = () => this._ubicar();
    g.onRuta = () => this._cerrar(false);
    document.addEventListener('keydown', g.onTecla, true);
    window.addEventListener('resize', g.onMover);
    window.addEventListener('scroll', g.onMover, true);
    window.addEventListener('hashchange', g.onRuta);

    this._ir(0);
  },

  _siguiente() {
    const g = this._g;
    if (!g) return;
    if (g.i >= g.pasos.length - 1) this._cerrar(true);
    else this._ir(g.i + 1);
  },

  async _ir(n) {
    const g = this._g;
    if (!g || n < 0 || n >= g.pasos.length) return;
    const turno = ++g.turno;
    const paso = g.pasos[n];
    g.i = n;
    try {
      if (paso.antes) await paso.antes();
    } catch (err) {
      console.warn('guia: no se pudo preparar el paso', n + 1, err);
    }
    // Mientras se preparaba, se pudo cerrar la guía o pasar a otro paso.
    if (this._g !== g || turno !== g.turno) return;

    let el = null;
    try { el = paso.el ? paso.el() : null; } catch { el = null; }
    g.el = el && this._seVe(el) ? el : null;
    if (g.el) {
      const alto = g.el.getBoundingClientRect().height;
      g.el.scrollIntoView({ block: alto > window.innerHeight * 0.6 ? 'start' : 'center', inline: 'nearest' });
    }

    const total = g.pasos.length;
    g.raiz.querySelector('.guia-paso').textContent = `Paso ${n + 1} de ${total}`;
    g.raiz.querySelector('.guia-titulo').textContent = paso.titulo || '';
    g.raiz.querySelector('.guia-texto').innerHTML = paso.html || '';
    g.raiz.querySelector('.guia-avance span').style.width = `${Math.round(((n + 1) / total) * 100)}%`;
    g.raiz.querySelector('.guia-anterior').hidden = n === 0;
    const sig = g.raiz.querySelector('.guia-siguiente');
    sig.textContent = n === total - 1 ? 'Entendido' : 'Siguiente';
    g.burbuja.scrollTop = 0;

    // Dos cuadros: el primero aplica el scroll, el segundo ya mide bien. Con
    // tope de tiempo: en una pestana de fondo los cuadros no llegan nunca.
    await new Promise((r) => {
      let listo = false;
      const fin = () => { if (!listo) { listo = true; r(); } };
      requestAnimationFrame(() => requestAnimationFrame(fin));
      setTimeout(fin, 80);
    });
    if (this._g !== g || turno !== g.turno) return;
    this._ubicar();
    sig.focus({ preventScroll: true });
  },

  _seVe(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  },

  // Pone el recuadro sobre lo resaltado y la burbuja donde no lo tape:
  // debajo, si no arriba, si no al lado, y si no hay campo, en la esquina.
  // En el celular la burbuja va de lado a lado: abajo si lo resaltado
  // empieza en la mitad de arriba (para que se vea su comienzo, aunque sea
  // largo), arriba si empieza más abajo.
  _ubicar() {
    const g = this._g;
    if (!g) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const m = 12;
    const sep = 12;

    let r = null;
    if (g.el && g.el.isConnected) {
      const x = g.el.getBoundingClientRect();
      const pad = 6;
      const top = Math.max(4, x.top - pad);
      const left = Math.max(4, x.left - pad);
      const bottom = Math.min(vh - 4, x.bottom + pad);
      const right = Math.min(vw - 4, x.right + pad);
      if (bottom - top > 4 && right - left > 4) r = { top, left, width: right - left, height: bottom - top, inicio: x.top };
    }

    const foco = g.foco.style;
    if (r) {
      g.raiz.classList.remove('guia--centro');
      foco.top = `${r.top}px`; foco.left = `${r.left}px`;
      foco.width = `${r.width}px`; foco.height = `${r.height}px`;
    } else {
      g.raiz.classList.add('guia--centro');
      foco.top = `${vh / 2}px`; foco.left = `${vw / 2}px`;
      foco.width = '0px'; foco.height = '0px';
    }

    const b = g.burbuja;
    const bw = b.offsetWidth;
    const bh = b.offsetHeight;
    let top;
    let left;
    if (!r) {
      top = (vh - bh) / 2;
      left = (vw - bw) / 2;
    } else if (vw < 640) {
      left = (vw - bw) / 2;
      top = r.inicio < vh / 2 ? vh - bh - m : m;
    } else {
      const abajo = vh - (r.top + r.height) - m;
      const arriba = r.top - m;
      left = r.left;
      if (abajo >= bh + sep) top = r.top + r.height + sep;
      else if (arriba >= bh + sep) top = r.top - bh - sep;
      else {
        const der = vw - (r.left + r.width) - m;
        const izq = r.left - m;
        top = r.top;
        if (der >= bw + sep) left = r.left + r.width + sep;
        else if (izq >= bw + sep) left = r.left - bw - sep;
        else { left = vw - bw - m; top = vh - bh - m; }
      }
    }
    left = Math.min(Math.max(m, left), Math.max(m, vw - bw - m));
    top = Math.min(Math.max(m, top), Math.max(m, vh - bh - m));
    b.style.top = `${Math.round(top)}px`;
    b.style.left = `${Math.round(left)}px`;
  },

  _cerrar(marcar) {
    const g = this._g;
    if (!g) return;
    this._g = null;
    document.removeEventListener('keydown', g.onTecla, true);
    window.removeEventListener('resize', g.onMover);
    window.removeEventListener('scroll', g.onMover, true);
    window.removeEventListener('hashchange', g.onRuta);
    g.raiz.remove();
    if (marcar) this.marcarVista(g.id);
    try {
      if (g.alSalir) g.alSalir();
    } catch (err) {
      console.warn('guia: al cerrar', err);
    }
    if (g.volverA && g.volverA.isConnected && typeof g.volverA.focus === 'function') {
      g.volverA.focus({ preventScroll: true });
    }
  },
};

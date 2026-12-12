// Manual de uso del ERP, con el video de cada tema.
//
// El manual es escrito y el video es un añadido: se busca leyendo, no
// rebobinando. Por eso el video nunca reemplaza el texto de un tema — se
// cuelga debajo del texto que ya está.
//
// Por qué el video NO se embebe de entrada
//
// Hay 40 y pico de temas. Si cada uno trajera su iframe de YouTube al
// abrir la Ayuda, serían 40 peticiones a Google, el módulo tardaría en
// pintar y cada visita quedaría registrada allá aunque nadie le diera
// play. Así que de entrada se muestra un botón, y el reproductor aparece
// cuando alguien lo pide.
//
// Por qué solo embebo tres sitios
//
// YouTube, Vimeo y Google Drive. Para esos tres extraigo el id del video
// y armo yo la dirección del reproductor, así que lo que se mete en el
// iframe no es la dirección que alguien pegó. Cualquier otra dirección se
// abre en una pestaña nueva, fuera del ERP: embeber una página cualquiera
// es prestarle la pantalla del sistema a un tercero.
//
// Quién puede pegar el link: solo un administrador, y lo decide el
// servidor (kardex_ayuda_video_guardar). Aquí solo se esconde el botón.
Router.register('ayuda', {
  title: 'Ayuda',

  async onEnter() {
    if (!this._bound) {
      document.querySelectorAll('#ayuda-quicklinks a').forEach((a) => {
        a.addEventListener('click', (e) => {
          e.preventDefault();
          document.getElementById(a.dataset.jump)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      });
      this._bound = true;
    }
    await this._cargarVideos();
  },

  _esAdmin() {
    return window.APP_ROLE === 'admin';
  },

  _esc(v) {
    return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  },

  // Devuelve la dirección del reproductor solo para los tres sitios
  // conocidos, armada a partir del id -- nunca la dirección pegada.
  _embed(url) {
    let u;
    try { u = new URL(url); } catch { return null; }
    if (u.protocol !== 'https:') return null;
    const host = u.hostname.replace(/^www\./, '');

    if (host === 'youtu.be') {
      const id = u.pathname.slice(1).split('/')[0];
      return /^[\w-]{6,20}$/.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : null;
    }
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtube-nocookie.com') {
      let id = u.searchParams.get('v') || '';
      if (!id) {
        const m = u.pathname.match(/^\/(?:embed|shorts|live|v)\/([\w-]{6,20})/);
        if (m) id = m[1];
      }
      return /^[\w-]{6,20}$/.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : null;
    }
    if (host === 'vimeo.com' || host === 'player.vimeo.com') {
      const m = u.pathname.match(/(\d{6,12})/);
      return m ? `https://player.vimeo.com/video/${m[1]}` : null;
    }
    if (host === 'drive.google.com') {
      const m = u.pathname.match(/\/file\/d\/([\w-]{10,60})/) || [];
      const id = m[1] || u.searchParams.get('id') || '';
      return /^[\w-]{10,60}$/.test(id) ? `https://drive.google.com/file/d/${id}/preview` : null;
    }
    return null;
  },

  async _cargarVideos() {
    let videos = [];
    try {
      videos = await DB.getAyudaVideos();
    } catch {
      // Que no se caiga el manual por no poder leer los videos: el texto
      // sirve igual sin ellos.
      videos = null;
    }
    this._videos = {};
    (videos || []).forEach((v) => { this._videos[v.tema] = v; });
    this._pintar(videos === null);
  },

  _pintar(falloLectura) {
    const bloques = document.querySelectorAll('[data-view="ayuda"] .help-block[id^="ayuda-"]');
    bloques.forEach((bloque) => {
      bloque.querySelector('.help-video')?.remove();
      const tema = bloque.id;
      const v = this._videos[tema];
      const admin = this._esAdmin();
      if (!v && !admin) return;
      if (falloLectura && !admin) return;

      const caja = document.createElement('div');
      caja.className = 'help-video';
      caja.dataset.tema = tema;
      caja.innerHTML = v ? this._conVideoHtml(tema, v, admin) : this._sinVideoHtml(tema);
      bloque.appendChild(caja);
    });

    if (!this._bindCaja) {
      document.querySelector('[data-view="ayuda"]')?.addEventListener('click', (e) => {
        const ver = e.target.closest('[data-video-ver]');
        if (ver) return this._reproducir(ver);
        const pegar = e.target.closest('[data-video-pegar]');
        if (pegar) return this._modalPegar(pegar.dataset.videoPegar);
        const quitar = e.target.closest('[data-video-quitar]');
        if (quitar) return this._quitar(quitar.dataset.videoQuitar);
      });
      this._bindCaja = true;
    }
  },

  _tituloTema(tema) {
    const h = document.getElementById(tema)?.querySelector('h2');
    return (h?.textContent || tema).trim();
  },

  _conVideoHtml(tema, v, admin) {
    const emb = this._embed(v.url);
    const dur = v.minutos ? ` (${String(v.minutos).replace('.0', '')} min)` : '';
    const nombre = v.titulo ? this._esc(v.titulo) : 'Ver el video';
    const accion = emb
      ? `<button type="button" class="btn-secondary" data-video-ver="${this._esc(emb)}">▶ ${nombre}${dur}</button>`
      : `<a class="btn-secondary" href="${this._esc(v.url)}" target="_blank" rel="noopener noreferrer">▶ ${nombre}${dur} — se abre en otra pestaña</a>`;
    const admins = admin ? `
      <div class="help-video-admin">
        <button type="button" class="btn-link" data-video-pegar="${this._esc(tema)}">Cambiar el link</button>
        <button type="button" class="btn-link" data-video-quitar="${this._esc(tema)}">Quitar</button>
      </div>` : '';
    return `<div class="help-video-marco">${accion}</div>${admins}`;
  },

  _sinVideoHtml(tema) {
    return `
      <div class="help-video-vacio">
        <span>Este tema todavía no tiene video.</span>
        <button type="button" class="btn-link" data-video-pegar="${this._esc(tema)}">Pegar el link</button>
      </div>`;
  },

  _reproducir(boton) {
    const marco = boton.closest('.help-video-marco');
    if (!marco) return;
    const src = boton.dataset.videoVer;
    const iframe = document.createElement('iframe');
    iframe.className = 'help-video-player';
    iframe.src = src;
    iframe.setAttribute('loading', 'lazy');
    iframe.setAttribute('referrerpolicy', 'no-referrer');
    iframe.setAttribute('allow', 'accelerometer; encrypted-media; picture-in-picture; fullscreen');
    iframe.setAttribute('allowfullscreen', '');
    iframe.setAttribute('title', 'Video del manual');
    marco.innerHTML = '';
    marco.appendChild(iframe);
  },

  _modalPegar(tema) {
    const v = this._videos[tema] || {};
    document.getElementById('modal-body').innerHTML = `
      <div class="modal-header">
        <span class="modal-header-fecha">Video del manual</span>
        <h3 style="margin:0.3rem 0 0">${this._esc(this._tituloTema(tema))}</h3>
      </div>
      <div class="modal-section">
        <p class="prose-p">Sube el video a YouTube (en <strong>No listado</strong>, que no sale en búsquedas pero se abre con el link) o a Google Drive, y pega aquí la dirección. De YouTube, Vimeo y Drive el video se ve dentro del ERP; cualquier otra dirección se abre en una pestaña nueva.</p>
        <form id="ayuda-video-form" class="form">
          <label>Link del video<input type="url" id="ayuda-video-url" value="${this._esc(v.url || '')}" placeholder="https://www.youtube.com/watch?v=..." required /></label>
          <div class="fieldset-grid">
            <label>Cómo se llama (opcional)<input type="text" id="ayuda-video-titulo" value="${this._esc(v.titulo || '')}" placeholder="Ej: Registrar una entrada paso a paso" /></label>
            <label>Cuánto dura, en minutos (opcional)<input type="number" id="ayuda-video-minutos" value="${v.minutos ?? ''}" min="0.1" max="180" step="0.1" placeholder="Ej: 2.5" /></label>
          </div>
          <button type="submit">Guardar el link</button>
          <p id="ayuda-video-msg" class="form-msg"></p>
        </form>
      </div>`;
    document.getElementById('modal-backdrop').classList.remove('hidden');

    document.getElementById('ayuda-video-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const msg = document.getElementById('ayuda-video-msg');
      const url = document.getElementById('ayuda-video-url').value.trim();
      if (!/^https:\/\//i.test(url)) {
        msg.textContent = 'El link tiene que empezar por https://';
        msg.className = 'form-msg error';
        return;
      }
      msg.textContent = 'Guardando…';
      msg.className = 'form-msg';
      try {
        await DB.guardarAyudaVideo(
          tema,
          url,
          document.getElementById('ayuda-video-titulo').value.trim(),
          document.getElementById('ayuda-video-minutos').value
        );
      } catch (err) {
        msg.textContent = err?.code === '42501'
          ? 'Solo un administrador del ERP puede pegar el link de un video.'
          : 'No se pudo guardar: ' + (err?.message || 'error desconocido');
        msg.className = 'form-msg error';
        return;
      }
      document.getElementById('modal-backdrop').classList.add('hidden');
      await this._cargarVideos();
      document.getElementById(tema)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  },

  async _quitar(tema) {
    if (!confirm(`¿Quitar el video de «${this._tituloTema(tema)}»?\n\nSe quita el link del manual. El video sigue donde esté subido — esto no lo borra de YouTube ni de Drive.`)) return;
    try {
      await DB.borrarAyudaVideo(tema);
    } catch (err) {
      alert(err?.code === '42501'
        ? 'Solo un administrador del ERP puede quitar el link de un video.'
        : 'No se pudo quitar: ' + (err?.message || 'error desconocido'));
      return;
    }
    await this._cargarVideos();
  },
});

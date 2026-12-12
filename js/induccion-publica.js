// Link público para firmar la asistencia a la inducción. Lo abre cada
// asistente desde su celular, sin usuario ni contraseña.
//
// A diferencia de la entrevista de retiro, acá el token NO identifica a la
// persona: identifica a la SESIÓN, porque el mismo link se le manda a todo el
// grupo que acaba de entrar (ver el encabezado de
// sql/induccion_sesion_2026-12-12.sql). Por eso hay un primer paso en el que
// cada quien dice su cédula.
//
// Nada de lo que se comprueba acá es la seguridad: el servidor vuelve a
// validar token, convocatoria y doble firma. Lo de este archivo es para que
// la persona entienda qué pasó, no para dejar pasar o no.

const InduccionPublica = {
  _token: null,
  _cedula: null,
  _firma: null,
  _enviando: false,

  async iniciar() {
    document.getElementById('in-year').textContent = new Date().getFullYear();
    this._token = new URLSearchParams(window.location.search).get('t');

    if (!this._token) {
      return this._aviso('Link incompleto',
        'Este link no trae el código de la sesión. Pídele a Gestión Humana que te lo reenvíe completo.');
    }

    let info;
    try {
      info = await DB.induccionPublicaObtener(this._token);
    } catch (err) {
      return this._aviso('No pudimos abrir el formulario',
        'Revisa tu conexión e intenta de nuevo. Si sigue igual, avísale a Gestión Humana. (' + err.message + ')');
    }

    if (!info || !info.ok) {
      if (info && info.motivo === 'cerrada') {
        return this._aviso('Esta lista ya se cerró',
          'La asistencia de esta inducción ya quedó registrada y el formulario no recibe más firmas. '
          + 'Si no alcanzaste a firmar, avísale a Gestión Humana.');
      }
      if (info && info.motivo === 'vencida') {
        return this._aviso('Este link ya venció',
          'Los links de asistencia duran 15 días. Pídele a Gestión Humana que te envíe uno nuevo.');
      }
      return this._aviso('Este link no es válido',
        'Puede estar mal copiado. Revisa que lo hayas pegado completo, o pídele a Gestión Humana que te lo reenvíe.');
    }

    this._pintarSesion(info);
    this._mostrar('in-paso-cedula');

    document.getElementById('in-form-cedula').addEventListener('submit', (e) => {
      e.preventDefault();
      this._identificar();
    });
    document.getElementById('in-form-firma').addEventListener('submit', (e) => {
      e.preventDefault();
      this._firmar();
    });
    document.getElementById('in-no-soy').addEventListener('click', () => {
      this._cedula = null;
      document.getElementById('in-cedula').value = '';
      this._mostrar('in-paso-cedula');
    });
    document.getElementById('in-firma-limpiar').addEventListener('click', () => {
      if (this._firma) this._firma.clear();
    });
  },

  _aviso(titulo, texto) {
    document.getElementById('in-aviso-titulo').textContent = titulo;
    document.getElementById('in-aviso-texto').textContent = texto;
    this._mostrar('in-aviso');
  },

  // Una sola tarjeta a la vez: son pasos, no secciones de una misma página.
  _mostrar(id) {
    ['in-cargando', 'in-aviso', 'in-paso-cedula', 'in-paso-firma', 'in-gracias-card']
      .forEach((x) => document.getElementById(x).classList.toggle('hidden', x !== id));
  },

  _pintarSesion(info) {
    const fecha = info.fecha
      ? new Date(`${info.fecha}T00:00:00`).toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' })
      : '—';
    const filas = [
      ['Tema', info.tema],
      ['Fecha', fecha],
      ['Dicta', info.dictada_por],
      ['Lugar', info.lugar],
    ].filter(([, v]) => v);
    document.getElementById('in-sesion').innerHTML = filas
      .map(([k, v]) => `<div><dt>${this._esc(k)}</dt><dd>${this._esc(v)}</dd></div>`).join('');
  },

  async _identificar() {
    const campo = document.getElementById('in-cedula');
    const msg = document.getElementById('in-msg-cedula');
    const cedula = campo.value.trim();
    if (!cedula) return;

    const boton = document.getElementById('in-buscar');
    boton.disabled = true;
    msg.className = 'form-msg';
    msg.textContent = 'Buscando…';

    let r;
    try {
      r = await DB.induccionPublicaIdentificar(this._token, cedula);
    } catch (err) {
      boton.disabled = false;
      msg.className = 'form-msg error';
      msg.textContent = 'No pudimos consultar. Revisa tu conexión e intenta de nuevo.';
      return;
    }
    boton.disabled = false;

    if (!r || !r.ok) {
      msg.className = 'form-msg error';
      if (r && r.motivo === 'no_convocado') {
        // No se dice si la cédula existe o no en la empresa: solo si está en
        // ESTA lista, que es lo único que este link tiene que saber.
        msg.textContent = 'Esa cédula no está en la lista de esta inducción. '
          + 'Revisa que la hayas escrito bien; si está bien, avísale a quien dictó la charla.';
      } else if (r && r.motivo === 'sesion_no_valida') {
        return this._aviso('Esta lista ya no recibe firmas',
          'La sesión se cerró o el link venció mientras llenabas el formulario. Avísale a Gestión Humana.');
      } else {
        msg.textContent = 'Escribe tu número de cédula.';
      }
      return;
    }

    if (r.ya_firmo) {
      msg.className = 'form-msg';
      msg.textContent = '';
      return this._aviso('Ya habías firmado',
        `Gracias, ${String(r.nombre || '').split(' ')[0]}. Tu asistencia a esta inducción ya está registrada.`);
    }

    msg.textContent = '';
    this._cedula = cedula;
    document.getElementById('in-yo').innerHTML =
      `<strong>${this._esc(r.nombre)}</strong><span>${this._esc(r.cargo || '')}</span>`;
    this._mostrar('in-paso-firma');

    // El lienzo se crea DESPUÉS de mostrar la tarjeta: un canvas dimensionado
    // mientras su contenedor está en display:none queda de 0 píxeles y la
    // firma no se ve.
    if (!this._firma) this._firma = new SignaturePad(document.getElementById('in-firma-canvas'));
    this._firma.resize();
    this._firma.clear();
  },

  async _firmar() {
    if (this._enviando) return;
    const msg = document.getElementById('in-msg-firma');

    if (!this._firma || this._firma.isEmpty()) {
      msg.className = 'form-msg error';
      msg.textContent = 'Falta tu firma: dibújala en el recuadro con el dedo.';
      return;
    }

    this._enviando = true;
    const boton = document.getElementById('in-enviar');
    boton.disabled = true;
    msg.className = 'form-msg';
    msg.textContent = 'Enviando…';

    let r;
    try {
      r = await DB.induccionPublicaFirmar(this._token, this._cedula, this._firma.toDataURL());
    } catch (err) {
      this._enviando = false;
      boton.disabled = false;
      msg.className = 'form-msg error';
      msg.textContent = 'No se pudo enviar. Revisa tu conexión e intenta de nuevo.';
      return;
    }
    this._enviando = false;
    boton.disabled = false;

    if (!r || !r.ok) {
      if (r && r.motivo === 'ya_firmo') {
        return this._aviso('Ya habías firmado',
          `Gracias, ${String(r.nombre || '').split(' ')[0]}. Tu asistencia ya estaba registrada.`);
      }
      if (r && r.motivo === 'sesion_no_valida') {
        return this._aviso('Esta lista ya no recibe firmas',
          'La sesión se cerró o el link venció mientras firmabas. Avísale a Gestión Humana.');
      }
      msg.className = 'form-msg error';
      msg.textContent = r && r.motivo === 'sin_firma'
        ? 'La firma quedó vacía. Dibújala de nuevo, con un trazo más largo.'
        : 'No se pudo registrar la firma. Inténtalo de nuevo.';
      return;
    }

    document.getElementById('in-gracias-texto').textContent =
      `Gracias, ${String(r.nombre || '').split(' ')[0]}. Tu asistencia a la inducción quedó registrada.`;
    this._mostrar('in-gracias-card');
  },

  _esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  },
};

document.addEventListener('DOMContentLoaded', () => InduccionPublica.iniciar());

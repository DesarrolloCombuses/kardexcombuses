// Link público de la entrevista de retiro: lo abre la persona que se va, sin
// usuario ni contraseña. El token viene en la URL (?t=...) y es lo único que
// autoriza: no se pide la cédula a propósito -- ver el encabezado de
// sql/entrevista_retiro_2026-12-02.sql, pero en corto: la cédula no es un
// secreto, y con ella cualquier coordinador podría leer cómo lo calificó su
// exempleado.
//
// Las preguntas NO viven acá: salen de js/entrevista-retiro-campos.js, que es
// la misma definición que usa la pantalla interna para la entrevista
// presencial.

const ErPublica = {
  _token: null,
  _firma: null,
  _enviando: false,

  async iniciar() {
    document.getElementById('er-year').textContent = new Date().getFullYear();
    this._token = new URLSearchParams(window.location.search).get('t');

    if (!this._token) {
      return this._aviso('Link incompleto',
        'Este link no trae el código de la entrevista. Pídele a Gestión Humana que te lo reenvíe completo.');
    }

    let info;
    try {
      info = await DB.entrevistaRetiroPublicaObtener(this._token);
    } catch (err) {
      return this._aviso('No pudimos abrir el formulario',
        'Revisa tu conexión e intenta de nuevo. Si sigue igual, avísale a Gestión Humana. (' + err.message + ')');
    }

    if (!info || !info.ok) {
      const nombre = info && info.nombre ? info.nombre.split(' ')[0] : null;
      if (info && info.motivo === 'ya_respondida') {
        // No se muestran las respuestas: quien vuelve a abrir el link puede no
        // ser quien contestó.
        return this._aviso('Esta entrevista ya fue enviada',
          (nombre ? `Gracias, ${nombre}. ` : 'Gracias. ') +
          'Tus respuestas ya quedaron registradas y no se pueden volver a ver desde este link.');
      }
      if (info && info.motivo === 'vencida') {
        return this._aviso('Este link ya venció',
          'Los links de la entrevista duran 30 días. Pídele a Gestión Humana que te envíe uno nuevo y lo podrás contestar.');
      }
      return this._aviso('Este link no es válido',
        'Puede estar mal copiado. Revisa que lo hayas pegado completo, o pídele a Gestión Humana que te lo reenvíe.');
    }

    this._pintarFormulario(info);
  },

  _aviso(titulo, texto) {
    document.getElementById('er-cargando').classList.add('hidden');
    document.getElementById('er-aviso-titulo').textContent = titulo;
    document.getElementById('er-aviso-texto').textContent = texto;
    document.getElementById('er-aviso').classList.remove('hidden');
  },

  // Sección 1 del documento ("Datos generales"). Acá NO se pide: el ERP ya
  // los sabe, y pedirle a alguien que se está yendo que escriba su propia
  // cédula y sus fechas es trabajo que ya está hecho. Se muestran para que
  // confirme que el formulario es el suyo.
  _pintarFormulario(info) {
    const filas = [
      ['Nombre', info.nombre],
      ['Cargo', info.cargo],
      ['Ruta o zona de trabajo', info.ruta_zona],
      ['Fecha de ingreso', erFechaLarga(info.fecha_ingreso)],
      ['Fecha de retiro', erFechaLarga(info.fecha_retiro)],
    ].filter((f) => f[1]);

    document.getElementById('er-identidad').innerHTML = filas
      .map(([k, v]) => `<div><dt>${erEsc(k)}</dt><dd>${erEsc(v)}</dd></div>`).join('');

    // Las secciones arrancan en 2: la 1 son los datos de arriba.
    document.getElementById('er-secciones').innerHTML =
      erFormularioHtml({}, {}, 'pub', 2);
    erEngancharOtros('pub');
    erEngancharMarcas();

    document.getElementById('er-cargando').classList.add('hidden');
    document.getElementById('er-form-card').classList.remove('hidden');

    this._firma = new SignaturePad(document.getElementById('er-firma-canvas'));
    document.getElementById('er-firma-limpiar')
      .addEventListener('click', () => this._firma.clear());

    // Contador de avance: se actualiza con cualquier cambio del formulario,
    // en vez de solo avisar al final que faltan cosas.
    const form = document.getElementById('er-form');
    form.addEventListener('change', () => this._pintarAvance());
    form.addEventListener('input', () => this._pintarAvance());
    this._pintarAvance();

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      this._enviar();
    });
  },

  _pintarAvance() {
    const el = document.getElementById('er-avance');
    const faltan = erFaltantes('pub');
    const total = erTotalObligatorias();

    // Dice cuánto falta mientras va contestando, no solo al intentar enviar:
    // es un formulario largo y hay que poder ver desde arriba cuánto queda.
    if (faltan.length) {
      el.textContent = `Te faltan ${faltan.length} de ${total} respuestas `
        + 'obligatorias (las marcadas con *). Las preguntas de escribir son opcionales.';
      return;
    }

    const { datos, calificaciones } = erLeerFormulario('pub');
    const c = erContarRespondidas(datos, calificaciones);
    el.textContent = c.respondidas === c.preguntas
      ? 'Está todo contestado. Puedes enviar.'
      : 'Ya puedes enviar. Si quieres, agrega algo en las preguntas de escribir: '
        + 'son opcionales, pero son las que más nos sirven.';
  },

  async _enviar() {
    if (this._enviando) return;
    const msg = document.getElementById('er-msg');

    // Las de marcar van completas o no se envía. Se le muestran señaladas y se
    // lo lleva a la primera: en un formulario de esta altura, decirle "faltan
    // 3" sin decirle cuáles es mandarlo a buscarlas.
    const faltan = erFaltantes('pub');
    if (faltan.length) {
      msg.className = 'form-msg error';
      msg.textContent = erMarcarFaltantes(faltan);
      if (faltan[0].el) faltan[0].el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    erMarcarFaltantes([]);

    const { datos, calificaciones } = erLeerFormulario('pub');
    // Se envía UNA sola vez: después no se puede corregir. Hay que decirlo
    // antes, no después.
    if (!confirm('Al enviar, tus respuestas quedan registradas y este link deja de funcionar. ¿Enviar la entrevista?')) return;

    this._enviando = true;
    const boton = document.getElementById('er-enviar');
    boton.disabled = true;
    msg.className = 'form-msg';
    msg.textContent = 'Enviando…';

    try {
      const firma = this._firma && !this._firma.isEmpty() ? this._firma.toDataURL() : null;
      await DB.entrevistaRetiroPublicaGuardar(this._token, datos, calificaciones, firma);
      document.getElementById('er-form-card').classList.add('hidden');
      document.getElementById('er-gracias-card').classList.remove('hidden');
      window.scrollTo(0, 0);
    } catch (err) {
      this._enviando = false;
      boton.disabled = false;
      msg.className = 'form-msg error';
      msg.textContent = 'No se pudo enviar: ' + err.message;
    }
  },
};

// Fecha en texto, sin pasar por new Date(iso) a secas: "2026-12-02" se
// interpreta como UTC y en Colombia (UTC-5) se corre un día hacia atrás.
function erFechaLarga(iso) {
  if (!iso) return '';
  const partes = String(iso).slice(0, 10).split('-');
  if (partes.length !== 3) return String(iso);
  const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio',
    'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  return `${Number(partes[2])} de ${meses[Number(partes[1]) - 1]} de ${partes[0]}`;
}

document.addEventListener('DOMContentLoaded', () => ErPublica.iniciar());

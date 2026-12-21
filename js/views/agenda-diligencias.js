// Agenda de diligencias de descargos: el calendario y la lista de quién
// viene.
//
// POR QUE EXISTE
// El expediente sabe la fecha y la hora de cada citación desde siempre
// (`fecha_citacion` y `hora_citacion`), pero no había forma de ver la semana
// completa: había que abrir proceso por proceso. Quien dirige las
// diligencias necesita lo contrario -- el día de un vistazo, con las horas,
// para no citar a dos personas a la misma hora y para saber a quién espera
// mañana a las 7:30.
//
// QUE PINTA
//   1. Una tira con lo de hoy y lo de mañana, que es lo accionable.
//   2. El calendario del mes, con las diligencias en su día y su hora.
//   3. «Citadas sin resolver»: la cita ya pasó y nadie anotó si la persona
//      se presentó. Mientras eso siga así el proceso no avanza.
//
// LAS REGLAS NO VIVEN ACA
// Están en js/agenda-diligencias.js, sin DOM, y las comparte con la franja
// de aviso del arranque. Si el calendario contara los días por su cuenta,
// la franja podría decir «mañana tienes 2» y esta pantalla pintar 3.

const AGV_DIAS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const AGV_MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

function agvEsc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

// La cédula no se pinta completa: la pantalla se proyecta en reuniones y se
// mira por encima del hombro. Los últimos cuatro bastan para desempatar dos
// homónimos, que es para lo único que hace falta acá.
function agvCedulaCorta(cedula) {
  const s = String(cedula || '').replace(/\D/g, '');
  if (!s) return '';
  return s.length <= 4 ? s : `…${s.slice(-4)}`;
}

function agvFechaLarga(iso) {
  const s = String(iso || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const [y, m, d] = s.split('-').map(Number);
  const f = new Date(y, m - 1, d);
  const dia = AGV_DIAS[(f.getDay() + 6) % 7];
  return `${dia} ${d} de ${AGV_MESES[m - 1]}`;
}

function agvHoraTexto(hora) {
  const h = AgendaDiligencias.hora(hora);
  return h || 'sin hora';
}

Router.register('agenda-diligencias', {
  title: 'Agenda de diligencias',

  _filas: [],
  // El mes que se está mirando. Arranca en el de hoy.
  _anio: null,
  _mes: null,

  async onEnter() {
    if (!this._bound) {
      document.getElementById('agv-mes-antes').addEventListener('click', () => this._moverMes(-1));
      document.getElementById('agv-mes-despues').addEventListener('click', () => this._moverMes(1));
      document.getElementById('agv-mes-hoy').addEventListener('click', () => this._irAHoy());
      document.getElementById('agv-recargar').addEventListener('click', () => this._load());
      // Un clic en un día del calendario abre su detalle abajo.
      document.getElementById('agv-calendario').addEventListener('click', (e) => {
        const celda = e.target.closest('[data-dia]');
        if (celda) this._verDia(celda.dataset.dia);
      });
      // No hay clic en la fila a proposito. Llevaba a 'procesos-disciplinarios',
      // que abre el LISTADO, no la ficha de esa persona: el usuario hacia clic
      // en un nombre y aterrizaba en una lista de 478 filas a buscarlo a mano.
      // Para ir al expediente esta el boton de la barra, que dice a donde va.
      document.getElementById('agv-ir-modulo').addEventListener('click', () => {
        Router.navigate('procesos-disciplinarios');
      });
      // El recordatorio se manda desde el expediente, no desde aquí: crearlo
      // arma el documento que la persona va a leer y firmar, y esa parte vive
      // allá con sus validaciones (que haya fecha, que la cita no haya
      // pasado). Pero se entra DIRECTO a la ficha de esta persona -- que es
      // lo que faltaba: hasta ahora solo se podía ir al listado completo y
      // buscarla a mano entre cientos de filas.
      document.getElementById('agv-cuerpo').addEventListener('click', (e) => {
        const b = e.target.closest('[data-agv-wa]');
        if (!b) return;
        location.hash = `#/procesos-disciplinarios?ver=${encodeURIComponent(b.dataset.agvWa)}`;
      });
      this._bound = true;
    }
    if (this._anio === null) this._irAHoy(false);
    await this._load();
  },

  _irAHoy(repintar = true) {
    const hoy = AgendaDiligencias.hoyIso();
    this._anio = Number(hoy.slice(0, 4));
    this._mes = Number(hoy.slice(5, 7));
    if (repintar) this._render();
  },

  _moverMes(delta) {
    let m = this._mes + delta;
    let a = this._anio;
    if (m < 1) { m = 12; a -= 1; }
    if (m > 12) { m = 1; a += 1; }
    this._mes = m;
    this._anio = a;
    this._render();
  },

  async _load() {
    const msg = document.getElementById('agv-msg');
    msg.textContent = 'Cargando la agenda…';
    try {
      // Todo lo que tenga cita: el calendario deja navegar hacia atrás y la
      // lista de «sin resolver» mira el pasado por definición. Son columnas
      // contadas, no el expediente completo.
      this._filas = await DB.getAgendaDiligencias(null, null);
      msg.textContent = '';
      this._render();
    } catch (err) {
      // Acá SÍ se dice: esta pantalla se abrió a propósito. Una agenda vacía
      // y callada se lee como «no hay nadie citado», que sería mentira.
      this._filas = [];
      msg.textContent = `No se pudo cargar la agenda: ${err && err.message ? err.message : err}`;
      this._render();
    }
  },

  _render() {
    const hoy = AgendaDiligencias.hoyIso();
    const g = AgendaDiligencias.clasificar(this._filas, hoy);

    this._pintarResumen(g, hoy);
    this._pintarCalendario();
    this._pintarListas(g, hoy);
  },

  _pintarResumen(g, hoy) {
    const caja = document.getElementById('agv-resumen');
    const tarjeta = (titulo, filas, vacio, tono) => {
      const cuerpo = filas.length
        ? `<ul class="agv-horas">${filas.map((f) => `
            <li><span class="agv-hora">${agvEsc(agvHoraTexto(f.hora))}</span>
            <span class="agv-quien">${agvEsc(f.nombre || 'Sin nombre')}</span></li>`).join('')}</ul>`
        : `<p class="agv-vacio">${agvEsc(vacio)}</p>`;
      return `<div class="agv-tarjeta" data-tono="${tono}">
        <h3>${agvEsc(titulo)} <span class="agv-conteo">${filas.length}</span></h3>
        ${cuerpo}
      </div>`;
    };

    caja.innerHTML = tarjeta(`Hoy, ${agvFechaLarga(hoy)}`, g.hoy,
      'Hoy no hay ninguna diligencia citada.', 'hoy')
      + tarjeta(`Mañana, ${agvFechaLarga(AgendaDiligencias.sumarDias(hoy, 1))}`, g.manana,
        'Mañana no hay ninguna diligencia citada.', 'manana');
  },

  _pintarCalendario() {
    const mes = AGV_MESES[this._mes - 1];
    document.getElementById('agv-mes-titulo').textContent =
      `${mes.charAt(0).toUpperCase()}${mes.slice(1)} de ${this._anio}`;

    const hoy = AgendaDiligencias.hoyIso();
    const porDia = AgendaDiligencias.porDia(this._filas);
    const semanas = AgendaDiligencias.rejillaMes(this._anio, this._mes);

    const cabecera = `<div class="agv-cal-cabecera">${
      AGV_DIAS.map((d) => `<span>${d}</span>`).join('')}</div>`;

    const cuerpo = semanas.map((semana) => `<div class="agv-cal-semana">${
      semana.map((c) => {
        const citas = porDia.get(c.iso) || [];
        const clases = ['agv-cal-dia'];
        if (!c.delMes) clases.push('agv-cal-fuera');
        if (c.iso === hoy) clases.push('agv-cal-hoy');
        if (citas.length) clases.push('agv-cal-con-citas');
        // Las horas se pintan todas: el punto de este calendario es ver que
        // no haya dos personas citadas a la misma hora. Un «3 diligencias»
        // obligaría a abrir el día para enterarse.
        const detalle = citas.length
          ? `<ul>${citas.map((f) => `<li title="${agvEsc(`${AgendaDiligencias.hora(f.hora) || 'Sin hora'} — ${f.nombre}`)}">
              <b>${agvEsc(AgendaDiligencias.hora(f.hora) || 'Sin hora')}</b>
              <span>${agvEsc(f.nombre.split(' ').slice(0, 2).join(' '))}</span></li>`).join('')}</ul>`
          : '';
        return `<div class="${clases.join(' ')}" data-dia="${c.iso}">
          <span class="agv-cal-num">${c.dia}</span>${detalle}</div>`;
      }).join('')}</div>`).join('');

    document.getElementById('agv-calendario').innerHTML = cabecera + cuerpo;
  },

  _pintarListas(g, hoy) {
    // PD_ESTADOS es el const de js/views/procesos-disciplinarios.js (un const
    // de nivel superior sí queda visible para los demás scripts clásicos, no
    // así en window). Se reusa a propósito: ese archivo dice que las etiquetas
    // de estado van en un solo sitio para que no puedan discrepar.
    const tabla = (filas, columnaFecha, conRecordatorio) => {
      if (!filas.length) return '';
      return `<div class="table-wrap"><table class="table">
        <thead><tr>
          <th>${columnaFecha}</th><th>Hora</th><th>Nombre</th><th>C.C.</th>
          <th>Cargo</th><th>Falta</th><th>Estado</th>${conRecordatorio ? '<th>Recordatorio</th>' : ''}
        </tr></thead>
        <tbody>${filas.map((f) => {
    const dias = AgendaDiligencias.diasHasta(hoy, f.fecha);
    const cuando = dias === null ? f.fecha
      : dias === 0 ? 'hoy'
        : dias === 1 ? 'mañana'
          : dias > 1 ? `en ${dias} días`
            : `hace ${Math.abs(dias)} día${Math.abs(dias) === 1 ? '' : 's'}`;
    return `<tr>
            <td>${agvEsc(agvFechaLarga(f.fecha))}<br><small>${agvEsc(cuando)}</small></td>
            <td>${agvEsc(agvHoraTexto(f.hora))}</td>
            <td>${agvEsc(f.nombre || 'Sin nombre')}</td>
            <td>${agvEsc(agvCedulaCorta(f.cedula))}</td>
            <td>${agvEsc(f.cargo || '—')}</td>
            <td>${agvEsc(f.falta || '—')}</td>
            <td>${agvEsc(PD_ESTADOS[f.estado] ? PD_ESTADOS[f.estado].label : f.estado)}</td>
            ${conRecordatorio ? `<td><span class="agv-rec" data-rec="${agvEsc(f.recordatorio.estado)}">${
    agvEsc(AgendaDiligencias.RECORDATORIO_TEXTO[f.recordatorio.estado] || f.recordatorio.estado)}</span>
              <br><button type="button" class="btn-secondary btn-sm" data-agv-wa="${agvEsc(f.id)}"
                title="Abre el expediente de esta persona, donde se manda el recordatorio por WhatsApp">${
  f.recordatorio.estado === 'sin_enviar' ? 'Mandar recordatorio' : 'Volver a mandarlo'}</button></td>` : ''}
          </tr>`;
  }).join('')}</tbody></table></div>`;
    };

    // La columna de recordatorio solo en «Quienes vienen»: en una cita que ya
    // paso, saber si se le recordo no cambia nada de lo que hay que hacer.
    const proximas = tabla(g.proximas, 'Fecha de la cita', true);
    const pendientes = tabla(g.sinResolver, 'Se citó para', false);

    document.getElementById('agv-cuerpo').innerHTML = `
      <div class="modal-section">
        <h3 class="modal-section-title">Quiénes vienen (${g.proximas.length})</h3>
        ${proximas || '<p class="agv-vacio">No hay ninguna diligencia citada de aquí en adelante.</p>'}
      </div>

      <div class="modal-section">
        <h3 class="modal-section-title">Citadas sin resolver (${g.sinResolver.length})</h3>
        ${g.sinResolver.length
    ? '<p class="form-msg">La cita ya pasó y nadie anotó si la persona se presentó. '
      + 'Mientras no se registre la asistencia el proceso no avanza.</p>' + pendientes
    : '<p class="agv-vacio">Ninguna. Todas las citas pasadas tienen la asistencia registrada.</p>'}
      </div>`;
  },

  // El detalle de un día concreto, al hacer clic en el calendario.
  _verDia(iso) {
    const citas = AgendaDiligencias.porDia(this._filas).get(iso) || [];
    const cuerpo = citas.length
      ? `<ul class="agv-dia-lista">${citas.map((f) => `<li>
          <strong>${agvEsc(AgendaDiligencias.hora(f.hora) || 'Sin hora')}</strong>
          <span>${agvEsc(f.nombre || 'Sin nombre')}${f.cargo ? ` — ${agvEsc(f.cargo)}` : ''}</span>
          ${f.falta ? `<small>${agvEsc(f.falta)}</small>` : ''}
          ${f.asistencia ? `<small>Asistencia: ${agvEsc(f.asistencia === 'si' ? 'sí se presentó' : 'no se presentó')}</small>` : ''}
          <small>Recordatorio: ${agvEsc(AgendaDiligencias.RECORDATORIO_TEXTO[f.recordatorio.estado] || f.recordatorio.estado)}</small>
        </li>`).join('')}</ul>`
      : '<p class="agv-vacio">Ese día no hay ninguna diligencia citada.</p>';

    // Asi se abre el modal en esta app: no hay openModal() global -- lo
    // comprobe. Se escribe #modal-body y se le quita `hidden` al fondo.
    document.getElementById('modal-body').innerHTML =
      `<h2 class="modal-section-title">${agvEsc(agvFechaLarga(iso))}</h2>${cuerpo}`;
    document.getElementById('modal-box').classList.remove('modal-wide');
    document.getElementById('modal-backdrop').classList.remove('hidden');
  },
});

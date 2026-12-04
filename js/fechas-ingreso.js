/* ============================================================
   Completar fechas de ingreso
   ------------------------------------------------------------
   El 2026-12-03 había 93 empleados activos sin fecha de ingreso
   en su perfil sociodemográfico. Ese dato no es un adorno: de él
   salen la alerta de personas nuevas sin contrato, el periodo de
   prueba, y los indicadores 1, 9 y 10 (rotación, retención a 90
   días y rotación temprana). Sin él, esas personas sencillamente
   no existen para ninguna de las cuatro cosas.

   POR QUE ESTA PANTALLA Y NO UN CALCULO
   Se buscó la fecha en todo lo que hay en la base: aspirantes
   (cubría 1 de 93), capacitación de ingreso (0), contratos (0),
   primera marcación de asistencia (0) y primer turno programado
   (0). La única fecha que existe para los 93 es `created_at` de
   employees, que va del 2026-08-28 al 2026-09-08 -- o sea el día
   en que se cargó el ERP, no el día en que entró la persona.
   Ponerla sería inventar una fecha que después alimenta alertas
   de contrato y un indicador que se reporta a Gerencia.

   Así que el dato tiene que venir de afuera (nómina, Buk, el
   archivo de la migración o la carpeta física). Lo que hace esta
   pantalla es que ponerlo cueste barato: se sube el archivo y
   cruza por cédula, o se escriben a mano las que falten.

   OJO: el archivo se lee ENTERO en el navegador. No se sube a
   ningún lado, no se guarda en el repo, y a Supabase solo viajan
   las fechas de la gente que ya está en la lista.
   ============================================================ */
(function () {
  const HOY = (() => {
    const d = new Date();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${d.getFullYear()}-${mm}-${dd}`;
  })();

  // Antes de 1950 no hay a quién contratarle nada: una fecha así es un
  // error de digitación o una columna que no era la que se creía.
  const MINIMA = '1950-01-01';

  function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  // Los nombres llegan en mayúscula sostenida desde la nómina. Misma regla
  // que en las alertas de contratos: se capitaliza solo para mostrarlo.
  const PARTICULAS = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e', 'da', 'do', 'dos', 'van', 'von']);
  function bonito(nombre) {
    const bruto = String(nombre || '').trim();
    if (!bruto || bruto !== bruto.toUpperCase()) return bruto;
    return bruto.toLowerCase().split(/\s+/).map((p, i) => (
      i > 0 && PARTICULAS.has(p) ? p : p.charAt(0).toUpperCase() + p.slice(1)
    )).join(' ');
  }

  // Las cédulas se comparan solo por sus dígitos: en los archivos vienen
  // con puntos, con espacios, como número de Excel o con ceros adelante.
  function claveCedula(v) {
    const d = String(v ?? '').replace(/\D/g, '').replace(/^0+/, '');
    return d || null;
  }

  function fechaValida(iso) {
    return /^\d{4}-\d{2}-\d{2}$/.test(iso) && iso >= MINIMA && iso <= HOY;
  }

  // Acepta lo que de verdad sale de una hoja de cálculo: un Date (XLSX con
  // cellDates), el número de serie de Excel, 2026-08-14, 14/08/2026 y
  // 14-8-26. Devuelve ISO o null -- nunca una fecha adivinada.
  function aIso(valor) {
    if (valor instanceof Date && !isNaN(valor)) {
      const mm = String(valor.getMonth() + 1).padStart(2, '0');
      const dd = String(valor.getDate()).padStart(2, '0');
      return `${valor.getFullYear()}-${mm}-${dd}`;
    }
    const t = String(valor ?? '').trim();
    if (!t) return null;

    // Número de serie de Excel (días desde el 1899-12-30).
    if (/^\d{5}$/.test(t)) {
      const base = Date.UTC(1899, 11, 30) + Number(t) * 86400000;
      const d = new Date(base);
      const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
      const dd = String(d.getUTCDate()).padStart(2, '0');
      return `${d.getUTCFullYear()}-${mm}-${dd}`;
    }

    let m = t.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (m) {
      return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
    }
    // Día primero: es el orden de Colombia. No se intenta adivinar el
    // formato gringo -- si el archivo viene mes/día, se ve mal en la tabla
    // antes de guardar, que es justamente para lo que está la tabla.
    m = t.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
    if (m) {
      let anio = Number(m[3]);
      if (anio < 100) anio += anio < 50 ? 2000 : 1900;
      return `${anio}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
    }
    return null;
  }

  function puedeEditar() {
    if (window.APP_ROLE === 'admin') return true;
    if (window.APP_GRUPO === 'GESTION HUMANA') return true;
    const p = (window.APP_PERMISOS_MODULOS || {}).empleados;
    return !!(p && p.editar);
  }

  // Separador de un pegado: tabulación si la hay (es lo que produce copiar
  // desde Excel), si no punto y coma, si no coma.
  function partir(linea) {
    if (linea.indexOf('\t') > -1) return linea.split('\t');
    if (linea.indexOf(';') > -1) return linea.split(';');
    return linea.split(',');
  }

  const FechasIngreso = {
    puedeEditar,

    _gente: [],
    _alGuardar: null,

    // empleados: la lista ya cargada (con perfil_sociodemografico dentro).
    // alGuardar: para que la pantalla que la abrió se recargue sola.
    abrir(empleados, alGuardar) {
      this._alGuardar = alGuardar || null;
      this._gente = (empleados || [])
        .filter((e) => e.activo !== false
          && !((e.perfil_sociodemografico || {}).fecha_ingreso))
        .map((e) => ({
          id: e.id,
          nombre: e.nombre || '',
          cedula: e.cedula || '',
          clave: claveCedula(e.cedula),
          cargo: e.cargo || '',
        }))
        .sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es'));

      const cuerpo = document.getElementById('modal-body');
      if (!cuerpo) return;
      cuerpo.innerHTML = this._html();
      // Modal ancho: con el ancho normal (540px) la columna de la fecha
      // -- que es a lo que se viene -- quedaba cortada fuera de la tarjeta.
      // js/app.js le quita esta clase al cerrar el modal compartido.
      document.getElementById('modal-box')?.classList.add('modal-wide');
      document.getElementById('modal-backdrop').classList.remove('hidden');
      this._enganchar();
    },

    _html() {
      const n = this._gente.length;
      if (!n) {
        return `<h3>Completar fechas de ingreso</h3>
          <p class="empty-note">Todos los empleados activos ya tienen fecha de ingreso.</p>`;
      }
      const filas = this._gente.map((p) => `
        <tr data-id="${esc(p.id)}">
          <td data-label="Nombre">${esc(bonito(p.nombre))}</td>
          <td data-label="Cédula" class="fi-cedula">${esc(p.cedula || '—')}</td>
          <td data-label="Cargo">${esc(p.cargo || 'Sin cargo')}</td>
          <td data-label="Fecha de ingreso">
            <input type="date" class="fi-fecha" min="${MINIMA}" max="${HOY}"
                   aria-label="Fecha de ingreso de ${esc(bonito(p.nombre))}" />
          </td>
        </tr>`).join('');

      return `
        <h3>Completar fechas de ingreso</h3>
        <p class="muted" style="margin:0 0 0.4rem">
          ${n} empleado(s) activos no tienen fecha de ingreso. Sin ella no aparecen en la
          alerta de personas nuevas, no se les puede calcular el periodo de prueba, y
          cuentan como "sin dato" en rotación y retención.
        </p>
        <p class="empty-note" style="margin:0 0 0.9rem">
          Esa fecha no está en ninguna tabla del sistema: tiene que venir de nómina, del
          archivo de la migración o de la carpeta física. Súbela aquí y se cruza por cédula.
        </p>

        <fieldset class="fi-importar">
          <legend>Traerlas de un archivo</legend>
          <label>Archivo de Excel o CSV con dos columnas: cédula y fecha de ingreso
            <input type="file" id="fi-archivo" accept=".xlsx,.xls,.csv,text/csv" />
          </label>
          <label>…o pega aquí las dos columnas copiadas de Excel
            <textarea id="fi-pegado" rows="3"
                      placeholder="1020304050&#9;14/08/2026"></textarea>
          </label>
          <div class="form-actions" style="justify-content:flex-start">
            <button type="button" class="btn-secondary" id="fi-aplicar-pegado">Usar lo pegado</button>
          </div>
          <p class="form-msg" id="fi-import-msg"></p>
        </fieldset>

        <p class="fi-contador" id="fi-contador"></p>
        <div class="fi-tabla-scroll table-wrap">
          <table class="tabla fi-tabla">
            <thead><tr><th>Nombre</th><th>Cédula</th><th>Cargo</th><th>Fecha de ingreso</th></tr></thead>
            <tbody>${filas}</tbody>
          </table>
        </div>

        <p class="form-msg" id="fi-msg"></p>
        <div class="form-actions">
          <button type="button" class="btn-secondary" id="fi-cancelar">Cancelar</button>
          <button type="button" class="btn-primary" id="fi-guardar" disabled>Guardar</button>
        </div>`;
    },

    _enganchar() {
      if (!this._gente.length) return;
      const cerrar = () => {
        document.getElementById('modal-backdrop').classList.add('hidden');
        document.getElementById('modal-box')?.classList.remove('modal-wide');
      };
      document.getElementById('fi-cancelar').addEventListener('click', cerrar);

      document.querySelectorAll('.fi-fecha').forEach((inp) => {
        inp.addEventListener('change', () => this._contar());
        inp.addEventListener('input', () => this._contar());
      });

      document.getElementById('fi-aplicar-pegado').addEventListener('click', () => {
        const texto = document.getElementById('fi-pegado').value || '';
        const pares = [];
        texto.split(/\r?\n/).forEach((linea) => {
          if (!linea.trim()) return;
          const campos = partir(linea).map((c) => c.trim().replace(/^"|"$/g, ''));
          if (campos.length < 2) return;
          pares.push([campos[0], campos[1]]);
        });
        this._aplicar(pares);
      });

      document.getElementById('fi-archivo').addEventListener('change', (e) => {
        const archivo = e.target.files && e.target.files[0];
        if (archivo) this._leerArchivo(archivo);
      });

      document.getElementById('fi-guardar').addEventListener('click', () => this._guardar());
      this._contar();
    },

    _leerArchivo(archivo) {
      const msg = document.getElementById('fi-import-msg');
      const lector = new FileReader();
      lector.onerror = () => {
        msg.className = 'form-msg error';
        msg.textContent = 'No se pudo leer el archivo.';
      };
      lector.onload = () => {
        try {
          if (!window.XLSX) throw new Error('No cargó la librería para leer Excel.');
          // cellDates: las fechas llegan como Date y no como el número de
          // serie de Excel, que es donde más se equivoca uno.
          const libro = XLSX.read(lector.result, { type: 'array', cellDates: true });
          const hoja = libro.Sheets[libro.SheetNames[0]];
          const filas = XLSX.utils.sheet_to_json(hoja, { header: 1, raw: true, defval: '' });
          this._aplicar(this._paresDeFilas(filas));
        } catch (err) {
          msg.className = 'form-msg error';
          msg.textContent = `No se pudo leer el archivo: ${err && err.message ? err.message : err}`;
        }
      };
      lector.readAsArrayBuffer(archivo);
    },

    // De una hoja con cualquier número de columnas saca los pares (cédula,
    // fecha): se busca, en cada fila, la primera celda que parezca una
    // cédula de las pendientes y la primera que parezca una fecha. Así no
    // importa el orden de las columnas ni cuántos encabezados traiga.
    _paresDeFilas(filas) {
      const claves = new Set(this._gente.map((p) => p.clave).filter(Boolean));
      const pares = [];
      filas.forEach((fila) => {
        if (!Array.isArray(fila)) return;
        let cedula = null;
        let fecha = null;
        fila.forEach((celda) => {
          if (celda === '' || celda === null || celda === undefined) return;
          if (!cedula && claves.has(claveCedula(celda))) cedula = celda;
          if (!fecha) {
            const iso = aIso(celda);
            if (iso && fechaValida(iso)) fecha = celda;
          }
        });
        if (cedula && fecha) pares.push([cedula, fecha]);
      });
      return pares;
    },

    // Pone las fechas en la tabla. No guarda nada: lo que entra se queda a
    // la vista para poder revisarlo antes de mandarlo.
    _aplicar(pares) {
      const msg = document.getElementById('fi-import-msg');
      const porClave = new Map();
      this._gente.forEach((p) => { if (p.clave) porClave.set(p.clave, p); });

      let puestas = 0;
      let desconocidas = 0;
      let sinFecha = 0;
      const vistas = new Set();

      pares.forEach(([ced, fec]) => {
        const clave = claveCedula(ced);
        const iso = aIso(fec);
        if (!clave || !porClave.has(clave)) { desconocidas++; return; }
        if (!iso || !fechaValida(iso)) { sinFecha++; return; }
        if (vistas.has(clave)) return;
        vistas.add(clave);
        const persona = porClave.get(clave);
        const fila = document.querySelector(`tr[data-id="${persona.id}"] .fi-fecha`);
        if (fila) { fila.value = iso; puestas++; }
      });

      const partes = [];
      partes.push(`Se llenaron ${puestas} de ${this._gente.length} fecha(s).`);
      if (desconocidas) partes.push(`${desconocidas} fila(s) del archivo no son de esta lista (ya tienen fecha o no están activos).`);
      if (sinFecha) partes.push(`${sinFecha} fila(s) traían una fecha que no se pudo entender o está fuera de rango.`);
      if (!pares.length) partes.push('No se encontró ninguna pareja de cédula y fecha: revisa que el archivo traiga las dos columnas.');

      msg.className = puestas ? 'form-msg success' : 'form-msg error';
      msg.textContent = partes.join(' ');
      this._contar();
    },

    _contar() {
      const inputs = Array.from(document.querySelectorAll('.fi-fecha'));
      let puestas = 0;
      let malas = 0;
      inputs.forEach((inp) => {
        const v = inp.value;
        if (!v) { inp.classList.remove('fi-mala'); return; }
        if (fechaValida(v)) { puestas++; inp.classList.remove('fi-mala'); }
        else { malas++; inp.classList.add('fi-mala'); }
      });
      const cont = document.getElementById('fi-contador');
      if (cont) {
        cont.textContent = malas
          ? `${puestas} fecha(s) listas · ${malas} fuera de rango (tienen que estar entre ${MINIMA} y hoy)`
          : `${puestas} de ${inputs.length} fecha(s) listas para guardar`;
        cont.className = malas ? 'fi-contador fi-contador-mal' : 'fi-contador';
      }
      const btn = document.getElementById('fi-guardar');
      if (btn) {
        btn.disabled = !puestas || !!malas || !puedeEditar();
        btn.textContent = puestas ? `Guardar ${puestas} fecha(s)` : 'Guardar';
      }
      return { puestas, malas };
    },

    async _guardar() {
      const msg = document.getElementById('fi-msg');
      const btn = document.getElementById('fi-guardar');
      if (!puedeEditar()) {
        msg.className = 'form-msg error';
        msg.textContent = 'Tu cuenta no tiene permiso para editar empleados.';
        return;
      }
      const pendientes = [];
      document.querySelectorAll('tr[data-id]').forEach((tr) => {
        const inp = tr.querySelector('.fi-fecha');
        if (inp && inp.value && fechaValida(inp.value)) {
          pendientes.push({ id: tr.dataset.id, fecha: inp.value });
        }
      });
      if (!pendientes.length) return;

      btn.disabled = true;
      msg.className = 'form-msg';
      msg.textContent = `Guardando 0 de ${pendientes.length}…`;

      let listas = 0;
      const fallos = [];
      for (const p of pendientes) {
        try {
          // upsert por employee_id: a los 92 que no tienen perfil les crea
          // la fila con solo esta fecha, que es lo que se quiere -- el
          // resto del perfil se llena después y ninguna columna es
          // obligatoria.
          await DB.savePerfilSociodemografico(p.id, { fecha_ingreso: p.fecha });
          listas++;
          msg.textContent = `Guardando ${listas} de ${pendientes.length}…`;
        } catch (err) {
          fallos.push(err && err.message ? err.message : String(err));
        }
      }

      if (fallos.length) {
        msg.className = 'form-msg error';
        msg.textContent = `Se guardaron ${listas} de ${pendientes.length}. `
          + `${fallos.length} fallaron: ${fallos[0]}`;
        btn.disabled = false;
        return;
      }

      msg.className = 'form-msg success';
      msg.textContent = `Se guardaron las ${listas} fecha(s).`;
      if (typeof this._alGuardar === 'function') {
        try { await this._alGuardar(); } catch (e) { /* la pantalla se recarga sola luego */ }
      }
      setTimeout(() => {
        document.getElementById('modal-backdrop').classList.add('hidden');
        document.getElementById('modal-box')?.classList.remove('modal-wide');
      }, 900);
    },
  };

  window.FechasIngreso = FechasIngreso;
  // Se exponen para poder probarlas sin abrir el modal.
  window.fiAIso = aIso;
  window.fiClaveCedula = claveCedula;
  window.fiFechaValida = fechaValida;
})();

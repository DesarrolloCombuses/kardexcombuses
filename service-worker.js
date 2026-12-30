// Service Worker con caché versionado. Al liberar una nueva versión:
// 1) subir el número en version.json, 2) actualizar APP_VERSION aquí abajo.
const APP_VERSION = '1.272.0';
const CACHE_NAME = `kardex-cache-v${APP_VERSION}`;

const APP_SHELL = [
  'index.html',
  'app.html',
  // Las páginas de link público NO van acá: entrevista-retiro.html,
  // perfil-publico.html, induccion.html, evaluacion.html y
  // notificacion.html, con sus js.
  // Quien abre esos links
  // nunca ha cargado la app, así que no tiene este service worker instalado y
  // cachearlos no le sirve de nada -- solo abre la puerta a servirle código
  // viejo.
  'manifest.webmanifest',
  'css/styles.css',
  'js/config.js',
  'js/supabase-client.js',
  'js/connectivity.js',
  'js/loading-overlay.js',
  'js/permissions.js',
  'js/auth.js',
  'js/db.js',
  'js/siniestros.js',
  'js/router.js',
  'js/text-uppercase.js',
  'js/catalogos-colombia.js',
  'js/signature-pad.js',
  'js/camera.js',
  'js/perfil-campos.js',
  'js/entrevista-retiro-campos.js',
  'js/cumpleanos-saludo.js',
  'js/documento-imprimible.js',
  'js/informe-fogh06.js',
  'js/visor-documento.js',
  'js/carrusel-fotos.js',
  'js/guia.js',
  'js/logo-empresa.js',
  'js/views/dashboard.js',
  'js/views/mis-permisos.js',
  'js/views/mi-perfil.js',
  'js/views/permisos-vacaciones.js',
  'js/views/incapacidades.js',
  'js/accidentalidad-catalogos.js',
  'js/views/accidentalidad.js',
  'js/views/informes-disciplinarios.js',
  'js/catalogo-faltas.js',
  'js/catalogo-rit.js',
  'js/rit-numerales.js',
  'js/fechas-proceso.js',
  'js/datos-citacion.js',
  'js/citacion-word.js',
  'js/correo-citacion.js',
  'js/citacion-envio.js',
  'js/documentos-disciplinarios.js',
  'js/hoja-procesos.js',
  'js/views/procesos-disciplinarios.js',
  'js/views/agenda-diligencias.js',
  'js/views/mantenimiento.js',
  'js/views/informe-gestion.js',
  'js/views/procesos-disciplinarios-stats.js',
  'js/views/usuarios.js',
  'js/views/inventario.js',
  'js/views/inventario-historico.js',
  'js/views/estadisticas.js',
  'js/views/nueva-prenda.js',
  'js/views/entrada.js',
  'js/views/salida.js',
  'js/views/aspirantes.js',
  'js/firma-imagen.js',
  'js/sonar-barrido.js',
  'js/views/empleados.js',
  'js/views/personal-cumpleanos.js',
  'js/fechas-ingreso.js',
  'js/contratos-alertas.js',
  'js/avisos-contratos.js',
  'js/agenda-diligencias.js',
  'js/whatsapp-pd.js',
  'js/avisos-diligencias.js',
  'js/views/personal-alertas.js',
  'js/views/personal-conductores.js',
  'js/views/personal-perfil.js',
  'js/views/organigrama.js',
  'js/views/evaluaciones.js',
  'js/views/planes-mejora.js',
  'js/views/capacitacion.js',
  'js/views/entrevistas-retiro.js',
  'js/views/personal-rotacion.js',
  'js/views/siniestros-transito.js',
  'js/views/parque-automotor.js',
  'js/views/alertas-vencimientos.js',
  'js/views/historial.js',
  'js/views/facturas.js',
  'js/views/actividades.js',
  'js/views/fondo-siniestros.js',
  'js/views/fondo-rendimientos.js',
  'js/views/lineas-celulares.js',
  'js/views/ayuda.js',
  'js/pwa-update.js',
  'js/pwa-install.js',
  'js/app.js',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

// Los archivos se piden de a pocos y no los 77 de golpe. GitHub Pages
// responde 503 cuando le llega una ráfaga: comprobado el 2026-12-09,
// pedir el APP_SHELL entero a la vez saca un 503 pasajero en alguno.
// Antes esa respuesta se guardaba igual (ver pedirArchivo), y de ahí en
// adelante ese .js era una página de error.
const LOTE = 6;
const INTENTOS = 3;

function esperar(ms) {
  return new Promise((listo) => setTimeout(listo, ms));
}

// Devuelve la respuesta SOLO si vino bien; si no, revienta y con ella el
// install entero. Fallar la actualización y quedarse en la versión
// anterior es mucho mejor que guardar una página de error con el nombre
// de un .js: el fetch de más abajo tira del caché primero, así que nadie
// vuelve a pedir ese archivo nunca, el script no corre, su vista no se
// registra en el Router y el enlace del menú deja de hacer nada (ver
// js/router.js).
async function pedirArchivo(url) {
  let ultimo = null;
  for (let intento = 1; intento <= INTENTOS; intento++) {
    try {
      const respuesta = await fetch(url, { cache: 'reload' });
      if (respuesta.ok) return respuesta;
      ultimo = new Error(url + ' respondió ' + respuesta.status);
    } catch (err) {
      ultimo = err;
    }
    if (intento < INTENTOS) await esperar(intento * 500);
  }
  throw ultimo;
}

// { cache: 'reload' } es clave: cache.addAll() por sí solo puede reusar
// una copia que el navegador todavía considera "fresca" en su propio
// caché HTTP (por Last-Modified), aunque ya haya una versión nueva en el
// servidor. Eso explicaba que, al liberar una versión, algunos archivos
// se actualizaran y otros se quedaran atrás según cuál tuviera el caché
// del navegador vencido en ese momento.
async function llenarCache() {
  const cache = await caches.open(CACHE_NAME);
  for (let i = 0; i < APP_SHELL.length; i += LOTE) {
    await Promise.all(APP_SHELL.slice(i, i + LOTE).map(async (url) => {
      const respuesta = await pedirArchivo(url);
      await cache.put(url, respuesta);
    }));
  }
}

self.addEventListener('install', (event) => {
  // Activa esta versión de inmediato en vez de quedarse "esperando" hasta
  // que se cierren todas las pestañas abiertas (lo que en la práctica casi
  // nunca pasa y dejaba a la gente atascada en versiones viejas).
  self.skipWaiting();
  event.waitUntil(llenarCache());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((names) =>
      Promise.all(names.filter((name) => name !== CACHE_NAME).map((name) => caches.delete(name)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Nunca cachear llamadas a la API/Storage de Supabase: deben ir siempre a la red.
  if (url.hostname.endsWith('supabase.co')) return;

  // Solo interceptar GET same-origin; todo lo demás pasa directo a la red.
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;

  event.respondWith(responderPeticion(event.request));
});

async function responderPeticion(request) {
  const guardado = await caches.match(request);
  // `guardado.ok` no sobra. cache.put() acepta cualquier respuesta, 503
  // incluido, así que en un caché armado por una versión anterior puede
  // haber una página de error guardada con el nombre de un .js. Servirla
  // deja esa pantalla rota en silencio y para siempre.
  if (guardado && guardado.ok) return guardado;
  // Y si había una guardada que no estaba bien, se tira: así el navegador
  // se cura solo en la siguiente vuelta en vez de arrastrar el error.
  if (guardado) caches.open(CACHE_NAME).then((cache) => cache.delete(request));

  try {
    const respuesta = await fetch(request);
    if (respuesta.ok) {
      const copia = respuesta.clone();
      caches.open(CACHE_NAME).then((cache) => cache.put(request, copia));
    }
    return respuesta;
  } catch (err) {
    // Sin red: se devuelve lo que haya, aunque no sirva, en vez de un error
    // del navegador sin explicación.
    if (guardado) return guardado;
    throw err;
  }
}

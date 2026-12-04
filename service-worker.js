// Service Worker con caché versionado. Al liberar una nueva versión:
// 1) subir el número en version.json, 2) actualizar APP_VERSION aquí abajo.
const APP_VERSION = '1.196.0';
const CACHE_NAME = `kardex-cache-v${APP_VERSION}`;

const APP_SHELL = [
  'index.html',
  'app.html',
  // entrevista-retiro.html y js/entrevista-retiro-publica.js NO van acá, igual
  // que perfil-publico.html: quien abre esos links nunca ha cargado la app, así
  // que no tiene este service worker instalado y cachearlos no le sirve de
  // nada -- solo abre la puerta a servirle código viejo.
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
  'js/visor-documento.js',
  'js/logo-empresa.js',
  'js/views/dashboard.js',
  'js/views/mis-permisos.js',
  'js/views/mi-perfil.js',
  'js/views/permisos-vacaciones.js',
  'js/views/incapacidades.js',
  'js/views/informes-disciplinarios.js',
  'js/catalogo-faltas.js',
  'js/catalogo-rit.js',
  'js/documentos-disciplinarios.js',
  'js/hoja-procesos.js',
  'js/views/procesos-disciplinarios.js',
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

self.addEventListener('install', (event) => {
  // Activa esta versión de inmediato en vez de quedarse "esperando" hasta
  // que se cierren todas las pestañas abiertas (lo que en la práctica casi
  // nunca pasa y dejaba a la gente atascada en versiones viejas).
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      // { cache: 'reload' } es clave: cache.addAll() por sí solo puede
      // reusar una copia que el navegador todavía considera "fresca" en su
      // propio caché HTTP (por Last-Modified), aunque ya haya una versión
      // nueva en el servidor. Eso explicaba que, al liberar una versión,
      // algunos archivos se actualizaran y otros se quedaran atrás según
      // cuál tuviera el caché del navegador vencido en ese momento.
      Promise.all(
        APP_SHELL.map((url) =>
          fetch(url, { cache: 'reload' }).then((response) => cache.put(url, response))
        )
      )
    )
  );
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

  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((response) => {
        if (response.ok) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      }).catch(() => cached);
    })
  );
});

// Convierte la citación en Word a PDF con Office 365 (Microsoft Graph).
//
// POR QUÉ OFFICE 365 Y NO UNA LIBRERÍA DE PDF
// El kit de Gestión Humana exige que el PDF sea la conversión del .docx hecha
// por el propio Word o por LibreOffice, nunca un PDF dibujado aparte: otra
// librería da otras márgenes y otras fuentes. Graph convierte con el mismo
// motor de Word de la empresa, así que el PDF es el Word tal cual.
//
// CÓMO
//   1. Pide un token de aplicación (client_credentials) al tenant.
//   2. Sube el Word a una carpeta de trabajo con una sesión de carga (el
//      Word con el membrete pesa unos 6 MB y la carga simple no garantiza
//      más de 4).
//   3. Pide el contenido con ?format=pdf. Graph contesta con una redirección
//      a un link de descarga ya autorizado: se sigue SIN el token.
//   4. Borra el Word de la carpeta, salga bien o mal.
//
// SECRETOS (de la función, nunca en el repositorio):
//   MS365_TENANT_ID, MS365_CLIENT_ID, MS365_CLIENT_SECRET
//   MS365_SITIO    id del sitio de SharePoint (permiso Sites.Selected), o
//   MS365_USUARIO  la cuenta de servicio cuyo OneDrive se usa (Files.ReadWrite.All)
//   MS365_CARPETA  opcional; por defecto "Kardex-conversiones"
//
// JS plano (no TypeScript) para poder probarlo en el navegador con un fetch
// falso, como cuerpo.js y membrete.js.

const GRAPH = "https://graph.microsoft.com/v1.0";
// Graph pide trozos múltiplos de 320 KiB. 12 x 320 KiB = 3,75 MiB.
export const TROZO = 320 * 1024 * 12;

export class ErrorOffice365 extends Error {
  constructor(paso, mensaje) {
    super(mensaje);
    this.paso = paso;
  }
}

function leer(env, k) {
  return String((typeof env === "function" ? env(k) : env?.[k]) || "").trim();
}

export function office365Configurado(env) {
  return !!(leer(env, "MS365_TENANT_ID") && leer(env, "MS365_CLIENT_ID")
    && leer(env, "MS365_CLIENT_SECRET")
    && (leer(env, "MS365_SITIO") || leer(env, "MS365_USUARIO")));
}

function unidad(env) {
  const sitio = leer(env, "MS365_SITIO");
  if (sitio) return `${GRAPH}/sites/${encodeURIComponent(sitio)}/drive`;
  return `${GRAPH}/users/${encodeURIComponent(leer(env, "MS365_USUARIO"))}/drive`;
}

async function token(env, f) {
  const tenant = encodeURIComponent(leer(env, "MS365_TENANT_ID"));
  const r = await f(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: leer(env, "MS365_CLIENT_ID"),
      client_secret: leer(env, "MS365_CLIENT_SECRET"),
      scope: "https://graph.microsoft.com/.default",
      grant_type: "client_credentials",
    }).toString(),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) {
    // Solo el código del error (invalid_client, unauthorized_client...): la
    // descripción completa trae ids del tenant que no le sirven a nadie.
    throw new ErrorOffice365("token", "Office 365 no dio acceso a la conversión"
      + ` (${r.status}${j.error ? `, ${j.error}` : ""}). Revisa el id, la clave y el tenant de la app.`);
  }
  return j.access_token;
}

async function subir(docx, base, tok, env, f) {
  const carpeta = leer(env, "MS365_CARPETA") || "Kardex-conversiones";
  const nombre = `${crypto.randomUUID()}.docx`;
  const ruta = `${carpeta}/${nombre}`.split("/").map(encodeURIComponent).join("/");

  const s = await f(`${base}/root:/${ruta}:/createUploadSession`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" },
    body: JSON.stringify({ item: { "@microsoft.graph.conflictBehavior": "replace" } }),
  });
  const sj = await s.json().catch(() => ({}));
  if (!s.ok || !sj.uploadUrl) {
    throw new ErrorOffice365("subir", `Office 365 no dejó subir el Word para convertirlo (${s.status}`
      + `${sj.error?.code ? `, ${sj.error.code}` : ""}). Revisa los permisos de la app sobre la carpeta.`);
  }

  // El link de la sesión ya viene autorizado: NO lleva el token.
  let item = null;
  for (let ini = 0; ini < docx.length; ini += TROZO) {
    const fin = Math.min(ini + TROZO, docx.length);
    const r = await f(sj.uploadUrl, {
      method: "PUT",
      headers: { "Content-Range": `bytes ${ini}-${fin - 1}/${docx.length}` },
      body: docx.subarray(ini, fin),
    });
    if (r.status === 200 || r.status === 201) {
      item = await r.json().catch(() => null);
    } else if (r.status === 202) {
      await r.body?.cancel?.();
    } else {
      throw new ErrorOffice365("subir", `Office 365 cortó la subida del Word (${r.status}).`);
    }
  }
  if (!item?.id) throw new ErrorOffice365("subir", "Office 365 recibió el Word pero no dijo dónde quedó.");
  return item.id;
}

export function esPdf(bytes) {
  return bytes.length > 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44
    && bytes[3] === 0x46 && bytes[4] === 0x2d; // %PDF-
}

async function convertir(base, id, tok, f) {
  let r = await f(`${base}/items/${encodeURIComponent(id)}/content?format=pdf`, {
    headers: { Authorization: `Bearer ${tok}` },
    redirect: "manual",
  });
  if (r.status >= 300 && r.status < 400) {
    const destino = r.headers.get("location");
    await r.body?.cancel?.();
    if (!destino) throw new ErrorOffice365("convertir", "Office 365 no dijo de dónde bajar el PDF.");
    // Link ya autorizado, de otro dominio: sin el token.
    r = await f(destino);
  }
  if (!r.ok) {
    throw new ErrorOffice365("convertir", `Office 365 no pudo convertir el Word a PDF (${r.status}).`);
  }
  const pdf = new Uint8Array(await r.arrayBuffer());
  if (!esPdf(pdf)) throw new ErrorOffice365("convertir", "Lo que devolvió Office 365 no es un PDF.");
  return pdf;
}

// docx: Uint8Array. env: función (nombre) => valor, o un objeto.
// Devuelve el PDF como Uint8Array, o lanza ErrorOffice365.
export async function docxAPdf(docx, env, f = fetch) {
  if (!office365Configurado(env)) {
    throw new ErrorOffice365("no_configurado", "La conversión a PDF con Office 365 no está configurada.");
  }
  const tok = await token(env, f);
  const base = unidad(env);
  const id = await subir(docx, base, tok, env, f);
  try {
    return await convertir(base, id, tok, f);
  } finally {
    // El Word no se queda en la carpeta de trabajo.
    try {
      const r = await f(`${base}/items/${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${tok}` },
      });
      await r.body?.cancel?.();
    } catch (_) { /* no tumba la conversión */ }
  }
}

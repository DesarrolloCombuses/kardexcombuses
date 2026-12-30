// Genera la citación a descargos en Word, con la hoja membrete de COMBUSES
// S.A. y el formato aprobado por Gestión Humana.
//
// POR QUÉ ESTO ES UNA FUNCIÓN Y NO CÓDIGO DEL NAVEGADOR
// El formato aprobado se produce con la librería `docx` montando el cuerpo
// dentro de Hoja_Membrete.docx (kit_citaciones_descargos). Eso es Node, y el
// ERP es una PWA estática servida desde GitHub Pages: no tiene dónde correr
// el generador. Acá sí. El navegador arma el JSON -- que es lo que el kit
// dice que le toca al programa -- y esta función devuelve el .docx.
//
// El PDF NO se dibuja acá: el kit exige que sea la conversión del .docx
// (LibreOffice o el propio Word), no un PDF hecho aparte. Hacer uno con una
// librería de PDF daría otro documento, con otras márgenes y otras fuentes,
// que es justo lo que Gestión Humana reportó. Con `formato: "pdf"` el Word
// que sale de acá se le pasa a Office 365, que lo convierte con el motor de
// Word (office365.js). Si Office 365 no está configurado, se dice (501) y el
// navegador ofrece descargar el Word para exportarlo a mano.
//
// PRIVILEGIOS: esta función NO usa la service_role key. Lee la hoja membrete
// con el token de quien llama, así que no puede alcanzar nada que esa cuenta
// no pueda leer por sí misma. Las evidencias llegan en el cuerpo de la
// petición, ya que el navegador tiene que rasterizar de todos modos las
// páginas de los PDF y los fotogramas de los videos.
import "@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "@supabase/supabase-js";
import { generarCuerpo } from "./cuerpo.js";
import { unirConMembrete } from "./membrete.js";
import { docxAPdf, ErrorOffice365, office365Configurado } from "./office365.js";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

// Dónde vive la hoja membrete. En un bucket privado y no en el repositorio:
// el repositorio es público y el membrete es con el que se firman los
// documentos oficiales de la empresa.
const BUCKET_FORMATOS = Deno.env.get("KARDEX_BUCKET_FORMATOS") || "formatos";
const RUTA_MEMBRETE = Deno.env.get("KARDEX_RUTA_MEMBRETE") || "citacion/Hoja_Membrete.docx";

// Topes. Una citación con seis fotos de celular cabe de sobra; lo que no
// cabe es un video entero mandado por error.
const MAX_EVIDENCIAS = 40;
const MAX_BYTES_EVIDENCIA = 8 * 1024 * 1024;
const MAX_BYTES_TOTAL = 24 * 1024 * 1024;
// La firma sale del PNG ya limpio y recortado de la ficha (js/firma-imagen.js
// la deja en 1200 px de ancho como mucho), asi que de 2 MB no pasa nunca. El
// tope esta por si alguien sube otra cosa en ese campo.
const MAX_BYTES_FIRMA = 2 * 1024 * 1024;

const env = (k: string) => Deno.env.get(k);

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Expose-Headers": "content-disposition",
};

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: CORS_HEADERS });
}

function debase64(s: string): Uint8Array {
  const limpio = String(s).replace(/^data:[^;]*;base64,/, "");
  const bin = atob(limpio);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// El kit nombra el archivo "Citacion_Descargos_{Nombre}_{Apellido1}_{Apellido2}".
// Acá el nombre viene como lo guarda el ERP (apellidos primero) y repartirlo
// en nombres y apellidos no se puede hacer bien -- hay nombres compuestos y
// apellidos de dos palabras. Se usa el nombre completo tal como está, sin
// tildes: el archivo se sigue identificando y no se inventa un orden.
function nombreArchivo(nombre: string, ext = "docx"): string {
  const limpio = nombre
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9 ]/g, " ")
    .trim().split(/\s+/).join("_");
  return `Citacion_Descargos_${limpio || "Trabajador"}.${ext}`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS_HEADERS });
  if (req.method !== "POST") return json({ ok: false, message: "Método no permitido." }, 405);

  const authHeader = req.headers.get("authorization") || "";
  if (!authHeader) return json({ ok: false, message: "Falta la sesión." }, 401);

  const caller = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
  });
  // Quien puede ver el proceso puede sacar su citación. Se preguntan las dos
  // cosas y basta una, que es lo mismo que hace sync-siniestros.
  //
  // Con solo la primera, esto rechazaba justo a quien cita a descargos:
  // `kardex_is_authorized()` es la lista corta de cuentas del ERP, y las
  // cuentas de Gestión Humana no están ahí -- entran por el permiso del
  // módulo. Veían el proceso en pantalla, le daban a descargar, y el
  // documento se moría acá con un 403 «No autorizado».
  //
  // El par de preguntas no deja un segundo muro mas adelante, en la policy
  // del bucket del membrete: quien pasa por `ver` la pasa por su mismo
  // término, y quien pasa por la lista corta la pasa por
  // `kardex_es_gestion_humana()`, que incluye a `kardex_is_authorized()`.
  const [autorizado, puedeVerProcesos] = await Promise.all([
    caller.rpc("kardex_is_authorized"),
    caller.rpc("kardex_tiene_permiso", {
      p_modulo: "procesos-disciplinarios",
      p_accion: "ver",
    }),
  ]);
  if (!autorizado.data && !puedeVerProcesos.data) {
    return json({ ok: false, message: "No autorizado." }, 403);
  }

  // deno-lint-ignore no-explicit-any
  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, message: "Body inválido." }, 400);
  }

  // La pantalla pregunta antes si puede ofrecer el PDF directo.
  if (body.consulta === "office365") {
    return json({ ok: true, office365: office365Configurado(env) });
  }

  const formato = body.formato === "pdf" ? "pdf" : "docx";
  if (formato === "pdf" && !office365Configurado(env)) {
    return json({
      ok: false,
      codigo: "office365_no_configurado",
      message: "La conversión a PDF con Office 365 todavía no está configurada. "
        + "Descarga el Word, expórtalo a PDF desde Word y súbelo.",
    }, 501);
  }

  const datos = body.datos;
  if (!datos || typeof datos !== "object") {
    return json({ ok: false, message: 'Falta "datos".' }, 400);
  }

  // Las evidencias llegan en base64 y se vuelven bytes antes de nada: si una
  // viene rota, se dice cuál, y no se genera media citación.
  const entradas = datos.evidencias || [];
  if (entradas.length > MAX_EVIDENCIAS) {
    return json({ ok: false, message: `Demasiadas evidencias (${entradas.length}); el tope es ${MAX_EVIDENCIAS}.` }, 400);
  }
  let total = 0;
  try {
    for (const e of entradas) {
      if (!e.base64) throw new Error(`la evidencia ${e.archivo || e.leyenda || "?"} llegó sin contenido`);
      e.datos = debase64(e.base64);
      delete e.base64;
      if (e.datos.length > MAX_BYTES_EVIDENCIA) {
        throw new Error(`la evidencia ${e.archivo || e.leyenda} pesa ${(e.datos.length / 1048576).toFixed(1)} MB y el tope por archivo es ${MAX_BYTES_EVIDENCIA / 1048576} MB`);
      }
      total += e.datos.length;
    }
  } catch (err) {
    return json({ ok: false, message: "No se pudieron leer las evidencias: " + (err as Error).message }, 400);
  }
  if (total > MAX_BYTES_TOTAL) {
    return json({ ok: false, message: `Las evidencias suman ${(total / 1048576).toFixed(1)} MB y el tope es ${MAX_BYTES_TOTAL / 1048576} MB.` }, 400);
  }

  // La firma escaneada de quien firma, cuando su ficha la tiene cargada.
  // Va aparte de las evidencias porque no es una prueba.
  //
  // Si viene rota, la citacion NO se cae: sale con la raya en blanco, que es
  // como ha salido siempre y se puede firmar a mano. Al reves -- negarse a
  // generarla -- se perderia el documento entero por el adorno.
  const fm = datos.firmante;
  if (fm?.firma?.base64) {
    try {
      const bytes = debase64(fm.firma.base64);
      if (bytes.length > MAX_BYTES_FIRMA) throw new Error("muy grande");
      fm.firma = { datos: bytes };
    } catch {
      fm.firma = null;
    }
  }

  // La hoja membrete, con el token de quien llama. Si esto falla, la citación
  // NO sale sin membrete: sale el error. Un documento sin membrete es
  // exactamente lo que Gestión Humana reportó como malo.
  const { data: archivo, error: errMembrete } = await caller.storage
    .from(BUCKET_FORMATOS).download(RUTA_MEMBRETE);
  if (errMembrete || !archivo) {
    return json({
      ok: false,
      message: `No se pudo leer la hoja membrete (${BUCKET_FORMATOS}/${RUTA_MEMBRETE}): `
        + (errMembrete?.message || "no está") + ". Sin ella la citación saldría sin el formato aprobado.",
    }, 502);
  }
  const membrete = new Uint8Array(await archivo.arrayBuffer());

  let final: Uint8Array;
  try {
    const cuerpo = await generarCuerpo(datos);
    final = await unirConMembrete(cuerpo, membrete);
  } catch (err) {
    return json({ ok: false, message: (err as Error).message || "No se pudo generar la citación." }, 400);
  }

  if (formato === "pdf") {
    try {
      const pdf = await docxAPdf(final, env);
      return new Response(pdf, {
        status: 200,
        headers: {
          ...CORS_HEADERS,
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${nombreArchivo(datos.trabajador?.nombre || "", "pdf")}"`,
        },
      });
    } catch (err) {
      const e = err as Error;
      return json({
        ok: false,
        codigo: e instanceof ErrorOffice365 ? `office365_${(e as ErrorOffice365).paso}` : "office365_error",
        message: e.message || "Office 365 no pudo convertir la citación a PDF.",
      }, 502);
    }
  }

  return new Response(final, {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": `attachment; filename="${nombreArchivo(datos.trabajador?.nombre || "")}"`,
    },
  });
});

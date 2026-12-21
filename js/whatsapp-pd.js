// Mandar por WhatsApp la notificación de un proceso disciplinario.
//
// QUÉ VIAJA, Y QUÉ NO. Viaja el LINK de la notificación, no el documento:
// WhatsApp no deja adjuntar un archivo desde un enlace, solo texto. Y además
// el link es mejor prueba que el archivo — la persona lo abre con su cédula,
// lee el documento y firma ahí mismo, y queda la hora del servidor, el
// aparato y la huella del documento exacto que vio. Un Word mandado por chat
// no deja constancia de que lo haya abierto.
//
// POR QUÉ UN ENLACE wa.me Y NO EL ENVÍO AUTOMÁTICO. El envío automático
// (WATI) lleva desde el 12 de diciembre esperando una plantilla aprobada por
// Meta, y no depende de nosotros. Un enlace wa.me abre el WhatsApp de quien
// está en la pantalla, con el número y el texto ya puestos, y lo manda él.
// No necesita plantilla, ni aprobación, ni credenciales. Cuando Meta apruebe
// la plantilla, el envío automático entra por su lado y esto sigue sirviendo
// para reenviar a mano.
//
// EL MENSAJE NO CUENTA DE QUÉ SE TRATA, por la misma razón que el de WATI:
// un link que llega por WhatsApp puede reenviarse, y no debe delatar que
// alguien tiene un proceso disciplinario. Tampoco lleva el nombre: el
// remitente ya se identifica, y el documento no se abre sin la cédula.
const WhatsappPD = {
  PREFIJO_PAIS: '57',

  // Devuelve null si el número no es un celular colombiano. El servidor ya
  // lo normaliza, pero esto es lo que decide si se pinta el botón o no.
  url(celular, texto) {
    const cel = String(celular || '').replace(/\D/g, '');
    if (!/^3\d{9}$/.test(cel)) return null;
    return `https://wa.me/${this.PREFIJO_PAIS}${cel}?text=${encodeURIComponent(texto)}`;
  },

  texto(urlNotificacion) {
    return 'COMBUSES S.A. le comparte un documento para su lectura y firma. '
      + 'Ábralo con su número de cédula:\n'
      + `${urlNotificacion}\n\n`
      + 'El enlace vence en 30 días.';
  },

  // De dónde salió el número, para decírselo a quien manda el mensaje: si es
  // el del expediente puede tener meses, y conviene que lo sepa antes de
  // mandarlo y no después de que nadie conteste.
  fuenteTexto(fuente) {
    return {
      agenda: 'el número que confirmó en el biométrico',
      hoja_de_vida: 'el número de la hoja de vida',
      expediente: 'el número que quedó en el expediente, puede estar viejo',
    }[fuente] || 'el número registrado';
  },

  // Abre WhatsApp con el mensaje listo. Devuelve false si no se pudo, para
  // que quien llama ofrezca copiar el link a mano en vez de dejarlo sin
  // salida.
  //
  // `datos` es lo que devuelve DB.getWhatsappProceso().
  abrir(datos, urlNotificacion) {
    if (!datos || !datos.ok) return false;
    const url = this.url(datos.celular, this.texto(urlNotificacion));
    if (!url) return false;
    // noopener: wa.me es un sitio ajeno y no tiene por qué recibir una
    // referencia a la pestaña del ERP.
    const w = window.open(url, '_blank', 'noopener');
    return !!w;
  },

  // Lo que se le dice al usuario antes de abrir, para que confirme a dónde
  // va. Nunca escribe el número completo: solo el tapado que manda el
  // servidor.
  confirmacion(datos) {
    const aviso = datos.difiere_del_expediente
      ? '\n\nOJO: este número es distinto al que quedó guardado en el expediente. '
        + 'Se usa este porque es el más reciente.'
      : '';
    return `Se va a abrir WhatsApp para mandarle el link al ${datos.tapado} `
      + `(${this.fuenteTexto(datos.fuente)}).${aviso}\n\n`
      + 'El mensaje queda escrito; lo mandas tú desde tu WhatsApp. '
      + 'El documento no se adjunta: va el link, que es el que deja constancia '
      + 'de que lo abrió y lo firmó.\n\n¿Abrir WhatsApp?';
  },
};

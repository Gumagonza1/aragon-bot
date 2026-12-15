'use strict';
// ─── LOS DOCUMENTOS QUE SÍ SE LEEN ──────────────────────────────────────────
//
// Los mensajes de tipo "document" se ignoraban todos. Pero hay bancos que
// comparten el comprobante de la transferencia como PDF, no como imagen. El
// 12-dic-2026 una clienta mandó «comprobante_de_la_transaccion_….pdf» (Banamex)
// con «Listo», el bot ni lo vio y el ticket 5216 se quedó esperando la captura
// sin ir a la cocina hasta que se mandó a mano.
//
// Ahora un PDF, o una foto mandada como documento, pasa como adjunto y la IA lo
// lee. Lo demás (Word, Excel, comprimidos…) se sigue ignorando.

// Gemini acepta hasta 20 MB por petición y el archivo va en base64 (crece ~33 %).
const DOCUMENTO_MAX_BYTES = 10 * 1024 * 1024;

const ETIQUETA_PDF = '[PDF ADJUNTO]';

const RE_PDF    = /^application\/pdf\b/i;
const RE_IMAGEN = /^image\//i;

/** El mimetype del mensaje de whatsapp-web.js (viene en _data). */
function mimeDe(msg) {
    return String(msg?._data?.mimetype || msg?.mimetype || '').trim();
}

/**
 * ¿Este documento se lee? Solo PDF o imagen y que no pase del límite. Si no
 * se sabe el tamaño, se intenta: la descarga ya tiene su propio límite de tiempo.
 */
function seLee(msg) {
    const mime = mimeDe(msg);
    if (!RE_PDF.test(mime) && !RE_IMAGEN.test(mime)) return false;
    const tam = Number(msg?._data?.size ?? msg?.size ?? 0);
    return !(tam > DOCUMENTO_MAX_BYTES);
}

/** ¿El medio descargado es un PDF? */
function esPdf(mimetype) {
    return RE_PDF.test(String(mimetype || '').trim());
}

/**
 * Lo que se le dice a la IA del PDF. Sin esto la regla del prompt ("solo una
 * [IMAGEN ADJUNTA] puede ser la captura") lo dejaría fuera.
 */
function instruccionPdf(nombreArchivo) {
    const nombre = String(nombreArchivo || '').replace(/[\r\n"«»]/g, ' ').trim().slice(0, 120);
    return `\n📄 INSTRUCCIÓN: El cliente mandó un PDF${nombre ? ` («${nombre}»)` : ''}. Léelo como una imagen que el cliente manda ([IMAGEN ADJUNTA]): si es el comprobante de una transferencia, cuenta igual que la captura y aplica <transferencia>. Si es otra cosa, responde a lo que contiene.`;
}

module.exports = { seLee, esPdf, instruccionPdf, ETIQUETA_PDF, DOCUMENTO_MAX_BYTES };

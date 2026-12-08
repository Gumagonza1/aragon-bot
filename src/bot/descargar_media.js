'use strict';

/**
 * descargar_media.js
 * Descarga el adjunto (imagen / nota de voz / sticker) de un mensaje de
 * whatsapp-web.js con reintentos.
 *
 * downloadMedia() se cuelga indefinidamente sin lanzar, o devuelve un objeto
 * vacío, de forma intermitente con ciertos medios. Ambos casos se tratan como
 * fallo reintentable: un segundo o tercer intento normalmente sí devuelve el
 * archivo. Cada intento tiene su propio timeout y entre intentos hay una espera
 * creciente.
 *
 * Desde oct-2026 el downloadMedia() de whatsapp-web.js 1.34.x truena siempre: el
 * WhatsApp Web que corre (2.3000.1049192303) rechaza su llamada a
 * downloadAndMaybeDecrypt con "InvalidMediaFileType: Unexpected mimetype
 * application/octet-stream for media type image" (en el log solo se ve "t").
 * Las 15 imágenes/stickers del 2 al 6-oct fallaron los 3 intentos. WhatsApp sí
 * descarga y descifra el archivo; lo deja en su caché en memoria. Por eso se
 * lee de ahí, igual que hace whatsapp-web.js en main (resolveMediaBlob, jun-2026).
 * Si la página ya no tiene ese caché, se cae al downloadMedia() de la librería.
 */

const MEDIA_MAX_INTENTOS = 3;
const MEDIA_TIMEOUT_MS = 25000;
const MEDIA_ESPERA_ENTRE_INTENTOS_MS = 2000;

/** Promise.race contra un timeout; limpia su propio setTimeout al terminar. */
function conTimeout(promesa, ms, mensajeError) {
    let t;
    const limite = new Promise((_, reject) => {
        t = setTimeout(() => reject(new Error(mensajeError)), ms);
    });
    return Promise.race([promesa, limite]).finally(() => clearTimeout(t));
}

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * WhatsApp Web cambió el nombre de id._serialized a id.$1. index.js ya copia
 * $1 a _serialized al recibir el mensaje; aquí se acepta cualquiera de los dos.
 */
function idDelMensaje(msg) {
    return msg?.id?._serialized || msg?.id?.$1 || null;
}

/**
 * Corre dentro de la página de WhatsApp Web (puppeteer la serializa: no puede
 * usar nada de fuera). Pide a WhatsApp que descargue el medio y lo lee de su
 * caché en memoria, ya descifrado.
 */
async function leerMedioEnLaPagina(msgId) {
    const { Msg } = window.require('WAWebCollections');
    const msg = Msg.get(msgId) || (await Msg.getMessagesById([msgId]))?.messages?.[0];
    // REUPLOADING: el medio expiró en el servidor y el cliente tendría que reenviarlo.
    if (!msg || !msg.mediaData || msg.mediaData.mediaStage === 'REUPLOADING') return null;

    await msg.downloadMedia({ downloadEvenIfExpensive: true, rmrReason: 1, isUserInitiated: true });
    const etapa = msg.mediaData.mediaStage || '';
    if (etapa.includes('ERROR') || etapa === 'FETCHING') return null;

    const blob = window.require('WAWebMediaInMemoryBlobCache').InMemoryMediaBlobCache.get(msg.mediaObject?.filehash)
        || msg.mediaObject?.mediaBlob?.forceToBlob();
    if (!blob) return null;

    const data = await new Promise((resolve, reject) => {
        const lector = new FileReader();
        lector.onload = () => resolve(String(lector.result).split(',')[1] || '');
        lector.onerror = () => reject(lector.error);
        lector.readAsDataURL(blob);
    });
    return { data, mimetype: msg.mimetype, filename: msg.filename, filesize: msg.size };
}

/**
 * Un intento de descarga: primero del caché de la página; si no hay página, no
 * hay caché o no trae nada, con el downloadMedia() de la librería.
 */
async function descargarUnaVez(msg, log, chatId) {
    const pagina = msg?.client?.pupPage;
    const id = idDelMensaje(msg);
    if (pagina && id) {
        try {
            const media = await pagina.evaluate(leerMedioEnLaPagina, id);
            if (media && media.data && media.mimetype) return media;
        } catch (e) {
            log(`⚠️ [${chatId}] No se pudo leer el medio del caché de WhatsApp: ${e.message}`);
        }
    }
    return msg.downloadMedia();
}

/**
 * Descarga el medio de un mensaje reintentando ante cuelgues o respuestas vacías.
 * Nunca lanza: devuelve el MessageMedia o null si se agotan los intentos.
 *
 * @param {{ downloadMedia: Function }} msg  Mensaje de whatsapp-web.js.
 * @param {string} chatId  Identificador de la conversación (solo para logs).
 * @param {object} [opts]
 * @param {number} [opts.intentos]   Nº de intentos (default MEDIA_MAX_INTENTOS).
 * @param {number} [opts.timeoutMs]  Timeout por intento (default MEDIA_TIMEOUT_MS).
 * @param {number} [opts.esperaMs]   Espera base entre intentos, se multiplica por el nº de intento.
 * @param {(msg: string) => void} [opts.log]  Sink de logs (default console.log).
 * @returns {Promise<object|null>}
 */
async function descargarMediaConReintentos(msg, chatId, opts = {}) {
    const intentos = opts.intentos ?? MEDIA_MAX_INTENTOS;
    const timeoutMs = opts.timeoutMs ?? MEDIA_TIMEOUT_MS;
    const esperaMs = opts.esperaMs ?? MEDIA_ESPERA_ENTRE_INTENTOS_MS;
    const log = opts.log ?? console.log;

    for (let i = 1; i <= intentos; i++) {
        try {
            // IIFE async: convierte un throw síncrono de downloadMedia() en rechazo.
            const media = await conTimeout(
                descargarUnaVez(msg, log, chatId),
                timeoutMs,
                `Timeout al descargar el medio adjunto (intento ${i}/${intentos})`
            );
            if (media && media.data && media.mimetype) {
                if (i > 1) log(`✅ [${chatId}] Medio descargado en el intento ${i}/${intentos}`);
                return media;
            }
            log(`⚠️ [${chatId}] downloadMedia devolvió vacío (intento ${i}/${intentos})`);
        } catch (e) {
            log(`⚠️ [${chatId}] Falló descarga del medio (intento ${i}/${intentos}): ${e.message}`);
        }
        if (i < intentos) await dormir(esperaMs * i);
    }
    return null;
}

module.exports = {
    descargarMediaConReintentos,
    idDelMensaje,
    leerMedioEnLaPagina,
    MEDIA_MAX_INTENTOS,
    MEDIA_TIMEOUT_MS,
    MEDIA_ESPERA_ENTRE_INTENTOS_MS,
};

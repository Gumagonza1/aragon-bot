'use strict';

/**
 * deteccion_pausa.js
 * Decide si un mensaje `fromMe` (saliente de la cuenta del bot) que NO se
 * reconoció como eco directo debe pausar el chat por "un humano contestó
 * manualmente desde la sesión del bot".
 *
 * El problema: WhatsApp devuelve cada mensaje que el bot envía como evento
 * `message_create`. El bot los reconoce comparando el texto contra los últimos
 * que mandó. Ese match falla en varios casos que NO son un humano:
 *   - replay de sincronización tras reiniciar (lista de enviados vacía)
 *   - duplicado por reintento de envío tras un error de Chrome post-envío
 *   - re-emisión del mismo saliente con distinto direccionamiento LID (@lid vs @c.us)
 * En todos esos, pausar el chat es un falso positivo que deja al cliente sin bot.
 */

// Antigüedad (s) a partir de la cual un fromMe se considera replay de sync y no un
// mensaje real (un mensaje real llega en segundos; un replay trae timestamp viejo).
const MAX_ANTIGUEDAD_FROMME_S = 90;

// Ventana (ms) tras un saliente propio confirmado en la que otro fromMe no
// reconocido se toma como eco/duplicado/re-emisión del bot, no como un humano.
// Un humano que toma el chat lo hace tras leer la conversación, mucho después.
const GRACIA_ECO_MS = 12000;

// Segundos tras arrancar el proceso en los que la sync de WhatsApp re-emite
// salientes recientes que aún no están en la lista de enviados: no pausar por esos.
const WARMUP_POST_ARRANQUE_S = 120;

/**
 * @param {object} p
 * @param {number} p.ahoraMs           Date.now() del momento de evaluar.
 * @param {number} [p.msgTimestampSec] msg.timestamp de whatsapp-web.js (segundos Unix).
 * @param {number} p.botStartSec       Unix (s) de arranque del proceso.
 * @param {number} [p.ultimoEnvioBotMs] Date.now() del último saliente propio confirmado a ese chat (0 si ninguno).
 * @returns {'pausar'|'replay_historico'|'ventana_eco'|'warmup'}
 */
function decidirFromMeNoReconocido({ ahoraMs, msgTimestampSec, botStartSec, ultimoEnvioBotMs = 0 }) {
    const nowSec = Math.floor(ahoraMs / 1000);

    if (msgTimestampSec && (nowSec - msgTimestampSec) > MAX_ANTIGUEDAD_FROMME_S) {
        return 'replay_historico';
    }
    if (ahoraMs - (ultimoEnvioBotMs || 0) < GRACIA_ECO_MS) {
        return 'ventana_eco';
    }
    if (nowSec - botStartSec < WARMUP_POST_ARRANQUE_S) {
        return 'warmup';
    }
    return 'pausar';
}

module.exports = {
    decidirFromMeNoReconocido,
    MAX_ANTIGUEDAD_FROMME_S,
    GRACIA_ECO_MS,
    WARMUP_POST_ARRANQUE_S,
};

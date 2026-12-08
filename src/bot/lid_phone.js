'use strict';

/**
 * lid_phone.js
 * Resuelve el teléfono real detrás de un chat @lid de WhatsApp.
 *
 * POR QUÉ
 * -------
 * WhatsApp entrega los mensajes con un LID (id anónimo, 13-15 dígitos). Para el
 * recibo de Loyverse, el aviso al admin y la cola de entregas hace falta el
 * teléfono de verdad.
 *
 * `msg.getContact()` NO basta: cuando el store de WhatsApp todavía no conoce el
 * teléfono detrás del LID, `contact.number` y `contact.id.user` devuelven el
 * propio LID. Guardarlo como "teléfono" produce un self-map (LID → LID@c.us) que
 * es peor que no tener nada: `sendMessage` a ese @c.us inventado falla en
 * silencio. Por eso se usa primero `client.getContactLidAndPhone()`, que consulta
 * el store y, si hace falta, al servidor.
 */

// Normaliza "12345@c.us" / "12345@s.whatsapp.net" / "12345" → "12345".
function soloDigitos(x) {
    return String(x ?? '').replace(/@.*$/, '').replace(/\D/g, '');
}

/**
 * ¿`digitos` parece un teléfono mexicano y NO el LID?
 * MX: 10 locales, o 12-13 con lada (52 / 521 + 10). Los LIDs rondan 13-15, así
 * que el rango se solapa en 13 — por eso además se exige lada 52 y que no sea
 * igual al LID.
 */
function esTelefonoPlausible(digitos, lidDigits = '') {
    const d = soloDigitos(digitos);
    if (!d) return false;
    if (d === soloDigitos(lidDigits)) return false;      // es el propio LID
    if (d.length === 10) return true;                     // local
    if (d.length === 12 || d.length === 13) return /^52/.test(d);
    return false;
}

/**
 * @param {object} client  cliente de whatsapp-web.js
 * @param {string} lidChatId  "<lid>@lid"
 * @param {object} [opts]
 * @param {object} [opts.msg]  mensaje entrante — para el fallback getContact()
 * @param {Function} [opts.conTimeout]  wrapper (promesa, ms, msg) => Promise
 * @param {number} [opts.timeoutMs]
 * @returns {Promise<string|null>}  "<telefono>@c.us" o null
 */
async function resolverLidAPhone(client, lidChatId, opts = {}) {
    const { msg = null, timeoutMs = 8000 } = opts;
    const conTimeout = opts.conTimeout || ((p) => p);
    const lidDigits = soloDigitos(lidChatId);

    // 1. API dedicada LID→PN (store + query al servidor si hace falta).
    if (client && typeof client.getContactLidAndPhone === 'function') {
        try {
            const raw = client.getContactLidAndPhone([lidChatId]);
            if (raw && typeof raw.catch === 'function') raw.catch(() => {}); // no dejar rechazo tardío suelto
            const arr = await conTimeout(raw, timeoutMs, 'timeout getContactLidAndPhone');
            const pn = Array.isArray(arr) && arr[0] && arr[0].pn;
            const d = soloDigitos(pn);
            if (esTelefonoPlausible(d, lidDigits)) return `${d}@c.us`;
        } catch (_) { /* sigue al fallback */ }
    }

    // 2. Fallback: el contacto del mensaje. Se prueban .number y .id.user, pero
    //    ambos pasan por esTelefonoPlausible: para un LID sin resolver los dos
    //    traen el propio LID y quedan descartados. Cuando el store SÍ conoce el
    //    teléfono, getContactModel deja el teléfono en .id.user.
    if (msg && typeof msg.getContact === 'function') {
        try {
            const raw = msg.getContact();
            if (raw && typeof raw.catch === 'function') raw.catch(() => {});
            const c = await conTimeout(raw, timeoutMs, 'timeout getContact') || {};
            for (const cand of [c.number, c.id && c.id.user]) {
                const d = soloDigitos(cand);
                if (esTelefonoPlausible(d, lidDigits)) return `${d}@c.us`;
            }
        } catch (_) { /* nada */ }
    }

    return null;
}

module.exports = { soloDigitos, esTelefonoPlausible, resolverLidAPhone };

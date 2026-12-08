'use strict';
// ─── CUANDO EL TURNO TRUENA ──────────────────────────────────────────────────
//
// Al cliente no se le dice nada ni se le pone ❌ (Antonio, 20-nov-2026): la IA
// ya tuvo su reintento (reintento_ia.js) y una persona lo toma.
//
// Hasta el 7-dic-2026 solo el timeout pausaba el chat y quedaba anotado en
// intervenciones_humanas.json. Un error de otro tipo solo mandaba un aviso: el
// 26-nov a las 21:05 dos pedidos completos tronaron así, el chat no se pausó,
// no quedaron en la lista y en caja los capturaron hasta las 21:44. Desde
// entonces (Antonio), timeout o error, si el cliente se quedó sin respuesta el
// chat se pausa y queda anotado. Si el error vino DESPUÉS de mandarle la
// respuesta (p. ej. al pedir el cobro CoDi), ya se le contestó: solo se avisa.

/**
 * @param {object}  p
 * @param {string}  p.mensajeError  e.message del error
 * @param {boolean} p.respondido    ya se le mandó la respuesta de este turno
 * @returns {{pausar: boolean, esTimeout: boolean, motivo: string}}
 */
function decidir({ mensajeError = '', respondido = false } = {}) {
    const esTimeout = String(mensajeError).includes('Timeout');
    return {
        pausar: !respondido,
        esTimeout,
        motivo: esTimeout ? 'timeout IA' : 'error de la IA',
    };
}

/** El aviso para el admin, según lo que decidió decidir(). */
function aviso({ pausar, esTimeout, nombre, chatId, textoCliente = '', mensajeError = '', resumen = '' }) {
    if (!pausar) {
        return `💥 Error con ${nombre} (${chatId}) después de contestarle; el chat sigue activo\n` +
            `Error: ${mensajeError}`;
    }
    const lineas = [`${esTimeout ? '⏱️ *TIMEOUT → AYUDA*' : '💥 *ERROR DE LA IA → AYUDA*'} 👤 ${nombre} ` +
        '(chat pausado; al cliente no se le dijo nada)'];
    if (!esTimeout) {
        lineas.push(`Mensaje del cliente: "${String(textoCliente).slice(0, 200)}"`);
        lineas.push(`Error: ${mensajeError}`);
    }
    if (resumen) lineas.push(resumen);
    return lineas.join('\n');
}

module.exports = { decidir, aviso };

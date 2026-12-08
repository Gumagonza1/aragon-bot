'use strict';
// ─── UN REINTENTO CUANDO LA IA FALLA ─────────────────────────────────────────
//
// Si la IA truena o se satura (la cadena de modelos de cadena_modelos.js ya
// probó los tres), se vuelve a pedir una vez unos segundos después. Si falla
// otra vez, el error sigue su camino: al cliente no se le manda nada y se le
// avisa al admin (Antonio, 20-nov-2026: fuera el "Lo sentimos, tuve un
// problema…" y la reacción ❌).

const ESPERA_REINTENTO_MS = 5000;

const dormirDeVerdad = ms => new Promise(r => setTimeout(r, ms));

/**
 * Corre [fn]; si lanza, espera y la corre otra vez. El segundo error se lanza.
 * @param {() => Promise<any>} fn
 * @param {object} [op]
 * @param {number} [op.esperaMs]
 * @param {(ms: number) => Promise<void>} [op.dormir]
 */
async function conReintento(fn, { esperaMs = ESPERA_REINTENTO_MS, dormir = dormirDeVerdad, log = console } = {}) {
    try {
        return await fn();
    } catch (e) {
        log.log(`🔁 La IA falló (${e.message}); se reintenta en ${Math.round(esperaMs / 1000)} s`);
        await dormir(esperaMs);
        return fn();
    }
}

module.exports = { conReintento, ESPERA_REINTENTO_MS };

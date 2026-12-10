'use strict';
// ─── CUÁNDO SE SUELTAN A LA IA LOS MENSAJES DE UN CLIENTE ────────────────────
//
// Los mensajes que un cliente manda seguidos se juntan y se contestan una vez.
// Antes cada mensaje volvía a empezar la espera de 15 s, contada además desde
// que el bot terminaba de prepararlo (bajar la foto, el audio): quien escribía en
// tres mensajes esperaba 15 s después del último. Desde el 9-dic-2026 (Antonio)
// los 15 s cuentan desde que llegó el primer mensaje y ya no vuelven a empezar.
// Lo que llegue en ese rato va en el mismo turno.
//
// Un mensaje que todavía se está preparando cuando se cumplen los 15 s detiene
// el turno hasta que termina, para no soltar el buzón sin su foto o su audio; si
// se tarda más de MAX_PREPARAR_MS ya no lo detiene (así se portaba antes cuando
// algo se colgaba). Lo que llega después de soltar el turno abre otra ventana; si
// la IA todavía no contestaba, turno_en_curso.js junta los dos turnos en uno.

const ESPERA_MS = 15000;
const MAX_PREPARAR_MS = 30000;

/**
 * @param {object} [opts]
 * @param {number} [opts.esperaMs]       cuánto se juntan los mensajes desde el primero
 * @param {number} [opts.maxPrepararMs]  lo más que un mensaje en preparación detiene el turno
 */
function crearVentana(opts = {}) {
    const esperaMs = opts.esperaMs ?? ESPERA_MS;
    const maxPrepararMs = opts.maxPrepararMs ?? MAX_PREPARAR_MS;
    const ventanas = new Map(); // chatId → { limite, preparando: Map(ficha → inicio) }
    let fichas = 0;

    /**
     * Llegó un mensaje del chat a la hora `llegada` (ms). Abre la ventana si no hay
     * una y anota el mensaje como en preparación. Devuelve su ficha para listo().
     */
    function llego(chatId, llegada) {
        let v = ventanas.get(chatId);
        // Una ventana que se pasó de largo sin soltarse (el mensaje salió por otro
        // camino y no puso temporizador) no se hereda: se abre otra.
        if (v && llegada > v.limite + maxPrepararMs) v = null;
        if (!v) {
            v = { limite: llegada + esperaMs, preparando: new Map() };
            ventanas.set(chatId, v);
        }
        const ficha = ++fichas;
        v.preparando.set(ficha, llegada);
        return ficha;
    }

    /** El mensaje de esa ficha ya está en el buzón. */
    function listo(chatId, ficha) {
        const v = ventanas.get(chatId);
        if (v) v.preparando.delete(ficha);
    }

    /**
     * Cuánto falta (ms) para soltar el turno: hasta el límite de la ventana y, si
     * algún mensaje se sigue preparando, hasta que termine o se le acabe el tope.
     * 0 = ya se puede soltar. Sin ventana abierta también es 0.
     */
    function falta(chatId, ahora) {
        const v = ventanas.get(chatId);
        if (!v) return 0;
        let hasta = v.limite;
        for (const inicio of v.preparando.values()) {
            // Pasado su tope, un mensaje que se sigue preparando ya no detiene nada.
            if (ahora < inicio + maxPrepararMs) hasta = Math.max(hasta, inicio + maxPrepararMs);
        }
        return Math.max(0, hasta - ahora);
    }

    /** El turno se soltó: el siguiente mensaje abre otra ventana. */
    function solto(chatId) {
        ventanas.delete(chatId);
    }

    return { llego, listo, falta, solto };
}

module.exports = { crearVentana, ESPERA_MS, MAX_PREPARAR_MS };

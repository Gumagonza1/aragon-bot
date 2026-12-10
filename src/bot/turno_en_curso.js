'use strict';
// ─── EL CLIENTE ESCRIBE MIENTRAS EL BOT PIENSA ───────────────────────────────
//
// Los mensajes de un cliente se juntan 15 s (ventana_mensajes.js) y luego van a la
// IA, que tarda unos segundos más. Si en esos segundos el cliente escribía otra
// vez, el bot contestaba los dos por separado: la primera respuesta ya no sabía
// lo nuevo. En sep–oct 2026 pasó en 5 de 100 pláticas: la misma pregunta dos
// veces, o un "¡Hola! Buenas tardes" después de haber anotado el pedido.
//
// Ahora el turno que está pensando queda "obsoleto" al llegar otro mensaje: su
// respuesta se tira sin mandarse y lo que traía vuelve al buzón, para que el
// siguiente turno conteste todo junto. Una vez que el turno empezó a contestar
// (comprometido) ya no se tira: lo que llegue después es un turno normal.

function crearTurnos() {
    const enCurso = new Map(); // chatId → turno

    /** El buffer soltó los mensajes de este chat y van a la IA. */
    function empezar(chatId, datos) {
        const turno = { ...datos, obsoleto: false, comprometido: false };
        enCurso.set(chatId, turno);
        return turno;
    }

    /** Llegó otro mensaje del chat. true si había un turno pensando y ya no contesta. */
    function llegoOtro(chatId) {
        const turno = enCurso.get(chatId);
        if (!turno || turno.comprometido || turno.obsoleto) return false;
        turno.obsoleto = true;
        return true;
    }

    const esElActual = (chatId, turno) => enCurso.get(chatId) === turno;

    function terminar(chatId, turno) {
        if (enCurso.get(chatId) === turno) enCurso.delete(chatId);
    }

    return { empezar, llegoOtro, esElActual, terminar };
}

/**
 * Qué hace un turno al volver de la IA.
 * @returns {'seguir'|'tirar'|'devolver'}
 *   seguir:   contesta normal
 *   tirar:    no contesta; otro turno ya trae su mensaje o el chat se pausó
 *   devolver: no contesta; lo suyo vuelve al buzón del siguiente turno
 */
function destino({ obsoleto, esElActual, hayBuzon, pausado }) {
    if (!obsoleto) return 'seguir';
    // El siguiente turno ya arrancó (la IA tardó más que el buffer): su
    // historial ya trae el mensaje de este, que se anotó antes de la llamada.
    if (!esElActual) return 'tirar';
    if (hayBuzon) return 'devolver';
    if (pausado) return 'tirar';
    // El mensaje que llegó no traía nada que contestar: nadie más va a
    // contestar este, así que sigue.
    return 'seguir';
}

/** El historial sin la línea del cliente que anotó este turno, o null si ya no es la última. */
function quitarLineaFinal(historial, linea) {
    const fin = `${linea}\n`;
    if (!linea || typeof historial !== 'string' || !historial.endsWith(fin)) return null;
    return historial.slice(0, -fin.length);
}

/**
 * Pasa lo del turno al buzón del siguiente, delante de lo nuevo. El texto solo
 * si se pudo sacar del historial: si no, la IA lo vería dos veces.
 */
function devolverAlBuzon(turno, buzon, { conTexto }) {
    if (conTexto) {
        buzon.texto = ` ${turno.texto || ''}${buzon.texto || ''}`;
        buzon.info = `${turno.info || ''}${buzon.info || ''}`;
    }
    if (!buzon.imagen && turno.imagen) buzon.imagen = turno.imagen;
    return buzon;
}

module.exports = { crearTurnos, destino, quitarLineaFinal, devolverAlBuzon };

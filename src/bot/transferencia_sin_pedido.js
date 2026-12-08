'use strict';
// ─── "¡TRANSFERENCIA RECIBIDA!" SIN NADA QUE PAGAR ───────────────────────────
//
// 24-nov-2026: un cliente nuevo mandó una foto como primer mensaje y la IA
// contestó "¡Transferencia recibida! Muchas gracias. 🌮 ¿Qué te gustaría
// ordenar?". No había pedido, ni cuenta, ni datos bancarios: no podía haber
// transferencia. El cliente ya no volvió a escribir.
//
// Una transferencia solo puede llegar si en la sesión ya se habló de pagar así
// (la pregunta del pago, los datos bancarios, "PAGO: Transferencia"), si hay un
// ticket de la sesión esperando la captura, si el cliente lo dice en el mismo
// mensaje ("ya te transferí"), o si esta misma respuesta confirma la orden. Sin
// nada de eso, la frase es falsa: se pide otra respuesta con un aviso, y si la
// IA insiste, se quita la frase. Ante la duda, se deja pasar: callar una
// transferencia de verdad es peor que no detectar una falsa.

const { RE_RECIBIDA } = require('./captura_transferencia');

const MARCA_SESION = '--- NUEVA SESIÓN';
const RE_PAGO_POR_TRANSFERENCIA = /transfer|CLABE|dep[oó]sit/i;
const RE_ORDEN = /ORDEN CONFIRMADA/i;

// La frase y su "Muchas gracias" pegado, con su emoji si lo trae.
const RE_FRASE = /¡?\s*Transferencia recibida\s*[!.]*\s*(?:¡?\s*Muchas gracias\s*[!.]*\s*)?(?:🌮\s*)?/gi;

const AVISO = '\n⚠️ INSTRUCCIÓN: En esta plática NO hay ningún pedido esperando pago por transferencia. ' +
    'PROHIBIDO decir "Transferencia recibida". Si la imagen parece un comprobante de pago, pregunta ' +
    'amablemente de qué pedido es. Si es otra cosa (un producto, el menú, un estado, una foto), contesta ' +
    'a lo que muestra y ayúdale a pedir.';

/** Lo del historial que es de la sesión en curso. */
function sesionActual(historial) {
    const h = String(historial || '');
    const i = h.lastIndexOf(MARCA_SESION);
    return i >= 0 ? h.slice(i) : h;
}

/**
 * ¿La respuesta da por recibida una transferencia que no puede existir?
 * @param {object} p
 * @param {string} p.textoIA       la respuesta de la IA
 * @param {string} p.textoCliente  lo que mandó el cliente en este turno
 * @param {string} p.historial     historial completo del cliente
 * @param {Array<{metodo:string, pagado:boolean|number}>} [p.tickets] los de la sesión
 */
function esFalsa({ textoIA, textoCliente = '', historial = '', tickets = [] } = {}) {
    const ia = String(textoIA || '');
    if (!RE_RECIBIDA.test(ia)) return false;
    if (RE_ORDEN.test(ia)) return false;
    if ((tickets || []).some(t => t?.metodo === 'transferencia' && !t.pagado)) return false;
    if (RE_PAGO_POR_TRANSFERENCIA.test(String(textoCliente || ''))) return false;
    return !RE_PAGO_POR_TRANSFERENCIA.test(sesionActual(historial));
}

/** El prompt con el aviso justo antes de que conteste el bot. */
function conAviso(contenido) {
    const agregar = p => (/Bot:\s*$/.test(p) ? p.replace(/Bot:\s*$/, `${AVISO}\nBot:`) : `${p}${AVISO}`);
    return Array.isArray(contenido) ? [agregar(String(contenido[0])), ...contenido.slice(1)] : agregar(String(contenido));
}

/** Último recurso: la respuesta sin la frase. */
function quitarFrase(texto) {
    return String(texto || '').replace(RE_FRASE, '').replace(/^\s+/, '');
}

module.exports = { esFalsa, conAviso, quitarFrase, sesionActual, AVISO };

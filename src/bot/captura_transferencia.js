'use strict';
// ─── LA CAPTURA DE LA TRANSFERENCIA ─────────────────────────────────────────
//
// Con transferencia el pedido no se prepara hasta que llega la captura: el
// ticket se queda sin ir a la cocina y el tiempo estimado sale con la captura.
// Pero a veces la captura llega en el mismo turno en que se confirma la orden
// ("¡Transferencia recibida!" y luego ORDEN CONFIRMADA en la misma respuesta).
// Lo que suelta los tickets que esperaban la captura corre antes de crear el
// ticket, así que no encontraba nada, y el ticket nuevo se quedaba esperando
// una captura que ya había llegado. 21-nov-2026, ticket 5025: se registró en
// Loyverse y no se imprimió hasta que se mandó a mano.

const RE_RECIBIDA = /Transferencia recibida/i;
// El comprobante en PDF (documento_adjunto.js) cuenta igual que la imagen:
// 12-dic-2026, ticket 5216.
const RE_IMAGEN = /\[(?:IMAGEN ADJUNTA|PDF ADJUNTO)\]/;

/**
 * ¿Llegó la captura en este turno? La IA la da por recibida y el cliente mandó
 * una imagen o un PDF. Sin adjunto no cuenta: el 3-oct-2026 la IA dio por
 * recibida una transferencia porque el cliente citó el número de cuenta.
 * @param {string} textoIA      la respuesta de la IA
 * @param {string} textoCliente lo que mandó el cliente en este turno
 */
function enEsteTurno(textoIA, textoCliente) {
    return RE_RECIBIDA.test(String(textoIA || '')) && RE_IMAGEN.test(String(textoCliente || ''));
}

/**
 * ¿El ticket recién creado se queda sin ir a la cocina hasta la captura?
 * Sin la tabla de la sesión no habría con qué mandarlo después: va de una vez.
 */
function esperaCaptura({ metodo, hayTabla, capturaRecibida }) {
    return metodo === 'transferencia' && !!hayTabla && !capturaRecibida;
}

module.exports = { enEsteTurno, esperaCaptura, RE_RECIBIDA };

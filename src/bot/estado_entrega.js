'use strict';
// ─── CÓMO VA EL PEDIDO ───────────────────────────────────────────────────────
//
// Cuando el cliente preguntaba "¿ya viene?" después de confirmar, la IA
// contestaba siempre "¡Tu pedido ya está siendo atendido por nuestro equipo! 🌮".
// Desde el 7-dic-2026 (Antonio) el DATO INTERNO le dice cómo va su entrega. Lo
// saca de lo que servicio_adicional.js ya le pregunta a entregas en cada turno
// de un pedido a domicilio confirmado. Las instrucciones
// (<regla_critica_tiempo_post_confirmacion>) dicen qué contestar en cada caso.
// Sin dato (para recoger, entregas no contestó, un estado que no está aquí) no
// va nada y la IA usa la frase de siempre.

// Los textos son los que buscan las instrucciones: si cambian aquí, cambian allá.
const ESTADOS = Object.freeze({
    cocina:    'EN COCINA',
    moto:      'YA VA EN LA MOTO, ANTES ENTREGA OTRO PEDIDO',
    camino:    'EN CAMINO',
    llego:     'EL REPARTIDOR YA LLEGÓ',
    entregado: 'YA SE ENTREGÓ',
});

/**
 * Lo que contesta entregas ({estado, salio, entregado}, ver
 * tacos-aragon-entregas/db-adicional.js estadoDeTicket) → clave de ESTADOS.
 * "pendiente" con `salio` es que ya va en la moto pero el repartidor entrega
 * otro antes ("encadenado"): todavía no le llega el link del mapa.
 * @returns {string|null} null si no se sabe
 */
function clave(entrega) {
    if (!entrega || typeof entrega !== 'object') return null;
    if (entrega.entregado) return 'entregado';
    switch (entrega.estado) {
        case 'en_camino': return 'camino';
        case 'llego':     return 'llego';
        case 'pendiente': return entrega.salio ? 'moto' : 'cocina';
        default:          return null;
    }
}

/**
 * @param {object|null} decision  lo que devuelve servicioAdicional.contexto()
 * @returns {string} el pedazo del DATO INTERNO, o '' si no hay nada que decir
 */
function bloqueDatoInterno(decision) {
    if (!decision || decision.modalidad !== 'domicilio') return '';
    const k = clave(decision.entrega);
    if (!k) return '';
    return `🛵 CÓMO VA SU PEDIDO #${decision.principal}: ${ESTADOS[k]}. ` +
        'Úsalo SOLO si el cliente pregunta tiempo o estado del pedido (ver <regla_critica_tiempo_post_confirmacion>).';
}

module.exports = { bloqueDatoInterno, clave, ESTADOS };

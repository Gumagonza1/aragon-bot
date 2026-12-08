'use strict';
// ─── PEDIDO ADICIONAL: lo que toca afuera ────────────────────────────────────
//
// pedido_adicional.js decide y redacta; esto consulta y anota: los tickets de
// la sesión (datos/tickets_sesion_db.js) y la cola del repartidor (vía
// tacos-api). index.js solo llama a estas funciones.
//
// Nada de aquí tumba un mensaje: si la base o entregas fallan, el bot sigue
// como antes de esto (escala cuando el cliente agrega productos).

const pedidoAdicional = require('./pedido_adicional');

/**
 * @param {object} dep
 * @param {object|null} dep.tickets      crearTicketsSesion(db), o null si la tabla no abrió
 * @param {object}      dep.entregasApp  integraciones/entregas.js
 * @param {boolean}     dep.conEntregas  hay token para hablar con tacos-api
 */
function crearServicioAdicional({ tickets, entregasApp, conEntregas = true, log = console }) {
    // El cliente ya empezó a agregar: memKey → true, hasta su ORDEN CONFIRMADA.
    const agregando = new Map();

    /**
     * Qué hacer este turno si el cliente agrega algo. Pregunta a entregas cómo
     * va el pedido solo si hay un ticket a domicilio en la sesión. La respuesta
     * de entregas va en `entrega` (undefined si no se preguntó o falló).
     */
    async function contexto(memKey) {
        let cadena = null;
        try { cadena = tickets?.cadena(memKey) || null; }
        catch (e) { log.error('❌ Error leyendo los tickets de la sesión:', e.message); }
        if (!cadena) return null;

        let entrega;            // undefined = no se pudo saber
        if (cadena[0].modalidad === 'domicilio' && conEntregas) {
            try { entrega = await entregasApp.estadoTicket(cadena[0].receipt); }
            catch (e) { log.error(`⚠️ No se pudo saber cómo va el ticket #${cadena[0].receipt}:`, e.message); }
        }
        const decision = pedidoAdicional.decidir(cadena, entrega, { yaAgregando: agregando.has(memKey) });
        // Cómo va la entrega, para contestar "¿ya viene?" (estado_entrega.js).
        return decision ? { ...decision, entrega } : decision;
    }

    /**
     * ¿Este turno es del pedido adicional? Lo dice la IA (bandera o marcas del
     * texto), no la sesión: un cliente con pedido confirmado también puede
     * pedir algo aparte. Si sí, se acuerda que empezó a agregar.
     */
    function turno(memKey, decision, respuestaJSON, texto) {
        if (decision?.tipo !== 'adicional') return false;
        const es = pedidoAdicional.esTurnoAdicional(respuestaJSON, texto);
        if (es) agregando.set(memKey, true);
        return es;
    }

    /** Ticket creado en Loyverse: queda en la cadena de la sesión. */
    function registrarTicket(memKey, datos) {
        agregando.delete(memKey);
        try { tickets?.registrar({ memKey, ...datos }); }
        catch (e) { log.error('❌ Error anotando el ticket de la sesión:', e.message); }
    }

    function marcarPagado(memKey) {
        try { return tickets?.marcarPagado(memKey) || 0; }
        catch (e) { log.error('❌ Error marcando la transferencia:', e.message); return 0; }
    }

    /**
     * Llegó la captura: las transferencias de la sesión quedan pagadas.
     * @returns {string[]} los tickets que esperaban la captura para ir a la
     *                     cocina (con transferencia no se prepara antes)
     */
    function pagarTransferencias(memKey) {
        let pendientes = [];
        try {
            pendientes = (tickets?.cadena(memKey) || [])
                .filter(t => t.metodo === 'transferencia' && !t.pagado)
                .map(t => t.receipt);
        } catch (e) { log.error('❌ Error leyendo las transferencias de la sesión:', e.message); }
        marcarPagado(memKey);
        return pendientes;
    }

    /** Sesión nueva: lo de antes ya no es un pedido en curso. */
    function olvidar(memKey) {
        agregando.delete(memKey);
        try { tickets?.olvidar(memKey); }
        catch (e) { log.error('❌ Error olvidando los tickets de la sesión:', e.message); }
    }

    /** Liga el ticket nuevo a la entrega del principal. Truena si entregas falla. */
    function ligarEntrega(datos) {
        return entregasApp.agregarTicket(datos);
    }

    return { contexto, turno, registrarTicket, marcarPagado, pagarTransferencias, olvidar, ligarEntrega };
}

module.exports = { crearServicioAdicional };

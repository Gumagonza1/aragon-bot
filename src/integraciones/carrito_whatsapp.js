/**
 * carrito_whatsapp.js — Lectura de carritos del catálogo de WhatsApp (msg.type === 'order').
 *
 * No se usa msg.getOrder() de whatsapp-web.js porque está roto contra WhatsApp Web
 * actual: la librería llama a WAWebBizOrderBridge.queryOrder() con cinco argumentos
 * posicionales (chatWid, orderId, width, height, token), pero ese módulo ahora recibe
 * UN objeto { bizJid, orderId, token, width, height }. Los cinco argumentos se pierden,
 * la consulta sale vacía y WhatsApp responde ServerStatusCodeError — que llegaba al log
 * como "No se pudo leer el carrito del catálogo: t" (el nombre minificado de la variable).
 *
 * Aquí se hace la consulta directa con la forma correcta. Se prefiere eso a parchear
 * window.WWebJS: la librería reinyecta sus helpers cuando la página navega y se llevaría
 * el parche por delante, sin avisar.
 *
 * Recaída del 1-oct-2026 (WhatsApp Web 2.3000.1049045808): el campo se renombró de
 * `bizJid` a `sellerJid` y la consulta volvió a salir vacía con el mismo "t" en el log.
 * Ahora se manda el vendedor que trae el propio mensaje (`sellerJid`, el LID del negocio),
 * con el nombre nuevo y con el viejo: el módulo toma el que conozca e ignora el otro.
 */

'use strict';

// WhatsApp entrega los precios del catálogo en milésimas de la moneda:
// una torta de $99 llega como 99000.
const PRECIO_MILIUNIDADES = 1000;

// Tamaño en píxeles de la miniatura que pide la consulta. No se usan las
// imágenes, pero el módulo exige ambas medidas.
const MINIATURA_PX = 80;

function aPesos(valor) {
    if (valor === null || valor === undefined || valor === '') return null;
    const n = Number(valor);
    if (!Number.isFinite(n)) return null;
    return n / PRECIO_MILIUNIDADES;
}

function formatearImporte(pesos) {
    if (pesos === null) return '?';
    return Number.isInteger(pesos) ? `$${pesos}` : `$${pesos.toFixed(2)}`;
}

/**
 * Convierte la respuesta cruda de WhatsApp en la forma que usa el bot,
 * con los precios ya en pesos.
 */
function normalizarCarrito(crudo) {
    if (!crudo || !Array.isArray(crudo.products) || crudo.products.length === 0) return null;
    return {
        moneda: crudo.currency || 'MXN',
        subtotal: aPesos(crudo.subtotal),
        total: aPesos(crudo.total),
        productos: crudo.products.map((p) => ({
            id: p.id,
            nombre: p.name,
            cantidad: Number(p.quantity) || 0,
            precio: aPesos(p.price),
        })),
    };
}

/**
 * Texto que se le pasa a la IA como contenido del carrito.
 */
function formatearCarrito(carrito) {
    if (!carrito) return '';
    const lineas = carrito.productos.map(
        (p) => `- ${p.cantidad} x ${p.nombre} (${formatearImporte(p.precio)})`,
    );
    if (carrito.total !== null) lineas.push(`Total del carrito: ${formatearImporte(carrito.total)}`);
    return lineas.join('\n');
}

/**
 * Lee el carrito de un mensaje de tipo 'order'. Devuelve null si el mensaje no
 * trae carrito; lanza si WhatsApp rechaza la consulta.
 */
async function leerCarrito(client, msg) {
    if (!msg || !msg.orderId || !msg.token) return null;
    // El vendedor es el negocio: el destinatario si el cliente mandó el carrito,
    // el remitente si salió de la sesión del bot. Solo se usa si la página ya no
    // tiene el mensaje en memoria.
    const negocio = msg.fromMe ? msg.from : msg.to;

    const crudo = await client.pupPage.evaluate(
        (msgId, orderId, token, negocio, px) => {
            const Wid = window.require('WAWebWidFactory');
            const modelo = window.require('WAWebCollections').Msg.get(msgId);
            const delMensaje = modelo && modelo.sellerJid;
            let vendedor = Wid.createWid(negocio);
            if (typeof delMensaje === 'string') vendedor = Wid.createWid(delMensaje);
            else if (delMensaje) vendedor = delMensaje;
            return window.require('WAWebBizOrderBridge').queryOrder({
                sellerJid: vendedor,
                bizJid: vendedor,
                orderId,
                token,
                width: px,
                height: px,
            });
        },
        serializado(msg.id),
        msg.orderId,
        msg.token,
        serializado(negocio),
        MINIATURA_PX,
    );

    return normalizarCarrito(crudo);
}

function serializado(wid) {
    return typeof wid === 'string' ? wid : wid && wid._serialized;
}

module.exports = {
    leerCarrito,
    normalizarCarrito,
    formatearCarrito,
    PRECIO_MILIUNIDADES,
};

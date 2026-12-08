'use strict';
// ─── CÓMO SE EMPACA: DEL MENSAJE A LA NOTA DEL TICKET ───────────────────────
//
// 24-nov-2026, ticket 5043: el cliente pidió tres pedidos separados. El bot le
// contestó "¡todo va en empaque por separado!", pero el ticket no decía nada y
// la cocina lo habría empacado junto. La nota del recibo es lo que la cocina sí
// ve: sale arriba en el papel (tacos-api services/ticket.js) y en la pantalla
// de cocina (cocina_pedido.js, hasta 400 caracteres).
//
// La IA escribe el renglón "📦 EMPAQUE: ..." en la ORDEN CONFIRMADA solo cuando
// el cliente pidió empacar aparte (datos/instrucciones.txt, <plantilla>). Va
// después de "💳 PAGO:", fuera de la lista de productos, para que ningún parser
// lo tome por un producto.

// La nota completa (tipo, WA, adicional, paga con) queda abajo de 255 caracteres.
const EMPAQUE_MAX = 150;
const RE_EMPAQUE = /📦\s*EMPAQUE:\s*([^\n]+)/i;

/** El texto del renglón EMPAQUE de la confirmación, o null. */
function leerEmpaque(texto) {
    const m = RE_EMPAQUE.exec(String(texto || ''));
    if (!m) return null;
    let e = m[1].replace(/\s+/g, ' ').replace(/[|]/g, '/').trim();
    if (!e) return null;
    if (e.length > EMPAQUE_MAX) e = `${e.slice(0, EMPAQUE_MAX - 1).trimEnd()}…`;
    return e;
}

/** Lo que se agrega a la nota del recibo: " | EMPAQUE: ..." o ''. */
function notaEmpaque(texto) {
    const e = leerEmpaque(texto);
    return e ? ` | EMPAQUE: ${e}` : '';
}

module.exports = { leerEmpaque, notaEmpaque, EMPAQUE_MAX };

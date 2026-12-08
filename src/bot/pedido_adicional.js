'use strict';
// ─── PEDIDO ADICIONAL ────────────────────────────────────────────────────────
//
// El cliente ya confirmó y quiere agregar algo. Hasta el 10-oct-2026 eso se
// escalaba a una persona. Desde entonces el bot hace un SEGUNDO TICKET solo con
// lo nuevo, ligado al primero. Las reglas son de Antonio:
//   - Mientras el primero no se haya entregado, lo nuevo NO lleva envío: va en
//     el mismo viaje o, si ya salió, en otra vuelta sin costo.
//   - Efectivo: "¿con cuánto pagas?" por el total de los pedidos.
//   - Transferencia ya hecha: se pregunta cómo paga lo nuevo. Si todavía no la
//     hace: una sola transferencia por todo.
// Si el primero ya se entregó, lo que pida es un pedido nuevo normal, con su
// envío. Si no se sabe cómo va la entrega, se escala como antes.
//
// En el historial había casos así: "Te encargo dos tacos..." después de
// confirmar, y la IA cobró el envío de $15 otra vez.
//
// Aquí se decide y se redacta. Los tickets viven en datos/tickets_sesion_db.js
// y el cableado está en index.js.

const { RE_TOTAL } = require('./cuenta');

const EN_CURSO    = ['pendiente', 'en_camino', 'llego'];
// Se cobran al entregar: lo de antes sigue pendiente aunque esté confirmado.
const AL_ENTREGAR = ['efectivo', 'tarjeta'];

const normalizar = s => String(s || '').toLowerCase().normalize('NFD')
    .replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
const cantidad = it => Math.max(1, parseInt(it?.qty, 10) || 1);

/** Lo que falta por pagar de lo ya confirmado, y con qué. */
function cobro(cadena) {
    const pendientes = cadena.filter(t =>
        AL_ENTREGAR.includes(t.metodo) || (t.metodo === 'transferencia' && !t.pagado));
    const metodos = [...new Set(pendientes.map(t => t.metodo))];
    // Con un solo método pendiente, lo nuevo se paga igual y junto. Si no queda
    // nada pendiente (transferencia ya hecha, link de pago) o hay mezcla, se pregunta.
    const metodo = metodos.length === 1 ? metodos[0] : null;
    const porCobrar = metodo ? pendientes.reduce((s, t) => s + (Number(t.total) || 0), 0) : 0;
    return { metodoPendiente: metodo, porCobrar };
}

/**
 * Qué hacer si el cliente agrega productos.
 *
 * @param {object[]|null} cadena   tickets de la sesión, el principal primero
 * @param {object|null|undefined} entrega  cómo va la entrega del principal:
 *        objeto {estado, salio, entregado}; null = no tiene entrega;
 *        undefined = no se pudo saber
 * @param {object}  [op]
 * @param {boolean} [op.yaAgregando]  el cliente ya estaba agregando en turnos
 *        anteriores: si el primero se entregó a media plática, se le dijo que
 *        sin envío y así se queda.
 * @returns {null|{tipo:'adicional'|'nuevo'|'escalar', principal:string, ...}}
 */
function decidir(cadena, entrega, { yaAgregando = false } = {}) {
    if (!cadena || !cadena.length) return null;
    const principal = cadena[0];
    const base = { principal: principal.receipt, modalidad: principal.modalidad, tickets: cadena };

    if (principal.modalidad !== 'domicilio') {
        return { ...base, tipo: 'adicional', salio: false, ...cobro(cadena) };
    }
    if (!entrega) return { ...base, tipo: 'escalar' };
    if (entrega.entregado) {
        return yaAgregando
            ? { ...base, tipo: 'adicional', salio: true, ...cobro(cadena) }
            : { ...base, tipo: 'nuevo' };
    }
    if (!EN_CURSO.includes(entrega.estado)) return { ...base, tipo: 'escalar' };
    return { ...base, tipo: 'adicional', salio: !!entrega.salio, ...cobro(cadena) };
}

function instruccionPago(d) {
    // Sin número: lo nuevo lo cobra la cuenta que escribe el código, y la suma
    // con lo de antes la pone corregirTotalPedidos.
    const total = `"💵 Total de tus pedidos: $" (sin número: el sistema suma los $${d.porCobrar} de antes y el TOTAL de lo nuevo)`;
    const domicilio = d.modalidad === 'domicilio';
    switch (d.metodoPendiente) {
        case 'efectivo':
            return domicilio
                ? `💵 PAGO: lo anterior se paga en efectivo al recibir ($${d.porCobrar}). Abajo de la cuenta de lo nuevo escribe ${total} y pregunta "¿Con cuánto vas a pagar, para llevarte cambio? 💵" por ese total de los pedidos (si ya dijo con cuánto, confirma con "paga con $[monto] por los pedidos": el sistema revisa si alcanza y pone el cambio).`
                : `💵 PAGO: efectivo al recoger, sin preguntar. Abajo de la cuenta de lo nuevo escribe ${total}.`;
        case 'tarjeta':
            return `💵 PAGO: lo anterior se paga con tarjeta ($${d.porCobrar}); lo nuevo también, sin preguntar. Abajo de la cuenta de lo nuevo escribe ${total}.`;
        case 'transferencia':
            return `💵 PAGO: la transferencia de lo anterior ($${d.porCobrar}) AÚN NO llega: que haga UNA sola transferencia por todo. Lo nuevo va con PAGO: Transferencia; abajo de la cuenta escribe ${total} y manda los datos bancarios (ver <transferencia>).`;
        default:
            return domicilio
                ? '💵 PAGO: lo anterior ya está pagado. Pregunta cómo paga lo nuevo con la frase "¿Cómo vas a pagar? (efectivo, transferencia, tarjeta o link de pago) Si es en efectivo, dime con cuánto para llevarte cambio 💵" y sigue las reglas normales de pago SOLO con el TOTAL de lo nuevo.'
                : '💵 PAGO: lo anterior ya está pagado; lo nuevo se paga al recoger (Efectivo, sin preguntar).';
    }
}

/** El renglón del DATO INTERNO que le dice a la IA qué hacer. '' si no aplica. */
function bloqueDatoInterno(d) {
    if (!d) return '';
    const n = `#${d.principal}`;
    if (d.tipo === 'nuevo') {
        return `🧾 PEDIDO ANTERIOR YA ENTREGADO (ticket ${n}): si el cliente pide algo más es un PEDIDO NUEVO normal, con su envío y su propia cuenta. NO es pedido adicional.`;
    }
    if (d.tipo === 'escalar') {
        return `🧾 PEDIDO YA CONFIRMADO (ticket ${n}). ⚠️ No se pudo saber cómo va su entrega: si el cliente quiere AGREGAR productos, escala con pedir_humano (caso 5 de <escalar_humano>).`;
    }
    const tickets = d.tickets.map(t => `#${t.receipt} $${t.total ?? '?'} ${t.metodo || ''}`.trim()).join(', ');
    const partes = [
        `🧾 PEDIDO YA CONFIRMADO EN ESTA SESIÓN (${d.modalidad === 'domicilio' ? 'a domicilio' : 'para recoger'}): ${tickets}.`,
        `➕ PEDIDO ADICIONAL PERMITIDO: si el cliente quiere AGREGAR productos, aplica <pedido_adicional> con el ticket principal ${n}. PROHIBIDO escalar por esto.`,
        d.modalidad === 'domicilio'
            ? (d.salio
                ? '🛵 ENVÍO DE LO NUEVO = $0: su pedido ya salió y lo nuevo va en otra vuelta, sin costo de envío.'
                : '🛵 ENVÍO DE LO NUEVO = $0: su pedido todavía no sale y lo nuevo va en el mismo viaje.')
            : '🏪 Lo nuevo también es para recoger.',
        instruccionPago(d),
    ];
    return partes.join(' ');
}

/**
 * ¿Este turno es del pedido adicional? La bandera del JSON o las marcas del texto.
 * Solo se pregunta cuando ya hay un pedido confirmado en curso (servicio_adicional.turno).
 * [CUENTA] cuenta como marca: el renglón "va con tu pedido anterior" que antes
 * escribía la IA (y servía de respaldo si olvidaba la bandera) ahora lo escribe el
 * código, y con un pedido en curso una cuenta nueva solo puede ser de lo que agrega.
 */
function esTurnoAdicional(respuestaJSON, texto) {
    return respuestaJSON?.pedido_adicional === true
        || /ADICIONAL DEL TICKET|va con tu pedido anterior|\[\s*CUENTA\s*\]/i.test(texto || '');
}

// Con número, o sin él ("$", como lo pide el DATO INTERNO): se llena igual.
const RE_TOTAL_PEDIDOS = /(Total de tus pedidos:?)[ \t]*(?:\$?[ \t]*[\d,]+|[^\n\d]*$)/gim;
const RE_TOTAL_G = new RegExp(RE_TOTAL.source, 'gi');

/**
 * "💵 Total de tus pedidos" = lo pendiente de antes + el TOTAL de lo nuevo. La
 * suma la hace el código, igual que la cuenta (ver cuenta.js): el TOTAL de lo
 * nuevo ya viene corregido cuando esto corre.
 */
function corregirTotalPedidos(texto, porCobrar) {
    if (!texto || !(porCobrar > 0)) return { texto, corregido: false };
    const totales = [...texto.matchAll(RE_TOTAL_G)].map(m => parseInt(m[2].replace(/,/g, ''), 10));
    if (!totales.length) return { texto, corregido: false };
    const suma = porCobrar + Math.max(...totales);
    const fuera = texto.replace(RE_TOTAL_PEDIDOS, (_, a) => `${a} $${suma}`);
    return { texto: fuera, corregido: fuera !== texto, suma };
}

/**
 * Lo que queda de una lista después de quitarle lo que ya iba en los tickets
 * anteriores. Para la cuenta: si la IA arrastró lo de antes en su lista, eso
 * no se cobra otra vez. Quitar de más no cuesta nada, porque el código solo
 * sube el subtotal de la IA, nunca lo baja (ver cuenta.js).
 */
function restarItems(items, anteriores) {
    const quitar = new Map();
    for (const a of anteriores || []) {
        const k = normalizar(a.name);
        quitar.set(k, (quitar.get(k) || 0) + cantidad(a));
    }
    const quedan = [];
    for (const it of items || []) {
        const k = normalizar(it.name);
        const q = cantidad(it);
        const menos = Math.min(q, quitar.get(k) || 0);
        if (menos) quitar.set(k, quitar.get(k) - menos);
        if (q - menos > 0) quedan.push({ ...it, qty: q - menos });
    }
    return quedan;
}

/** Los renglones del bloque "🌮 PEDIDO:" cuando no vino el JSON. */
function itemsDelTexto(texto) {
    const m = String(texto || '').match(/PEDIDO:\s*\n((?:[ \t]*-[^\n]+\n?)+)/i);
    if (!m) return [];
    return m[1].split('\n').map(l => l.match(/^\s*-\s*(\d+)\s+([^(\n]+?)\s*(?:\((.*)\))?\s*$/))
        .filter(Boolean).map(x => ({ qty: parseInt(x[1], 10), name: x[2].trim(), mods: x[3] || '' }));
}

/** Huella de un pedido: productos y cantidades, sin las instrucciones. */
function firma(items) {
    const suma = new Map();
    for (const it of items || []) {
        const k = normalizar(it.name);
        if (k) suma.set(k, (suma.get(k) || 0) + cantidad(it));
    }
    return [...suma].sort(([a], [b]) => a.localeCompare(b)).map(([k, q]) => `${q}x${k}`).join('|');
}

/** ¿El ticket nuevo trae completo el anterior y algo más? Es la IA repitiendo el pedido. */
function repiteAnterior(items, anteriores) {
    if (!anteriores?.length) return false;
    const resto = restarItems(items, anteriores);
    const total = l => (l || []).reduce((s, it) => s + cantidad(it), 0);
    return total(items) - total(resto) === total(anteriores) && resto.length > 0;
}

module.exports = {
    decidir, bloqueDatoInterno, esTurnoAdicional, corregirTotalPedidos,
    restarItems, itemsDelTexto, firma, repiteAnterior,
};

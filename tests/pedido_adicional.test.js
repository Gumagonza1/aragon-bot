// 🧪 PRUEBAS DEL PEDIDO ADICIONAL (src/bot/pedido_adicional.js,
//    src/datos/tickets_sesion_db.js y src/bot/servicio_adicional.js)
//
// El cliente ya confirmó y agrega algo: segundo ticket solo con lo nuevo,
// ligado al primero. Sin envío mientras el primero no se entregue; efectivo,
// "¿con cuánto?" por el total de los pedidos; transferencia ya hecha, se
// pregunta cómo paga lo nuevo; sin hacer, una sola por todo (Antonio, 10-oct-2026).
//
// better-sqlite3 está compilado para la imagen, así que se corre ahí:
//   docker run --rm -v "$PWD:/w:ro" -w /w --entrypoint node bot-tacos-bot \
//     --test tests/pedido_adicional.test.js

const test   = require('node:test');
const assert = require('node:assert');
const Database = require('better-sqlite3');

const pa = require('../src/bot/pedido_adicional');
const { crearTicketsSesion, VIGENCIA_MS } = require('../src/datos/tickets_sesion_db');
const { crearServicioAdicional } = require('../src/bot/servicio_adicional');

const ticket = (receipt, extra = {}) => ({
    receipt, principal: '4851', total: 175, metodo: 'efectivo', modalidad: 'domicilio',
    pagado: false, items: [{ qty: 3, name: 'Taco de Asada' }], ...extra,
});
const EN_COCINA = { estado: 'pendiente', salio: false, entregado: false };

// ── decidir ──────────────────────────────────────────────────────────────────

test('sin tickets en la sesión no hay nada que decidir', () => {
    assert.strictEqual(pa.decidir(null, EN_COCINA), null);
    assert.strictEqual(pa.decidir([], EN_COCINA), null);
    assert.strictEqual(pa.bloqueDatoInterno(null), '');
});

test('a domicilio en la cocina: adicional, mismo viaje, efectivo pendiente por $175', () => {
    const d = pa.decidir([ticket('4851')], EN_COCINA);
    assert.strictEqual(d.tipo, 'adicional');
    assert.strictEqual(d.principal, '4851');
    assert.strictEqual(d.salio, false);
    assert.strictEqual(d.metodoPendiente, 'efectivo');
    assert.strictEqual(d.porCobrar, 175);
});

test('ya salió: sigue siendo adicional sin envío, en otra vuelta', () => {
    const d = pa.decidir([ticket('4851')], { estado: 'en_camino', salio: true, entregado: false });
    assert.strictEqual(d.tipo, 'adicional');
    assert.strictEqual(d.salio, true);
    assert.match(pa.bloqueDatoInterno(d), /otra vuelta, sin costo de envío/);
});

test('ya entregado: pedido nuevo normal, con envío', () => {
    const d = pa.decidir([ticket('4851')], { estado: 'entregado', salio: false, entregado: true });
    assert.strictEqual(d.tipo, 'nuevo');
    assert.match(pa.bloqueDatoInterno(d), /YA ENTREGADO.*PEDIDO NUEVO normal/);
});

test('entregado a media plática: lo que ya estaba agregando se queda sin envío', () => {
    const d = pa.decidir([ticket('4851')], { estado: 'entregado', entregado: true }, { yaAgregando: true });
    assert.strictEqual(d.tipo, 'adicional');
    assert.strictEqual(d.salio, true);
});

test('sin entrega o sin respuesta de entregas: se escala como antes', () => {
    assert.strictEqual(pa.decidir([ticket('4851')], null).tipo, 'escalar');
    assert.strictEqual(pa.decidir([ticket('4851')], undefined).tipo, 'escalar');
    assert.strictEqual(pa.decidir([ticket('4851')], { estado: 'cancelado', entregado: false }).tipo, 'escalar');
    assert.match(pa.bloqueDatoInterno(pa.decidir([ticket('4851')], null)), /escala con pedir_humano/);
});

test('para recoger: adicional sin preguntarle nada a entregas', () => {
    const d = pa.decidir([ticket('4851', { modalidad: 'recoger' })], undefined);
    assert.strictEqual(d.tipo, 'adicional');
    assert.match(pa.bloqueDatoInterno(d), /también es para recoger/);
});

// ── el pago ──────────────────────────────────────────────────────────────────

test('efectivo a domicilio: "¿Con cuánto vas a pagar, para llevarte cambio?" por el total de los pedidos', () => {
    const b = pa.bloqueDatoInterno(pa.decidir([ticket('4851')], EN_COCINA));
    assert.match(b, /➕ PEDIDO ADICIONAL PERMITIDO/);
    assert.match(b, /ENVÍO DE LO NUEVO = \$0.*mismo viaje/);
    assert.match(b, /"💵 Total de tus pedidos: \$" \(sin número: el sistema suma los \$175 de antes/);
    assert.match(b, /paga con \$\[monto\] por los pedidos/);
    assert.match(b, /¿Con cuánto vas a pagar, para llevarte cambio\? 💵" por ese total/);
});

test('transferencia que no ha llegado: una sola transferencia por todo', () => {
    const d = pa.decidir([ticket('4851', { metodo: 'transferencia' })], EN_COCINA);
    assert.strictEqual(d.metodoPendiente, 'transferencia');
    assert.strictEqual(d.porCobrar, 175);
    assert.match(pa.bloqueDatoInterno(d), /UNA sola transferencia por todo/);
});

test('transferencia ya recibida: se pregunta cómo paga lo nuevo y no hay total conjunto', () => {
    const d = pa.decidir([ticket('4851', { metodo: 'transferencia', pagado: true })], EN_COCINA);
    assert.strictEqual(d.metodoPendiente, null);
    assert.strictEqual(d.porCobrar, 0);
    const b = pa.bloqueDatoInterno(d);
    assert.match(b, /ya está pagado.*efectivo, transferencia, tarjeta o link de pago/);
    assert.doesNotMatch(b, /Total de tus pedidos/);
});

test('un tercer ticket suma lo pendiente de los dos anteriores', () => {
    const d = pa.decidir([ticket('4851'), ticket('4853', { total: 70 })], EN_COCINA);
    assert.strictEqual(d.porCobrar, 245);
});

test('métodos mezclados: no se adivina, se pregunta', () => {
    const d = pa.decidir([ticket('4851'), ticket('4853', { metodo: 'tarjeta', total: 70 })], EN_COCINA);
    assert.strictEqual(d.metodoPendiente, null);
});

// ── el texto ─────────────────────────────────────────────────────────────────

test('el turno es adicional por la bandera del JSON o por las marcas del texto', () => {
    assert.ok(pa.esTurnoAdicional({ pedido_adicional: true }, 'hola'));
    assert.ok(pa.esTurnoAdicional(null, '🛵 Envío: $0 (va con tu pedido anterior)'));
    assert.ok(pa.esTurnoAdicional(null, '➕ ADICIONAL DEL TICKET #4851'));
    assert.ok(!pa.esTurnoAdicional({ pedido_adicional: false }, '¡Con mucho gusto! 😊'));
});

test('con un pedido en curso, una cuenta nueva ([CUENTA]) es de lo que agrega aunque la IA olvide la bandera', () => {
    assert.ok(pa.esTurnoAdicional({ pedido_adicional: false }, '¡Anotado! 2 tacos 🌮\n\n[CUENTA]\n💵 Total de tus pedidos: $'));
    assert.ok(pa.esTurnoAdicional(null, 'Serían:\n[ cuenta ]'));
    assert.ok(!pa.esTurnoAdicional(null, '¡Anotado! Sin cebolla para ambos 📝'));
});

test('el total de los pedidos lo suma el código', () => {
    const txt = 'Subtotal: $70\n🛵 Envío: $0 (va con tu pedido anterior)\n💰 TOTAL: $70\n💵 Total de tus pedidos: $255';
    const r = pa.corregirTotalPedidos(txt, 175);
    assert.ok(r.corregido);
    assert.strictEqual(r.suma, 245);
    assert.match(r.texto, /Total de tus pedidos: \$245/);
    assert.strictEqual(pa.corregirTotalPedidos(txt, 0).corregido, false, 'sin nada pendiente no se toca');
    assert.strictEqual(pa.corregirTotalPedidos('¿Con cuánto vas a pagar?', 175).corregido, false);
});

test('el total de los pedidos sin número (como lo pide el DATO INTERNO) también lo llena el código', () => {
    const base = '1 × Taco de asada — $35\nSubtotal: $70\n🛵 Envío: $0 (va con tu pedido anterior)\n💰 TOTAL: $70\n';
    for (const vacio of ['💵 Total de tus pedidos: $', '💵 Total de tus pedidos:', '💵 Total de tus pedidos: $[lo de antes + lo nuevo]']) {
        const r = pa.corregirTotalPedidos(base + vacio + '\n\n¿Con cuánto vas a pagar?', 175);
        assert.ok(r.corregido, vacio);
        assert.ok(r.texto.includes('💵 Total de tus pedidos: $245\n\n¿Con cuánto vas a pagar?'), r.texto);
    }
    // Con el número bien puesto no cambia nada
    const bien = base + '💵 Total de tus pedidos: $245';
    assert.strictEqual(pa.corregirTotalPedidos(bien, 175).corregido, false);
});

test('restarItems: lo del ticket anterior no se vuelve a cobrar', () => {
    const anteriores = [{ qty: 3, name: 'Taco de Asada' }];
    assert.deepStrictEqual(
        pa.restarItems([{ qty: 5, name: 'taco de asada' }, { qty: 1, name: 'Coca' }], anteriores),
        [{ qty: 2, name: 'taco de asada' }, { qty: 1, name: 'Coca' }]);
    assert.deepStrictEqual(pa.restarItems([{ qty: 2, name: 'Taco de Asada' }], anteriores), [],
        'quitar de más es seguro: el código solo sube la cuenta de la IA');
});

test('itemsDelTexto lee el bloque cuando no vino el JSON', () => {
    const t = '✅ --- ORDEN CONFIRMADA --- ✅\n➕ ADICIONAL DEL TICKET #4851\n🌮 PEDIDO:\n- 2 Taco de Asada (asada, con todo)\n- 1 Coca Cola\n📍 ENTREGA: A domicilio';
    assert.deepStrictEqual(pa.itemsDelTexto(t), [
        { qty: 2, name: 'Taco de Asada', mods: 'asada, con todo' },
        { qty: 1, name: 'Coca Cola', mods: '' },
    ]);
});

test('firma: mismos productos y cantidades sin importar instrucciones ni orden', () => {
    const a = pa.firma([{ qty: 2, name: 'Taco de Asada', mods: 'con todo' }, { qty: 1, name: 'Coca' }]);
    const b = pa.firma([{ qty: 1, name: 'coca' }, { qty: 1, name: 'Taco de asada' }, { qty: 1, name: 'Taco de Asada', mods: 'sin cebolla' }]);
    assert.strictEqual(a, b);
    assert.notStrictEqual(a, pa.firma([{ qty: 2, name: 'Taco de Asada' }]));
});

test('repiteAnterior: avisa si el adicional trae completo el pedido anterior y algo más', () => {
    const anteriores = [{ qty: 3, name: 'Taco de Asada' }];
    assert.ok(pa.repiteAnterior([{ qty: 3, name: 'Taco de Asada' }, { qty: 1, name: 'Coca' }], anteriores));
    assert.ok(!pa.repiteAnterior([{ qty: 2, name: 'Taco de Asada' }], anteriores));
    assert.ok(!pa.repiteAnterior([{ qty: 3, name: 'Taco de Asada' }], anteriores), '"otra igual" no es repetir');
});

// ── la tabla ─────────────────────────────────────────────────────────────────

test('tickets_sesion: la cadena va del principal a sus adicionales', () => {
    const t = crearTicketsSesion(new Database(':memory:'));
    const ahora = Date.now();
    t.registrar({ memKey: 'lid1', receipt: '4851', total: 175, metodo: 'efectivo', modalidad: 'domicilio',
        items: [{ qty: 3, name: 'Taco de Asada' }], ts: ahora - 60_000 });
    t.registrar({ memKey: 'lid1', receipt: '4853', principal: '4851', total: 70, metodo: 'efectivo',
        modalidad: 'domicilio', ts: ahora });
    const c = t.cadena('lid1', ahora);
    assert.deepStrictEqual(c.map(x => x.receipt), ['4851', '4853']);
    assert.strictEqual(c[0].principal, '4851');
    assert.deepStrictEqual(c[0].items, [{ qty: 3, name: 'Taco de Asada' }]);
    assert.strictEqual(t.cadena('otro', ahora), null);
});

test('tickets_sesion: un pedido nuevo abre otra cadena y la vieja ya no cuenta', () => {
    const t = crearTicketsSesion(new Database(':memory:'));
    const ahora = Date.now();
    t.registrar({ memKey: 'lid1', receipt: '4851', ts: ahora - 120_000 });
    t.registrar({ memKey: 'lid1', receipt: '4860', ts: ahora });
    assert.deepStrictEqual(t.cadena('lid1', ahora).map(x => x.receipt), ['4860']);
});

test('tickets_sesion: la captura marca pagadas solo las transferencias', () => {
    const t = crearTicketsSesion(new Database(':memory:'));
    t.registrar({ memKey: 'lid1', receipt: '4851', metodo: 'transferencia' });
    assert.strictEqual(t.marcarPagado('lid1'), 1);
    assert.strictEqual(t.cadena('lid1')[0].pagado, true);
    t.registrar({ memKey: 'lid2', receipt: '4852', metodo: 'efectivo' });
    assert.strictEqual(t.marcarPagado('lid2'), 0);
});

test('tickets_sesion: vence a las horas y se olvida al abrir sesión nueva', () => {
    const t = crearTicketsSesion(new Database(':memory:'));
    const ahora = Date.now();
    t.registrar({ memKey: 'lid1', receipt: '4851', ts: ahora - VIGENCIA_MS - 1 });
    assert.strictEqual(t.cadena('lid1', ahora), null);
    t.registrar({ memKey: 'lid2', receipt: '4852', ts: ahora });
    assert.strictEqual(t.olvidar('lid2'), 1);
    assert.strictEqual(t.cadena('lid2', ahora), null);
});

// ── el servicio ──────────────────────────────────────────────────────────────

function servicio({ estado, falla = false } = {}) {
    const tickets = crearTicketsSesion(new Database(':memory:'));
    const consultas = [];
    const entregasApp = {
        async estadoTicket(n) { consultas.push(n); if (falla) throw new Error('Timeout entregas'); return estado; },
        async agregarTicket(d) { return { modo: 'ligada', d }; },
    };
    const log = { error() {} };
    return { tickets, consultas, s: crearServicioAdicional({ tickets, entregasApp, log }) };
}

test('servicio: pregunta a entregas por el principal y decide', async () => {
    const { tickets, consultas, s } = servicio({ estado: EN_COCINA });
    assert.strictEqual(await s.contexto('lid1'), null, 'sin ticket no pregunta');
    assert.deepStrictEqual(consultas, []);
    tickets.registrar({ memKey: 'lid1', receipt: '4851', total: 175, metodo: 'efectivo', modalidad: 'domicilio' });
    const d = await s.contexto('lid1');
    assert.deepStrictEqual(consultas, ['4851']);
    assert.strictEqual(d.tipo, 'adicional');
    assert.deepStrictEqual(d.entrega, EN_COCINA, 'lleva lo que contestó entregas, para estado_entrega.js');
});

test('servicio: si entregas falla, la decisión va sin entrega', async () => {
    const { tickets, s } = servicio({ falla: true });
    tickets.registrar({ memKey: 'lid1', receipt: '4851', modalidad: 'domicilio' });
    assert.strictEqual((await s.contexto('lid1')).entrega, undefined);
});

test('servicio: si entregas no contesta, se escala; no truena', async () => {
    const { tickets, s } = servicio({ falla: true });
    tickets.registrar({ memKey: 'lid1', receipt: '4851', modalidad: 'domicilio' });
    assert.strictEqual((await s.contexto('lid1')).tipo, 'escalar');
});

test('servicio: si ya estaba agregando cuando se entregó, sigue siendo adicional', async () => {
    const { tickets, s } = servicio({ estado: { estado: 'entregado', entregado: true } });
    tickets.registrar({ memKey: 'lid1', receipt: '4851', modalidad: 'domicilio', metodo: 'efectivo', total: 175 });
    assert.strictEqual((await s.contexto('lid1')).tipo, 'nuevo');
    const enCocina = pa.decidir(tickets.cadena('lid1'), EN_COCINA);
    assert.ok(s.turno('lid1', enCocina, { pedido_adicional: true }, ''));
    assert.strictEqual((await s.contexto('lid1')).tipo, 'adicional');
    s.registrarTicket('lid1', { receipt: '4853', principal: '4851', modalidad: 'domicilio' });
    assert.strictEqual((await s.contexto('lid1')).tipo, 'nuevo', 'con su ORDEN CONFIRMADA se acaba');
});

test('servicio: turno solo es adicional si la decisión lo permite y la IA lo marca', () => {
    const { s } = servicio();
    const d = pa.decidir([ticket('4851')], EN_COCINA);
    assert.ok(!s.turno('lid1', d, { pedido_adicional: false }, '¡Con mucho gusto! 😊'));
    assert.ok(!s.turno('lid1', { ...d, tipo: 'escalar' }, { pedido_adicional: true }, ''));
    assert.ok(s.turno('lid1', d, { pedido_adicional: true }, ''));
});

test('servicio: la captura devuelve las transferencias que esperaban para ir a la cocina', () => {
    const tickets = crearTicketsSesion(new Database(':memory:'));
    const s = crearServicioAdicional({ tickets, entregasApp: {}, log: { error() {} } });
    tickets.registrar({ memKey: 'lid1', receipt: '4851', principal: '4851', total: 175, metodo: 'transferencia', modalidad: 'domicilio' });
    tickets.registrar({ memKey: 'lid1', receipt: '4852', principal: '4851', total: 40, metodo: 'efectivo', modalidad: 'domicilio', ts: Date.now() + 1 });
    assert.deepStrictEqual(s.pagarTransferencias('lid1'), ['4851'], 'el de efectivo ya se mandó al confirmar');
    assert.deepStrictEqual(s.pagarTransferencias('lid1'), [], 'otra captura no lo manda dos veces');
    assert.deepStrictEqual(s.pagarTransferencias('lid-sin-pedido'), []);
});

test('servicio: sin tabla (no abrió) el bot sigue como antes', async () => {
    const s = crearServicioAdicional({ tickets: null, entregasApp: {}, log: { error() {} } });
    assert.strictEqual(await s.contexto('lid1'), null);
    assert.strictEqual(s.marcarPagado('lid1'), 0);
    assert.deepStrictEqual(s.pagarTransferencias('lid1'), []);
    s.registrarTicket('lid1', { receipt: '1' });
    s.olvidar('lid1');
});

// ── con la cuenta de verdad (necesita datos/menu.csv) ────────────────────────

test('cuenta del adicional: envío forzado a $0 y total de los pedidos sumado por el código', () => {
    const cuenta = require('../src/bot/cuenta');
    // Lo que contestó gemini-3.8-flash en la prueba del 10-oct, con dos errores metidos a mano:
    // le cobró $20 de envío y sumó mal el total de los pedidos.
    const texto = '¡Anotado! 1 quesadilla de asada con todo 🌮\n\nSubtotal: $85\n🛵 Envío: $20\n💰 TOTAL: $105\n' +
        '💵 Total de tus pedidos: $250\n\n✅ --- ORDEN CONFIRMADA --- ✅\n➕ ADICIONAL DEL TICKET #4851\n🌮 PEDIDO:\n' +
        '- 1 Quesadilla harina asada (asada, con todo)\n📍 ENTREGA: A domicilio (va con tu pedido anterior)\n' +
        '🛵 ENVIO: Va con tu pedido anterior (Costo: $20)\n💰 TOTAL: $105\n💳 PAGO: Efectivo (paga con $500 por los pedidos, cambio $250)';
    const items = pa.itemsDelTexto(texto);
    const c = cuenta.calcular(items, { envio: 0 });
    assert.ok(c.completa, 'la quesadilla se tarifa desde el menú');
    const r = cuenta.corregirMontos(texto, c);
    assert.match(r.texto, /🛵 Envío: \$0/);
    assert.match(r.texto, /\(Costo: \$0\)/);
    assert.doesNotMatch(r.texto, /💰 TOTAL: \$105/);
    const tp = pa.corregirTotalPedidos(r.texto, 155);
    assert.strictEqual(tp.suma, 155 + r.total);
    assert.match(tp.texto, new RegExp(`Total de tus pedidos: \\$${155 + r.total}`));
});

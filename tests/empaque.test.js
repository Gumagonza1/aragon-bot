// 🧪 EL EMPAQUE EN LA NOTA DEL TICKET (src/integraciones/empaque.js)
//
// 24-nov-2026, ticket 5043: tres pedidos separados que el ticket no decía.
//
//   node --test tests/empaque.test.js

const test   = require('node:test');
const assert = require('node:assert');

const { leerEmpaque, notaEmpaque, EMPAQUE_MAX } = require('../src/integraciones/empaque');
const pedidoAdicional = require('../src/bot/pedido_adicional');

const CONFIRMACION_5043 = `✅ --- ORDEN CONFIRMADA --- ✅
🌮 PEDIDO:
- 1 combo del mes (asada, naturales)
- 2 Taco de tripa (tripa, naturales)
- 3 Quesadilla harina asada (asada, naturales)
📍 ENTREGA: Para recoger en local
💰 TOTAL: $476
💳 PAGO: Efectivo
📦 EMPAQUE: 3 pedidos separados — 1) 1 combo del mes y 1 taco de tripa; 2) 1 quesadilla y 1 taco de tripa; 3) 2 quesadillas
------------------------------------
¡Listo! Comenzaremos a prepararlo.`;

test('5043: el renglón EMPAQUE llega a la nota del ticket', () => {
    assert.strictEqual(notaEmpaque(CONFIRMACION_5043),
        ' | EMPAQUE: 3 pedidos separados — 1) 1 combo del mes y 1 taco de tripa; 2) 1 quesadilla y 1 taco de tripa; 3) 2 quesadillas');
});

test('sin renglón EMPAQUE la nota queda como siempre', () => {
    assert.strictEqual(notaEmpaque(CONFIRMACION_5043.replace(/📦.*\n/, '')), '');
    assert.strictEqual(leerEmpaque(''), null);
    assert.strictEqual(leerEmpaque(undefined), null);
    assert.strictEqual(leerEmpaque('📦 EMPAQUE:   \n'), null);
});

test('el renglón EMPAQUE no se cuela en la lista de productos', () => {
    const items = pedidoAdicional.itemsDelTexto(CONFIRMACION_5043);
    assert.strictEqual(items.length, 3);
    assert.ok(items.every(it => !/empaque/i.test(it.name)));
});

test('un empaque larguísimo se recorta para no pasarse en la nota', () => {
    const e = leerEmpaque(`📦 EMPAQUE: ${'cada taco en su bolsa, '.repeat(30)}`);
    assert.ok(e.length <= EMPAQUE_MAX);
    assert.ok(e.endsWith('…'));
});

test('una barra del cliente no rompe los campos de la nota', () => {
    assert.strictEqual(leerEmpaque('📦 EMPAQUE: bolsa 1 | bolsa 2'), 'bolsa 1 / bolsa 2');
});

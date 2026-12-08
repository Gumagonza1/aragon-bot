// 🧪 PRUEBAS DE LA CAPTURA DE LA TRANSFERENCIA (src/bot/captura_transferencia.js)
//
// Lo que no puede pasar: que un pedido con transferencia se quede sin ir a la
// cocina cuando la captura llegó junto con la confirmación (ticket 5025,
// 21-nov-2026), ni que se mande a la cocina sin captura.
//
//   node --test tests/captura_transferencia.test.js

const test   = require('node:test');
const assert = require('node:assert');

const { enEsteTurno, esperaCaptura } = require('../src/bot/captura_transferencia');

// Lo que contestó la IA con el ticket 5025: la captura y la orden en un mismo mensaje.
const RESPUESTA_5025 = '¡Transferencia recibida! Muchas gracias. 🌮\n\n✅ --- ORDEN CONFIRMADA --- ✅\n' +
    '🌮 PEDIDO:\n- 3 Taco de asada (asada, con todo)\n💳 PAGO: Transferencia';

test('el ticket 5025: la captura llegó con la confirmación y el ticket va a la cocina', () => {
    const captura = enEsteTurno(RESPUESTA_5025, '[IMAGEN ADJUNTA]');
    assert.strictEqual(captura, true);
    assert.strictEqual(esperaCaptura({ metodo: 'transferencia', hayTabla: true, capturaRecibida: captura }), false);
});

test('confirmada con transferencia y sin captura todavía: espera', () => {
    const captura = enEsteTurno('✅ --- ORDEN CONFIRMADA --- ✅\n💳 PAGO: Transferencia', 'sí, confirmo');
    assert.strictEqual(captura, false);
    assert.strictEqual(esperaCaptura({ metodo: 'transferencia', hayTabla: true, capturaRecibida: captura }), true);
});

test('la IA dice "Transferencia recibida" sin imagen del cliente: no cuenta (3-oct-2026)', () => {
    assert.strictEqual(enEsteTurno(RESPUESTA_5025, 'ya te transferí a la cuenta 1234'), false);
});

test('una imagen sin que la IA dé por recibida la transferencia tampoco cuenta', () => {
    assert.strictEqual(enEsteTurno('¿Me confirmas el pedido?', '[IMAGEN ADJUNTA]'), false);
});

test('efectivo, tarjeta o link no esperan captura', () => {
    for (const metodo of ['efectivo', 'tarjeta', 'link de pago', null]) {
        assert.strictEqual(esperaCaptura({ metodo, hayTabla: true, capturaRecibida: false }), false, String(metodo));
    }
});

test('sin la tabla de la sesión va de una vez (no habría con qué mandarlo después)', () => {
    assert.strictEqual(esperaCaptura({ metodo: 'transferencia', hayTabla: false, capturaRecibida: false }), false);
});

test('textos vacíos o raros no truenan', () => {
    assert.strictEqual(enEsteTurno(undefined, null), false);
    assert.strictEqual(enEsteTurno('', ''), false);
});

// 🧪 PRUEBAS DE LA LIMPIEZA DE SALIDA (src/bot/limpieza_salida.js)
//
// Casos reales de sep–oct 2026 que llegaron al cliente: una cuenta con letras
// birmanas, 🛼 en lugar de 🛵, "(asumimos asada por default)" y un renglón
// "Conserva su tarifa de siempre" dentro de la ORDEN CONFIRMADA.
//
//   node --test tests/limpieza_salida.test.js

const test   = require('node:test');
const assert = require('node:assert');

const { revisar, limpiar, quitarBasura } = require('../src/bot/limpieza_salida');

const CUENTA_ROTA = 'Subtotal: $218\nပေ Env o: $20\nဳ TOTAL: $238\nဲAlguna referencia de tu casa? (opcional)';

const NORMAL = [
    '¡Anotado! 2 Combos del Mes de asada, ¿irían con todo? 🌮',
    'Subtotal: $218\n🛵 Envío: $20\n💰 TOTAL: $238\n¿Con cuánto vas a pagar? (efectivo, transferencia, tarjeta o link de pago)',
    '✅ --- ORDEN CONFIRMADA --- ✅\n🌮 PEDIDO:\n- 1 Quesadilla harina asada (asada, con todo)\n📍 ENTREGA: A domicilio (misma direccion de siempre)\n🛵 ENVIO: Tarifa de siempre (Costo: $20)\n💰 TOTAL: $105\n💳 PAGO: Efectivo (paga con $500, cambio $395)',
    'Banco: TU_BANCO\nNombre: Nombre del Titular\nConcepto: Tacos\nRecuerda enviarnos tu captura 😋',
    'Ñoño, pingüino, ¿sí? ¡Órale! 🥤🥩🛒📍💳✅⚠️ $1,250 °',
    '',
];

test('una respuesta normal no se toca ni se manda a repetir', () => {
    for (const t of NORMAL) {
        assert.strictEqual(revisar(t), null, t);
        assert.strictEqual(limpiar(t), t, t);
    }
});

test('letras birmanas (el caso real) piden otra respuesta', () => {
    assert.match(revisar(CUENTA_ROTA), /otro alfabeto/);
});

test('otros alfabetos y el carácter de reemplazo también', () => {
    for (const t of ['Total: $20 合计', 'Envío: $20 доставка', 'Total � $20', 'رسوم $20']) {
        assert.ok(revisar(t), t);
    }
});

test('un rótulo del prompt que se cuela pide otra respuesta', () => {
    assert.match(revisar('--- DATO INTERNO --- costo $20'), /DATO INTERNO/);
    assert.match(revisar('CASO A ACTIVO: costo $15'), /CASO A ACTIVO/);
});

test('🛼 se cambia por 🛵', () => {
    assert.strictEqual(limpiar('Subtotal: $109\n🛼 Envío: $0'), 'Subtotal: $109\n🛵 Envío: $0');
});

test('la nota "(asumimos asada por default)" se quita', () => {
    assert.strictEqual(
        limpiar('¡Anotado! 4 Tacos de asada naturales (asumimos asada por default). 🌮'),
        '¡Anotado! 4 Tacos de asada naturales. 🌮');
    assert.strictEqual(limpiar('1 combo (por default de asada) anotado'), '1 combo anotado');
});

test('los paréntesis del pedido no se tocan', () => {
    const t = '- 2 Quesadilla harina asada (asada, con todo)\n- 1 Taco (natural)';
    assert.strictEqual(limpiar(t), t);
});

test('el renglón "Conserva su tarifa de siempre" sale del bloque', () => {
    const t = '📍 ENTREGA: A domicilio (misma direccion de siempre)\nConserva su tarifa de siempre\n🛵 ENVIO: Tarifa de siempre (Costo: $20)';
    assert.strictEqual(limpiar(t),
        '📍 ENTREGA: A domicilio (misma direccion de siempre)\n🛵 ENVIO: Tarifa de siempre (Costo: $20)');
});

test('último recurso: sin letras ajenas ni renglones internos', () => {
    const limpio = quitarBasura(`${CUENTA_ROTA}\n--- DATO INTERNO --- x\n¿Con cuánto vas a pagar?`);
    assert.strictEqual(revisar(limpio), null);
    assert.ok(limpio.includes('Subtotal: $218'));
    assert.ok(limpio.includes('¿Con cuánto vas a pagar?'));
    assert.ok(!limpio.includes('DATO INTERNO'));
});

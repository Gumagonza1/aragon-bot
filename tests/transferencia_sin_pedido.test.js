// 🧪 "¡TRANSFERENCIA RECIBIDA!" SIN PEDIDO (src/bot/transferencia_sin_pedido.js)
//
// 24-nov-2026: un cliente nuevo mandó solo una foto y la IA le contestó
// "¡Transferencia recibida! Muchas gracias. 🌮 ¿Qué te gustaría ordenar?".
//
//   node --test tests/transferencia_sin_pedido.test.js

const test   = require('node:test');
const assert = require('node:assert');

const { esFalsa, conAviso, quitarFrase, sesionActual, AVISO } = require('../src/bot/transferencia_sin_pedido');

const RESPUESTA_24NOV = '¡Transferencia recibida! Muchas gracias. 🌮 ¿Qué te gustaría ordenar? Hoy tenemos asada, tripa y adobada 🥩';

test('24-nov: cliente nuevo, solo una foto, sin historial → la frase es falsa', () => {
    assert.strictEqual(esFalsa({ textoIA: RESPUESTA_24NOV, textoCliente: ' [IMAGEN ADJUNTA]', historial: '' }), true);
});

test('con datos bancarios ya mandados en la sesión, la captura es de verdad', () => {
    const historial = 'Cliente: 2 tacos\nBot: ✅ --- ORDEN CONFIRMADA --- ✅\n💳 PAGO: Transferencia\n¡Listo! Te paso los datos para la transferencia 👇';
    assert.strictEqual(esFalsa({ textoIA: '¡Transferencia recibida! Muchas gracias. 🌮', textoCliente: '[IMAGEN ADJUNTA]', historial }), false);
});

test('con un ticket de la sesión esperando la captura, no se toca', () => {
    const tickets = [{ receipt: '5034', metodo: 'transferencia', pagado: 0 }];
    assert.strictEqual(esFalsa({ textoIA: '¡Transferencia recibida!', textoCliente: '[IMAGEN ADJUNTA]', historial: '', tickets }), false);
});

test('una transferencia ya pagada no cuenta como pendiente', () => {
    const tickets = [{ receipt: '5034', metodo: 'transferencia', pagado: 1 }];
    assert.strictEqual(esFalsa({ textoIA: '¡Transferencia recibida!', textoCliente: '[IMAGEN ADJUNTA]', historial: '', tickets }), true);
});

test('si el cliente dice que transfirió en el mismo mensaje, se le cree', () => {
    assert.strictEqual(esFalsa({ textoIA: '¡Transferencia recibida!', textoCliente: 'ya te transferí [IMAGEN ADJUNTA]', historial: '' }), false);
});

test('si esta misma respuesta confirma la orden, hay pedido', () => {
    const ia = '¡Transferencia recibida! Muchas gracias. 🌮\n✅ --- ORDEN CONFIRMADA --- ✅\n💳 PAGO: Transferencia';
    assert.strictEqual(esFalsa({ textoIA: ia, textoCliente: '[IMAGEN ADJUNTA]', historial: '' }), false);
});

test('la transferencia de una sesión vieja no cuenta para la nueva', () => {
    const historial = 'Bot: Te paso los datos para la transferencia\nCliente: listo\n\n--- NUEVA SESIÓN (72h después) — NO retomar pedidos anteriores incompletos ---\n\nCliente: Buenas noches';
    assert.strictEqual(sesionActual(historial).includes('transferencia'), false);
    assert.strictEqual(esFalsa({ textoIA: RESPUESTA_24NOV, textoCliente: '[IMAGEN ADJUNTA]', historial }), true);
});

test('una respuesta sin la frase nunca es falsa', () => {
    assert.strictEqual(esFalsa({ textoIA: '¡Qué rico se ve! ¿Te lo preparo?', textoCliente: '[IMAGEN ADJUNTA]', historial: '' }), false);
    assert.strictEqual(esFalsa({}), false);
});

test('el aviso entra justo antes de "Bot:", con imagen o sin ella', () => {
    const p = '--- NUEVO MENSAJE ---\nCliente: "<MENSAJE>[IMAGEN ADJUNTA]</FIN_MENSAJE>"\n            Bot:';
    const solo = conAviso(p);
    assert.ok(solo.endsWith(`${AVISO}\nBot:`));
    const imagen = { inlineData: { data: 'x', mimeType: 'image/jpeg' } };
    const con = conAviso([p, imagen]);
    assert.ok(con[0].endsWith(`${AVISO}\nBot:`));
    assert.strictEqual(con[1], imagen, 'la imagen viaja intacta');
});

test('último recurso: se quita la frase y queda lo demás', () => {
    assert.strictEqual(quitarFrase(RESPUESTA_24NOV), '¿Qué te gustaría ordenar? Hoy tenemos asada, tripa y adobada 🥩');
    assert.strictEqual(quitarFrase('Transferencia recibida. ¿Qué se te antoja?'), '¿Qué se te antoja?');
});

// 🧪 PRUEBAS DE LA VENTANA DE MENSAJES (src/bot/ventana_mensajes.js)
//
// Los mensajes de un cliente se juntan 15 s contados desde el primero; los que
// llegan después ya no vuelven a empezar la espera (Antonio, 9-dic-2026).
//
//   node --test tests/ventana_mensajes.test.js

const test   = require('node:test');
const assert = require('node:assert');

const { crearVentana, ESPERA_MS, MAX_PREPARAR_MS } = require('../src/bot/ventana_mensajes');

const S = 1000;

test('los valores de producción: 15 s de ventana y 30 s de tope para preparar', () => {
    assert.strictEqual(ESPERA_MS, 15 * S);
    assert.strictEqual(MAX_PREPARAR_MS, 30 * S);
});

test('un mensaje solo: va a la IA 15 s después de que llegó', () => {
    const v = crearVentana();
    const f = v.llego('a', 0);
    v.listo('a', f);
    assert.strictEqual(v.falta('a', 0), 15 * S);
    assert.strictEqual(v.falta('a', 10 * S), 5 * S);
    assert.strictEqual(v.falta('a', 15 * S), 0);
});

test('los mensajes que siguen no vuelven a empezar la espera', () => {
    const v = crearVentana();
    v.listo('a', v.llego('a', 0));
    v.listo('a', v.llego('a', 6 * S));
    assert.strictEqual(v.falta('a', 6 * S), 9 * S, 'cuenta desde el primero, no desde el segundo');
    v.listo('a', v.llego('a', 14 * S));
    assert.strictEqual(v.falta('a', 14 * S), 1 * S);
});

test('el tiempo de bajar la foto o el audio cuenta dentro de los 15 s', () => {
    const v = crearVentana();
    const f = v.llego('a', 0);
    // Se tardó 8 s en prepararse: le quedan 7, no 15.
    v.listo('a', f);
    assert.strictEqual(v.falta('a', 8 * S), 7 * S);
});

test('un mensaje que se prepara pasados los 15 s sale en cuanto queda listo', () => {
    const v = crearVentana();
    const f = v.llego('a', 0);
    v.listo('a', f);
    assert.strictEqual(v.falta('a', 18 * S), 0);
});

test('a los 15 s se espera a un audio que todavía se está preparando', () => {
    const v = crearVentana();
    v.listo('a', v.llego('a', 0));
    const audio = v.llego('a', 13 * S);
    // A los 15 s el audio sigue: el turno espera hasta su tope.
    assert.strictEqual(v.falta('a', 15 * S), (13 + 30 - 15) * S);
    // Quedó listo a los 19 s: ya se puede soltar.
    v.listo('a', audio);
    assert.strictEqual(v.falta('a', 19 * S), 0);
});

test('un mensaje colgado deja de detener el turno al cumplir su tope', () => {
    const v = crearVentana();
    v.listo('a', v.llego('a', 0));
    v.llego('a', 5 * S); // nunca queda listo
    assert.strictEqual(v.falta('a', 34 * S), 1 * S);
    assert.strictEqual(v.falta('a', 35 * S), 0);
    assert.strictEqual(v.falta('a', 60 * S), 0);
});

test('después de soltar el turno, el siguiente mensaje abre otra ventana', () => {
    const v = crearVentana();
    v.listo('a', v.llego('a', 0));
    v.solto('a');
    assert.strictEqual(v.falta('a', 15 * S), 0, 'sin ventana abierta no hay espera');
    v.listo('a', v.llego('a', 20 * S));
    assert.strictEqual(v.falta('a', 20 * S), 15 * S);
});

test('una ficha de la ventana anterior no toca la nueva', () => {
    const v = crearVentana();
    const vieja = v.llego('a', 0);       // se colgó
    v.solto('a');
    const nueva = v.llego('a', 20 * S);  // se sigue preparando
    v.listo('a', vieja);
    assert.strictEqual(v.falta('a', 36 * S), (20 + 30 - 36) * S, 'la nueva sigue deteniendo el turno');
    v.listo('a', nueva);
    assert.strictEqual(v.falta('a', 36 * S), 0);
});

test('una ventana que nunca se soltó no se hereda horas después', () => {
    const v = crearVentana();
    v.llego('a', 0); // salió por otro camino y no puso temporizador
    const f = v.llego('a', 3600 * S);
    v.listo('a', f);
    assert.strictEqual(v.falta('a', 3600 * S), 15 * S);
});

test('cada chat tiene su propia ventana', () => {
    const v = crearVentana();
    v.listo('a', v.llego('a', 0));
    v.listo('b', v.llego('b', 10 * S));
    assert.strictEqual(v.falta('a', 10 * S), 5 * S);
    assert.strictEqual(v.falta('b', 10 * S), 15 * S);
    v.solto('a');
    assert.strictEqual(v.falta('b', 10 * S), 15 * S);
});

test('se pueden cambiar la espera y el tope', () => {
    const v = crearVentana({ esperaMs: 5 * S, maxPrepararMs: 10 * S });
    v.listo('a', v.llego('a', 0));
    v.llego('a', 4 * S);
    assert.strictEqual(v.falta('a', 5 * S), 9 * S);
});

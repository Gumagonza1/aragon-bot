'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { crearDisyuntor, FALLAS_PARA_PAUSAR, VENTANA_FALLAS_MS, PAUSA_MS } = require('../src/bot/disyuntor_modelos');

const M = 'gemini-3.8-flash';
const OTRO = 'gemini-3.1-flash-lite';
const MIN = 60 * 1000;

/** Un disyuntor con reloj de mentira que se adelanta a mano. */
function armar() {
    let t = 1_000_000;
    const logs = [];
    const d = crearDisyuntor({ ahora: () => t, log: (m) => logs.push(m) });
    return { d, logs, avanzar: (ms) => { t += ms; } };
}

test('los valores: dos fallas en 3 minutos pausan 5 minutos', () => {
    assert.strictEqual(FALLAS_PARA_PAUSAR, 2);
    assert.strictEqual(VENTANA_FALLAS_MS, 3 * MIN);
    assert.strictEqual(PAUSA_MS, 5 * MIN);
});

test('un modelo que nunca falló se puede intentar siempre', () => {
    const { d } = armar();
    assert.strictEqual(d.puedeIntentar(M), true);
    assert.strictEqual(d.puedeIntentar(M), true);
});

test('una sola falla no lo pausa', () => {
    const { d } = armar();
    d.registrarFalla(M);
    assert.strictEqual(d.puedeIntentar(M), true);
});

test('dos fallas dentro de 3 minutos lo pausan y lo avisa en el log', () => {
    const { d, logs, avanzar } = armar();
    d.registrarFalla(M);
    avanzar(2 * MIN);
    d.registrarFalla(M);
    assert.strictEqual(d.puedeIntentar(M), false);
    assert.deepStrictEqual(logs, [`🔌 ${M} falló 2 veces en 3 min: se salta 5 min`]);
});

test('dos fallas separadas por más de 3 minutos no lo pausan', () => {
    const { d, avanzar } = armar();
    d.registrarFalla(M);
    avanzar(3 * MIN + 1);
    d.registrarFalla(M);
    assert.strictEqual(d.puedeIntentar(M), true);
});

test('una respuesta entre dos fallas borra la cuenta', () => {
    const { d } = armar();
    d.registrarFalla(M);
    d.registrarExito(M);
    d.registrarFalla(M);
    assert.strictEqual(d.puedeIntentar(M), true);
});

test('la pausa dura 5 minutos y luego deja pasar una sola llamada de prueba', () => {
    const { d, avanzar } = armar();
    d.registrarFalla(M);
    d.registrarFalla(M);
    avanzar(5 * MIN - 1);
    assert.strictEqual(d.puedeIntentar(M), false);
    avanzar(1);
    assert.strictEqual(d.puedeIntentar(M), true, 'la prueba');
    assert.strictEqual(d.puedeIntentar(M), false, 'mientras corre la prueba, los demás se lo saltan');
});

test('si la prueba contesta, el modelo regresa a la cadena', () => {
    const { d, logs, avanzar } = armar();
    d.registrarFalla(M);
    d.registrarFalla(M);
    avanzar(5 * MIN);
    assert.strictEqual(d.puedeIntentar(M), true);
    d.registrarExito(M);
    assert.strictEqual(d.puedeIntentar(M), true);
    assert.strictEqual(d.puedeIntentar(M), true);
    assert.strictEqual(logs.at(-1), `🔌 ${M} volvió a contestar: regresa a la cadena`);
});

test('si la prueba falla, otros 5 minutos de pausa', () => {
    const { d, logs, avanzar } = armar();
    d.registrarFalla(M);
    d.registrarFalla(M);
    avanzar(5 * MIN);
    assert.strictEqual(d.puedeIntentar(M), true);
    d.registrarFalla(M);
    assert.strictEqual(d.puedeIntentar(M), false);
    assert.strictEqual(logs.at(-1), `🔌 ${M} falló la prueba: se salta 5 min`);
    avanzar(5 * MIN);
    assert.strictEqual(d.puedeIntentar(M), true);
});

test('una llamada que salió antes de la pausa y falla tarde no la alarga', () => {
    const { d, logs, avanzar } = armar();
    d.registrarFalla(M);
    d.registrarFalla(M);
    avanzar(4 * MIN);
    d.registrarFalla(M); // no es la prueba
    avanzar(1 * MIN);
    assert.strictEqual(d.puedeIntentar(M), true);
    assert.strictEqual(logs.length, 1);
});

test('cada modelo lleva su propia cuenta', () => {
    const { d } = armar();
    d.registrarFalla(M);
    d.registrarFalla(OTRO);
    assert.strictEqual(d.puedeIntentar(M), true);
    assert.strictEqual(d.puedeIntentar(OTRO), true);
    d.registrarFalla(M);
    assert.strictEqual(d.puedeIntentar(M), false);
    assert.strictEqual(d.puedeIntentar(OTRO), true);
});

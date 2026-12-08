// 🧪 PRUEBAS DEL PIN AL ABRIR UNA SESIÓN NUEVA (src/bot/pin_sesion.js)
//
// Lo que no puede pasar: que el pin que el cliente manda con sus primeros
// mensajes de la noche se borre como si fuera de la sesión anterior. Sin pin,
// la cuenta cobra la tarifa del nombre del contacto y no la de la distancia.
//
//   node --test tests/pin_sesion.test.js

const test   = require('node:test');
const assert = require('node:assert');

const { pinDeSesionAnterior } = require('../src/bot/pin_sesion');
const envio = require('../src/bot/envio');

const HORA = 60 * 60 * 1000;
const DIA = 24 * HORA;

test('el pin que llegó con los primeros mensajes de la sesión nueva se queda', () => {
    const ahora = Date.now();
    assert.strictEqual(pinDeSesionAnterior({ lat: 1, lon: 2, ts: ahora }, ahora - 4 * HORA), false);
});

test('el caso del 21-nov: 53 días sin escribir y el pin en el mismo segundo', () => {
    const ahora = Date.parse('2026-11-22T05:11:29.777Z');
    const pin = { lat: 24.7801234, lon: -107.4101234, dist: '1.58', tipo: 'ubicación nativa', ts: ahora };
    assert.strictEqual(pinDeSesionAnterior(pin, ahora - 53 * DIA), false);
    // Con el pin, el envío es el de la distancia y no el "20" del nombre.
    assert.strictEqual(envio.costoPorDistancia(pin.dist), 25);
});

test('el pin de la sesión anterior se olvida', () => {
    const ultimoTurno = Date.now() - 5 * HORA;
    assert.strictEqual(pinDeSesionAnterior({ ts: ultimoTurno - 10 * 60 * 1000 }, ultimoTurno), true);
});

test('un pin del mismo instante que el último turno es de la sesión anterior', () => {
    const ultimoTurno = Date.now() - 4 * HORA;
    assert.strictEqual(pinDeSesionAnterior({ ts: ultimoTurno }, ultimoTurno), true);
});

test('sin pin no hay nada que olvidar', () => {
    assert.strictEqual(pinDeSesionAnterior(undefined, Date.now()), false);
    assert.strictEqual(pinDeSesionAnterior(null, Date.now()), false);
});

test('un pin sin hora (guardado antes de este cambio) se olvida, como antes', () => {
    assert.strictEqual(pinDeSesionAnterior({ lat: 1, lon: 2 }, Date.now() - 4 * HORA), true);
    assert.strictEqual(pinDeSesionAnterior({ ts: 'ayer' }, Date.now() - 4 * HORA), true);
    assert.strictEqual(pinDeSesionAnterior({ ts: NaN }, Date.now() - 4 * HORA), true);
});

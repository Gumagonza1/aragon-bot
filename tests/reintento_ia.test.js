// 🧪 PRUEBAS DEL REINTENTO DE LA IA (src/bot/reintento_ia.js)
//
// Si la IA truena o se satura, se vuelve a pedir una vez unos segundos después;
// si falla otra vez, el error sigue (al cliente no se le manda nada y el admin
// se entera). Antonio, 20-nov-2026.
//
// Correr: node --test tests/reintento_ia.test.js

const test   = require('node:test');
const assert = require('node:assert');

const { conReintento, ESPERA_REINTENTO_MS } = require('../src/bot/reintento_ia');

const silencio = { log() {} };

/** Una IA de mentira que contesta lo que diga [guion] en cada llamada ('ok' o un Error). */
function ia(...guion) {
    let n = 0;
    const fn = async () => {
        const paso = guion[n++];
        if (paso instanceof Error) throw paso;
        return paso;
    };
    return { fn, llamadas: () => n };
}

test('si contesta a la primera, no espera ni repite', async () => {
    const esperas = [];
    const i = ia('respuesta');
    const r = await conReintento(i.fn, { dormir: async ms => { esperas.push(ms); }, log: silencio });
    assert.strictEqual(r, 'respuesta');
    assert.strictEqual(i.llamadas(), 1);
    assert.deepStrictEqual(esperas, []);
});

test('si truena, espera unos segundos y la segunda respuesta es la que vale', async () => {
    const esperas = [];
    const i = ia(new Error('Timeout IA'), 'respuesta');
    const r = await conReintento(i.fn, { dormir: async ms => { esperas.push(ms); }, log: silencio });
    assert.strictEqual(r, 'respuesta');
    assert.strictEqual(i.llamadas(), 2);
    assert.deepStrictEqual(esperas, [ESPERA_REINTENTO_MS]);
});

test('si falla dos veces, sale el segundo error (para que el admin se entere)', async () => {
    const i = ia(new Error('503 saturado'), new Error('Timeout IA'));
    await assert.rejects(conReintento(i.fn, { dormir: async () => {}, log: silencio }), /Timeout IA/);
    assert.strictEqual(i.llamadas(), 2, 'un solo reintento, no más');
});

test('la espera se puede ajustar', async () => {
    const esperas = [];
    await conReintento(ia(new Error('x'), 'ok').fn, { esperaMs: 1200, dormir: async ms => { esperas.push(ms); }, log: silencio });
    assert.deepStrictEqual(esperas, [1200]);
});

test('deja en el log que reintentó y por qué', async () => {
    const lineas = [];
    await conReintento(ia(new Error('503 saturado'), 'ok').fn, { dormir: async () => {}, log: { log: l => lineas.push(l) } });
    assert.strictEqual(lineas.length, 1);
    assert.match(lineas[0], /503 saturado/);
    assert.match(lineas[0], /reintenta/);
});

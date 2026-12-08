// 🧪 PRUEBAS DEL TIEMPO ESTIMADO (src/bot/tiempo_estimado.js)
//
// Al confirmar, el bot dice en cuánto estará el pedido según lo que hay en la
// plancha de la pantalla de cocina (regla de Antonio, 20-nov-2026).
//
// Lo que no puede pasar: un tiempo antes de la confirmación final (con
// transferencia, antes de la captura), un tiempo inventado si la cocina no
// contesta, el envío sumando a un pedido para recoger, o dos renglones de tiempo.
//
// Correr: node --test tests/tiempo_estimado.test.js

const test   = require('node:test');
const assert = require('node:assert');

const te = require('../src/bot/tiempo_estimado');

/** Una pantalla de cocina de mentira con [enPlancha] pedidos; anota cada pregunta. */
function cocina(enPlancha, { status = 200, falla = null } = {}) {
    const preguntas = [];
    const fetch = async (url, op) => {
        preguntas.push({ url: String(url), token: op.headers['x-api-token'] });
        if (falla) throw falla;
        return { ok: status < 400, status, json: async () => ({ en_plancha: enPlancha }) };
    };
    return { fetch, preguntas };
}

const silencio = { error() {} };
const crear = (c, op = {}) => te.crearTiempoEstimado({
    apiUrl: 'http://tacos-api:3001', apiToken: 'token-de-prueba', fetch: c.fetch, log: silencio, ...op,
});

test('la regla: domicilio 15 con 0 o 1 pedido, recoger 5, y 5 más por cada pedido', () => {
    assert.deepStrictEqual([0, 1, 2, 5].map(n => te.minutos('domicilio', n)), [15, 15, 20, 35]);
    assert.deepStrictEqual([0, 1, 2, 5].map(n => te.minutos('recoger', n)), [5, 10, 15, 30]);
    assert.strictEqual(te.minutos(null, 2), null, 'sin modalidad no hay tiempo');
});

test('el envío: $15, $20 y $25 no suman; de $30 en adelante, 5 minutos por cada $5 arriba de $25', () => {
    assert.deepStrictEqual([0, 15, 20, 25, 30, 35, 40].map(te.minutosPorEnvio), [0, 0, 0, 0, 5, 10, 15]);
    assert.strictEqual(te.minutosPorEnvio(32), 5);
    assert.strictEqual(te.minutosPorEnvio(null), 0);
    assert.strictEqual(te.minutos('domicilio', 2, 35), 30);
});

test('a recoger el envío no cuenta aunque el cliente traiga monto en el nombre', () => {
    assert.strictEqual(te.minutos('recoger', 0, 35), 5);
    assert.strictEqual(te.minutos('recoger', 3, 40), 20);
});

test('el renglón para el cliente', () => {
    assert.strictEqual(te.frase('domicilio', 20), '⏱️ Tiempo estimado de entrega: 20 minutos aprox.');
    assert.strictEqual(te.frase('recoger', 10), '⏱️ Tu pedido estará listo para recoger en unos 10 minutos.');
    assert.strictEqual(te.frase('domicilio', null), null);
});

test('solo el código pone tiempos: el renglón de la IA se quita y queda uno al final', () => {
    const conf = '✅ --- ORDEN CONFIRMADA --- ✅\n🛵 A DOMICILIO\n¡Listo! Comenzaremos a prepararlo.';
    const deLaIa = `${conf}\n\n⏱️ Tiempo estimado de entrega: 50 minutos aprox.`;
    assert.strictEqual(te.quitarTiempos(deLaIa), conf);
    const final = te.agregar(deLaIa, te.frase('domicilio', 20));
    assert.strictEqual(final, `${conf}\n\n⏱️ Tiempo estimado de entrega: 20 minutos aprox.`);
    assert.strictEqual(te.agregar(conf, null), conf, 'sin renglón el texto queda igual');
    assert.strictEqual(te.quitarTiempos('Hola 🌮'), 'Hola 🌮');
});

test('al confirmar pregunta a la cocina con el token y arma el renglón', async () => {
    const c = cocina(2);
    const t = crear(c);
    const r = await t.alConfirmar({ memKey: 'lid1', modalidad: 'domicilio', metodo: 'efectivo', envio: 35 });
    assert.strictEqual(r, '⏱️ Tiempo estimado de entrega: 30 minutos aprox.');
    assert.deepStrictEqual(c.preguntas, [{ url: 'http://tacos-api:3001/api/cocina/carga', token: 'token-de-prueba' }]);
    assert.strictEqual(await t.alConfirmar({ memKey: 'lid2', modalidad: 'recoger', metodo: 'tarjeta' }),
        '⏱️ Tu pedido estará listo para recoger en unos 15 minutos.');
});

test('si la pantalla de cocina no contesta, no se manda tiempo', async () => {
    const base = { memKey: 'lid1', modalidad: 'recoger', metodo: 'efectivo' };
    assert.strictEqual(await crear(cocina(0, { falla: new Error('ECONNREFUSED') })).alConfirmar(base), null);
    assert.strictEqual(await crear(cocina(0, { status: 503 })).alConfirmar(base), null);
    assert.strictEqual(await crear(cocina('mucho')).alConfirmar(base), null, 'respuesta rara');
    const sinToken = cocina(0);
    assert.strictEqual(await crear(sinToken, { apiToken: '' }).alConfirmar(base), null);
    assert.strictEqual(sinToken.preguntas.length, 0, 'sin token ni pregunta');
});

test('transferencia: nada al confirmar; el tiempo sale con la captura, una sola vez', async () => {
    const c = cocina(1);
    const t = crear(c);
    assert.strictEqual(await t.alConfirmar({ memKey: 'lid1', modalidad: 'domicilio', metodo: 'transferencia', envio: 30 }), null);
    assert.strictEqual(c.preguntas.length, 0, 'antes de la captura ni se pregunta');
    assert.strictEqual(await t.alPagar('lid1'), '⏱️ Tiempo estimado de entrega: 20 minutos aprox.');
    assert.strictEqual(await t.alPagar('lid1'), null, 'otra captura no repite el tiempo');
    assert.strictEqual(await t.alPagar('lid-sin-pedido'), null);
});

test('transferencia con la captura en el mismo turno: el tiempo sale al confirmar (ticket 5025)', async () => {
    const c = cocina(1);
    const t = crear(c);
    assert.strictEqual(await t.alConfirmar({ memKey: 'lid1', modalidad: 'domicilio', metodo: 'transferencia', envio: 25, pagada: true }),
        '⏱️ Tiempo estimado de entrega: 15 minutos aprox.');
    assert.strictEqual(await t.alPagar('lid1'), null, 'ya no queda nada esperando la captura');
});

test('una captura de hace horas ya no es de ese pedido', async () => {
    let reloj = Date.parse('2026-11-21T02:00:00Z');
    const t = crear(cocina(0), { ahora: () => reloj });
    await t.alConfirmar({ memKey: 'lid1', modalidad: 'recoger', metodo: 'transferencia' });
    reloj += 4 * 60 * 60 * 1000;
    assert.strictEqual(await t.alPagar('lid1'), null);
});

test('lo agregado a un pedido confirmado también lleva su tiempo (lo que pasó en la prueba de Antonio)', async () => {
    const t = crear(cocina(1));
    assert.strictEqual(await t.alConfirmar({ memKey: 'lid1', modalidad: 'recoger', metodo: 'efectivo', adicional: true }),
        '⏱️ Tu pedido estará listo para recoger en unos 10 minutos.');
});

test('lo agregado a domicilio va en el viaje del primero: cuenta el envío de ese', async () => {
    const t = crear(cocina(0));
    await t.alConfirmar({ memKey: 'lid1', modalidad: 'domicilio', metodo: 'efectivo', envio: 40 });
    assert.strictEqual(await t.alConfirmar({ memKey: 'lid1', modalidad: 'domicilio', metodo: 'efectivo', envio: 0, adicional: true }),
        '⏱️ Tiempo estimado de entrega: 30 minutos aprox.', '15 + 15 por los $40 del primero');
    assert.strictEqual(await t.alConfirmar({ memKey: 'lid2', modalidad: 'domicilio', metodo: 'efectivo', adicional: true }),
        '⏱️ Tiempo estimado de entrega: 15 minutos aprox.', 'sin el primero (reinicio): solo la plancha');
});

test('un pedido sin modalidad no lleva tiempo', async () => {
    const c = cocina(0);
    assert.strictEqual(await crear(c).alConfirmar({ memKey: 'lid1', modalidad: null, metodo: 'efectivo' }), null);
    assert.strictEqual(c.preguntas.length, 0);
});

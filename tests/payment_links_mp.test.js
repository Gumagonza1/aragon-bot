'use strict';

// Link de pago de Mercado Pago (PASARELA_PAGO=mercadopago está activa en producción).
//
// Se usa el SDK de verdad; solo se reemplaza node-fetch, que es su única salida a
// la red. Así se prueba lo que de verdad le llega a Mercado Pago, incluida la
// llave de idempotencia que el SDK genera con uuid.v4: se escribió al forzar
// uuid 11 (oct-2026, el 9.x tiene un aviso) para que el cambio no la rompa.

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

process.env.PASARELA_PAGO = 'mercadopago';
process.env.MP_ACCESS_TOKEN = 'TEST-token-de-prueba';

// node-fetch falso, puesto en la caché de require donde el SDK lo va a buscar.
const pedidos = [];
let respuesta = { status: 201, cuerpo: { id: 'pref-1', init_point: 'https://mp.test/checkout/pref-1' } };
function fetchFalso(url, init) {
    pedidos.push({ url, init, cuerpo: JSON.parse(init.body) });
    const { status, cuerpo } = respuesta;
    return Promise.resolve({
        ok: status >= 200 && status < 300,
        status,
        headers: { raw: () => ({}) },
        json: async () => cuerpo,
    });
}
fetchFalso.default = fetchFalso;
Object.defineProperty(fetchFalso, '__esModule', { value: true });

const dirSdk = path.dirname(require.resolve('mercadopago'));
const rutaFetch = require.resolve('node-fetch', { paths: [dirSdk] });
require.cache[rutaFetch] = { id: rutaFetch, filename: rutaFetch, loaded: true, exports: fetchFalso };

const { generarLinkDePago, PASARELA_ACTIVA } = require('../src/integraciones/payment_links');

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const encabezado = (init, nombre) => {
    const h = init.headers || {};
    const k = Object.keys(h).find((x) => x.toLowerCase() === nombre.toLowerCase());
    return k ? h[k] : undefined;
};

test('la pasarela activa en la prueba es Mercado Pago', () => {
    assert.strictEqual(PASARELA_ACTIVA, 'mercadopago');
});

test('devuelve el init_point que contesta Mercado Pago', async () => {
    pedidos.length = 0;
    const url = await generarLinkDePago(260, 'Pedido Tacos Aragón #4096', 'TA-4096');
    assert.strictEqual(url, 'https://mp.test/checkout/pref-1');
    assert.strictEqual(pedidos.length, 1);
});

test('crea la preferencia con el monto, la moneda y la referencia del ticket', async () => {
    pedidos.length = 0;
    await generarLinkDePago(260, 'Pedido Tacos Aragón #4096', 'TA-4096');
    const { url, init, cuerpo } = pedidos[0];
    assert.match(url, /^https:\/\/api\.mercadopago\.com\/checkout\/preferences\/?$/);
    assert.strictEqual(init.method, 'POST');
    assert.strictEqual(encabezado(init, 'Authorization'), 'Bearer TEST-token-de-prueba');
    assert.deepStrictEqual(cuerpo.items, [{ title: 'Pedido Tacos Aragón #4096', quantity: 1, unit_price: 260, currency_id: 'MXN' }]);
    assert.strictEqual(cuerpo.external_reference, 'TA-4096');
    assert.deepStrictEqual(cuerpo.payment_methods.excluded_payment_types.map((t) => t.id), ['ticket', 'bank_transfer', 'atm']);
});

test('el link vence en unos 30 minutos', async () => {
    pedidos.length = 0;
    const antes = Date.now();
    await generarLinkDePago(100, 'x', 'TA-1');
    const vence = Date.parse(pedidos[0].cuerpo.expiration_date_to);
    const minutos = (vence - antes) / 60000;
    assert.ok(minutos > 29 && minutos < 31, `vence en ${minutos} min`);
});

test('cada link lleva su propia llave de idempotencia UUID v4', async () => {
    pedidos.length = 0;
    await generarLinkDePago(100, 'a', 'TA-1');
    await generarLinkDePago(100, 'b', 'TA-2');
    const llaves = pedidos.map((p) => encabezado(p.init, 'X-Idempotency-Key'));
    for (const llave of llaves) assert.match(String(llave), UUID_V4);
    assert.notStrictEqual(llaves[0], llaves[1]);
});

test('un rechazo de Mercado Pago (4xx) se propaga sin reintentar', async () => {
    pedidos.length = 0;
    respuesta = { status: 401, cuerpo: { message: 'invalid access token', status: 401 } };
    try {
        await assert.rejects(() => generarLinkDePago(100, 'x', 'TA-1'), (e) => e.status === 401);
        assert.strictEqual(pedidos.length, 1);
    } finally {
        respuesta = { status: 201, cuerpo: { id: 'pref-1', init_point: 'https://mp.test/checkout/pref-1' } };
    }
});

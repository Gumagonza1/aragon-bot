// 🧪 LINK DE PAGO CON STRIPE (src/integraciones/payment_links.js), sin red
//
// El bot pide la liga a tacos-api (POST /api/cobros/stripe/liga). Lo que no
// puede pasar: mandarle al cliente algo que no es una liga de Stripe, pedirla
// sin token, o quedarse colgado si tacos-api no contesta (quien llama avisa al
// admin con el motivo, como con Mercado Pago).
//
// Correr: node --test tests/payment_links.test.js

const test   = require('node:test');
const assert = require('node:assert');

const { crearLigaStripe } = require('../src/integraciones/payment_links');

const API = 'http://tacos-api:3001';

function fetchFalso(status, cuerpo) {
    const llamadas = [];
    const f = async (url, init) => {
        llamadas.push({ url: String(url), init, cuerpo: JSON.parse(init.body) });
        return { ok: status >= 200 && status < 300, status, json: async () => cuerpo };
    };
    return { f, llamadas };
}

test('pide la liga a tacos-api con el ticket, el total y el token, y la regresa', async () => {
    const { f, llamadas } = fetchFalso(200, { url: 'https://checkout.stripe.com/c/pay/cs_live_1', sesion: 'cs_live_1', expira: 1 });
    const liga = crearLigaStripe({ apiUrl: API, token: 'tok', fetch: f });
    const url = await liga(272.5, 'Pedido Tacos Aragón #6-19437', 'TA-6-19437');
    assert.strictEqual(url, 'https://checkout.stripe.com/c/pay/cs_live_1');
    assert.strictEqual(llamadas.length, 1);
    assert.strictEqual(llamadas[0].url, 'http://tacos-api:3001/api/cobros/stripe/liga');
    assert.strictEqual(llamadas[0].init.method, 'POST');
    assert.strictEqual(llamadas[0].init.headers['x-api-token'], 'tok');
    assert.deepStrictEqual(llamadas[0].cuerpo, { recibo: 'TA-6-19437', monto: 272.5, descripcion: 'Pedido Tacos Aragón #6-19437' });
});

test('sin token no llama', async () => {
    const { f, llamadas } = fetchFalso(200, { url: 'https://checkout.stripe.com/x' });
    await assert.rejects(crearLigaStripe({ apiUrl: API, token: '', fetch: f })(100, 'x', 'TA-1'), /TACOS_API_TOKEN/);
    assert.strictEqual(llamadas.length, 0);
});

test('tacos-api dice que no: truena con el motivo (el admin se entera)', async () => {
    for (const [status, cuerpo, motivo] of [
        [503, { error: 'Stripe no está configurado' }, /503: Stripe no está configurado/],
        [400, { error: 'monto fuera de rango' }, /400: monto fuera de rango/],
        [502, null, /502: sin liga/],
    ]) {
        const { f } = fetchFalso(status, cuerpo);
        await assert.rejects(crearLigaStripe({ apiUrl: API, token: 'tok', fetch: f })(100, 'x', 'TA-1'), motivo);
    }
});

test('una respuesta sin liga https no llega al cliente', async () => {
    for (const cuerpo of [{}, { url: '' }, { url: 'http://checkout.stripe.com/x' }, { url: 'javascript:alert(1)' }, { url: 42 }]) {
        const { f } = fetchFalso(200, cuerpo);
        await assert.rejects(crearLigaStripe({ apiUrl: API, token: 'tok', fetch: f })(100, 'x', 'TA-1'), /sin liga/, JSON.stringify(cuerpo));
    }
});

test('tacos-api caído o lento: truena, no se cuelga', async () => {
    const f = async () => { throw new Error('The operation was aborted due to timeout'); };
    await assert.rejects(crearLigaStripe({ apiUrl: API, token: 'tok', fetch: f })(100, 'x', 'TA-1'), /tacos-api no contestó: The operation was aborted/);
});

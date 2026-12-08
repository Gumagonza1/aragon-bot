// 🧪 COBRO CODI AL CONFIRMAR (src/bot/cobro_codi.js), sin red
//
// El bot pide el cobro a tacos-api y le dice al cliente qué hacer. Lo que no
// puede pasar: confundir "código" con CoDi, que un pedido se quede atorado
// porque tacos-api o pey no contestaron, o decirle al cliente algo que no pasó.
//
// Correr: node --test tests/cobro_codi.test.js

const test   = require('node:test');
const assert = require('node:assert');

const { crearCobroCodi, mensajeAlCliente, esCodi, esDeCobro } = require('../src/bot/cobro_codi');

test('esCodi: el método CoDi en cualquier forma, y "código" no', () => {
    for (const s of ['codi', 'CoDi', 'CODI', '💳 PAGO: CoDi', 'pago con codi']) assert.strictEqual(esCodi(s), true, s);
    for (const s of ['código postal', 'codigo', 'transferencia', 'link de pago', '', null, undefined]) assert.strictEqual(esCodi(s), false, String(s));
});

test('esDeCobro: solo los mensajes que dejó el cobro CoDi en la cola', () => {
    assert.strictEqual(esDeCobro({ id: 'codi-1764559200000-ab12cd34' }), true);
    assert.strictEqual(esDeCobro({ id: 'app-1764559200000-ab12cd34' }), false);
    assert.strictEqual(esDeCobro({ id: 'web-1' }), false);
    assert.strictEqual(esDeCobro(null), false);
});

function fetchFalso(responder) {
    const llamadas = [];
    const f = async (url, op) => {
        llamadas.push({ url: String(url), op, cuerpo: JSON.parse(op.body) });
        return responder(llamadas.length);
    };
    return { f, llamadas };
}
const respuesta = (status, datos) => ({ ok: status < 300, status, json: async () => datos });

test('cobrar: lo que se le manda a tacos-api', async () => {
    const { f, llamadas } = fetchFalso(() => respuesta(200, { modo: 'push', cobro: 3, push: true, url: null }));
    const c = crearCobroCodi({ apiUrl: 'http://tacos-api:3001', token: 'tok', fetch: f });
    const r = await c.cobrar({ recibo: 5101, telefono: '6670001234', monto: '185' });
    assert.deepStrictEqual(r, { modo: 'push', cobro: 3, push: true, url: null });
    assert.strictEqual(llamadas[0].url, 'http://tacos-api:3001/api/cobros/codi');
    assert.strictEqual(llamadas[0].op.method, 'POST');
    assert.strictEqual(llamadas[0].op.headers['x-api-token'], 'tok');
    assert.deepStrictEqual(llamadas[0].cuerpo, { recibo: '5101', telefono: '6670001234', monto: 185, origen: 'bot' });
});

test('cobrar sin teléfono: no se manda el campo (tacos-api manda la liga)', async () => {
    const { f, llamadas } = fetchFalso(() => respuesta(200, { modo: 'liga', url: 'https://app.pey.mx/payment-link/L1' }));
    await crearCobroCodi({ apiUrl: 'http://x', token: 't', fetch: f }).cobrar({ recibo: '5101', telefono: null, monto: 99 });
    assert.strictEqual('telefono' in llamadas[0].cuerpo, false);
});

test('cobrar nunca truena: error HTTP, respuesta rara o red caída → modo error', async () => {
    const casos = [
        [() => respuesta(503, { error: 'CoDi no está configurado' }), 'CoDi no está configurado'],
        [() => respuesta(500, null), 'HTTP 500'],
        [() => respuesta(200, { nada: 1 }), 'HTTP 200'],
        [() => { throw new Error('connect ECONNREFUSED'); }, 'connect ECONNREFUSED'],
    ];
    for (const [responder, motivo] of casos) {
        const { f } = fetchFalso(responder);
        const r = await crearCobroCodi({ apiUrl: 'http://x', token: 't', fetch: f }).cobrar({ recibo: '1', monto: 1 });
        assert.deepStrictEqual(r, { modo: 'error', motivo });
    }
});

test('mensaje al cliente: notificación al banco', () => {
    const m = mensajeAlCliente({ modo: 'push' }, 185);
    assert.match(m, /cobro CoDi por \*\$185\* a la app de tu banco/);
    assert.match(m, /entra a la cocina/);
});

test('mensaje al cliente: liga con su URL y centavos cuando los hay', () => {
    const m = mensajeAlCliente({ modo: 'liga', url: 'https://app.pey.mx/payment-link/L1' }, 185.5);
    assert.match(m, /\*\$185\.50\*/);
    assert.match(m, /https:\/\/app\.pey\.mx\/payment-link\/L1/);
});

test('mensaje al cliente: ya pagado no dice nada; con error, que va a la cocina y paga al recibir', () => {
    assert.strictEqual(mensajeAlCliente({ modo: 'ya_pagado' }, 10), null);
    assert.match(mensajeAlCliente({ modo: 'error' }, 10), /va a la cocina; puedes pagar al recibirlo/);
    assert.match(mensajeAlCliente({ modo: 'liga', url: null }, 10), /No pude generar/, 'liga sin URL no se manda vacía');
});

test('el mensaje nunca lleva el nombre del cliente', () => {
    for (const r of [{ modo: 'push' }, { modo: 'liga', url: 'https://x' }, { modo: 'error' }]) {
        assert.doesNotMatch(mensajeAlCliente(r, 1), /\{|nombre/i);
    }
});

'use strict';

// 🧪 PRUEBAS DE LA RETENCIÓN MENSUAL — datos y objetivo (src/utilidades/nivel3_retencion.js)
//
// Lo que importa probar:
//  1. obtenerActividad revienta FUERTE si tacos-api no responde 200. El bug
//     que se arregla aquí es justo el contrario: tragarse el error y reportar
//     "no hay clientes perdidos. ¡Excelente!".
//  2. seleccionarObjetivo persigue a los que valen la pena y deja fuera a los
//     activos, a los perdidos de un solo pedido y a los perdidos muy fríos.
//
// El diseño de la promo y el PDF se prueban en nivel3_promociones.test.js.
//
// Correr: node --test tests/nivel3_retencion.test.js

const test   = require('node:test');
const assert = require('node:assert');
const http   = require('node:http');

const {
    obtenerActividad,
    seleccionarObjetivo,
    esAccionable,
    MAX_PROMOS,
} = require('../src/utilidades/nivel3_retencion');

// tacos-api de mentira: responde lo que se le diga y registra la petición.
async function apiFalso(responder) {
    const recibido = { peticiones: [] };
    const srv = http.createServer((req, res) => {
        recibido.peticiones.push({ url: req.url, token: req.headers['x-api-token'] });
        responder(req, res);
    });
    await new Promise(r => srv.listen(0, r));
    return { url: `http://127.0.0.1:${srv.address().port}`, srv, recibido };
}

test('obtenerActividad: 200 con lista → devuelve los datos y manda el x-api-token', async () => {
    const { url, srv, recibido } = await apiFalso((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ dias_historial: 180, total: 1, por_estado: { activo: 1, inactivo: 0, perdido: 0 },
                                 clientes: [{ wa_id: '5216671234567', estado: 'activo' }] }));
    });
    try {
        const data = await obtenerActividad(url, 'token-secreto', 180);
        assert.equal(data.total, 1);
        assert.equal(recibido.peticiones[0].token, 'token-secreto');
        assert.match(recibido.peticiones[0].url, /dias=180/);
    } finally { srv.close(); }
});

test('obtenerActividad: 500 (p. ej. el 402 de Loyverse por debajo) → LANZA, no lo traga', async () => {
    const { url, srv } = await apiFalso((req, res) => {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'No se pudo calcular la actividad de clientes' }));
    });
    try {
        await assert.rejects(() => obtenerActividad(url, 'x', 180), /respondió 500/);
    } finally { srv.close(); }
});

test('obtenerActividad: 200 pero sin lista de clientes → LANZA', async () => {
    const { url, srv } = await apiFalso((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
    });
    try {
        await assert.rejects(() => obtenerActividad(url, 'x', 180), /sin lista de clientes/);
    } finally { srv.close(); }
});

test('obtenerActividad: sin URL o sin token → LANZA antes de pegarle a nadie', async () => {
    await assert.rejects(() => obtenerActividad('', 'x'), /TACOS_API_URL/);
    await assert.rejects(() => obtenerActividad('http://x', ''), /TACOS_API_TOKEN/);
});

// ── seleccionarObjetivo / esAccionable ──────────────────────────────────────

const CLIENTES = [
    { wa_id: 'a', estado: 'activo',   dias_sin_pedir: 5,   pedidos: 4, total_gastado: 2000 },
    { wa_id: 'b', estado: 'inactivo', dias_sin_pedir: 20,  pedidos: 1, total_gastado: 300 },
    { wa_id: 'c', estado: 'inactivo', dias_sin_pedir: 28,  pedidos: 6, total_gastado: 1800 },
    { wa_id: 'd', estado: 'perdido',  dias_sin_pedir: 45,  pedidos: 3, total_gastado: 1500 },
    { wa_id: 'e', estado: 'perdido',  dias_sin_pedir: 45,  pedidos: 1, total_gastado: 250  }, // solo 1 pedido
    { wa_id: 'f', estado: 'perdido',  dias_sin_pedir: 120, pedidos: 8, total_gastado: 9000 }, // demasiado frío
];

test('esAccionable: inactivo sí; perdido reciente recurrente sí; el resto no', () => {
    assert.equal(esAccionable(CLIENTES[0]), false); // activo
    assert.equal(esAccionable(CLIENTES[1]), true);  // inactivo (aunque 1 pedido)
    assert.equal(esAccionable(CLIENTES[3]), true);  // perdido 45d, 3 pedidos
    assert.equal(esAccionable(CLIENTES[4]), false); // perdido 1 pedido
    assert.equal(esAccionable(CLIENTES[5]), false); // perdido 120d
});

test('seleccionarObjetivo: filtra y ordena por gasto', () => {
    const obj = seleccionarObjetivo(CLIENTES);
    assert.deepEqual(obj.map(c => c.wa_id), ['c', 'd', 'b']);
});

test('seleccionarObjetivo: respeta el tope MAX_PROMOS', () => {
    const muchos = Array.from({ length: MAX_PROMOS + 15 }, (_, i) => ({
        wa_id: `x${i}`, estado: 'inactivo', dias_sin_pedir: 20, pedidos: 2, total_gastado: 100 + i,
    }));
    assert.equal(seleccionarObjetivo(muchos).length, MAX_PROMOS);
});

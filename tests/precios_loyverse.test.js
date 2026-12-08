'use strict';

const test = require('node:test');
const assert = require('node:assert');
const https = require('https');
const { EventEmitter } = require('events');

const {
    leerArticulos, preciosPorVariante, aplicarAlCsv, aplicarAlMapa,
} = require('../src/integraciones/precios_loyverse');

const TIENDA = 'tienda-1';

function articulo(variantId, { tienda, def, borrado } = {}) {
    return {
        id: `item-${variantId}`,
        deleted_at: borrado ? '2026-11-01T00:00:00Z' : null,
        variants: [{
            variant_id: variantId,
            default_price: def === undefined ? null : def,
            stores: tienda === undefined ? [] : [{ store_id: TIENDA, price: tienda }],
        }],
    };
}

// Encabezado y forma real de datos/menu.csv (sin newline al final).
const CSV = [
    'Handle,REF,Nombre,Categoria,Precio [tacosaragon-avenidamanuel],ITEM_ID,ITEM_ID,VARIANT_ID,ITEM_ID,VARIANT_ID',
    'taco-asada,1,Taco de asada,Tacos,45,i1,i1,v1,i1,v1',
    'quesadilla,2,Quesadilla harina asada,Quesadillas,85,i2,i2,v2,i2,v2',
    'agua,3,Agua,Bebidas,0,i3,i3,v3,i3,v3',
].join('\n');

test('preciosPorVariante: manda el precio de la sucursal sobre el default', () => {
    const p = preciosPorVariante([articulo('v1', { tienda: 49, def: 45 })], TIENDA);
    assert.strictEqual(p.get('v1'), 49);
});

test('preciosPorVariante: sin precio de sucursal usa el default', () => {
    const p = preciosPorVariante([articulo('v1', { def: 45 })], TIENDA);
    assert.strictEqual(p.get('v1'), 45);
});

test('preciosPorVariante: deja fuera lo borrado y lo de precio variable', () => {
    const p = preciosPorVariante([
        articulo('v1', { tienda: 49, borrado: true }),
        articulo('v2', { tienda: null }),
    ], TIENDA);
    assert.strictEqual(p.size, 0);
});

test('preciosPorVariante: el cero cuenta (extras de $0)', () => {
    const p = preciosPorVariante([articulo('v3', { tienda: 0 })], TIENDA);
    assert.strictEqual(p.get('v3'), 0);
});

test('aplicarAlCsv: cambia el precio por VARIANT_ID y respeta lo demás', () => {
    const r = aplicarAlCsv(CSV, new Map([['v1', 49], ['v2', 89]]));
    const filas = r.csv.split('\n');
    assert.strictEqual(r.actualizados, 2);
    assert.strictEqual(filas[0], CSV.split('\n')[0]);
    assert.strictEqual(filas[1], 'taco-asada,1,Taco de asada,Tacos,49,i1,i1,v1,i1,v1');
    assert.strictEqual(filas[2], 'quesadilla,2,Quesadilla harina asada,Quesadillas,89,i2,i2,v2,i2,v2');
    assert.strictEqual(filas[3], 'agua,3,Agua,Bebidas,0,i3,i3,v3,i3,v3');
    assert.ok(!r.csv.endsWith('\n'));
});

test('aplicarAlCsv: sin las columnas que necesita no toca nada', () => {
    const csv = 'Nombre,Precio\nTaco,45';
    const r = aplicarAlCsv(csv, new Map([['v1', 49]]));
    assert.strictEqual(r.csv, csv);
    assert.strictEqual(r.actualizados, 0);
});

test('aplicarAlMapa: el mismo producto con dos llaves se actualiza y se cuenta una vez', () => {
    const taco = { id: 'i1', variant_id: 'v1', nombre: 'Taco de asada', precio: 45 };
    const mapa = { 'taco de asada': taco, 'taco de asada ': taco };
    const n = aplicarAlMapa(mapa, new Map([['v1', 49]]));
    assert.strictEqual(n, 1);
    assert.strictEqual(taco.precio, 49);
});

test('aplicarAlMapa: lo que Loyverse no trae se queda con su precio', () => {
    const mapa = { suelto: { id: 'i9', variant_id: 'v9', nombre: 'Suelto', precio: 30 } };
    assert.strictEqual(aplicarAlMapa(mapa, new Map([['v1', 49]])), 0);
    assert.strictEqual(mapa.suelto.precio, 30);
});

function conRespuestas(respuestas, fn) {
    const original = https.get;
    const pedidas = [];
    https.get = (opciones, cb) => {
        pedidas.push(opciones.path);
        const { status, cuerpo } = respuestas.shift();
        const res = new EventEmitter();
        res.statusCode = status;
        process.nextTick(() => {
            cb(res);
            res.emit('data', JSON.stringify(cuerpo));
            res.emit('end');
        });
        const req = new EventEmitter();
        return req;
    };
    return fn(pedidas).finally(() => { https.get = original; });
}

test('leerArticulos: sigue el cursor hasta la última página', () =>
    conRespuestas([
        { status: 200, cuerpo: { items: [articulo('v1')], cursor: 'abc' } },
        { status: 200, cuerpo: { items: [articulo('v2')] } },
    ], async pedidas => {
        const arts = await leerArticulos('token');
        assert.strictEqual(arts.length, 2);
        assert.strictEqual(pedidas.length, 2);
        assert.match(pedidas[1], /cursor=abc/);
    }));

test('leerArticulos: un error de Loyverse lanza (el bot se queda con los precios que tenía)', () =>
    conRespuestas([{ status: 401, cuerpo: {} }], async () => {
        await assert.rejects(leerArticulos('token'), /Loyverse HTTP 401/);
    }));

test('loyverse.actualizarPrecios: el recibo sale con el precio nuevo', () => {
    // Usa datos/menu.csv de verdad, como buscar_producto_pellizcada.test.js.
    const loyverse = require('../src/integraciones/loyverse');
    const taco = loyverse.buscarProducto('Taco de asada');
    assert.ok(taco, 'menu.csv no tiene Taco de asada');
    const r = loyverse.actualizarPrecios([{
        id: taco.id, variants: [{ variant_id: taco.variant_id, default_price: 1234, stores: [] }],
    }]);
    assert.strictEqual(r.actualizados, 1);
    assert.strictEqual(loyverse.buscarProducto('Taco de asada').precio, 1234);
    assert.strictEqual(r.precios.get(taco.variant_id), 1234);
});

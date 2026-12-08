'use strict';

const test = require('node:test');
const assert = require('node:assert');

// loyverse.js carga datos/menu.csv al hacer require (cargarMenuConIDs).
const { buscarProducto } = require('../src/integraciones/loyverse');

// menu.csv usa "Pellizcada ..." desde el rename de Loyverse. Los clientes (y a veces
// la IA por historial) todavía dicen "Suprema ...". Ambos deben resolver al mismo item.

const CASOS = [
    ['Pellizcada de asada',   '00000000-0000-4000-8000-000000000001'],
    ['Suprema de asada',      '00000000-0000-4000-8000-000000000001'],
    ['pellizcada de adobada', '00000000-0000-4000-8000-000000000002'],
    ['suprema de adobada',    '00000000-0000-4000-8000-000000000002'],
    ['Pellizcada de tripa',   '00000000-0000-4000-8000-000000000003'],
    ['Suprema de Tripa',      '00000000-0000-4000-8000-000000000003'],
    ['Pellizcada de ubre',    '00000000-0000-4000-8000-000000000004'],
    ['Suprema de Ubre',       '00000000-0000-4000-8000-000000000004'],
    ['Pellizcada revuelta',   '00000000-0000-4000-8000-000000000005'],
    ['Supremas revueltas',    '00000000-0000-4000-8000-000000000005'],
];

for (const [entrada, itemIdEsperado] of CASOS) {
    test(`"${entrada}" resuelve al item correcto`, () => {
        const item = buscarProducto(entrada);
        assert.ok(item, `no encontró producto para "${entrada}"`);
        assert.strictEqual(item.id, itemIdEsperado);
    });
}

test('el nombre del item en el mapa ya NO dice "suprema"', () => {
    const item = buscarProducto('Pellizcada de asada');
    assert.ok(item);
    assert.doesNotMatch(item.nombre.toLowerCase(), /suprema/);
});

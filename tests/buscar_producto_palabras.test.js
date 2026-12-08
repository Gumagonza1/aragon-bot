'use strict';
// 🧪 El buscador prefiere el producto con las mismas palabras (sin "de" ni orden)
// antes que uno cuyo nombre cabe adentro del pedido.
//   node --test tests/buscar_producto_palabras.test.js
// Necesita datos/menu.csv, igual que buscar_producto_pellizcada.test.js.

const test   = require('node:test');
const assert = require('node:assert');

const { buscarProducto } = require('../src/integraciones/loyverse');

const nombre = (pedido) => buscarProducto(pedido)?.nombre;

test('"Agua de Jamaica Litro" (como en el ejemplo del prompt) es la de litro, no el Agua de precio abierto', () => {
    assert.strictEqual(nombre('Agua de Jamaica Litro'), 'Agua Jamaica litro');
    assert.ok(buscarProducto('Agua de Jamaica Litro').precio > 0);
});

test('las otras aguas con "de" también encuentran su tamaño', () => {
    assert.strictEqual(nombre('Agua de Horchata Litro'), 'Agua Horchata Litro');
    assert.strictEqual(nombre('agua de cebada medio'), 'Agua cebada medio');
    assert.strictEqual(nombre('Agua de jamaica medio'), 'Agua Jamaica medio');
});

test('el orden de las palabras no importa', () => {
    assert.strictEqual(nombre('Litro de agua de jamaica'), 'Agua Jamaica litro');
});

test('el nombre exacto sigue igual', () => {
    assert.strictEqual(nombre('Agua Jamaica litro'), 'Agua Jamaica litro');
    assert.strictEqual(nombre('Pellizcada de asada'), 'Pellizcada de asada');
    assert.strictEqual(nombre('Taco de asada'), 'Taco de asada');
});

test('sin tamaño no adivina: sigue cayendo en el Agua de precio abierto', () => {
    // El prompt obliga a preguntar litro o medio; aquí no se elige uno al azar.
    assert.strictEqual(buscarProducto('Agua de jamaica').precio, 0);
});

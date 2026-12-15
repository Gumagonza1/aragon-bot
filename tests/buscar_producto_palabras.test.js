'use strict';
// 🧪 El buscador prefiere el producto con las mismas palabras (sin "de" ni orden)
// antes que uno cuyo nombre cabe adentro del pedido.
//   node --test tests/buscar_producto_palabras.test.js
// Necesita datos/menu.csv, igual que buscar_producto_pellizcada.test.js.

const test   = require('node:test');
const assert = require('node:assert');

const { buscarProducto, resolverProducto } = require('../src/integraciones/loyverse');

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

test('sin tamaño no adivina: ni un tamaño al azar ni el Agua de precio abierto', () => {
    // El prompt obliga a preguntar litro o medio. Antes caía en el "Agua" de $0 y
    // el ticket salía sin cobrarla; ahora no hay producto y el pedido se revisa.
    assert.strictEqual(buscarProducto('Agua de jamaica'), null);
    const r = resolverProducto('Agua de jamaica');
    assert.strictEqual(r.motivo, 'ambiguo');
    assert.ok(r.opciones.includes('Agua Jamaica litro') && r.opciones.includes('Agua Jamaica medio'));
});

// ── Con el menú real: lo que antes se adivinaba mal ──────────────────────────

test('"Coca Cola" es la CocaCola que se cobra, no la Zero de precio variable', () => {
    for (const n of ['Coca Cola', 'Coca', 'Coca-Cola', 'cocacola']) {
        assert.strictEqual(nombre(n), 'CocaCola', n);
        assert.ok(buscarProducto(n).precio > 0, n);
    }
});

test('un insumo del menú no se vende: "Agua de cebada" no cae en la cebada de $0', () => {
    assert.strictEqual(buscarProducto('Agua de cebada'), null);
    assert.strictEqual(buscarProducto('cebada'), null);
});

test('la carne del paréntesis completa el nombre; sin ella no se adivina', () => {
    const con = (n, mods) => buscarProducto(n, mods)?.nombre;
    assert.strictEqual(con('Taco', 'tripa, con todo'), 'Taco de tripa');
    assert.strictEqual(con('Planchada', 'asada'), 'Planchada de asada');
    assert.strictEqual(con('Pellizcada', 'asada, con todo'), 'Pellizcada de asada');
    assert.strictEqual(buscarProducto('Taco'), null);
});

test('lo que no está en el menú no se convierte en otro producto', () => {
    assert.strictEqual(buscarProducto('Combo aniversario'), null);
    assert.strictEqual(buscarProducto('Coca cola 600'), null);
    assert.strictEqual(resolverProducto('Hamburguesa').motivo, 'no_esta');
});

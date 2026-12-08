'use strict';
// 🧪 Qué producto del menú es un nombre (src/integraciones/producto_menu.js).
//   node --test tests/producto_menu.test.js
// No necesita datos/: el menú va aquí mismo.

const test   = require('node:test');
const assert = require('node:assert');

const { resolver, palabras, deVenta, vocabularioDe } = require('../src/integraciones/producto_menu');

const fila = (nombre, precio, categoria = 'Alimentos', variable = false) =>
    ({ id: `id-${nombre}`, variant_id: `v-${nombre}`, nombre, precio, categoria, variable });
const MENU = {};
for (const p of [
    fila('Taco de asada', 49), fila('Taco de adobada', 40), fila('Taco de tripa', 50),
    fila('Taco de harina de asada', 60), fila('Taco de harina de tripa', 62), fila('Taco revuelto', 52),
    fila('Planchada de asada', 85), fila('Planchada de adobada', 80), fila('Planchada de harina', 95),
    fila('Pellizcada de asada', 85), fila('Pellizcada de adobada', 80), fila('Pellizcada revuelta', 90),
    fila('Pellizcada solita', 35), fila('Quesadilla harina asada', 89), fila('Quesadilla de adobada', 80),
    fila('combo del mes', 109), fila('Combo mini', 89), fila('Orden', 0), fila('Tostinachos de Asada', 79),
    fila('Agua', 0, 'Bebidas'), fila('Agua Jamaica litro', 32, 'Bebidas'), fila('Agua Jamaica medio', 20, 'Bebidas'),
    fila('Agua cebada Litro', 32, 'Bebidas'), fila('CocaCola', 35, 'Bebidas'),
    fila('Coca-Cola sin azúcar', 35, 'Bebidas'), fila('Coca Cola Zero', 0, '', true),
    fila('Extra guacamole', 0), fila('Rebanada chocoflan', 35, 'Costco'),
    // insumos: en el catálogo, pero no se venden
    fila('cebada', 0, ''), fila('tripa', 0, ''), fila('Limon', 0, ''), fila('Domicilio 4', 30, 'Dom con tarjeta'),
]) {
    MENU[p.nombre.toLowerCase()] = p;
}
const VOCAB = vocabularioDe({
    ingredientes: { 'con todo': {}, 'sin cebolla': {}, 'sin frijol': {}, natural: {} },
    carnes: { asada: {}, adobada: {}, tripa: {}, ubre: {} },
    bebidas: { light: {}, 'sin hielo': {} },
    _nota: 'no es un grupo',
});
const nombre = (n, mods) => resolver(MENU, n, mods, VOCAB).producto?.nombre ?? null;

test('el nombre exacto y el mismo con otro orden o con "de"', () => {
    assert.strictEqual(nombre('Taco de asada'), 'Taco de asada');
    assert.strictEqual(nombre('TACOS DE ASADA'), 'Taco de asada');
    assert.strictEqual(nombre('Agua de Jamaica Litro'), 'Agua Jamaica litro');
    assert.strictEqual(nombre('Litro de agua de jamaica'), 'Agua Jamaica litro');
    assert.strictEqual(resolver(MENU, 'Taco de asada').como, 'exacto');
    assert.strictEqual(resolver(MENU, 'Agua de Jamaica Litro').como, 'mismas_palabras');
});

test('varias formas de decir lo mismo: suprema, coca, medio litro', () => {
    assert.strictEqual(nombre('Suprema de asada'), 'Pellizcada de asada');
    assert.strictEqual(nombre('Supremas revueltas'), 'Pellizcada revuelta');
    assert.strictEqual(nombre('Coca'), 'CocaCola');
    assert.strictEqual(nombre('Coca Cola'), 'CocaCola');
    assert.strictEqual(nombre('Coca-Cola'), 'CocaCola');
    assert.strictEqual(nombre('Coca sin azúcar'), 'Coca-Cola sin azúcar');
    assert.strictEqual(nombre('Agua de jamaica medio litro'), 'Agua Jamaica medio');
});

test('un nombre corto se completa con lo del paréntesis', () => {
    assert.strictEqual(nombre('Planchada', 'asada, con todo'), 'Planchada de asada');
    assert.strictEqual(nombre('Quesadilla', 'asada, con todo'), 'Quesadilla harina asada');
    assert.strictEqual(nombre('Pellizcada', 'asada, sin cebolla'), 'Pellizcada de asada');
    assert.strictEqual(resolver(MENU, 'Planchada', 'asada').como, 'con_el_parentesis');
});

test('entre dos que caben gana el que menos palabras le sobran', () => {
    assert.strictEqual(nombre('Taco', 'tripa, con todo'), 'Taco de tripa');
    assert.strictEqual(nombre('Taco', 'harina, tripa'), 'Taco de harina de tripa');
});

test('"mixto asada y adobada" es el revuelto, no una de las dos carnes', () => {
    assert.strictEqual(nombre('Pellizcada', 'mixto asada y adobada, bien dorada'), 'Pellizcada revuelta');
    assert.strictEqual(nombre('Taco', 'revuelto, con todo'), 'Taco revuelto');
});

test('si no dice cuál, no se adivina: queda sin resolver y con las opciones', () => {
    const r = resolver(MENU, 'Agua de jamaica', '', VOCAB);
    assert.strictEqual(r.producto, null);
    assert.strictEqual(r.motivo, 'ambiguo');
    assert.deepStrictEqual(r.opciones.sort(), ['Agua Jamaica litro', 'Agua Jamaica medio']);
    assert.strictEqual(nombre('Taco'), null);
    assert.strictEqual(nombre('Taco', 'con todo'), null);
    assert.strictEqual(nombre('Pellizcada', 'asada y adobada'), null);   // ¿una de cada una o revuelta?
    assert.strictEqual(nombre('Combo', 'asada, con todo'), null);
});

test('un solo producto que lo contiene sí es ese', () => {
    assert.strictEqual(nombre('Tostinachos'), 'Tostinachos de Asada');
    assert.strictEqual(nombre('Chocoflan'), 'Rebanada chocoflan');
    assert.strictEqual(nombre('Guacamole'), 'Extra guacamole');
});

test('lo que sobra del nombre y es una instrucción va con las instrucciones', () => {
    const orden = resolver(MENU, 'Orden de tripa', 'con todo', VOCAB);
    assert.strictEqual(orden.producto.nombre, 'Orden');
    assert.strictEqual(orden.sobrante, 'tripa');
    const taco = resolver(MENU, 'Taco de asada sin cebolla', '', VOCAB);
    assert.strictEqual(taco.producto.nombre, 'Taco de asada');
    assert.strictEqual(taco.sobrante, 'sin cebolla');
    const conTodo = resolver(MENU, 'Taco asada con todo', '', VOCAB);
    assert.strictEqual(conTodo.sobrante, 'con todo');
    assert.strictEqual(resolver(MENU, 'Coca light', '', VOCAB).producto.nombre, 'CocaCola');
});

test('lo que sobra y NO es una instrucción no se tira: no es ese producto', () => {
    assert.strictEqual(nombre('Taco de asada con queso'), null);
    assert.strictEqual(nombre('Coca cola 600'), null);
});

test('lo que no está en el menú no se convierte en otra cosa', () => {
    const r = resolver(MENU, 'Combo aniversario', 'asada, con todo', VOCAB);
    assert.strictEqual(r.producto, null);
    assert.strictEqual(r.motivo, 'no_esta');
    assert.ok(r.opciones.includes('Combo mini'));
    assert.strictEqual(nombre('Taco de pastor'), null);
    assert.strictEqual(resolver(MENU, '', '').motivo, 'vacio');
});

test('los insumos del catálogo no son productos de venta', () => {
    assert.strictEqual(nombre('tripa'), null);
    // "cebada" a secas no es el insumo: aquí es la única agua de cebada del menú.
    assert.strictEqual(nombre('cebada'), 'Agua cebada Litro');
    assert.strictEqual(nombre('Agua de cebada'), 'Agua cebada Litro');   // la única agua de cebada de este menú
    assert.strictEqual(nombre('Domicilio 4'), null);
    assert.strictEqual(deVenta(MENU['coca cola zero']), true);            // precio variable: sí se vende
    assert.strictEqual(deVenta(MENU.limon), false);
});

test('un producto nuevo en el menú se reconoce sin tocar el código', () => {
    const menu = { ...MENU, 'taco de pastor': fila('Taco de pastor', 45) };
    assert.strictEqual(resolver(menu, 'Taco de pastor').producto.nombre, 'Taco de pastor');
    assert.strictEqual(resolver(menu, 'Taco', 'pastor, con todo').producto.nombre, 'Taco de pastor');
});

test('un menú sin columna de categoría no se queda sin productos', () => {
    const sinCategoria = {};
    for (const [k, v] of Object.entries(MENU)) sinCategoria[k] = { ...v, categoria: undefined };
    assert.strictEqual(resolver(sinCategoria, 'Taco de asada').producto.nombre, 'Taco de asada');
});

test('palabras: sin relleno, sin repetir y en su orden', () => {
    assert.deepStrictEqual(palabras('Taco de harina de asada'), ['taco', 'harina', 'asada']);
    assert.deepStrictEqual(palabras('Quesadillas  de  ADOBADA.'), ['quesadilla', 'adobada']);
});

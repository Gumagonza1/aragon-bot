'use strict';
// 🧪 Los modificadores y la nota de un renglón del ticket (src/integraciones/modificadores_ticket.js).
//   node --test tests/modificadores_ticket.test.js
// No necesita datos/: la configuración de Loyverse va aquí mismo.

const test   = require('node:test');
const assert = require('node:assert');

const origLog = console.log;
console.log = () => {};   // el módulo narra cada decisión
const m = require('../src/integraciones/modificadores_ticket');
test.after(() => { console.log = origLog; });

const op = (grupo, id) => ({ modifier_id: `mod-${grupo}`, option_id: `op-${id}` });
const MODS = {
    ingredientes: {
        'con todo': op('ing', 'todo'), completo: op('ing', 'todo'),
        natural: op('ing', 'natural'), naturales: op('ing', 'natural'), 'sin verdura': op('ing', 'natural'),
        'sin frijol': op('ing', 'sinfrijol'), 'sin frijoles': op('ing', 'sinfrijol'),
        'sin cebolla': op('ing', 'sincebolla'), 'sin cebo': op('ing', 'sincebolla'),
        'sin jugo': op('ing', 'sinjugo'), 'sin jugo de tomate': op('ing', 'sinjugo'),
        'sin picante': op('ing', 'sinpicante'), 'sin chile': op('ing', 'sinpicante'),
        dorado: op('ing', 'dorado'),
    },
    carnes: { asada: op('carne', 'asada'), adobada: op('carne', 'adobada') },
    carne_simple: { asada: op('carnesimple', 'asada') },
    carne_orden: { asada: op('carneorden', 'asada') },
    combos: { 'quesadilla y taco': op('combo', 'qyt') },
    bebidas: { 'sin hielo': op('hielo', 'sin') },
    extras: { frijol: op('extra', 'frijol'), 'jugo de tomate': op('extra', 'jugo'), 'cebolla curtida': op('extra', 'curtida') },
    postres: { chocoflan: op('postre', 'choco') },
};
const opciones = (texto, producto = 'Planchada de harina') =>
    m.obtenerModificadoresLoyverse(texto, producto, MODS).modifiers.map(x => x.modifier_option_id).sort();

test('"sin frijol, sin picante": van los dos, no solo el de mejor puntaje', () => {
    assert.deepStrictEqual(opciones('planchada de harina (asada, sin frijol, sin picante)'),
        ['op-asada', 'op-sinfrijol', 'op-sinpicante']);
});

test('tres "sin" y "sin X y sin Y" en la misma frase', () => {
    assert.deepStrictEqual(opciones('planchada de harina (asada, sin cebolla, sin picante, sin frijol)'),
        ['op-asada', 'op-sincebolla', 'op-sinfrijol', 'op-sinpicante']);
    assert.deepStrictEqual(opciones('planchada de harina (asada, sin cebolla y sin frijol)'),
        ['op-asada', 'op-sincebolla', 'op-sinfrijol']);
});

test('el "frijol" de "sin frijol" no es un extra de frijol', () => {
    const r = m.obtenerModificadoresLoyverse('planchada de harina (asada, sin frijol, sin picante)', 'Planchada de harina', MODS);
    assert.ok(!r.modifiers.some(x => x.modifier_option_id === 'op-frijol'));
    assert.ok(!r.yaEnModifier.has('frijol'));
    // …pero pedido CON frijol sí lo es
    assert.ok(opciones('planchada de harina (asada, natural, con frijol)').includes('op-frijol'));
});

test('"sin jugo de tomate" es una sola opción y no deja "jugo de tomate" como extra', () => {
    assert.deepStrictEqual(opciones('planchada de harina (asada, sin jugo de tomate)'), ['op-asada', 'op-sinjugo']);
    assert.deepStrictEqual(opciones('planchada de harina (asada, sin cebolla curtida)'), ['op-asada', 'op-sincebolla']);
});

test('con un solo "sin" todo sigue como antes: una opción del grupo', () => {
    assert.deepStrictEqual(opciones('planchada de harina (asada, sin cebolla)'), ['op-asada', 'op-sincebolla']);
    assert.deepStrictEqual(opciones('planchada de harina (asada, con todo)'), ['op-asada', 'op-todo']);
    assert.deepStrictEqual(opciones('planchada de harina (asada, con todo, sin cebolla)'), ['op-asada', 'op-sincebolla']);
    assert.deepStrictEqual(opciones('planchada de harina (asada, naturales)'), ['op-asada', 'op-natural']);
});

test('"sin verdura" es natural, no un ingrediente menos', () => {
    assert.deepStrictEqual(m.verdurasSin(MODS.ingredientes, 'asada, sin verdura, sin picante').map(x => x.key), ['sin picante']);
    assert.deepStrictEqual(m.verdurasSin(MODS.ingredientes, 'asada, con todo'), []);
    assert.deepStrictEqual(m.verdurasSin(null, 'sin frijol'), []);
});

test('verdurasSin: una vez por opción, con la clave más larga y en el orden del texto', () => {
    assert.deepStrictEqual(m.verdurasSin(MODS.ingredientes, 'sin jugo de tomate y sin cebolla').map(x => x.key),
        ['sin jugo de tomate', 'sin cebolla']);
});

test('la nota conserva el "sin" que no quedó como modificador', () => {
    // "sin asientos" no tiene opción en Loyverse: va a la nota con sus palabras.
    const ya = new Set(['sin frijol', 'sin picante', 'asada']);
    assert.strictEqual(m.resolverLineNote('sin asientos, sin frijol, sin picante', ya), 'sin asientos');
    // Con el modificador puesto, la instrucción ya no se repite en la nota.
    assert.strictEqual(m.resolverLineNote('sin frijol y sin picante', ya), null);
    // "frijol" como extra no cubre "sin frijol": antes se borraba de la nota.
    assert.strictEqual(m.resolverLineNote('sin frijol', new Set(['frijol', 'sin picante'])), 'sin frijol');
});

test('sinLoNegado quita solo lo que va después de un "sin"', () => {
    assert.strictEqual(m.sinLoNegado('asada, sin frijol y con cebolla curtida').replace(/\s+/g, ' ').trim(),
        'asada, y con cebolla curtida');
    assert.strictEqual(m.sinLoNegado('asada, con todo'), 'asada, con todo');
    assert.strictEqual(m.sinLoNegado(null), '');
});

test('filtrarModificadoresValidos: lo que el producto no tiene en Loyverse se rechaza', () => {
    const mods = [{ modifier_id: 'mod-ing', modifier_option_id: 'op-todo' }, { modifier_id: 'mod-extra', modifier_option_id: 'op-frijol' }];
    const r = m.filtrarModificadoresValidos(mods, 'item-1', { 'item-1': { modifier_ids: ['mod-ing'] } });
    assert.deepStrictEqual(r.validos.map(x => x.modifier_option_id), ['op-todo']);
    assert.deepStrictEqual(r.rechazados.map(x => x.modifier_option_id), ['op-frijol']);
    // Sin el mapa de productos no se puede validar: pasa todo, como siempre.
    assert.strictEqual(m.filtrarModificadoresValidos(mods, 'item-1', {}).validos.length, 2);
    // Con mapa pero sin ese producto: se rechaza todo.
    assert.strictEqual(m.filtrarModificadoresValidos(mods, 'item-9', { 'item-1': { modifier_ids: [] } }).validos.length, 0);
});

test('sin configuración de modificadores no truena', () => {
    assert.deepStrictEqual(m.obtenerModificadoresLoyverse('taco (asada)', 'Taco', undefined).modifiers, []);
});

test('lo que no tiene modificador (sin asiento, sin queso) va a la nota del renglón', () => {
    const ya = new Set(['sin picante', 'sin picor']);
    assert.strictEqual(m.resolverLineNote('sin asiento', new Set()), 'sin asiento');
    assert.strictEqual(m.resolverLineNote('sin queso y sin picante', ya), 'sin queso');
    assert.strictEqual(m.resolverLineNote('sin picante y sin queso', ya), 'sin queso');
    assert.strictEqual(m.resolverLineNote('sin queso y sin asiento', ya), 'sin queso, sin asiento');
    assert.strictEqual(m.resolverLineNote('sin picante', ya), null);
});

// 🥩 La carne que ya dice el nombre (Antonio 10-dic-2026)

test('"Taco de asada" ya trae la carne: no se le busca modificador de carne', () => {
    assert.deepStrictEqual(opciones('taco de asada (con todo)', 'Taco de asada'), ['op-todo']);
    assert.deepStrictEqual(opciones('taco de asada (sin frijol, sin picante)', 'Taco de asada'),
        ['op-sinfrijol', 'op-sinpicante']);
    // Aunque el renglón repita la carne entre paréntesis.
    assert.deepStrictEqual(opciones('quesadilla harina asada (asada, con todo)', 'Quesadilla harina asada'), ['op-todo']);
});

test('una porción con la carne en el nombre tampoco lleva la carne de las órdenes', () => {
    assert.deepStrictEqual(opciones('porcion de asada (con todo)', 'Porción de asada'), ['op-todo']);
    // La "Orden" no la trae en el nombre: esa sí.
    const orden = m.obtenerModificadoresLoyverse('orden (asada, con todo)', 'Orden', MODS).modifiers;
    assert.ok(orden.some(x => x.modifier_id === 'mod-carneorden' && x.modifier_option_id === 'op-asada'));
});

test('los productos sin carne en el nombre la siguen llevando', () => {
    assert.deepStrictEqual(opciones('planchada de harina (adobada, con todo)'), ['op-adobada', 'op-todo']);
    // Revuelto: todas las carnes que diga.
    assert.deepStrictEqual(opciones('taco revuelto (asada y adobada, con todo)', 'Taco revuelto'),
        ['op-adobada', 'op-asada', 'op-todo']);
});

test('carneDelNombre: palabra completa del nombre, o nada', () => {
    assert.strictEqual(m.carneDelNombre(MODS.carnes, 'quesadilla harina asada'), 'asada');
    assert.strictEqual(m.carneDelNombre(MODS.carnes, 'taco de adobada'), 'adobada');
    assert.strictEqual(m.carneDelNombre(MODS.carnes, 'planchada de harina'), null);
    assert.strictEqual(m.carneDelNombre(MODS.carnes, 'taco revuelto'), null);
    assert.strictEqual(m.carneDelNombre(MODS.carnes, 'asadas'), null);
    assert.strictEqual(m.carneDelNombre(undefined, 'taco de asada'), null);
    assert.strictEqual(m.carneDelNombre(MODS.carnes, ''), null);
});

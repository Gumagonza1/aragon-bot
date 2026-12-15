'use strict';
// 🧪 El renglón de un combo en el ticket (src/integraciones/combo_ticket.js).
//   node --test tests/combo_ticket.test.js
// No necesita datos/: el menú y la configuración de Loyverse van aquí mismo.

const test   = require('node:test');
const assert = require('node:assert');

const origLog = console.log;
console.log = () => {};   // los módulos narran cada decisión
const combo = require('../src/integraciones/combo_ticket');
const productoMenu = require('../src/integraciones/producto_menu');
test.after(() => { console.log = origLog; });

const op = (grupo, id) => ({ modifier_id: `mod-${grupo}`, option_id: `op-${id}` });
const MODS = {
    ingredientes: {
        'con todo': op('ing', 'todo'), completo: op('ing', 'todo'),
        natural: op('ing', 'natural'), naturales: op('ing', 'natural'), 'todo aparte': op('ing', 'natural'),
        'sin verdura': op('ing', 'natural'),
        'sin frijol': op('ing', 'sinfrijol'), 'sin frijoles': op('ing', 'sinfrijol'),
        'sin cebolla': op('ing', 'sincebolla'),
        'sin picante': op('ing', 'sinpicante'), 'sin chile': op('ing', 'sinpicante'),
        dorado: op('ing', 'dorado'), semidorado: op('ing', 'semi'),
    },
    carnes: { asada: op('carne', 'asada'), adobada: op('carne', 'adobada'), tripa: op('carne', 'tripa') },
    carne_simple: {
        asada: op('carnecombo', 'asada'), carne: op('carnecombo', 'asada'),
        adobada: op('carnecombo', 'adobada'), mixto: op('carnecombo', 'mixto'),
    },
    combos: { 'quesadilla y taco': op('combo', 'qyt'), 'planchada y taco': op('combo', 'pyt') },
    bebidas: { 'jamaica de litro': op('bebida', 'jamaica') },
    extras: { frijol: op('extra', 'frijol'), 'cebolla curtida': op('extra', 'curtida') },
    postres: { chocoflan: op('postre', 'choco') },
};
// Qué grupos tiene cada combo en Loyverse.
const GRUPOS = {
    'combo del mes': ['mod-ing', 'mod-carnecombo'],
    'combo familiar': ['mod-ing', 'mod-carnecombo', 'mod-bebida'],
    'combo taquitos': ['mod-ing', 'mod-carnecombo'],
    'combo octubre': ['mod-ing', 'mod-combo'],
    'combo harinita': ['mod-ing'],
    'combo finde': ['mod-ing', 'mod-postre'],
};
const MENU = {};
for (const nombre of ['Taco de asada', 'Taco de adobada', 'Quesadilla harina asada', 'Planchada de asada',
    'Pellizcada de tripa', 'Taquito de asadita', 'Taquito de tripa', 'combo del mes', 'Combo familiar', 'Agua Jamaica litro']) {
    MENU[nombre.toLowerCase()] = { nombre, categoria: 'Alimentos', precio: 10 };
}
const CARNES = ['asada', 'adobada', 'tripa', 'mixto'];
const PIEZAS = combo.piezasDe(productoMenu.catalogo(MENU), CARNES);

const NOMBRE_OPCION = { 'op-todo': 'con todo', 'op-natural': 'natural', 'op-sinfrijol': 'sin frijol',
    'op-sincebolla': 'sin cebolla', 'op-sinpicante': 'sin picante', 'op-dorado': 'dorado', 'op-semi': 'semidorado',
    'op-asada': 'asada', 'op-adobada': 'adobada', 'op-mixto': 'mixto', 'op-qyt': 'quesadilla y taco',
    'op-pyt': 'planchada y taco', 'op-jamaica': 'jamaica de litro', 'op-choco': 'chocoflan' };

/** El renglón como lo lee la cocina: los modificadores en orden y la nota. */
function renglon(texto, mods = MODS) {
    const nombre = texto.slice(0, texto.indexOf('(') > -1 ? texto.indexOf('(') : texto.length).trim();
    const permitidos = GRUPOS[nombre.toLowerCase()] || [];
    const r = combo.armar(nombre, texto, {
        mods, piezas: PIEZAS, carnes: CARNES,
        filtrar: (lista) => ({ validos: lista.filter(m => permitidos.includes(m.modifier_id)) }),
    });
    return [r.modificadores.map(m => NOMBRE_OPCION[m.modifier_option_id]).join(' + '), r.nota];
}

test('las piezas salen del menú: la primera palabra de lo que lleva carne', () => {
    assert.deepStrictEqual([...PIEZAS].sort(), ['pellizcada', 'planchada', 'quesadilla', 'taco', 'taquito']);
});

test('el combo de una carne y con todo: dos modificadores y sin nota', () => {
    assert.deepStrictEqual(renglon('combo del mes (asada, con todo)'), ['con todo + asada', null]);
});

test('el mixto usa la opción Mixto y no deja la carne en la nota', () => {
    assert.deepStrictEqual(renglon('combo del mes (mixto asada y adobada, con todo)'), ['con todo + mixto', null]);
    assert.deepStrictEqual(renglon('combo del mes (mixto (asada y adobada), con todo)'), ['con todo + mixto', null]);
    assert.deepStrictEqual(renglon('combo del mes (revuelto, naturales)'), ['natural + mixto', null]);
    assert.deepStrictEqual(renglon('combo del mes (asada y adobada, con todo)'), ['con todo + mixto', null]);
    assert.deepStrictEqual(renglon('combo del mes (mitad asada y mitad adobada, con todo)'), ['con todo + mixto', null]);
});

test('el mixto con lo que no tiene modificador: eso va a la nota', () => {
    assert.deepStrictEqual(
        renglon('combo del mes (mixto asada y adobada, con todo, bolsa separada, 2 tortillas doradas, cebolla curtida)'),
        ['con todo + mixto', 'bolsa separada, 2 tortillas doradas, cebolla curtida']);
});

test('varios "sin" para todo el combo: cada uno es un modificador', () => {
    assert.deepStrictEqual(renglon('combo del mes (asada, sin picante y sin frijol)'),
        ['sin picante + sin frijol + asada', null]);
    assert.deepStrictEqual(renglon('Combo familiar (asada, sin cebolla, sin picante, sin frijol)'),
        ['sin cebolla + sin picante + sin frijol + asada', null]);
    assert.deepStrictEqual(renglon('combo del mes (mixto asada y adobada, sin cebolla y sin picante)'),
        ['sin cebolla + sin picante + mixto', null]);
});

test('"sin cebolla y picante": el modificador que es seguro y las palabras del cliente en la nota', () => {
    assert.deepStrictEqual(renglon('combo del mes (mixto asada y adobada, sin cebolla y picante)'),
        ['sin cebolla + mixto', 'sin cebolla y picante']);
});

test('la verdura repartida por pieza va a la nota; la carne de todo el combo, de modificador', () => {
    assert.deepStrictEqual(renglon('combo del mes (asada, quesadilla con todo, taco natural)'),
        ['asada', 'quesadilla con todo, taco natural']);
    assert.deepStrictEqual(renglon('combo del mes (asada, taco natural y quesadilla sin frijol)'),
        ['asada', 'taco natural y quesadilla sin frijol']);
    assert.deepStrictEqual(renglon('Combo familiar (asada, pellizcada sin picante y sin frijol, lo demás con todo)'),
        ['asada', 'pellizcada sin picante y sin frijol, lo demás con todo']);
    assert.deepStrictEqual(renglon('Combo taquitos (asada, 2 naturales y 1 con todo)'),
        ['asada', '2 naturales y 1 con todo']);
    assert.deepStrictEqual(renglon('combo del mes (asada, uno natural y otro con todo)'),
        ['asada', 'uno natural y otro con todo']);
    assert.deepStrictEqual(renglon('combo del mes (asada, mitad con todo y mitad natural)'),
        ['asada', 'mitad con todo y mitad natural']);
});

test('la carne repartida por pieza va a la nota; la verdura de todo el combo, de modificador', () => {
    assert.deepStrictEqual(renglon('combo del mes (quesadilla de asada y taco de adobada, con todo)'),
        ['con todo', 'quesadilla de asada y taco de adobada']);
    assert.deepStrictEqual(renglon('combo del mes (1 taco adobada, resto asada, sin cebolla)'),
        ['sin cebolla', '1 taco adobada, resto asada']);
    assert.deepStrictEqual(renglon('Combo taquitos (2 de adobada, 1 de asada) (naturales)'),
        ['natural', '2 de adobada, 1 de asada']);
});

test('todo repartido por pieza: nada de modificadores y el renglón completo en la nota', () => {
    assert.deepStrictEqual(renglon('combo del mes (quesadilla de asada con todo, taco de adobada natural)'),
        ['', 'quesadilla de asada con todo, taco de adobada natural']);
});

test('las piezas piden la misma carne: esa es la del combo', () => {
    assert.deepStrictEqual(renglon('combo del mes (quesadilla de asada con todo, taco de asada natural)'),
        ['asada', 'quesadilla de asada con todo, taco de asada natural']);
    assert.deepStrictEqual(renglon('Combo taquitos (3 adobada, naturales)'), ['natural + adobada', null]);
});

test('una excepción de una pieza no quita lo que es para todo el combo', () => {
    assert.deepStrictEqual(renglon('combo del mes (asada, con todo, excepto un taco natural)'),
        ['con todo + asada', 'excepto un taco natural']);
    assert.deepStrictEqual(renglon('combo del mes (mixto asada y adobada, sin cebolla, taco semi dorado)'),
        ['sin cebolla + mixto', 'taco semi dorado']);
});

test('"cebollita asada" no es la carne del combo', () => {
    assert.deepStrictEqual(renglon('combo del mes (adobada, con todo, cebollita asada)'),
        ['con todo + adobada', 'cebollita asada']);
    assert.deepStrictEqual(renglon('combo del mes (carne asada, con todo, la carne bien picada)'),
        ['con todo + asada', 'la carne bien picada']);
    assert.deepStrictEqual(renglon('combo del mes (asada, con todo, mixto de salsas aparte)'),
        ['con todo + asada', 'mixto de salsas aparte']);
});

test('la carne y la verdura en la misma parte, sin coma', () => {
    assert.deepStrictEqual(renglon('combo del mes (mixto asada y adobada con todo)'), ['con todo + mixto', null]);
    assert.deepStrictEqual(renglon('combo del mes (adobada sin cebolla)'), ['sin cebolla + adobada', null]);
});

test('con dos combos, "1 de asada y 1 de adobada" no es mixto: va a la nota', () => {
    assert.deepStrictEqual(renglon('combo del mes (1 de asada y 1 de adobada, con todo)'),
        ['con todo', '1 de asada y 1 de adobada']);
    assert.deepStrictEqual(renglon('combo del mes (uno de asada y otro mixto, con todo)'),
        ['con todo', 'uno de asada y otro mixto']);
});

test('una carne que los combos no llevan se queda en la nota, sin modificador de carne', () => {
    assert.deepStrictEqual(renglon('combo del mes (tripa, con todo)'), ['con todo', 'tripa']);
    assert.deepStrictEqual(renglon('combo del mes (asada y tripa, con todo)'), ['con todo', 'asada y tripa']);
});

test('un modificador que ese combo no tiene en Loyverse no se usa: su texto va a la nota', () => {
    assert.deepStrictEqual(renglon('Combo harinita (asada, naturales)'), ['natural', 'asada']);
    assert.deepStrictEqual(renglon('Combo harinita (mixto asada y adobada, con todo)'),
        ['con todo', 'mixto asada y adobada']);
    assert.deepStrictEqual(renglon('combo del mes (quesadilla y taco, asada, con todo)'),
        ['con todo + asada', 'quesadilla y taco']);
});

test('el tipo de combo nombra piezas sin repartir nada', () => {
    assert.deepStrictEqual(renglon('Combo octubre (Quesadilla y taco, mixto asada y adobada, con todo)'),
        ['con todo + quesadilla y taco', 'mixto asada y adobada']);
    assert.deepStrictEqual(renglon('Combo octubre (Planchada y taco con todo, asada)'),
        ['con todo + planchada y taco', 'asada']);
});

test('la bebida del combo familiar sale aunque lo demás vaya por pieza', () => {
    assert.deepStrictEqual(
        renglon('Combo familiar (tacos de adobada sin picante, quesadilla de asada con todo, 1 litro de agua de jamaica)'),
        ['jamaica de litro', 'tacos de adobada sin picante, quesadilla de asada con todo, 1 litro de agua de jamaica']);
});

test('el postre del combo sale aunque venga después de un "sin"', () => {
    assert.deepStrictEqual(renglon('Combo finde (asada, sin picante, chocoflan)'), ['sin picante + chocoflan', 'asada']);
});

test('sin la opción Mixto en Loyverse el mixto se queda en la nota y la verdura sí sale', () => {
    const sinMixto = { ...MODS, carne_simple: { asada: MODS.carne_simple.asada, adobada: MODS.carne_simple.adobada } };
    assert.deepStrictEqual(renglon('combo del mes (mixto asada y adobada, con todo)', sinMixto),
        ['con todo', 'mixto asada y adobada']);
});

test('lo que viene fuera del paréntesis también cuenta', () => {
    assert.deepStrictEqual(renglon('combo del mes (asada) con todo'), ['con todo + asada', null]);
});

test('sin configuración de Loyverse: todo a la nota', () => {
    const r = combo.armar('combo del mes', 'combo del mes (asada, con todo)', {});
    assert.deepStrictEqual(r, { modificadores: [], nota: 'asada, con todo' });
});

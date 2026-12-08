'use strict';
const test = require('node:test');
const assert = require('node:assert');
const ee = require('../src/bot/estado_entrega');

const dom = (entrega, extra = {}) => ({ tipo: 'adicional', principal: '5120', modalidad: 'domicilio', entrega, ...extra });

test('en cocina: pendiente sin salir', () => {
    assert.strictEqual(ee.clave({ estado: 'pendiente', salio: false, entregado: false }), 'cocina');
    assert.match(ee.bloqueDatoInterno(dom({ estado: 'pendiente', salio: false })), /🛵 CÓMO VA SU PEDIDO #5120: EN COCINA\./);
});

test('pendiente pero ya en la moto con otro pedido antes', () => {
    assert.match(ee.bloqueDatoInterno(dom({ estado: 'pendiente', salio: true })),
        /YA VA EN LA MOTO, ANTES ENTREGA OTRO PEDIDO/);
});

test('en camino y repartidor afuera', () => {
    assert.match(ee.bloqueDatoInterno(dom({ estado: 'en_camino', salio: true })), /: EN CAMINO\./);
    assert.match(ee.bloqueDatoInterno(dom({ estado: 'llego', salio: true })), /EL REPARTIDOR YA LLEGÓ/);
});

test('entregado manda aunque el estado diga otra cosa', () => {
    assert.match(ee.bloqueDatoInterno(dom({ estado: 'entregado', entregado: true }, { tipo: 'nuevo' })), /YA SE ENTREGÓ/);
});

test('para recoger no lleva nada', () => {
    assert.strictEqual(ee.bloqueDatoInterno({ tipo: 'adicional', principal: '1', modalidad: 'recoger', entrega: undefined }), '');
});

test('entregas no contestó, no tiene entrega o no hay pedido: nada (la IA usa la frase de siempre)', () => {
    assert.strictEqual(ee.bloqueDatoInterno(dom(undefined)), '');
    assert.strictEqual(ee.bloqueDatoInterno(dom(null)), '');
    assert.strictEqual(ee.bloqueDatoInterno(null), '');
});

test('un estado que no conocemos no se inventa', () => {
    assert.strictEqual(ee.clave({ estado: 'cancelada' }), null);
    assert.strictEqual(ee.bloqueDatoInterno(dom({ estado: 'cancelada' })), '');
    assert.strictEqual(ee.clave('en_camino'), null, 'un texto suelto no es respuesta de entregas');
});

test('el bloque le dice a la IA que solo es para preguntas de tiempo o estado', () => {
    assert.match(ee.bloqueDatoInterno(dom({ estado: 'en_camino' })), /SOLO si el cliente pregunta tiempo o estado/);
});

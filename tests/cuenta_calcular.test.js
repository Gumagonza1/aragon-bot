'use strict';
// 🧪 cuenta.calcular con un catálogo falso: extras sin costo, precio abierto,
// descuento por porcentaje y el orden de los renglones. No necesita datos/.
//   node --test tests/cuenta_calcular.test.js

const test   = require('node:test');
const assert = require('node:assert');
const cuenta = require('../src/bot/cuenta');

const CATALOGO = {
  'taco de asada':           { nombre: 'Taco de asada', precio: 49 },
  'quesadilla harina asada': { nombre: 'Quesadilla harina asada', precio: 85 },
  'agua jamaica litro':      { nombre: 'Agua Jamaica litro', precio: 32 },
  'agua':                    { nombre: 'Agua', precio: 0 },
  'extra guacamole':         { nombre: 'Extra guacamole', precio: 0 },
  'extra':                   { nombre: 'Extra', precio: 0 },
};
const buscar = (n) => CATALOGO[String(n).toLowerCase().trim()] || null;

test('usa el buscador que se le pasa y suma bien', () => {
  const c = cuenta.calcular([{ qty: 3, name: 'Taco de asada' }, { qty: 1, name: 'Agua Jamaica litro' }],
    { envio: 25, buscar });
  assert.strictEqual(c.subtotal, 179);
  assert.strictEqual(c.total, 204);
  assert.strictEqual(c.completa, true);
});

test('un extra en $0 va sin costo y no deja la cuenta incompleta', () => {
  const c = cuenta.calcular([{ qty: 2, name: 'Taco de asada' }, { qty: 1, name: 'Extra guacamole' }],
    { envio: 0, buscar });
  assert.strictEqual(c.completa, true);
  assert.strictEqual(c.subtotal, 98);
  const extra = c.renglones.find(r => r.nombre === 'Extra guacamole');
  assert.deepStrictEqual([extra.precio, extra.importe], [0, 0]);
});

test('"Agua" y "Extra" a secas son de precio abierto: no se tarifican solos', () => {
  const c = cuenta.calcular([{ qty: 1, name: 'Agua' }, { qty: 1, name: 'Extra' }, { qty: 1, name: 'Taco de asada' }],
    { envio: 0, buscar });
  assert.strictEqual(c.completa, false);
  assert.deepStrictEqual(c.sinPrecio.map(s => s.nombre), ['Agua', 'Extra']);
});

test('descuento por porcentaje: sobre los alimentos, nunca sobre el envío', () => {
  // 5 quesadillas = 425; 10 % = 42.5 → 43; + envío 30.
  const c = cuenta.calcular([{ qty: 5, name: 'Quesadilla harina asada' }], { envio: 30, descuentoPct: 10, buscar });
  assert.strictEqual(c.descuento, 43);
  assert.strictEqual(c.total, 425 - 43 + 30);
});

test('el porcentaje manda sobre un monto fijo, y 0 % no descuenta', () => {
  const items = [{ qty: 2, name: 'Quesadilla harina asada' }];
  assert.strictEqual(cuenta.calcular(items, { envio: 0, descuento: 99, descuentoPct: 0, buscar }).descuento, 0);
  assert.strictEqual(cuenta.calcular(items, { envio: 0, descuento: 20, buscar }).descuento, 20);
});

test('cada renglón recuerda su lugar en el pedido', () => {
  const c = cuenta.calcular([
    { qty: 1, name: 'Agua' },
    { qty: 2, name: 'Taco de asada' },
    { qty: 1, name: 'Agua Jamaica litro' },
  ], { envio: 0, buscar });
  assert.deepStrictEqual(c.renglones.map(r => r.i), [1, 2]);
  assert.deepStrictEqual(c.sinPrecio.map(s => s.i), [0]);
});

test('cantidad mal formada cuenta como 1 y un renglón sin nombre se salta', () => {
  const c = cuenta.calcular([{ qty: 'dos', name: 'Taco de asada' }, { qty: 3, name: '' }], { envio: 0, buscar });
  assert.strictEqual(c.subtotal, 49);
  assert.strictEqual(c.renglones.length, 1);
});

// 🧪 PRUEBAS DE LO QUE VA ENTRE PARÉNTESIS EN UN RENGLÓN DEL PEDIDO
//
// El 25-sep-2026 el ticket #4751 llegó a Loyverse sin "con todo, en diferente
// bolsa, 1 tortilla dorada cada uno, cebolla curtida": la IA anidó
// "mixto (asada y adobada)" y la regex se detuvo en el primer ")".
//
// Correr: node --test tests/parentesis_pedido.test.js

const test   = require('node:test');
const assert = require('node:assert');

const { gruposEntreParentesis } = require('../src/integraciones/parentesis');

const RENGLON_4751 = '- 2 Combo aniversario (Planchada y taco, mixto (asada y adobada), con todo, '
  + 'en diferente bolsa, 1 tortilla dorada cada uno, cebolla curtida)';

test('un grupo simple sale tal cual', () => {
  assert.deepStrictEqual(
    gruposEntreParentesis('- 1 Taco de asada (sin cebolla, con todo)'),
    ['sin cebolla, con todo']);
});

test('con paréntesis anidados no se pierde nada de lo que sigue', () => {
  assert.deepStrictEqual(gruposEntreParentesis(RENGLON_4751), [
    'Planchada y taco, mixto asada y adobada, con todo, en diferente bolsa, '
    + '1 tortilla dorada cada uno, cebolla curtida',
  ]);
});

test('el anidado al final también se aplana', () => {
  assert.deepStrictEqual(
    gruposEntreParentesis('- 1 Combo del Mes (de Asada (con todo))'),
    ['de Asada con todo']);
});

test('varios grupos salen por separado y en orden', () => {
  assert.deepStrictEqual(
    gruposEntreParentesis('- 1 Combo (Quesadilla y taco, asada) (taco sin cebolla)'),
    ['Quesadilla y taco, asada', 'taco sin cebolla']);
});

test('un paréntesis que no se cierra llega hasta el final', () => {
  // Mejor mandar de más a la cocina que perder una instrucción.
  assert.deepStrictEqual(
    gruposEntreParentesis('- 2 Quesadilla de asada (con todo, bien doradas'),
    ['con todo, bien doradas']);
});

test('un ")" suelto no abre ni cierra nada', () => {
  assert.deepStrictEqual(
    gruposEntreParentesis('- 1 Taco) de asada (natural)'),
    ['natural']);
});

test('sin paréntesis, o con paréntesis vacíos, no hay grupos', () => {
  assert.deepStrictEqual(gruposEntreParentesis('- 3 Taco de asada con todo'), []);
  assert.deepStrictEqual(gruposEntreParentesis('- 1 Taco ( )'), []);
  assert.deepStrictEqual(gruposEntreParentesis(''), []);
  assert.deepStrictEqual(gruposEntreParentesis(undefined), []);
});

test('las verduras del renglón del #4751 llegan completas a la nota', () => {
  process.env.LOYVERSE_TOKEN = process.env.LOYVERSE_TOKEN || 'token-de-prueba';
  const { extraerVerduras } = require('../src/integraciones/loyverse');
  const verduras = extraerVerduras(RENGLON_4751);
  for (const parte of ['con todo', 'en diferente bolsa', '1 tortilla dorada cada uno', 'cebolla curtida']) {
    assert.ok(verduras.includes(parte), `falta "${parte}" en "${verduras}"`);
  }
});

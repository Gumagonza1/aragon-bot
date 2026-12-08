'use strict';
// 🧪 La cuenta y el ticket leen el MISMO costo de envío, escriba como escriba la IA
// el renglón. Son las formas que aparecieron en las confirmaciones guardadas.
//   node --test tests/envio_cuenta_y_ticket.test.js
// Necesita datos/loyverse_config.json (zonas de domicilio), como los otros de loyverse.

const test   = require('node:test');
const assert = require('node:assert');
const cuenta = require('../src/bot/cuenta');
const { detectarDomicilio } = require('../src/integraciones/loyverse');

const FORMAS = [
  ['🛵 ENVIO: 1.20 km (Costo: $25)',                 25],
  ['🛵 ENVIO: Costo: $15',                           15],  // 40 veces sin paréntesis
  ['🛵 ENVÍO: 0-1 km (Costo: $20)',                  20],  // el 0 del rango no es el costo
  ['❄  ENVIO: 2.30 km (Costo: $30)',                 30],  // otro emoji
  ['Tarifa de siempre (Costo: $20)',                 20],
  ['🛵 ENVIO: $20',                                  20],  // sin acento: el ticket no lo leía
  ['😟 Envío: $30',                                  30],
  ['🛵 ENVIO: Va con tu pedido anterior (Costo: $0)', 0],
];

for (const [renglon, costo] of FORMAS) {
  test(`"${renglon}" → $${costo} en la cuenta y en el ticket`, () => {
    const texto = `✅ --- ORDEN CONFIRMADA --- ✅\n🌮 PEDIDO:\n- 2 Taco de asada (asada, con todo)\n📍 ENTREGA: A domicilio\n${renglon}\n💰 TOTAL: $123`;
    assert.strictEqual(cuenta.leerEnvio(texto), costo);
    const linea = detectarDomicilio(texto);
    assert.strictEqual(linea ? linea.price : null, costo);
  });
}

test('la distancia sola no es un costo, ni en la cuenta ni en el ticket', () => {
  const texto = '🛵 ENVIO: 1.07 km';
  assert.strictEqual(cuenta.leerEnvio(texto), null);
  assert.strictEqual(detectarDomicilio(texto), null);
});

test('una frase con "envío" sin dos puntos no se lee como renglón', () => {
  assert.strictEqual(cuenta.leerEnvio('el envío 20 minutos'), null);
});

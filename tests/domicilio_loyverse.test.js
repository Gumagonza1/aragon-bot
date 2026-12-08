// 🧪 PRUEBAS DE SELECCIÓN DEL ARTÍCULO DE DOMICILIO EN LOYVERSE
//
// El artículo se elige por ZONA, no por precio. Dos razones:
//  1. La nota del ticket salía del precio: una entrega a 3.15 km cobrada en $15
//     quedó anotada "Envío 0-1 km" (sep-2026).
//  2. Con la tarifa del 18-sep-2026 un mismo monto es dos zonas distintas —
//     $25 es zona 2 hoy y era zona 3 antes — así que el precio ya no identifica
//     el artículo.
//
// Correr: node --test tests/domicilio_loyverse.test.js

const test   = require('node:test');
const assert = require('node:assert');
const fs     = require('fs');
const path   = require('path');

const envio = require('../src/bot/envio');
const CONFIG = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'datos', 'loyverse_config.json'), 'utf8'));

const ZONAS_CFG = CONFIG.domicilios.zonas;

test('el config tiene las cinco zonas y ninguna comparte artículo', () => {
  assert.deepStrictEqual(Object.keys(ZONAS_CFG).sort(), ['1', '2', '3', '4', '5']);
  const variantes = Object.values(ZONAS_CFG).map(z => z.variant_id);
  assert.strictEqual(new Set(variantes).size, 5, 'hay dos zonas apuntando al mismo artículo');
});

test('el precio del config coincide con el del tarifario', () => {
  // Si estos dos se separan, Loyverse cobra una cosa y el bot dice otra.
  for (const z of envio.ZONAS) {
    assert.strictEqual(ZONAS_CFG[String(z.zona)].precio, z.costo, `zona ${z.zona}`);
  }
});

test('la etiqueta de distancia del config coincide con la del tarifario', () => {
  // Es la que se escribe como line_note en el ticket.
  for (const z of envio.ZONAS) {
    assert.strictEqual(ZONAS_CFG[String(z.zona)].distancia, z.etiqueta, `zona ${z.zona}`);
  }
});

test('la zona 5 usa "Domicilio 40" y el viejo "Domicilio 5" quedó retirado', () => {
  assert.strictEqual(ZONAS_CFG['5'].nombre, 'Domicilio 40');
  assert.strictEqual(ZONAS_CFG['5'].precio, 40);
  const retirado = CONFIG.domicilios.retirados['Domicilio 5'];
  assert.ok(retirado, 'Domicilio 5 debe quedar documentado como retirado');
  const enUso = Object.values(ZONAS_CFG).map(z => z.item_id);
  assert.ok(!enUso.includes(retirado.item_id), 'un artículo retirado no puede seguir en uso');
});

test('existe el artículo de precio abierto para montos fuera de tabla', () => {
  const a = CONFIG.domicilios.abierto;
  assert.ok(a && a.item_id && a.variant_id);
  assert.strictEqual(a.pricing, 'VARIABLE');
});

test('cada tarifa heredada aterriza en un artículo real', () => {
  // Ninguna puede quedar sin destino: si no mapea, el envío desaparece del ticket.
  for (const monto of envio.TARIFAS_HEREDADAS) {
    const z = envio.zonaPorCosto(monto, { heredado: true });
    const destino = z ? ZONAS_CFG[String(z.zona)] : CONFIG.domicilios.abierto;
    assert.ok(destino && destino.variant_id, `$${monto} se quedó sin artículo`);
  }
});

test('un frecuente de $25 va a su zona vieja, no a la que hoy cuesta $25', () => {
  const heredado = envio.zonaPorCosto(25, { heredado: true });
  const vigente  = envio.zonaPorCosto(25);
  assert.strictEqual(ZONAS_CFG[String(heredado.zona)].distancia, '2-3 km');
  assert.strictEqual(ZONAS_CFG[String(vigente.zona)].distancia,  '1-2 km');
});

test('la distancia del ticket manda sobre el monto al elegir artículo', () => {
  // Frecuente con tarifa heredada de $15 que entrega a 3.15 km: cobra $15,
  // pero el ticket debe quedar en el artículo de 3-4 km, no en el de 0-1 km.
  const z = envio.zonaPorDistancia('3.15');
  assert.strictEqual(ZONAS_CFG[String(z.zona)].distancia, '3-4 km');
  assert.notStrictEqual(ZONAS_CFG[String(z.zona)].nombre, ZONAS_CFG['1'].nombre);
});

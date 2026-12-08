// 🧪 PRUEBAS DEL TARIFARIO DE ENVÍO (src/bot/envio.js)
//
// De esta función sale el dinero que se cobra por llevar el pedido. Antes la
// escalera estaba copiada en index.js y descrita en instrucciones.txt, y la IA
// elegía el monto leyendo el texto: un pedido a 3.15 km se cobró $15 en vez de
// $30 (sep-2026). Las fronteras de zona son lo que más importa aquí.
//
// Correr: node --test tests/envio.test.js

const test   = require('node:test');
const assert = require('node:assert');

const envio = require('../src/bot/envio');
const { costoPorDistancia, zonaPorDistancia, zonaPorCosto,
        tablaTexto, KM_MAX_COBERTURA } = envio;

test('cada zona cobra lo de la tabla', () => {
  assert.strictEqual(costoPorDistancia(0.22), 20);
  assert.strictEqual(costoPorDistancia(1.50), 25);
  assert.strictEqual(costoPorDistancia(2.10), 30);
  assert.strictEqual(costoPorDistancia(3.15), 35); // el caso que se facturó mal
  assert.strictEqual(costoPorDistancia(4.80), 40);
});

test('el límite de cada zona pertenece a la zona baja, no a la siguiente', () => {
  // 1.00 km es zona de $15; 1.01 km ya es de $20. Es la frontera donde un
  // redondeo mal puesto cambia el cobro.
  assert.strictEqual(costoPorDistancia(1),    20);
  assert.strictEqual(costoPorDistancia(1.01), 25);
  assert.strictEqual(costoPorDistancia(2),    25);
  assert.strictEqual(costoPorDistancia(2.01), 30);
  assert.strictEqual(costoPorDistancia(3),    30);
  assert.strictEqual(costoPorDistancia(3.01), 35);
  assert.strictEqual(costoPorDistancia(4),    35);
  assert.strictEqual(costoPorDistancia(4.01), 40);
});

test('la puerta del negocio cobra la zona 1, no gratis', () => {
  assert.strictEqual(costoPorDistancia(0), 20);
});

test('más allá de la cobertura no hay costo, hay null', () => {
  // null obliga a quien llame a decidir; un 0 se cobraría como envío gratis.
  assert.strictEqual(costoPorDistancia(KM_MAX_COBERTURA + 0.01), null);
  assert.strictEqual(costoPorDistancia(8),  null);
  assert.strictEqual(costoPorDistancia(15), null);
});

test('la distancia llega como texto desde el cálculo de GPS', () => {
  // dist se arma con toFixed(2) y viaja como string por el prompt.
  assert.strictEqual(costoPorDistancia('3.15'), 35);
  assert.strictEqual(costoPorDistancia('0.69'), 20);
});

test('basura y distancias imposibles no se cobran como zona 1', () => {
  assert.strictEqual(costoPorDistancia(NaN),       null);
  assert.strictEqual(costoPorDistancia(Infinity),  null);
  assert.strictEqual(costoPorDistancia(-1),        null);
  assert.strictEqual(costoPorDistancia(null),      null);
  assert.strictEqual(costoPorDistancia(undefined), null);
  assert.strictEqual(costoPorDistancia(''),        null);
  assert.strictEqual(costoPorDistancia('hola'),    null);
});

test('la tabla en texto trae las cinco zonas y el corte de cobertura', () => {
  const t = tablaTexto();
  for (const trozo of ['0-1 km = $20', '1-2 km = $25', '2-3 km = $30',
                       '3-4 km = $35', '4-5 km = $40']) {
    assert.ok(t.includes(trozo), `falta "${trozo}" en: ${t}`);
  }
  assert.ok(t.includes('NO CUBRIMOS'));
});

test('cada distancia cae en su zona, con su etiqueta', () => {
  assert.deepStrictEqual(zonaPorDistancia(0.5),  { zona: 1, hasta: 1, costo: 20, etiqueta: '0-1 km' });
  assert.deepStrictEqual(zonaPorDistancia(3.15), { zona: 4, hasta: 4, costo: 35, etiqueta: '3-4 km' });
  assert.deepStrictEqual(zonaPorDistancia(4.99), { zona: 5, hasta: 5, costo: 40, etiqueta: '4-5 km' });
  assert.strictEqual(zonaPorDistancia(9), null);
});

test('la tarifa vigente identifica su zona', () => {
  assert.strictEqual(zonaPorCosto(20).zona, 1);
  assert.strictEqual(zonaPorCosto(40).zona, 5);
  assert.strictEqual(zonaPorCosto(15), null);  // ya no es tarifa vigente
});

test('la tarifa heredada apunta a la zona que significaba ANTES', () => {
  // El choque que obligó a separar los dos mapas: $25 hoy es zona 2, pero un
  // contacto guardado con "25" venía de la zona 3 (2-3 km) de la tarifa vieja.
  assert.strictEqual(zonaPorCosto(25).zona, 2);
  assert.strictEqual(zonaPorCosto(25, { heredado: true }).zona, 3);
  assert.strictEqual(zonaPorCosto(15, { heredado: true }).zona, 1);
  assert.strictEqual(zonaPorCosto(35, { heredado: true }).zona, 5);
});

test('el $10 se reconoce pero ya no es de ninguna zona', () => {
  // Tarifa especial retirada: se acepta para no perder el cobro, pero no mapea
  // a zona — el ticket va al artículo de precio abierto.
  assert.ok(envio.TARIFAS_HEREDADAS.includes(10));
  assert.strictEqual(zonaPorCosto(10, { heredado: true }), null);
});

// 🧪 PRUEBAS DE PRECEDENCIA DEL COSTO DE ENVÍO EN EL DATO INTERNO
//
// Reproduce la construcción del bloque de envío que index.js inyecta al prompt.
// Lo que se prueba es la DECISIÓN, no el texto: cuando el cliente tiene zona
// guardada en el nombre y además compartió su pin, gana el pin.
//
// Regresión de sep-2026: un cliente con "15" en el nombre mandó su ubicación a
// 3.15 km y el prompt llevaba las dos órdenes a la vez; la IA cobró $15 en vez
// de $30 y el ticket de Loyverse quedó anotado como "Envío 0-1 km".
//
// Correr: node --test tests/dato_interno_envio.test.js

const test   = require('node:test');
const assert = require('node:assert');

const envio = require('../src/bot/envio');

// Mismo orden de decisión que src/bot/index.js al armar `bloqueEnvio`.
function bloqueEnvio({ gps = null, numEnNombre = null, promoActiva = false }) {
  const costoPorGps = gps ? envio.costoPorDistancia(gps.dist) : null;
  if (gps && costoPorGps === null) return { fuente: 'fuera_cobertura', costo: null };
  if (gps) {
    const gratis = promoActiva && parseFloat(gps.dist) <= 3;
    return { fuente: 'gps', costo: gratis ? 0 : costoPorGps };
  }
  if (numEnNombre) return { fuente: 'caso_a', costo: parseInt(numEnNombre, 10) };
  return { fuente: 'ninguna', costo: null };
}

test('el pin gana sobre el número del nombre — el caso que se facturó mal', () => {
  const r = bloqueEnvio({ gps: { dist: '3.15' }, numEnNombre: '15' });
  assert.strictEqual(r.fuente, 'gps');
  assert.strictEqual(r.costo, 35);
});

test('el pin gana aunque salga MÁS BARATO que el nombre', () => {
  // No es solo proteger el ingreso: cobrar de más por una zona que ya no aplica
  // también es un error.
  const r = bloqueEnvio({ gps: { dist: '0.40' }, numEnNombre: '35' });
  assert.strictEqual(r.fuente, 'gps');
  assert.strictEqual(r.costo, 20);
});

test('sin pin, el nombre sigue mandando (CASO A intacto)', () => {
  const r = bloqueEnvio({ numEnNombre: '20' });
  assert.strictEqual(r.fuente, 'caso_a');
  assert.strictEqual(r.costo, 20);
});

test('cliente nuevo sin pin ni nombre no produce costo', () => {
  assert.strictEqual(bloqueEnvio({}).costo, null);
});

test('pin fuera de cobertura no cobra el monto del nombre', () => {
  // Antes el número del nombre habría dado un costo aunque el cliente esté a 9 km.
  const r = bloqueEnvio({ gps: { dist: '9.20' }, numEnNombre: '15' });
  assert.strictEqual(r.fuente, 'fuera_cobertura');
  assert.strictEqual(r.costo, null);
});

test('con la promo activa, el pin a ≤3 km va gratis', () => {
  const r = bloqueEnvio({ gps: { dist: '2.80' }, numEnNombre: '15', promoActiva: true });
  assert.strictEqual(r.costo, 0);
});

test('con la promo activa, el pin a >3 km cobra la tabla completa', () => {
  const r = bloqueEnvio({ gps: { dist: '3.15' }, numEnNombre: '15', promoActiva: true });
  assert.strictEqual(r.costo, 35);
});

test('la distancia y el costo emitidos siempre caen en la misma zona', () => {
  for (const km of ['0.00', '0.99', '1.00', '1.01', '2.50', '3.00', '3.15', '4.00', '4.99']) {
    const r = bloqueEnvio({ gps: { dist: km }, numEnNombre: '15' });
    assert.strictEqual(r.costo, envio.costoPorDistancia(km), `desfase en ${km} km`);
  }
});

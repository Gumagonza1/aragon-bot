'use strict';
// 🧪 Descuentos: el código lee datos/descuentos.txt, revisa vigencia y saca el monto.
//   node --test tests/descuentos.test.js

const test   = require('node:test');
const assert = require('node:assert');
const d      = require('../src/bot/descuentos');

// Igual que el archivo real: el comentario de arriba menciona <descuentos_activos>
// y la plantilla trae un código de ejemplo que NO es un descuento activo.
const archivo = (activos) => `<!-- ════════
     2. Pégala dentro de <descuentos_activos> con un tag único (ej: <descuento_CODIGO>)
     ════════ -->
<plantilla>
  <descuento_CODIGO>
    <codigo>NOMBRE_DEL_CODIGO</codigo>
    <porcentaje>10</porcentaje>
    <vigencia>Válido hasta el [día] de [mes] de [año].</vigencia>
  </descuento_CODIGO>
</plantilla>
<descuentos_activos>
  <!-- Actualmente no hay descuentos activos. -->
${activos}
</descuentos_activos>`;

const NAVIDAD = `
  <descuento_NAVIDAD15>
    <codigo>Navidad15</codigo>
    <porcentaje>15%</porcentaje>
    <vigencia>Válido hasta el 24 de diciembre de 2026.</vigencia>
  </descuento_NAVIDAD15>`;

test('sin descuentos escritos en el bloque activo no hay ninguno (la plantilla no cuenta)', () => {
  assert.deepStrictEqual(d.leerActivos(archivo('')), []);
  assert.strictEqual(d.bloqueActivos(archivo('')), '');
});

test('el bloque activo no arrastra el comentario ni la plantilla', () => {
  const b = d.bloqueActivos(archivo(NAVIDAD));
  assert.ok(b.startsWith('<descuentos_activos>'));
  assert.ok(!b.includes('NOMBRE_DEL_CODIGO'));
  assert.ok(b.includes('Navidad15'));
});

test('lee código en mayúsculas, porcentaje con % y la vigencia', () => {
  const [n] = d.leerActivos(archivo(NAVIDAD));
  assert.strictEqual(n.codigo, 'NAVIDAD15');
  assert.strictEqual(n.porcentaje, 15);
  // Vale todo el 24: vence a las 00:00 del 25 en Culiacán (07:00 UTC).
  assert.strictEqual(n.hasta.toISOString(), '2026-12-25T07:00:00.000Z');
});

test('un descuento mal llenado (sin código o porcentaje fuera de rango) se ignora', () => {
  const malos = `
  <descuento_A><codigo></codigo><porcentaje>10</porcentaje></descuento_A>
  <descuento_B><codigo>CIEN</codigo><porcentaje>150</porcentaje></descuento_B>
  <descuento_C><codigo>CERO</codigo><porcentaje>0</porcentaje></descuento_C>`;
  assert.deepStrictEqual(d.leerActivos(archivo(malos)), []);
});

test('finDeVigencia: acentos, "del", fecha imposible y texto sin fecha', () => {
  assert.strictEqual(d.finDeVigencia('válido hasta el 1 de enero del 2027').toISOString(), '2027-01-02T07:00:00.000Z');
  assert.strictEqual(d.finDeVigencia('Hasta el 31 de febrero de 2027'), null);
  assert.strictEqual(d.finDeVigencia('Todo diciembre'), null);
  assert.strictEqual(d.finDeVigencia(null), null);
});

test('evaluar: vigente, vencido, inexistente y sin código', () => {
  const activos = d.leerActivos(archivo(NAVIDAD));
  const antes   = new Date('2026-12-24T23:59:00-07:00');
  const despues = new Date('2026-12-25T00:00:00-07:00');
  assert.deepStrictEqual(d.evaluar('navidad15', { activos, ahora: antes }),
    { aplica: true, codigo: 'NAVIDAD15', porcentaje: 15, motivo: null });
  assert.strictEqual(d.evaluar('NAVIDAD15', { activos, ahora: despues }).motivo, 'vencido');
  assert.strictEqual(d.evaluar('GRACIAS10', { activos, ahora: antes }).motivo, 'no_existe');
  assert.strictEqual(d.evaluar('  ', { activos }).motivo, 'sin_codigo');
  assert.strictEqual(d.evaluar(null, { activos }).aplica, false);
});

test('evaluar: vigencia sin fecha legible sí aplica, marcada para el log', () => {
  const activos = d.leerActivos(archivo(`
  <descuento_X><codigo>AMIGOS</codigo><porcentaje>5</porcentaje><vigencia>Todo diciembre</vigencia></descuento_X>`));
  assert.deepStrictEqual(d.evaluar('amigos', { activos }),
    { aplica: true, codigo: 'AMIGOS', porcentaje: 5, motivo: 'sin_fecha' });
});

test('monto: redondeo al peso, nunca negativo ni más del 100%', () => {
  assert.strictEqual(d.monto(545, 10), 55);   // 54.5 → 55
  assert.strictEqual(d.monto(544, 10), 54);
  assert.strictEqual(d.monto(200, 15), 30);
  assert.strictEqual(d.monto(-50, 10), 0);
  assert.strictEqual(d.monto(100, 250), 100);
  assert.strictEqual(d.monto('abc', 10), 0);
});

test('cargar: sin archivo devuelve lista vacía, no truena', () => {
  assert.deepStrictEqual(d.cargar('/no/existe/descuentos.txt'), []);
});

// 🧪 PRUEBAS DEL RESUMEN DE VENTAS (src/utilidades/resumen_ventas.js)
//
// De aquí salen el cierre de la noche y el reporte semanal. Antes se sumaban
// todos los recibos, y Loyverse manda los reembolsos con el importe en
// positivo: cada devolución inflaba el total en vez de restarlo.
//
// Correr: node --test tests/resumen_ventas.test.js

const test   = require('node:test');
const assert = require('node:assert');

const { resumir } = require('../src/utilidades/resumen_ventas');

const venta = (numero, total, items = [['Taco asada', 1]], extra = {}) => ({
  receipt_number: numero, receipt_type: 'SALE', refund_for: null, total_money: total,
  line_items: items.map(([item_name, quantity]) => ({ item_name, quantity })), ...extra,
});
// Así llegan de Loyverse: tipo REFUND, el número de la venta original y el importe EN POSITIVO.
const reembolso = (numero, de, total, items = [['Taco asada', 1]]) => ({
  receipt_number: numero, receipt_type: 'REFUND', refund_for: de, total_money: total,
  line_items: items.map(([item_name, quantity]) => ({ item_name, quantity })),
});

test('sin reembolsos, el neto es la suma de las ventas', () => {
  const r = resumir([venta('4740', 150), venta('4741', 95.5)]);
  assert.equal(r.total, 245.5);
  assert.equal(r.bruto, 245.5);
  assert.equal(r.reembolsado, 0);
  assert.equal(r.reembolsos, 0);
  assert.equal(r.pedidos, 2);
});

test('una venta devuelta el mismo día resta, no suma (antes daba el doble)', () => {
  const r = resumir([venta('4740', 45), venta('4741', 200), reembolso('4744', '4740', 45)]);
  assert.equal(r.total, 200);
  assert.equal(r.bruto, 245);
  assert.equal(r.reembolsado, 45);
  assert.equal(r.reembolsos, 1);
  assert.equal(r.pedidos, 1, 'la venta devuelta completa ya no es pedido');
});

test('devolver hoy una venta de ayer baja el neto de hoy sin tocar los pedidos de hoy', () => {
  const r = resumir([venta('4750', 300), reembolso('21-0011', '4709', 90)]);
  assert.equal(r.total, 210);
  assert.equal(r.pedidos, 1);
});

test('una devolución parcial resta lo devuelto y el pedido sigue contando', () => {
  const r = resumir([
    venta('4760', 177, [['Taco asada', 3], ['Coca Cola', 1]]),
    reembolso('4761', '4760', 39, [['Coca Cola', 1]]),
  ]);
  assert.equal(r.total, 138);
  assert.equal(r.pedidos, 1);
  assert.deepEqual(r.top, [['Taco asada', 3]]);
  assert.ok(!r.vendidos.has('Coca Cola'));
});

test('una venta devuelta en dos partes que suman todo ya no es pedido', () => {
  const r = resumir([
    venta('4770', 100, [['A', 1], ['B', 1]]),
    reembolso('4771', '4770', 60, [['A', 1]]),
    reembolso('4772', '4770', 40, [['B', 1]]),
  ]);
  assert.equal(r.total, 0);
  assert.equal(r.pedidos, 0);
  assert.deepEqual(r.top, []);
  assert.equal(r.vendidos.size, 0);
});

test('los recibos cancelados no cuentan ni como venta ni como reembolso', () => {
  const r = resumir([
    venta('3977', 211, undefined, { cancelled_at: '2026-02-16T04:55:00Z' }),
    venta('3985', 120),
  ]);
  assert.equal(r.total, 120);
  assert.equal(r.bruto, 120);
  assert.equal(r.pedidos, 1);
});

test('un reembolso con importe negativo también resta (por si Loyverse cambia el signo)', () => {
  const r = resumir([venta('4780', 100), reembolso('4781', '4780', -100)]);
  assert.equal(r.total, 0);
  assert.equal(r.reembolsado, 100);
});

test('los productos restan lo devuelto y ordenan por lo que de verdad se vendió', () => {
  const r = resumir([
    venta('1', 0, [['Asada', 5], ['Tripa', 2]]),
    venta('2', 0, [['Tripa', 2], ['Cabeza', 1]]),
    reembolso('3', '1', 0, [['Asada', 4]]),
  ]);
  assert.deepEqual(r.top, [['Tripa', 4], ['Asada', 1], ['Cabeza', 1]]);
  assert.deepEqual([...r.vendidos].sort(), ['Asada', 'Cabeza', 'Tripa']);
});

test('los centavos no dejan basura de flotantes', () => {
  const r = resumir([venta('1', 0.1), venta('2', 0.2)]);
  assert.equal(r.total, 0.3);
});

test('sin recibos, o con null, todo en cero', () => {
  for (const entrada of [[], null, undefined]) {
    const r = resumir(entrada);
    assert.deepEqual({ ...r, vendidos: r.vendidos.size }, {
      total: 0, bruto: 0, reembolsado: 0, reembolsos: 0, pedidos: 0, top: [], vendidos: 0,
    });
  }
});

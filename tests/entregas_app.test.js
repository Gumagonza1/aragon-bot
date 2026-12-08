// 🧪 PRUEBAS DEL CLIENTE DE LA APP DE ENTREGAS (src/integraciones/entregas.js)
//
// El bot registra cada domicilio en la cola del repartidor y, desde sep-2026,
// le manda el costo de envío (su ganancia) y avisa cuando el cliente cambia a
// recoger. Se levanta un tacos-api FALSO en un puerto libre.
//
// Correr: node --test tests/entregas_app.test.js

const test   = require('node:test');
const assert = require('node:assert');
const http   = require('node:http');

const { crearCliente } = require('../src/integraciones/entregas');
const cuenta = require('../src/bot/cuenta');

async function apiFalsa(status, respuesta) {
  const recibido = [];
  const srv = http.createServer((req, res) => {
    let cuerpo = '';
    req.on('data', c => cuerpo += c);
    req.on('end', () => {
      recibido.push({ metodo: req.method, url: req.url, token: req.headers['x-api-token'], cuerpo: cuerpo ? JSON.parse(cuerpo) : null });
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(respuesta));
    });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const cliente = crearCliente({ apiUrl: `http://127.0.0.1:${srv.address().port}`, apiToken: 'tok-prueba' });
  return { recibido, cliente, cerrar: () => new Promise(r => srv.close(r)) };
}

test('registrar manda el costo de envío con el token interno', async () => {
  const f = await apiFalsa(201, [{ id: 'ent-1' }]);
  try {
    await f.cliente.registrar('5216670000000', ['24.8,-107.4'], '1-4800', 'Cliente', 35);
    assert.strictEqual(f.recibido[0].url, '/interno/crear-entrega');
    assert.strictEqual(f.recibido[0].token, 'tok-prueba');
    assert.strictEqual(f.recibido[0].cuerpo.costoEnvio, 35);
    assert.strictEqual(f.recibido[0].cuerpo.receiptNumber, '1-4800');
  } finally { await f.cerrar(); }
});

test('registrar sin costo sabido manda null, no 0 (0 sería envío gratis)', async () => {
  const f = await apiFalsa(201, []);
  try {
    await f.cliente.registrar('5216670000000', [], '1-4801', 'Cliente', undefined);
    assert.strictEqual(f.recibido[0].cuerpo.costoEnvio, null);
  } finally { await f.cerrar(); }
});

test('avisarRecoger pega en /interno/aviso-entrega con tipo recoger', async () => {
  const f = await apiFalsa(200, { marcadas: 1 });
  try {
    const r = await f.cliente.avisarRecoger('5216670000000');
    assert.strictEqual(r.marcadas, 1);
    assert.strictEqual(f.recibido[0].url, '/interno/aviso-entrega');
    assert.deepStrictEqual(f.recibido[0].cuerpo, { telefono: '5216670000000', tipo: 'recoger' });
  } finally { await f.cerrar(); }
});

test('un error de la API rechaza la promesa (el bot avisa al admin)', async () => {
  const f = await apiFalsa(502, { error: 'caído' });
  try {
    await assert.rejects(() => f.cliente.registrar('5216670000000', [], '1', 'X', 20), /Entregas 502/);
  } finally { await f.cerrar(); }
});

test('estadoTicket: GET con el token; 404 es "no tiene entrega" (null)', async () => {
  const f = await apiFalsa(200, { estado: 'pendiente', salio: false, entregado: false });
  try {
    const r = await f.cliente.estadoTicket('4851');
    assert.strictEqual(r.estado, 'pendiente');
    assert.strictEqual(f.recibido[0].metodo, 'GET');
    assert.strictEqual(f.recibido[0].url, '/interno/entrega-ticket/4851');
    assert.strictEqual(f.recibido[0].token, 'tok-prueba');
  } finally { await f.cerrar(); }
  const g = await apiFalsa(404, { error: 'Ese ticket no tiene entrega' });
  try { assert.strictEqual(await g.cliente.estadoTicket('4999'), null); } finally { await g.cerrar(); }
});

test('estadoTicket: un 502 truena — "no sé" no es "no tiene entrega"', async () => {
  const f = await apiFalsa(502, { error: 'caído' });
  try {
    await assert.rejects(() => f.cliente.estadoTicket('4851'), /Entregas 502/);
  } finally { await f.cerrar(); }
});

test('agregarTicket liga el segundo ticket al principal', async () => {
  const f = await apiFalsa(201, { modo: 'ligada', entrega: { id: 'ent-1' } });
  try {
    const r = await f.cliente.agregarTicket({ ticketPrincipal: '4851', receiptNumber: '4853',
      telefono: '5216670000000', nombre: 'Cliente', gpsCoords: [] });
    assert.strictEqual(r.modo, 'ligada');
    assert.strictEqual(f.recibido[0].url, '/interno/entrega-adicional');
    assert.deepStrictEqual(f.recibido[0].cuerpo, { ticketPrincipal: '4851', receiptNumber: '4853',
      telefono: '5216670000000', nombre: 'Cliente', gpsCoords: [] });
  } finally { await f.cerrar(); }
});

test('leerEnvio: del bloque confirmado y de la pre-cuenta; no confunde km con costo', () => {
  assert.strictEqual(cuenta.leerEnvio('🛵 ENVIO: 1.20 km (Costo: $20)'), 20);
  assert.strictEqual(cuenta.leerEnvio('Subtotal: $100\n🛵 Envío: $35\n💰 TOTAL: $135'), 35);
  assert.strictEqual(cuenta.leerEnvio('🛵 ENVIO: 1.07 km'), null);
  assert.strictEqual(cuenta.leerEnvio('Para recoger en el local'), null);
});

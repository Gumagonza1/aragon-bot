// 🧪 PRUEBAS DE LA API INTERNA DE UBICACIONES (src/bot/api_ubicaciones.js)
//
// La usa el servicio de entregas: consulta el lugar del cliente cuando el
// repartidor da de alta una entrega a mano, y guarda el pin que él pone.
// La tabla aquí es falsa (registra llamadas); la de verdad tiene sus pruebas en
// tests/ubicaciones_db.test.js.
//
// Correr: node --test tests/api_ubicaciones.test.js

const test   = require('node:test');
const assert = require('node:assert');
const http   = require('http');

const { crearApiUbicaciones, clienteDe } = require('../src/bot/api_ubicaciones');

const TOKEN = 'token-de-prueba';
const CASA    = { lat: 24.8001234, lon: -107.4001234 };
const TRABAJO = { lat: 24.8201234, lon: -107.3801234 };

// Así sale un lugar sin más datos en la lista para el repartidor.
const opcion = l => ({ ...l, origen: null, pines: 1, ts_ultimo: null });

function tablaFalsa(lugaresPorTelefono = {}) {
  const llamadas = [];
  return {
    llamadas,
    lugares: (cliente) => { llamadas.push(['lugares', cliente]); return lugaresPorTelefono[cliente.telefono || cliente.memKey] || []; },
    registrarPin: (cliente, pin) => { llamadas.push(['registrarPin', cliente, pin]); return { nuevo: true, lugares: 1 }; },
  };
}

async function servidor(opts) {
  const manejar = crearApiUbicaciones(opts);
  const srv = http.createServer((req, res) => {
    if (manejar(req, res)) return;
    res.writeHead(404); res.end();
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  return {
    async pedir(ruta, { metodo = 'GET', token = TOKEN, cuerpo } = {}) {
      const resp = await fetch(base + ruta, {
        method: metodo,
        headers: { ...(token ? { 'x-api-token': token } : {}), 'content-type': 'application/json' },
        body: cuerpo === undefined ? undefined : (typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo)),
      });
      const texto = await resp.text();
      return { status: resp.status, json: texto ? JSON.parse(texto) : null };
    },
    cerrar: () => new Promise(r => srv.close(r)),
  };
}

// ── clienteDe ────────────────────────────────────────────────────────────────

test('el número del repartidor (sin +52) es un teléfono de 10 dígitos', () => {
  assert.deepStrictEqual(clienteDe('6670000000'), { telefono: '6670000000' });
  assert.deepStrictEqual(clienteDe('5216670000000'), { telefono: '6670000000' });
});

test('una entrega que quedó con el LID se busca por el chat', () => {
  assert.deepStrictEqual(clienteDe('12345678901234'), { memKey: '12345678901234' });
});

test('lo que no es teléfono ni LID se rechaza', () => {
  assert.strictEqual(clienteDe('12345'), null);
  assert.strictEqual(clienteDe(''), null);
  assert.strictEqual(clienteDe(undefined), null);
});

// ── Autenticación ────────────────────────────────────────────────────────────

test('sin token o con uno equivocado responde 401 y no toca la tabla', async (t) => {
  const tabla = tablaFalsa();
  const s = await servidor({ ubicaciones: () => tabla, token: TOKEN });
  t.after(s.cerrar);
  assert.strictEqual((await s.pedir('/interno/ubicaciones/6670000000', { token: null })).status, 401);
  assert.strictEqual((await s.pedir('/interno/ubicaciones/6670000000', { token: 'otro' })).status, 401);
  assert.strictEqual(tabla.llamadas.length, 0);
});

test('si el bot no tiene token configurado, la API no abre', async (t) => {
  const s = await servidor({ ubicaciones: () => tablaFalsa(), token: '' });
  t.after(s.cerrar);
  assert.strictEqual((await s.pedir('/interno/ubicaciones/6670000000', { token: '' })).status, 503);
});

test('si la tabla no abrió responde 503', async (t) => {
  const s = await servidor({ ubicaciones: () => null, token: TOKEN });
  t.after(s.cerrar);
  assert.strictEqual((await s.pedir('/interno/ubicaciones/6670000000')).status, 503);
});

test('las demás rutas del servidor no se tocan', async (t) => {
  const s = await servidor({ ubicaciones: () => tablaFalsa(), token: TOKEN });
  t.after(s.cerrar);
  assert.strictEqual((await s.pedir('/health', { token: null })).status, 404);
});

// ── Consulta ─────────────────────────────────────────────────────────────────

test('con un solo lugar devuelve su GPS', async (t) => {
  const s = await servidor({ ubicaciones: () => tablaFalsa({ '6670000000': [CASA] }), token: TOKEN });
  t.after(s.cerrar);
  const r = await s.pedir('/interno/ubicaciones/6670000000');
  assert.deepStrictEqual(r, { status: 200, json: { lugares: 1, gps: CASA, opciones: [opcion(CASA)] } });
});

test('con dos lugares no adivina: el repartidor escoge de la lista', async (t) => {
  const casa    = { ...CASA, origen: 'repartidor', pines: 4, ts_ultimo: 2000 };
  const trabajo = { ...TRABAJO, origen: 'historial', pines: 1, ts_ultimo: 3000 };
  const s = await servidor({ ubicaciones: () => tablaFalsa({ '6670000000': [trabajo, casa] }), token: TOKEN });
  t.after(s.cerrar);
  const r = await s.pedir('/interno/ubicaciones/6670000000');
  assert.deepStrictEqual(r.json, {
    lugares: 2,
    gps: null,
    opciones: [
      { ...CASA, origen: 'repartidor', pines: 4, ts_ultimo: 2000 },
      { ...TRABAJO, origen: 'historial', pines: 1, ts_ultimo: 3000 },
    ],
  });
});

test('una entrega del bot (con 521 y LID) también recibe la lista', async (t) => {
  const s = await servidor({ ubicaciones: () => tablaFalsa({ '6670000000': [CASA, TRABAJO] }), token: TOKEN });
  t.after(s.cerrar);
  const r = await s.pedir('/interno/ubicaciones/5216670000000');
  assert.strictEqual(r.json.opciones.length, 2);
});

test('cliente sin lugares: 200 sin GPS', async (t) => {
  const s = await servidor({ ubicaciones: () => tablaFalsa(), token: TOKEN });
  t.after(s.cerrar);
  assert.deepStrictEqual((await s.pedir('/interno/ubicaciones/6670000000')).json, { lugares: 0, gps: null, opciones: [] });
});

test('un número inválido responde 400', async (t) => {
  const s = await servidor({ ubicaciones: () => tablaFalsa(), token: TOKEN });
  t.after(s.cerrar);
  assert.strictEqual((await s.pedir('/interno/ubicaciones/123')).status, 400);
});

// ── Guardar el pin del repartidor ────────────────────────────────────────────

test('el pin del repartidor se guarda con el número de 10 dígitos', async (t) => {
  const tabla = tablaFalsa();
  const s = await servidor({ ubicaciones: () => tabla, token: TOKEN });
  t.after(s.cerrar);
  const r = await s.pedir('/interno/ubicaciones', { metodo: 'POST', cuerpo: { telefono: '6670000000', ...CASA } });
  assert.deepStrictEqual(r, { status: 200, json: { nuevo: true, lugares: 1 } });
  const [, cliente, pin] = tabla.llamadas.find(l => l[0] === 'registrarPin');
  assert.deepStrictEqual(cliente, { telefono: '6670000000' });
  assert.deepStrictEqual(pin, { ...CASA, origen: 'repartidor' });
});

test('coordenadas inválidas o JSON roto no se guardan', async (t) => {
  const tabla = tablaFalsa();
  const s = await servidor({ ubicaciones: () => tabla, token: TOKEN });
  t.after(s.cerrar);
  const post = cuerpo => s.pedir('/interno/ubicaciones', { metodo: 'POST', cuerpo });
  assert.strictEqual((await post({ telefono: '6670000000', lat: '24.8', lon: -107.4 })).status, 400);
  assert.strictEqual((await post({ telefono: '6670000000', lat: 124.8, lon: -107.4 })).status, 400);
  assert.strictEqual((await post({ telefono: '12', ...CASA })).status, 400);
  assert.strictEqual((await post('{no es json')).status, 400);
  assert.strictEqual(tabla.llamadas.filter(l => l[0] === 'registrarPin').length, 0);
});

test('un cuerpo enorme se corta', async (t) => {
  const s = await servidor({ ubicaciones: () => tablaFalsa(), token: TOKEN });
  t.after(s.cerrar);
  const r = await s.pedir('/interno/ubicaciones', { metodo: 'POST', cuerpo: { telefono: '6670000000', ...CASA, basura: 'x'.repeat(5000) } })
    .catch(() => ({ status: 'cortada' }));
  assert.notStrictEqual(r.status, 200);
});

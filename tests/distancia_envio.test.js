// 🧪 PRUEBAS DE LA DISTANCIA DEL ENVÍO POR RUTA (src/bot/distancia_envio.js)
//
// Desde el 27-nov-2026 el envío se cobra por km de ruta (Routes API de Google)
// y, si Google no contesta, por la línea recta × 1.4. Google es falso: un
// fetch que registra lo que se le pide. Coordenadas inventadas.
//
// Correr: node --test tests/distancia_envio.test.js

const test   = require('node:test');
const assert = require('node:assert');

const { crearDistanciaEnvio, kmEnLineaRecta, FACTOR_SIN_RUTA } = require('../src/bot/distancia_envio');
const envio = require('../src/bot/envio');

const NEGOCIO = { lat: 24.8000000, lon: -107.4000000 };
// ~1.11 km al norte en línea recta.
const CLIENTE = { lat: 24.8100000, lon: -107.4000000 };
const RECTA = Number(kmEnLineaRecta(NEGOCIO, CLIENTE).toFixed(2));

function googleFalso({ metros = 1650, status = 200, sinRuta = false, colgado = false } = {}) {
  const pedidos = [];
  const fetch = async (url, opts) => {
    pedidos.push({ url, opts, cuerpo: JSON.parse(opts.body) });
    if (colgado) {
      return new Promise((_, rechazar) => opts.signal.addEventListener('abort', () => {
        const e = new Error('abortado'); e.name = 'AbortError'; rechazar(e);
      }));
    }
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => (sinRuta ? {} : { routes: [{ distanceMeters: metros }] }),
    };
  };
  return { fetch, pedidos };
}

function crear(extra = {}) {
  const avisos = [];
  const distancia = crearDistanciaEnvio({
    origen: () => NEGOCIO, llave: 'llave-de-prueba', avisar: m => avisos.push(m), ...extra,
  });
  return { distancia, avisos };
}

test('con Google se cobra la ruta, no la recta', async () => {
  const g = googleFalso({ metros: 1650 });
  const { distancia } = crear({ fetch: g.fetch });
  assert.deepStrictEqual(await distancia(CLIENTE), { km: 1.65, fuente: 'ruta', kmRecta: RECTA });
});

test('a Google se le pide en carro, sin tráfico, solo la distancia y con la llave', async () => {
  const g = googleFalso();
  const { distancia } = crear({ fetch: g.fetch });
  await distancia(CLIENTE);
  const [p] = g.pedidos;
  assert.strictEqual(p.url, 'https://routes.googleapis.com/directions/v2:computeRoutes');
  assert.strictEqual(p.opts.headers['X-Goog-FieldMask'], 'routes.distanceMeters');
  assert.strictEqual(p.opts.headers['X-Goog-Api-Key'], 'llave-de-prueba');
  assert.strictEqual(p.cuerpo.travelMode, 'DRIVE');
  assert.strictEqual(p.cuerpo.routingPreference, 'TRAFFIC_UNAWARE');
  assert.deepStrictEqual(p.cuerpo.origin.location.latLng, { latitude: NEGOCIO.lat, longitude: NEGOCIO.lon });
  assert.deepStrictEqual(p.cuerpo.destination.location.latLng, { latitude: CLIENTE.lat, longitude: CLIENTE.lon });
});

test('si Google falla, la recta × 1.4 y queda el aviso', async () => {
  const g = googleFalso({ status: 500 });
  const { distancia, avisos } = crear({ fetch: g.fetch });
  const r = await distancia(CLIENTE);
  assert.deepStrictEqual(r, { km: Number((RECTA * FACTOR_SIN_RUTA).toFixed(2)), fuente: 'recta', kmRecta: RECTA });
  assert.match(avisos[0], /500/);
});

test('si Google se cuelga, no detiene al cliente: recta × 1.4 al tiempo límite', async () => {
  const g = googleFalso({ colgado: true });
  const { distancia, avisos } = crear({ fetch: g.fetch, tiempoLimiteMs: 50 });
  const t0 = Date.now();
  const r = await distancia(CLIENTE);
  assert.strictEqual(r.fuente, 'recta');
  assert.ok(Date.now() - t0 < 1000, 'no esperó de más');
  assert.match(avisos[0], /tardó más de 50 ms/);
});

test('sin camino (pin en el mar): recta × 1.4', async () => {
  const g = googleFalso({ sinRuta: true });
  const { distancia } = crear({ fetch: g.fetch });
  assert.strictEqual((await distancia(CLIENTE)).fuente, 'recta');
});

test('sin llave ni se le pregunta a Google', async () => {
  const g = googleFalso();
  const { distancia } = crear({ fetch: g.fetch, llave: '' });
  const r = await distancia(CLIENTE);
  assert.strictEqual(r.fuente, 'recta');
  assert.strictEqual(g.pedidos.length, 0);
});

test('el mismo pin se pregunta una sola vez al día', async () => {
  let reloj = 1_000_000;
  const g = googleFalso({ metros: 2000 });
  const { distancia } = crear({ fetch: g.fetch, ahora: () => reloj });
  await distancia(CLIENTE);
  await distancia({ ...CLIENTE });
  assert.strictEqual(g.pedidos.length, 1);
  reloj += 24 * 60 * 60 * 1000;
  assert.strictEqual((await distancia(CLIENTE)).km, 2);
  assert.strictEqual(g.pedidos.length, 2);
});

test('un fallo de Google no se recuerda: el siguiente intento vuelve a preguntar', async () => {
  let falla = true;
  const pedidos = [];
  const fetch = async (url, opts) => {
    pedidos.push(opts);
    return falla
      ? { ok: false, status: 503, json: async () => ({}) }
      : { ok: true, status: 200, json: async () => ({ routes: [{ distanceMeters: 1800 }] }) };
  };
  const { distancia } = crear({ fetch });
  assert.strictEqual((await distancia(CLIENTE)).fuente, 'recta');
  falla = false;
  assert.deepStrictEqual(await distancia(CLIENTE), { km: 1.8, fuente: 'ruta', kmRecta: RECTA });
});

test('la ruta se redondea a dos decimales antes de buscar la zona, como siempre', async () => {
  const g = googleFalso({ metros: 1004 });
  const { distancia } = crear({ fetch: g.fetch });
  const { km } = await distancia(CLIENTE);
  assert.strictEqual(km, 1);
  assert.strictEqual(envio.costoPorDistancia(km), 20, '1.004 km es zona 1');
});

test('coordenadas rotas del cliente o del negocio truenan: quien llama decide', async () => {
  const { distancia } = crear({ fetch: googleFalso().fetch });
  await assert.rejects(distancia({ lat: NaN, lon: -107.4 }));
  await assert.rejects(distancia(null));
  const sinNegocio = crearDistanciaEnvio({ origen: () => ({ lat: NaN, lon: NaN }), llave: 'x', fetch: googleFalso().fetch });
  await assert.rejects(sinNegocio(CLIENTE));
});

// ── La zona 6 (5–6 km de ruta, $50) ──────────────────────────────────────────

test('la zona 6 cubre de 5 a 6 km de ruta y cuesta $50', () => {
  assert.strictEqual(envio.costoPorDistancia(5.01), 50);
  assert.strictEqual(envio.costoPorDistancia(5.5), 50);
  assert.strictEqual(envio.costoPorDistancia(6), 50);
  assert.strictEqual(envio.zonaPorDistancia(5.5).zona, 6);
});

test('pasando 6 km de ruta ya no cubrimos', () => {
  assert.strictEqual(envio.KM_MAX_COBERTURA, 6);
  assert.strictEqual(envio.costoPorDistancia(6.01), null);
  assert.match(envio.tablaTexto(), /5-6 km = \$50, más de 6 km = NO CUBRIMOS/);
});

test('$50 es la zona 6; no es una tarifa heredada', () => {
  assert.strictEqual(envio.zonaPorCosto(50).zona, 6);
  assert.strictEqual(envio.zonaPorCosto(50, { heredado: true }), null);
});

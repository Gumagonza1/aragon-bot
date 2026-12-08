// 🧪 PRUEBAS DE LA UBICACIÓN PARA LA ENTREGA (src/bot/ubicacion_guardada.js)
//
// El repartidor saca la ruta en Maps con el GPS de la entrega. Sin pin en la
// sesión, el bot manda el lugar guardado del cliente, pero solo si tiene uno y
// la confirmación no escribe otra dirección. El 3 y el 4 de oct-2026, 1 de 27
// entregas llevaba GPS.
//
// Coordenadas y direcciones inventadas.
//
// Correr: node --test tests/ubicacion_guardada.test.js

const test   = require('node:test');
const assert = require('node:assert');

const {
  extraerPuntos,
  distanciaM,
  mismoLugar,
  confirmacionConOtraDireccion,
  elegirParaEntrega,
  opcionesParaRepartidor,
  RADIO_MISMO_LUGAR_M,
  OPCIONES_MAX,
} = require('../src/bot/ubicacion_guardada');

const CASA    = { lat: 24.8001234, lon: -107.4001234 };
const TRABAJO = { lat: 24.8201234, lon: -107.3801234 };

const orden = entrega => [
  '✅ --- ORDEN CONFIRMADA --- ✅',
  '🌮 PEDIDO:',
  '- 1 Combo del Mes (asada, con todo)',
  `📍 ENTREGA: ${entrega}`,
  '🛵 ENVIO: Tarifa de siempre (Costo: $25)',
  '💰 TOTAL: $134',
].join('\n');

// ── extraerPuntos ────────────────────────────────────────────────────────────

test('saca los pines del historial tal como los escribe el bot', () => {
  const historial = [
    'Cliente: [GPS] (🚨 GPS EXACTO: El cliente compartió su ubicación nativa. Coordenadas: 24.8001234,-107.4001234. Distancia al negocio: 1.35 km.)',
    'Bot: ¡Ubicación recibida!',
    'Cliente: [GPS] (🚨 GPS EXACTO (extraído de link de maps.google.com): Coordenadas 24.8201234,-107.3801234. Distancia al negocio: 2.10 km.)',
  ].join('\n');
  assert.deepStrictEqual(extraerPuntos(historial), [CASA, TRABAJO]);
});

test('saca las coordenadas que el perfil escribió a su manera', () => {
  for (const obs of [
    'OBSERVACIONES: GPS: 24.8001234,-107.4001234. Distancia: 1.35 km.',
    'OBSERVACIONES: Ubicación GPS: 24.8001234, -107.4001234 (1.35 km)',
    'OBSERVACIONES: Dirección: Coordenadas 24.8001234,-107.4001234. Paga exacto.',
  ]) {
    assert.deepStrictEqual(extraerPuntos(obs), [CASA], obs);
  }
});

test('no confunde precios, km ni teléfonos con coordenadas', () => {
  const texto = 'Total $1,234.50, envío 2.35 km, tel 6671234567, cambio de $500.00, 24.80,-107.40';
  assert.deepStrictEqual(extraerPuntos(texto), []);
});

test('descarta coordenadas imposibles y el 0,0', () => {
  assert.deepStrictEqual(extraerPuntos('Coordenadas: 0.0000,0.0000 y 95.1234,-107.1234'), []);
  assert.deepStrictEqual(extraerPuntos(undefined), []);
});

// ── mismoLugar ───────────────────────────────────────────────────────────────

test('dos pines de la misma casa con el error del GPS son el mismo lugar', () => {
  const otroPin = { lat: CASA.lat + 0.0003, lon: CASA.lon };   // ~33 m
  assert.ok(distanciaM(CASA, otroPin) < 50);
  assert.strictEqual(mismoLugar(CASA, otroPin), true);
});

test('la casa y el trabajo son dos lugares', () => {
  assert.ok(distanciaM(CASA, TRABAJO) > 2000);
  assert.strictEqual(mismoLugar(CASA, TRABAJO), false);
});

test('el radio es inclusivo y no junta dos casas a dos cuadras', () => {
  assert.strictEqual(RADIO_MISMO_LUGAR_M, 150);
  const aDosCuadras = { lat: CASA.lat + 0.0018, lon: CASA.lon };   // ~200 m
  assert.strictEqual(mismoLugar(CASA, aDosCuadras), false);
});

// ── confirmacionConOtraDireccion ─────────────────────────────────────────────

test('"la misma de siempre" en cualquiera de sus formas no es otra dirección', () => {
  for (const e of [
    'A domicilio (misma direccion de siempre)',
    'A domicilio (misma dirección de siempre)',
    'A domicilio (Misma dirección)',
    'A domicilio (GPS recibido)',
    'A domicilio',
    'A domicilio (misma dirección de siempre) | Ref: Casa color blanco',
    'A domicilio (GPS recibido) (Ref: portón negro)',
  ]) {
    assert.strictEqual(confirmacionConOtraDireccion(orden(e)), false, e);
  }
});

test('una dirección escrita en la confirmación sí es otra dirección', () => {
  for (const e of [
    'A domicilio (Calle Roble 120, col. Centro)',
    'A domicilio (casa verde de dos pisos, número 15)',
    'A domicilio (oficina frente al parque)',
  ]) {
    assert.strictEqual(confirmacionConOtraDireccion(orden(e)), true, e);
  }
});

test('con todo en un renglón, el envío y el total no cuentan como dirección', () => {
  const plano = '✅ --- ORDEN CONFIRMADA --- ✅ 📍 ENTREGA: A domicilio 🛵 ENVIO: Costo: $30 💰 TOTAL: $228';
  assert.strictEqual(confirmacionConOtraDireccion(plano), false);
});

test('sin renglón de ENTREGA no hay nada que contradiga', () => {
  assert.strictEqual(confirmacionConOtraDireccion('ORDEN CONFIRMADA sin plantilla'), false);
  assert.strictEqual(confirmacionConOtraDireccion(undefined), false);
});

// ── elegirParaEntrega ────────────────────────────────────────────────────────

test('el pin de esta sesión manda sobre lo guardado', () => {
  const r = elegirParaEntrega({ gpsSesion: { ...TRABAJO, dist: '2.10' }, lugares: [CASA], textoOrden: orden('A domicilio (GPS recibido)') });
  assert.deepStrictEqual(r, { gps: TRABAJO, motivo: 'pin_de_la_sesion' });
});

test('el pin de la sesión se manda aunque el cliente tenga varios lugares', () => {
  const r = elegirParaEntrega({ gpsSesion: CASA, lugares: [CASA, TRABAJO] });
  assert.strictEqual(r.motivo, 'pin_de_la_sesion');
});

test('sin pin y con un solo lugar guardado, se manda ese lugar', () => {
  const r = elegirParaEntrega({ lugares: [{ id: 7, ...CASA, pines: 3 }], textoOrden: orden('A domicilio (misma direccion de siempre)') });
  assert.deepStrictEqual(r, { gps: CASA, motivo: 'lugar_guardado' });
});

test('con dos lugares va el de más pines: "la de siempre" es donde más pide', () => {
  const r = elegirParaEntrega({
    lugares: [{ ...TRABAJO, pines: 1, ts_ultimo: 200 }, { ...CASA, pines: 4, ts_ultimo: 100 }],
    textoOrden: orden('A domicilio (misma direccion de siempre)'),
  });
  assert.deepStrictEqual(r, { gps: CASA, motivo: 'lugar_frecuente' });
});

test('ticket 5041: de tres lugares va el de 5 pines, no el más reciente', () => {
  const lugares = [
    { lat: 24.7701111, lon: -107.4101111, pines: 2, ts_ultimo: 3 },
    { lat: 24.7752222, lon: -107.4152222, pines: 1, ts_ultimo: 2 },
    { lat: 24.7803333, lon: -107.4003333, pines: 5, ts_ultimo: 1 },
  ];
  const r = elegirParaEntrega({ lugares, textoOrden: orden('A domicilio (misma direccion de siempre)') });
  assert.deepStrictEqual(r.gps, { lat: 24.7803333, lon: -107.4003333 });
});

test('si empatan en pines, va el usado más recientemente', () => {
  const r = elegirParaEntrega({
    lugares: [{ ...CASA, pines: 2, ts_ultimo: 100 }, { ...TRABAJO, pines: 2, ts_ultimo: 900 }],
    textoOrden: orden('A domicilio (misma direccion de siempre)'),
  });
  assert.deepStrictEqual(r.gps, TRABAJO);
});

test('con varios lugares y otra dirección escrita tampoco se manda ninguno', () => {
  const r = elegirParaEntrega({ lugares: [CASA, TRABAJO], textoOrden: orden('A domicilio (Calle Roble 120, col. Centro)') });
  assert.deepStrictEqual(r, { gps: null, motivo: 'otra_direccion' });
});

test('si la confirmación trae otra dirección, el lugar guardado no se usa', () => {
  const r = elegirParaEntrega({ lugares: [CASA], textoOrden: orden('A domicilio (Calle Roble 120, col. Centro)') });
  assert.deepStrictEqual(r, { gps: null, motivo: 'otra_direccion' });
});

test('cliente sin ningún pin: la entrega va sin GPS, como antes', () => {
  assert.deepStrictEqual(elegirParaEntrega({ lugares: [], textoOrden: orden('A domicilio') }), { gps: null, motivo: 'sin_ubicacion' });
  assert.deepStrictEqual(elegirParaEntrega(), { gps: null, motivo: 'sin_ubicacion' });
});

test('un pin de sesión roto no se manda; cae a lo guardado', () => {
  const r = elegirParaEntrega({ gpsSesion: { lat: NaN, lon: -107.4 }, lugares: [CASA], textoOrden: orden('A domicilio') });
  assert.strictEqual(r.motivo, 'lugar_guardado');
});

test('la búsqueda manual del repartidor sigue sin adivinar con varios lugares', () => {
  const r = elegirParaEntrega({ lugares: [{ ...CASA, pines: 4 }, TRABAJO], conVarios: 'ninguno' });
  assert.deepStrictEqual(r, { gps: null, motivo: 'varios_lugares' });
});

// ── opcionesParaRepartidor ───────────────────────────────────────────────────
// Alta a mano con el número y varios lugares: la entrega llega sin GPS y el
// repartidor escoge a cuál va (Antonio, 26-nov-2026).

test('la lista va del lugar más frecuente al menos, igual que escogería el bot', () => {
  const opciones = opcionesParaRepartidor([
    { ...TRABAJO, origen: 'ubicación nativa', pines: 1, ts_ultimo: 3000 },
    { ...CASA, origen: 'repartidor', pines: 4, ts_ultimo: 2000 },
  ]);
  assert.deepStrictEqual(opciones, [
    { ...CASA, origen: 'repartidor', pines: 4, ts_ultimo: 2000 },
    { ...TRABAJO, origen: 'ubicación nativa', pines: 1, ts_ultimo: 3000 },
  ]);
});

test('si empatan en pines, primero el usado más recientemente', () => {
  const opciones = opcionesParaRepartidor([
    { ...CASA, pines: 1, ts_ultimo: 1000 },
    { ...TRABAJO, pines: 1, ts_ultimo: 5000 },
  ]);
  assert.deepStrictEqual(opciones.map(o => o.lat), [TRABAJO.lat, CASA.lat]);
});

test('dos pines de la misma casa no salen como dos opciones', () => {
  // ~40 m al norte: el mismo lugar con el error del GPS.
  const corrido = { lat: CASA.lat + 0.00036, lon: CASA.lon, pines: 1, ts_ultimo: 9000 };
  const opciones = opcionesParaRepartidor([{ ...CASA, pines: 3, ts_ultimo: 1000 }, corrido, TRABAJO]);
  assert.strictEqual(opciones.length, 2);
  assert.strictEqual(opciones[0].lat, CASA.lat, 'se queda el de más pines');
});

test('las coordenadas rotas no se ofrecen', () => {
  const opciones = opcionesParaRepartidor([CASA, { lat: NaN, lon: -107.4 }, { lat: 0, lon: 0 }, null]);
  assert.strictEqual(opciones.length, 1);
});

test('sin lugares no hay nada que escoger', () => {
  assert.deepStrictEqual(opcionesParaRepartidor([]), []);
  assert.deepStrictEqual(opcionesParaRepartidor(), []);
});

test(`no se ofrecen más de ${OPCIONES_MAX} lugares`, () => {
  // Cada uno ~1.1 km más al norte que el anterior: todos distintos.
  const muchos = Array.from({ length: 8 }, (_, i) => ({ lat: CASA.lat + i * 0.01, lon: CASA.lon, pines: 8 - i }));
  const opciones = opcionesParaRepartidor(muchos);
  assert.strictEqual(opciones.length, OPCIONES_MAX);
  assert.strictEqual(opciones[0].pines, 8);
});

test('un lugar sin pines ni fecha (de los viejos) sale con 1 pin y sin fecha', () => {
  assert.deepStrictEqual(opcionesParaRepartidor([CASA]), [{ ...CASA, origen: null, pines: 1, ts_ultimo: null }]);
});

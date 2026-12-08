// 🧪 PRUEBAS DE LA TABLA DE UBICACIONES (src/datos/ubicaciones_db.js)
//
// Un renglón por lugar de cada cliente. Un pin en el mismo lugar lo actualiza;
// uno en otro lado es un lugar nuevo. El cliente se reconoce por su chat
// (mem_key, casi siempre un LID) o por su teléfono de 10 dígitos, que es como
// lo captura el repartidor. Al arrancar vacía, se llena con lo que el bot ya
// tenía en el historial y en los perfiles.
//
// Usa una base en memoria: no toca datos/conversaciones.db.
// better-sqlite3 está compilado para la imagen, así que se corre ahí:
//   docker run --rm -v "$PWD/src:/app/src" -v "$PWD/tests:/app/tests" \
//     --entrypoint node bot-tacos-bot --test tests/ubicaciones_db.test.js

const test   = require('node:test');
const assert = require('node:assert');
const Database = require('better-sqlite3');

const { crearUbicaciones, telefono10 } = require('../src/datos/ubicaciones_db');

const CASA     = { lat: 24.8001234, lon: -107.4001234 };
const CASA_BIS = { lat: 24.8003234, lon: -107.4000234 };   // ~25 m: la misma casa
const TRABAJO  = { lat: 24.8201234, lon: -107.3801234 };

const LID = '12345678901234';
const TEL = '6670000000';

function nuevaBase({ perfiles = [], conversaciones = [] } = {}) {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE conversaciones (mem_key TEXT PRIMARY KEY, historial TEXT NOT NULL DEFAULT '', ultima_actividad INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE perfiles (mem_key TEXT PRIMARY KEY, perfil TEXT NOT NULL DEFAULT '', ultima_actualizacion INTEGER NOT NULL DEFAULT 0);
  `);
  for (const [k, perfil, ts] of perfiles) db.prepare('INSERT INTO perfiles VALUES (?, ?, ?)').run(k, perfil, ts);
  for (const [k, historial, ts] of conversaciones) db.prepare('INSERT INTO conversaciones VALUES (?, ?, ?)').run(k, historial, ts);
  return { db, u: crearUbicaciones(db) };
}

const pinNativo = p => `Cliente: [GPS] (🚨 GPS EXACTO: El cliente compartió su ubicación nativa. Coordenadas: ${p.lat},${p.lon}. Distancia al negocio: 1.35 km.)`;

// ── telefono10 ───────────────────────────────────────────────────────────────

test('el teléfono se guarda con 10 dígitos, venga como venga', () => {
  assert.strictEqual(telefono10('6670000000'), TEL);
  assert.strictEqual(telefono10('526670000000'), TEL);
  assert.strictEqual(telefono10('5216670000000'), TEL);
  assert.strictEqual(telefono10('+52 1 667 000 0000'), TEL);
  assert.strictEqual(telefono10('5216670000000@c.us'), TEL);
});

test('un LID o basura no se toman por teléfono', () => {
  assert.strictEqual(telefono10(LID), null);
  assert.strictEqual(telefono10('123456789012345'), null);
  assert.strictEqual(telefono10('12345'), null);
  assert.strictEqual(telefono10(null), null);
});

// ── registrarPin ─────────────────────────────────────────────────────────────

test('el primer pin de un cliente es su primer lugar', () => {
  const { u } = nuevaBase();
  const r = u.registrarPin({ memKey: LID }, { ...CASA, origen: 'ubicación nativa', ts: 1000 });
  assert.deepStrictEqual(r, { nuevo: true, lugares: 1 });
  const [l] = u.lugares({ memKey: LID });
  assert.strictEqual(l.lat, CASA.lat);
  assert.strictEqual(l.pines, 1);
  assert.strictEqual(l.origen, 'ubicación nativa');
  assert.strictEqual(l.telefono, null);
});

test('otro pin en la misma casa actualiza el lugar, no lo duplica', () => {
  const { u } = nuevaBase();
  u.registrarPin({ memKey: LID }, { ...CASA, origen: 'ubicación nativa', ts: 1000 });
  const r = u.registrarPin({ memKey: LID }, { ...CASA_BIS, origen: 'link', ts: 2000 });
  assert.deepStrictEqual(r, { nuevo: false, lugares: 1 });
  const lugares = u.lugares({ memKey: LID });
  assert.strictEqual(lugares.length, 1);
  assert.strictEqual(lugares[0].pines, 2);
  assert.strictEqual(lugares[0].lat, CASA_BIS.lat, 'se queda con el pin más nuevo');
  assert.strictEqual(lugares[0].origen, 'link');
  assert.strictEqual(lugares[0].ts_primero, 1000);
  assert.strictEqual(lugares[0].ts_ultimo, 2000);
});

test('un pin en otro lado es un lugar nuevo y queda primero', () => {
  const { u } = nuevaBase();
  u.registrarPin({ memKey: LID }, { ...CASA, origen: 'ubicación nativa', ts: 1000 });
  const r = u.registrarPin({ memKey: LID }, { ...TRABAJO, origen: 'web', ts: 2000 });
  assert.deepStrictEqual(r, { nuevo: true, lugares: 2 });
  assert.deepStrictEqual(u.lugares({ memKey: LID }).map(l => l.lat), [TRABAJO.lat, CASA.lat]);
});

test('los lugares de un cliente no se mezclan con los de otro', () => {
  const { u } = nuevaBase();
  u.registrarPin({ memKey: '111' }, { ...CASA, origen: 'ubicación nativa' });
  u.registrarPin({ memKey: '222' }, { ...CASA_BIS, origen: 'ubicación nativa' });
  assert.strictEqual(u.lugares({ memKey: '111' }).length, 1);
  assert.strictEqual(u.lugares({ memKey: '222' }).length, 1);
  assert.deepStrictEqual(u.lugares({ memKey: '333' }), []);
  assert.deepStrictEqual(u.lugares({}), []);
});

test('un pin sin coordenadas o sin cliente se rechaza sin escribir', () => {
  const { u } = nuevaBase();
  assert.throws(() => u.registrarPin({ memKey: LID }, { lat: 'x', lon: -107.4, origen: 'link' }), /pin inválido/);
  assert.throws(() => u.registrarPin({}, { ...CASA, origen: 'link' }), /pin inválido/);
  assert.throws(() => u.registrarPin({ telefono: '123' }, { ...CASA, origen: 'link' }), /pin inválido/);
  assert.deepStrictEqual(u.lugares({ memKey: LID }), []);
});

// ── Pin del repartidor (solo teléfono) ───────────────────────────────────────

test('el repartidor guarda un pin con el número sin +52 y se encuentra igual con lada', () => {
  const { u } = nuevaBase();
  u.registrarPin({ telefono: TEL }, { ...CASA, origen: 'repartidor' });
  assert.strictEqual(u.lugares({ telefono: TEL }).length, 1);
  assert.strictEqual(u.lugares({ telefono: `521${TEL}` }).length, 1);
  assert.strictEqual(u.lugares({ telefono: `52${TEL}` })[0].origen, 'repartidor');
});

test('el pin del repartidor en la casa que ya conocía el chat la corrige, no la duplica', () => {
  const { u } = nuevaBase();
  u.registrarPin({ memKey: LID, telefono: TEL }, { ...CASA, origen: 'ubicación nativa', ts: 1000 });
  const r = u.registrarPin({ telefono: TEL }, { ...CASA_BIS, origen: 'repartidor', ts: 2000 });
  assert.deepStrictEqual(r, { nuevo: false, lugares: 1 });
  const [l] = u.lugares({ memKey: LID });
  assert.strictEqual(l.lat, CASA_BIS.lat);
  assert.strictEqual(l.origen, 'repartidor');
  assert.strictEqual(l.pines, 2);
});

// ── anotarTelefono ───────────────────────────────────────────────────────────

test('ligar el teléfono deja los lugares del chat encontrables por número', () => {
  const { u } = nuevaBase();
  u.registrarPin({ memKey: LID }, { ...CASA, origen: 'ubicación nativa' });
  u.registrarPin({ memKey: LID }, { ...TRABAJO, origen: 'ubicación nativa' });
  assert.deepStrictEqual(u.lugares({ telefono: TEL }), []);

  assert.strictEqual(u.anotarTelefono(LID, `521${TEL}@c.us`), 2);
  assert.strictEqual(u.lugares({ telefono: TEL }).length, 2);
  assert.ok(u.lugares({ memKey: LID }).every(l => l.telefono === TEL));
  assert.strictEqual(u.anotarTelefono(LID, TEL), 0, 'repetirlo no reescribe');
});

test('ligar también le pone el chat a los pines que el repartidor guardó por número', () => {
  const { u } = nuevaBase();
  u.registrarPin({ telefono: TEL }, { ...TRABAJO, origen: 'repartidor' });
  u.anotarTelefono(LID, TEL);
  assert.strictEqual(u.lugares({ memKey: LID })[0].mem_key, LID);
});

test('al ligar, el pin del chat y el del repartidor en la misma casa se juntan', () => {
  const { u } = nuevaBase();
  u.registrarPin({ memKey: LID }, { ...CASA, origen: 'ubicación nativa', ts: 1000 });
  u.registrarPin({ telefono: TEL }, { ...CASA_BIS, origen: 'repartidor', ts: 3000 });
  u.anotarTelefono(LID, TEL);

  const lugares = u.lugares({ memKey: LID, telefono: TEL });
  assert.strictEqual(lugares.length, 1, 'es la misma casa: un solo lugar');
  assert.strictEqual(lugares[0].pines, 2);
  assert.strictEqual(lugares[0].ts_primero, 1000);
  assert.strictEqual(lugares[0].lat, CASA_BIS.lat, 'manda el pin más reciente');
  assert.strictEqual(lugares[0].mem_key, LID);
  assert.strictEqual(lugares[0].telefono, TEL);
});

test('sin teléfono válido o sin chat no se liga nada', () => {
  const { u } = nuevaBase();
  u.registrarPin({ memKey: LID }, { ...CASA, origen: 'ubicación nativa' });
  assert.strictEqual(u.anotarTelefono(LID, null), 0);
  assert.strictEqual(u.anotarTelefono(LID, LID), 0, 'el propio LID no es teléfono');
  assert.strictEqual(u.anotarTelefono(null, TEL), 0);
});

test('memKeysSinTelefono dice qué chats faltan por desenmascarar', () => {
  const { u } = nuevaBase();
  u.registrarPin({ memKey: LID }, { ...CASA, origen: 'ubicación nativa' });
  u.registrarPin({ memKey: '99999999999999', telefono: TEL }, { ...TRABAJO, origen: 'ubicación nativa' });
  u.registrarPin({ telefono: '6671111111' }, { ...TRABAJO, origen: 'repartidor' });
  assert.deepStrictEqual(u.memKeysSinTelefono(), [LID]);
});

// ── poblarSiVacia ────────────────────────────────────────────────────────────

test('al arrancar vacía se llena con el historial y los perfiles', () => {
  const { u } = nuevaBase({
    perfiles: [
      ['111', 'OBSERVACIONES: GPS: 24.8001234,-107.4001234. Distancia: 1.35 km.', 500],
      ['333', 'OBSERVACIONES: Ubicación GPS: 24.8201234,-107.3801234 (2.10 km)', 500],
    ],
    conversaciones: [
      ['111', `${pinNativo(CASA)}\nBot: ok\n${pinNativo(CASA_BIS)}`, 900],
      ['222', `${pinNativo(CASA)}\n${pinNativo(TRABAJO)}`, 900],
      ['444', 'Cliente: Hola\nBot: ¡Hola!', 900],
    ],
  });

  assert.strictEqual(u.poblarSiVacia(), 6);   // 2 de perfiles + 4 del historial

  const casa = u.lugares({ memKey: '111' });
  assert.strictEqual(casa.length, 1, 'perfil e historial del mismo lugar son uno');
  assert.strictEqual(casa[0].pines, 3);
  assert.strictEqual(casa[0].lat, CASA_BIS.lat, 'el último pin del historial manda');
  assert.strictEqual(casa[0].origen, 'historial');

  assert.strictEqual(u.lugares({ memKey: '222' }).length, 2);
  assert.strictEqual(u.lugares({ memKey: '333' })[0].origen, 'perfil');
  assert.deepStrictEqual(u.lugares({ memKey: '444' }), []);
});

test('una conversación que llegó por teléfono queda ligada a su número', () => {
  const { u } = nuevaBase({ conversaciones: [[`521${TEL}`, pinNativo(CASA), 900], [LID, pinNativo(TRABAJO), 900]] });
  u.poblarSiVacia();
  assert.strictEqual(u.lugares({ telefono: TEL }).length, 1);
  assert.strictEqual(u.lugares({ memKey: LID })[0].telefono, null, 'un LID no se toma por teléfono');
});

test('con la tabla ya llena no se vuelve a llenar', () => {
  const { u } = nuevaBase({ conversaciones: [['111', pinNativo(CASA), 900]] });
  assert.strictEqual(u.poblarSiVacia(), 1);
  assert.strictEqual(u.poblarSiVacia(), 0);
  assert.strictEqual(u.lugares({ memKey: '111' })[0].pines, 1);
});

test('crear la tabla dos veces sobre la misma base no truena ni borra', () => {
  const { db, u } = nuevaBase();
  u.registrarPin({ memKey: LID }, { ...CASA, origen: 'ubicación nativa' });
  const otra = crearUbicaciones(db);
  assert.strictEqual(otra.lugares({ memKey: LID }).length, 1);
});

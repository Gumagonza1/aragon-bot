'use strict';

const Database = require('better-sqlite3');
const path     = require('path');
const crypto   = require('crypto');

const DB_PATH     = path.join(__dirname, '../../datos', 'mensajes.db');
const TEMP_DIR    = path.resolve(path.join(__dirname, '../../temp'));
const MENSAJE_MAX = 10_000;
const ID_MAX      = 128;

let _db = null;

function obtenerDb() {
  if (_db) return _db;

  _db = new Database(DB_PATH);
  _db.pragma('journal_mode = WAL');
  _db.pragma('foreign_keys = ON');
  _db.pragma('busy_timeout = 5000');

  _db.exec(`
    CREATE TABLE IF NOT EXISTS mensajes_queue (
      id        TEXT PRIMARY KEY,
      tipo      TEXT NOT NULL DEFAULT 'texto',
      mensaje   TEXT,
      file_path TEXT,
      caption   TEXT,
      origen    TEXT NOT NULL DEFAULT 'monitor',
      enviado   INTEGER NOT NULL DEFAULT 0,
      ts        INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS mensajes_responses (
      id        TEXT NOT NULL,
      texto     TEXT NOT NULL,
      ts        INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      procesado INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS solicitudes_cfo (
      id          TEXT PRIMARY KEY,
      tipo        TEXT NOT NULL,
      payload     TEXT NOT NULL,
      respuesta   TEXT,
      estado      TEXT NOT NULL DEFAULT 'pendiente',
      ts_inicio   INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      ts_fin      INTEGER
    );

    CREATE INDEX IF NOT EXISTS idx_queue_enviado ON mensajes_queue(enviado);
    CREATE INDEX IF NOT EXISTS idx_responses_procesado ON mensajes_responses(procesado);
    CREATE INDEX IF NOT EXISTS idx_cfo_estado ON solicitudes_cfo(estado);

    CREATE TABLE IF NOT EXISTS entregas_queue (
      id        TEXT PRIMARY KEY,
      telefono  TEXT NOT NULL,
      mensaje   TEXT,
      accion    TEXT NOT NULL DEFAULT 'mensaje',
      enviado   INTEGER NOT NULL DEFAULT 0,
      ts        INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_entregas_queue_enviado ON entregas_queue(enviado);
  `);

  return _db;
}

// ── VALIDACION ────────────────────────────────────────────────────────────────

function validarId(id) {
  if (!id || typeof id !== 'string' || id.length > ID_MAX) {
    throw new Error('ID invalido');
  }
}

function validarMensaje(mensaje) {
  if (mensaje !== null && mensaje !== undefined) {
    if (typeof mensaje !== 'string') throw new Error('Mensaje debe ser string');
    if (mensaje.length > MENSAJE_MAX) throw new Error('Mensaje excede limite');
  }
}

function validarFilePath(filePath) {
  if (!filePath || typeof filePath !== 'string') throw new Error('filePath invalido');
  const resuelto = path.resolve(filePath);
  if (!resuelto.startsWith(TEMP_DIR)) {
    throw new Error('filePath fuera del directorio permitido');
  }
  return resuelto;
}

// ── QUEUE ─────────────────────────────────────────────────────────────────────

function encolarMensaje(id, mensaje, origen) {
  validarId(id);
  validarMensaje(mensaje);
  const db = obtenerDb();
  db.prepare(`
    INSERT OR REPLACE INTO mensajes_queue (id, tipo, mensaje, origen, enviado, ts)
    VALUES (?, 'texto', ?, ?, 0, ?)
  `).run(id, mensaje, origen || 'monitor', Date.now());
}

function encolarMedia(id, tipo, filePath, caption, origen) {
  validarId(id);
  const rutaSegura = validarFilePath(filePath);
  validarMensaje(caption);
  const db = obtenerDb();
  db.prepare(`
    INSERT OR REPLACE INTO mensajes_queue (id, tipo, file_path, caption, origen, enviado, ts)
    VALUES (?, ?, ?, ?, ?, 0, ?)
  `).run(id, tipo, rutaSegura, caption || '', origen || 'monitor', Date.now());
}

function leerQueuePendiente() {
  const db = obtenerDb();
  return db.prepare(`
    SELECT * FROM mensajes_queue WHERE enviado = 0 ORDER BY ts ASC
  `).all();
}

function marcarEnviado(id) {
  validarId(id);
  const db = obtenerDb();
  db.prepare(`UPDATE mensajes_queue SET enviado = 1 WHERE id = ?`).run(id);
}

function leerQueueEnviados() {
  const db = obtenerDb();
  return db.prepare(`
    SELECT * FROM mensajes_queue WHERE enviado = 1 ORDER BY ts DESC LIMIT 100
  `).all();
}

function limpiarQueueViejos() {
  const db = obtenerDb();
  const hace1h = Date.now() - 3_600_000;
  db.transaction(() => {
    db.prepare(`DELETE FROM mensajes_queue WHERE enviado = 1 AND ts < ?`).run(hace1h);
  })();
}

// ── RESPONSES ─────────────────────────────────────────────────────────────────

function escribirResponse(id, texto) {
  validarId(id);
  validarMensaje(texto);
  const db = obtenerDb();
  db.prepare(`
    INSERT INTO mensajes_responses (id, texto, ts, procesado) VALUES (?, ?, ?, 0)
  `).run(id, texto, Date.now());
}

function leerResponsesPendientes() {
  const db = obtenerDb();
  return db.prepare(`
    SELECT rowid, * FROM mensajes_responses WHERE procesado = 0 ORDER BY ts ASC
  `).all();
}

function marcarResponseProcesada(rowid) {
  const db = obtenerDb();
  db.prepare(`UPDATE mensajes_responses SET procesado = 1 WHERE rowid = ?`).run(rowid);
}

function devolverResponseSinProcesar(rowid) {
  const db = obtenerDb();
  db.prepare(`UPDATE mensajes_responses SET procesado = 0 WHERE rowid = ?`).run(rowid);
}

// ── SOLICITUDES CFO (solo el orquestador las procesa) ─────────────────────────

function crearSolicitudCfo(tipo, payload) {
  const id = generarId('cfo');
  const db = obtenerDb();
  db.prepare(`
    INSERT INTO solicitudes_cfo (id, tipo, payload, estado, ts_inicio)
    VALUES (?, ?, ?, 'pendiente', ?)
  `).run(id, tipo, JSON.stringify(payload), Date.now());
  return id;
}

function leerSolicitudesCfoPendientes() {
  const db = obtenerDb();
  return db.prepare(`
    SELECT * FROM solicitudes_cfo WHERE estado = 'pendiente' ORDER BY ts_inicio ASC
  `).all();
}

function resolverSolicitudCfo(id, respuesta, estado) {
  validarId(id);
  const db = obtenerDb();
  db.prepare(`
    UPDATE solicitudes_cfo SET respuesta = ?, estado = ?, ts_fin = ? WHERE id = ?
  `).run(respuesta, estado || 'resuelta', Date.now(), id);
}

// ── ENTREGAS QUEUE ───────────────────────────────────────────────────────────

function encolarEntregaWa(id, telefono, mensaje, accion) {
  validarId(id);
  if (!telefono || typeof telefono !== 'string') throw new Error('Telefono invalido');
  if (mensaje !== null && mensaje !== undefined) validarMensaje(mensaje);
  const db = obtenerDb();
  db.prepare(`
    INSERT OR REPLACE INTO entregas_queue (id, telefono, mensaje, accion, enviado, ts)
    VALUES (?, ?, ?, ?, 0, ?)
  `).run(id, telefono, mensaje || null, accion || 'mensaje', Date.now());
}

function leerEntregasQueuePendiente() {
  const db = obtenerDb();
  return db.prepare(`
    SELECT * FROM entregas_queue WHERE enviado = 0 ORDER BY ts ASC LIMIT 10
  `).all();
}

function marcarEntregaEnviada(id) {
  validarId(id);
  const db = obtenerDb();
  db.prepare(`UPDATE entregas_queue SET enviado = 1 WHERE id = ?`).run(id);
}

function obtenerPausasActivasEntregas() {
  const db = obtenerDb();
  return db.prepare(`
    SELECT DISTINCT eq1.telefono FROM entregas_queue eq1
    WHERE eq1.accion = 'pausar' AND eq1.enviado = 1
    AND eq1.telefono NOT IN (
      SELECT eq2.telefono FROM entregas_queue eq2
      WHERE eq2.accion = 'reanudar' AND eq2.enviado = 1
      AND eq2.ts > eq1.ts
    )
  `).all();
}

// ── ID UNICO CRIPTOGRAFICO ────────────────────────────────────────────────────

function generarId(prefijo) {
  return `${prefijo}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
}

module.exports = {
  obtenerDb,
  encolarMensaje,
  encolarMedia,
  leerQueuePendiente,
  marcarEnviado,
  leerQueueEnviados,
  limpiarQueueViejos,
  escribirResponse,
  leerResponsesPendientes,
  marcarResponseProcesada,
  devolverResponseSinProcesar,
  crearSolicitudCfo,
  leerSolicitudesCfoPendientes,
  resolverSolicitudCfo,
  generarId,
  encolarEntregaWa,
  leerEntregasQueuePendiente,
  marcarEntregaEnviada,
  obtenerPausasActivasEntregas,
};

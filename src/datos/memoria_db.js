'use strict';
/**
 * memoria_db.js — Capa de acceso a SQLite para conversaciones y perfiles.
 * Usado por: index.js (escritura) y monitor/agente_monitor.js (lectura).
 *
 * WAL mode: permite lecturas concurrentes mientras el bot escribe.
 */

const Database = require('better-sqlite3');
const path     = require('path');

const DB_PATH = path.join(__dirname, '../../datos', 'conversaciones.db');

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('synchronous   = NORMAL');
db.pragma('busy_timeout  = 5000');   // esperar hasta 5s si otro proceso tiene lock

db.exec(`
    CREATE TABLE IF NOT EXISTS conversaciones (
        mem_key          TEXT    PRIMARY KEY,
        historial        TEXT    NOT NULL DEFAULT '',
        ultima_actividad INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS perfiles (
        mem_key              TEXT    PRIMARY KEY,
        perfil               TEXT    NOT NULL DEFAULT '',
        ultima_actualizacion INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS estados_pedido (
        telefono         TEXT    PRIMARY KEY,
        estado_json      TEXT    NOT NULL DEFAULT '{}',
        ultima_actividad INTEGER NOT NULL DEFAULT 0
    );
`);

// ── Prepared statements ────────────────────────────────────────────────────────
const stmtGetConv    = db.prepare('SELECT historial FROM conversaciones WHERE mem_key = ?');
const stmtGetAllConv = db.prepare('SELECT mem_key, historial, ultima_actividad FROM conversaciones');
const stmtUpsertConv = db.prepare(`
    INSERT INTO conversaciones(mem_key, historial, ultima_actividad)
    VALUES(?, ?, ?)
    ON CONFLICT(mem_key) DO UPDATE
        SET historial        = excluded.historial,
            ultima_actividad = excluded.ultima_actividad
`);
const stmtDeleteConv = db.prepare('DELETE FROM conversaciones WHERE mem_key = ?');
const stmtCountConv  = db.prepare('SELECT COUNT(*) AS n FROM conversaciones');
const stmtOldConvs   = db.prepare(
    'SELECT mem_key FROM conversaciones WHERE ultima_actividad < ? AND historial != \'\''
);

const stmtGetPerfil    = db.prepare('SELECT perfil FROM perfiles WHERE mem_key = ?');
const stmtUpsertPerfil = db.prepare(`
    INSERT INTO perfiles(mem_key, perfil, ultima_actualizacion)
    VALUES(?, ?, ?)
    ON CONFLICT(mem_key) DO UPDATE
        SET perfil               = excluded.perfil,
            ultima_actualizacion = excluded.ultima_actualizacion
`);

// ── API pública ────────────────────────────────────────────────────────────────

/** Devuelve el historial de texto del cliente, o '' si no existe */
function getConversacion(memKey) {
    const row = stmtGetConv.get(memKey);
    return row ? row.historial : '';
}

/** Sobreescribe el historial de un cliente */
function setConversacion(memKey, historial, ultimaActividad) {
    stmtUpsertConv.run(memKey, historial || '', ultimaActividad ?? Date.now());
}

/** Borra la fila completa del cliente */
function deleteConversacion(memKey) {
    stmtDeleteConv.run(memKey);
}

/** Devuelve todos los registros: [{ mem_key, historial, ultima_actividad }, ...] */
function getAllConversaciones() {
    return stmtGetAllConv.all();
}

/** Devuelve cuántos clientes hay en la tabla */
function countConversaciones() {
    return stmtCountConv.get().n;
}

/** Devuelve mem_keys inactivos desde hace más de `ms` milisegundos */
function getInactivosDesdeMake(ms) {
    const umbral = Date.now() - ms;
    return stmtOldConvs.all(umbral).map(r => r.mem_key);
}

/** Devuelve el perfil del cliente, o null si no existe */
function getPerfil(memKey) {
    const row = stmtGetPerfil.get(memKey);
    return row ? row.perfil : null;
}

/** Guarda o actualiza el perfil del cliente */
function setPerfil(memKey, perfil) {
    stmtUpsertPerfil.run(memKey, perfil || '', Date.now());
}

/** Carga todas las conversaciones como objeto { memKey: historial } (para compatibilidad) */
function cargarTodas() {
    const resultado = {};
    for (const row of stmtGetAllConv.all()) {
        resultado[row.mem_key] = row.historial;
    }
    return resultado;
}

// ── estados_pedido (prototipo modular) ────────────────────────────────────────
const stmtGetEstado    = db.prepare('SELECT estado_json, ultima_actividad FROM estados_pedido WHERE telefono = ?');
const stmtUpsertEstado = db.prepare(`
    INSERT INTO estados_pedido(telefono, estado_json, ultima_actividad)
    VALUES(?, ?, ?)
    ON CONFLICT(telefono) DO UPDATE
        SET estado_json      = excluded.estado_json,
            ultima_actividad = excluded.ultima_actividad
`);
const stmtDeleteEstado  = db.prepare('DELETE FROM estados_pedido WHERE telefono = ?');
const stmtOldEstados    = db.prepare('SELECT telefono FROM estados_pedido WHERE ultima_actividad < ?');

/** Devuelve { estado_json, ultima_actividad } o null si no existe */
function getEstadoPedido(telefono) {
    return stmtGetEstado.get(telefono) || null;
}

/** Guarda o sobreescribe el estado de un pedido */
function setEstadoPedido(telefono, estadoJson, ts) {
    stmtUpsertEstado.run(telefono, estadoJson, ts ?? Date.now());
}

/** Borra el estado de pedido de un cliente */
function deleteEstadoPedido(telefono) {
    stmtDeleteEstado.run(telefono);
}

/** Devuelve teléfonos con estados inactivos desde hace más de `cutoffMs` ms */
function getInactivosEstadoPedido(cutoffMs) {
    const umbral = Date.now() - cutoffMs;
    return stmtOldEstados.all(umbral).map(r => r.telefono);
}

/** Cierra la conexión limpiamente (llamar en shutdown si se quiere) */
function cerrar() {
    db.close();
}

module.exports = {
    DB_PATH,
    db,               // instancia raw (para migración y consultas personalizadas)
    getConversacion,
    setConversacion,
    deleteConversacion,
    getAllConversaciones,
    countConversaciones,
    getInactivosDesdeMake,
    getPerfil,
    setPerfil,
    cargarTodas,
    getEstadoPedido,
    setEstadoPedido,
    deleteEstadoPedido,
    getInactivosEstadoPedido,
    cerrar,
};

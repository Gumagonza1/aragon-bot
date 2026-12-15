'use strict';
/**
 * validaciones_transferencia_db.js — Las transferencias que el bot está
 * validando o validó con el CEP de Banxico (tabla `validaciones_transferencia`
 * en datos/conversaciones.db). Ver bot/validar_transferencia.js.
 *
 * Vive en la base para dos cosas: que un reinicio no deje un pedido sin ir a la
 * cocina (al arrancar se sueltan los que estaban esperando) y saber si una
 * clave de rastreo ya se usó en otro pedido (comprobante repetido).
 */

const VIGENCIA_ACTIVA_MS = 2 * 60 * 60 * 1000;

function crearValidacionesDb(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS validaciones_transferencia (
            id        INTEGER PRIMARY KEY AUTOINCREMENT,
            mem_key   TEXT    NOT NULL,
            chat_id   TEXT    NOT NULL,
            nombre    TEXT,
            receipts  TEXT    NOT NULL DEFAULT '[]',
            total     REAL,
            estado    TEXT    NOT NULL,
            clave     TEXT,
            motivo    TEXT,
            ts_inicio INTEGER NOT NULL,
            ts_fin    INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_validaciones_clave   ON validaciones_transferencia(clave);
        CREATE INDEX IF NOT EXISTS idx_validaciones_cliente ON validaciones_transferencia(mem_key, ts_inicio);
    `);

    const stmtCrear = db.prepare(`
        INSERT INTO validaciones_transferencia (mem_key, chat_id, nombre, receipts, total, estado, ts_inicio)
        VALUES (@memKey, @chatId, @nombre, @receipts, @total, 'validando', @ts)
    `);
    const stmtEstado = db.prepare(`
        UPDATE validaciones_transferencia SET estado = @estado, motivo = COALESCE(@motivo, motivo), ts_fin = @tsFin WHERE id = @id
    `);
    const stmtClave = db.prepare('UPDATE validaciones_transferencia SET clave = ? WHERE id = ?');
    const stmtClaveUsada = db.prepare(`
        SELECT id, receipts FROM validaciones_transferencia WHERE clave = ? AND id <> ? ORDER BY id LIMIT 1
    `);
    const stmtActiva = db.prepare(`
        SELECT estado FROM validaciones_transferencia
        WHERE mem_key = ? AND ts_inicio >= ?
        ORDER BY id DESC LIMIT 1
    `);
    const stmtPendientes = db.prepare(`SELECT * FROM validaciones_transferencia WHERE estado IN ('validando', 'sin_confirmar')`);

    const fila = (r) => r && { ...r, receipts: JSON.parse(r.receipts || '[]') };

    return {
        crear({ memKey, chatId, nombre, receipts, total, ts = Date.now() }) {
            return Number(stmtCrear.run({ memKey, chatId, nombre: nombre || null, receipts: JSON.stringify(receipts), total, ts }).lastInsertRowid);
        },
        estado(id, estado, { motivo = null, tsFin = null } = {}) {
            stmtEstado.run({ id, estado, motivo, tsFin });
        },
        anotarClave(id, clave) { stmtClave.run(clave, id); },
        /** La validación anterior con esa misma clave de rastreo, o null. */
        claveUsada(clave, idActual) { return fila(stmtClaveUsada.get(clave, idActual)) || null; },
        /** El estado de la última validación del cliente en las últimas 2 h, o null. */
        activa(memKey, ahora = Date.now()) { return stmtActiva.get(memKey, ahora - VIGENCIA_ACTIVA_MS)?.estado || null; },
        /** Las que se quedaron a medias (para el arranque). */
        pendientes() { return stmtPendientes.all().map(fila); },
    };
}

module.exports = { crearValidacionesDb };

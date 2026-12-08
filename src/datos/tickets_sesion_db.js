'use strict';
/**
 * tickets_sesion_db.js — Los tickets que el bot confirmó en la sesión de cada
 * cliente (tabla `tickets_sesion` en datos/conversaciones.db).
 *
 * Es la memoria del pedido adicional (bot/pedido_adicional.js): cuando el
 * cliente agrega productos a un pedido ya confirmado, el bot hace un segundo
 * ticket ligado al primero, y para eso necesita saber cuál fue el primero,
 * cuánto fue y cómo se paga. Vive en la base y no en memoria para que un
 * reinicio a media noche no lo olvide.
 *
 * Una cadena = el primer ticket de la sesión (`principal`) y sus adicionales.
 * Se olvida al abrir sesión nueva (más de 3 h sin hablar) y no se busca más
 * atrás de VIGENCIA_MS: son datos de un pedido en curso, no un historial.
 */

const VIGENCIA_MS = 6 * 60 * 60 * 1000;

function crearTicketsSesion(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS tickets_sesion (
            receipt    TEXT    PRIMARY KEY,
            mem_key    TEXT    NOT NULL,
            principal  TEXT    NOT NULL,
            total      INTEGER,
            metodo     TEXT,
            modalidad  TEXT,
            pagado     INTEGER NOT NULL DEFAULT 0,
            items      TEXT    NOT NULL DEFAULT '[]',
            ts         INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_tickets_sesion_cliente ON tickets_sesion(mem_key, ts);
    `);

    const stmtInsertar = db.prepare(`
        INSERT OR REPLACE INTO tickets_sesion (receipt, mem_key, principal, total, metodo, modalidad, items, ts)
        VALUES (@receipt, @memKey, @principal, @total, @metodo, @modalidad, @items, @ts)
    `);
    const stmtUltimo = db.prepare(`
        SELECT principal FROM tickets_sesion WHERE mem_key = ? AND ts >= ? ORDER BY ts DESC LIMIT 1
    `);
    const stmtCadena = db.prepare(`
        SELECT * FROM tickets_sesion WHERE mem_key = ? AND principal = ? ORDER BY ts, receipt
    `);
    const stmtPagado = db.prepare(`
        UPDATE tickets_sesion SET pagado = 1
         WHERE mem_key = ? AND metodo = 'transferencia' AND pagado = 0 AND ts >= ?
    `);
    const stmtOlvidar = db.prepare('DELETE FROM tickets_sesion WHERE mem_key = ?');
    const stmtPurgar  = db.prepare('DELETE FROM tickets_sesion WHERE ts < ?');

    /**
     * Anota un ticket recién creado en Loyverse.
     * @param {object} t
     * @param {string} t.principal  el primer ticket de la cadena (el mismo si es el primero)
     */
    function registrar({ memKey, receipt, principal, total, metodo, modalidad, items = [], ts = Date.now() }) {
        stmtPurgar.run(ts - VIGENCIA_MS);
        stmtInsertar.run({
            receipt: String(receipt), memKey: String(memKey),
            principal: String(principal || receipt),
            total: Number.isFinite(Number(total)) ? Math.round(Number(total)) : null,
            metodo: metodo || null, modalidad: modalidad || null,
            items: JSON.stringify(items), ts,
        });
    }

    /** La cadena vigente del cliente, del principal al último adicional; null si no hay. */
    function cadena(memKey, ahora = Date.now()) {
        const ultimo = stmtUltimo.get(String(memKey), ahora - VIGENCIA_MS);
        if (!ultimo) return null;
        return stmtCadena.all(String(memKey), ultimo.principal).map(t => ({
            receipt: t.receipt, principal: t.principal, total: t.total, metodo: t.metodo,
            modalidad: t.modalidad, pagado: !!t.pagado, items: JSON.parse(t.items || '[]'), ts: t.ts,
        }));
    }

    /** Llegó la captura: las transferencias pendientes del cliente quedan pagadas. */
    function marcarPagado(memKey, ahora = Date.now()) {
        return stmtPagado.run(String(memKey), ahora - VIGENCIA_MS).changes;
    }

    /** Sesión nueva: lo de antes ya no es un pedido en curso. */
    function olvidar(memKey) {
        return stmtOlvidar.run(String(memKey)).changes;
    }

    return { registrar, cadena, marcarPagado, olvidar };
}

module.exports = { crearTicketsSesion, VIGENCIA_MS };

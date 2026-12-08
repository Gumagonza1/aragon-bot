'use strict';
/**
 * ubicaciones_db.js — Lugares de entrega de cada cliente (tabla `ubicaciones`
 * en datos/conversaciones.db, junto a `conversaciones` y `perfiles`).
 *
 * Un renglón = un lugar. El cliente se reconoce por cualquiera de dos llaves:
 * - `mem_key`, la misma de `conversaciones` y `perfiles` (el LID o el teléfono
 *   con que llega el chat);
 * - `telefono`, siempre los 10 dígitos, sin +52: así lo captura el repartidor
 *   en la app de entregas.
 * Un pin que pone el repartidor llega solo con teléfono; uno del chat, solo con
 * mem_key hasta que el bot resuelve el teléfono. anotarTelefono() las une.
 *
 * Cada pin pasa por registrarPin(): si cae a menos de RADIO_MISMO_LUGAR_M de un
 * lugar que el cliente ya tenía, ese lugar se actualiza (las coordenadas del pin
 * nuevo, un pin más, la hora); si no, es un lugar nuevo. Así la casa no se
 * duplica por el error del GPS y un segundo domicilio sí se distingue. De aquí
 * sale el GPS para el repartidor (ver ubicacion_guardada.js).
 *
 * Al arrancar con la tabla vacía se llena con lo que el bot ya tenía anotado:
 * las coordenadas que el perfil copió en OBSERVACIONES y los pines del
 * historial ("GPS EXACTO … Coordenadas").
 */

const { extraerPuntos, mismoLugar } = require('../bot/ubicacion_guardada');
const { soloDigitos, esTelefonoPlausible } = require('../bot/lid_phone');

const DIGITOS_TELEFONO = 10;

/** Los 10 dígitos de un teléfono mexicano, o null si no parece teléfono (p. ej. un LID). */
function telefono10(valor) {
    const d = soloDigitos(valor);
    return esTelefonoPlausible(d) ? d.slice(-DIGITOS_TELEFONO) : null;
}

function crearUbicaciones(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS ubicaciones (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            mem_key     TEXT,
            telefono    TEXT,
            lat         REAL    NOT NULL,
            lon         REAL    NOT NULL,
            origen      TEXT    NOT NULL,
            pines       INTEGER NOT NULL DEFAULT 1,
            ts_primero  INTEGER NOT NULL,
            ts_ultimo   INTEGER NOT NULL,
            CHECK (mem_key IS NOT NULL OR telefono IS NOT NULL)
        );
        CREATE INDEX IF NOT EXISTS idx_ubicaciones_cliente  ON ubicaciones(mem_key);
        CREATE INDEX IF NOT EXISTS idx_ubicaciones_telefono ON ubicaciones(telefono);
    `);

    const stmtLugares  = db.prepare(`
        SELECT * FROM ubicaciones
         WHERE (@memKey IS NOT NULL AND mem_key = @memKey)
            OR (@telefono IS NOT NULL AND telefono = @telefono)
         ORDER BY ts_ultimo DESC, id DESC
    `);
    const stmtInsertar = db.prepare(`
        INSERT INTO ubicaciones (mem_key, telefono, lat, lon, origen, pines, ts_primero, ts_ultimo)
        VALUES (?, ?, ?, ?, ?, 1, ?, ?)
    `);
    const stmtRepetir  = db.prepare(`
        UPDATE ubicaciones
           SET lat = ?, lon = ?, origen = ?, pines = pines + 1, ts_ultimo = MAX(ts_ultimo, ?),
               mem_key = COALESCE(mem_key, ?), telefono = COALESCE(telefono, ?)
         WHERE id = ?
    `);
    const stmtLigarPorMemKey  = db.prepare('UPDATE ubicaciones SET telefono = ? WHERE mem_key = ? AND telefono IS NULL');
    const stmtLigarPorTel     = db.prepare('UPDATE ubicaciones SET mem_key = ? WHERE telefono = ? AND mem_key IS NULL');
    const stmtFusionar        = db.prepare(`
        UPDATE ubicaciones
           SET pines = pines + ?, ts_primero = MIN(ts_primero, ?),
               mem_key = COALESCE(mem_key, ?), telefono = COALESCE(telefono, ?)
         WHERE id = ?
    `);
    const stmtBorrar   = db.prepare('DELETE FROM ubicaciones WHERE id = ?');
    const stmtSinTel   = db.prepare('SELECT DISTINCT mem_key FROM ubicaciones WHERE telefono IS NULL AND mem_key IS NOT NULL');
    const stmtContar   = db.prepare('SELECT COUNT(*) AS n FROM ubicaciones');

    function llaves({ memKey = null, telefono = null } = {}) {
        return { memKey: memKey ? String(memKey) : null, telefono: telefono10(telefono) };
    }

    /** Lugares del cliente (por mem_key, teléfono o ambos), el más reciente primero. */
    function lugares(cliente) {
        const k = llaves(cliente);
        if (!k.memKey && !k.telefono) return [];
        return stmtLugares.all(k);
    }

    /**
     * Guarda un pin del cliente.
     * @param {{memKey?: string, telefono?: string}} cliente
     * @returns {{nuevo: boolean, lugares: number}}
     */
    const registrarPin = db.transaction((cliente, { lat, lon, origen, ts = Date.now() }) => {
        const k = llaves(cliente);
        const punto = { lat: Number(lat), lon: Number(lon) };
        if ((!k.memKey && !k.telefono) || !Number.isFinite(punto.lat) || !Number.isFinite(punto.lon)) {
            throw new Error(`ubicaciones: pin inválido para ${k.memKey || k.telefono || cliente?.telefono}`);
        }
        const existentes = stmtLugares.all(k);
        const igual = existentes.find(l => mismoLugar(l, punto));
        if (igual) {
            stmtRepetir.run(punto.lat, punto.lon, origen, ts, k.memKey, k.telefono, igual.id);
            return { nuevo: false, lugares: existentes.length };
        }
        stmtInsertar.run(k.memKey, k.telefono, punto.lat, punto.lon, origen, ts, ts);
        return { nuevo: true, lugares: existentes.length + 1 };
    });

    // Al unir las dos llaves pueden quedar dos renglones del mismo lugar (el pin
    // del chat y el del repartidor): se juntan en el más reciente.
    function fusionarDuplicados(k) {
        const filas = stmtLugares.all(k);
        const borradas = new Set();
        for (const base of filas) {
            if (borradas.has(base.id)) continue;
            for (const otra of filas) {
                if (otra.id === base.id || borradas.has(otra.id) || !mismoLugar(base, otra)) continue;
                stmtFusionar.run(otra.pines, otra.ts_primero, otra.mem_key, otra.telefono, base.id);
                stmtBorrar.run(otra.id);
                borradas.add(otra.id);
            }
        }
        return borradas.size;
    }

    /**
     * Liga el chat del cliente con su teléfono real: los renglones de uno
     * reciben la llave del otro.
     * @returns {number} renglones que cambiaron
     */
    const anotarTelefono = db.transaction((memKey, telefono) => {
        const k = llaves({ memKey, telefono });
        if (!k.memKey || !k.telefono) return 0;
        const cambios = stmtLigarPorMemKey.run(k.telefono, k.memKey).changes
            + stmtLigarPorTel.run(k.memKey, k.telefono).changes;
        if (cambios > 0) fusionarDuplicados(k);
        return cambios;
    });

    /** mem_keys con lugares pero sin teléfono todavía. */
    function memKeysSinTelefono() {
        return stmtSinTel.all().map(r => r.mem_key);
    }

    /**
     * Llena la tabla con lo que el bot ya tenía anotado. Solo corre con la tabla
     * vacía. El perfil va primero porque copia pines viejos; el historial trae
     * los pines en orden, así que el último en registrarse es el más nuevo.
     * Las conversaciones que llegan por teléfono (no por LID) quedan ligadas a él.
     * @returns {number} pines leídos
     */
    const poblarSiVacia = db.transaction(() => {
        if (stmtContar.get().n > 0) return 0;
        let pines = 0;
        const perfiles = db.prepare('SELECT mem_key, perfil, ultima_actualizacion FROM perfiles').all();
        for (const p of perfiles) {
            for (const punto of extraerPuntos(p.perfil)) {
                registrarPin({ memKey: p.mem_key, telefono: p.mem_key }, { ...punto, origen: 'perfil', ts: p.ultima_actualizacion || 0 });
                pines++;
            }
        }
        const conversaciones = db.prepare('SELECT mem_key, historial, ultima_actividad FROM conversaciones').all();
        for (const c of conversaciones) {
            for (const punto of extraerPuntos(c.historial)) {
                registrarPin({ memKey: c.mem_key, telefono: c.mem_key }, { ...punto, origen: 'historial', ts: c.ultima_actividad || 0 });
                pines++;
            }
        }
        return pines;
    });

    return { lugares, registrarPin, anotarTelefono, memKeysSinTelefono, poblarSiVacia };
}

module.exports = { crearUbicaciones, telefono10 };

'use strict';
/**
 * migrar_a_sqlite.js — Migración única de memoria_chat.json + clientes/*.txt → SQLite
 *
 * Uso:
 *   node utilidades/migrar_a_sqlite.js
 *
 * Es idempotente: puede ejecutarse varias veces sin duplicar datos (upsert).
 * Los archivos originales NO se borran (quedan como respaldo).
 */

const fs   = require('fs');
const path = require('path');

const RUTA_DATOS     = path.join(__dirname, '..', 'datos');
const RUTA_MEMORIA   = path.join(RUTA_DATOS, 'memoria_chat.json');
const RUTA_CLIENTES  = path.join(RUTA_DATOS, 'clientes');

const memDb = require('../datos/memoria_db');
const { db } = memDb;

let convMigradas   = 0;
let perfilesMigrados = 0;

// ── 1. Migrar conversaciones ──────────────────────────────────────────────────
if (fs.existsSync(RUTA_MEMORIA)) {
    let historial = {};
    try {
        historial = JSON.parse(fs.readFileSync(RUTA_MEMORIA, 'utf8'));
    } catch (e) {
        console.error('❌ No se pudo leer memoria_chat.json:', e.message);
        process.exit(1);
    }

    const upsertMuchas = db.transaction((entradas) => {
        for (const [memKey, conv] of entradas) {
            db.prepare(`
                INSERT INTO conversaciones(mem_key, historial, ultima_actividad)
                VALUES(?, ?, ?)
                ON CONFLICT(mem_key) DO UPDATE
                    SET historial        = excluded.historial,
                        ultima_actividad = excluded.ultima_actividad
            `).run(memKey, conv || '', Date.now());
            convMigradas++;
        }
    });

    upsertMuchas(Object.entries(historial));
    console.log(`✅ Conversaciones migradas: ${convMigradas}`);
} else {
    console.log('⚠️  memoria_chat.json no encontrado, se omite.');
}

// ── 2. Migrar perfiles ────────────────────────────────────────────────────────
if (fs.existsSync(RUTA_CLIENTES)) {
    const archivos = fs.readdirSync(RUTA_CLIENTES).filter(f => f.endsWith('.txt'));

    const upsertPerfiles = db.transaction((lista) => {
        for (const archivo of lista) {
            const memKey = path.basename(archivo, '.txt');
            const contenido = fs.readFileSync(path.join(RUTA_CLIENTES, archivo), 'utf8').trim();
            db.prepare(`
                INSERT INTO perfiles(mem_key, perfil, ultima_actualizacion)
                VALUES(?, ?, ?)
                ON CONFLICT(mem_key) DO UPDATE
                    SET perfil               = excluded.perfil,
                        ultima_actualizacion = excluded.ultima_actualizacion
            `).run(memKey, contenido, Date.now());
            perfilesMigrados++;
        }
    });

    upsertPerfiles(archivos);
    console.log(`✅ Perfiles migrados: ${perfilesMigrados}`);
} else {
    console.log('⚠️  Carpeta datos/clientes/ no encontrada, se omite.');
}

// ── 3. Verificación ───────────────────────────────────────────────────────────
const totalConv    = memDb.countConversaciones();
const totalPerfs   = db.prepare('SELECT COUNT(*) AS n FROM perfiles').get().n;
console.log(`\n📊 Estado final de la DB:`);
console.log(`   Conversaciones: ${totalConv}`);
console.log(`   Perfiles:       ${totalPerfs}`);
console.log(`\n📁 Archivos originales conservados como respaldo:`);
if (fs.existsSync(RUTA_MEMORIA)) console.log(`   ${RUTA_MEMORIA}`);
if (fs.existsSync(RUTA_CLIENTES)) console.log(`   ${RUTA_CLIENTES}/`);
console.log('\n✅ Migración completada. Puedes reiniciar el bot.');

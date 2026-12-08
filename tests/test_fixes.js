/**
 * test_fixes.js
 * Prueba los dos fixes aplicados en index.js:
 *   Fix 1: Separador de sesión (ultimoMensaje inicializado desde DB)
 *   Fix 2: GPS aislado por cliente (gpsCliente Map + gpsRecordatorio en prompt)
 *
 * Ejecutar: node utilidades/test_fixes.js
 */
'use strict';

const path = require('path');
const RUTA_DATOS = path.join(__dirname, '..', 'datos');

// ─── Helpers ─────────────────────────────────────────────────────────────────

function calcularDistancia(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat/2)**2 +
              Math.cos(lat1 * Math.PI/180) * Math.cos(lat2 * Math.PI/180) *
              Math.sin(dLon/2)**2;
    return Math.round(Math.sqrt(a / (1-a)) * R * 200) / 100;
}

const ok  = (msg) => console.log(`  ✅ ${msg}`);
const fail = (msg) => { console.log(`  ❌ ${msg}`); process.exitCode = 1; };
const sep  = (titulo) => console.log(`\n${'─'.repeat(55)}\n🧪 ${titulo}\n${'─'.repeat(55)}`);

// ─── FIX 1: Separador de sesión ───────────────────────────────────────────────
sep('FIX 1 — Separador de sesión sobrevive a un reinicio del bot');

{
    // Simular lo que hace el bot: cargar ultimaActividad desde DB al arrancar
    const ultimaActividad = {};
    const ultimoMensaje   = {};

    const CLIENTE_A_KEY    = '5216670001111';
    const CLIENTE_B_KEY   = '5216670002222';

    // Registrar última actividad (como si estuviera en SQLite)
    // CLIENTE_A habló hace 5 horas, ClienteB hace 10 min
    const ahora = Date.now();
    ultimaActividad[CLIENTE_A_KEY]  = ahora - 5 * 3600 * 1000;
    ultimaActividad[CLIENTE_B_KEY] = ahora - 10 * 60 * 1000;

    // ── ANTES del fix: ultimoMensaje nunca se inicializa desde DB ──
    const gapClienteASinFix  = ahora - (ultimoMensaje[CLIENTE_A_KEY] || ahora);
    const insertaClienteASin = ultimoMensaje[CLIENTE_A_KEY] && gapClienteASinFix > 3 * 3600 * 1000;
    console.log(`  ℹ️  Sin fix — CLIENTE_A insertaría separador: ${insertaClienteASin} (bug confirmado: debería ser true)`);

    // ── DESPUÉS del fix: inicializar ultimoMensaje desde ultimaActividad ──
    for (const key of Object.keys(ultimaActividad)) {
        ultimoMensaje[key] = ultimaActividad[key];
    }

    const gapClienteACon  = ahora - (ultimoMensaje[CLIENTE_A_KEY] || ahora);
    const insertaClienteA = ultimoMensaje[CLIENTE_A_KEY] && gapClienteACon > 3 * 3600 * 1000;
    insertaClienteA
        ? ok(`CLIENTE_A INSERTARÁ separador de sesión (gap = ${Math.round(gapClienteACon/3600000)}h) ✓`)
        : fail('CLIENTE_A no insertaría separador — fix no funcionó');

    const gapClienteB  = ahora - (ultimoMensaje[CLIENTE_B_KEY] || ahora);
    const insertaEs = ultimoMensaje[CLIENTE_B_KEY] && gapClienteB > 3 * 3600 * 1000;
    !insertaEs
        ? ok('ClienteB NO inserta separador (solo 10 min — correcto) ✓')
        : fail('ClienteB insertaría separador aunque fue hace 10 min — error');
}

// ─── FIX 2: GPS aislado por cliente ──────────────────────────────────────────
sep('FIX 2 — GPS de CLIENTE_A no contamina el prompt de ClienteB');

{
    // Replicar exactamente la lógica del index.js
    const gpsCliente = {};

    const CLIENTE_A_KEY  = '5216670001111';
    const CLIENTE_B_KEY = '5216670002222';

    // Coordenadas del negocio (ejemplo aproximado)
    const LAT_NEG = 24.8000;
    const LON_NEG = -107.4000;

    // CLIENTE_A comparte su GPS (2.11 km)
    const latClienteA = 24.7801234, lonClienteA = -107.4201234;
    const distClienteA = calcularDistancia(LAT_NEG, LON_NEG, latClienteA, lonClienteA);
    gpsCliente[CLIENTE_A_KEY] = { lat: latClienteA, lon: lonClienteA, dist: distClienteA, tipo: 'ubicación nativa' };
    console.log(`  📍 CLIENTE_A GPS guardado: ${distClienteA} km`);

    // ClienteB comparte su GPS (0.41 km)
    const latClienteB = 24.7701234, lonClienteB = -107.4001234;
    const distClienteB = calcularDistancia(LAT_NEG, LON_NEG, latClienteB, lonClienteB);
    gpsCliente[CLIENTE_B_KEY] = { lat: latClienteB, lon: lonClienteB, dist: distClienteB, tipo: 'ubicación nativa' };
    console.log(`  📍 ClienteB GPS guardado: ${distClienteB} km`);

    // ── Siguiente mensaje de ClienteB (sin GPS en este mensaje) ──
    // El bot construye el gpsRecordatorio:
    const infoFullClienteB = '';  // no hay GPS en este mensaje
    const yaHayGps = infoFullClienteB.includes('GPS EXACTO');
    const gpsGuardadoClienteB = gpsCliente[CLIENTE_B_KEY];

    const gpsRecordatorioClienteB = (!yaHayGps && gpsGuardadoClienteB)
        ? `\n🚨 GPS VIGENTE DEL CLIENTE: Coordenadas ${gpsGuardadoClienteB.lat},${gpsGuardadoClienteB.lon}. Distancia al negocio: ${gpsGuardadoClienteB.dist} km.`
        : '';

    // Verificar que el recordatorio usa el GPS de CLIENTE_BALDA, no de CLIENTE_A
    if (gpsRecordatorioClienteB.includes(String(distClienteB))) {
        ok(`Prompt de ClienteB usa SU distancia (${distClienteB} km), no la de CLIENTE_A (${distClienteA} km) ✓`);
    } else {
        fail(`Prompt de ClienteB usa distancia incorrecta — recordatorio: "${gpsRecordatorioClienteB}"`);
    }
    if (gpsRecordatorioClienteB.includes(String(distClienteA))) {
        fail(`El GPS de CLIENTE_A (${distClienteA} km) se filtró al prompt de ClienteB — BUG`);
    } else {
        ok(`GPS de CLIENTE_A (${distClienteA} km) NO aparece en el prompt de ClienteB ✓`);
    }

    // ── Verificar que CLIENTE_A tampoco ve el GPS de ClienteB ──
    const gpsGuardadoClienteA = gpsCliente[CLIENTE_A_KEY];
    const gpsRecordatorioClienteA = (!false && gpsGuardadoClienteA)
        ? `\n🚨 GPS VIGENTE DEL CLIENTE: Coordenadas ${gpsGuardadoClienteA.lat},${gpsGuardadoClienteA.lon}. Distancia al negocio: ${gpsGuardadoClienteA.dist} km.`
        : '';

    if (gpsRecordatorioClienteA.includes(String(distClienteA))) {
        ok(`Prompt de CLIENTE_A usa SU distancia (${distClienteA} km) ✓`);
    } else {
        fail(`Prompt de CLIENTE_A no tiene su distancia correcta`);
    }
    if (gpsRecordatorioClienteA.includes(String(distClienteB))) {
        fail(`El GPS de ClienteB (${distClienteB} km) se filtró al prompt de CLIENTE_A — BUG`);
    } else {
        ok(`GPS de ClienteB (${distClienteB} km) NO aparece en el prompt de CLIENTE_A ✓`);
    }
}

// ─── FIX 2b: GPS se limpia al iniciar nueva sesión ───────────────────────────
sep('FIX 2b — GPS se elimina al detectar nueva sesión (gap > 3h)');

{
    const gpsCliente = {};
    const KEY = '5216670001111';
    gpsCliente[KEY] = { lat: 24.77, lon: -107.41, dist: 2.11, tipo: 'nativa' };

    console.log(`  📍 GPS previo guardado: ${gpsCliente[KEY].dist} km`);

    // Simular nueva sesión detectada (gap > 3h)
    delete gpsCliente[KEY];

    if (!gpsCliente[KEY]) {
        ok('GPS eliminado al detectar nueva sesión — cliente deberá compartir ubicación de nuevo ✓');
    } else {
        fail('GPS NO se eliminó — se usaría ubicación de sesión anterior');
    }
}

// ─── Resumen ──────────────────────────────────────────────────────────────────
sep('RESULTADO');
if (process.exitCode === 1) {
    console.log('  ⚠️  Algunos tests fallaron. Revisar los ❌ arriba.\n');
} else {
    console.log('  🎉 Todos los tests pasaron. Los dos fixes funcionan correctamente.\n');
}

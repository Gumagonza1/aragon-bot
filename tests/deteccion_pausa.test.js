'use strict';

const test = require('node:test');
const assert = require('node:assert');
const {
    decidirFromMeNoReconocido,
    MAX_ANTIGUEDAD_FROMME_S,
    GRACIA_ECO_MS,
    WARMUP_POST_ARRANQUE_S,
} = require('../src/bot/deteccion_pausa');

const AHORA = 1_800_000_000_000;             // ms fijos para el test
const NOW_SEC = Math.floor(AHORA / 1000);
// Proceso arrancado hace mucho (fuera de warm-up) salvo que el test diga otra cosa.
const BOOT_VIEJO = NOW_SEC - 3600;

test('pausa: fromMe reciente, sin envío previo, proceso ya caliente → un humano escribió', () => {
    const d = decidirFromMeNoReconocido({
        ahoraMs: AHORA,
        msgTimestampSec: NOW_SEC - 2,
        botStartSec: BOOT_VIEJO,
        ultimoEnvioBotMs: 0,
    });
    assert.strictEqual(d, 'pausar');
});

test('replay histórico: timestamp más viejo que MAX_ANTIGUEDAD_FROMME_S', () => {
    const d = decidirFromMeNoReconocido({
        ahoraMs: AHORA,
        msgTimestampSec: NOW_SEC - (MAX_ANTIGUEDAD_FROMME_S + 5),
        botStartSec: BOOT_VIEJO,
        ultimoEnvioBotMs: 0,
    });
    assert.strictEqual(d, 'replay_historico');
});

test('en el límite exacto de antigüedad NO es replay (>, no >=)', () => {
    const d = decidirFromMeNoReconocido({
        ahoraMs: AHORA,
        msgTimestampSec: NOW_SEC - MAX_ANTIGUEDAD_FROMME_S,
        botStartSec: BOOT_VIEJO,
        ultimoEnvioBotMs: 0,
    });
    assert.strictEqual(d, 'pausar');
});

test('ventana de eco: el bot envió a este chat hace 1s → es su propio eco', () => {
    const d = decidirFromMeNoReconocido({
        ahoraMs: AHORA,
        msgTimestampSec: NOW_SEC,
        botStartSec: BOOT_VIEJO,
        ultimoEnvioBotMs: AHORA - 1000,
    });
    assert.strictEqual(d, 'ventana_eco');
});

test('ventana de eco: duplicado por reintento tras "Promise was collected" (~1.5s)', () => {
    const d = decidirFromMeNoReconocido({
        ahoraMs: AHORA,
        msgTimestampSec: NOW_SEC,
        botStartSec: BOOT_VIEJO,
        ultimoEnvioBotMs: AHORA - 1500,
    });
    assert.strictEqual(d, 'ventana_eco');
});

test('pasada la ventana de eco (envío hace 20s) sí pausa', () => {
    const d = decidirFromMeNoReconocido({
        ahoraMs: AHORA,
        msgTimestampSec: NOW_SEC,
        botStartSec: BOOT_VIEJO,
        ultimoEnvioBotMs: AHORA - 20000,
    });
    assert.strictEqual(d, 'pausar');
});

test('justo en el borde de la ventana de eco (== GRACIA_ECO_MS) ya NO protege', () => {
    const d = decidirFromMeNoReconocido({
        ahoraMs: AHORA,
        msgTimestampSec: NOW_SEC,
        botStartSec: BOOT_VIEJO,
        ultimoEnvioBotMs: AHORA - GRACIA_ECO_MS,
    });
    assert.strictEqual(d, 'pausar');
});

test('warm-up: proceso recién arrancado, fromMe no reconocido, sin envío previo', () => {
    const d = decidirFromMeNoReconocido({
        ahoraMs: AHORA,
        msgTimestampSec: NOW_SEC - 5,
        botStartSec: NOW_SEC - 10,   // arrancó hace 10s
        ultimoEnvioBotMs: 0,
    });
    assert.strictEqual(d, 'warmup');
});

test('warm-up: al borde (== WARMUP_POST_ARRANQUE_S) ya NO protege', () => {
    const d = decidirFromMeNoReconocido({
        ahoraMs: AHORA,
        msgTimestampSec: NOW_SEC - 5,
        botStartSec: NOW_SEC - WARMUP_POST_ARRANQUE_S,
        ultimoEnvioBotMs: 0,
    });
    assert.strictEqual(d, 'pausar');
});

test('replay histórico gana sobre warm-up cuando ambos aplican', () => {
    const d = decidirFromMeNoReconocido({
        ahoraMs: AHORA,
        msgTimestampSec: NOW_SEC - 300,      // viejo
        botStartSec: NOW_SEC - 20,           // recién arrancado
        ultimoEnvioBotMs: 0,
    });
    assert.strictEqual(d, 'replay_historico');
});

test('sin msgTimestamp: no se puede juzgar por antigüedad, cae a las otras reglas', () => {
    const pausa = decidirFromMeNoReconocido({
        ahoraMs: AHORA, msgTimestampSec: undefined, botStartSec: BOOT_VIEJO, ultimoEnvioBotMs: 0,
    });
    assert.strictEqual(pausa, 'pausar');
    const eco = decidirFromMeNoReconocido({
        ahoraMs: AHORA, msgTimestampSec: undefined, botStartSec: BOOT_VIEJO, ultimoEnvioBotMs: AHORA - 500,
    });
    assert.strictEqual(eco, 'ventana_eco');
});

test('un humano que toma el chat 30s después del último mensaje del bot → pausa', () => {
    const d = decidirFromMeNoReconocido({
        ahoraMs: AHORA,
        msgTimestampSec: NOW_SEC,
        botStartSec: BOOT_VIEJO,
        ultimoEnvioBotMs: AHORA - 30000,
    });
    assert.strictEqual(d, 'pausar');
});

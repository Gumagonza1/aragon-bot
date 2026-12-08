const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// El módulo lee y escribe su archivo al cargarse. Se le apunta a uno temporal
// ANTES de requerirlo para no tocar datos/token_usage.json de producción.
const ARCHIVO = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tokens-')), 'uso.json');

// Registro escrito por una versión anterior del tracker: no tiene `cached`.
// Es el caso que rompía la suma, así que la prueba arranca desde aquí.
const HOY = new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
fs.writeFileSync(ARCHIVO, JSON.stringify({
    [HOY]: { pro: { calls: 2, prompt: 1000, completion: 50, thoughts: 10 } },
}));

process.env.TOKEN_USAGE_FILE = ARCHIVO;
const tracker = require('../src/utilidades/token_tracker');

// Respuesta del SDK nuevo (@google/genai): usageMetadata en la raíz.
const respuesta = (over = {}) => ({
    usageMetadata: {
        promptTokenCount: 30000,
        cachedContentTokenCount: 28000,
        candidatesTokenCount: 120,
        thoughtsTokenCount: 900,
        ...over,
    },
});

test('cuenta los tokens que pegaron en caché', () => {
    tracker.registrar('flash', respuesta());
    assert.strictEqual(tracker.getStats().flash.cached, 28000);
});

test('promptTokenCount sigue siendo el total, no la parte sin caché', () => {
    // El SDK documenta que promptTokenCount YA incluye los tokens cacheados.
    // Si alguien "corrige" esto restando, el histórico deja de cuadrar.
    assert.strictEqual(tracker.getStats().flash.prompt, 30000);
});

test('promptSinCache es la entrada que se factura a tarifa completa', () => {
    // 30000 - 28000 del modelo flash, más 1000 - 0 del registro viejo de pro.
    assert.strictEqual(tracker.getStats().promptSinCache, 3000);
});

test('un registro viejo sin campo cached no produce NaN', () => {
    // La regresión que importa: sumar sobre undefined da NaN, NaN se serializa
    // como null y el histórico entero queda inservible.
    tracker.registrar('pro', respuesta({ promptTokenCount: 500, cachedContentTokenCount: 100 }));
    const pro = tracker.getStats().pro;
    assert.strictEqual(pro.cached, 100);
    assert.strictEqual(pro.prompt, 1500);
    assert.ok(Number.isFinite(pro.cached) && Number.isFinite(pro.prompt));
});

test('acumula varias llamadas del mismo modelo', () => {
    const antes = tracker.getStats().flash.calls;
    tracker.registrar('flash', respuesta());
    tracker.registrar('flash', respuesta());
    assert.strictEqual(tracker.getStats().flash.calls, antes + 2);
    assert.strictEqual(tracker.getStats().flash.cached, 28000 * 3);
});

test('una respuesta sin usageMetadata no cuenta ni rompe', () => {
    const antes = tracker.getStats().totalCalls;
    tracker.registrar('flash', {});
    tracker.registrar('flash', null);
    tracker.registrar('flash', undefined);
    assert.strictEqual(tracker.getStats().totalCalls, antes);
});

test('cuando Gemini no manda cachedContentTokenCount cuenta como 0', () => {
    // Pasa siempre que la petición no pega en caché: el campo viene ausente.
    const antes = tracker.getStats().flash.cached;
    tracker.registrar('flash', { usageMetadata: { promptTokenCount: 700, candidatesTokenCount: 5 } });
    assert.strictEqual(tracker.getStats().flash.cached, antes);
});

test('lee también el formato del SDK legacy', () => {
    // @google/generative-ai devuelve usageMetadata dentro de response.
    const antes = tracker.getStats().pro.cached;
    tracker.registrar('pro', { response: { usageMetadata: { promptTokenCount: 10, cachedContentTokenCount: 4 } } });
    assert.strictEqual(tracker.getStats().pro.cached, antes + 4);
});

test('un día sin datos devuelve ceros, no undefined', () => {
    const s = tracker.getStats('2001-01-01');
    assert.strictEqual(s.cached, 0);
    assert.strictEqual(s.promptSinCache, 0);
    assert.strictEqual(s.pro.calls, 0);
});

test('getStats devuelve copias: mutarlas no ensucia el histórico', () => {
    const s = tracker.getStats();
    const cachedReal = s.flash.cached;
    s.flash.cached = 999999;
    assert.strictEqual(tracker.getStats().flash.cached, cachedReal);
});

test('el historial mantiene la forma completa en todos los días', () => {
    for (const dia of tracker.getHistorial(7)) {
        for (const modelo of ['pro', 'flash']) {
            for (const campo of ['calls', 'prompt', 'cached', 'completion', 'thoughts']) {
                assert.strictEqual(typeof dia[modelo][campo], 'number', `${dia.fecha}.${modelo}.${campo}`);
            }
        }
    }
});

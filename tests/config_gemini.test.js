'use strict';

// Google avisó (oct-2026) que en los modelos que vienen `thinkingBudget`,
// `temperature`, `topP` y `topK` responden error. Estas pruebas fijan que el bot
// solo mande `thinkingLevel`, y solo a los modelos que lo aceptan.
//
// Correr: node --test tests/config_gemini.test.js

const test = require('node:test');
const assert = require('node:assert');
const {
    admiteThinkingLevel,
    thinkingConfigPara,
    NIVEL_RAZONAMIENTO,
} = require('../src/utilidades/config_gemini');

const DADOS_DE_BAJA = ['thinkingBudget', 'temperature', 'topP', 'topK'];

test('los modelos 3.x que usa el bot aceptan thinkingLevel', () => {
    for (const m of ['gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-3.6-flash', 'gemini-3.1-flash-lite', 'gemini-3-pro-preview']) {
        assert.equal(admiteThinkingLevel(m), true, m);
    }
});

test('los modelos que vengan (4.x en adelante) también lo reciben', () => {
    assert.equal(admiteThinkingLevel('gemini-4-flash'), true);
    assert.equal(admiteThinkingLevel('gemini-4.1-pro'), true);
    assert.equal(admiteThinkingLevel('gemini-10.0-flash'), true);
});

test('el 2.5 no lo acepta: mandárselo da 400', () => {
    for (const m of ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite']) {
        assert.equal(admiteThinkingLevel(m), false, m);
    }
});

test('alias y nombres raros no se adivinan: no reciben nada', () => {
    for (const m of ['gemini-flash-latest', 'gemini-omni-1.1-flash', 'gemini-30x', '', undefined, null]) {
        assert.equal(admiteThinkingLevel(m), false, String(m));
    }
});

test('un 3.x recibe solo thinkingLevel con el nivel por omisión', () => {
    assert.deepEqual(thinkingConfigPara('gemini-3.5-flash'), { thinkingLevel: NIVEL_RAZONAMIENTO });
    assert.equal(NIVEL_RAZONAMIENTO, 'low');
});

test('un Gemini 4 (los respaldos desde nov-2026) también recibe thinkingLevel', () => {
    assert.deepEqual(thinkingConfigPara('gemini-4-hydrogen'), { thinkingLevel: NIVEL_RAZONAMIENTO });
});

test('se puede pedir otro nivel', () => {
    assert.deepEqual(thinkingConfigPara('gemini-3.8-flash', 'minimal'), { thinkingLevel: 'minimal' });
});

test('un 2.5 no recibe thinkingConfig (ni thinkingBudget)', () => {
    assert.equal(thinkingConfigPara('gemini-2.5-pro'), undefined);
});

test('ningún código del bot vuelve a mandar parámetros dados de baja', () => {
    const fs = require('fs');
    const path = require('path');
    const raiz = path.join(__dirname, '..', 'src');
    const archivos = [];
    (function recorrer(dir) {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const ruta = path.join(dir, e.name);
            if (e.isDirectory()) recorrer(ruta);
            else if (e.name.endsWith('.js')) archivos.push(ruta);
        }
    })(raiz);

    const hallazgos = [];
    for (const archivo of archivos) {
        fs.readFileSync(archivo, 'utf8').split('\n').forEach((linea, i) => {
            const codigo = linea.replace(/\/\/.*$/, '');
            for (const p of DADOS_DE_BAJA) {
                if (new RegExp(`\\b${p}\\s*:`).test(codigo)) hallazgos.push(`${path.relative(raiz, archivo)}:${i + 1} ${p}`);
            }
        });
    }
    assert.deepEqual(hallazgos, []);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert');
const falla = require('../src/bot/falla_ia');

test('timeout sin respuesta: pausa, como antes', () => {
    const d = falla.decidir({ mensajeError: 'Timeout IA (60s)', respondido: false });
    assert.deepStrictEqual(d, { pausar: true, esTimeout: true, motivo: 'timeout IA' });
});

test('error que no es timeout, sin respuesta: también pausa (26-nov 21:05)', () => {
    const d = falla.decidir({ mensajeError: 'got status: 500 INTERNAL', respondido: false });
    assert.strictEqual(d.pausar, true);
    assert.strictEqual(d.esTimeout, false);
    assert.strictEqual(d.motivo, 'error de la IA');
});

test('error después de contestarle: no pausa, solo avisa', () => {
    const d = falla.decidir({ mensajeError: 'ECONNRESET tacos-api', respondido: true });
    assert.strictEqual(d.pausar, false);
    assert.match(falla.aviso({ ...d, nombre: 'Ana', chatId: 'x@lid', mensajeError: 'ECONNRESET tacos-api' }),
        /después de contestarle; el chat sigue activo/);
});

test('sin datos no truena', () => {
    assert.deepStrictEqual(falla.decidir(), { pausar: true, esTimeout: false, motivo: 'error de la IA' });
});

test('aviso de timeout: el mismo de siempre, con el resumen', () => {
    const a = falla.aviso({ pausar: true, esTimeout: true, nombre: 'Ana', chatId: 'x', resumen: 'RESUMEN' });
    assert.strictEqual(a, '⏱️ *TIMEOUT → AYUDA* 👤 Ana (chat pausado; al cliente no se le dijo nada)\nRESUMEN');
});

test('aviso de error: lleva el mensaje del cliente recortado y el error', () => {
    const a = falla.aviso({ pausar: true, esTimeout: false, nombre: 'Ana', chatId: 'x',
        textoCliente: 'x'.repeat(300), mensajeError: 'boom' });
    assert.match(a, /^💥 \*ERROR DE LA IA → AYUDA\* 👤 Ana \(chat pausado/);
    assert.match(a, /Mensaje del cliente: "x{200}"\n/);
    assert.match(a, /Error: boom/);
});

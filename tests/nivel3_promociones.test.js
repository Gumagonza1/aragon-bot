'use strict';

// 🧪 PRUEBAS DEL DISEÑO DE PROMOCIÓN (src/utilidades/nivel3_promociones.js)
//
//  1. promoPorReglas: respaldo determinista si Gemini falla o no está.
//  2. normalizarPromo: sanea lo que devuelve el modelo (tipo fuera de enum,
//     valor > 20%, sin mensaje).
//  3. disenarPromocion: cadena principal → estable → (afuera) reglas.
//
// No toca red real ni Gemini: la llamada al modelo se inyecta.
//
// Correr: node --test tests/nivel3_promociones.test.js

const test   = require('node:test');
const assert = require('node:assert');

// Fijar la cadena de modelos ANTES de requerir el módulo (se lee al cargar).
process.env.GEMINI_MODEL              = 'modelo-principal';
process.env.GEMINI_MODEL_FALLBACK_503 = 'modelo-estable';

const {
    promoPorReglas,
    normalizarPromo,
    disenarPromocion,
    sinEmojis,
    sinRazonar,
    MODELO_PRINCIPAL,
    MODELO_FALLBACK,
} = require('../src/utilidades/nivel3_promociones');

// ── promoPorReglas ─────────────────────────────────────────────────────────

test('promoPorReglas: perdido con ticket alto → descuento_20; nunca pasa de 20%', () => {
    const p = promoPorReglas({ estado: 'perdido', ticket_promedio: 500, pedidos: 3, domicilio: 3, recoger: 0, top_productos: [['Combo del mes', 3]] });
    assert.equal(p.tipo, 'descuento_20');
    assert.ok(p.valor_porcentaje <= 20);
    assert.ok(p.mensaje_wa.length <= 200);
});

test('promoPorReglas: perdido a domicilio con ticket normal → envío gratis', () => {
    const p = promoPorReglas({ estado: 'perdido', ticket_promedio: 200, pedidos: 2, domicilio: 4, recoger: 0, top_productos: [] });
    assert.equal(p.tipo, 'envio_gratis');
});

test('promoPorReglas: inactivo frecuente → bebida de regalo', () => {
    const p = promoPorReglas({ estado: 'inactivo', ticket_promedio: 250, pedidos: 6, domicilio: 2, recoger: 4, top_productos: [] });
    assert.equal(p.tipo, 'bebida_regalo');
});

// ── normalizarPromo ────────────────────────────────────────────────────────

test('normalizarPromo: tipo fuera del enum → se mapea al descuento por el número', () => {
    assert.equal(normalizarPromo({ tipo: 'descuento', valor_porcentaje: 15, mensaje_wa: 'hola' }).tipo, 'descuento_15');
    assert.equal(normalizarPromo({ tipo: 'Descuento 20%', valor_porcentaje: 20, mensaje_wa: 'hola' }).tipo, 'descuento_20');
    assert.equal(normalizarPromo({ tipo: 'algo raro', valor_porcentaje: 0, mensaje_wa: 'hola' }).tipo, 'descuento_10');
    assert.equal(normalizarPromo({ tipo: 'envio', valor_porcentaje: 0, mensaje_wa: 'hola' }).tipo, 'envio_gratis');
});

test('normalizarPromo: nunca deja pasar de 20% y recorta el mensaje', () => {
    const p = normalizarPromo({ tipo: 'descuento_20', valor_porcentaje: 50, mensaje_wa: 'x'.repeat(400) });
    assert.equal(p.valor_porcentaje, 20);
    assert.ok(p.mensaje_wa.length <= 240);
});

test('normalizarPromo: sin mensaje_wa → lanza (para que caiga al fallback)', () => {
    assert.throws(() => normalizarPromo({ tipo: 'descuento_10', valor_porcentaje: 10 }), /mensaje_wa/);
});

test('sinEmojis: quita emojis pero deja el texto y los acentos', () => {
    assert.equal(sinEmojis('¡Envío GRATIS! 🌮🔥'), '¡Envío GRATIS!');
});

// ── sinRazonar: apaga el thinking con el parámetro correcto por generación ──

test('sinRazonar: Gemini 3.x usa thinkingLevel; 2.5 no recibe nada (thinkingBudget se dio de baja)', () => {
    assert.deepEqual(sinRazonar('gemini-3.6-flash'), { thinkingLevel: 'low' });
    assert.deepEqual(sinRazonar('gemini-3.1-flash-lite'), { thinkingLevel: 'low' });
    assert.equal(sinRazonar('gemini-2.5-flash'), undefined);
    assert.equal(sinRazonar('gemini-flash-latest'), undefined);
});

// ── disenarPromocion: cadena principal → estable → (afuera) reglas ──────────

const CLI = { estado: 'inactivo', dias_sin_pedir: 20, pedidos: 3, total_gastado: 900, ticket_promedio: 300, domicilio: 2, recoger: 1, top_productos: [['Taco de asada', 5]] };
const OK  = { tipo: 'descuento_10', valor_porcentaje: 10, mensaje_wa: 'ok' };

test('disenarPromocion: si el principal responde, no toca el estable', async () => {
    const llamados = [];
    const invocar = async (modelo) => { llamados.push(modelo); return OK; };
    const p = await disenarPromocion(CLI, {}, 'key', () => {}, invocar);
    assert.deepEqual(llamados, [MODELO_PRINCIPAL]);
    assert.equal(p.tipo, 'descuento_10');
});

test('disenarPromocion: si el principal falla, reintenta con el estable', async () => {
    const llamados = [];
    const invocar = async (modelo) => {
        llamados.push(modelo);
        if (modelo === MODELO_PRINCIPAL) throw new Error('timeout');
        return OK;
    };
    const p = await disenarPromocion(CLI, {}, 'key', () => {}, invocar);
    assert.deepEqual(llamados, [MODELO_PRINCIPAL, MODELO_FALLBACK]);
    assert.equal(p.tipo, 'descuento_10');
});

test('disenarPromocion: si los dos modelos fallan, propaga el error (→ reglas afuera)', async () => {
    const invocar = async () => { throw new Error('503'); };
    await assert.rejects(() => disenarPromocion(CLI, {}, 'key', () => {}, invocar), /503/);
});

test('la cadena de modelos quedó configurada distinta (principal != estable)', () => {
    assert.notEqual(MODELO_PRINCIPAL, MODELO_FALLBACK);
});

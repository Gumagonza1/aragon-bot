'use strict';

const test = require('node:test');
const assert = require('node:assert');
const {
    crearLlamadaConRespaldos,
    siguientesModelos,
    esFallaPasajera,
    TIMEOUT_PRINCIPAL_MS,
    TIMEOUT_RESPALDO_MS,
    TIMEOUT_TERCERO_MS,
    TIMEOUT_LISTA_MS,
    siguientesEnLista,
    leerListaModelos,
} = require('../src/bot/cadena_modelos');

const MODELOS = { principal: 'gemini-3.8-flash', respaldo: 'gemini-2.5-pro', respaldo503: 'gemini-3.5-flash' };

// Esperas cortas para que los cuelgues no tarden segundos reales.
const RAPIDO = [40, 40, 20];

function error503() {
    const e = new Error('This model is currently experiencing high demand');
    e.status = 503;
    return e;
}
const cuelgue = () => new Promise(() => {});

/**
 * Un Gemini de mentira: cada modelo responde según su guion, una entrada por llamada
 * ('ok', '503', 'cuelga' o un Error). Guarda a quién se le preguntó.
 */
function geminiFalso(guiones) {
    const llamadas = [];
    const vueltas = {};
    const llamarModelo = async (contenido, modelo) => {
        llamadas.push(modelo);
        const guion = guiones[modelo] || ['ok'];
        const i = vueltas[modelo] = (vueltas[modelo] ?? -1) + 1;
        const paso = guion[Math.min(i, guion.length - 1)];
        if (paso === 'ok') return { modelo };
        if (paso === '503') throw error503();
        if (paso === 'cuelga') return cuelgue();
        throw paso;
    };
    return { llamarModelo, llamadas };
}

function armar(guiones, fijos = new Map()) {
    const gemini = geminiFalso(guiones);
    const logs = [];
    const llamar = crearLlamadaConRespaldos({
        ...MODELOS,
        llamarModelo: gemini.llamarModelo,
        fijos,
        timeoutsMs: RAPIDO,
        log: (m) => logs.push(m),
    });
    return { llamar, llamadas: gemini.llamadas, fijos, logs };
}

test('los tiempos de espera: 30 s el principal, 60 s el respaldo y 30 s el tercero', () => {
    assert.strictEqual(TIMEOUT_PRINCIPAL_MS, 30000);
    assert.strictEqual(TIMEOUT_RESPALDO_MS, 60000);
    assert.strictEqual(TIMEOUT_TERCERO_MS, 30000);
});

test('si el principal contesta, no se toca ningún respaldo ni se fija la conversación', async () => {
    const { llamar, llamadas, fijos } = armar({});
    const r = await llamar('hola', 'cliente1');
    assert.strictEqual(r.modelo, MODELOS.principal);
    assert.deepStrictEqual(llamadas, [MODELOS.principal]);
    assert.strictEqual(fijos.size, 0);
});

test('503 del principal → el respaldo de 503, y la conversación queda fija en él', async () => {
    const { llamar, llamadas, fijos, logs } = armar({ [MODELOS.principal]: ['503'] });
    const r = await llamar('hola', 'cliente1');
    assert.strictEqual(r.modelo, MODELOS.respaldo503);
    assert.deepStrictEqual(llamadas, [MODELOS.principal, MODELOS.respaldo503]);
    assert.strictEqual(fijos.get('cliente1'), MODELOS.respaldo503);
    assert.ok(logs.some((l) => l.includes('503 (modelo sobrecargado) → fallback a gemini-3.5-flash')));
});

test('timeout del principal → el respaldo de timeout', async () => {
    const { llamar, llamadas } = armar({ [MODELOS.principal]: ['cuelga'] });
    const r = await llamar('hola', 'cliente1');
    assert.strictEqual(r.modelo, MODELOS.respaldo);
    assert.deepStrictEqual(llamadas, [MODELOS.principal, MODELOS.respaldo]);
});

test('si el primer respaldo también falla, el tercer modelo tiene su oportunidad', async () => {
    const { llamar, llamadas, fijos } = armar({
        [MODELOS.principal]: ['503'],
        [MODELOS.respaldo503]: ['503'],
    });
    const r = await llamar('hola', 'cliente1');
    assert.strictEqual(r.modelo, MODELOS.respaldo);
    assert.deepStrictEqual(llamadas, [MODELOS.principal, MODELOS.respaldo503, MODELOS.respaldo]);
    assert.strictEqual(fijos.get('cliente1'), MODELOS.respaldo);
});

test('el caso del 1-oct: fija en 2.5-pro, se tarda de más y ya no escala: contesta otro', async () => {
    // Antes, un solo timeout del modelo fijo pausaba al cliente con un humano.
    const fijos = new Map([['cliente1', MODELOS.respaldo]]);
    const { llamar, llamadas } = armar({ [MODELOS.respaldo]: ['cuelga'] }, fijos);
    const r = await llamar('¿quieres bebida?', 'cliente1');
    assert.strictEqual(r.modelo, MODELOS.respaldo503);
    assert.deepStrictEqual(llamadas, [MODELOS.respaldo, MODELOS.respaldo503]);
    assert.strictEqual(fijos.get('cliente1'), MODELOS.respaldo503);
});

test('una conversación fija no vuelve a esperar al principal mientras su modelo conteste', async () => {
    const fijos = new Map([['cliente1', MODELOS.respaldo503]]);
    const { llamar, llamadas } = armar({ [MODELOS.principal]: ['503'] }, fijos);
    await llamar('uno', 'cliente1');
    await llamar('dos', 'cliente1');
    assert.deepStrictEqual(llamadas, [MODELOS.respaldo503, MODELOS.respaldo503]);
});

test('si los dos respaldos fallan con la conversación fija, el principal es el tercero y la desfija', async () => {
    const fijos = new Map([['cliente1', MODELOS.respaldo503]]);
    const { llamar, llamadas } = armar({ [MODELOS.respaldo503]: ['503'], [MODELOS.respaldo]: ['cuelga'] }, fijos);
    const r = await llamar('hola', 'cliente1');
    assert.strictEqual(r.modelo, MODELOS.principal);
    assert.deepStrictEqual(llamadas, [MODELOS.respaldo503, MODELOS.respaldo, MODELOS.principal]);
    assert.strictEqual(fijos.has('cliente1'), false);
});

test('si los tres fallan, sale el último error: un timeout escala a humano como antes', async () => {
    const { llamar, llamadas } = armar({
        [MODELOS.principal]: ['503'],
        [MODELOS.respaldo503]: ['503'],
        [MODELOS.respaldo]: ['cuelga'],
    });
    await assert.rejects(llamar('hola', 'cliente1'), /Timeout: gemini-2\.5-pro tardó más de/);
    assert.strictEqual(llamadas.length, 3);
});

test('nunca pasa de tres intentos ni repite un modelo', async () => {
    const { llamar, llamadas } = armar({
        [MODELOS.principal]: ['cuelga'],
        [MODELOS.respaldo]: ['cuelga'],
        [MODELOS.respaldo503]: ['cuelga'],
    });
    await assert.rejects(llamar('hola', 'cliente1'), /Timeout:/);
    assert.deepStrictEqual(llamadas, [MODELOS.principal, MODELOS.respaldo, MODELOS.respaldo503]);
});

test('un error que no es 503 ni timeout no prueba otro modelo', async () => {
    const malo = new Error('400 INVALID_ARGUMENT');
    malo.status = 400;
    const { llamar, llamadas } = armar({ [MODELOS.principal]: [malo] });
    await assert.rejects(llamar('hola', 'cliente1'), /INVALID_ARGUMENT/);
    assert.deepStrictEqual(llamadas, [MODELOS.principal]);
});

test('sin memKey responde igual pero no fija nada', async () => {
    const { llamar, fijos } = armar({ [MODELOS.principal]: ['503'] });
    const r = await llamar('hola');
    assert.strictEqual(r.modelo, MODELOS.respaldo503);
    assert.strictEqual(fijos.size, 0);
});

test('con los dos respaldos iguales quedan dos modelos, sin repetir', () => {
    const iguales = { principal: 'p', respaldo: 'r', respaldo503: 'r' };
    assert.deepStrictEqual(siguientesModelos('p', error503(), iguales), ['r']);
    assert.deepStrictEqual(siguientesModelos('r', new Error('Timeout: r'), iguales), ['p']);
});

test('con los dos respaldos iguales: dos intentos y escala, sin preguntarle dos veces al respaldo', async () => {
    const iguales = { principal: 'gemini-3.8-flash', respaldo: 'gemini-4-hydrogen', respaldo503: 'gemini-4-hydrogen' };
    const crear = (guiones) => {
        const gemini = geminiFalso(guiones);
        const fijos = new Map();
        const llamar = crearLlamadaConRespaldos({
            ...iguales, llamarModelo: gemini.llamarModelo, fijos, timeoutsMs: RAPIDO, log: () => {},
        });
        return { llamar, llamadas: gemini.llamadas, fijos };
    };

    const bien = crear({ 'gemini-3.8-flash': ['503'] });
    assert.deepStrictEqual(await bien.llamar('hola', 'k'), { modelo: 'gemini-4-hydrogen' });
    assert.strictEqual(bien.fijos.get('k'), 'gemini-4-hydrogen');

    const mal = crear({ 'gemini-3.8-flash': ['503'], 'gemini-4-hydrogen': ['cuelga'] });
    await assert.rejects(mal.llamar('hola', 'k'), /^Error: Timeout: gemini-4-hydrogen/);
    assert.deepStrictEqual(mal.llamadas, ['gemini-3.8-flash', 'gemini-4-hydrogen']);
});

test('siguientesModelos: el orden depende de la falla', () => {
    assert.deepStrictEqual(siguientesModelos(MODELOS.principal, error503(), MODELOS), [
        MODELOS.respaldo503,
        MODELOS.respaldo,
    ]);
    assert.deepStrictEqual(siguientesModelos(MODELOS.principal, new Error('Timeout: x'), MODELOS), [
        MODELOS.respaldo,
        MODELOS.respaldo503,
    ]);
});

test('esFallaPasajera: solo timeouts y 503', () => {
    assert.strictEqual(esFallaPasajera(error503()), true);
    assert.strictEqual(esFallaPasajera(new Error('Timeout: gemini tardó')), true);
    assert.strictEqual(esFallaPasajera(Object.assign(new Error('x'), { status: 429 })), false);
    assert.strictEqual(esFallaPasajera(null), false);
});

test('con las esperas de verdad: el principal suelta a los 30 s y los respaldos esperan completo', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const gemini = geminiFalso({ [MODELOS.principal]: ['cuelga'], [MODELOS.respaldo]: ['cuelga'], [MODELOS.respaldo503]: ['cuelga'] });
    const logs = [];
    const llamar = crearLlamadaConRespaldos({ ...MODELOS, llamarModelo: gemini.llamarModelo, log: (m) => logs.push(m) });
    let error = null;
    const p = llamar('hola', 'cliente1').catch((e) => { error = e; });
    const avanzar = async (ms) => {
        t.mock.timers.tick(ms);
        for (let i = 0; i < 5; i++) await Promise.resolve();
    };

    await avanzar(29999);
    assert.deepStrictEqual(gemini.llamadas, [MODELOS.principal]);
    await avanzar(1);
    assert.deepStrictEqual(gemini.llamadas, [MODELOS.principal, MODELOS.respaldo]);
    assert.match(logs[0], /timeout → fallback a gemini-2\.5-pro \(60s\)/);

    await avanzar(59999);
    assert.deepStrictEqual(gemini.llamadas, [MODELOS.principal, MODELOS.respaldo]);
    await avanzar(1);
    assert.deepStrictEqual(gemini.llamadas, [MODELOS.principal, MODELOS.respaldo, MODELOS.respaldo503]);
    assert.match(logs[1], /fallback a gemini-3\.5-flash \(30s\)/);

    await avanzar(29999);
    assert.strictEqual(error, null);
    await avanzar(1);
    await p;
    assert.match(String(error && error.message), /^Timeout: gemini-3\.5-flash/);
});

// ─── Lista de respaldos (7-dic-2026): 3.8-flash → 3.1-flash-lite → hydrogen → carbon ───

const P = 'gemini-3.8-flash';
const LISTA = ['gemini-3.1-flash-lite', 'gemini-4-hydrogen', 'gemini-4-carbon'];
const [LITE, HYDROGEN, CARBON] = LISTA;

function armarLista(guiones, { fijos = new Map(), respaldos = LISTA, timeoutsMs = [40, 40, 40, 40] } = {}) {
    const gemini = geminiFalso(guiones);
    const logs = [];
    const llamar = crearLlamadaConRespaldos({
        principal: P,
        respaldo: 'viejo-timeout',
        respaldo503: 'viejo-503',
        respaldos,
        llamarModelo: gemini.llamarModelo,
        fijos,
        timeoutsMs,
        log: (m) => logs.push(m),
    });
    return { llamar, llamadas: gemini.llamadas, fijos, logs };
}

test('leerListaModelos: separa por coma, quita espacios y vacíos', () => {
    assert.deepStrictEqual(leerListaModelos(' gemini-3.1-flash-lite , gemini-4-hydrogen,,gemini-4-carbon '), LISTA);
    assert.deepStrictEqual(leerListaModelos(''), []);
    assert.deepStrictEqual(leerListaModelos(undefined), []);
});

test('con lista: 503 del principal → el primero de la lista, y la conversación queda fija en él', async () => {
    const { llamar, llamadas, fijos, logs } = armarLista({ [P]: ['503'] });
    assert.deepStrictEqual(await llamar('hola', 'k'), { modelo: LITE });
    assert.deepStrictEqual(llamadas, [P, LITE]);
    assert.strictEqual(fijos.get('k'), LITE);
    assert.ok(logs.some((l) => l.includes(`503 (modelo sobrecargado) → fallback a ${LITE}`)));
});

test('con lista: un timeout del principal también va al primero de la lista (el orden no depende de la falla)', async () => {
    const { llamar, llamadas } = armarLista({ [P]: ['cuelga'] });
    assert.deepStrictEqual(await llamar('hola', 'k'), { modelo: LITE });
    assert.deepStrictEqual(llamadas, [P, LITE]);
});

test('con lista: si fallan los baratos, entran hydrogen y luego carbon, en ese orden', async () => {
    const { llamar, llamadas, fijos } = armarLista({ [P]: ['503'], [LITE]: ['503'], [HYDROGEN]: ['cuelga'] });
    assert.deepStrictEqual(await llamar('hola', 'k'), { modelo: CARBON });
    assert.deepStrictEqual(llamadas, [P, LITE, HYDROGEN, CARBON]);
    assert.strictEqual(fijos.get('k'), CARBON);
});

test('con lista: si los cuatro fallan sale el último error, cuatro intentos sin repetir', async () => {
    const { llamar, llamadas } = armarLista({ [P]: ['cuelga'], [LITE]: ['503'], [HYDROGEN]: ['503'], [CARBON]: ['cuelga'] });
    await assert.rejects(llamar('hola', 'k'), /^Error: Timeout: gemini-4-carbon/);
    assert.deepStrictEqual(llamadas, [P, LITE, HYDROGEN, CARBON]);
});

test('con lista y conversación fija en lite: si lite falla siguen los demás respaldos y el principal al final', async () => {
    const fijos = new Map([['k', LITE]]);
    const { llamar, llamadas } = armarLista({ [LITE]: ['503'], [HYDROGEN]: ['503'], [CARBON]: ['503'] }, { fijos });
    assert.deepStrictEqual(await llamar('hola', 'k'), { modelo: P });
    assert.deepStrictEqual(llamadas, [LITE, HYDROGEN, CARBON, P]);
    assert.strictEqual(fijos.has('k'), false, 'si contesta el principal, la conversación se desfija');
});

test('con lista: una conversación fija sigue en su modelo mientras conteste', async () => {
    const fijos = new Map([['k', LITE]]);
    const { llamar, llamadas } = armarLista({ [P]: ['503'] }, { fijos });
    await llamar('uno', 'k');
    await llamar('dos', 'k');
    assert.deepStrictEqual(llamadas, [LITE, LITE]);
});

test('lista vacía: se queda la cadena vieja, según la falla', async () => {
    const { llamar, llamadas } = armarLista({ [P]: ['503'] }, { respaldos: [], timeoutsMs: [40, 40, 40] });
    assert.deepStrictEqual(await llamar('hola', 'k'), { modelo: 'viejo-503' });
    assert.deepStrictEqual(llamadas, [P, 'viejo-503']);
});

test('lista con el principal o repetidos: no se le pregunta dos veces al mismo', async () => {
    const { llamar, llamadas } = armarLista(
        { [P]: ['503'], [LITE]: ['503'] },
        { respaldos: [P, LITE, LITE, HYDROGEN], timeoutsMs: [40, 40, 40] },
    );
    assert.deepStrictEqual(await llamar('hola', 'k'), { modelo: HYDROGEN });
    assert.deepStrictEqual(llamadas, [P, LITE, HYDROGEN]);
});

test('siguientesEnLista: respaldos en orden, el principal al final, sin el que falló', () => {
    assert.deepStrictEqual(siguientesEnLista(P, P, LISTA), LISTA);
    assert.deepStrictEqual(siguientesEnLista(HYDROGEN, P, LISTA), [LITE, CARBON, P]);
});

test('con lista y esperas de verdad: 30 s a cada modelo, 2 minutos en el peor caso', async (t) => {
    assert.strictEqual(TIMEOUT_LISTA_MS, 30000);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const gemini = geminiFalso({ [P]: ['cuelga'], [LITE]: ['cuelga'], [HYDROGEN]: ['cuelga'], [CARBON]: ['cuelga'] });
    const llamar = crearLlamadaConRespaldos({
        principal: P, respaldo: 'x', respaldo503: 'y', respaldos: LISTA, llamarModelo: gemini.llamarModelo, log: () => {},
    });
    let error = null;
    const p = llamar('hola', 'k').catch((e) => { error = e; });
    const avanzar = async (ms) => {
        t.mock.timers.tick(ms);
        for (let i = 0; i < 5; i++) await Promise.resolve();
    };
    for (let i = 1; i <= 3; i++) {
        await avanzar(29999);
        assert.strictEqual(gemini.llamadas.length, i);
        await avanzar(1);
        assert.strictEqual(gemini.llamadas.length, i + 1);
    }
    await avanzar(29999);
    assert.strictEqual(error, null);
    await avanzar(1);
    await p;
    assert.match(String(error && error.message), /^Timeout: gemini-4-carbon tardó más de 30 segundos/);
    assert.deepStrictEqual(gemini.llamadas, [P, LITE, HYDROGEN, CARBON]);
});

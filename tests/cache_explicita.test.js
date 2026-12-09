'use strict';

// La caché explícita de las instrucciones (src/bot/cache_explicita.js). Lo que
// estas pruebas fijan: una falla de la caché nunca deja al cliente sin respuesta,
// y la caché no se crea de más ni se usa vencida.
//
// Correr: node --test tests/cache_explicita.test.js

const test = require('node:test');
const assert = require('node:assert');
const {
    crearCacheExplicita,
    configDeLlamada,
    esFallaDeCache,
    motivo,
    leerActiva,
    TTL_S,
    RENOVAR_SI_QUEDAN_MS,
    MARGEN_VENCIMIENTO_MS,
    ESPERA_ENTRE_INTENTOS_MS,
    NOMBRE_VISIBLE,
} = require('../src/bot/cache_explicita');

const MIN = 60 * 1000;
const MODELO = 'gemini-3.8-flash';
const INSTRUCCION = 'Eres el bot de la taquería…';

function errorCon(status, mensaje = `error ${status}`) {
    const e = new Error(mensaje);
    e.status = status;
    return e;
}

// Deja correr lo que quedó pendiente (la creación y la renovación corren aparte).
const respiro = () => new Promise((r) => setImmediate(r));

/**
 * Un Google de mentira con reloj propio. `crear` y `renovar` son guiones: una
 * entrada por llamada ('ok', un Error o 'cuelga'); al acabarse, 'ok'.
 */
function montar({ crear = [], renovar = [], ...opts } = {}) {
    const reloj = { t: Date.parse('2026-12-09T18:00:00-07:00') };
    const creadas = [];
    const renovadas = [];
    const avisos = [];
    const logs = [];
    const paso = (guion) => (guion.length ? guion.shift() : 'ok');
    const resolver = (accion, valor) => {
        if (accion instanceof Error) return Promise.reject(accion);
        if (accion === 'cuelga') return new Promise(() => {});
        return Promise.resolve(valor());
    };
    const caches = {
        create: (params) => {
            const accion = paso(crear);
            return resolver(accion, () => {
                creadas.push(params);
                return {
                    name: `cachedContents/c${creadas.length}`,
                    expireTime: new Date(reloj.t + parseInt(params.config.ttl, 10) * 1000).toISOString(),
                    usageMetadata: { totalTokenCount: 39451 },
                };
            });
        },
        update: (params) => {
            const accion = paso(renovar);
            return resolver(accion, () => {
                renovadas.push(params);
                return {
                    name: params.name,
                    expireTime: new Date(reloj.t + parseInt(params.config.ttl, 10) * 1000).toISOString(),
                };
            });
        },
    };
    const cache = crearCacheExplicita({
        cliente: () => ({ caches }),
        modelo: MODELO,
        instruccion: INSTRUCCION,
        ahora: () => reloj.t,
        log: (m) => logs.push(m),
        avisar: (m) => avisos.push(m),
        ...opts,
    });
    return { cache, reloj, creadas, renovadas, avisos, logs };
}

/** Un `pedir` que contesta según su guion y guarda con qué caché lo llamaron. */
function pedidor(guion = []) {
    const usadas = [];
    const pedir = async (nombreCache) => {
        usadas.push(nombreCache);
        const accion = guion.length ? guion.shift() : 'ok';
        if (accion instanceof Error) throw accion;
        return { text: 'respuesta', conCache: nombreCache };
    };
    return { pedir, usadas };
}

// ── La configuración de la llamada ─────────────────────────────────────────────

test('sin caché la llamada lleva las instrucciones completas', () => {
    const base = { maxOutputTokens: 8192, responseMimeType: 'application/json' };
    assert.deepEqual(configDeLlamada(base, INSTRUCCION, null), { ...base, systemInstruction: INSTRUCCION });
});

test('con caché lleva su nombre y NO las instrucciones (Google rechaza las dos juntas)', () => {
    const base = { maxOutputTokens: 8192, thinkingConfig: { thinkingLevel: 'low' } };
    const config = configDeLlamada(base, INSTRUCCION, 'cachedContents/abc');
    assert.deepEqual(config, { ...base, cachedContent: 'cachedContents/abc' });
    assert.equal('systemInstruction' in config, false);
});

test('la configuración base no se modifica', () => {
    const base = { maxOutputTokens: 8192 };
    configDeLlamada(base, INSTRUCCION, 'cachedContents/abc');
    assert.deepEqual(base, { maxOutputTokens: 8192 });
});

// ── El interruptor del .env ────────────────────────────────────────────────────

test('la caché está prendida si la variable falta o dice otra cosa', () => {
    for (const v of [undefined, null, '', '1', 'si', 'sí', 'on', 'true']) {
        assert.equal(leerActiva(v), true, String(v));
    }
});

test('se apaga con 0, no, off o false', () => {
    for (const v of ['0', 'no', 'NO', 'off', 'false', ' no ', 'False']) {
        assert.equal(leerActiva(v), false, v);
    }
});

test('apagada: nunca se crea y todo sale con las instrucciones', async () => {
    const { cache, creadas } = montar({ activa: false });
    const { pedir, usadas } = pedidor();
    await cache.conCache(pedir);
    await respiro();
    await cache.conCache(pedir);
    assert.deepEqual(usadas, [null, null]);
    assert.equal(creadas.length, 0);
    assert.equal(cache.estado().activa, false);
});

// ── La vida normal ─────────────────────────────────────────────────────────────

test('la primera llamada sale sin caché y no espera a que se cree; la segunda ya la usa', async () => {
    const { cache, creadas } = montar();
    const { pedir, usadas } = pedidor();

    const r1 = await cache.conCache(pedir);
    assert.equal(r1.conCache, null);
    await respiro();

    const r2 = await cache.conCache(pedir);
    assert.equal(r2.conCache, 'cachedContents/c1');
    assert.deepEqual(usadas, [null, 'cachedContents/c1']);
    assert.equal(creadas.length, 1);
});

test('la caché se crea con las instrucciones, el modelo principal y una hora de vida', async () => {
    const { cache, creadas } = montar();
    await cache.conCache(pedidor().pedir);
    await respiro();
    assert.deepEqual(creadas[0], {
        model: MODELO,
        config: { systemInstruction: INSTRUCCION, displayName: NOMBRE_VISIBLE, ttl: `${TTL_S}s` },
    });
    assert.equal(TTL_S, 3600);
});

test('varias llamadas a la vez crean una sola caché', async () => {
    const { cache, creadas } = montar();
    const { pedir, usadas } = pedidor();
    await Promise.all([cache.conCache(pedir), cache.conCache(pedir), cache.conCache(pedir)]);
    await respiro();
    await cache.conCache(pedir);
    assert.equal(creadas.length, 1);
    assert.deepEqual(usadas, [null, null, null, 'cachedContents/c1']);
});

test('con más de media hora por delante se usa sin renovarla', async () => {
    const { cache, reloj, renovadas } = montar();
    const { pedir, usadas } = pedidor();
    await cache.conCache(pedir);
    await respiro();
    reloj.t += 29 * MIN; // le quedan 31 min
    await cache.conCache(pedir);
    await respiro();
    assert.equal(usadas[1], 'cachedContents/c1');
    assert.equal(renovadas.length, 0);
});

test('una llamada que la encuentra con menos de media hora la usa y le da otra hora', async () => {
    const { cache, reloj, creadas, renovadas } = montar();
    const { pedir, usadas } = pedidor();
    await cache.conCache(pedir);
    await respiro();
    const venciaAntes = cache.estado().vence;

    reloj.t += 31 * MIN; // le quedan 29 min
    await cache.conCache(pedir);
    await respiro();

    assert.equal(usadas[1], 'cachedContents/c1');
    assert.deepEqual(renovadas, [{ name: 'cachedContents/c1', config: { ttl: `${TTL_S}s` } }]);
    assert.equal(cache.estado().vence, venciaAntes + 31 * MIN);
    assert.equal(creadas.length, 1);
    assert.equal(RENOVAR_SI_QUEDAN_MS, 30 * MIN);
});

test('con clientes seguidos la misma caché dura toda la noche', async () => {
    const { cache, reloj, creadas } = montar();
    const { pedir, usadas } = pedidor();
    await cache.conCache(pedir);
    await respiro();
    for (let i = 0; i < 26; i++) { // 6.5 h, una llamada cada 15 min
        reloj.t += 15 * MIN;
        await cache.conCache(pedir);
        await respiro();
    }
    assert.equal(creadas.length, 1);
    assert.equal(usadas.filter((u) => u === 'cachedContents/c1').length, 26);
});

test('a punto de vencer ya no se usa: la llamada sale sin caché y se crea otra', async () => {
    const { cache, reloj, creadas } = montar();
    const { pedir, usadas } = pedidor();
    await cache.conCache(pedir);
    await respiro();

    reloj.t += TTL_S * 1000 - MARGEN_VENCIMIENTO_MS + 1000; // le quedan 59 s
    await cache.conCache(pedir);
    await respiro();
    assert.equal(usadas[1], null);
    assert.equal(creadas.length, 2);

    await cache.conCache(pedir);
    assert.equal(usadas[2], 'cachedContents/c2');
});

test('después de una hora sin clientes la siguiente llamada crea otra', async () => {
    const { cache, reloj, creadas } = montar();
    const { pedir, usadas } = pedidor();
    await cache.conCache(pedir);
    await respiro();
    reloj.t += 3 * 60 * MIN;
    await cache.conCache(pedir);
    await respiro();
    await cache.conCache(pedir);
    assert.deepEqual(usadas, [null, null, 'cachedContents/c2']);
    assert.equal(creadas.length, 2);
});

test('si Google no dice cuándo vence, se cuenta la hora desde aquí', async () => {
    const reloj = { t: 1000000 };
    const cache = crearCacheExplicita({
        cliente: () => ({ caches: { create: async () => ({ name: 'cachedContents/x' }) } }),
        modelo: MODELO,
        instruccion: INSTRUCCION,
        ahora: () => reloj.t,
        log: () => {},
    });
    await cache.conCache(pedidor().pedir);
    await respiro();
    assert.equal(cache.estado().vence, 1000000 + TTL_S * 1000);
});

// ── Cuando no se puede crear o renovar ─────────────────────────────────────────

test('si no se puede crear, las llamadas siguen sin caché y se reintenta a los 5 min', async () => {
    const { cache, reloj, creadas, logs } = montar({ crear: [errorCon(429, 'cuota agotada')] });
    const { pedir, usadas } = pedidor();

    await cache.conCache(pedir);
    await respiro();
    await cache.conCache(pedir);
    await respiro();
    reloj.t += ESPERA_ENTRE_INTENTOS_MS - 1000;
    await cache.conCache(pedir);
    await respiro();
    assert.deepEqual(usadas, [null, null, null]);
    assert.equal(creadas.length, 0);
    assert.match(logs.join('\n'), /No se pudo crear la caché.*cuota agotada/);

    reloj.t += 2000;
    await cache.conCache(pedir); // esta dispara el segundo intento
    await respiro();
    await cache.conCache(pedir);
    assert.equal(creadas.length, 1);
    assert.equal(usadas[4], 'cachedContents/c1');
    assert.equal(ESPERA_ENTRE_INTENTOS_MS, 5 * MIN);
});

test('una creación que se cuelga no bloquea los siguientes intentos', async () => {
    const { cache, reloj, creadas, logs } = montar({ crear: ['cuelga'], limiteMs: 20 });
    const { pedir, usadas } = pedidor();
    await cache.conCache(pedir);
    await new Promise((r) => setTimeout(r, 60));
    assert.match(logs.join('\n'), /Timeout: crear la caché/);

    reloj.t += ESPERA_ENTRE_INTENTOS_MS + 1000;
    await cache.conCache(pedir);
    await respiro();
    await cache.conCache(pedir);
    assert.equal(creadas.length, 1);
    assert.deepEqual(usadas, [null, null, 'cachedContents/c1']);
});

test('si el cliente de Google todavía no existe, la llamada sale sin caché y no truena', async () => {
    const logs = [];
    const cache = crearCacheExplicita({
        cliente: () => null,
        modelo: MODELO,
        instruccion: INSTRUCCION,
        log: (m) => logs.push(m),
    });
    const r = await cache.conCache(pedidor().pedir);
    await respiro();
    assert.equal(r.conCache, null);
    assert.match(logs.join('\n'), /No se pudo crear la caché/);
});

test('si no se puede renovar, se sigue usando y se intenta otra vez pasada la espera', async () => {
    const { cache, reloj, creadas, renovadas, logs } = montar({ renovar: [errorCon(503, 'saturado')] });
    const { pedir, usadas } = pedidor();
    await cache.conCache(pedir);
    await respiro();

    reloj.t += 35 * MIN; // le quedan 25 min: se intenta renovar y falla
    await cache.conCache(pedir);
    await respiro();
    assert.equal(usadas[1], 'cachedContents/c1');
    assert.equal(renovadas.length, 0);
    assert.match(logs.join('\n'), /No se pudo renovar la caché.*saturado/);

    reloj.t += 10 * MIN; // le quedan 15 min y ya pasó la espera: ahora sí se renueva
    await cache.conCache(pedir);
    await respiro();
    assert.equal(usadas[2], 'cachedContents/c1');
    assert.equal(renovadas.length, 1);
    assert.equal(creadas.length, 1);
});

// ── Cuando falla la llamada que la usa ─────────────────────────────────────────

test('la caché venció en Google (404): la misma llamada sale sin caché y el cliente recibe su respuesta', async () => {
    const { cache, logs } = montar();
    const { pedir, usadas } = pedidor(['ok', errorCon(404, 'CachedContent not found')]);
    await cache.conCache(pedir);
    await respiro();

    const r = await cache.conCache(pedir);
    assert.equal(r.text, 'respuesta');
    assert.equal(r.conCache, null);
    assert.deepEqual(usadas, [null, 'cachedContents/c1', null]);
    assert.equal(cache.estado().nombre, null);
    assert.match(logs.join('\n'), /La caché de instrucciones falló \(404 CachedContent not found\)/);
});

test('403 y 400 con la caché también se repiten sin ella', async () => {
    for (const status of [403, 400]) {
        const { cache } = montar();
        const { pedir, usadas } = pedidor(['ok', errorCon(status)]);
        await cache.conCache(pedir);
        await respiro();
        const r = await cache.conCache(pedir);
        assert.equal(r.conCache, null, String(status));
        assert.deepEqual(usadas, [null, 'cachedContents/c1', null], String(status));
        assert.equal(esFallaDeCache(errorCon(status)), true);
    }
});

test('el motivo del error sale en una línea, sin el JSON de Google', async () => {
    // Así llegó el 9-dic-2026 al borrar la caché a propósito.
    const deGoogle = errorCon(403, '{"error":{"code":403,"message":"CachedContent not found (or permission denied)","status":"PERMISSION_DENIED"}}');
    assert.equal(motivo(deGoogle), 'CachedContent not found (or permission denied)');
    assert.equal(motivo(errorCon(400, '{"error":{"code":400,"message":"CachedContent can not be used with…\\n\\nProposed fix: move those values"}}')), 'CachedContent can not be used with…');
    assert.equal(motivo(new Error('Timeout: crear la caché tardó más de 30 segundos')), 'Timeout: crear la caché tardó más de 30 segundos');
    assert.equal(motivo('texto suelto'), 'texto suelto');
    assert.equal(motivo(errorCon(500, '{"otra":"cosa"}')), '{"otra":"cosa"}');

    const { cache, logs } = montar();
    const { pedir } = pedidor(['ok', deGoogle]);
    await cache.conCache(pedir);
    await respiro();
    await cache.conCache(pedir);
    assert.match(logs.join('\n'), /falló \(403 CachedContent not found \(or permission denied\)\) y la llamada salió sin ella/);
});

test('tras tirar una caché, la siguiente se crea hasta pasados los 5 min', async () => {
    const { cache, reloj, creadas } = montar();
    const { pedir, usadas } = pedidor(['ok', errorCon(404)]);
    await cache.conCache(pedir);
    await respiro();
    await cache.conCache(pedir); // falla con caché, sale sin ella
    await respiro();

    await cache.conCache(pedir);
    await respiro();
    assert.equal(creadas.length, 1);

    reloj.t += ESPERA_ENTRE_INTENTOS_MS + 1000;
    await cache.conCache(pedir);
    await respiro();
    await cache.conCache(pedir);
    assert.equal(creadas.length, 2);
    assert.equal(usadas.at(-1), 'cachedContents/c2');
});

test('un 503 o un timeout no son de la caché: suben igual y la caché se queda', async () => {
    for (const err of [errorCon(503, 'high demand'), new Error('Timeout: gemini-3.8-flash tardó más de 30 segundos'), errorCon(429), errorCon(500)]) {
        const { cache } = montar();
        const { pedir, usadas } = pedidor(['ok', err]);
        await cache.conCache(pedir);
        await respiro();
        await assert.rejects(() => cache.conCache(pedir), (e) => e === err);
        assert.deepEqual(usadas, [null, 'cachedContents/c1']); // no hubo segunda llamada
        assert.equal(cache.estado().nombre, 'cachedContents/c1');
        assert.equal(cache.estado().fallasSeguidas, 0);
        assert.equal(esFallaDeCache(err), false);
    }
});

test('si sin caché tampoco sale (un 400 por la imagen), el error sube y la caché no tiene la culpa', async () => {
    const { cache } = montar();
    const deLaImagen = errorCon(400, 'Unable to process input image');
    const { pedir, usadas } = pedidor(['ok', errorCon(400, 'Unable to process input image'), deLaImagen]);
    await cache.conCache(pedir);
    await respiro();

    await assert.rejects(() => cache.conCache(pedir), (e) => e === deLaImagen);
    assert.deepEqual(usadas, [null, 'cachedContents/c1', null]);
    assert.equal(cache.estado().nombre, 'cachedContents/c1');
    assert.equal(cache.estado().fallasSeguidas, 0);
});

test('dos llamadas que fallan con la misma caché cuentan como una falla', async () => {
    const { cache } = montar();
    const { pedir } = pedidor(['ok', errorCon(404), errorCon(404)]);
    await cache.conCache(pedir);
    await respiro();
    // Las dos salen con la caché antes de que ninguna falle.
    const [a, b] = await Promise.all([cache.conCache(pedir), cache.conCache(pedir)]);
    assert.equal(a.conCache, null);
    assert.equal(b.conCache, null);
    assert.equal(cache.estado().fallasSeguidas, 1);
});

test('una llamada que sale bien con la caché borra la cuenta de fallas', async () => {
    const { cache, reloj } = montar();
    const { pedir } = pedidor(['ok', errorCon(404)]);
    await cache.conCache(pedir);
    await respiro();
    await cache.conCache(pedir);
    assert.equal(cache.estado().fallasSeguidas, 1);

    reloj.t += ESPERA_ENTRE_INTENTOS_MS + 1000;
    await cache.conCache(pedir); // crea la segunda
    await respiro();
    const r = await cache.conCache(pedir);
    assert.equal(r.conCache, 'cachedContents/c2');
    assert.equal(cache.estado().fallasSeguidas, 0);
});

test('tres cachés seguidas que fallan: se apaga hasta el reinicio y se avisa una vez', async () => {
    const { cache, reloj, creadas, avisos } = montar();
    const { pedir, usadas } = pedidor();
    const fallar = () => pedidor([errorCon(403, 'CachedContent not found (or permission denied)')]).pedir;

    await cache.conCache(pedir);
    await respiro();
    for (let i = 1; i <= 3; i++) {
        const r = await cache.conCache(fallar()); // falla con caché, sale sin ella
        assert.equal(r.text, 'respuesta');
        assert.equal(cache.estado().activa, i < 3);
        reloj.t += ESPERA_ENTRE_INTENTOS_MS + 1000;
        await cache.conCache(pedir);
        await respiro();
    }

    assert.equal(creadas.length, 3);
    assert.equal(avisos.length, 1);
    assert.match(avisos[0], /falló 3 veces seguidas y se apagó/);
    assert.match(avisos[0], /sigue contestando/);

    // Ya apagada: ni la usa ni crea otra, pase el tiempo que pase.
    reloj.t += 24 * 60 * MIN;
    usadas.length = 0;
    await cache.conCache(pedir);
    await respiro();
    await cache.conCache(pedir);
    assert.deepEqual(usadas, [null, null]);
    assert.equal(creadas.length, 3);
    assert.equal(avisos.length, 1);
});

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const {
    descargarMediaConReintentos,
    idDelMensaje,
    leerMedioEnLaPagina,
    MEDIA_MAX_INTENTOS,
} = require('../src/bot/descargar_media');

// Opciones rápidas: sin espera entre intentos y timeout corto, para que los
// tests de cuelgue no tarden segundos reales.
const RAPIDO = { esperaMs: 0, timeoutMs: 50, log: () => {} };

const MEDIA_OK = { data: 'QkFTRTY0', mimetype: 'image/jpeg' };

/** Crea un msg falso cuyo downloadMedia se comporta distinto según el intento. */
function msgFake(comportamientos) {
    let llamada = 0;
    const fn = () => {
        const c = comportamientos[Math.min(llamada, comportamientos.length - 1)];
        llamada++;
        return typeof c === 'function' ? c() : c;
    };
    return { get llamadas() { return llamada; }, downloadMedia: fn };
}

test('devuelve el medio al primer intento cuando downloadMedia funciona', async () => {
    const msg = msgFake([async () => MEDIA_OK]);
    const media = await descargarMediaConReintentos(msg, 'chatX', RAPIDO);
    assert.deepStrictEqual(media, MEDIA_OK);
    assert.strictEqual(msg.llamadas, 1, 'no debe reintentar si el primero sirve');
});

test('reintenta y devuelve en el segundo intento cuando el primero lanza', async () => {
    const msg = msgFake([
        async () => { throw new Error('boom'); },
        async () => MEDIA_OK,
    ]);
    const media = await descargarMediaConReintentos(msg, 'chatX', RAPIDO);
    assert.deepStrictEqual(media, MEDIA_OK);
    assert.strictEqual(msg.llamadas, 2);
});

test('reintenta cuando downloadMedia devuelve un objeto vacío', async () => {
    const msg = msgFake([async () => ({}), async () => MEDIA_OK]);
    const media = await descargarMediaConReintentos(msg, 'chatX', RAPIDO);
    assert.deepStrictEqual(media, MEDIA_OK);
    assert.strictEqual(msg.llamadas, 2);
});

test('media con data pero sin mimetype se trata como vacío y reintenta', async () => {
    const msg = msgFake([
        async () => ({ data: 'xxx' }),
        async () => MEDIA_OK,
    ]);
    const media = await descargarMediaConReintentos(msg, 'chatX', RAPIDO);
    assert.deepStrictEqual(media, MEDIA_OK);
    assert.strictEqual(msg.llamadas, 2);
});

test('devuelve null tras agotar los 3 intentos si todos lanzan', async () => {
    const msg = msgFake([async () => { throw new Error('siempre falla'); }]);
    const media = await descargarMediaConReintentos(msg, 'chatX', RAPIDO);
    assert.strictEqual(media, null);
    assert.strictEqual(msg.llamadas, MEDIA_MAX_INTENTOS);
});

test('devuelve null cuando downloadMedia se cuelga (nunca resuelve)', async () => {
    const msg = msgFake([() => new Promise(() => {})]); // promesa que jamás resuelve
    const t0 = Date.now();
    const media = await descargarMediaConReintentos(msg, 'chatX', RAPIDO);
    assert.strictEqual(media, null);
    assert.strictEqual(msg.llamadas, MEDIA_MAX_INTENTOS, 'cada intento debe cortar por timeout');
    assert.ok(Date.now() - t0 < 2000, 'no debe quedarse colgado esperando');
});

test('no lanza aunque downloadMedia lance de forma síncrona', async () => {
    const msg = { llamadas: 0, downloadMedia() { throw new Error('sync throw'); } };
    const media = await descargarMediaConReintentos(msg, 'chatX', RAPIDO);
    assert.strictEqual(media, null);
});

test('respeta opts.intentos = 1 (una sola llamada, sin reintento)', async () => {
    const msg = msgFake([async () => { throw new Error('x'); }]);
    const media = await descargarMediaConReintentos(msg, 'chatX', { ...RAPIDO, intentos: 1 });
    assert.strictEqual(media, null);
    assert.strictEqual(msg.llamadas, 1);
});

test('éxito en el último intento permitido', async () => {
    const msg = msgFake([
        async () => { throw new Error('1'); },
        async () => { throw new Error('2'); },
        async () => MEDIA_OK,
    ]);
    const media = await descargarMediaConReintentos(msg, 'chatX', RAPIDO);
    assert.deepStrictEqual(media, MEDIA_OK);
    assert.strictEqual(msg.llamadas, 3);
});

test('mezcla cuelgue + vacío + éxito termina devolviendo el medio', async () => {
    const msg = msgFake([
        () => new Promise(() => {}),   // intento 1: cuelga → timeout
        async () => null,              // intento 2: vacío
        async () => MEDIA_OK,          // intento 3: sirve
    ]);
    const media = await descargarMediaConReintentos(msg, 'chatX', RAPIDO);
    assert.deepStrictEqual(media, MEDIA_OK);
    assert.strictEqual(msg.llamadas, 3);
});

test('la espera entre intentos es creciente (esperaMs * i)', async () => {
    const msg = msgFake([async () => { throw new Error('x'); }]);
    const t0 = Date.now();
    // esperaMs=20 → esperas de 20ms y 40ms entre los 3 intentos = ~60ms
    await descargarMediaConReintentos(msg, 'chatX', { esperaMs: 20, timeoutMs: 50, log: () => {} });
    const dt = Date.now() - t0;
    assert.ok(dt >= 55, `esperaba al menos ~60ms de backoff acumulado, fue ${dt}ms`);
});

// ── Lectura desde el caché de WhatsApp Web (oct-2026) ───────────────────────
// El downloadMedia() de la librería truena con el WhatsApp Web actual; el medio
// se lee del caché de la página. Si la página no da nada, se usa la librería.

/** msg falso con página: `evaluar` decide qué contesta la página. */
function msgConPagina(evaluar, { id = { _serialized: 'false_521@c.us_ABC' }, descarga = async () => MEDIA_OK } = {}) {
    const registro = { evaluaciones: [], descargas: 0 };
    const msg = {
        id,
        client: { pupPage: { evaluate: async (fn, msgId) => { registro.evaluaciones.push({ fn, msgId }); return evaluar(msgId); } } },
        downloadMedia: async () => { registro.descargas++; return descarga(); },
    };
    return { msg, registro };
}

const MEDIA_CACHE = { data: 'UklGRg==', mimetype: 'image/webp', filename: null, filesize: 4 };

test('con página, el medio sale del caché de WhatsApp y no se llama a la librería', async () => {
    const { msg, registro } = msgConPagina(async () => MEDIA_CACHE);
    const media = await descargarMediaConReintentos(msg, 'chatX', RAPIDO);
    assert.deepStrictEqual(media, MEDIA_CACHE);
    assert.strictEqual(registro.descargas, 0);
    assert.strictEqual(registro.evaluaciones[0].fn, leerMedioEnLaPagina);
    assert.strictEqual(registro.evaluaciones[0].msgId, 'false_521@c.us_ABC');
});

test('si el id solo trae $1 (nombre nuevo de WhatsApp), se usa ese', async () => {
    const { msg, registro } = msgConPagina(async () => MEDIA_CACHE, { id: { $1: 'false_521@c.us_XYZ' } });
    await descargarMediaConReintentos(msg, 'chatX', RAPIDO);
    assert.strictEqual(registro.evaluaciones[0].msgId, 'false_521@c.us_XYZ');
});

test('si la página no encuentra el medio, cae al downloadMedia de la librería', async () => {
    const { msg, registro } = msgConPagina(async () => null);
    const media = await descargarMediaConReintentos(msg, 'chatX', RAPIDO);
    assert.deepStrictEqual(media, MEDIA_OK);
    assert.strictEqual(registro.descargas, 1);
});

test('si la página truena (WhatsApp quitó el caché), cae a la librería y lo deja en el log', async () => {
    const logs = [];
    const { msg, registro } = msgConPagina(async () => { throw new Error('Requiring unknown module "WAWebMediaInMemoryBlobCache"'); });
    const media = await descargarMediaConReintentos(msg, 'chatX', { ...RAPIDO, log: (l) => logs.push(l) });
    assert.deepStrictEqual(media, MEDIA_OK);
    assert.strictEqual(registro.descargas, 1);
    assert.ok(logs.some((l) => l.includes('caché de WhatsApp') && l.includes('WAWebMediaInMemoryBlobCache')));
});

test('si página y librería fallan, reintenta y al final devuelve null sin lanzar', async () => {
    const { msg, registro } = msgConPagina(async () => null, { descarga: async () => { throw new Error('t'); } });
    const media = await descargarMediaConReintentos(msg, 'chatX', RAPIDO);
    assert.strictEqual(media, null);
    assert.strictEqual(registro.evaluaciones.length, MEDIA_MAX_INTENTOS);
    assert.strictEqual(registro.descargas, MEDIA_MAX_INTENTOS);
});

test('un caché que contesta sin mimetype no cuenta como medio', async () => {
    const { msg, registro } = msgConPagina(async () => ({ data: 'QUJD' }));
    await descargarMediaConReintentos(msg, 'chatX', RAPIDO);
    assert.strictEqual(registro.descargas, 1);
});

test('idDelMensaje: prefiere _serialized, acepta $1 y no inventa nada', () => {
    assert.strictEqual(idDelMensaje({ id: { _serialized: 'a', $1: 'b' } }), 'a');
    assert.strictEqual(idDelMensaje({ id: { $1: 'b' } }), 'b');
    assert.strictEqual(idDelMensaje({ id: {} }), null);
    assert.strictEqual(idDelMensaje({}), null);
    assert.strictEqual(idDelMensaje(undefined), null);
});

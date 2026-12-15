'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const voz = require('../src/bot/respuesta_voz');

// ── Cuándo y qué ─────────────────────────────────────────────────────────────

test('solo contesta con voz si el turno trae una nota de voz', () => {
    assert.strictEqual(voz.vinoConVoz('Buenas noches [NOTA DE VOZ]'), true);
    assert.strictEqual(voz.vinoConVoz(' [NOTA DE VOZ] y además escribió'), true);
    assert.strictEqual(voz.vinoConVoz('Quiero 3 combos'), false);
    assert.strictEqual(voz.vinoConVoz(' [IMAGEN ADJUNTA]'), false);
    assert.strictEqual(voz.vinoConVoz(undefined), false);
});

test('RESPUESTA_VOZ=apagado la apaga; vacía queda prendida', () => {
    assert.strictEqual(voz.prendida({}), true);
    assert.strictEqual(voz.prendida({ RESPUESTA_VOZ: '' }), true);
    assert.strictEqual(voz.prendida({ RESPUESTA_VOZ: 'apagado' }), false);
    assert.strictEqual(voz.prendida({ RESPUESTA_VOZ: ' Apagado ' }), false);
});

test('una respuesta de plática sí va en voz', () => {
    assert.strictEqual(voz.sePuedeDecir('¡Hola, buenas noches! Claro que sí, tres combos del mes a domicilio. ¿De asada, adobada o mixtos?'), true);
    assert.strictEqual(voz.sePuedeDecir('¡Así es! Cada combo trae su agua de jamaica. Cuesta $109 cada uno.'), true);
});

test('la cuenta y la ORDEN CONFIRMADA siguen por escrito (Antonio, 14-dic-2026)', () => {
    const cuenta = '2 × Combo del mes ($109 c/u) — $218\n1 × Combo del mes — $109\nSubtotal: $327\n🛵 Envío: $20\n💰 TOTAL: $347\n¿Cómo vas a pagar?';
    assert.strictEqual(voz.sePuedeDecir(cuenta), false);
    assert.strictEqual(voz.sePuedeDecir('Ta-da! La cuenta suma:\n1 × Tortilla de maiz — $5'), false);
    assert.strictEqual(voz.sePuedeDecir('✅ --- ORDEN CONFIRMADA --- ✅\n🌮 PEDIDO:\n- 1 Tortilla de maiz'), false);
    assert.strictEqual(voz.sePuedeDecir('El total de su pedido es de $347'), false);
});

test('ligas, datos de pago, números largos, listas y textos largos siguen por escrito', () => {
    assert.strictEqual(voz.sePuedeDecir('Aquí está la carta: https://tacosaragon.com.mx/menu'), false);
    assert.strictEqual(voz.sePuedeDecir('Puedes pedir en tacosaragon.com.mx'), false);
    assert.strictEqual(voz.sePuedeDecir('Transfiere a la CLABE de Tacos Aragón'), false);
    assert.strictEqual(voz.sePuedeDecir('El número es 012 345 678 901 234 567'), false);
    assert.strictEqual(voz.sePuedeDecir('Taco de asada $30\nTaco de adobada $30\nQuesadilla $45'), false);
    assert.strictEqual(voz.sePuedeDecir('a'.repeat(501)), false);
    assert.strictEqual(voz.sePuedeDecir('   '), false);
});

// ── En pesos, nunca en dólares ───────────────────────────────────────────────

test('el $ se lee en pesos (Antonio, 14-dic-2026)', () => {
    assert.strictEqual(voz.enPesos('Cuesta $109'), 'Cuesta 109 pesos');
    assert.strictEqual(voz.enPesos('Son $ 20 de envío'), 'Son 20 pesos de envío');
    assert.strictEqual(voz.enPesos('Total $347.00'), 'Total 347 pesos');
    assert.strictEqual(voz.enPesos('Total $1,234.50'), 'Total 1234 pesos con 50 centavos');
    assert.strictEqual(voz.enPesos('Total $12.5'), 'Total 12 pesos con 50 centavos');
    assert.strictEqual(voz.enPesos('Son $20 pesos'), 'Son 20 pesos');
    assert.strictEqual(voz.enPesos('Son $20 MXN'), 'Son 20 pesos');
    assert.ok(!/\$|d[oó]lar/i.test(voz.textoParaVoz('2 combos de $109 c/u y $20 de envío')));
});

test('la voz recibe el texto sin emojis ni formato de WhatsApp, en frases', () => {
    assert.strictEqual(
        voz.textoParaVoz('¡Anotado! 📝\n3 Combos del Mes de *asada*\n- los 3 sin cebolla 🧅\n¿Es la misma dirección de siempre? 🛵'),
        '¡Anotado! 3 Combos del Mes de asada. los 3 sin cebolla. ¿Es la misma dirección de siempre?');
    assert.strictEqual(voz.textoParaVoz('Cada combo ($109 c/u) 🥤'), 'Cada combo (109 pesos cada uno).');
    assert.strictEqual(voz.textoParaVoz('🌮🔥'), '');
    // el emoji que hacía de pausa entre dos frases queda como punto
    assert.strictEqual(voz.textoParaVoz('Te anoto 3 Combos del Mes a domicilio 🛵 ¿Los quieres de asada?'),
        'Te anoto 3 Combos del Mes a domicilio. ¿Los quieres de asada?');
    assert.strictEqual(voz.textoParaVoz('sin picante 📝 Para el envío, ¿es la misma?'), 'sin picante. Para el envío, ¿es la misma?');
    assert.strictEqual(voz.textoParaVoz('¡Así es! 🥤 Cada combo trae su agua'), '¡Así es! Cada combo trae su agua.');
    assert.strictEqual(voz.textoParaVoz('Hola 👋, ¿cómo estás?'), 'Hola, ¿cómo estás?');
    assert.strictEqual(voz.textoParaVoz('medio litro 🥤 y cuesta $109'), 'medio litro y cuesta 109 pesos.');
});

// ── El audio ─────────────────────────────────────────────────────────────────

function wav(muestras, { conLista = true } = {}) {
    const data = Buffer.from(muestras);
    const fmt = Buffer.alloc(24);
    fmt.write('fmt ', 0, 'ascii'); fmt.writeUInt32LE(16, 4);
    const cab = Buffer.alloc(8); cab.write('data', 0, 'ascii'); cab.writeUInt32LE(data.length, 4);
    const lista = conLista ? Buffer.concat([Buffer.from('LIST'), Buffer.from([4, 0, 0, 0]), Buffer.from('INFO')]) : Buffer.alloc(0);
    const cuerpo = Buffer.concat([Buffer.from('WAVE'), fmt, cab, data, lista]);
    const riff = Buffer.alloc(8); riff.write('RIFF', 0, 'ascii'); riff.writeUInt32LE(cuerpo.length, 4);
    return Buffer.concat([riff, cuerpo]);
}

test('del WAV de la API se quedan solo las muestras: sin clic al inicio ni chirrido al final', () => {
    assert.deepStrictEqual([...voz.soloMuestras(wav([1, 2, 3, 4]))], [1, 2, 3, 4]);
    assert.deepStrictEqual([...voz.soloMuestras(Buffer.from([9, 8, 7]))], [9, 8, 7]);
});

test('una voz desbocada se nota por lo larga', () => {
    const texto = 'x'.repeat(110);
    assert.strictEqual(voz.duracionTope(texto), 11.5);
});

// ── mandarComoNota, con la API y ffmpeg de mentira ───────────────────────────

const TEXTO = '¡Así es! Cada combo trae su agua de jamaica.';

function respuesta(json, status = 200) {
    return { ok: status < 400, status, json: async () => json, text: async () => JSON.stringify(json) };
}

// segundos de audio a 24 kHz, 16 bits
function audioDe(segundos) {
    return { candidates: [{ content: { parts: [{ inlineData: {
        mimeType: 'audio/L16;codec=pcm;rate=24000',
        data: Buffer.alloc(Math.round(segundos * 24000) * 2).toString('base64'),
    } }] } }], usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 100 } };
}

function revision(coincide, diferencia = '') {
    return { candidates: [{ content: { parts: [{ text: JSON.stringify({ transcripcion: 'algo', coincide, diferencia }) }] } }],
        usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 30 } };
}

// fetch falso: por modelo, una fila de respuestas
function fetchFalso(filas) {
    const llamadas = [];
    const fn = async (url, opciones) => {
        const modelo = /models\/([^:]+):/.exec(url)[1];
        llamadas.push({ modelo, cuerpo: JSON.parse(opciones.body), headers: opciones.headers });
        const r = filas[modelo].shift();
        if (r instanceof Error) throw r;
        return r;
    };
    fn.llamadas = llamadas;
    return fn;
}

// ffmpeg falso: devuelve «OggS…» y sale con 0
function spawnFalso({ codigo = 0 } = {}) {
    const fn = (cmd, args) => {
        fn.args = args;
        const p = new EventEmitter();
        p.stdout = new EventEmitter();
        p.stderr = new EventEmitter();
        p.kill = () => {};
        p.stdin = new EventEmitter();
        p.stdin.end = () => setImmediate(() => {
            if (codigo === 0) p.stdout.emit('data', Buffer.from('OggS-nota'));
            else p.stderr.emit('data', 'falló');
            p.emit('close', codigo);
        });
        return p;
    };
    return fn;
}

const silencio = { log() {}, error() {} };

test('manda la nota cuando la voz dice lo mismo que el texto', async () => {
    const fetchFn = fetchFalso({ 'gemini-3.8-flash-tts': [respuesta(audioDe(3))], 'gemini-3.8-flash': [respuesta(revision(true))] });
    const enviadas = [];
    const usos = [];
    const ok = await voz.mandarComoNota(TEXTO, {
        apiKey: 'k', fetchFn, spawnFn: spawnFalso(), log: silencio,
        enviar: async n => enviadas.push(n), registrarUso: (m) => usos.push(m),
    });
    assert.strictEqual(ok, true);
    assert.strictEqual(enviadas.length, 1);
    assert.strictEqual(enviadas[0].toString(), 'OggS-nota');
    assert.deepStrictEqual(usos, ['gemini-3.8-flash-tts', 'gemini-3.8-flash']);
    const tts = fetchFn.llamadas[0];
    assert.strictEqual(tts.cuerpo.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Despina');
    assert.ok(tts.cuerpo.contents[0].parts[0].text.endsWith(TEXTO));
    assert.strictEqual(tts.headers['x-goog-api-key'], 'k');
    assert.strictEqual(fetchFn.llamadas[1].cuerpo.contents[0].parts[1].inlineData.mimeType, 'audio/ogg');
});

test('a la voz le llegan los precios en pesos', async () => {
    const fetchFn = fetchFalso({ 'gemini-3.8-flash-tts': [respuesta(audioDe(3))], 'gemini-3.8-flash': [respuesta(revision(true))] });
    await voz.mandarComoNota('Cada combo cuesta $109.', { apiKey: 'k', fetchFn, spawnFn: spawnFalso(), log: silencio, enviar: async () => {} });
    assert.ok(fetchFn.llamadas[0].cuerpo.contents[0].parts[0].text.endsWith('Cada combo cuesta 109 pesos.'));
});

test('si la voz agrega algo, lo intenta otra vez y, si sigue mal, va el texto', async () => {
    const fetchFn = fetchFalso({
        'gemini-3.8-flash-tts': [respuesta(audioDe(3)), respuesta(audioDe(3))],
        'gemini-3.8-flash': [respuesta(revision(false, 'agregó «con una gotita de salsa»')), respuesta(revision(false))],
    });
    let enviadas = 0;
    const ok = await voz.mandarComoNota(TEXTO, { apiKey: 'k', fetchFn, spawnFn: spawnFalso(), log: silencio, enviar: async () => { enviadas++; } });
    assert.strictEqual(ok, false);
    assert.strictEqual(enviadas, 0);
    assert.strictEqual(fetchFn.llamadas.length, 4);
});

test('el segundo intento sí sale si ya coincide', async () => {
    const fetchFn = fetchFalso({
        'gemini-3.8-flash-tts': [respuesta(audioDe(3)), respuesta(audioDe(3))],
        'gemini-3.8-flash': [respuesta(revision(false)), respuesta(revision(true))],
    });
    let enviadas = 0;
    const ok = await voz.mandarComoNota(TEXTO, { apiKey: 'k', fetchFn, spawnFn: spawnFalso(), log: silencio, enviar: async () => { enviadas++; } });
    assert.strictEqual(ok, true);
    assert.strictEqual(enviadas, 1);
});

test('una voz demasiado larga no se manda ni se revisa', async () => {
    const fetchFn = fetchFalso({ 'gemini-3.8-flash-tts': [respuesta(audioDe(60)), respuesta(audioDe(60))], 'gemini-3.8-flash': [] });
    const ok = await voz.mandarComoNota(TEXTO, { apiKey: 'k', fetchFn, spawnFn: spawnFalso(), log: silencio, enviar: async () => assert.fail('no') });
    assert.strictEqual(ok, false);
    assert.strictEqual(fetchFn.llamadas.length, 2);
});

test('si la API falla, o ffmpeg, va el texto y no lanza', async () => {
    const caida = fetchFalso({ 'gemini-3.8-flash-tts': [respuesta({ error: 'x' }, 503)] });
    assert.strictEqual(await voz.mandarComoNota(TEXTO, { apiKey: 'k', fetchFn: caida, spawnFn: spawnFalso(), log: silencio, enviar: async () => {} }), false);
    const red = fetchFalso({ 'gemini-3.8-flash-tts': [new Error('timeout')] });
    assert.strictEqual(await voz.mandarComoNota(TEXTO, { apiKey: 'k', fetchFn: red, spawnFn: spawnFalso(), log: silencio, enviar: async () => {} }), false);
    const sinFfmpeg = fetchFalso({ 'gemini-3.8-flash-tts': [respuesta(audioDe(3))] });
    assert.strictEqual(await voz.mandarComoNota(TEXTO, { apiKey: 'k', fetchFn: sinFfmpeg, spawnFn: spawnFalso({ codigo: 1 }), log: silencio, enviar: async () => {} }), false);
});

test('si el envío de la nota falla, va el texto', async () => {
    const fetchFn = fetchFalso({ 'gemini-3.8-flash-tts': [respuesta(audioDe(3))], 'gemini-3.8-flash': [respuesta(revision(true))] });
    const ok = await voz.mandarComoNota(TEXTO, { apiKey: 'k', fetchFn, spawnFn: spawnFalso(), log: silencio, enviar: async () => { throw new Error('Protocol error'); } });
    assert.strictEqual(ok, false);
});

test('lo que va por escrito ni llama a la API', async () => {
    const fetchFn = fetchFalso({});
    const ok = await voz.mandarComoNota('✅ --- ORDEN CONFIRMADA --- ✅', { apiKey: 'k', fetchFn, spawnFn: spawnFalso(), log: silencio, enviar: async () => {} });
    assert.strictEqual(ok, false);
    assert.strictEqual(fetchFn.llamadas.length, 0);
    assert.strictEqual(await voz.mandarComoNota(TEXTO, { apiKey: '', fetchFn, log: silencio, enviar: async () => {} }), false);
});

test('una revisión sin JSON cuenta como que no coincide', async () => {
    const fetchFn = fetchFalso({ 'gemini-3.8-flash': [respuesta({ candidates: [{ content: { parts: [{ text: 'sí' }] } }] })] });
    const r = await voz.revisar(Buffer.from('OggS'), TEXTO, { apiKey: 'k', fetchFn });
    assert.strictEqual(r.coincide, false);
});

test('la nota sale como Ogg Opus mono para WhatsApp', async () => {
    const spawnFn = spawnFalso();
    const nota = await voz.aNotaDeVoz(Buffer.alloc(480), 24000, { spawnFn });
    assert.strictEqual(nota.toString(), 'OggS-nota');
    const a = spawnFn.args.join(' ');
    assert.match(a, /-f s16le -ar 24000 -ac 1 -i pipe:0/);
    assert.match(a, /-c:a libopus/);
    assert.match(a, /-f ogg pipe:1$/);
    assert.strictEqual(voz.MIME_NOTA, 'audio/ogg; codecs=opus');
});

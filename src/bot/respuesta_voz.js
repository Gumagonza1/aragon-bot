'use strict';

/**
 * respuesta_voz.js
 * Si el cliente le habla al bot con una nota de voz, el bot le contesta con voz:
 * la misma respuesta que ya escribe, leída por Gemini con la voz Despina, la de
 * la narradora del video del hackatón (Antonio, 14-dic-2026: «el bot contestará
 * con voz solo cuando le manden voz primero, y es la misma respuesta que ya da,
 * solo que convertida a voz»). Si el cliente escribe, todo sigue en texto.
 *
 * Por escrito siguen (Antonio, 14-dic-2026: «para la cuenta y confirmación de
 * cuenta ahí sí no le vamos a poner voz»): la cuenta, la ORDEN CONFIRMADA, las
 * ligas, los datos de pago y los números largos, las listas de precios y los
 * mensajes largos. Ver sePuedeDecir().
 *
 * El «$» se lee en pesos, nunca en dólares (Antonio): «$109» se manda a la voz
 * como «109 pesos». Ver textoParaVoz().
 *
 * La voz no debe decir nada que el texto no diga. El modelo de voz a veces
 * agrega palabras: en el video del hackatón dijo «con una gotita de salsa» sin
 * que estuviera escrito. Por eso cada nota se escucha antes de mandarla (otro
 * modelo compara el audio con el texto). Si no coincide, si tarda, si sale
 * demasiado larga o si algo falla, sale el texto de siempre: el cliente nunca se
 * queda sin respuesta.
 *
 * RESPUESTA_VOZ=apagado lo apaga. Vacía = prendido.
 */

const { spawn } = require('child_process');
const { thinkingConfigPara } = require('../utilidades/config_gemini');

const API = 'https://generativelanguage.googleapis.com/v1beta';
const MODELO_VOZ = 'gemini-3.8-flash-tts';
const VOZ = 'Despina';
const ESTILO = '[warm, friendly, Mexican Spanish] ';
const MODELO_REVISION = 'gemini-3.8-flash';
const MIME_NOTA = 'audio/ogg; codecs=opus';

// Lo que agrega index.js al texto del turno cuando el cliente mandó una nota de voz.
const MARCA_NOTA_DE_VOZ = '[NOTA DE VOZ]';

// Más de esto ya no es una plática: unos 40 s de audio.
const LARGO_MAX = 500;
// Intentos de voz por mensaje, y el tiempo total para todos: pasado eso, texto.
// Un intento tarda de 6 a 8 s (voz, ffmpeg y revisión); el segundo solo empieza si
// quedan al menos 8 s.
const INTENTOS = 2;
const PLAZO_TOTAL_MS = 22000;
const MINIMO_PARA_INTENTAR_MS = 8000;
const PLAZO_VOZ_MS = 20000;
const PLAZO_REVISION_MS = 12000;
const PLAZO_FFMPEG_MS = 15000;

function prendida(env = process.env) {
    return String(env.RESPUESTA_VOZ || '').trim().toLowerCase() !== 'apagado';
}

/** ¿El turno trae al menos una nota de voz del cliente? */
function vinoConVoz(textoDelTurno) {
    return String(textoDelTurno || '').includes(MARCA_NOTA_DE_VOZ);
}

/**
 * ¿Esta parte de la respuesta se puede mandar como nota de voz?
 * No: la cuenta, la confirmación, ligas, datos de pago, listas y textos largos.
 */
function sePuedeDecir(parte) {
    const t = String(parte || '').trim();
    if (!t || t.length > LARGO_MAX) return false;
    if (/ORDEN CONFIRMADA/i.test(t)) return false;                         // la confirmación
    if (/\b(sub)?total\b|cuenta suma/i.test(t)) return false;              // la cuenta
    if (/https?:\/\/|www\.|\b[\w-]+\.(com|mx|net|org|app|link|ly)\b/i.test(t)) return false;  // ligas
    if (/\bclabe\b|\btitular\b|\btarjeta\s*:/i.test(t)) return false;      // datos de pago
    if (/\d(?:[\s-]?\d){9,}/.test(t)) return false;                         // CLABE, tarjeta, teléfono
    const renglonesConPrecio = t.split('\n').filter(l => /\$\s?\d/.test(l)).length;
    if (renglonesConPrecio >= 3) return false;                              // listas de precios
    return true;
}

/** «$1,234.50» → «1234 pesos con 50 centavos»; «$109» o «$109.00» → «109 pesos». */
function enPesos(texto) {
    return String(texto).replace(
        /\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?:\s*(?:MXN|M\.N\.|pesos))?/gi,
        (_, entero, centavos) => {
            const n = entero.replace(/,/g, '');
            const c = centavos ? Number(centavos.padEnd(2, '0')) : 0;
            return c ? `${n} pesos con ${c} centavos` : `${n} pesos`;
        });
}

const EMOJI = '[\\p{Extended_Pictographic}\\u{1F1E6}-\\u{1F1FF}\\u{FE0F}\\u{200D}\\u{20E3}]';

/** El texto tal como se le da a la voz: en pesos, sin emojis ni formato de WhatsApp. */
function textoParaVoz(parte) {
    let t = enPesos(String(parte || ''));
    t = t.replace(/\bMXN\b/g, 'pesos').replace(/\bc\/u\b/gi, 'cada uno');
    t = t.replace(/[*_~`]/g, '');
    // Un emoji que separa dos frases («a domicilio 🛵 ¿Los quieres…?») era la pausa: punto.
    t = t.replace(new RegExp(`(?<=[\\p{L}\\p{N})])[ \\t]*(?:${EMOJI})+[ \\t]*(?=[¿¡A-ZÁÉÍÓÚÑ])`, 'gu'), '. ');
    t = t.replace(new RegExp(EMOJI, 'gu'), '');
    t = t.split('\n')
        .map(l => l.trim().replace(/^[-•·]\s*/, ''))
        .filter(l => /[\p{L}\p{N}]/u.test(l))
        .map(l => (/[.!?…:;,]$/.test(l) ? l : `${l}.`))
        .join(' ');
    return t.replace(/\s+/g, ' ').replace(/\s+([.,!?;:])/g, '$1').trim();
}

/** Más de esto es que la voz se desbocó (la misma cuenta de los clips del video). */
function duracionTope(texto) {
    return texto.length / 11 + 1.5;
}

/**
 * La API devuelve un WAV completo (encabezado RIFF, bloque data y metadatos). Si
 * todo se trata como muestras, el encabezado suena como clic y los metadatos
 * como chirrido. Regresa solo las muestras; si no es WAV, lo deja igual.
 */
function soloMuestras(buf) {
    if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF') return buf;
    let i = 12;
    while (i + 8 <= buf.length) {
        const id = buf.toString('ascii', i, i + 4);
        const tam = buf.readUInt32LE(i + 4);
        if (id === 'data') return buf.subarray(i + 8, i + 8 + tam);
        i += 8 + tam + (tam & 1);
    }
    throw new Error('WAV sin bloque data');
}

async function llamarGemini(modelo, cuerpo, { apiKey, fetchFn, plazoMs }) {
    const r = await fetchFn(`${API}/models/${modelo}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(cuerpo),
        signal: AbortSignal.timeout(plazoMs),
    });
    if (!r.ok) {
        const detalle = await r.text().catch(() => '');
        throw new Error(`${modelo} respondió ${r.status} ${detalle.slice(0, 160)}`);
    }
    return r.json();
}

/** Texto → muestras PCM de 16 bits mono, con su tasa. */
async function sintetizar(texto, { apiKey, fetchFn = fetch, plazoMs = PLAZO_VOZ_MS } = {}) {
    const j = await llamarGemini(MODELO_VOZ, {
        contents: [{ parts: [{ text: ESTILO + texto }] }],
        generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOZ } } },
        },
    }, { apiKey, fetchFn, plazoMs });
    const parte = j?.candidates?.[0]?.content?.parts?.find(p => p?.inlineData?.data);
    if (!parte) throw new Error('la voz no trajo audio');
    const tasa = Number(/rate=(\d+)/.exec(parte.inlineData.mimeType || '')?.[1]) || 24000;
    return { pcm: soloMuestras(Buffer.from(parte.inlineData.data, 'base64')), tasa, uso: j.usageMetadata };
}

/** PCM → nota de voz de WhatsApp (Ogg Opus, mono). */
function aNotaDeVoz(pcm, tasa, { spawnFn = spawn, plazoMs = PLAZO_FFMPEG_MS } = {}) {
    return new Promise((resolve, reject) => {
        const p = spawnFn('ffmpeg', ['-hide_banner', '-loglevel', 'error',
            '-f', 's16le', '-ar', String(tasa), '-ac', '1', '-i', 'pipe:0',
            '-c:a', 'libopus', '-b:a', '32k', '-application', 'voip', '-ar', '48000', '-ac', '1',
            '-f', 'ogg', 'pipe:1']);
        const salida = [];
        let error = '';
        const reloj = setTimeout(() => { p.kill('SIGKILL'); reject(new Error('ffmpeg tardó demasiado')); }, plazoMs);
        p.stdout.on('data', d => salida.push(d));
        p.stderr.on('data', d => { error += d; });
        p.on('error', e => { clearTimeout(reloj); reject(e); });
        p.on('close', codigo => {
            clearTimeout(reloj);
            if (codigo === 0 && salida.length) resolve(Buffer.concat(salida));
            else reject(new Error(`ffmpeg salió con ${codigo}: ${error.slice(0, 160)}`));
        });
        p.stdin.on('error', () => {});
        p.stdin.end(pcm);
    });
}

const ESQUEMA_REVISION = {
    type: 'OBJECT',
    properties: {
        transcripcion: { type: 'STRING' },
        coincide: { type: 'BOOLEAN' },
        diferencia: { type: 'STRING' },
    },
    required: ['transcripcion', 'coincide'],
};

/** Escucha la nota y dice si dice lo mismo que el texto, ni más ni menos. */
async function revisar(nota, texto, { apiKey, fetchFn = fetch, plazoMs = PLAZO_REVISION_MS } = {}) {
    const j = await llamarGemini(MODELO_REVISION, {
        contents: [{ parts: [
            { text: 'Escucha el audio y compáralo con el TEXTO que se debía leer. Transcribe el audio. coincide es true '
                + 'si el audio dice las mismas palabras que el texto: nada agregado (tampoco muletillas como «bueno», '
                + '«listo» o «este»), nada quitado y nada cambiado, con los mismos productos, cantidades y precios. NO '
                + 'cuentan: la entonación (aunque una pregunta no suene a pregunta), las pausas, los signos de puntuación '
                + 'ni que un número se diga con letra o con cifra. En diferencia escribe solo las palabras agregadas, '
                + 'quitadas o cambiadas.\n\nTEXTO:\n' + texto },
            { inlineData: { mimeType: 'audio/ogg', data: nota.toString('base64') } },
        ] }],
        generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: ESQUEMA_REVISION,
            thinkingConfig: thinkingConfigPara(MODELO_REVISION),
        },
    }, { apiKey, fetchFn, plazoMs });
    const crudo = j?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
    let r = {};
    try { r = JSON.parse(crudo); } catch { /* sin JSON = no coincide */ }
    return { coincide: r.coincide === true, transcripcion: r.transcripcion || '', diferencia: r.diferencia || '', uso: j.usageMetadata };
}

/**
 * Manda `parte` como nota de voz. Regresa true si la nota salió; false si hay que
 * mandar el texto (no se puede decir, falló, tardó o no coincidió). Nunca lanza.
 *
 * @param {string} parte
 * @param {object} d
 * @param {string} d.apiKey
 * @param {(nota: Buffer) => Promise<void>} d.enviar     manda la nota (ya como nota de voz)
 * @param {() => Promise<void>} [d.grabando]              «grabando audio…» en el chat
 * @param {(modelo: string, r: object) => void} [d.registrarUso]
 * @param {string} [d.etiqueta]                           para el log
 */
async function mandarComoNota(parte, d) {
    const { apiKey, enviar, grabando, registrarUso, etiqueta = '', fetchFn = fetch, spawnFn = spawn,
        log = console, ahora = Date.now } = d;
    if (!apiKey || !sePuedeDecir(parte)) return false;
    const texto = textoParaVoz(parte);
    if (!texto) return false;
    const inicio = ahora();
    try {
        if (grabando) grabando().catch(() => {});
        for (let intento = 1; intento <= INTENTOS; intento++) {
            const resta = PLAZO_TOTAL_MS - (ahora() - inicio);
            if (resta < MINIMO_PARA_INTENTAR_MS) break;
            const voz = await sintetizar(texto, { apiKey, fetchFn, plazoMs: Math.min(PLAZO_VOZ_MS, resta) });
            if (registrarUso) registrarUso(MODELO_VOZ, { usageMetadata: voz.uso });
            const segundos = voz.pcm.length / 2 / voz.tasa;
            if (segundos > duracionTope(texto)) {
                log.log(`🎙️ ${etiqueta} voz de ${segundos.toFixed(1)} s para ${texto.length} letras: se descarta (intento ${intento})`);
                continue;
            }
            const nota = await aNotaDeVoz(voz.pcm, voz.tasa, { spawnFn });
            const rev = await revisar(nota, texto, { apiKey, fetchFn,
                plazoMs: Math.max(3000, Math.min(PLAZO_REVISION_MS, PLAZO_TOTAL_MS - (ahora() - inicio))) });
            if (registrarUso) registrarUso(MODELO_REVISION, { usageMetadata: rev.uso });
            if (!rev.coincide) {
                log.log(`🎙️ ${etiqueta} la voz no dijo lo mismo (intento ${intento}): ${rev.diferencia || rev.transcripcion}`.slice(0, 400));
                continue;
            }
            await enviar(nota);
            log.log(`🎙️ ${etiqueta} contestó con voz (${segundos.toFixed(1)} s, ${((ahora() - inicio) / 1000).toFixed(1)} s en prepararla)`);
            return true;
        }
        log.log(`🎙️ ${etiqueta} sin nota de voz a tiempo: va en texto`);
        return false;
    } catch (e) {
        log.error(`🎙️ ${etiqueta} la nota de voz falló, va en texto: ${e.message}`);
        return false;
    }
}

module.exports = {
    prendida,
    vinoConVoz,
    sePuedeDecir,
    enPesos,
    textoParaVoz,
    duracionTope,
    soloMuestras,
    sintetizar,
    aNotaDeVoz,
    revisar,
    mandarComoNota,
    MARCA_NOTA_DE_VOZ,
    MIME_NOTA,
    MODELO_VOZ,
    MODELO_REVISION,
    VOZ,
};

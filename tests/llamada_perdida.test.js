// Llamada de WhatsApp que nadie contestó → el bot le escribe al cliente.
// Las marcas call_log imitan las que guarda WhatsApp Web 2.3000.1055
// (callOutcome: Missed, AcceptedElsewhere, Completed, Rejected).
const test = require('node:test');
const assert = require('node:assert');

const {
    crearAvisoLlamadaPerdida, textoAviso, resultadoDe,
    MENSAJE_ABIERTO, ENFRIAMIENTO_MS, ANTIGUEDAD_MAX_S, INTENTOS_RESULTADO,
} = require('../src/bot/llamada_perdida');

const CHAT = 'cliente-de-prueba@lid';
const AHORA = 1_800_000_000_000;
const CERRADO = '¡Hola! 👋 Por el momento estamos *cerrados* 🔒\n\nNuestro horario es de 6:00 PM a 11:59 PM.';
const PAUSA = '¡Hola! 🌮 Por hoy se nos terminaron los tacos.';

/** Marca call_log como la entrega whatsapp-web.js. */
function marca(resultado, { haceS = 5 } = {}) {
    return {
        type: 'call_log',
        timestamp: Math.floor(AHORA / 1000) - haceS,
        id: { _serialized: `false_${CHAT}_ABC` },
        _data: resultado === undefined ? {} : { callOutcome: resultado },
    };
}

function armar({ releido, abierto = true, pausa = false, falla = 0 } = {}) {
    const enviados = [];
    const relecturas = [];
    const reloj = { t: AHORA };
    let fallas = falla;
    const aviso = crearAvisoLlamadaPerdida({
        releer: async (m) => {
            relecturas.push(m.id._serialized);
            if (releido instanceof Error) throw releido;
            return releido === undefined ? m : releido;
        },
        enviar: async (chatId, texto) => {
            if (fallas > 0) { fallas--; throw new Error('Chrome se cayó'); }
            enviados.push({ chatId, texto });
        },
        estaAbierto: () => abierto,
        pausaGlobal: () => pausa,
        mensajeCerrado: () => CERRADO,
        mensajePausa: PAUSA,
        log: () => {},
        ahora: () => reloj.t,
        esperar: async () => {},
    });
    return { aviso, enviados, relecturas, reloj };
}

test('llamada perdida en horario: le escribe para que pida por mensaje', async () => {
    const { aviso, enviados } = armar();
    const r = await aviso.manejar(marca('Missed'), CHAT);
    assert.deepStrictEqual(r, { avisado: true, motivo: null });
    assert.deepStrictEqual(enviados, [{ chatId: CHAT, texto: MENSAJE_ABIERTO }]);
});

test('contestada en el celular, terminada o colgada a mano: no le escribe', async () => {
    for (const resultado of ['AcceptedElsewhere', 'Completed', 'Rejected']) {
        const { aviso, enviados } = armar();
        const r = await aviso.manejar(marca(resultado), CHAT);
        assert.strictEqual(r.avisado, false, resultado);
        assert.strictEqual(r.motivo, resultado);
        assert.strictEqual(enviados.length, 0, resultado);
    }
});

test('la marca llega sin resultado y al releer ya dice Missed: le escribe', async () => {
    const { aviso, enviados, relecturas } = armar({ releido: { _data: { callOutcome: 'Missed' } } });
    const r = await aviso.manejar(marca(undefined), CHAT);
    assert.strictEqual(r.avisado, true);
    assert.strictEqual(relecturas.length, 1);
    assert.strictEqual(enviados.length, 1);
});

test('releer manda el resultado nuevo: perdida que terminó contestada no lleva mensaje', async () => {
    const { aviso, enviados } = armar({ releido: { _data: { callOutcome: 'AcceptedElsewhere' } } });
    const r = await aviso.manejar(marca('Missed'), CHAT);
    assert.strictEqual(r.avisado, false);
    assert.strictEqual(enviados.length, 0);
});

test('si releer truena se queda con lo que traía la marca', async () => {
    const { aviso, enviados } = armar({ releido: new Error('pestaña cerrada') });
    const r = await aviso.manejar(marca('Missed'), CHAT);
    assert.strictEqual(r.avisado, true);
    assert.strictEqual(enviados.length, 1);
});

test('nunca llega el resultado: deja de releer y no escribe', async () => {
    const { aviso, enviados, relecturas } = armar({ releido: { _data: {} } });
    const r = await aviso.manejar(marca(undefined), CHAT);
    assert.deepStrictEqual(r, { avisado: false, motivo: 'sin resultado' });
    assert.strictEqual(relecturas.length, INTENTOS_RESULTADO);
    assert.strictEqual(enviados.length, 0);
});

test('marca vieja de la sincronización al reconectar: ni la relee', async () => {
    const { aviso, enviados, relecturas } = armar();
    const r = await aviso.manejar(marca('Missed', { haceS: ANTIGUEDAD_MAX_S + 1 }), CHAT);
    assert.deepStrictEqual(r, { avisado: false, motivo: 'marca vieja' });
    assert.strictEqual(relecturas.length, 0);
    assert.strictEqual(enviados.length, 0);
});

test('marca a los 10 minutos justos todavía se contesta', async () => {
    const { aviso, enviados } = armar();
    await aviso.manejar(marca('Missed', { haceS: ANTIGUEDAD_MAX_S }), CHAT);
    assert.strictEqual(enviados.length, 1);
});

test('llama tres veces seguidas: un solo mensaje; pasada media hora, otro', async () => {
    const { aviso, enviados, reloj } = armar();
    await aviso.manejar(marca('Missed'), CHAT);
    reloj.t += 60_000;
    const r2 = await aviso.manejar(marca('Missed', { haceS: 0 }), CHAT);
    reloj.t += 60_000;
    await aviso.manejar(marca('Missed', { haceS: 0 }), CHAT);
    assert.strictEqual(r2.motivo, 'ya se le escribió');
    assert.strictEqual(enviados.length, 1);

    reloj.t = AHORA + ENFRIAMIENTO_MS;
    await aviso.manejar(marca('Missed', { haceS: -ENFRIAMIENTO_MS / 1000 }), CHAT);
    assert.strictEqual(enviados.length, 2);
});

test('el enfriamiento es por chat: otro cliente sí recibe su mensaje', async () => {
    const { aviso, enviados } = armar();
    await aviso.manejar(marca('Missed'), CHAT);
    await aviso.manejar(marca('Missed'), 'otro-cliente@lid');
    assert.deepStrictEqual(enviados.map(e => e.chatId), [CHAT, 'otro-cliente@lid']);
});

test('dos marcas de la misma llamada a la vez: un solo mensaje', async () => {
    const { aviso, enviados } = armar();
    const [a, b] = await Promise.all([
        aviso.manejar(marca('Missed'), CHAT),
        aviso.manejar(marca('Missed'), CHAT),
    ]);
    assert.strictEqual(enviados.length, 1);
    assert.deepStrictEqual([a.avisado, b.avisado].sort(), [false, true]);
});

test('si el envío falla, la siguiente llamada lo vuelve a intentar', async () => {
    const { aviso, enviados } = armar({ falla: 1 });
    await assert.rejects(aviso.manejar(marca('Missed'), CHAT), /Chrome se cayó/);
    const r = await aviso.manejar(marca('Missed'), CHAT);
    assert.strictEqual(r.avisado, true);
    assert.strictEqual(enviados.length, 1);
});

test('cerrado: avisa que vio la llamada y da el horario, sin doble saludo', async () => {
    const { aviso, enviados } = armar({ abierto: false });
    await aviso.manejar(marca('Missed'), CHAT);
    const texto = enviados[0].texto;
    assert.match(texto, /^¡Hola! 👋 Vimos tu llamada 📞\n\nPor el momento estamos \*cerrados\*/);
    assert.strictEqual(texto.match(/¡Hola!/g).length, 1);
    assert.doesNotMatch(texto, /escríbeme qué se te antoja/);
});

test('se acabaron los insumos: manda el aviso de pausa, no invita a pedir', async () => {
    const { aviso, enviados } = armar({ pausa: true });
    await aviso.manejar(marca('Missed'), CHAT);
    assert.strictEqual(enviados[0].texto, PAUSA);
});

test('número de prueba fuera de horario: recibe el mensaje de horario abierto', async () => {
    const { aviso, enviados } = armar({ abierto: false });
    await aviso.manejar(marca('Missed'), CHAT, { esPrueba: true });
    assert.strictEqual(enviados[0].texto, MENSAJE_ABIERTO);
});

test('textoAviso y resultadoDe con datos raros no truenan', () => {
    assert.strictEqual(resultadoDe(null), null);
    assert.strictEqual(resultadoDe({}), null);
    assert.strictEqual(resultadoDe({ callOutcome: 'Missed' }), 'Missed');
    const texto = textoAviso({ abierto: false, pausa: false, mensajeCerrado: () => 'Hoy lunes descansamos', mensajePausa: PAUSA });
    assert.strictEqual(texto, '¡Hola! 👋 Vimos tu llamada 📞\n\nHoy lunes descansamos');
});

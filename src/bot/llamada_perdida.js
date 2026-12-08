// 📞 LLAMADA PERDIDA → MENSAJE
//
// Las llamadas de WhatsApp suenan normal en el celular de la taquería. Si nadie
// contesta, WhatsApp deja en el chat una marca tipo `call_log` con
// `callOutcome: 'Missed'`, y entonces el bot le escribe al cliente para que
// pida por mensaje. Las demás marcas no llevan mensaje:
// 'AcceptedElsewhere' (la contestaron en el celular), 'Completed' o
// 'Rejected' (alguien la colgó a mano).
//
// Las marcas llegan por escucha_llamadas.js, no por message_create. Se relee
// la marca tras una pausa antes de decidir, por si su resultado cambia.

const RESULTADO_PERDIDA = 'Missed';

const ESPERA_RESULTADO_MS = 4000;        // pausa antes de releer la marca
const INTENTOS_RESULTADO = 4;            // relecturas mientras no haya resultado
const ENFRIAMIENTO_MS = 30 * 60 * 1000;  // un solo mensaje por chat cada 30 min, aunque llame varias veces
const ANTIGUEDAD_MAX_S = 10 * 60;        // marcas viejas (sincronización al reconectar) no se contestan

const MENSAJE_ABIERTO =
    '¡Hola! 👋 Vimos tu llamada pero no alcanzamos a contestar 🙏\n\n' +
    'Aquí mismo te tomo tu pedido: escríbeme qué se te antoja 🌮';
const INTRO_CERRADO = '¡Hola! 👋 Vimos tu llamada 📞';

/** El resultado de la llamada según la marca, o null si todavía no lo trae. */
function resultadoDe(msg) {
    if (!msg) return null;
    const datos = msg._data || msg;
    return datos.callOutcome || null;
}

/**
 * El texto para el cliente. Cerrado: el mismo aviso de horario que reciben
 * los mensajes fuera de horario, sin repetir el saludo.
 */
function textoAviso({ abierto, pausa, mensajeCerrado, mensajePausa }) {
    if (!abierto) {
        const cuerpo = String(mensajeCerrado()).replace(/^¡Hola!\s*👋\s*/, '');
        return `${INTRO_CERRADO}\n\n${cuerpo}`;
    }
    if (pausa) return mensajePausa;
    return MENSAJE_ABIERTO;
}

/**
 * @param {object} dep
 * @param {(msg) => Promise<object|null>} dep.releer   vuelve a leer la marca de la página
 * @param {(chatId, texto) => Promise<void>} dep.enviar manda el mensaje como bot
 * @param {() => boolean} dep.estaAbierto
 * @param {() => boolean} dep.pausaGlobal              se acabaron los insumos
 * @param {() => string} dep.mensajeCerrado
 * @param {string} dep.mensajePausa
 * @param {(texto) => void} [dep.log]
 */
function crearAvisoLlamadaPerdida({
    releer, enviar, estaAbierto, pausaGlobal, mensajeCerrado, mensajePausa,
    log = console.log,
    ahora = Date.now,
    esperar = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
    const ultimoAviso = new Map(); // chatId → ms del último mensaje
    const enCurso = new Set();     // chats con una marca en revisión

    function olvidarViejos(t) {
        for (const [chat, ms] of ultimoAviso) {
            if (t - ms >= ENFRIAMIENTO_MS) ultimoAviso.delete(chat);
        }
    }

    async function resultadoFinal(msg) {
        let resultado = resultadoDe(msg);
        for (let i = 0; i < INTENTOS_RESULTADO; i++) {
            await esperar(ESPERA_RESULTADO_MS);
            let fresco = null;
            try { fresco = await releer(msg); } catch (_) { /* se queda lo que traía */ }
            resultado = resultadoDe(fresco) || resultado;
            if (resultado) break;
        }
        return resultado;
    }

    /**
     * Revisa una marca de llamada y, si fue perdida, le escribe al cliente.
     * @returns {Promise<{avisado: boolean, motivo: string|null}>}
     */
    async function manejar(msg, chatId, { esPrueba = false } = {}) {
        const t = ahora();
        olvidarViejos(t);

        const edadS = t / 1000 - (Number(msg.timestamp) || 0);
        if (edadS > ANTIGUEDAD_MAX_S) return { avisado: false, motivo: 'marca vieja' };
        if (enCurso.has(chatId)) return { avisado: false, motivo: 'ya se está revisando' };
        if (ultimoAviso.has(chatId)) return { avisado: false, motivo: 'ya se le escribió' };

        enCurso.add(chatId);
        try {
            const resultado = await resultadoFinal(msg);
            if (resultado !== RESULTADO_PERDIDA) {
                log(`📞 Llamada de ${chatId}: ${resultado || 'sin resultado'} — no se le escribe`);
                return { avisado: false, motivo: resultado || 'sin resultado' };
            }

            const texto = textoAviso({
                abierto: esPrueba || estaAbierto(),
                pausa: pausaGlobal(),
                mensajeCerrado,
                mensajePausa,
            });
            ultimoAviso.set(chatId, ahora());
            try {
                await enviar(chatId, texto);
            } catch (e) {
                ultimoAviso.delete(chatId); // que la próxima llamada sí lo intente
                throw e;
            }
            log(`📞 Llamada perdida de ${chatId}: se le escribió`);
            return { avisado: true, motivo: null };
        } finally {
            enCurso.delete(chatId);
        }
    }

    return { manejar };
}

module.exports = {
    crearAvisoLlamadaPerdida,
    textoAviso,
    resultadoDe,
    MENSAJE_ABIERTO,
    ESPERA_RESULTADO_MS,
    INTENTOS_RESULTADO,
    ENFRIAMIENTO_MS,
    ANTIGUEDAD_MAX_S,
};

// 👂 ESCUCHA DE LLAMADAS EN WHATSAPP WEB
//
// whatsapp-web.js no entrega las marcas de llamada (`call_log`): WhatsApp Web
// 2.3000.1055 las mete a la colección con isNewMsg vacío y resultado
// 'Ongoing', y las marca como nuevas un segundo después. La librería solo
// revisa isNewMsg en el instante del alta, así que las descarta. Medido el
// 18-nov-2026: alta 'Ongoing' → isNewMsg true a 1 s → 'Missed' a los ~46 s.
//
// Por eso se escucha directo en la página el cambio de `callOutcome` y se le
// pasa a Node por una función expuesta. La página se recarga a veces; el bot
// vuelve a instalar la escucha en cada 'ready' (whatsapp-web.js lo emite tras
// reinyectar).

const NOMBRE_FUNCION = 'onLlamadaTerminada';

// Corre dentro de WhatsApp Web. Idempotente por página: una recarga trae
// window nuevo y la bandera se va con él.
const GUION_ESCUCHA = `(() => {
    if (window.__escuchaLlamadas) return 'ya estaba';
    const Msg = window.require('WAWebCollections').Msg;
    const avisar = (m) => {
        try {
            if (!m || m.type !== 'call_log' || !m.id || m.id.fromMe) return;
            const resultado = m.callOutcome;
            if (!resultado || resultado === 'Ongoing') return;
            window.${NOMBRE_FUNCION}({
                chatId: String(m.id.remote),
                msgId: m.id.toString(),
                t: m.t,
                resultado,
            });
        } catch (e) { /* una marca rara no debe tumbar la colección */ }
    };
    Msg.on('change:callOutcome', avisar);
    Msg.on('add', avisar); // marcas que llegan ya terminadas
    window.__escuchaLlamadas = true;
    return 'instalada';
})()`;

/**
 * @param {object} dep
 * @param {(datos: {chatId, msgId, t, resultado}) => void} dep.alTerminar
 * @param {(texto) => void} [dep.log]
 */
function crearEscuchaLlamadas({ alTerminar, log = console.log }) {
    let expuesta = false;

    function recibir(datos) {
        try {
            alTerminar(datos);
        } catch (e) {
            log(`📞 Error al recibir una llamada: ${e.message}`);
        }
    }

    /** Instala la escucha en la página. Llamarlo en cada 'ready'. */
    async function instalar(page) {
        if (!expuesta) {
            const existe = await page.evaluate(
                (nombre) => typeof window[nombre] === 'function', NOMBRE_FUNCION,
            );
            if (!existe) await page.exposeFunction(NOMBRE_FUNCION, recibir);
            expuesta = true;
        }
        const estado = await page.evaluate(GUION_ESCUCHA);
        log(`📞 Escucha de llamadas: ${estado}`);
        return estado;
    }

    return { instalar, recibir };
}

module.exports = { crearEscuchaLlamadas, GUION_ESCUCHA, NOMBRE_FUNCION };

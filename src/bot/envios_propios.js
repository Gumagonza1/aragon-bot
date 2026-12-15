'use strict';

/**
 * envios_propios.js
 * Todo lo que sale por `client.sendMessage` de este proceso es nuestro: la IA,
 * la cola de entregas (tacos-api, la página, la app del repartidor, CoDi,
 * calificar…), el aviso de llamada perdida, las promociones, los avisos al
 * admin. Ninguno de esos ecos debe pausar el chat.
 *
 * WhatsApp devuelve cada saliente como `message_create` con `fromMe`, y el bot
 * pausa el chat si no reconoce el texto como suyo ("admin respondió
 * manualmente"). Hasta el 11-dic-2026 cada sitio que enviaba tenía que anotar
 * su texto a mano; la cola de entregas no lo hacía y cada aviso de tacos-api
 * pausaba al cliente (15 chats esa noche). Además el eco llega ANTES de que
 * `sendMessage` resuelva, así que anotar después del envío no sirve.
 *
 * Por eso se envuelve `client.sendMessage` una sola vez: el texto (o el caption
 * de una foto) y la hora del envío se anotan antes de mandar. `msg.reply` y
 * `chat.sendMessage` pasan por `client.sendMessage`, así que también quedan
 * cubiertos. Lo único que sigue pausando es una persona escribiendo desde el
 * WhatsApp del bot.
 */

const MARCA_INSTALADO = Symbol.for('aragon.enviosPropios');

/**
 * El texto que WhatsApp devolverá como `body` del eco.
 * @param {*} contenido  string, MessageMedia, Location…
 * @param {object} [opciones]
 * @returns {string}
 */
function textoDelEnvio(contenido, opciones) {
    if (typeof contenido === 'string') return contenido.trim();
    if (opciones && typeof opciones.caption === 'string') return opciones.caption.trim();
    return '';
}

/**
 * @param {object} client  el Client de whatsapp-web.js
 * @param {object} deps
 * @param {(texto: string) => void} deps.registrarTexto  anota el texto como del bot
 * @param {(chatId: string) => void} deps.marcarEnvio    abre la ventana de gracia del chat
 * @returns {object} el mismo client
 */
function instalarEnviosPropios(client, { registrarTexto, marcarEnvio }) {
    if (client[MARCA_INSTALADO]) return client;
    const original = client.sendMessage.bind(client);
    client.sendMessage = function sendMessagePropio(chatId, contenido, opciones) {
        const texto = textoDelEnvio(contenido, opciones);
        if (texto) registrarTexto(texto);
        marcarEnvio(chatId);
        return original(chatId, contenido, opciones);
    };
    client[MARCA_INSTALADO] = true;
    return client;
}

module.exports = { instalarEnviosPropios, textoDelEnvio };

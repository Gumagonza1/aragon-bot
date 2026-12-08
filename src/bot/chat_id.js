'use strict';

/**
 * chat_id.js
 * Arma el destino de WhatsApp (`chatId`) a partir del identificador que traiga la
 * cola de entregas.
 *
 * POR QUÉ EXISTE
 * --------------
 * WhatsApp entrega los mensajes con un **LID** (`72222222222594@lid`), un id
 * anónimo que NO es el teléfono. La cola de entregas guarda lo que venga en el
 * chat, así que muchas filas traen el LID en la columna `telefono`.
 *
 * El código anterior hacía:
 *
 *     const chatId = `${tel.length === 10 ? '521' + tel : tel}@c.us`;
 *
 * Con 10 dígitos acertaba. Con un LID le pegaba `@c.us` y armaba un chat que no
 * existe. Y ahí está lo caro: `client.sendMessage()` NO truena con un JID
 * inventado — la cola marca `enviado=1` en su `finally`, el log dice "enviado" y
 * el cliente nunca recibe nada. Falla callado. Así estuvieron 159 de 198 entregas
 * activas: solo funcionaban los clientes cuyo chat todavía llegaba por teléfono.
 *
 * EL CRITERIO
 * -----------
 * Un número mexicano trae 10 dígitos (local) o 12-13 con lada de país
 * (`52`/`521` + 10). Los LIDs que emite WhatsApp son de 14-15. E.164 permite
 * hasta 15 dígitos, así que el largo no es una prueba perfecta — por eso se
 * consulta primero `lidMap`, que el bot llena resolviendo el contacto real
 * (`msg.getContact()`), y el largo solo decide cuando el mapa no sabe.
 *
 * El respaldo a `@lid` importa: `lidMap` vive en memoria y se reconstruye con el
 * tráfico, así que al reiniciar el bot está vacío. Sin respaldo, toda entrega
 * registrada antes del reinicio volvería a perderse. Mandar al `@lid` funciona:
 * es el mismo sufijo con el que el bot ya le contesta a esos chats.
 */

// Un LID nunca es esto; un teléfono mexicano siempre.
const LARGO_LOCAL     = 10;   // 6671234567
const LARGO_MAX_TEL   = 13;   // 5216671234567

/**
 * @param {string} identificador — teléfono o LID, con o sin basura no numérica
 * @param {Object<string,string>} lidMap — `"<lid>@lid"` → `"<telefono>@c.us"`
 * @returns {string} chatId listo para `client.sendMessage()`
 */
function construirChatId(identificador, lidMap = {}) {
    const digitos = String(identificador ?? '').replace(/\D/g, '');
    if (!digitos) throw new Error('chat_id: identificador vacío');

    // El mapa manda: si el bot ya resolvió este LID, el teléfono real es mejor
    // destino que el LID — es el chat canónico y sobrevive a que WhatsApp rote
    // el id anónimo. Se ignora un "self-map" (LID → mismo número @c.us): eso pasa
    // cuando getContact() no traía teléfono y se guardó el propio LID; ese @c.us
    // no existe y sendMessage falla callado. Mejor caer al @lid de abajo.
    const porMapa = lidMap[`${digitos}@lid`];
    if (porMapa && porMapa.replace(/\D/g, '') !== digitos) return porMapa;

    if (digitos.length === LARGO_LOCAL)   return `521${digitos}@c.us`;
    if (digitos.length <= LARGO_MAX_TEL)  return `${digitos}@c.us`;

    // Más largo que cualquier teléfono con lada: es un LID que el mapa todavía
    // no conoce. Se manda al @lid en vez de inventar un @c.us que no existe.
    return `${digitos}@lid`;
}

/**
 * Devuelve el número con el que se debe identificar al cliente en TODO lo que no
 * es WhatsApp: el recibo de Loyverse, la entrega que se registra y el aviso al
 * admin. Antes se sacaba con `chatId.replace('@c.us','').replace('@lid','')`, que
 * con un chat por LID deja el LID: por eso los recibos traen `72222222222594` en
 * vez del teléfono, aunque el bot ya había resuelto el contacto.
 *
 * Si el mapa todavía no conoce el LID devuelve el LID, igual que antes — no se
 * puede inventar un teléfono. Es el mismo comportamiento de hoy, nunca peor.
 *
 * @param {string} identificador — chatId (`<n>@c.us` / `<n>@lid`), teléfono o LID
 * @param {Object<string,string>} lidMap — `"<lid>@lid"` → `"<telefono>@c.us"`
 * @returns {string} solo dígitos: el teléfono real si se pudo resolver
 */
function resolverTelefono(identificador, lidMap = {}) {
    return construirChatId(identificador, lidMap).replace(/@.*$/, '');
}

module.exports = { construirChatId, resolverTelefono, LARGO_LOCAL, LARGO_MAX_TEL };

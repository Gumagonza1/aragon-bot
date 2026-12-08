'use strict';

/**
 * enviar_archivo.js
 * Manda un archivo (PDF, imagen) a los admins por WhatsApp.
 *
 * Antes vivía dentro de index.js con un `catch (e) {}` vacío: si el envío
 * fallaba no quedaba rastro. Desde sep-2026 whatsapp-web.js 1.34.7 truena al
 * mandar cualquier archivo ("Data passed to getter must include an id
 * property"), y el único que se manda por aquí es el reporte mensual de
 * retención, cuyo texto trae la instrucción "autorizo las promociones". Sin
 * el archivo, el admin nunca se enteraba de que había promociones esperando.
 *
 * Ahora cada falla queda en el log y el admin que no recibió el archivo recibe
 * al menos el texto, con una nota de qué pasó.
 */

// Lo que cabe del error en la nota al admin; el completo va al log.
const MAX_MOTIVO = 120;

/** Texto que recibe el admin cuando el archivo no salió. */
function textoDeRespaldo(filename, caption, error) {
    const motivo = String(error?.message || error).slice(0, MAX_MOTIVO);
    const aviso = `⚠️ No pude adjuntar *${filename}* (${motivo}).`;
    return caption ? `${aviso}\n\n${caption}` : aviso;
}

/**
 * Crea la función enviarArchivo(filePath, filename, caption) que usa autonomo.js.
 * Devuelve cuántos admins recibieron el archivo. Si el archivo no se puede
 * leer, lanza igual que antes: quien la llama ya avisa de ese error.
 *
 * @param {object}   deps
 * @param {{ sendMessage: Function }} deps.client  Cliente de whatsapp-web.js.
 * @param {{ fromFilePath: Function }} deps.MessageMedia
 * @param {string[]} deps.admins    Chats de los admins (@c.us).
 * @param {Function} deps.logError
 */
function crearEnviarArchivo({ client, MessageMedia, admins, logError }) {
    return async function enviarArchivo(filePath, filename, caption) {
        const media = MessageMedia.fromFilePath(filePath);
        media.filename = filename;

        let enviados = 0;
        for (const admin of admins) {
            try {
                await client.sendMessage(admin, media, { caption });
                enviados++;
                continue;
            } catch (e) {
                logError(`❌ enviarArchivo [${filename}] a ${admin}: ${e.message}`);
                try {
                    await client.sendMessage(admin, textoDeRespaldo(filename, caption, e));
                } catch (e2) {
                    logError(`❌ enviarArchivo [${filename}] a ${admin}: tampoco salió el texto: ${e2.message}`);
                }
            }
        }
        return enviados;
    };
}

module.exports = { crearEnviarArchivo, textoDeRespaldo, MAX_MOTIVO };

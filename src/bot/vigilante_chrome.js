/**
 * vigilante_chrome.js — Cuenta los fallos seguidos del watchdog de WhatsApp.
 *
 * El watchdog le pregunta a Puppeteer por el estado cada pocos segundos. Si
 * Chrome murió, la pregunta truena. Antes eso solo se anotaba en el log y el
 * bot se quedaba ahí: marcaba /health en 503 y no volvía a intentar nada. El
 * 23-ago-2026 Chrome murió a las 09:40 y el bot siguió así 2.5 horas, con la
 * hora de abrir encima, hasta que alguien lo miró.
 *
 * Un fallo suelto no basta para tirar el proceso: getState() también truena
 * por un tirón de red o mientras WhatsApp reconecta solo. Se piden varios
 * seguidos, y basta un acierto para volver a empezar la cuenta.
 */

// Tres fallos seguidos, a 20 s cada uno, es un minuto sin respuesta. Chrome
// muerto no se cura solo; un tirón de red sí, y casi siempre en menos.
const FALLOS_PARA_RENDIRSE = 3;

function crearVigilante(limite = FALLOS_PARA_RENDIRSE) {
    let seguidos = 0;
    return {
        /** Puppeteer respondió: se borra la cuenta. */
        exito() {
            seguidos = 0;
        },
        /** Puppeteer no respondió. Devuelve true si ya hay que rendirse. */
        fallo() {
            seguidos += 1;
            return seguidos >= limite;
        },
        /** Fallos seguidos hasta ahora. Para el log. */
        seguidos() {
            return seguidos;
        },
    };
}

module.exports = { crearVigilante, FALLOS_PARA_RENDIRSE };

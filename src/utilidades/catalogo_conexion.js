// 🔌 CONEXIÓN AL CHROME DEL BOT
//
// Chrome corre con --remote-debugging-port=0; el puerto que eligió queda en
// DevToolsActivePort del perfil. Se entra por el protocolo de DevTools a la
// pestaña de WhatsApp Web y se evalúa código ahí (ver catalogo_pagina.js).
// Se ejecuta DENTRO del contenedor: el puerto es 127.0.0.1 del contenedor.

const fs = require('fs');
const WebSocket = require('/app/node_modules/ws');

const RUTA_PUERTO = '/data/session/DevToolsActivePort';
const TIEMPO_LIMITE_MS = 30000;

function puertoDepuracion() {
    return fs.readFileSync(RUTA_PUERTO, 'utf8').split('\n')[0].trim();
}

async function paginaWhatsApp(puerto) {
    const res = await fetch(`http://127.0.0.1:${puerto}/json/list`);
    const objetivos = await res.json();
    const pagina = objetivos.find(
        (o) => o.type === 'page' && o.url.includes('web.whatsapp.com'),
    );
    if (!pagina) throw new Error('no hay pestaña de WhatsApp Web abierta');
    return pagina;
}

/** Abre una sesión de evaluación contra la página viva. */
async function conectar() {
    const puerto = puertoDepuracion();
    const pagina = await paginaWhatsApp(puerto);
    const ws = new WebSocket(pagina.webSocketDebuggerUrl, { maxPayload: 64 * 1024 * 1024 });
    await new Promise((listo, falla) => {
        ws.once('open', listo);
        ws.once('error', falla);
    });

    let siguienteId = 0;
    const pendientes = new Map();
    ws.on('message', (datos) => {
        const msg = JSON.parse(datos);
        const espera = pendientes.get(msg.id);
        if (!espera) return;
        pendientes.delete(msg.id);
        espera(msg);
    });

    async function evaluar(expresion) {
        const id = ++siguienteId;
        const respuesta = await new Promise((listo, falla) => {
            const reloj = setTimeout(
                () => falla(new Error('la página no respondió a tiempo')),
                TIEMPO_LIMITE_MS,
            );
            pendientes.set(id, (m) => { clearTimeout(reloj); listo(m); });
            ws.send(JSON.stringify({
                id,
                method: 'Runtime.evaluate',
                params: { expression: expresion, awaitPromise: true, returnByValue: true },
            }));
        });
        const r = respuesta.result || {};
        if (r.exceptionDetails) {
            const e = r.exceptionDetails.exception || {};
            throw new Error(`en la página: ${e.description || e.value || 'error desconocido'}`);
        }
        return r.result && r.result.value;
    }

    return { evaluar, cerrar: () => ws.close() };
}


module.exports = { conectar };

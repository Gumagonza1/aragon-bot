'use strict';
// ─── APP DE ENTREGAS DEL REPARTIDOR ──────────────────────────────────────────
//
// El bot no habla con el servicio de entregas directo: pasa por tacos-api
// (/interno/*), que es quien tiene su token.

const http  = require('http');
const https = require('https');

const TIMEOUT_MS = 10_000;
// La consulta del ticket va antes de cada respuesta de la IA a un cliente con
// pedido confirmado: si entregas no contesta rápido, se sigue sin el dato.
const TIMEOUT_CONSULTA_MS = 4_000;

function crearCliente({ apiUrl, apiToken }) {
    function pedir(metodo, ruta, cuerpo, timeout = TIMEOUT_MS) {
        return new Promise((resolve, reject) => {
            const payload = cuerpo === undefined ? null : JSON.stringify(cuerpo);
            const url = new URL(ruta, apiUrl);
            const mod = url.protocol === 'https:' ? https : http;

            const req = mod.request(url, {
                method: metodo,
                headers: {
                    'x-api-token': apiToken,
                    ...(payload ? {
                        'Content-Type':   'application/json',
                        'Content-Length': Buffer.byteLength(payload),
                    } : {}),
                },
                timeout,
            }, (res) => {
                let body = '';
                res.on('data', c => body += c);
                res.on('end', () => {
                    if (res.statusCode >= 400) {
                        const err = new Error(`Entregas ${res.statusCode}: ${body}`);
                        err.status = res.statusCode;
                        return reject(err);
                    }
                    try { resolve(JSON.parse(body)); } catch { resolve(body); }
                });
            });
            req.on('error', reject);
            req.on('timeout', () => { req.destroy(); reject(new Error('Timeout entregas')); });
            if (payload) req.write(payload);
            req.end();
        });
    }
    const post = (ruta, cuerpo) => pedir('POST', ruta, cuerpo);

    return {
        /**
         * Registra un domicilio en la cola del repartidor.
         * @param {number|null} costoEnvio lo que se cobró de envío; es lo que la
         *        app le suma al repartidor como ganancia. null si no se sabe.
         */
        registrar(telefono, gpsCoords, receiptNumber, nombre, costoEnvio) {
            return post('/interno/crear-entrega', {
                telefono, gpsCoords, receiptNumber, nombre,
                costoEnvio: Number.isInteger(costoEnvio) ? costoEnvio : null,
            });
        },

        /**
         * El cliente confirmó un pedido para recoger: si tenía un domicilio en la
         * cola, el repartidor lo ve marcado. No cancela nada; él decide.
         * @returns {Promise<{marcadas:number}>}
         */
        avisarRecoger(telefono) {
            return post('/interno/aviso-entrega', { telefono, tipo: 'recoger' });
        },

        /**
         * Cómo va la entrega de un ticket: lo agregado a un pedido no lleva
         * envío mientras ese pedido no se entregue (ver bot/pedido_adicional.js).
         * @returns {Promise<{estado, salio, entregado}|null>} null si el ticket
         *          no tiene entrega; truena si no se pudo saber.
         */
        async estadoTicket(numero) {
            try {
                return await pedir('GET', `/interno/entrega-ticket/${encodeURIComponent(numero)}`,
                    undefined, TIMEOUT_CONSULTA_MS);
            } catch (err) {
                if (err.status === 404) return null;
                throw err;
            }
        },

        /**
         * Liga el segundo ticket al primero en la cola del repartidor: a la
         * misma entrega si sigue en la cocina; si no, una aparte sin envío.
         * @returns {Promise<{modo: 'ligada'|'nueva', entrega: object}>}
         */
        agregarTicket({ ticketPrincipal, receiptNumber, telefono, nombre, gpsCoords }) {
            return post('/interno/entrega-adicional',
                { ticketPrincipal, receiptNumber, telefono, nombre, gpsCoords });
        },
    };
}

module.exports = { crearCliente };

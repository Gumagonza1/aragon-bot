'use strict';
// ─── API INTERNA DE UBICACIONES ──────────────────────────────────────────────
//
// La usa el servicio de entregas (tacos-aragon-entregas), por la red interna
// (http://bot-tacos:3003), con el mismo token que el bot usa para hablarle a
// tacos-api (TACOS_API_TOKEN):
//
//   GET  /interno/ubicaciones/:telefono
//        → { lugares, gps, opciones }  — gps solo si el cliente tiene UN lugar;
//          con varios no se adivina (regla de Antonio, oct-2026): van en
//          `opciones` para que el repartidor escoja a cuál va (26-nov-2026).
//        Cuando el repartidor da de alta una entrega a mano con el número, y
//        cuando abre "Poner pin" en una entrega.
//
//   POST /interno/ubicaciones  { telefono, lat, lon }
//        → { nuevo, lugares } — el pin que puso o corrigió el repartidor queda
//          como lugar del cliente para los pedidos que vengan.
//
// El teléfono va como lo captura el repartidor: 10 dígitos, sin +52. También se
// acepta con lada (52 / 521) y, para entregas que el bot registró sin resolver
// el teléfono, el LID del chat.

const crypto = require('crypto');
const { elegirParaEntrega, opcionesParaRepartidor } = require('./ubicacion_guardada');
const { telefono10 } = require('../datos/ubicaciones_db');

const PREFIJO = '/interno/ubicaciones';
const CUERPO_MAX_BYTES = 2048;
const RE_LID = /^\d{14,15}$/;

function responder(res, status, cuerpo) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(cuerpo));
}

function tokenValido(recibido, esperado) {
    if (!recibido || !esperado) return false;
    const a = Buffer.from(String(recibido));
    const b = Buffer.from(String(esperado));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Teléfono (10 dígitos) o LID → llaves del cliente; null si no es ninguno. */
function clienteDe(valor) {
    const digitos = String(valor ?? '').replace(/\D/g, '');
    const telefono = telefono10(digitos);
    if (telefono) return { telefono };
    if (RE_LID.test(digitos)) return { memKey: digitos };
    return null;
}

function leerCuerpo(req) {
    return new Promise((resolve, reject) => {
        let cuerpo = '';
        req.on('data', parte => {
            cuerpo += parte;
            if (cuerpo.length > CUERPO_MAX_BYTES) { reject(new Error('demasiado grande')); req.destroy(); }
        });
        req.on('end', () => resolve(cuerpo));
        req.on('error', reject);
    });
}

/**
 * @param {object}   opts
 * @param {Function} opts.ubicaciones () => la tabla (crearUbicaciones) o null si no abrió
 * @param {string}   opts.token       token esperado en x-api-token
 * @returns {(req, res) => boolean} true si la petición era de esta API
 */
function crearApiUbicaciones({ ubicaciones, token }) {

    return function manejar(req, res) {
        if (!req.url || !req.url.startsWith(PREFIJO)) return false;

        if (!token) { responder(res, 503, { error: 'API de ubicaciones sin token configurado' }); return true; }
        if (!tokenValido(req.headers['x-api-token'], token)) { responder(res, 401, { error: 'No autorizado' }); return true; }
        const tabla = ubicaciones();
        if (!tabla) { responder(res, 503, { error: 'Tabla de ubicaciones no disponible' }); return true; }

        if (req.method === 'GET' && req.url.startsWith(`${PREFIJO}/`)) {
            const cliente = clienteDe(decodeURIComponent(req.url.slice(PREFIJO.length + 1)));
            if (!cliente) { responder(res, 400, { error: 'Teléfono inválido (10 dígitos)' }); return true; }
            try {
                const lugares = tabla.lugares(cliente);
                const { gps } = elegirParaEntrega({ lugares, conVarios: 'ninguno' });
                responder(res, 200, { lugares: lugares.length, gps, opciones: opcionesParaRepartidor(lugares) });
            } catch (e) {
                console.error('❌ API ubicaciones (consulta):', e.message);
                responder(res, 500, { error: 'Error leyendo ubicaciones' });
            }
            return true;
        }

        if (req.method === 'POST' && req.url === PREFIJO) {
            leerCuerpo(req).then(texto => {
                let datos;
                try { datos = JSON.parse(texto); } catch { return responder(res, 400, { error: 'JSON inválido' }); }
                const cliente = clienteDe(datos?.telefono);
                const lat = datos?.lat;
                const lon = datos?.lon;
                if (!cliente) return responder(res, 400, { error: 'Teléfono inválido (10 dígitos)' });
                if (typeof lat !== 'number' || typeof lon !== 'number' || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
                    return responder(res, 400, { error: '"lat" y "lon" deben ser números válidos' });
                }
                const r = tabla.registrarPin(cliente, { lat, lon, origen: 'repartidor' });
                console.log(`📍 Pin del repartidor para ${cliente.telefono || cliente.memKey}: ${r.nuevo ? 'lugar nuevo' : 'lugar corregido'} (${r.lugares} en total)`);
                responder(res, 200, r);
            }).catch(e => {
                console.error('❌ API ubicaciones (guardar):', e.message);
                if (!res.headersSent) responder(res, 400, { error: 'Petición inválida' });
            });
            return true;
        }

        responder(res, 404, { error: 'Ruta no encontrada' });
        return true;
    };
}

module.exports = { crearApiUbicaciones, clienteDe };

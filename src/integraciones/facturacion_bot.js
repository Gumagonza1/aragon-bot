// ═══════════════════════════════════════════════════════════════════════════
// MÓDULO DE FACTURACIÓN — DESACTIVADO
// Para activar: ver ACTIVAR_FACTURACION.md en la raíz del proyecto
// Sistema: tacos-aragon-api (Facturama PAC) en http://localhost:3001
// ═══════════════════════════════════════════════════════════════════════════

// const http = require('http');
//
// const FACTURACION_ACTIVA = false; // ← Cambiar a true para activar
// const API_BASE  = process.env.TACOS_API_URL   || 'http://localhost:3001';
// const API_TOKEN = process.env.TACOS_API_TOKEN  || '';
//
// /**
//  * Llama a POST /api/facturar en tacos-aragon-api.
//  * @param {string|number} ticketNumero  — Número de recibo de Loyverse
//  * @param {{ rfc, nombre, email, codigoPostal, regimenFiscal, usoCFDI }} datosCliente
//  */
// async function solicitarFactura(ticketNumero, datosCliente) {
//     const body = JSON.stringify({ ticket_numero: String(ticketNumero), cliente: datosCliente });
//     return new Promise((resolve, reject) => {
//         const options = {
//             hostname: 'localhost',
//             port:     3001,
//             path:     '/api/facturar',
//             method:   'POST',
//             headers: {
//                 'Content-Type':   'application/json',
//                 'x-api-token':    API_TOKEN,
//                 'Content-Length': Buffer.byteLength(body),
//             },
//         };
//         const req = http.request(options, (res) => {
//             let data = '';
//             res.on('data', chunk => data += chunk);
//             res.on('end', () => {
//                 try { resolve(JSON.parse(data)); }
//                 catch(e) { reject(new Error('Respuesta inválida de la API de facturación')); }
//             });
//         });
//         req.on('error', reject);
//         req.write(body);
//         req.end();
//     });
// }
//
// module.exports = { FACTURACION_ACTIVA, solicitarFactura };

// Exportar vacío mientras está desactivado — no interfiere con el bot
module.exports = {};

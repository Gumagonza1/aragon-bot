// 💰 PRECIOS VIGENTES DE LOYVERSE PARA LA IA Y PARA EL RECIBO
//
// Los precios buenos son los de Loyverse (regla de Antonio). El bot los usa en
// dos lados y los dos tienen que decir lo mismo:
//   1. La carta que se le da a la IA (menuRaw en index.js): con eso cotiza y
//      escribe el total que ve el cliente.
//   2. El mapa de productos de loyverse.js (ITEMS_MAP): con eso se registra el
//      recibo, que es el que se imprime y el que entra a caja.
//
// Hasta el 17-nov-2026 solo se refrescaba el primero. El recibo seguía con los
// precios de menu.csv del día que arrancó el bot: el cliente veía Taco de asada
// a $49 y el ticket impreso decía $45.
//
// Aquí no hay estado: leer de Loyverse y aplicar a cada lado. Separado para
// poder probarlo sin red.

const https = require('https');
const { precioDeVariante } = require('../utilidades/precios_catalogo');

const LOYVERSE_HOST = 'api.loyverse.com';
const LOYVERSE_ITEMS_LIMITE = 250;      // máximo por página de GET /items
const LOYVERSE_PAGINAS_MAX = 10;        // tope de seguridad contra un cursor que no acaba

function pedirPagina(token, cursor) {
    const query = `limit=${LOYVERSE_ITEMS_LIMITE}` + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : '');
    return new Promise((resolve, reject) => {
        https.get({
            hostname: LOYVERSE_HOST,
            path: `/v1.0/items?${query}`,
            headers: { Authorization: `Bearer ${token}` },
        }, res => {
            let data = '';
            res.on('data', c => data += c);
            res.on('end', () => {
                if (res.statusCode !== 200) return reject(new Error(`Loyverse HTTP ${res.statusCode}`));
                try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
            });
        }).on('error', reject);
    });
}

/** Todos los artículos de Loyverse (sigue el cursor). Lanza si Loyverse falla. */
async function leerArticulos(token) {
    const articulos = [];
    let cursor = null;
    for (let i = 0; i < LOYVERSE_PAGINAS_MAX; i++) {
        const r = await pedirPagina(token, cursor);
        articulos.push(...(r.items || []));
        cursor = r.cursor;
        if (!cursor) break;
    }
    return articulos;
}

/**
 * variant_id -> precio de la sucursal. Deja fuera lo borrado y lo de precio
 * variable (sin precio). El cero SÍ cuenta: los extras de $0 son reales.
 */
function preciosPorVariante(articulos, storeId) {
    const precios = new Map();
    for (const articulo of articulos || []) {
        if (articulo.deleted_at) continue;
        for (const variante of articulo.variants || []) {
            const precio = precioDeVariante(variante, storeId);
            if (variante.variant_id && Number.isFinite(precio) && precio >= 0) {
                precios.set(variante.variant_id, precio);
            }
        }
    }
    return precios;
}

/**
 * La carta en CSV con los precios de Loyverse. Las columnas se buscan por el
 * encabezado (VARIANT_ID y la que empieza con "Precio"), como en loyverse.js.
 * @returns {{ csv: string, actualizados: number }}
 */
function aplicarAlCsv(csv, precios) {
    const lineas = String(csv || '').split('\n');
    const header = (lineas[0] || '').replace(/^﻿/, '').split(',');
    const idxPrecio = header.findIndex(h => h.startsWith('Precio'));
    const idxVariante = header.indexOf('VARIANT_ID');
    if (idxPrecio === -1 || idxVariante === -1) return { csv, actualizados: 0 };

    let actualizados = 0;
    for (let i = 1; i < lineas.length; i++) {
        const cols = lineas[i].split(',');
        const variante = (cols[idxVariante] || '').trim();
        if (!precios.has(variante)) continue;
        cols[idxPrecio] = String(precios.get(variante));
        lineas[i] = cols.join(',');
        actualizados++;
    }
    return { csv: lineas.join('\n'), actualizados };
}

/**
 * Pone los precios de Loyverse en el mapa de productos del recibo. Cada
 * producto está dos veces en el mapa (nombre tal cual y sin acentos) pero es el
 * mismo objeto: se cuenta una vez.
 * @returns {number} productos actualizados
 */
function aplicarAlMapa(mapa, precios) {
    const vistos = new Set();
    for (const entrada of Object.values(mapa || {})) {
        if (!entrada || vistos.has(entrada) || !precios.has(entrada.variant_id)) continue;
        entrada.precio = precios.get(entrada.variant_id);
        vistos.add(entrada);
    }
    return vistos.size;
}

module.exports = { leerArticulos, preciosPorVariante, aplicarAlCsv, aplicarAlMapa, LOYVERSE_ITEMS_LIMITE };

// 💲 COMANDO `precios`: iguala el catálogo de WhatsApp a los precios de Loyverse.
//
// Lo corre el vigía (cada 10 min) antes de revisar el catálogo: si aquí cambia
// un precio, la revisión que sigue lo ve y republica la carta para la página,
// y Rappi la toma de ahí. Qué cambiar lo decide precios_catalogo.js.
//
// Se ejecuta DENTRO del contenedor. catalogo.sh copia el mapa de la página a
// /tmp/catalogo/mapa_loyverse.json antes de llamarlo.

const fs = require('fs');
const path = require('path');
const { planearPrecios, preciosDeLoyverse } = require('./precios_catalogo');
const { fijarPrecioEn } = require('./catalogo_pagina');

const RUTA_DATOS = '/app/datos';
const RUTA_MAPA = process.env.RUTA_MAPA_CATALOGO || '/tmp/catalogo/mapa_loyverse.json';
const LOYVERSE_ITEMS_URL = 'https://api.loyverse.com/v1.0/items';
const LOYVERSE_LIMITE_POR_PAGINA = 250;
const LOYVERSE_MAX_PAGINAS = 20;
const LOYVERSE_TIEMPO_LIMITE_MS = 15000;

// Mismo código que el vigía entiende como "hubo cambios" (ver catalogo_whatsapp.js).
const HAY_CAMBIOS = 10;

function leerTexto(nombre) {
    try { return fs.readFileSync(path.join(RUTA_DATOS, nombre), 'utf8').trim(); } catch (e) { return ''; }
}

function leerMapa() {
    const datos = JSON.parse(fs.readFileSync(RUTA_MAPA, 'utf8'));
    const mapa = datos.mapa || {};
    if (!Object.keys(mapa).length) throw new Error(`el mapa está vacío: ${RUTA_MAPA}`);
    return mapa;
}

async function leerLoyverse() {
    const token = process.env.LOYVERSE_TOKEN || leerTexto('loyverse_token.txt');
    const storeId = process.env.LOYVERSE_STORE_ID || leerTexto('loyverse_store_id.txt');
    if (!token || !storeId) throw new Error('falta el token o la sucursal de Loyverse');

    const articulos = [];
    let cursor = null;
    for (let pagina = 0; pagina < LOYVERSE_MAX_PAGINAS; pagina++) {
        const url = new URL(LOYVERSE_ITEMS_URL);
        url.searchParams.set('limit', String(LOYVERSE_LIMITE_POR_PAGINA));
        if (cursor) url.searchParams.set('cursor', cursor);
        const r = await fetch(url, {
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(LOYVERSE_TIEMPO_LIMITE_MS),
        });
        if (!r.ok) throw new Error(`Loyverse contestó ${r.status}`);
        const datos = await r.json();
        articulos.push(...(datos.items || []));
        cursor = datos.cursor;
        if (!cursor) return preciosDeLoyverse(articulos, storeId);
    }
    throw new Error('Loyverse no terminó de paginar');
}

const pesos = (n) => `$${n}`;

/**
 * @param {object} sesion     la de conectar(): { evaluar }
 * @param {object[]} productos los que acaba de leer LEER
 * @returns {Promise<number>} código de salida: 0 sin cambios, HAY_CAMBIOS si cambió alguno
 */
async function sincronizarPrecios(sesion, productos, { simular = false } = {}) {
    const plan = planearPrecios(productos, leerMapa(), await leerLoyverse());

    let cambiados = 0;
    for (const c of plan.cambiar) {
        if (simular) {
            console.log(`(simulado) precio: ${c.nombre} ${pesos(c.antes)} → ${pesos(c.ahora)}`);
            continue;
        }
        try {
            await sesion.evaluar(fijarPrecioEn(c.id, c.ahora));
            console.log(`precio: ${c.nombre} ${pesos(c.antes)} → ${pesos(c.ahora)} (como en Loyverse)`);
            cambiados++;
        } catch (e) {
            console.log(`⚠️  no se pudo cambiar ${c.nombre}: ${e.message}`);
        }
    }
    for (const x of plan.aMano) {
        console.log(`⚠️  ${x.nombre}: WhatsApp ${pesos(x.antes)}, Loyverse ${pesos(x.loyverse)}; no se cambió porque ${x.porque}`);
    }
    // Lo escondido sin ligar es ruido (ubre, horchata de coco); lo visible no.
    const visiblesSinLigar = plan.sinMapa
        .filter((s) => !productos.find((p) => String(p.id) === String(s.id))?.oculto)
        .map((s) => s.nombre);
    if (visiblesSinLigar.length) {
        console.log(`⚠️  sin ligar a Loyverse en el mapa de la página: ${visiblesSinLigar.join(', ')}`);
    }
    return cambiados ? HAY_CAMBIOS : 0;
}

module.exports = { sincronizarPrecios, HAY_CAMBIOS };

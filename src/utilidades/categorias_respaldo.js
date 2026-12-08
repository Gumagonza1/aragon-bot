'use strict';
// ─── LAS ÚLTIMAS CATEGORÍAS BUENAS DEL CATÁLOGO ─────────────────────────────
//
// Las categorías de la carta ("Los minis", "Antojazos"...) salen de las
// colecciones de WhatsApp. El 18-nov-2026 WhatsApp empezó a contestar esa
// consulta con CatalogUnknownError, primero a ratos y luego siempre. El código
// tomaba el error como "el catálogo no tiene categorías": la carta se publicaba
// sin ninguna y, al minuto siguiente, cuando la consulta pasaba, con las nueve
// otra vez. Cada vuelta republicaba la página y el menú de Rappi, que además
// metía todo en "Otros" y dejaba fuera lo que pasara de 50 productos.
//
// La regla: una consulta fallida NO es un catálogo sin categorías. Cada lectura
// buena se guarda, y mientras WhatsApp falle se usan las últimas buenas.
//
// Además el vigía solo pregunta las categorías cada 10 minutos (los productos,
// cada minuto): en los minutos de en medio usa las guardadas. Que Antonio
// reacomode una colección no corre prisa, y preguntar menos es la sospecha
// más barata de descartar sobre por qué WhatsApp empezó a fallar.
//
// Sin red: se prueba entero con archivos temporales.

const fs = require('fs');
const path = require('path');

/**
 * Qué categorías usar.
 *
 * @param {object[]|null} leidas    lo que contestó WhatsApp, o null si la consulta falló
 * @param {object[]|null} respaldo  las últimas buenas guardadas
 * @returns {{categorias: object[], origen: 'whatsapp'|'respaldo'|'ninguna'}}
 *
 * Una lista vacía con respaldo disponible también se trata como falla: que
 * Antonio borre TODAS las colecciones es mucho menos probable que una respuesta
 * vacía de WhatsApp, y equivocarse por ese lado vuelve a desacomodar la carta.
 */
function elegir(leidas, respaldo) {
    const hayRespaldo = Array.isArray(respaldo) && respaldo.length > 0;
    if (Array.isArray(leidas) && (leidas.length > 0 || !hayRespaldo)) {
        return { categorias: leidas, origen: 'whatsapp' };
    }
    if (hayRespaldo) return { categorias: respaldo, origen: 'respaldo' };
    return { categorias: [], origen: 'ninguna' };
}

/** Las últimas categorías buenas, o null si no hay archivo o está roto. */
function leerRespaldo(ruta) {
    try {
        const datos = JSON.parse(fs.readFileSync(ruta, 'utf8'));
        return Array.isArray(datos.categorias) ? datos.categorias : null;
    } catch (e) {
        return null;
    }
}

/**
 * Las categorías guardadas para usarlas SIN preguntarle a WhatsApp, o null si
 * no hay ninguna: sin respaldo hay que preguntar aunque no toque, o la carta
 * saldría sin categorías.
 */
function guardadas(ruta) {
    const previas = leerRespaldo(ruta);
    return previas && previas.length > 0 ? previas : null;
}

/**
 * Guarda una lectura buena. No guarda listas vacías, y no reescribe el archivo
 * si no cambió (el vigía corre cada minuto). Escribe por renombre para que
 * nadie lea un archivo a medias.
 *
 * @returns {boolean} si escribió
 */
function guardarRespaldo(ruta, categorias) {
    if (!Array.isArray(categorias) || categorias.length === 0) return false;
    const previas = leerRespaldo(ruta);
    if (previas && JSON.stringify(previas) === JSON.stringify(categorias)) return false;
    const temporal = path.join(path.dirname(ruta), `.${path.basename(ruta)}.tmp`);
    const contenido = { categorias, guardado: new Date().toISOString() };
    fs.writeFileSync(temporal, JSON.stringify(contenido, null, 2) + '\n');
    fs.renameSync(temporal, ruta);
    return true;
}

module.exports = { elegir, leerRespaldo, guardadas, guardarRespaldo };

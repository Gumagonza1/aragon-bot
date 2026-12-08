'use strict';
// ─── HUELLA DEL CATÁLOGO — saber si algo se movió sin republicar de más ──────
//
// WhatsApp no manda avisos cuando el catálogo cambia: no hay webhook para el
// catálogo de una cuenta de negocio pequeña, que es justo por lo que todo esto
// pasa por el Chrome del bot. Lo que sí se puede es preguntar cada tanto y
// comparar con lo que ya está publicado.
//
// De ahí este módulo: reduce el catálogo entero a una línea. Si la línea es la
// misma, no hay nada que bajar ni que republicar y la revisión sale gratis; si
// cambió, se publica y se dice exactamente qué se movió.
//
// Sin red y sin disco: así se puede probar entero sin tocar WhatsApp.

const crypto = require('crypto');

// Separador que no puede aparecer dentro de un nombre ni de una descripción,
// para que "Taco|de asada" y "Taco" + "de asada" no den la misma huella.
const SEPARADOR = '';

/**
 * Resumen de una línea de todo lo que la web enseña del catálogo.
 *
 * Entra solo lo que se publica. Quedan fuera a propósito:
 *   - la URL de la imagen, que lleva firma y cambia sola cada rato: usarla
 *     daría una alarma falsa en cada revisión;
 *   - la disponibilidad, que la lleva el bot por su lado.
 *
 * Las filas se ordenan porque WhatsApp no promete un orden estable al leer;
 * el orden que sí importa —el de las categorías— va dentro de cada grupo.
 */
function huellaDe(productos, categorias = []) {
    const filas = (productos || [])
        .map((p) => [
            p.id, p.nombre, p.descripcion || '', p.precio, p.moneda,
            p.oculto ? 'oculto' : 'visible', p.imagenHash || 'sin-foto',
        ].join(SEPARADOR))
        .sort();

    const grupos = (categorias || [])
        .map((c) => [c.id, c.nombre, (c.productos || []).join(',')].join(SEPARADOR))
        .sort();

    return crypto.createHash('sha256')
        .update([...filas, '--', ...grupos].join('\n'))
        .digest('hex');
}

/**
 * Qué cambió entre la carta publicada y lo que hay ahora, en castellano.
 *
 * Es para el registro y para el aviso: la huella dice QUE algo cambió, esto
 * dice QUÉ. Sin ello, el log de publicaciones sería una lista de hashes.
 */
function cambiosEntre(publicados, ahora) {
    const previos = new Map((publicados || []).map((p) => [String(p.id), p]));
    const cambios = [];

    for (const p of ahora || []) {
        const viejo = previos.get(String(p.id));
        if (!viejo) { cambios.push(`nuevo: ${p.nombre}`); continue; }
        previos.delete(String(p.id));

        if (viejo.nombre !== p.nombre) cambios.push(`renombrado: "${viejo.nombre}" → "${p.nombre}"`);
        if (viejo.precio !== p.precio) cambios.push(`precio: ${p.nombre} $${viejo.precio} → $${p.precio}`);
        if (!!viejo.oculto !== !!p.oculto) cambios.push(`${p.oculto ? 'escondido' : 'de vuelta'}: ${p.nombre}`);
        if ((viejo.descripcion || '') !== (p.descripcion || '')) cambios.push(`descripción: ${p.nombre}`);
        // Solo si los dos lados traen hash. Una carta publicada antes de que
        // existiera este campo diría "foto nueva" en los 40 productos.
        if (viejo.imagenHash && p.imagenHash && viejo.imagenHash !== p.imagenHash) {
            cambios.push(`foto nueva: ${p.nombre}`);
        }
    }

    for (const p of previos.values()) cambios.push(`ya no está: ${p.nombre}`);

    return cambios;
}

module.exports = { huellaDe, cambiosEntre };

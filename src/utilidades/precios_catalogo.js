// 💲 PRECIOS DEL CATÁLOGO DE WHATSAPP = PRECIOS DE LOYVERSE
//
// Los precios buenos son los de Loyverse (regla de Antonio, 17-nov-2026): es lo
// que cobra el mostrador y lo que el bot ya sincroniza en menu.csv. El catálogo
// de WhatsApp se editaba a mano y se desfasaba: el Taqueso subió a $55 en
// Loyverse y WhatsApp siguió enseñando $50.
//
// Aquí solo se DECIDE qué cambiar; aplicar lo hace catalogo_whatsapp.js
// (comando `precios`) desde el Chrome del bot. Separado para poder probarlo sin
// WhatsApp ni Loyverse.
//
// Qué producto de Loyverse es cada producto del catálogo lo dice el mapa de la
// página (mapa_loyverse.json: id del catálogo -> variant_id), el mismo que usan
// la página y Rappi. Lo que no esté en el mapa no se toca.

// Un salto mayor que esto huele a mapa equivocado, no a cambio de precio: se
// avisa y no se aplica. Del combo de $88 a $99 hay 12%; de $25 a $20, 20%.
const SALTO_MAX = 0.5;

// Con la liga revisada a mano (revisado: true en el mapa) el mapa no está
// equivocado, y un salto grande es un cambio de precio de verdad: el 2-dic-2026
// la tortilla de maíz pasó de $2 a $5 (150%), la de queso de $7 a $15 y la de
// asiento y queso de $10 a $20. Con el tope de 50% WhatsApp las siguió
// vendiendo al precio viejo dos días. Solo se frena lo absurdo, como un cero
// de más.
const SALTO_MAX_REVISADO = 3;

/** Precio de la sucursal; el default solo si la sucursal no trae el suyo. */
function precioDeVariante(variante, storeId) {
    for (const tienda of variante.stores || []) {
        if (tienda.store_id === storeId && tienda.price != null) return Number(tienda.price);
    }
    return variante.default_price != null ? Number(variante.default_price) : null;
}

/** variant_id -> precio vigente, sin borrados, variables ni en cero. */
function preciosDeLoyverse(articulos, storeId) {
    const precios = new Map();
    for (const articulo of articulos || []) {
        if (articulo.deleted_at) continue;
        for (const variante of articulo.variants || []) {
            const precio = precioDeVariante(variante, storeId);
            if (variante.variant_id && Number.isFinite(precio) && precio > 0) {
                precios.set(variante.variant_id, precio);
            }
        }
    }
    return precios;
}

/**
 * Qué precios hay que cambiar en el catálogo.
 *
 * @param {object[]} productos  los del catálogo: { id, nombre, precio, precioLista }
 *                              (precio = el que paga el cliente; precioLista solo
 *                              si trae oferta, como en catalogo_whatsapp.js)
 * @param {object}   mapa       id del catálogo -> { variant_id, revisado }
 * @param {Map}      precios    variant_id -> precio de Loyverse
 * @returns {{cambiar: object[], aMano: object[], sinMapa: object[]}}
 */
function planearPrecios(productos, mapa, precios) {
    const cambiar = [];
    const aMano = [];
    const sinMapa = [];

    for (const p of productos) {
        const entrada = mapa[String(p.id)];
        if (!entrada || !entrada.variant_id) {
            sinMapa.push({ id: p.id, nombre: p.nombre });
            continue;
        }
        const nuevo = precios.get(entrada.variant_id);
        if (nuevo == null) continue;  // precio variable o artículo borrado: no hay número
        if (nuevo === p.precio) continue;

        if (p.precioLista != null) {
            // Con oferta, el cliente ve dos precios y no hay forma segura de
            // decidir cuál mover. Se avisa.
            aMano.push({ id: p.id, nombre: p.nombre, antes: p.precio, loyverse: nuevo,
                         porque: 'tiene precio de oferta en WhatsApp' });
            continue;
        }
        const tope = entrada.revisado === true ? SALTO_MAX_REVISADO : SALTO_MAX;
        if (p.precio > 0 && Math.abs(nuevo - p.precio) / p.precio > tope) {
            aMano.push({ id: p.id, nombre: p.nombre, antes: p.precio, loyverse: nuevo,
                         porque: entrada.revisado === true
                             ? `cambio de más de ${tope * 100}%, ¿Loyverse trae un cero de más o de menos?`
                             : `cambio de más de ${tope * 100}%, ¿el mapa apunta al artículo correcto?` });
            continue;
        }
        cambiar.push({ id: p.id, nombre: p.nombre, antes: p.precio, ahora: nuevo });
    }
    return { cambiar, aMano, sinMapa };
}

module.exports = { planearPrecios, preciosDeLoyverse, precioDeVariante, SALTO_MAX, SALTO_MAX_REVISADO };

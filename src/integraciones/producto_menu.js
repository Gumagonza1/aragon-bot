'use strict';
// ─── QUÉ PRODUCTO DEL MENÚ ES ────────────────────────────────────────────────
//
// Hasta el 8-dic-2026 un nombre que no era exacto se resolvía por parecido, y
// el parecido adivina: "Coca Cola" salía como Coca Cola Zero ($0), "Agua de
// cebada" como el insumo "cebada" ($0), "Pellizcada (asada, con todo)" como
// Pellizcada solita ($35 en vez de $85) y "Taco (tripa)" como Taco de adobada.
// Con el modelo de siempre casi no pasaba (0 de 1,568 renglones guardados),
// pero un modelo más chico sí escribe nombres sueltos, y un producto mal
// resuelto se cobra y se cocina mal sin que nadie se entere.
//
// Aquí no se adivina. Un nombre es de un producto solo si:
//   1. tiene sus mismas palabras (sin "de"/"del" ni el orden), o
//   2. le falta algo que viene en el paréntesis ("Planchada (asada, con todo)"
//      es Planchada de asada), o
//   3. hay un solo producto que lo contiene ("Tostinachos"), o
//   4. le sobra algo que es una instrucción ("Orden de tripa" es Orden, con
//      tripa; "Taco de asada sin cebolla").
// Si no, queda sin resolver y quien llama decide: preguntarle otra vez al
// modelo, avisar al admin. Nunca otro producto.
//
// No lleva lista de productos ni de carnes: todo sale del menú (datos/menu.csv)
// y de los modificadores de Loyverse, así que un producto nuevo se reconoce
// solo. Los insumos del catálogo (cebada, tripa, limón…) no son de venta.

const RELLENO = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'con', 'y']);

/** Minúsculas, sin acentos y en singular los productos que se piden en plural. */
function normalizar(texto) {
    return String(texto || '')
        .toLowerCase()
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/tacos/g, 'taco')
        .replace(/quesadillas/g, 'quesadilla')
        .replace(/pellizcadas/g, 'pellizcada')
        .replace(/planchadas/g, 'planchada')
        .replace(/supremas/g, 'suprema')
        .replace(/taquesos/g, 'taqueso')
        .replace(/taquitos/g, 'taquito')
        .replace(/combos/g, 'combo')
        .replace(/porciones/g, 'porcion')
        .replace(/tortillas/g, 'tortilla')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Las palabras que distinguen a un producto, en el orden en que vienen.
 * Varias formas de decir lo mismo quedan en una sola: "suprema" es la
 * pellizcada (se renombró en Loyverse), "mixto" es revuelta, "coca" o
 * "coca-cola" es CocaCola, "medio litro" es medio.
 */
function palabras(texto) {
    const t = normalizar(texto)
        .replace(/[()[\].,;:¡!¿?"']/g, ' ')
        .replace(/\bsuprema\b/g, 'pellizcada')
        .replace(/\bcoca[\s-]*cola\b/g, 'cocacola')
        .replace(/\bcoca\b/g, 'cocacola')
        .replace(/\b(?:mixt[oa]s?|revuelt[oa]s?)\b/g, 'revuelta')
        .replace(/\b(?:medio litro|1\/2 litro|1\/2)\b/g, 'medio')
        .replace(/\b(?:un|1) litro\b/g, 'litro');
    const vistas = new Set();
    return t.split(/\s+/).filter(p => p && !RELLENO.has(p) && !vistas.has(p) && vistas.add(p));
}

/**
 * ¿Se le vende al cliente? Los insumos están en el catálogo sin categoría y sin
 * precio (cebada, tripa, limón, aluminio…), y el envío se cobra por su zona,
 * no como producto. Lo de precio variable (Coca Cola Zero) sí se vende.
 */
function deVenta(entrada) {
    if (!entrada) return false;
    if (/^domicilio\b/i.test(entrada.nombre || '')) return false;
    if (entrada.categoria === undefined) return true;   // catálogo sin esa columna: no se sabe
    return !!entrada.categoria || !!entrada.variable;
}

// El catálogo de un mapa de productos: cada producto una vez, con sus palabras.
// El mapa trae cada producto con dos llaves (con y sin acentos) y solo cambia
// de precio, así que se arma una vez por mapa.
const _catalogos = new WeakMap();
function catalogo(mapa) {
    const tam = Object.keys(mapa || {}).length;
    const guardado = _catalogos.get(mapa);
    if (guardado && guardado.tam === tam) return guardado.productos;
    const unicos = [...new Set(Object.values(mapa || {}))].filter(Boolean);
    let vendibles = unicos.filter(deVenta);
    // Un menú sin categorías dejaría el catálogo vacío: mejor todos que ninguno.
    if (vendibles.length < Math.min(5, unicos.length)) vendibles = unicos;
    const productos = vendibles.map(entrada => {
        const lista = palabras(entrada.nombre);
        return { entrada, lista, set: new Set(lista), exacto: normalizar(entrada.nombre) };
    }).filter(p => p.lista.length);
    if (mapa && typeof mapa === 'object') _catalogos.set(mapa, { tam, productos });
    return productos;
}

const contiene = (grande, chico) => [...chico].every(p => grande.has(p));
const unoSolo = (lista) => (new Set(lista.map(p => p.entrada)).size === 1 ? lista[0] : null);

/**
 * El producto del menú que corresponde a un nombre.
 *
 * @param {object} mapa         nombre → { id, variant_id, nombre, precio, categoria }
 * @param {string} nombre       como lo escribió la IA
 * @param {string} [mods]       lo que va entre paréntesis ("asada, con todo")
 * @param {Set<string>} [vocabulario]  palabras que son instrucción (de los modificadores)
 * @returns {{producto: object, como: string, sobrante: string}
 *          |{producto: null, motivo: 'vacio'|'ambiguo'|'no_esta', opciones: string[]}}
 *          `sobrante` es lo del nombre que no es del producto y va con las instrucciones.
 */
function resolver(mapa, nombre, mods = '', vocabulario = null) {
    const productos = catalogo(mapa);
    const lista = palabras(nombre);
    const N = new Set(lista);
    if (!N.size) return { producto: null, motivo: 'vacio', opciones: [] };
    const hallado = (p, como, sobrante = '') => ({ producto: p.entrada, como, sobrante });

    // 1. Las mismas palabras. Si dos productos las comparten, el del nombre idéntico.
    const iguales = productos.filter(p => p.set.size === N.size && contiene(p.set, N));
    if (iguales.length) {
        const tal = normalizar(nombre);
        const uno = unoSolo(iguales) || unoSolo(iguales.filter(p => p.exacto === tal));
        if (uno) return hallado(uno, uno.exacto === tal ? 'exacto' : 'mismas_palabras');
        return { producto: null, motivo: 'ambiguo', opciones: iguales.map(p => p.entrada.nombre) };
    }

    // 2. Le falta algo que viene en el paréntesis: gana el que más palabras de ahí
    //    usa y, entre esos, al que menos le sobran ("Taco (tripa)" es Taco de
    //    tripa, no Taco de harina de tripa).
    const mayores = productos.filter(p => p.set.size > N.size && contiene(p.set, N));
    const M = new Set(palabras(mods));
    if (M.size && mayores.length) {
        const puntos = mayores.map(p => {
            const extra = [...p.set].filter(w => !N.has(w));
            const usadas = extra.filter(w => M.has(w)).length;
            return { p, usadas, sobran: extra.length - usadas, revuelta: extra.includes('revuelta') };
        }).filter(x => x.usadas > 0)
            .sort((a, b) => b.usadas - a.usadas || a.sobran - b.sobran);
        if (puntos.length) {
            let mejores = puntos.filter(x => x.usadas === puntos[0].usadas && x.sobran === puntos[0].sobran);
            // "mixto asada y adobada" nombra tres productos: es el revuelto.
            if (mejores.length > 1 && M.has('revuelta') && mejores.some(x => x.revuelta)) {
                mejores = mejores.filter(x => x.revuelta);
            }
            const uno = unoSolo(mejores.map(x => x.p));
            if (uno) return hallado(uno, 'con_el_parentesis');
            return { producto: null, motivo: 'ambiguo', opciones: mejores.map(x => x.p.entrada.nombre).slice(0, 6) };
        }
    }

    // 3. Un solo producto lo contiene. Con varios no se elige: "Agua de jamaica"
    //    puede ser la de litro o la de medio, y eso se le pregunta al cliente.
    if (mayores.length) {
        const uno = unoSolo(mayores);
        if (uno) return hallado(uno, 'unico_que_lo_contiene');
        return { producto: null, motivo: 'ambiguo', opciones: mayores.map(p => p.entrada.nombre).slice(0, 6) };
    }

    // 4. Le sobra algo que es una instrucción: el producto más completo que cabe
    //    en el nombre, y lo demás va con las instrucciones.
    if (vocabulario && vocabulario.size) {
        const menores = productos
            .filter(p => p.set.size < N.size && contiene(N, p.set) && lista.every(w => p.set.has(w) || vocabulario.has(w)))
            .sort((a, b) => b.set.size - a.set.size);
        if (menores.length) {
            const uno = unoSolo(menores.filter(p => p.set.size === menores[0].set.size));
            if (uno) return hallado(uno, 'con_instruccion_en_el_nombre', sobrante(nombre, uno.set));
            return { producto: null, motivo: 'ambiguo', opciones: menores.map(p => p.entrada.nombre).slice(0, 6) };
        }
    }

    // Nada: para decirle al modelo qué sí hay, los que más palabras comparten.
    const parecidos = productos
        .map(p => ({ p, n: lista.filter(w => p.set.has(w)).length }))
        .filter(x => x.n > 0).sort((a, b) => b.n - a.n || a.p.set.size - b.p.set.size)
        .slice(0, 6).map(x => x.p.entrada.nombre);
    return { producto: null, motivo: 'no_esta', opciones: parecidos };
}

/** Lo que queda del nombre al quitarle las palabras del producto, en su orden. */
function sobrante(nombre, delProducto) {
    return normalizar(nombre).replace(/[()[\].,;:]/g, ' ').split(/\s+/)
        .filter(w => w && !delProducto.has(palabras(w)[0] || w))
        .join(' ').replace(/^(?:(?:de|del|y)\s+)+/, '').replace(/(?:\s+(?:de|del|con|y))+$/, '').trim();
}

/**
 * Las palabras de los modificadores de Loyverse ("sin", "cebolla", "tripa",
 * "light"…): lo que puede sobrar en un nombre sin que sea otro producto.
 * @param {object} modificadores  loyverse_config.modificadores
 */
function vocabularioDe(modificadores) {
    const v = new Set();
    for (const grupo of Object.values(modificadores || {})) {
        if (!grupo || typeof grupo !== 'object') continue;
        for (const clave of Object.keys(grupo)) {
            if (clave.startsWith('_')) continue;
            // Con el relleno: en "taco de asada sin cebolla" el "sin" también sobra.
            for (const w of normalizar(clave).split(/\s+/)) if (w) v.add(palabras(w)[0] || w);
        }
    }
    return v;
}

module.exports = { normalizar, palabras, deVenta, catalogo, resolver, vocabularioDe };

// 🥩 EXPANSIÓN DE PROTEÍNAS → PRODUCTOS DEL CATÁLOGO
//
// Cuando Antonio dice "se acabó la ubre", no se refiere a un producto: se refiere
// a los 5 productos que la llevan en el nombre. El bot resuelve eso solo, porque
// Gemini lee <no_disponible_hoy> y deduce. Para OCULTAR en el catálogo de WhatsApp
// no hay deducción posible — hace falta una coincidencia determinista.
//
// Este módulo es esa coincidencia, y existe aparte de los modificadores de Loyverse
// a propósito: los modificadores dicen qué carne se le pone a un producto al
// venderlo; aquí lo que importa es qué proteína lleva el producto EN EL NOMBRE.

// Cada proteína, con sus variantes tal como aparecen escritas en el catálogo.
// Los diminutivos son obligatorios: "asadita" NO contiene "asada", así que sin
// listarlo se quedarían visibles "Taquito de asadita" y "Quesadillita de asadita".
const PROTEINAS = {
    asada: {
        variantes: ['asada', 'asadas', 'asadita', 'asaditas'],
        // "Orden Grande de Salchichas Asadas" contiene "asadas" pero son salchichas,
        // no carne asada. Sin esta exclusión se ocultarían dos productos que sí hay.
        excluye: ['salchicha'],
    },
    adobada: {
        variantes: ['adobada', 'adobadas', 'adobadita', 'adobaditas'],
        excluye: [],
    },
    tripa: {
        variantes: ['tripa', 'tripas', 'tripita', 'tripitas'],
        excluye: [],
    },
    ubre: {
        variantes: ['ubre', 'ubres'],
        excluye: [],
    },
};

// Los combos no llevan la proteína en el nombre: el cliente la elige al pedirlos.
// Si se acaba la asada, el "Combo Jueves" sigue existiendo —con otra carne—, así
// que ocultarlo sería quitar de la carta algo que sí se puede vender.
const NO_SON_PROTEINA = ['combo'];

/** Minúsculas y sin acentos, para comparar nombres escritos de cualquier forma. */
function normalizar(texto) {
    return String(texto || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');  // marcas de acento combinantes
}

/** El nombre canónico de la proteína que nombra ese término, o null. */
function proteinaDe(termino) {
    const t = normalizar(termino);
    for (const [nombre, def] of Object.entries(PROTEINAS)) {
        if (def.variantes.some((v) => t === v)) return nombre;
    }
    return null;
}

/**
 * Los productos que hay que ocultar por un término de no_disponible.txt.
 *
 * Si el término es una proteína, se expande a todo producto que la lleve en el
 * nombre. Si no lo es (un refresco, por ejemplo), se busca tal cual.
 *
 * @param {string} termino  una línea de no_disponible.txt
 * @param {Array<{id:string,nombre:string}>} productos  el catálogo
 */
function expandir(termino, productos) {
    const t = normalizar(termino).trim();
    if (!t) return [];

    const proteina = proteinaDe(t);
    if (!proteina) {
        // Término suelto: coincidencia directa por nombre.
        return productos.filter((p) => normalizar(p.nombre).includes(t));
    }

    const { variantes, excluye } = PROTEINAS[proteina];
    return productos.filter((p) => {
        const n = normalizar(p.nombre);
        if (NO_SON_PROTEINA.some((palabra) => n.includes(palabra))) return false;
        if (excluye.some((palabra) => n.includes(palabra))) return false;
        return variantes.some((v) => n.includes(v));
    });
}

/**
 * Todo el catálogo clasificado contra la lista de no disponibles.
 * Devuelve qué debe ocultarse y qué volver a mostrar, sin tocar nada.
 *
 * `ocultadosPorNosotros` son los ids que esta herramienta ocultó en corridas
 * anteriores, y es lo único que se propone volver a mostrar. Sin ese registro,
 * la sincronización destaparía lo que Antonio oculta a mano por otros motivos:
 * "Combo Martes" está oculto porque es de martes, no porque se haya acabado, y
 * al vaciarse no_disponible.txt reaparecería un jueves. Por eso el valor por
 * omisión es un conjunto vacío — sin registro, la herramienta nunca muestra.
 */
function planear(terminos, productos, ocultadosPorNosotros = new Set()) {
    const ocultarIds = new Map();
    const sinCoincidencia = [];

    for (const termino of terminos) {
        const coinciden = expandir(termino, productos);
        if (coinciden.length === 0) sinCoincidencia.push(termino);
        for (const p of coinciden) {
            if (!ocultarIds.has(p.id)) ocultarIds.set(p.id, { producto: p, porque: [] });
            ocultarIds.get(p.id).porque.push(termino);
        }
    }

    const debeOcultarse = [...ocultarIds.values()];
    const idsOcultos = new Set(ocultarIds.keys());
    return {
        ocultar: debeOcultarse.filter((x) => !x.producto.oculto),
        mostrar: productos.filter(
            (p) => p.oculto && !idsOcultos.has(p.id) && ocultadosPorNosotros.has(p.id),
        ),
        yaCorrectos: debeOcultarse.filter((x) => x.producto.oculto),
        sinCoincidencia,
    };
}

module.exports = { PROTEINAS, NO_SON_PROTEINA, normalizar, proteinaDe, expandir, planear };

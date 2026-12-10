'use strict';
// ─── LOS MODIFICADORES Y LA NOTA DE UN RENGLÓN DEL TICKET ────────────────────
//
// Lo que el cliente pide entre paréntesis ("asada, sin frijol, sin picante")
// llega a la cocina de dos formas: como modificador de Loyverse cuando hay una
// opción para eso, y en la nota del renglón con sus palabras cuando no.
// Vivía en loyverse.js; se mudó aquí para poder probarlo solo.

const { gruposEntreParentesis } = require('./parentesis');

// 🎛️ HELPER: Filtrar modificadores válidos para un producto
// Retorna { validos: [...], rechazados: [...] }
// Solo pasa los modifiers que el producto realmente tiene asignados en Loyverse
function filtrarModificadoresValidos(modificadores, itemId, ITEM_MODIFIERS = {}) {
    if (!itemId || !ITEM_MODIFIERS[itemId]) {
        // Si no tenemos info del producto, pasar todo como estaba (sin validación)
        if (Object.keys(ITEM_MODIFIERS).length === 0) return { validos: modificadores, rechazados: [] };
        // Si tenemos el mapa pero el producto no está, rechazar todos
        console.log(`    ⚠️ Producto ${itemId?.substring(0,8)}... no tiene modifiers registrados`);
        return { validos: [], rechazados: modificadores };
    }
    
    const permitidos = ITEM_MODIFIERS[itemId].modifier_ids || [];
    const validos = [];
    const rechazados = [];
    
    for (const mod of modificadores) {
        if (permitidos.includes(mod.modifier_id)) {
            validos.push(mod);
        } else {
            rechazados.push(mod);
            console.log(`    ❌ Modifier ${mod.modifier_id.substring(0,8)}... NO pertenece a este producto → rechazado`);
        }
    }
    
    return { validos, rechazados };
}

// 📝 HELPER: Extraer instrucciones custom de cocina del texto
// Ej: "bien picado", "en trozos", "gerber", "no muy picado" → van al line_note
// Devuelve { instrucciones: "bien picado, en trozos", textoLimpio: texto sin esas frases }
function extraerInstruccionesCustom(texto) {
    const patrones = [
        /carne\s+(bien|muy|poco|no\s+muy)\s+picad(?:[ao]|ita|ito)/gi,
        /carne\s+en\s+trozos/gi,
        /carne\s+gerber/gi,
        /bien\s+picad(?:[ao]|ita|ito)/gi,
        /no\s+muy\s+picad(?:[ao]|ita|ito)/gi,
        /poco\s+picad(?:[ao]|ita|ito)/gi,
        /muy\s+picad(?:[ao]|ita|ito)/gi,
        /en\s+trozos/gi,
        /\bgerber\b/gi,
        /finamente\s+picad(?:[ao]|ita|ito)/gi,
    ];
    const encontradas = [];
    let textoLimpio = texto;
    for (const rx of patrones) {
        // Buscar en textoLimpio (no en texto original) para evitar duplicados
        const matches = textoLimpio.match(rx);
        if (matches) {
            matches.forEach(m => encontradas.push(m.trim()));
            textoLimpio = textoLimpio.replace(rx, '');
        }
    }
    textoLimpio = textoLimpio
        .replace(/,\s*,/g, ',')
        .replace(/\(\s*,/g, '(')
        .replace(/,\s*\)/g, ')')
        .replace(/,\s*$/gm, '')
        .trim();
    return {
        instrucciones: encontradas.length > 0 ? encontradas.join(', ') : null,
        textoLimpio
    };
}

// 🔧 HELPER: Buscar la MEJOR opción en un grupo (scoring por precisión)
// Score: 1000=exacto | 100+len=texto-contiene-clave (más larga gana) | 10+len=palabras-en-común
// Ej: "tortilla dorada" (score=114) gana sobre "tortilla" (score=108)
// Ej: clave "cebada de litro" → palabras ["cebada","litro"] en "agua de cebada litro" → score=15
// Devuelve { key, val } con el mejor match (o null)
// key: la clave exacta del config que ganó — usada para logging y yaEnModifier
function buscarEnGrupo(grupo, textoNorm) {
    if (!grupo) return null;
    let mejorMatch = null;
    let mejorClave = null;
    let mejorScore = 0;
    for (const [key, val] of Object.entries(grupo)) {
        if (key.startsWith('_')) continue;
        let score = 0;
        if (textoNorm === key) {
            score = 1000;
        } else if (textoNorm.includes(key)) {
            score = 100 + key.length;          // más larga gana: "tortilla dorada"(115) > "tortilla"(108)
        } else if (key.includes(textoNorm)) {
            score = 50 + textoNorm.length;
        } else {
            // Palabras del key presentes en el texto (cualquier orden)
            // "cebada de litro" → ["cebada","litro"] en "agua de cebada litro" ✅
            const palabrasKey = key.split(' ').filter(p => p.length > 2);
            if (palabrasKey.length >= 2 && palabrasKey.every(p => textoNorm.includes(p))) {
                score = 10 + key.length;
            }
        }
        if (score > mejorScore) {
            mejorScore = score;
            mejorMatch = val;
            mejorClave = key;
        }
    }
    return mejorMatch ? { key: mejorClave, val: mejorMatch } : null;
}

// 🔧 HELPER: Buscar TODOS los matches en un grupo
// deduplicarPor: 'modifier_id' (default, para bebidas) | 'option_id' (para carnes revueltas, múltiples opciones del mismo grupo)
function buscarTodosEnGrupo(grupo, textoNorm, deduplicarPor = 'modifier_id') {
    if (!grupo) return [];
    const candidatos = [];
    for (const [key, val] of Object.entries(grupo)) {
        if (key.startsWith('_')) continue;
        let score = 0;
        if (textoNorm === key)                  score = 1000;
        else if (textoNorm.includes(key))       score = 100 + key.length;
        else if (key.includes(textoNorm))       score = 50 + textoNorm.length;
        else {
            const palabrasKey = key.split(' ').filter(p => p.length > 2);
            if (palabrasKey.length >= 2 && palabrasKey.every(p => textoNorm.includes(p)))
                score = 10 + key.length;
        }
        if (score > 0) candidatos.push({ key, val, score });
    }
    // Ordenar por score desc; elegir el mejor por cada clave de deduplicación
    candidatos.sort((a, b) => b.score - a.score);
    const yaUsados = new Set();
    const encontrados = [];
    for (const { key, val } of candidatos) {
        const deduKey = deduplicarPor === 'option_id' ? val.option_id : val.modifier_id;
        if (!yaUsados.has(deduKey)) {
            yaUsados.add(deduKey);
            encontrados.push({ key, val });
        }
    }
    return encontrados;
}

// 🥬 LOS "SIN" DE UN RENGLÓN
//
// El grupo de verduras daba UNA sola opción por producto: la de mejor puntaje.
// Con "sin frijol, sin picante" ganaba "sin picante" y el "sin frijol" se
// perdía. Y se perdía mal: el grupo de extras encontraba la palabra "frijol",
// ese extra no es de una planchada y se rechazaba, y su nombre iba a la nota.
// La cocina leía modificador "Sin picor" y nota "frijol" para un cliente que
// pidió SIN frijol. En 15 de las 823 confirmaciones guardadas al 8-dic-2026.
//
// Loyverse deja marcar varias opciones del mismo grupo (así van ya las dos
// carnes de un revuelto), así que cada "sin" va como su modificador.

/** Las opciones "sin …" distintas que pide el texto, en el orden en que las dice. */
function verdurasSin(grupo, textoNorm) {
    if (!grupo) return [];
    // "sin verdura" y "sin nada" son la opción natural, no un ingrediente menos.
    const natural = grupo.natural && grupo.natural.option_id;
    const halladas = [];
    for (const [key, val] of Object.entries(grupo)) {
        if (!key.startsWith('sin ') || !val || val.option_id === natural) continue;
        const i = textoNorm.indexOf(key);
        if (i < 0) continue;
        const otra = halladas.find(h => h.val.option_id === val.option_id);
        // De la misma opción se queda la clave más larga ("sin jugo de tomate").
        if (!otra) halladas.push({ key, val, i });
        else if (key.length > otra.key.length) { otra.key = key; otra.i = Math.min(otra.i, i); }
    }
    return halladas.sort((a, b) => a.i - b.i).map(({ key, val }) => ({ key, val }));
}

// 🥩 LA CARNE QUE YA DICE EL NOMBRE
//
// "Taco de asada", "Porción de tripa", "Quesadilla harina asada": la carne ya
// es el producto y en Loyverse no tienen grupo de carne (lo tienen los
// revueltos, la "Planchada de harina", la "Orden" y la "Papa Rellena"). El
// grupo se buscaba en todo el renglón, nombre incluido, así que salía la
// opción "asada" y se rechazaba en cada ticket que los traía (así se vio en
// los registros del 9-dic-2026). A estos productos ya no se les busca carne
// (Antonio 10-dic-2026).

/** La carne del grupo que nombra el producto ("taco de asada" → "asada"), o null. */
function carneDelNombre(grupo, prodNorm) {
    if (!grupo || !prodNorm) return null;
    return Object.keys(grupo).find(key => {
        if (key.startsWith('_')) return false;
        const palabra = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`\\b${palabra}\\b`).test(prodNorm);
    }) || null;
}

/** El texto sin lo que el cliente pidió quitar ("sin frijol", "sin cebolla curtida"). */
function sinLoNegado(textoNorm) {
    return String(textoNorm || '').replace(/\bsin\s+[^,()]*?(?=,|\(|\)|\sy\s|$)/g, ' ');
}

// 🥬 HELPER: Obtener TODOS los modificadores para una línea del pedido
// Retorna también un Set de palabras-clave ya cubiertas por modifiers
// para que el line_note no las duplique.
function obtenerModificadoresLoyverse(textoCompleto, nombreProducto, mods) {
    if (!mods) return { modifiers: [], yaEnModifier: new Set() };

    // Normalizar: minúsculas + sin acentos (azúcar → azucar, etc.)
    const t = textoCompleto.toLowerCase()
        .normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const prodNorm = (nombreProducto || '').toLowerCase()
        .normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    
    console.log(`    🔬 textoNorm="${t}" | prod="${prodNorm}"`);
    
    const resultado   = [];   // [{modifier_id, modifier_option_id}, ...]
    const yaEnModifier = new Set();  // palabras que ya van como modifier (no duplicar en line_note)
    
    // Helper: agrega al resultado y guarda la clave en yaEnModifier
    function agregar(resultado_kv) {
        if (!resultado_kv) return;
        const { key, val } = resultado_kv;
        resultado.push({ modifier_id: val.modifier_id, modifier_option_id: val.option_id });
        if (key) yaEnModifier.add(key);
        console.log(`    ✅ "${key}" → mod=${val.modifier_id.substring(0,8)}... opt=${val.option_id.substring(0,8)}...`);
    }
    
    // 1. INGREDIENTES (verduras) ─────────────────────────────────────────────
    // con todo, naturales, sin frijol, sin cebolla, sin jugo, dorado, semidorado...
    console.log(`    🔬 [ingredientes]`);
    const variosSin = verdurasSin(mods.ingredientes, t);
    if (variosSin.length >= 2) {
        // "sin frijol y sin picante": van los dos (ver verdurasSin).
        variosSin.forEach(agregar);
    } else {
        const matchIng = buscarEnGrupo(mods.ingredientes, t);
        matchIng ? agregar(matchIng) : console.log(`    ℹ️  ingredientes: sin match`);
    }
    
    // 2. CARNE ───────────────────────────────────────────────────────────────
    // orden/porcion/papa → carne_orden | combo → carne_simple | demás → carnes
    // revuelto → múltiples carnes posibles (asada+adobada, asada+tripa, etc.)
    // papa rellena usa el grupo "Carne orden" (5b6a49dc) en Loyverse, igual que las órdenes.
    const esOrden = prodNorm.includes('orden') || prodNorm.includes('porcion') || prodNorm.includes('papa');
    const esCombo = prodNorm.includes('combo');
    const esRevuelto = prodNorm.includes('revuelt');
    const grupoCarneNombre = esOrden ? 'carne_orden' : esCombo ? 'carne_simple' : 'carnes';
    console.log(`    🔬 [carne → ${grupoCarneNombre}${esRevuelto ? ' (multi)' : ''}]`);
    const yaTraeCarne = esRevuelto ? null : carneDelNombre(mods[grupoCarneNombre], prodNorm);
    if (yaTraeCarne) {
        console.log(`    ℹ️  ${grupoCarneNombre}: el producto ya trae "${yaTraeCarne}" en el nombre`);
    } else if (esRevuelto) {
        // Productos revueltos: capturar TODAS las carnes mencionadas
        const matchesCarnes = buscarTodosEnGrupo(mods[grupoCarneNombre], t, 'option_id');
        if (matchesCarnes.length > 0) {
            matchesCarnes.forEach(({ key, val }) => agregar({ key, val }));
        } else {
            console.log(`    ℹ️  ${grupoCarneNombre}: sin match`);
        }
    } else {
        const matchCarne = buscarEnGrupo(mods[grupoCarneNombre], t);
        matchCarne ? agregar(matchCarne) : console.log(`    ℹ️  ${grupoCarneNombre}: sin match`);
    }
    
    // 3. TIPO DE COMBO ────────────────────────────────────────────────────────
    // quesadilla y taco | planchada y taco | pellizcada y taco
    if (esCombo) {
        console.log(`    🔬 [combos]`);
        const matchCombo = buscarEnGrupo(mods.combos, t);
        matchCombo ? agregar(matchCombo) : console.log(`    ℹ️  combos: sin match`);
    }
    
    // 4. BEBIDAS ──────────────────────────────────────────────────────────────
    // 3 grupos independientes: hielo | tipo (azucar/light) | elige (cebada/jamaica litro)
    // Un pedido puede usar varios: "Cebada sin hielo" → tipo-litro + sin-hielo
    console.log(`    🔬 [bebidas]`);
    const matchesBebida = buscarTodosEnGrupo(mods.bebidas, t);
    if (matchesBebida.length > 0) {
        matchesBebida.forEach(({ key, val }) => {
            resultado.push({ modifier_id: val.modifier_id, modifier_option_id: val.option_id });
            yaEnModifier.add(key);
        });
        console.log(`    ✅ bebidas: ${matchesBebida.length} modifier(s)`);
    } else {
        console.log(`    ℹ️  bebidas: sin match`);
    }
    
    // 5. EXTRAS ───────────────────────────────────────────────────────────────
    // tortilla dorada > tortilla | salsa verde | chile toreado | etc.
    console.log(`    🔬 [extras]`);
    const tSinLoNegado = sinLoNegado(t);
    const matchExtra = buscarEnGrupo(mods.extras, tSinLoNegado);
    matchExtra ? agregar(matchExtra) : console.log(`    ℹ️  extras: sin match`);
    
    // 6. POSTRES ──────────────────────────────────────────────────────────────
    console.log(`    🔬 [postres]`);
    const matchPostre = buscarEnGrupo(mods.postres, tSinLoNegado);
    matchPostre ? agregar(matchPostre) : console.log(`    ℹ️  postres: sin match`);
    
    console.log(`    🔬 TOTAL modifiers: ${resultado.length}`);
    return { modifiers: resultado, yaEnModifier };
}

// 🥬 HELPER: Extraer instrucciones de verdura del texto (dentro de paréntesis o al final)
function extraerVerduras(textoLinea) {
    // Buscar contenido entre paréntesis: "(sin cebolla, con todo)"
    const grupos = gruposEntreParentesis(textoLinea);
    if (grupos.length) return grupos.join(', ');
    // Buscar al final: "sin cebolla" o "con todo"
    const matchFinal = textoLinea.match(/(con todo|sin frijol|sin cebolla|sin picante|sin jugo|puro jugo|naturales|sin verdura)/i);
    if (matchFinal) return matchFinal[0];
    return null;
}

// 🥬 HELPER: Resolver qué partes del texto de verduras/instrucciones van al line_note
// Evalúa cada parte (separada por coma) individualmente:
// - Si está cubierta por un modifier → se omite (ya está registrada en Loyverse)
// - Si NO está cubierta → va al line_note como nota libre al cocinero
// Esto permite capturar cualquier requisito específico del cliente ("sin sal", "bien doradita", etc.)
function resolverLineNote(verduras, yaEnModifier) {
    if (!verduras) return null;
    // Conectores/preposiciones que no cuentan como "palabras significativas"
    // "sin" NO es relleno: es lo que voltea la instrucción. Mientras lo fue,
    // "sin frijol" contaba como cubierto por cualquier modificador que dijera
    // "frijol" y se borraba de la nota (ver sinLoNegado).
    const CONECTORES = new Set(['y', 'e', 'o', 'con', 'de', 'la', 'el', 'los', 'las', 'un', 'una', 'muy', 'bien']);
    // "sin queso y sin picante" son dos instrucciones: si una ya va como
    // modificador, a la nota solo pasa la otra.
    const partes = verduras.split(',')
        .flatMap(p => (/^\s*sin\s/i.test(p) ? p.split(/\s+y\s+(?=sin\s)/i) : [p]))
        .map(p => p.trim()).filter(Boolean);
    const noCubiertas = partes.filter(parte => {
        if (!parte) return false;
        const pNorm = parte.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        // Coincidencia exacta con un modifier → cubierta completamente
        if ([...yaEnModifier].some(c => c && (pNorm === c || c === pNorm))) {
            console.log(`  ℹ️  "${parte}" ya está en modifier — omitida del line_note`);
            return false;
        }
        // Si TODAS las palabras significativas de la parte están cubiertas por modifiers → suprimir
        // Ej: "asada y adobada" → palabras sig: ["asada","adobada"] → ambas en yaEnModifier → suprimir
        // Ej: "tortilla bien dorada" → palabras sig: ["tortilla","dorada"] → "dorada" no está → conservar
        // "sin frijol" es una sola cosa: tiene que cubrirla un modificador que diga
        // "sin frijol", no uno que diga "sin" y otro que diga "frijol".
        const sueltas = pNorm.split(/\s+/).filter(w => w.length > 1 && !CONECTORES.has(w));
        const palabrasSig = [];
        for (let i = 0; i < sueltas.length; i++) {
            if (sueltas[i] === 'sin' && sueltas[i + 1]) palabrasSig.push(`sin ${sueltas[++i]}`);
            else palabrasSig.push(sueltas[i]);
        }
        if (palabrasSig.length > 0) {
            const todasCubiertas = palabrasSig.every(w =>
                [...yaEnModifier].some(c => c && (c === w || c.includes(w)
                    || (w.includes(c) && (!w.startsWith('sin ') || c.startsWith('sin ')))))
            );
            if (todasCubiertas) {
                console.log(`  ℹ️  "${parte}" (palabras cubiertas por modifiers) — omitida del line_note`);
                return false;
            }
        }
        return true;
    });
    if (noCubiertas.length === 0) return null;
    const resultado = noCubiertas.join(', ');
    console.log(`  📝 line_note (libre): "${resultado}"`);
    return resultado;
}

module.exports = {
    filtrarModificadoresValidos, extraerInstruccionesCustom, buscarEnGrupo, buscarTodosEnGrupo,
    obtenerModificadoresLoyverse, extraerVerduras, resolverLineNote, verdurasSin, sinLoNegado,
    carneDelNombre,
};

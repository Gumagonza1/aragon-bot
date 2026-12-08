'use strict';
// ─── EL RENGLÓN DE UN COMBO EN EL TICKET ─────────────────────────────────────
//
// Un combo trae varias piezas (quesadilla y taco, tres taquitos…), y lo que el
// cliente pide puede ser para todo el combo ("mixto asada y adobada, con todo")
// o repartido entre las piezas ("quesadilla con todo, taco natural").
//
// Hasta el 8-dic-2026 bastaba que el renglón nombrara dos carnes o dos
// instrucciones de verdura para darlo por repartido y mandarlo completo a la
// nota, sin un solo modificador. Así salían el combo mixto ("mixto asada y
// adobada" nombra dos carnes) y el "sin cebolla, sin picante", que son para
// todo el combo: 59 renglones distintos de los 230 de combo guardados.
//
// Ahora se lee parte por parte (lo que va entre comas):
//   - Una parte reparte cuando nombra una pieza, una cantidad o un "lo demás"
//     junto con una carne o una verdura. Esa parte va a la nota tal cual y no
//     decide ningún modificador.
//   - Las demás son para todo el combo y salen como modificadores: la carne
//     (asada, adobada o Mixto), todos los "sin" y el resto de los grupos.
//   - A la nota va, con las palabras del cliente, lo que ningún modificador
//     del combo cubre. Un modificador que ese combo no tiene en Loyverse no
//     se usa, así que su texto se queda en la nota.
//
// No lleva lista de piezas ni de carnes: las piezas salen del menú y las
// carnes del grupo de carne de los combos en loyverse_config.json.

const { gruposEntreParentesis } = require('./parentesis');
const { normalizar, palabras } = require('./producto_menu');
const {
    buscarEnGrupo, buscarTodosEnGrupo, verdurasSin, sinLoNegado, resolverLineNote,
} = require('./modificadores_ticket');

const GRUPO_CARNE = 'carne_simple';
// "mixto" es mitad asada y mitad adobada; también le dicen revuelto.
const RE_MIXTO = /^(?:mixt|revuelt)[oa]s?$/;
// "carne" sola es asada, pero también es la palabra de "la carne bien picada".
const CARNE_GENERICA = 'carne';
// Palabras que reparten una instrucción entre las piezas del combo ("lo demás
// con todo", "uno natural y otro con todo"). "menos" y "excepto" no: en "con
// todo menos cebolla" lo que se quita es un ingrediente, no una pieza.
const REPARTEN = new Set(['resto', 'demas', 'cada', 'uno', 'unos', 'otro', 'otra', 'otros', 'otras']);
const MITAD = 'mitad';
const RELLENO = new Set(['y', 'e', 'o', 'de', 'del', 'con', 'la', 'el', 'los', 'las', 'lo', 'un', 'una']);

const claves = (grupo) => Object.keys(grupo || {}).filter(k => !k.startsWith('_'));
const limpio = (texto) => normalizar(texto).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
// Como lo busca modificadores_ticket.js: minúsculas y sin acentos, con sus comas.
const plano = (texto) => String(texto || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const como = ({ val }) => ({ modifier_id: val.modifier_id, modifier_option_id: val.option_id });

/**
 * Las piezas que llevan carne (taco, quesadilla, planchada…): la primera
 * palabra de los productos del menú que traen una carne en el nombre.
 *
 * @param {Array<{lista: string[]}>} productos  producto_menu.catalogo(mapa)
 * @param {Iterable<string>} carnes             las carnes del menú (asada, tripa, mixto…)
 * @returns {Set<string>}
 */
function piezasDe(productos, carnes) {
    const deCarne = new Set([...(carnes || [])].map(c => palabras(c)[0]).filter(Boolean));
    const piezas = new Set();
    for (const p of productos || []) {
        if (p.lista[0] !== 'combo' && p.lista.some(w => deCarne.has(w))) piezas.add(p.lista[0]);
    }
    return piezas;
}

/** El grupo de carne de los combos: cada palabra con su opción, y la del mixto. */
function carnesDelCombo(mods) {
    const grupo = (mods && mods[GRUPO_CARNE]) || {};
    const porPalabra = new Map();
    let mixto = null;
    for (const key of claves(grupo)) {
        if (RE_MIXTO.test(key)) mixto = { key, val: grupo[key] };
        else if (!/\s/.test(key)) porPalabra.set(key, { key, val: grupo[key] });
    }
    return { grupo, porPalabra, mixto };
}

/**
 * Qué dice una parte del renglón: qué carnes nombra, si trae una instrucción
 * de verdura y si la reparte entre las piezas.
 */
function leerParte(parte, mods, piezas, carnesCombo, carnesMenu) {
    let t = ` ${limpio(parte)} `;
    // El tipo de combo ("quesadilla y taco") nombra piezas sin repartir nada.
    for (const k of claves(mods.combos).sort((a, b) => b.length - a.length)) t = t.split(k).join(' ');
    // Lo que es instrucción de verdura no cuenta como pieza ("sin frijoles").
    let verdura = false;
    for (const k of claves(mods.ingredientes).sort((a, b) => b.length - a.length)) {
        if (!t.includes(k)) continue;
        verdura = true;
        t = t.split(k).join(' ');
    }
    const todas = t.split(/\s+/).filter(w => w && !RELLENO.has(w));
    // "mitad asada y mitad adobada" es el mixto; "mitad con todo y mitad
    // natural" reparte la verdura.
    const mitad = todas.includes(MITAD);
    const sueltas = todas.filter(w => w !== MITAD);
    const carnes = [];       // opciones de carne que nombra
    const dichas = [];       // con qué palabras
    let mixto = false;
    let ajena = false;       // una carne del menú que los combos no llevan (tripa)
    const otras = [];
    for (const w of sueltas) {
        if (RE_MIXTO.test(w)) { mixto = true; dichas.push(w); }
        else if (w !== CARNE_GENERICA && carnesCombo.porPalabra.has(w)) { carnes.push(carnesCombo.porPalabra.get(w)); dichas.push(w); }
        else { otras.push(w); if (carnesMenu.has(w)) ajena = true; }
    }
    // "carne" sola (o "de carne") es asada; en "la carne bien picada" no es nada.
    const generica = carnesCombo.porPalabra.get(CARNE_GENERICA);
    const resto = otras.filter(w => w !== CARNE_GENERICA);
    if (generica && otras.includes(CARNE_GENERICA) && !resto.length) {
        carnes.push(generica);
        dichas.push(CARNE_GENERICA);
    }
    const reparte = resto.some(w => /^\d+$/.test(w) || REPARTEN.has(w) || piezas.has(w) || piezas.has(w.replace(/s$/, '')));
    const hayCarne = carnes.length > 0 || mixto || ajena;
    if (mitad && hayCarne) dichas.push(MITAD);
    return {
        texto: parte, carnes, dichas, mixto, ajena, verdura,
        // Solo carne ("asada y adobada", "adobada sin cebolla"): es la carne del
        // combo. En "cebollita asada" o "mixto de salsas" la palabra es de otra cosa.
        soloCarne: hayCarne && !resto.length,
        // "3 adobada": la carne con su cantidad y nada más.
        carneContada: hayCarne && !verdura && resto.length > 0 && resto.every(w => /^\d+$/.test(w)),
        porPieza: (reparte && (hayCarne || verdura)) || (mitad && verdura),
    };
}

/** Lo que el renglón trae fuera de los paréntesis, después del nombre. */
function fueraDeParentesis(nombreProducto, textoCompleto) {
    let nivel = 0;
    let fuera = '';
    for (const c of String(textoCompleto || '')) {
        if (c === '(') nivel++;
        else if (c === ')') { if (nivel > 0) nivel--; }
        else if (nivel === 0) fuera += c;
    }
    fuera = fuera.replace(/\s+/g, ' ').trim();
    const nombre = String(nombreProducto || '').trim();
    return fuera.toLowerCase().startsWith(nombre.toLowerCase()) ? fuera.slice(nombre.length).trim() : '';
}

/**
 * Lee las instrucciones de un combo.
 *
 * @returns {{partes: object[], carne: {key: string, val: object}|null, dichas: string[]}}
 *   `carne` es la opción para todo el combo (null si no dijo ninguna, si la
 *   repartió por pieza, si pidió una que los combos no llevan o si Loyverse
 *   no tiene la opción Mixto).
 */
function leer(nombreProducto, textoCompleto, mods, piezas = new Set(), carnes = []) {
    const carnesCombo = carnesDelCombo(mods);
    const carnesMenu = new Set([...carnes].map(c => limpio(c))
        .filter(c => c && !RE_MIXTO.test(c) && !carnesCombo.porPalabra.has(c)));
    const partir = (texto) => String(texto || '').split(/[,;]/).map(p => p.trim()).filter(Boolean);
    const partes = [
        ...gruposEntreParentesis(textoCompleto).flatMap(partir),
        ...partir(fueraDeParentesis(nombreProducto, textoCompleto)),
    ].map(p => leerParte(p, mods || {}, piezas, carnesCombo, carnesMenu));

    const paraTodo = partes.filter(p => !p.porPieza);
    const opcionesDe = (lista) => [...new Map(lista.flatMap(p => p.carnes).map(c => [c.val.option_id, c])).values()];
    // Manda la parte que solo dice la carne ("adobada, con todo, cebollita
    // asada" es de adobada). Sin una así, la única carne que nombre el renglón
    // ("quesadilla de asada con todo, taco de asada natural" es de asada).
    const soloCarne = paraTodo.filter(p => p.soloCarne);
    const delCombo = opcionesDe(soloCarne);
    const nombradas = opcionesDe(partes);
    let carne = null;
    if (partes.some(p => p.ajena)) carne = null;
    else if (soloCarne.length) {
        carne = (soloCarne.some(p => p.mixto) || delCombo.length >= 2) ? carnesCombo.mixto : delCombo[0];
    } else if (paraTodo.some(p => p.mixto)) carne = carnesCombo.mixto;
    else if (nombradas.length === 1 && !partes.some(p => p.mixto)) carne = nombradas[0];
    // "Combo taquitos (3 adobada, naturales)": los tres son de lo mismo, así
    // que la cantidad no reparte nada y la parte no hace falta en la nota.
    if (carne && nombradas.length === 1) {
        for (const p of partes) if (p.carneContada && !p.mixto) p.porPieza = false;
    }
    const dichas = carne ? partes.filter(p => !p.porPieza).flatMap(p => p.dichas) : [];
    return { partes, carne, dichas };
}

/**
 * Los modificadores y la nota del renglón de un combo.
 *
 * @param {string} nombreProducto  "combo del mes"
 * @param {string} textoCompleto   "combo del mes (mixto asada y adobada, con todo)"
 * @param {object} cfg
 * @param {object} cfg.mods        loyverse_config.modificadores
 * @param {Set<string>} [cfg.piezas]   piezasDe(...)
 * @param {Iterable<string>} [cfg.carnes]  las carnes del menú
 * @param {(m: object[]) => {validos: object[]}} [cfg.filtrar]  deja los que ese combo tiene en Loyverse
 * @returns {{modificadores: Array<{modifier_id: string, modifier_option_id: string}>, nota: string|null}}
 */
function armar(nombreProducto, textoCompleto, { mods, piezas, carnes, filtrar } = {}) {
    const lectura = leer(nombreProducto, textoCompleto, mods, piezas, carnes);
    const unir = (lista) => lista.map(p => p.texto).join(', ') || null;
    if (!mods) return { modificadores: [], nota: unir(lectura.partes) };

    const t = plano(textoCompleto);
    const paraTodo = lectura.partes.filter(p => !p.porPieza);
    // Las verduras se buscan solo en lo que es para todo el combo.
    const tv = plano(`${nombreProducto} (${paraTodo.map(p => p.texto).join(', ')})`);
    const elegidos = [];
    const sin = verdurasSin(mods.ingredientes, tv);
    if (sin.length >= 2) elegidos.push(...sin);
    else elegidos.push(buscarEnGrupo(mods.ingredientes, tv));
    elegidos.push(lectura.carne);
    elegidos.push(buscarEnGrupo(mods.combos, t));
    elegidos.push(...buscarTodosEnGrupo(mods.bebidas, t));
    elegidos.push(buscarEnGrupo(mods.extras, sinLoNegado(t)));
    elegidos.push(buscarEnGrupo(mods.postres, sinLoNegado(t)));

    const hallados = elegidos.filter(Boolean);
    const todos = hallados.map(como);
    const validos = filtrar ? filtrar(todos).validos : todos;
    const usados = new Set(validos.map(v => v.modifier_option_id));

    // Lo que ya dice un modificador no se repite en la nota.
    const cubierto = new Set(hallados.filter(h => usados.has(h.val.option_id)).map(h => h.key));
    if (lectura.carne && usados.has(lectura.carne.val.option_id)) lectura.dichas.forEach(w => cubierto.add(w));

    const nota = lectura.partes
        .map(p => (p.porPieza ? p.texto : resolverLineNote(p.texto, cubierto)))
        .filter(Boolean).join(', ') || null;
    return { modificadores: validos, nota };
}

module.exports = { piezasDe, leer, armar };

'use strict';
// ─── LO QUE NUNCA DEBE LLEGAR AL CLIENTE ─────────────────────────────────────
//
// Visto en las pláticas de sep–oct 2026:
//   - una cuenta con letras birmanas en lugar de emojis y acentos
//     ("ပေ Env o: $20", "ဲCon cu nto vas a pagar?");
//   - 🛼 (patín) en lugar de 🛵;
//   - notas del prompt que la IA copió al cliente: "(asumimos asada por
//     default)", y un renglón "Conserva su tarifa de siempre" dentro del bloque
//     ORDEN CONFIRMADA.
//
// Lo que tiene arreglo seguro se arregla aquí (limpiar). Un texto roto no:
// revisar() lo detecta para pedirle otra respuesta a la IA, y quitarBasura()
// es el último recurso si la segunda también sale rota.

// Escrituras que no caben en una plática en español. Emojis, acentos, ñ, ¿¡ y
// el signo de pesos quedan fuera de estos rangos.
const ESCRITURAS_AJENAS = new RegExp('[' + [
    'Ͱ-Ͽ', // griego
    'Ѐ-ԯ', // cirílico
    '԰-֏', // armenio
    '֐-׿', // hebreo
    '؀-ۿ', // árabe
    '܀-ݏ', // siriaco
    'ހ-޿', // thaana
    'ऀ-෿', // índicas
    '฀-໿', // tailandés, lao
    'ༀ-࿿', // tibetano
    'က-႟', // birmano (el caso de oct-2026)
    'Ⴀ-ჿ', // georgiano
    'ᄀ-ᇿ', // jamo coreano
    'ሀ-᏿', // etíope, cherokee
    'ក-៿', // jemer
    '぀-ヿ', // kana
    '㐀-䶿', // CJK
    '一-鿿', // CJK
    '가-힯', // hangul
    '-', // uso privado
    '�',        // carácter de reemplazo
].join('') + ']', 'g');

// Rótulos del prompt (index.js y instrucciones.txt) que solo ve la IA.
const MARCAS_INTERNAS = [
    'DATO INTERNO', 'PERFIL DEL CLIENTE', 'HISTORIAL DE CONVERSACIÓN', 'NUEVO MENSAJE',
    'FIN_MENSAJE', '<MENSAJE>', 'PRECIOS VIGENTES', 'RECORDATORIO PRE-CUENTA',
    'CASO A ACTIVO', 'Handle,Nombre,Categoria',
];

const NOTA_SUPUESTO = /[ \t]*\([^()\n]*\b(?:asum\w*|por default)\b[^()\n]*\)/gi;
const RENGLON_TARIFA = /^[ \t]*Conserva su tarifa de siempre[^\n]*(?:\n|$)/gim;

const marcaInterna = texto => MARCAS_INTERNAS.find(m => texto.includes(m)) || null;

/**
 * ¿La respuesta trae algo que no tiene arreglo seguro?
 * @returns {string|null} el motivo, o null si está bien
 */
function revisar(texto) {
    const t = String(texto || '');
    ESCRITURAS_AJENAS.lastIndex = 0;
    if (ESCRITURAS_AJENAS.test(t)) return 'letras de otro alfabeto';
    const marca = marcaInterna(t);
    if (marca) return `una marca interna del prompt ("${marca}")`;
    return null;
}

/** Arreglos seguros: el emoji equivocado y las notas internas conocidas. */
function limpiar(texto) {
    return String(texto || '')
        .replace(/🛼/g, '🛵')
        .replace(NOTA_SUPUESTO, '')
        .replace(RENGLON_TARIFA, '');
}

/** Último recurso: quita las letras ajenas y los renglones con marcas internas. */
function quitarBasura(texto) {
    return String(texto || '')
        .replace(ESCRITURAS_AJENAS, '')
        .split('\n')
        .filter(renglon => !marcaInterna(renglon))
        .join('\n');
}

module.exports = { revisar, limpiar, quitarBasura, MARCAS_INTERNAS };

'use strict';
// ─── EL RAZONAMIENTO QUE SE CUELA EN EL MENSAJE AL CLIENTE ──────────────────
//
// Gemini contesta en JSON y el campo `texto` es lo que se le manda al cliente.
// Las partes de pensamiento (thought:true) ya se quitan en geminiText, pero a
// veces el modelo piensa en voz alta DENTRO del texto. 21-nov-2026, 23:40:
//
//   "El cliente dijo 'Me manda', por lo que es a domicilio. Como el contacto es
//    'T🦦' (sin número, Caso B), para el envío: Para calcular el costo de envío,
//    ¿me compartes tu ubicación con el pin de WhatsApp? 📍"
//
// Le llegó al cliente con el nombre de su contacto y un caso interno de las
// instrucciones. Aquí se quitan las frases que solo salen al pensar en voz
// alta: hablan del cliente o de su contacto en tercera persona, o de las
// reglas internas. Lo demás del renglón se queda (ahí, la pregunta del pin).
// El bloque ORDEN CONFIRMADA no se toca: lo lee Loyverse y sus notas son del
// pedido.

// Al cliente se le habla de tú: estas frases no son para él.
const SENALES = [
    /\bel cliente\b/i,
    /\bel contacto\b/i,
    /\bnombre del contacto\b/i,
    /\bcaso [abc]\b/i,
    /\bdato interno\b/i,
    /\bsystem prompt\b/i,
];

const INICIO_ORDEN = /ORDEN CONFIRMADA/;
const FIN_ORDEN = /^-{6,}\s*$/;
// Fin de frase: punto, cierre de pregunta o admiración, o dos puntos, seguido
// de espacio y de lo que empieza otra frase.
const FIN_DE_FRASE = /(?<=[.!?:])\s+(?=[¿¡"'A-ZÁÉÍÓÚÑ])/u;

const esRazonamiento = (frase) => SENALES.some(re => re.test(frase));

/** Un renglón sin sus frases de razonamiento ('' si todo era razonamiento). */
function limpiarRenglon(renglon, quitado) {
    if (!esRazonamiento(renglon)) return renglon;
    const quedan = [];
    for (const frase of renglon.split(FIN_DE_FRASE)) {
        if (esRazonamiento(frase)) quitado.push(frase.trim());
        else quedan.push(frase);
    }
    return quedan.join(' ').trim();
}

/** Un mensaje (lo que va entre ===SEPARAR===) sin el razonamiento. */
function limpiarParte(parte, quitado) {
    const renglones = parte.split('\n');
    const salida = [];
    let enOrden = false;
    for (const r of renglones) {
        if (INICIO_ORDEN.test(r)) enOrden = true;
        if (enOrden) {
            salida.push(r);
            if (FIN_ORDEN.test(r)) enOrden = false;
            continue;
        }
        const limpio = limpiarRenglon(r, quitado);
        if (limpio || !esRazonamiento(r)) salida.push(limpio);
    }
    return salida.join('\n');
}

/**
 * @param {string} texto  la respuesta de la IA, con sus ===SEPARAR===
 * @returns {{texto: string, quitado: string[]}}  quitado: las frases que se quitaron
 */
function quitarRazonamiento(texto) {
    const original = String(texto || '');
    if (!esRazonamiento(original)) return { texto: original, quitado: [] };
    const quitado = [];
    // El separador se conserva tal como vino (la IA a veces pone 2 o 4 "=").
    const trozos = original.split(/(={2,4}\s*SEPARAR\s*={2,4})/);
    const partes = [];
    for (let i = 0; i < trozos.length; i += 2) {
        const limpia = limpiarParte(trozos[i], quitado);
        if (limpia.trim()) partes.push({ texto: limpia, sep: trozos[i - 1] });
    }
    if (!quitado.length) return { texto: original, quitado };
    const unido = partes.map((p, i) => (i ? (p.sep || '===SEPARAR===') : '') + p.texto).join('');
    return { texto: unido, quitado };
}

module.exports = { quitarRazonamiento, esRazonamiento };

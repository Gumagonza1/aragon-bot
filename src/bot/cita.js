'use strict';
// ─── MENSAJE CITADO ──────────────────────────────────────────────────────────
//
// Cuando el cliente responde citando algo, la IA recibe lo citado entre
// corchetes junto a su mensaje. Hasta el 10-oct-2026 toda cita salía como
// "[El cliente respondió al estado: ...]", y el prompt dice que lo de un estado
// es información que EL CLIENTE YA DIO. Un cliente citó el número de cuenta que
// le mandó el bot y escribió "Esta es": la IA lo tomó por captura y contestó
// "¡Transferencia recibida!" sin que hubiera ninguna.
//
// Aquí se decide de quién es lo citado (un estado del negocio, un mensaje del
// bot, uno del propio cliente, o no se sabe) y cómo se nombra si es un archivo.

// Lo citado viaja en cada mensaje: una cuenta o una ORDEN CONFIRMADA completas
// no le dicen nada más a la IA que el principio.
const MAX_CITA = 300;
const SEPARAR = /={2,4}\s*SEPARAR\s*={2,4}/;

const ETIQUETAS = {
    estado:  'El cliente respondió al estado',
    bot:     'El cliente citó tu mensaje',
    cliente: 'El cliente citó un mensaje suyo',
    mensaje: 'El cliente citó un mensaje',
};

// Cualquiera de las etiquetas de arriba, para quitarlas donde estorban.
const RE_CITA = /\[El cliente (?:respondió al estado|citó [^:\]]*): "[^"]*"\]/g;

const normalizar = s => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
const jid = v => String(v?._serialized || v || '');

/** Cada burbuja que mandó el bot en este historial, normalizada. */
function burbujasDelBot(historial) {
    return String(historial || '')
        .split(/\n(?=(?:Cliente|Bot): )/)
        .filter(t => t.startsWith('Bot: '))
        .flatMap(t => t.slice('Bot: '.length).split(SEPARAR))
        .map(normalizar)
        .filter(Boolean);
}

/**
 * De quién es lo citado. WhatsApp cita el mensaje completo, así que uno del
 * bot es igual a una de sus burbujas del historial; un caption de estado
 * ("Combo del mes") no es igual a ninguna.
 *
 * @param {object} c
 * @param {string} c.texto         lo citado
 * @param {*}      [c.remoteJid]   quotedRemoteJid del mensaje: status@broadcast en un estado
 * @param {*}      [c.participante] quotedParticipant: quién escribió lo citado
 * @param {string} [c.remitente]   quién escribe ahora (el cliente)
 * @param {string} [c.historial]   historial de la plática
 * @returns {'estado'|'bot'|'cliente'|'mensaje'}
 */
function origenCita({ texto, remoteJid, participante, remitente, historial }) {
    if (jid(remoteJid).includes('status@broadcast')) return 'estado';
    const t = normalizar(texto);
    if (t && burbujasDelBot(historial).includes(t)) return 'bot';
    const de = jid(participante);
    if (de && remitente && de === jid(remitente)) return 'cliente';
    // Sin más datos se queda como antes: lo que más se cita son los estados.
    return remoteJid ? 'mensaje' : 'estado';
}

/** Lo que se le pega al mensaje del cliente: ` [Etiqueta: "lo citado"]`. */
function etiquetaCita(origen, texto) {
    let t = String(texto || '').trim();
    if (t.length > MAX_CITA) t = `${t.slice(0, MAX_CITA).trimEnd()}…`;
    return ` [${ETIQUETAS[origen] || ETIQUETAS.mensaje}: "${t}"]`;
}

// ─── QUÉ SE CITÓ ─────────────────────────────────────────────────────────────
//
// En un mensaje con archivo (foto, video, ubicación, sticker…) el `body` de lo
// citado no es texto: es la miniatura en base64. El 14-oct-2026 un cliente
// citó la ubicación que había mandado y a la IA le llegó la cita vacía
// (`[El cliente citó un mensaje suyo: ""]`): el limpiador tira el base64, con
// razón, y no quedaba nada. Aquí cada tipo se nombra con palabras.

const NOMBRE_DEL_TIPO = {
    image:         'una foto',
    video:         'un video',
    sticker:       'un sticker',
    ptt:           'una nota de voz',
    audio:         'un audio',
    document:      'un documento',
    location:      'la ubicación que mandó (pin de WhatsApp)',
    live_location: 'la ubicación en vivo que mandó',
    vcard:         'un contacto',
    multi_vcard:   'unos contactos',
    order:         'un carrito del catálogo',
    product:       'un producto del catálogo',
    poll_creation: 'una encuesta',
};

const esDeTexto = q => !q.type || q.type === 'chat';

/**
 * El texto que trae lo citado: el mensaje si es de texto, el pie si es un
 * archivo. Nunca el `body` de un archivo. Con esto se compara contra las
 * burbujas del bot.
 */
function textoCitado(q) {
    if (!q) return '';
    return String((esDeTexto(q) ? q.body : q.caption) || '').trim();
}

/**
 * Cómo se le nombra a la IA lo citado. Devuelve '' si no hay nada que decir.
 * La foto de un estado se queda como siempre, solo con su pie: la imagen viaja
 * aparte como [IMAGEN DEL ESTADO].
 */
function describirCita(q, origen) {
    if (!q) return '';
    const texto = textoCitado(q);
    if (esDeTexto(q)) return texto;
    if (q.type === 'image' && origen === 'estado') return texto;

    let d = NOMBRE_DEL_TIPO[q.type] || `un mensaje de tipo ${q.type}`;
    if (q.type === 'location' || q.type === 'live_location') {
        if (q.loc) d += ` (${String(q.loc).replace(/\s+/g, ' ').trim()})`;
        if (q.lat != null && q.lng != null) d += ` en ${q.lat},${q.lng}`;
    }
    if (q.type === 'document' && q.filename) d += ` llamado ${q.filename}`;
    if (q.type === 'product' && q.title) d += `: ${q.title}`;
    if (q.type === 'order' && Number(q.itemCount) > 0) d += ` de ${q.itemCount} producto(s)`;
    if (q.type === 'poll_creation' && q.pollName) d += `: ${q.pollName}`;
    if (texto) d += ` con el texto: ${texto}`;
    return d;
}

/**
 * De quién es lo citado y cómo se nombra, a partir de lo que trae el mensaje
 * entrante (`msg.rawData`).
 *
 * @returns {{ origen: string, descripcion: string }}
 */
function leerCita({ citado, remoteJid, participante, remitente, historial }) {
    const origen = origenCita({ texto: textoCitado(citado), remoteJid, participante, remitente, historial });
    return { origen, descripcion: describirCita(citado, origen) };
}

// ─── EL PIN QUE EL CLIENTE SEÑALA ────────────────────────────────────────────
//
// 24-nov-2026, ticket 5041: "A esta ubicación", citando el pin que el cliente
// había mandado otro día. La IA lo leyó, pero para el código no era un pin de
// la sesión: la entrega se fue "varios lugares, va sin GPS" y el envío se cobró
// con la tarifa de siempre. Citar su propia ubicación es volver a mandarla.

/**
 * Las coordenadas de una ubicación que el cliente citó de sus propios mensajes,
 * o null. Una ubicación de otro (el bot, un estado, otra persona) no cuenta.
 * @param {object} citado  msg.rawData.quotedMsg
 * @param {string} origen  el de origenCita
 * @returns {{lat:number, lon:number}|null}
 */
function pinCitado(citado, origen) {
    if (origen !== 'cliente' || !citado) return null;
    if (citado.type !== 'location' && citado.type !== 'live_location') return null;
    const lat = Number(citado.lat);
    const lon = Number(citado.lng);
    if (citado.lat == null || citado.lng == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) return null;
    return { lat, lon };
}

module.exports = {
    origenCita, etiquetaCita, burbujasDelBot, textoCitado, describirCita, leerCita, pinCitado,
    RE_CITA, MAX_CITA,
};

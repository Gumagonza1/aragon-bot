// 🧪 PRUEBAS DEL MENSAJE CITADO (src/bot/cita.js)
//
// Toda cita salía como "respondió al estado", y el prompt toma lo de un estado
// como información que el cliente ya dio. El 3-oct-2026 un cliente citó el
// número de cuenta del bot, escribió "Esta es", y la IA contestó
// "¡Transferencia recibida!" sin captura.
//
//   node --test tests/cita.test.js

const test   = require('node:test');
const assert = require('node:assert');

const {
    origenCita, etiquetaCita, burbujasDelBot, textoCitado, describirCita, leerCita, RE_CITA, MAX_CITA,
} = require('../src/bot/cita');

// Miniatura en base64 como la que trae el `body` de un archivo citado.
const MINIATURA = '/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRy' + 'A'.repeat(400);

const HISTORIAL = [
    'Cliente: Me das 2 combos del mes',
    'Bot: ✅ --- ORDEN CONFIRMADA --- ✅',
    '🌮 PEDIDO:',
    '- 2 combo del mes (asada, con todo)',
    '💳 PAGO: Transferencia',
    '------------------------------------',
    '¡Listo! Comenzaremos a prepararlo.===SEPARAR===TU_CLABE_AQUI===SEPARAR===Banco: TU_BANCO',
    'Concepto: Tacos',
    'Cliente: Gracias',
    'Bot: ¡Con mucho gusto! 😊',
    '',
].join('\n');

test('el número de cuenta que mandó el bot es una cita del bot, no un estado', () => {
    assert.strictEqual(origenCita({ texto: 'TU_CLABE_AQUI', historial: HISTORIAL }), 'bot');
});

test('una burbuja de varias líneas también se reconoce, sin importar espacios', () => {
    assert.strictEqual(origenCita({ texto: 'Banco: TU_BANCO\nConcepto:   Tacos', historial: HISTORIAL }), 'bot');
    assert.strictEqual(origenCita({ texto: '¡Con mucho gusto! 😊', historial: HISTORIAL }), 'bot');
});

test('el caption de un estado sigue siendo estado aunque se parezca a lo que dijo el bot', () => {
    // "Combo del mes" aparece dentro de una burbuja del bot, pero no es una burbuja entera.
    assert.strictEqual(origenCita({ texto: 'Combo del mes', historial: HISTORIAL }), 'estado');
});

test('status@broadcast manda aunque el texto coincida con el bot', () => {
    assert.strictEqual(origenCita({
        texto: '¡Con mucho gusto! 😊', remoteJid: 'status@broadcast', historial: HISTORIAL,
    }), 'estado');
    assert.strictEqual(origenCita({
        texto: 'Combo del mes', remoteJid: { _serialized: 'status@broadcast' },
    }), 'estado');
});

test('lo que escribió el mismo cliente se reconoce por el participante', () => {
    assert.strictEqual(origenCita({
        texto: 'Me das 2 combos', participante: { _serialized: '123@lid' }, remitente: '123@lid',
    }), 'cliente');
});

test('una cita de otra plática sin coincidencia no se hace pasar por estado', () => {
    assert.strictEqual(origenCita({ texto: 'algo', remoteJid: 'otro-chat@c.us' }), 'mensaje');
});

test('sin historial ni datos de WhatsApp queda como antes: estado', () => {
    assert.strictEqual(origenCita({ texto: 'Combo familiar' }), 'estado');
    assert.strictEqual(origenCita({ texto: '' , historial: HISTORIAL }), 'estado');
});

test('etiquetas: el estado conserva la de siempre y el bot lleva la suya', () => {
    assert.strictEqual(etiquetaCita('estado', 'Combo del mes'), ' [El cliente respondió al estado: "Combo del mes"]');
    assert.strictEqual(etiquetaCita('bot', '6611'), ' [El cliente citó tu mensaje: "6611"]');
    assert.strictEqual(etiquetaCita('cliente', 'x'), ' [El cliente citó un mensaje suyo: "x"]');
    assert.strictEqual(etiquetaCita('raro', 'x'), ' [El cliente citó un mensaje: "x"]');
});

test('una cita larga se recorta', () => {
    const e = etiquetaCita('bot', 'a'.repeat(MAX_CITA + 50));
    assert.ok(e.includes('a'.repeat(MAX_CITA) + '…'));
    assert.ok(!e.includes('a'.repeat(MAX_CITA + 1)));
});

test('RE_CITA quita cualquiera de las etiquetas', () => {
    const texto = `Esta es${etiquetaCita('bot', '6611')} y${etiquetaCita('estado', 'Combo')}`;
    assert.strictEqual(texto.replace(RE_CITA, '').replace(/\s+/g, ' ').trim(), 'Esta es y');
});

test('burbujasDelBot no mezcla lo del cliente', () => {
    const b = burbujasDelBot(HISTORIAL);
    assert.ok(b.includes('tu_clabe_aqui'), 'se guardan normalizadas');
    assert.ok(!b.some(x => x.includes('gracias')));
});

// ─── Qué se citó (archivos) ──────────────────────────────────────────────────
// El 14-oct-2026 un cliente citó la ubicación que había mandado y a la IA le
// llegó `[El cliente citó un mensaje suyo: ""]`: el body era la miniatura del
// mapa y el limpiador la tiró.

const UBICACION = { type: 'location', body: MINIATURA, lat: 19.43261, lng: -99.13327 };

test('la ubicación citada se nombra con sus coordenadas, sin la miniatura', () => {
    const d = describirCita(UBICACION, 'cliente');
    assert.strictEqual(d, 'la ubicación que mandó (pin de WhatsApp) en 19.43261,-99.13327');
    assert.ok(!d.includes('/9j/'));
});

test('el caso del 14-oct: la cita de su ubicación ya no llega vacía', () => {
    const { origen, descripcion } = leerCita({
        citado: UBICACION, remoteJid: '123@lid', participante: '123@lid', remitente: '123@lid',
    });
    assert.strictEqual(origen, 'cliente');
    assert.strictEqual(etiquetaCita(origen, descripcion),
        ' [El cliente citó un mensaje suyo: "la ubicación que mandó (pin de WhatsApp) en 19.43261,-99.13327"]');
});

test('una ubicación con nombre de lugar lo incluye', () => {
    assert.strictEqual(describirCita({ ...UBICACION, loc: 'Plaza Ejemplo\nCalle Falsa 123' }, 'cliente'),
        'la ubicación que mandó (pin de WhatsApp) (Plaza Ejemplo Calle Falsa 123) en 19.43261,-99.13327');
});

test('la foto de un estado sigue como siempre: solo su pie, la imagen va aparte', () => {
    const foto = { type: 'image', body: MINIATURA, caption: 'Combo del mes', mimetype: 'image/jpeg' };
    assert.strictEqual(describirCita(foto, 'estado'), 'Combo del mes');
    assert.strictEqual(describirCita({ ...foto, caption: '' }, 'estado'), '', 'sin pie no se etiqueta; viaja como [IMAGEN DEL ESTADO]');
});

test('una foto que no es de estado se nombra aunque no traiga pie', () => {
    assert.strictEqual(describirCita({ type: 'image', body: MINIATURA }, 'cliente'), 'una foto');
    assert.strictEqual(describirCita({ type: 'image', body: MINIATURA, caption: 'así quedó' }, 'bot'),
        'una foto con el texto: así quedó');
});

test('cada archivo se nombra con palabras y nunca con su body', () => {
    const casos = [
        [{ type: 'video', body: MINIATURA, caption: 'el de ayer' }, 'un video con el texto: el de ayer'],
        [{ type: 'video', body: MINIATURA }, 'un video'],
        [{ type: 'sticker', body: MINIATURA, mimetype: 'image/webp' }, 'un sticker'],
        [{ type: 'ptt', body: '' }, 'una nota de voz'],
        [{ type: 'document', body: MINIATURA, filename: 'comprobante.pdf' }, 'un documento llamado comprobante.pdf'],
        [{ type: 'live_location', body: MINIATURA, lat: 19.4, lng: -99.1 }, 'la ubicación en vivo que mandó en 19.4,-99.1'],
        [{ type: 'order', body: MINIATURA, itemCount: 3 }, 'un carrito del catálogo de 3 producto(s)'],
        [{ type: 'product', body: MINIATURA, title: 'Torta de asada' }, 'un producto del catálogo: Torta de asada'],
        [{ type: 'algo_nuevo', body: MINIATURA }, 'un mensaje de tipo algo_nuevo'],
    ];
    for (const [q, esperado] of casos) {
        assert.strictEqual(describirCita(q, 'cliente'), esperado, q.type);
    }
});

test('el texto de un mensaje de texto pasa tal cual', () => {
    assert.strictEqual(describirCita({ type: 'chat', body: '  ¿Lo pasas a recoger?  ' }, 'bot'), '¿Lo pasas a recoger?');
    assert.strictEqual(describirCita({ body: 'sin tipo' }, 'mensaje'), 'sin tipo');
});

test('contra las burbujas del bot se compara el pie, no la miniatura', () => {
    assert.strictEqual(textoCitado({ type: 'image', body: MINIATURA, caption: 'Hola' }), 'Hola');
    assert.strictEqual(textoCitado(UBICACION), '');
    const { origen } = leerCita({ citado: { type: 'chat', body: '¡Con mucho gusto! 😊' }, remoteJid: '1@lid', historial: HISTORIAL });
    assert.strictEqual(origen, 'bot');
});

test('un estado de video ya no llega vacío', () => {
    const { origen, descripcion } = leerCita({
        citado: { type: 'video', body: MINIATURA, caption: 'Hoy hay birria' }, remoteJid: 'status@broadcast',
    });
    assert.strictEqual(origen, 'estado');
    assert.strictEqual(descripcion, 'un video con el texto: Hoy hay birria');
});

test('sin cita no hay nada que decir', () => {
    assert.strictEqual(describirCita(null, 'cliente'), '');
    assert.strictEqual(textoCitado(undefined), '');
});

test('RE_CITA también quita la etiqueta de un archivo citado', () => {
    const texto = `aquí${etiquetaCita('cliente', describirCita(UBICACION, 'cliente'))}`;
    assert.strictEqual(texto.replace(RE_CITA, '').trim(), 'aquí');
});

// ─── El pin que el cliente señala (ticket 5041, 24-nov-2026) ─────────────────
const { pinCitado } = require('../src/bot/cita');
const UBICACION_5041 = { type: 'location', lat: 24.7801234, lng: -107.4012345, body: MINIATURA };

test('5041: la ubicación propia que el cliente cita es su pin', () => {
    assert.deepStrictEqual(pinCitado(UBICACION_5041, 'cliente'), { lat: 24.7801234, lon: -107.4012345 });
});

test('una ubicación en vivo citada también cuenta', () => {
    assert.deepStrictEqual(pinCitado({ ...UBICACION_5041, type: 'live_location' }, 'cliente'), { lat: 24.7801234, lon: -107.4012345 });
});

test('la ubicación de otro (bot, estado, otra persona) no es pin del cliente', () => {
    for (const origen of ['bot', 'estado', 'mensaje']) assert.strictEqual(pinCitado(UBICACION_5041, origen), null);
});

test('una cita que no es ubicación, o sin coordenadas, no da pin', () => {
    assert.strictEqual(pinCitado({ type: 'image', body: MINIATURA }, 'cliente'), null);
    assert.strictEqual(pinCitado({ type: 'location', body: MINIATURA }, 'cliente'), null);
    assert.strictEqual(pinCitado({ type: 'location', lat: 0, lng: 0 }, 'cliente'), null);
    assert.strictEqual(pinCitado({ type: 'location', lat: 'x', lng: -107.4 }, 'cliente'), null);
    assert.strictEqual(pinCitado(null, 'cliente'), null);
});

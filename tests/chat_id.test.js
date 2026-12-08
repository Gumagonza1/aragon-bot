'use strict';

// 🧪 PRUEBAS DEL DESTINO DE WHATSAPP (src/bot/chat_id.js)
//
// Los casos reproducen el log del bot y la base de entregas del 17/07/2026, el
// día que se encontró el bug: dos entregas que nunca llegaron. Los teléfonos y
// LIDs de esta copia son de ejemplo, con el mismo largo que los originales.
//
// Módulo puro: sin red, sin DB, sin WhatsApp.

const test = require('node:test');
const assert = require('node:assert/strict');

const { construirChatId, resolverTelefono } = require('../src/bot/chat_id');

// Mapa con la forma de "🔗 LID mapeado: ..." del log de producción.
const LID_MAP = {
    '72222222222594@lid':  '5216675550102@c.us',   // cliente de ejemplo A
    '194444444444662@lid': '5216675550103@c.us',   // cliente de ejemplo B
};

test('teléfono local de 10 dígitos → le pone la lada 521', () => {
    assert.equal(construirChatId('6675550101'), '5216675550101@c.us');
});

test('teléfono que ya trae lada de 13 dígitos → se respeta tal cual', () => {
    assert.equal(construirChatId('5216675550101'), '5216675550101@c.us');
});

test('teléfono de 12 dígitos (52 sin el 1) → se respeta tal cual', () => {
    // La cola trae de 12 y de 13. Recortar o "normalizar" rompería unos u otros.
    assert.equal(construirChatId('526671234567'), '526671234567@c.us');
});

test('LID conocido → usa el TELÉFONO REAL, no el LID', () => {
    // El bug exacto: esto mandaba a 72222222222594@c.us y se perdía.
    assert.equal(construirChatId('72222222222594', LID_MAP), '5216675550102@c.us');
});

test('LID conocido de 15 dígitos → usa el teléfono real', () => {
    assert.equal(construirChatId('194444444444662', LID_MAP), '5216675550103@c.us');
});

test('LID DESCONOCIDO → cae al sufijo @lid, nunca a @c.us', () => {
    // Pasa en cada reinicio del bot: lidMap arranca vacío. Sin este respaldo,
    // toda entrega previa al reinicio se volvería a perder en silencio.
    assert.equal(construirChatId('263333333333735', {}), '263333333333735@lid');
});

test('LID desconocido con el mapa poblado de OTROS LIDs → sigue cayendo a @lid', () => {
    assert.equal(construirChatId('31111111111258', LID_MAP), '31111111111258@lid');
});

test('nunca arma un @c.us con algo más largo que un teléfono', () => {
    // La invariante que importa: un @c.us con un LID es un chat inexistente y
    // sendMessage NO truena — el mensaje se pierde sin dejar rastro.
    for (const lid of ['72222222222594', '194444444444662', '263333333333735']) {
        const chatId = construirChatId(lid, {});
        assert.ok(!chatId.endsWith('@c.us'), `${lid} terminó en @c.us`);
    }
});

test('limpia separadores del número', () => {
    assert.equal(construirChatId('667-555-0101'), '5216675550101@c.us');
    assert.equal(construirChatId('+52 1 667 555 0101'), '5216675550101@c.us');
});

test('el mapa gana aunque el largo parezca teléfono', () => {
    // E.164 llega a 15 dígitos: el largo no basta como prueba. Si el bot ya
    // resolvió el contacto, esa respuesta manda.
    const mapa = { '1234567890@lid': '5216670000000@c.us' };
    assert.equal(construirChatId('1234567890', mapa), '5216670000000@c.us');
});

test('self-map en lidMap (LID → mismo número @c.us) se ignora, cae al @lid', () => {
    // Pasa cuando getContact() no traía teléfono y se guardó el propio LID.
    // Ese @c.us no existe y sendMessage falla callado — peor que no tener mapa.
    const mapa = { '31111111111258@lid': '31111111111258@c.us' };
    assert.equal(construirChatId('31111111111258', mapa), '31111111111258@lid');
});

test('self-map NO afecta a un LID legítimamente resuelto en el mismo mapa', () => {
    const mapa = {
        '31111111111258@lid': '31111111111258@c.us',   // envenenado
        '72222222222594@lid': '5216675550102@c.us',    // bueno
    };
    assert.equal(construirChatId('72222222222594', mapa), '5216675550102@c.us');
    assert.equal(construirChatId('31111111111258', mapa), '31111111111258@lid');
});

test('identificador vacío o basura → truena en vez de mandar a la nada', () => {
    assert.throws(() => construirChatId(''), /vacío/);
    assert.throws(() => construirChatId(null), /vacío/);
    assert.throws(() => construirChatId('sin-digitos'), /vacío/);
});

// ── resolverTelefono: lo que se guarda en el recibo y en la entrega ──────────

test('resolverTelefono: chat por LID conocido → el TELÉFONO real, sin sufijo', () => {
    // El bug del recibo: guardaba 72222222222594 (el LID) en vez del teléfono.
    assert.equal(resolverTelefono('72222222222594@lid', LID_MAP), '5216675550102');
});

test('resolverTelefono: chat normal @c.us → el número tal cual, sin sufijo', () => {
    assert.equal(resolverTelefono('5216675550101@c.us', LID_MAP), '5216675550101');
});

test('resolverTelefono: LID desconocido → devuelve el LID, como hoy', () => {
    // No se puede inventar un teléfono. Igual que el comportamiento actual:
    // el arreglo nunca deja las cosas peor de como están.
    assert.equal(resolverTelefono('263333333333735@lid', {}), '263333333333735');
});

test('resolverTelefono: nunca deja sufijos pegados al número', () => {
    for (const chat of ['6675550101@c.us', '72222222222594@lid', '194444444444662@lid']) {
        const num = resolverTelefono(chat, LID_MAP);
        assert.match(num, /^\d+$/, `${chat} devolvió "${num}"`);
    }
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { soloDigitos, esTelefonoPlausible, resolverLidAPhone } = require('../src/bot/lid_phone');

// LIDs y teléfonos reales del log de producción (31/08/2026): el bot escribía
// "WA 31111111111258" (un LID) en el recibo de Loyverse en vez del teléfono.
const LID = '31111111111258@lid';
const LID_DIGITS = '31111111111258';
const TEL = '5216671234567';

// ── soloDigitos ──────────────────────────────────────────────────────────────
test('soloDigitos limpia sufijos y basura', () => {
    assert.equal(soloDigitos('5216671234567@c.us'), '5216671234567');
    assert.equal(soloDigitos('5216671234567@s.whatsapp.net'), '5216671234567');
    assert.equal(soloDigitos('+52 1 667 123 4567'), '5216671234567');
    assert.equal(soloDigitos(null), '');
});

// ── esTelefonoPlausible ──────────────────────────────────────────────────────
test('acepta teléfono local de 10 dígitos', () => {
    assert.equal(esTelefonoPlausible('6671234567'), true);
});
test('acepta teléfono MX con lada (12 y 13 dígitos, empieza con 52)', () => {
    assert.equal(esTelefonoPlausible('526671234567'), true);
    assert.equal(esTelefonoPlausible('5216671234567'), true);
});
test('rechaza un LID de 14 dígitos', () => {
    assert.equal(esTelefonoPlausible('31111111111258'), false);
});
test('rechaza 13 dígitos que no empiezan con 52 (LID)', () => {
    assert.equal(esTelefonoPlausible('1234567890123'), false);
});
test('rechaza el valor que es igual al propio LID (self-map)', () => {
    assert.equal(esTelefonoPlausible(LID_DIGITS, LID_DIGITS), false);
    // aunque por longitud pareciera pasar:
    assert.equal(esTelefonoPlausible('5216671234567', '5216671234567'), false);
});
test('rechaza vacío / basura', () => {
    assert.equal(esTelefonoPlausible(''), false);
    assert.equal(esTelefonoPlausible('abc'), false);
});

// ── resolverLidAPhone ────────────────────────────────────────────────────────
const wrap = (p) => p; // conTimeout no-op

test('usa getContactLidAndPhone cuando devuelve un teléfono válido', async () => {
    const client = { getContactLidAndPhone: async () => [{ lid: LID, pn: `${TEL}@c.us` }] };
    assert.equal(await resolverLidAPhone(client, LID, { conTimeout: wrap }), `${TEL}@c.us`);
});

test('ignora getContactLidAndPhone si devuelve el propio LID, cae al getContact', async () => {
    const client = { getContactLidAndPhone: async () => [{ lid: LID, pn: `${LID_DIGITS}@c.us` }] };
    const msg = { getContact: async () => ({ number: TEL }) };
    assert.equal(await resolverLidAPhone(client, LID, { msg, conTimeout: wrap }), `${TEL}@c.us`);
});

test('fallback a getContact().number cuando la API no está / falla', async () => {
    const client = { getContactLidAndPhone: async () => { throw new Error('module not found'); } };
    const msg = { getContact: async () => ({ number: TEL }) };
    assert.equal(await resolverLidAPhone(client, LID, { msg, conTimeout: wrap }), `${TEL}@c.us`);
});

test('NO usa contact.id.user cuando ES el LID (LID sin resolver)', async () => {
    const client = { getContactLidAndPhone: async () => [] };
    const msg = { getContact: async () => ({ number: null, id: { user: LID_DIGITS, _serialized: LID } }) };
    assert.equal(await resolverLidAPhone(client, LID, { msg, conTimeout: wrap }), null);
});

test('SÍ usa contact.id.user cuando el store ya lo resolvió a teléfono', async () => {
    // getContactModel deja el teléfono en id.user cuando wid.isLid() && contact.phoneNumber
    const client = { getContactLidAndPhone: async () => { throw new Error('n/a'); } };
    const msg = { getContact: async () => ({ number: null, id: { user: TEL, _serialized: `${TEL}@c.us` } }) };
    assert.equal(await resolverLidAPhone(client, LID, { msg, conTimeout: wrap }), `${TEL}@c.us`);
});

test('devuelve null si nada resuelve — nunca inventa un teléfono', async () => {
    const client = { getContactLidAndPhone: async () => [{ pn: null }] };
    const msg = { getContact: async () => ({ number: LID_DIGITS }) }; // número == LID → rechazado
    assert.equal(await resolverLidAPhone(client, LID, { msg, conTimeout: wrap }), null);
});

test('sin client ni msg → null, sin lanzar', async () => {
    assert.equal(await resolverLidAPhone(null, LID, { conTimeout: wrap }), null);
});

test('acepta pn con sufijo @s.whatsapp.net', async () => {
    const client = { getContactLidAndPhone: async () => [{ pn: `${TEL}@s.whatsapp.net` }] };
    assert.equal(await resolverLidAPhone(client, LID, { conTimeout: wrap }), `${TEL}@c.us`);
});

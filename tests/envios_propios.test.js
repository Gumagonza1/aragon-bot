'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { instalarEnviosPropios, textoDelEnvio } = require('../src/bot/envios_propios');

// Client falso: guarda lo que se le pidió enviar y deja ver qué estaba anotado
// en el momento del envío (el eco de WhatsApp llega antes de que resuelva).
function crearEscenario({ falla = null } = {}) {
    const anotados = [];
    const marcados = [];
    const envios = [];
    const client = {
        sendMessage(chatId, contenido, opciones) {
            envios.push({ chatId, contenido, opciones, anotadosAlEnviar: [...anotados], marcadosAlEnviar: [...marcados], self: this });
            if (falla) return Promise.reject(falla);
            return Promise.resolve({ id: { _serialized: `true_${chatId}_X` } });
        },
    };
    instalarEnviosPropios(client, {
        registrarTexto: t => anotados.push(t),
        marcarEnvio: c => marcados.push(c),
    });
    return { client, anotados, marcados, envios };
}

test('un aviso de la cola de entregas queda anotado ANTES de salir', async () => {
    const { client, envios } = crearEscenario();
    await client.sendMessage('cliente-lid@lid', '🛵 Tu pedido va en camino', { linkPreview: false });
    assert.deepStrictEqual(envios[0].anotadosAlEnviar, ['🛵 Tu pedido va en camino']);
    assert.deepStrictEqual(envios[0].marcadosAlEnviar, ['cliente-lid@lid']);
});

test('pasa chatId, contenido y opciones sin tocarlos y devuelve lo del original', async () => {
    const { client, envios } = crearEscenario();
    const opciones = { linkPreview: false };
    const r = await client.sendMessage('cliente-tel@c.us', 'hola', opciones);
    assert.strictEqual(envios[0].chatId, 'cliente-tel@c.us');
    assert.strictEqual(envios[0].contenido, 'hola');
    assert.strictEqual(envios[0].opciones, opciones);
    assert.strictEqual(r.id._serialized, 'true_cliente-tel@c.us_X');
});

test('el texto se anota recortado, igual que el eco que compara message_create', async () => {
    const { client, anotados } = crearEscenario();
    await client.sendMessage('1@lid', '\n  Recibido tu pedido #12  \n');
    assert.deepStrictEqual(anotados, ['Recibido tu pedido #12']);
});

test('foto con caption: se anota el caption', async () => {
    const { client, anotados, marcados } = crearEscenario();
    await client.sendMessage('1@lid', { mimetype: 'image/png', data: 'AAA' }, { caption: ' Tu ticket ' });
    assert.deepStrictEqual(anotados, ['Tu ticket']);
    assert.deepStrictEqual(marcados, ['1@lid']);
});

test('foto sin caption: no anota texto, pero sí abre la ventana del chat', async () => {
    const { client, anotados, marcados } = crearEscenario();
    await client.sendMessage('1@lid', { mimetype: 'application/pdf', data: 'AAA' });
    assert.deepStrictEqual(anotados, []);
    assert.deepStrictEqual(marcados, ['1@lid']);
});

test('texto vacío o solo espacios: no se anota una cadena vacía', async () => {
    const { client, anotados } = crearEscenario();
    await client.sendMessage('1@lid', '   ');
    assert.deepStrictEqual(anotados, []);
});

test('si el envío truena, el error sube igual (enviarConRetry decide si reintenta)', async () => {
    const { client, anotados } = crearEscenario({ falla: new Error('Protocol error') });
    await assert.rejects(client.sendMessage('1@lid', 'hola'), /Protocol error/);
    assert.deepStrictEqual(anotados, ['hola']);
});

test('instalar dos veces no anota doble', async () => {
    const { client, anotados } = crearEscenario();
    instalarEnviosPropios(client, { registrarTexto: t => anotados.push(t), marcarEnvio: () => {} });
    await client.sendMessage('1@lid', 'una vez');
    assert.deepStrictEqual(anotados, ['una vez']);
});

test('el original corre con el client como this (whatsapp-web.js usa this.pupPage)', async () => {
    const { client, envios } = crearEscenario();
    await client.sendMessage('1@lid', 'x');
    assert.strictEqual(envios[0].self, client);
});

test('textoDelEnvio: ubicación u otro objeto sin caption → cadena vacía', () => {
    assert.strictEqual(textoDelEnvio({ latitude: 24.8, longitude: -107.4 }), '');
    assert.strictEqual(textoDelEnvio({}, { caption: 42 }), '');
    assert.strictEqual(textoDelEnvio('a'), 'a');
});

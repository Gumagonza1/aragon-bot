'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { crearEnviarArchivo, textoDeRespaldo, MAX_MOTIVO } = require('../src/bot/enviar_archivo');

const ADMINS = ['admin1@c.us', 'admin2@c.us'];
const CAPTION = '📊 Reporte de retención\nResponde *autorizo las promociones* para enviarlas.';

/** MessageMedia falso: fromFilePath devuelve un objeto con la ruta. */
const MessageMediaFake = {
    fromFilePath: (ruta) => ({ ruta, mimetype: 'application/pdf' }),
};

/**
 * Cliente falso. `fallaCon(admin, contenido)` decide si ese envío lanza;
 * todos los envíos quedan en `envios`.
 */
function clienteFake(fallaCon = () => null) {
    const envios = [];
    return {
        envios,
        sendMessage: async (admin, contenido, opciones) => {
            envios.push({ admin, contenido, opciones });
            const error = fallaCon(admin, contenido);
            if (error) throw new Error(error);
            return { id: 'ok' };
        },
    };
}

function armar(cliente, admins = ADMINS) {
    const errores = [];
    const enviar = crearEnviarArchivo({
        client: cliente,
        MessageMedia: MessageMediaFake,
        admins,
        logError: (...a) => errores.push(a.join(' ')),
    });
    return { enviar, errores };
}

test('manda el archivo con su nombre y el caption a cada admin', async () => {
    const cliente = clienteFake();
    const { enviar, errores } = armar(cliente);
    const enviados = await enviar('/tmp/reporte.pdf', 'reporte_retencion.pdf', CAPTION);
    assert.strictEqual(enviados, 2);
    assert.deepStrictEqual(cliente.envios.map((e) => e.admin), ADMINS);
    for (const e of cliente.envios) {
        assert.strictEqual(e.contenido.filename, 'reporte_retencion.pdf');
        assert.strictEqual(e.contenido.ruta, '/tmp/reporte.pdf');
        assert.deepStrictEqual(e.opciones, { caption: CAPTION });
    }
    assert.deepStrictEqual(errores, []);
});

test('si el archivo falla, lo registra con el nombre, el admin y el error', async () => {
    const cliente = clienteFake((_, c) => typeof c === 'object' && 'Data passed to getter must include an id property');
    const { enviar, errores } = armar(cliente, ['admin1@c.us']);
    await enviar('/tmp/reporte.pdf', 'reporte_retencion.pdf', CAPTION);
    assert.strictEqual(errores.length, 1);
    assert.match(errores[0], /reporte_retencion\.pdf/);
    assert.match(errores[0], /admin1@c\.us/);
    assert.match(errores[0], /must include an id property/);
});

test('el admin que no recibió el archivo recibe el texto con el aviso', async () => {
    const cliente = clienteFake((_, c) => typeof c === 'object' && 'truena el archivo');
    const { enviar } = armar(cliente, ['admin1@c.us']);
    const enviados = await enviar('/tmp/reporte.pdf', 'reporte_retencion.pdf', CAPTION);
    assert.strictEqual(enviados, 0);
    const texto = cliente.envios[1];
    assert.strictEqual(typeof texto.contenido, 'string');
    assert.match(texto.contenido, /No pude adjuntar \*reporte_retencion\.pdf\* \(truena el archivo\)/);
    // La instrucción para autorizar las promociones tiene que llegar.
    assert.ok(texto.contenido.includes('autorizo las promociones'));
});

test('si falla con un admin sigue con los demás', async () => {
    const cliente = clienteFake((admin, c) => admin === 'admin1@c.us' && typeof c === 'object' && 'sin red');
    const { enviar, errores } = armar(cliente);
    const enviados = await enviar('/tmp/reporte.pdf', 'reporte_retencion.pdf', CAPTION);
    assert.strictEqual(enviados, 1);
    assert.strictEqual(errores.length, 1);
    const alSegundo = cliente.envios.filter((e) => e.admin === 'admin2@c.us');
    assert.strictEqual(alSegundo.length, 1);
    assert.strictEqual(alSegundo[0].contenido.filename, 'reporte_retencion.pdf');
});

test('si tampoco sale el texto, lo registra y no lanza', async () => {
    const cliente = clienteFake(() => 'WhatsApp desconectado');
    const { enviar, errores } = armar(cliente, ['admin1@c.us']);
    const enviados = await enviar('/tmp/reporte.pdf', 'reporte_retencion.pdf', CAPTION);
    assert.strictEqual(enviados, 0);
    assert.strictEqual(errores.length, 2);
    assert.match(errores[1], /tampoco salió el texto: WhatsApp desconectado/);
});

test('si el archivo no se puede leer lanza, como antes', async () => {
    const cliente = clienteFake();
    const enviar = crearEnviarArchivo({
        client: cliente,
        MessageMedia: { fromFilePath: () => { throw new Error('ENOENT: no such file'); } },
        admins: ADMINS,
        logError: () => {},
    });
    await assert.rejects(() => enviar('/tmp/no-existe.pdf', 'x.pdf', CAPTION), /ENOENT/);
    assert.strictEqual(cliente.envios.length, 0);
});

test('sin admins no manda nada', async () => {
    const cliente = clienteFake();
    const { enviar } = armar(cliente, []);
    assert.strictEqual(await enviar('/tmp/reporte.pdf', 'reporte_retencion.pdf', CAPTION), 0);
    assert.strictEqual(cliente.envios.length, 0);
});

test('el texto de respaldo recorta errores largos y funciona sin caption', () => {
    const largo = new Error('x'.repeat(500));
    const texto = textoDeRespaldo('foto.png', undefined, largo);
    assert.strictEqual(texto, `⚠️ No pude adjuntar *foto.png* (${'x'.repeat(MAX_MOTIVO)}).`);
});

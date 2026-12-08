const test = require('node:test');
const assert = require('node:assert');

const { normalizarCarrito, formatearCarrito, leerCarrito } = require('../src/integraciones/carrito_whatsapp');

// Carrito real del 1-oct-2026: el cliente llega con LID y el mensaje trae el LID del negocio
// como vendedor. Los LID y el número son de mentira.
const MENSAJE_CARRITO = {
    id: { _serialized: 'false_11111111111111@lid_ABC' },
    type: 'order',
    from: '11111111111111@lid',
    to: '5210000000000@c.us',
    fromMe: false,
    orderId: 'ORDEN-1',
    token: 'TOKEN',
};
const VENDEDOR_LID = '22222222222222@lid';

/**
 * Una página de WhatsApp de mentira: corre en Node la función que se manda a
 * pupPage.evaluate y guarda con qué se llamó queryOrder.
 */
function paginaFalsa({ sellerJid } = {}) {
    const consultas = [];
    const modelos = new Map();
    if (sellerJid !== undefined) modelos.set(MENSAJE_CARRITO.id._serialized, { sellerJid });
    const modulos = {
        WAWebWidFactory: { createWid: (jid) => ({ _serialized: jid }) },
        WAWebCollections: { Msg: { get: (id) => modelos.get(id) } },
        WAWebBizOrderBridge: {
            queryOrder: async (consulta) => {
                consultas.push(consulta);
                return { currency: 'MXN', total: 175000, products: [{ id: '1', name: 'Taco de carne asada', price: 25000, quantity: 3 }] };
            },
        },
    };
    const client = {
        pupPage: {
            evaluate: async (fn, ...args) => {
                global.window = { require: (nombre) => modulos[nombre] };
                try {
                    return await fn(...args);
                } finally {
                    delete global.window;
                }
            },
        },
    };
    return { client, consultas };
}

test('la consulta va con sellerJid: el vendedor que trae el mensaje', async () => {
    // La regresión del 1-oct-2026: WhatsApp renombró bizJid a sellerJid y el carrito
    // dejó de leerse otra vez.
    const { client, consultas } = paginaFalsa({ sellerJid: { _serialized: VENDEDOR_LID } });
    const carrito = await leerCarrito(client, MENSAJE_CARRITO);
    assert.strictEqual(consultas.length, 1);
    assert.strictEqual(consultas[0].sellerJid._serialized, VENDEDOR_LID);
    assert.strictEqual(consultas[0].orderId, MENSAJE_CARRITO.orderId);
    assert.strictEqual(consultas[0].token, MENSAJE_CARRITO.token);
    assert.strictEqual(consultas[0].width, 80);
    assert.strictEqual(consultas[0].height, 80);
    assert.strictEqual(carrito.productos[0].cantidad, 3);
    assert.strictEqual(carrito.total, 175);
});

test('también manda bizJid, por si WhatsApp sirve una versión con el nombre viejo', async () => {
    const { client, consultas } = paginaFalsa({ sellerJid: { _serialized: VENDEDOR_LID } });
    await leerCarrito(client, MENSAJE_CARRITO);
    assert.strictEqual(consultas[0].bizJid._serialized, VENDEDOR_LID);
});

test('un sellerJid en texto se convierte en Wid', async () => {
    const { client, consultas } = paginaFalsa({ sellerJid: VENDEDOR_LID });
    await leerCarrito(client, MENSAJE_CARRITO);
    assert.deepStrictEqual(consultas[0].sellerJid, { _serialized: VENDEDOR_LID });
});

test('sin el mensaje en la página, el vendedor es el negocio y no el cliente', async () => {
    const { client, consultas } = paginaFalsa();
    await leerCarrito(client, MENSAJE_CARRITO);
    assert.strictEqual(consultas[0].sellerJid._serialized, MENSAJE_CARRITO.to);
});

test('un carrito mandado desde la sesión del bot toma al negocio del remitente', async () => {
    const { client, consultas } = paginaFalsa();
    await leerCarrito(client, { ...MENSAJE_CARRITO, fromMe: true, from: '5210000000000@c.us', to: '11111111111111@lid' });
    assert.strictEqual(consultas[0].sellerJid._serialized, '5210000000000@c.us');
});

test('un mensaje sin orderId o sin token no consulta a WhatsApp', async () => {
    const { client, consultas } = paginaFalsa({ sellerJid: VENDEDOR_LID });
    assert.strictEqual(await leerCarrito(client, { ...MENSAJE_CARRITO, orderId: undefined }), null);
    assert.strictEqual(await leerCarrito(client, { ...MENSAJE_CARRITO, token: undefined }), null);
    assert.strictEqual(await leerCarrito(client, null), null);
    assert.strictEqual(consultas.length, 0);
});

// Respuesta real de WAWebBizOrderBridge.queryOrder capturada el 20-ago-2026
// (carrito de un cliente que mandó una torta desde el catálogo).
const CARRITO_REAL = {
    createdAt: 1787198499,
    currency: 'MXN',
    subtotal: 99000,
    tax: null,
    total: 99000,
    products: [
        { id: '27160842393594970', name: 'Torta de carne Asada', price: 99000, currency: 'MXN', quantity: 1 },
    ],
};

test('convierte las milésimas de WhatsApp a pesos', () => {
    const c = normalizarCarrito(CARRITO_REAL);
    assert.strictEqual(c.productos[0].precio, 99);
    assert.strictEqual(c.total, 99);
    assert.strictEqual(c.subtotal, 99);
});

test('el texto para la IA no lleva el precio en milésimas', () => {
    // La regresión que importa: si esto vuelve a decir 99000, la IA le cotiza
    // al cliente noventa y nueve mil pesos por una torta.
    const texto = formatearCarrito(normalizarCarrito(CARRITO_REAL));
    assert.match(texto, /- 1 x Torta de carne Asada \(\$99\)/);
    assert.doesNotMatch(texto, /99000/);
});

test('incluye el total del carrito en el texto', () => {
    const texto = formatearCarrito(normalizarCarrito(CARRITO_REAL));
    assert.match(texto, /Total del carrito: \$99/);
});

test('respeta cantidades y varios productos', () => {
    const c = normalizarCarrito({
        currency: 'MXN',
        subtotal: 297000,
        total: 297000,
        products: [
            { id: '1', name: 'Quesadilla harina asada', price: 85000, quantity: 3 },
            { id: '2', name: 'Torta de asada', price: 99000, quantity: 1 },
        ],
    });
    assert.strictEqual(c.productos.length, 2);
    assert.strictEqual(c.productos[0].cantidad, 3);
    assert.strictEqual(c.productos[0].precio, 85);
    const texto = formatearCarrito(c);
    assert.match(texto, /- 3 x Quesadilla harina asada \(\$85\)/);
    assert.match(texto, /- 1 x Torta de asada \(\$99\)/);
});

test('un precio con centavos se muestra con dos decimales', () => {
    const c = normalizarCarrito({ products: [{ id: '1', name: 'Refresco', price: 25500, quantity: 1 }] });
    assert.strictEqual(c.productos[0].precio, 25.5);
    assert.match(formatearCarrito(c), /\(\$25\.50\)/);
});

test('un carrito sin productos se trata como no leído', () => {
    assert.strictEqual(normalizarCarrito({ currency: 'MXN', products: [] }), null);
});

test('una respuesta vacía de WhatsApp se trata como no leída', () => {
    assert.strictEqual(normalizarCarrito(null), null);
    assert.strictEqual(normalizarCarrito(undefined), null);
    assert.strictEqual(normalizarCarrito({}), null);
});

test('una cantidad ausente no se convierte en NaN', () => {
    const c = normalizarCarrito({ products: [{ id: '1', name: 'Taco', price: 25000 }] });
    assert.strictEqual(c.productos[0].cantidad, 0);
    assert.doesNotMatch(formatearCarrito(c), /NaN/);
});

test('un precio ausente sale como interrogación, no como NaN', () => {
    const c = normalizarCarrito({ products: [{ id: '1', name: 'Producto raro', quantity: 2 }] });
    assert.strictEqual(c.productos[0].precio, null);
    const texto = formatearCarrito(c);
    assert.match(texto, /- 2 x Producto raro \(\?\)/);
    assert.doesNotMatch(texto, /NaN/);
});

test('formatear un carrito nulo devuelve cadena vacía', () => {
    assert.strictEqual(formatearCarrito(null), '');
});

test('la moneda cae en MXN cuando WhatsApp no la manda', () => {
    const c = normalizarCarrito({ products: [{ id: '1', name: 'Taco', price: 25000, quantity: 1 }] });
    assert.strictEqual(c.moneda, 'MXN');
});

// 🧪 MODO PRUEBA DEL HACKATÓN (src/bot/modo_prueba.js + mensajes de cobro_codi.js)
//
// Los jueces escriben "Hackatón CoDi" y siguen el flujo real, pero su pedido
// NO se cocina. Lo que no puede pasar: que un cliente normal caiga en modo
// prueba, que un reinicio a media prueba vuelva real el pedido de un juez, o
// que un ticket de prueba llegue a la impresora.
//
// Correr: node --test tests/modo_prueba.test.js

const test   = require('node:test');
const assert = require('node:assert');

const { crearModoPrueba, esClave, enHistorial, entrada, BIENVENIDA, CONTEXTO_IA, MONTO_PRUEBA, NOTA_PRUEBA } = require('../src/bot/modo_prueba');
const { mensajeAlCliente } = require('../src/bot/cobro_codi');

test('la palabra clave, con o sin acento ni mayúsculas', () => {
    for (const s of ['Hackatón CoDi', 'hackaton codi', 'HACKATON CODI', 'Hola, Hackatón  CoDi 👋', 'hackatoncodi', 'Hackathon CoDi']) {
        assert.strictEqual(esClave(s), true, s);
    }
    for (const s of ['hackatón', 'codi', 'quiero pagar con codi', 'hackatones codi', '', null]) {
        assert.strictEqual(esClave(s), false, String(s));
    }
});

test('prender, durar 3 h y apagarse solo', () => {
    let ahora = 0;
    const m = crearModoPrueba({ ahora: () => ahora });
    assert.strictEqual(m.activo('a@lid'), false);
    m.activar('a@lid');
    assert.strictEqual(m.activo('a@lid'), true);
    assert.strictEqual(m.activo('otro@lid'), false, 'solo ese chat');
    ahora = 3 * 60 * 60_000 + 1;
    assert.strictEqual(m.activo('a@lid'), false);
});

test('después de un reinicio sigue en prueba si la bienvenida está en la sesión actual', () => {
    const m = crearModoPrueba();
    const hist = `Cliente: hola\nBot: hola\nCliente: Hackatón CoDi\nBot: ${BIENVENIDA}\nCliente: 2 de asada para recoger\n`;
    assert.strictEqual(m.activo('j@lid', hist), true);
    assert.strictEqual(m.activo('j@lid'), true, 'y ya queda prendido en memoria');
});

test('una bienvenida de una sesión anterior ya no cuenta', () => {
    const hist = `Cliente: Hackatón CoDi\nBot: ${BIENVENIDA}\n\n--- NUEVA SESIÓN (5h después) — NO retomar ---\n\nCliente: quiero 3 de tripa\n`;
    assert.strictEqual(enHistorial(hist), false);
    assert.strictEqual(crearModoPrueba().activo('c@lid', hist), false);
});

test('un cliente normal nunca cae en modo prueba', () => {
    const m = crearModoPrueba();
    assert.strictEqual(m.activo('c@lid', 'Cliente: 3 de asada\nBot: ¿Para recoger o a domicilio?\n'), false);
    assert.strictEqual(m.activo('c@lid', undefined), false);
});

test('los tickets de prueba se recuerdan para no imprimirlos', () => {
    const m = crearModoPrueba();
    m.marcarRecibo('5120');
    assert.strictEqual(m.esReciboDePrueba('5120'), true);
    assert.strictEqual(m.esReciboDePrueba(5120), true);
    assert.strictEqual(m.esReciboDePrueba('5121'), false);
});

test('la nota de Loyverse empieza con PRUEBA (las vistas de ventas la dejan fuera)', () => {
    assert.match(NOTA_PRUEBA, /^PRUEBA/);
    assert.match(NOTA_PRUEBA, /NO COCINAR/);
    assert.strictEqual(MONTO_PRUEBA, 1);
});

test('la bienvenida y el contexto dicen: para recoger, CoDi, $1 y que no se prepara', () => {
    for (const t of [BIENVENIDA, CONTEXTO_IA]) {
        assert.match(t, /recoger/i);
        assert.match(t, /CoDi/);
        assert.match(t, /\$1/);
        assert.match(t, /no se prepara/);
    }
    assert.match(CONTEXTO_IA, /PAGO: CoDi/);
});

test('los mensajes del cobro de prueba no dicen que entra a la cocina', () => {
    const push = mensajeAlCliente({ modo: 'push' }, 1, { prueba: true });
    const liga = mensajeAlCliente({ modo: 'liga', url: 'https://app.pey.mx/payment-link/L1' }, 1, { prueba: true });
    const error = mensajeAlCliente({ modo: 'error' }, 1, { prueba: true });
    assert.match(push, /cobro CoDi de prueba por \*\$1\*/);
    assert.match(liga, /pedido de prueba de \*\$1\*[\s\S]*payment-link\/L1/);
    assert.match(error, /Hackatón CoDi/);
    for (const m of [push, liga, error]) assert.doesNotMatch(m, /cocina/);
});

// "Cualquier celular que escriba eso debe poder acceder al demo" (Antonio, 30-nov-2026).
test('la palabra clave entra desde cualquier celular: cliente, admin o chat pausado', () => {
    assert.strictEqual(entrada({ clave: true }), 'clave');
    assert.strictEqual(entrada({ clave: true, admin: true }), 'clave');
    assert.strictEqual(entrada({ clave: true, pausado: true }), 'clave');
    assert.strictEqual(entrada({ clave: true, admin: true, pausado: true }), 'clave');
});

test('un admin en modo prueba es un cliente más; fuera de él solo es consola', () => {
    assert.strictEqual(entrada({ admin: true, enPrueba: true }), 'seguir');
    assert.strictEqual(entrada({ admin: true }), 'callar');
});

test('los comandos del admin siguen yendo a la consola, aun en modo prueba o pausado', () => {
    assert.strictEqual(entrada({ admin: true, comando: true }), 'consola');
    assert.strictEqual(entrada({ admin: true, comando: true, enPrueba: true }), 'consola');
    assert.strictEqual(entrada({ admin: true, comando: true, pausado: true }), 'consola');
    // "!algo" de un cliente no es comando: el bot lo atiende como siempre
    assert.strictEqual(entrada({ comando: false }), 'seguir');
});

test('un chat pausado sin la palabra clave se queda callado, como siempre', () => {
    assert.strictEqual(entrada({ pausado: true }), 'callar');
    assert.strictEqual(entrada({ pausado: true, enPrueba: true }), 'callar');
    assert.strictEqual(entrada(), 'seguir');
});

test('la bienvenida dice cómo destrabarse', () => {
    assert.match(BIENVENIDA, /vuelve a escribir «Hackatón CoDi»/);
    assert.strictEqual(esClave(BIENVENIDA), true, 'la frase de la bienvenida sirve de palabra clave');
});

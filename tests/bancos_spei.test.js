// 🧪 PRUEBAS DE BANCOS Y FECHAS PARA EL CEP (src/bot/bancos_spei.js)
//
// El comprobante escribe el banco a su modo ("Citibanamex", "Nu"…) y Banxico
// lo pide por código. Si el código o la fecha salen mal, una transferencia
// buena nunca aparece.
//
//   node --test tests/bancos_spei.test.js

const test   = require('node:test');
const assert = require('node:assert');

const {
    codigoDeBanco, emisoresAProbar, codigoDeClabe, fechasAConsultar, consultasDeUnaVuelta, CODIGO_STP,
} = require('../src/bot/bancos_spei');

test('los nombres como los escriben los comprobantes', () => {
    const casos = {
        Banamex: '40002', Citibanamex: '40002', 'BBVA Bancomer': '40012', BBVA: '40012',
        'BBVA México': '40012', 'Banco Santander México': '40014', Nu: '40638', 'Nu México': '40638',
        'Mercado Pago': '90722', 'Spin by OXXO': '90728', Klar: '90661', BanCoppel: '40137',
        'Banco Azteca': '40127', 'Hey Banco': '40167', STP: '90646', Banorte: '40072', 'Ualá': '40138',
    };
    for (const [nombre, codigo] of Object.entries(casos)) {
        assert.strictEqual(codigoDeBanco(nombre), codigo, nombre);
    }
});

test('lo que no se reconoce no adivina', () => {
    assert.strictEqual(codigoDeBanco('Banco Inventado del Norte'), null);
    assert.strictEqual(codigoDeBanco(''), null);
    assert.strictEqual(codigoDeBanco(null), null);
});

test('se prueba el banco del comprobante y STP; sin banco, solo STP', () => {
    assert.deepStrictEqual(emisoresAProbar('Banamex'), ['40002', CODIGO_STP]);
    assert.deepStrictEqual(emisoresAProbar('STP'), [CODIGO_STP]);
    assert.deepStrictEqual(emisoresAProbar('Fintech X'), [CODIGO_STP]);
});

test('el banco de una CLABE sale de sus 3 primeros dígitos', () => {
    assert.strictEqual(codigoDeClabe('699000000000000001'), '90699');
    assert.strictEqual(codigoDeClabe('646000000000000001'), '90646');
    assert.strictEqual(codigoDeClabe('002000000000000001'), '40002');
    assert.strictEqual(codigoDeClabe('012 000 0000'), '40012');
    assert.strictEqual(codigoDeClabe('12'), null);
});

// 12-dic-2026 21:46 en Culiacán = 22:46 en el centro = 04:46 UTC del 13.
const SABADO_NOCHE = Date.UTC(2026, 11, 13, 4, 46);

test('la fecha es la del comprobante y la de hoy en el centro, no la de operación', () => {
    assert.deepStrictEqual(fechasAConsultar({ fechaComprobante: '2026-12-12', ahora: SABADO_NOCHE }), ['12-12-2026']);
    assert.deepStrictEqual(fechasAConsultar({ fechaComprobante: null, ahora: SABADO_NOCHE }), ['12-12-2026']);
});

test('pasada la medianoche del centro también se prueba ayer', () => {
    // 23:30 en Culiacán = 00:30 del domingo en el centro.
    const casiCierre = Date.UTC(2026, 11, 13, 6, 30);
    assert.deepStrictEqual(fechasAConsultar({ fechaComprobante: null, ahora: casiCierre }), ['13-12-2026', '12-12-2026']);
    assert.deepStrictEqual(fechasAConsultar({ fechaComprobante: '2026-12-12', ahora: casiCierre }), ['12-12-2026', '13-12-2026']);
});

test('cada vuelta son dos consultas como máximo, primero la más probable', () => {
    const c = consultasDeUnaVuelta(['12-12-2026', '13-12-2026'], ['40002', CODIGO_STP]);
    assert.strictEqual(c.length, 2);
    assert.deepStrictEqual(c[0], { fecha: '12-12-2026', emisor: '40002' });
    assert.deepStrictEqual(consultasDeUnaVuelta(['12-12-2026'], ['40002']), [{ fecha: '12-12-2026', emisor: '40002' }]);
});

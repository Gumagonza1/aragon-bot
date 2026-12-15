// 🧪 PRUEBAS DEL CLIENTE DEL CEP DE BANXICO (src/integraciones/cep_banxico.js)
//
// Lo que no puede pasar: dar por encontrada una transferencia que no está,
// consultar a Banxico más seguido de lo debido (detecta robots) o seguir
// consultando cuando pidió el código de seguridad.
//
//   node --test tests/cep_banxico.test.js

const test   = require('node:test');
const assert = require('node:assert');

const { crearClienteCep, leerXmlCep, leerRespuestaValida, CEP_ESPACIO_MIN_MS, CEP_PAUSA_MS } = require('../src/integraciones/cep_banxico');

// Con la forma del XML real del 12-dic-2026; los datos son de mentira.
const XML = '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<SPEI_Tercero FechaOperacion="2026-12-14" Hora="22:45:59" ClaveSPEI="40012" sello="AAA" claveRastreo="085900000000000001">\n' +
    '    <Beneficiario BancoReceptor="BBVA MEXICO" Nombre="TITULAR DE PRUEBA" TipoCuenta="40" Cuenta="012000000000000001" RFC="XAXX010101000" Concepto="tacos" IVA="0.00" MontoPago="238.00"/>\n' +
    '    <Ordenante BancoEmisor="BANAMEX" Nombre="CLIENTE DE PRUEBA" TipoCuenta="40" Cuenta="002000000000000001" RFC="XAXX010101000"/>\n' +
    '</SPEI_Tercero>';

const HTML_ENCONTRADO = '<html><p>Gracias por utilizar el servicio de descarga de CEP</p><h2>Descargar CEP</h2></html>';
const HTML_NO_ENCONTRADO = '<html>Lo sentimos, por el momento no es posible generar el CEP. Operación no encontrada. El SPEI no ha recibido…</html>';
const HTML_CAPTCHA = '<html><form id="fConsulta"><label>Código de seguridad incorrecto</label></form></html>';

/** fetch de mentira: contesta por ruta y anota cada petición con su hora. */
function falsoFetch(respuestas, reloj) {
    const llamadas = [];
    const fetch = async (url, opciones = {}) => {
        llamadas.push({ url, opciones, t: reloj.t });
        const ruta = Object.keys(respuestas).find((r) => url.includes(r));
        const r = typeof respuestas[ruta] === 'function' ? respuestas[ruta](url, opciones) : respuestas[ruta];
        const { status = 200, texto = '', cookies = [] } = r || { status: 404 };
        return { status, text: async () => texto, headers: { getSetCookie: () => cookies } };
    };
    return { fetch, llamadas };
}

function reloj() {
    const r = { t: 1_000_000 };
    r.ahora = () => r.t;
    r.dormir = async (ms) => { r.t += ms; };
    return r;
}

const CONSULTA = { fecha: '12-12-2026', clave: '085900000000000001', emisor: '40002', receptor: '40012', cuenta: '012000000000000001', monto: 238 };

test('lee el XML del CEP', () => {
    const cep = leerXmlCep(XML);
    assert.strictEqual(cep.claveRastreo, '085900000000000001');
    assert.strictEqual(cep.monto, 238);
    assert.strictEqual(cep.cuenta, '012000000000000001');
    assert.strictEqual(cep.bancoEmisor, 'BANAMEX');
    assert.strictEqual(cep.fechaOperacion, '2026-12-14');
    assert.strictEqual(leerXmlCep('<html>error</html>'), null);
});

test('reconoce encontrado, no encontrado y lo raro', () => {
    assert.strictEqual(leerRespuestaValida(HTML_ENCONTRADO), 'encontrado');
    assert.strictEqual(leerRespuestaValida(HTML_NO_ENCONTRADO), 'no_encontrado');
    assert.strictEqual(leerRespuestaValida('Operaci&oacute;n no encontrada'), 'no_encontrado');
    assert.strictEqual(leerRespuestaValida(HTML_CAPTCHA), 'raro');
    assert.strictEqual(leerRespuestaValida(undefined), 'raro');
});

test('encontrada: abre sesión, consulta con la cookie y baja el XML', async () => {
    const r = reloj();
    const { fetch, llamadas } = falsoFetch({
        'cep/valida.do': { texto: HTML_ENCONTRADO },
        'cep/descarga.do': { texto: XML },
        'cep/': { texto: '<form>', cookies: ['JSESSIONID=abc; Path=/cep; Secure'] },
    }, r);
    const cep = crearClienteCep({ fetch, ahora: r.ahora, dormir: r.dormir, log: {} });
    const res = await cep.consultar(CONSULTA);
    assert.strictEqual(res.encontrado, true);
    assert.strictEqual(res.cep.monto, 238);
    assert.deepStrictEqual(llamadas.map((l) => l.url.replace(/.*\/cep/, '')), ['/', '/valida.do', '/descarga.do?formato=XML']);
    assert.strictEqual(llamadas[1].opciones.headers.Cookie, 'JSESSIONID=abc');
    const cuerpo = new URLSearchParams(llamadas[1].opciones.body);
    assert.strictEqual(cuerpo.get('monto'), '238.00');
    assert.strictEqual(cuerpo.get('criterio'), CONSULTA.clave);
    assert.strictEqual(cuerpo.get('tipoCriterio'), 'T');
});

test('no encontrada: no baja nada más', async () => {
    const r = reloj();
    const { fetch, llamadas } = falsoFetch({ 'cep/valida.do': { texto: HTML_NO_ENCONTRADO }, 'cep/': { texto: '' } }, r);
    const cep = crearClienteCep({ fetch, ahora: r.ahora, dormir: r.dormir, log: {} });
    assert.deepStrictEqual(await cep.consultar(CONSULTA), { encontrado: false });
    assert.strictEqual(llamadas.length, 2);
});

test('nunca dos peticiones a Banxico con menos de 10 s, aunque sean de clientes distintos', async () => {
    const r = reloj();
    const { fetch, llamadas } = falsoFetch({ 'cep/valida.do': { texto: HTML_NO_ENCONTRADO }, 'cep/': { texto: '' } }, r);
    const cep = crearClienteCep({ fetch, ahora: r.ahora, dormir: r.dormir, log: {} });
    await Promise.all([cep.consultar(CONSULTA), cep.consultar({ ...CONSULTA, clave: 'OTRA123456' }), cep.consultar(CONSULTA)]);
    for (let i = 1; i < llamadas.length; i++) {
        assert.ok(llamadas[i].t - llamadas[i - 1].t >= CEP_ESPACIO_MIN_MS, `petición ${i} muy pronto`);
    }
    // Una sola sesión para las tres consultas.
    assert.strictEqual(llamadas.filter((l) => l.url.endsWith('/cep/')).length, 1);
});

test('si pide el código de seguridad: se pausa 1 h y no vuelve a consultar', async () => {
    const r = reloj();
    const { fetch, llamadas } = falsoFetch({ 'cep/valida.do': { texto: HTML_CAPTCHA }, 'cep/': { texto: '' } }, r);
    const cep = crearClienteCep({ fetch, ahora: r.ahora, dormir: r.dormir, log: {} });
    await assert.rejects(cep.consultar(CONSULTA), { name: 'CepPausado' });
    const antes = llamadas.length;
    await assert.rejects(cep.consultar(CONSULTA), { name: 'CepPausado' });
    assert.strictEqual(llamadas.length, antes, 'en pausa no debe pedir nada');
    r.t += CEP_PAUSA_MS + 1;
    await assert.rejects(cep.consultar(CONSULTA), { name: 'CepPausado' });
    assert.ok(llamadas.length > antes, 'pasada la hora vuelve a intentar');
});

test('un 429 o 403 de Banxico también pausa', async () => {
    for (const status of [429, 403]) {
        const r = reloj();
        const { fetch } = falsoFetch({ 'cep/valida.do': { status, texto: '' }, 'cep/': { texto: '' } }, r);
        const cep = crearClienteCep({ fetch, ahora: r.ahora, dormir: r.dormir, log: {} });
        await assert.rejects(cep.consultar(CONSULTA), { name: 'CepPausado' });
        assert.ok(cep.pausadoHasta() > r.t);
    }
});

test('la lista de bancos se pide una vez por día', async () => {
    const r = reloj();
    const { fetch, llamadas } = falsoFetch({
        'instituciones.do': { texto: JSON.stringify({ instituciones: [['40002', 'BANAMEX'], ['40012', 'BBVA MEXICO']] }) },
    }, r);
    const cep = crearClienteCep({ fetch, ahora: r.ahora, dormir: r.dormir, log: {} });
    const a = await cep.instituciones('12-12-2026');
    await cep.instituciones('12-12-2026');
    assert.deepStrictEqual(a[1], { codigo: '40012', nombre: 'BBVA MEXICO' });
    assert.strictEqual(llamadas.length, 1);
});

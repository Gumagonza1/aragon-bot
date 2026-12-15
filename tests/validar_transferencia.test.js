// 🧪 PRUEBAS DE LA VALIDACIÓN DE TRANSFERENCIAS (src/bot/validar_transferencia.js,
//    src/bot/comprobante_datos.js y src/datos/validaciones_transferencia_db.js)
//
// Lo que pidió Antonio (12-dic-2026): con la captura, «espera mientras
// validamos»; «¡Transferencia recibida!» solo si aparece en Banxico; si a los
// 3 min no aparece, a la cocina igual pero sin decir «recibida», y aviso.
//
// better-sqlite3 está compilado para la imagen, así que se corre ahí:
//   docker run --rm -v "$PWD:/w:ro" -w /w --entrypoint node bot-tacos-bot \
//     --test tests/validar_transferencia.test.js

const test   = require('node:test');
const assert = require('node:assert');
const Database = require('better-sqlite3');

const {
    crearValidadorTransferencias, reescribirRecibida, bloqueDatoInterno,
    MSG_VALIDANDO, MSG_RECIBIDA, MSG_SIN_CONFIRMAR, DECISION_MS,
} = require('../src/bot/validar_transferencia');
const { crearValidacionesDb } = require('../src/datos/validaciones_transferencia_db');
const { limpiar } = require('../src/bot/comprobante_datos');

const CLABE = '012000000000000001';
const ADJUNTO = { inlineData: { data: 'JVBERi0x', mimeType: 'application/pdf' } };
const DATOS = { esComprobante: true, clave: '085900000000000001', bancoEmisor: 'Banamex', bancoReceptor: 'BBVA', monto: 238, fecha: '2026-12-12' };
const INICIO = Date.UTC(2026, 11, 13, 4, 46);

/** Un validador con todo de mentira. `aparece(t)` dice si Banxico ya la tiene al minuto t. */
function armar({ datos = DATOS, aparece = () => true, cepMonto = 238, pausar = false, activo = true } = {}) {
    const r = { t: INICIO };
    const mensajes = [];
    const cocina = [];
    const avisos = [];
    const consultas = [];
    const db = crearValidacionesDb(new Database(':memory:'));
    const cep = {
        instituciones: async () => [{ codigo: '40002', nombre: 'BANAMEX' }, { codigo: '40012', nombre: 'BBVA MEXICO' }, { codigo: '90646', nombre: 'STP' }],
        consultar: async (q) => {
            consultas.push({ ...q, t: r.t - INICIO });
            if (pausar) { const e = new Error('pausa'); e.name = 'CepPausado'; throw e; }
            return aparece(r.t - INICIO) ? { encontrado: true, cep: { monto: cepMonto } } : { encontrado: false };
        },
    };
    const v = crearValidadorTransferencias({
        db, cep, clabe: CLABE, activo,
        lector: { leer: async () => datos },
        enviarCliente: async (val, texto) => { mensajes.push({ t: r.t - INICIO, texto }); },
        cocinar: (receipts) => { cocina.push({ t: r.t - INICIO, receipts }); },
        tiempoAlPagar: async () => '⏱️ Tiempo estimado de entrega: 15 minutos aprox.',
        avisarAdmin: async (texto) => { avisos.push(texto); },
        ahora: () => r.t,
        dormir: async (ms) => { r.t += ms; },
        log: {},
    });
    // Espera a que la validación en segundo plano termine.
    const terminar = () => new Promise((res) => setTimeout(res, 20));
    return { v, db, r, mensajes, cocina, avisos, consultas, terminar };
}

const pedido = (extra = {}) => ({ memKey: 'cliente1', chatId: 'cliente1@lid', nombre: 'Cliente', adjunto: ADJUNTO, receipts: ['5216'], total: 238, ...extra });

test('aparece al minuto: «recibida» con el tiempo, y a la cocina', async () => {
    const x = armar();
    assert.strictEqual(x.v.iniciar(pedido()), true);
    await x.terminar();
    assert.strictEqual(x.cocina.length, 1);
    assert.strictEqual(x.cocina[0].t, 60e3);
    assert.strictEqual(x.mensajes.length, 1);
    assert.ok(x.mensajes[0].texto.startsWith(MSG_RECIBIDA));
    assert.ok(x.mensajes[0].texto.includes('⏱️'));
    assert.strictEqual(x.avisos.length, 0);
    assert.strictEqual(x.v.activa('cliente1'), null);
});

test('no aparece en 3 min: a la cocina SIN decir recibida, aviso, y sigue buscando', async () => {
    const x = armar({ aparece: (t) => t >= 720e3 });
    x.v.iniciar(pedido());
    await x.terminar();
    assert.strictEqual(x.cocina.length, 1, 'una sola vez a la cocina');
    assert.strictEqual(x.cocina[0].t, DECISION_MS);
    assert.ok(x.mensajes[0].texto.startsWith(MSG_SIN_CONFIRMAR));
    assert.ok(!/recibida/i.test(x.mensajes[0].texto), 'no puede decir recibida');
    assert.ok(x.avisos[0].includes('no apareció en Banxico en 3 min'));
    // A los 12 min aparece: ahora sí «recibida», sin volver a cocinar.
    assert.strictEqual(x.mensajes[1].t, 720e3);
    assert.strictEqual(x.mensajes[1].texto, MSG_RECIBIDA);
    assert.ok(x.avisos[1].includes('Ya apareció'));
});

test('nunca aparece: a los 30 min el último aviso; como máximo 7 vueltas', async () => {
    const x = armar({ aparece: () => false });
    x.v.iniciar(pedido());
    await x.terminar();
    assert.strictEqual(x.cocina.length, 1);
    assert.ok(x.avisos.at(-1).includes('30 min'));
    const vueltas = new Set(x.consultas.map((c) => c.t));
    assert.strictEqual(vueltas.size, 7);
    assert.ok(x.consultas.length <= 14);
    assert.ok(!x.mensajes.some((m) => /recibida/i.test(m.texto)));
});

test('sin clave de rastreo: a la cocina de una vez, sin decir recibida', async () => {
    const x = armar({ datos: { ...DATOS, clave: null } });
    x.v.iniciar(pedido());
    await x.terminar();
    assert.strictEqual(x.cocina[0].t, 0);
    assert.strictEqual(x.consultas.length, 0);
    assert.ok(x.avisos[0].includes('clave de rastreo'));
    assert.ok(!/recibida/i.test(x.mensajes[0].texto));
});

test('del mismo banco que la cuenta no se busca en Banxico', async () => {
    const x = armar({ datos: { ...DATOS, bancoEmisor: 'BBVA' } });
    x.v.iniciar(pedido());
    await x.terminar();
    assert.strictEqual(x.consultas.length, 0);
    assert.ok(x.avisos[0].includes('mismo banco'));
});

test('el mismo comprobante en otro pedido: repetido', async () => {
    const x = armar();
    x.v.iniciar(pedido());
    await x.terminar();
    x.v.iniciar(pedido({ memKey: 'otro', chatId: 'otro@lid', receipts: ['5300'] }));
    await x.terminar();
    assert.ok(x.avisos.some((a) => a.includes('ya se usó en el #5216')));
    assert.ok(!/recibida/i.test(x.mensajes.at(-1).texto));
});

test('pagó menos: no dice recibida', async () => {
    const x = armar({ cepMonto: 200 });
    x.v.iniciar(pedido());
    await x.terminar();
    assert.ok(x.avisos[0].includes('Banxico dice $200'));
    assert.ok(!/recibida/i.test(x.mensajes[0].texto));
    assert.strictEqual(x.cocina.length, 1);
});

test('Banxico pidió captcha: deja de consultar y a la cocina sin decir recibida', async () => {
    const x = armar({ pausar: true });
    x.v.iniciar(pedido());
    await x.terminar();
    assert.strictEqual(x.consultas.length, 1);
    assert.strictEqual(x.cocina.length, 1);
    assert.ok(x.avisos[0].includes('código de seguridad'));
});

test('apagado o sin adjunto: iniciar devuelve false (flujo de antes)', () => {
    assert.strictEqual(armar({ activo: false }).v.iniciar(pedido()), false);
    assert.strictEqual(armar().v.iniciar(pedido({ adjunto: null })), false);
    assert.strictEqual(armar().v.iniciar(pedido({ receipts: [] })), false);
});

test('mientras valida, la IA sabe que no puede decir recibida', async () => {
    const x = armar({ aparece: () => false });
    x.db.crear({ memKey: 'c2', chatId: 'c2@lid', receipts: ['1'], total: 10, ts: INICIO });
    assert.strictEqual(x.v.activa('c2'), 'validando');
    assert.ok(bloqueDatoInterno('validando').includes('PROHIBIDO decir que ya se recibió'));
    assert.ok(bloqueDatoInterno('sin_confirmar').includes('NO SE REFLEJA'));
    assert.strictEqual(bloqueDatoInterno(null), '');
});

test('al arrancar, lo que esperaba a Banxico va a la cocina', async () => {
    const x = armar();
    x.db.crear({ memKey: 'c3', chatId: 'c3@lid', receipts: ['777'], total: 99, ts: INICIO });
    await x.v.reanudarPendientes();
    assert.deepStrictEqual(x.cocina[0].receipts, ['777']);
    assert.ok(x.avisos[0].includes('se reinició'));
    await x.v.reanudarPendientes();
    assert.strictEqual(x.cocina.length, 1, 'no dos veces');
});

test('la frase de la IA se cambia por la de validar', () => {
    assert.strictEqual(reescribirRecibida('¡Transferencia recibida! Muchas gracias. 🌮', MSG_VALIDANDO), MSG_VALIDANDO);
    const conOrden = '¡Transferencia recibida! Muchas gracias. 🌮\n\n✅ --- ORDEN CONFIRMADA --- ✅\n💳 PAGO: Transferencia';
    const r = reescribirRecibida(conOrden, MSG_VALIDANDO);
    assert.ok(r.startsWith(MSG_VALIDANDO));
    assert.ok(r.includes('ORDEN CONFIRMADA'));
    assert.ok(!/recibida/i.test(r));
});

test('lo que lee Gemini del comprobante: lo dudoso queda en null', () => {
    const l = limpiar({ es_comprobante: true, clave_rastreo: '0859 0000 1111', banco_emisor: ' Banamex ', banco_receptor: 'BBVA', monto: '238.00', fecha: '2026-12-12' });
    assert.strictEqual(l.clave, '085900001111');
    assert.strictEqual(l.monto, 238);
    assert.strictEqual(l.bancoEmisor, 'Banamex');
    const malo = limpiar({ es_comprobante: true, clave_rastreo: '¿?', monto: -5, fecha: '12/12/2026' });
    assert.strictEqual(malo.clave, null);
    assert.strictEqual(malo.monto, null);
    assert.strictEqual(malo.fecha, null);
    assert.strictEqual(limpiar(null), null);
});

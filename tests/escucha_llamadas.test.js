// La escucha de llamadas corre dentro de WhatsApp Web. Aquí el guion se
// evalúa con vm contra una colección Msg de mentira que imita lo medido el
// 18-nov-2026 en WhatsApp Web 2.3000.1055: la marca call_log entra con
// isNewMsg vacío y resultado 'Ongoing', y ~46 s después cambia a 'Missed'.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

const { crearEscuchaLlamadas, GUION_ESCUCHA, NOMBRE_FUNCION } = require('../src/bot/escucha_llamadas');

const CHAT = 'cliente-de-prueba@lid';

/** Una página con la colección Msg y la función expuesta. */
function pagina() {
    const Msg = new EventEmitter();
    const recibidas = [];
    const ventana = {
        require: (nombre) => {
            if (nombre !== 'WAWebCollections') throw new Error(`módulo inexistente: ${nombre}`);
            return { Msg };
        },
        [NOMBRE_FUNCION]: (datos) => recibidas.push(datos),
    };
    const correr = () => vm.runInNewContext(GUION_ESCUCHA, { window: ventana, String });
    return { Msg, recibidas, correr, ventana };
}

/** Modelo de mensaje como los de WhatsApp Web (Wid y MsgKey con toString). */
function marca({ resultado = 'Ongoing', fromMe = false, type = 'call_log', chat = CHAT } = {}) {
    const remote = { toString: () => chat };
    return {
        type,
        t: 1_794_988_697,
        callOutcome: resultado,
        id: { fromMe, remote, toString: () => `${fromMe}_${chat}_ABC123` },
    };
}

test('llamada que suena y queda perdida: avisa una vez, al cambiar a Missed', () => {
    const { Msg, recibidas, correr } = pagina();
    assert.strictEqual(correr(), 'instalada');
    const m = marca();
    Msg.emit('add', m);                       // entra 'Ongoing'
    assert.strictEqual(recibidas.length, 0);
    m.callOutcome = 'Missed';
    Msg.emit('change:callOutcome', m);
    assert.strictEqual(recibidas.length, 1);
    // el objeto nace dentro de vm (otro realm): se copia para comparar
    assert.deepStrictEqual({ ...recibidas[0] }, {
        chatId: CHAT, msgId: `false_${CHAT}_ABC123`, t: 1_794_988_697, resultado: 'Missed',
    });
});

test('contestada en el celular también se pasa (Node decide que no escribe)', () => {
    const { Msg, recibidas, correr } = pagina();
    correr();
    Msg.emit('change:callOutcome', marca({ resultado: 'AcceptedElsewhere' }));
    assert.strictEqual(recibidas[0].resultado, 'AcceptedElsewhere');
});

test('marca que llega ya terminada por "add" también se pasa', () => {
    const { Msg, recibidas, correr } = pagina();
    correr();
    Msg.emit('add', marca({ resultado: 'Missed' }));
    assert.strictEqual(recibidas.length, 1);
});

test('llamadas hechas desde la taquería y mensajes normales se ignoran', () => {
    const { Msg, recibidas, correr } = pagina();
    correr();
    Msg.emit('change:callOutcome', marca({ resultado: 'Missed', fromMe: true }));
    Msg.emit('add', marca({ type: 'chat', resultado: undefined }));
    Msg.emit('add', null);
    Msg.emit('add', { type: 'call_log' }); // sin id
    assert.strictEqual(recibidas.length, 0);
});

test('instalar dos veces en la misma página no duplica los avisos', () => {
    const { Msg, recibidas, correr } = pagina();
    correr();
    assert.strictEqual(correr(), 'ya estaba');
    Msg.emit('change:callOutcome', marca({ resultado: 'Missed' }));
    assert.strictEqual(recibidas.length, 1);
});

test('si la función expuesta truena, la colección sigue viva', () => {
    const { Msg, ventana, correr } = pagina();
    correr();
    ventana[NOMBRE_FUNCION] = () => { throw new Error('binding caído'); };
    assert.doesNotThrow(() => Msg.emit('change:callOutcome', marca({ resultado: 'Missed' })));
});

/** Page de puppeteer de mentira sobre una página vm. */
function pageFalsa() {
    const p = pagina();
    const expuestas = [];
    const page = {
        evaluate: async (fn, ...args) => {
            if (typeof fn === 'string') return vm.runInNewContext(fn, { window: p.ventana, String });
            const nombre = args[0];
            return typeof p.ventana[nombre] === 'function' && !p.sinFuncion;
        },
        exposeFunction: async (nombre, f) => { expuestas.push(nombre); p.ventana[nombre] = f; },
    };
    return { ...p, page, expuestas };
}

test('instalar expone la función una sola vez aunque haya varios ready', async () => {
    const { page, expuestas, ventana, Msg } = pageFalsa();
    delete ventana[NOMBRE_FUNCION];
    const avisos = [];
    const escucha = crearEscuchaLlamadas({ alTerminar: (d) => avisos.push(d), log: () => {} });
    assert.strictEqual(await escucha.instalar(page), 'instalada');
    assert.strictEqual(await escucha.instalar(page), 'ya estaba');
    assert.deepStrictEqual(expuestas, [NOMBRE_FUNCION]);
    Msg.emit('change:callOutcome', marca({ resultado: 'Missed' }));
    assert.strictEqual(avisos.length, 1);
});

test('tras recargar la página (window nuevo) se vuelve a instalar', async () => {
    const primera = pageFalsa();
    delete primera.ventana[NOMBRE_FUNCION];
    const escucha = crearEscuchaLlamadas({ alTerminar: () => {}, log: () => {} });
    await escucha.instalar(primera.page);
    // puppeteer reinstala la función expuesta en el documento nuevo
    const recargada = pageFalsa();
    assert.strictEqual(await escucha.instalar(recargada.page), 'instalada');
    assert.deepStrictEqual(recargada.expuestas, []);
});

test('un error en alTerminar no sube a la página', () => {
    const logs = [];
    const escucha = crearEscuchaLlamadas({
        alTerminar: () => { throw new Error('se rompió'); },
        log: (t) => logs.push(t),
    });
    assert.doesNotThrow(() => escucha.recibir({ chatId: CHAT }));
    assert.match(logs[0], /se rompió/);
});

// 🧪 PRUEBAS DEL TURNO EN CURSO (src/bot/turno_en_curso.js)
//
// Si el cliente escribe mientras la IA piensa, la respuesta vieja no se manda
// y lo del turno vuelve al buzón para contestar todo junto. Antes salían dos
// respuestas: la misma pregunta dos veces, o un saludo después del pedido.
//
//   node --test tests/turno_en_curso.test.js

const test   = require('node:test');
const assert = require('node:assert');

const { crearTurnos, destino, quitarLineaFinal, devolverAlBuzon } = require('../src/bot/turno_en_curso');

test('llega otro mensaje mientras piensa: el turno queda obsoleto', () => {
    const turnos = crearTurnos();
    const t = turnos.empezar('a@c.us', { texto: 'hola' });
    assert.strictEqual(turnos.llegoOtro('a@c.us'), true);
    assert.strictEqual(t.obsoleto, true);
    assert.strictEqual(turnos.llegoOtro('a@c.us'), false, 'ya estaba obsoleto');
});

test('un turno que ya empezó a contestar no se tira', () => {
    const turnos = crearTurnos();
    const t = turnos.empezar('a@c.us', {});
    t.comprometido = true;
    assert.strictEqual(turnos.llegoOtro('a@c.us'), false);
    assert.strictEqual(t.obsoleto, false);
});

test('sin turno en curso, un mensaje no marca nada; otros chats no se tocan', () => {
    const turnos = crearTurnos();
    assert.strictEqual(turnos.llegoOtro('a@c.us'), false);
    const t = turnos.empezar('b@c.us', {});
    turnos.llegoOtro('a@c.us');
    assert.strictEqual(t.obsoleto, false);
});

test('terminar solo borra su propio turno', () => {
    const turnos = crearTurnos();
    const viejo = turnos.empezar('a@c.us', {});
    const nuevo = turnos.empezar('a@c.us', {});
    turnos.terminar('a@c.us', viejo);
    assert.strictEqual(turnos.esElActual('a@c.us', nuevo), true);
    turnos.terminar('a@c.us', nuevo);
    assert.strictEqual(turnos.esElActual('a@c.us', nuevo), false);
});

test('destino: el caso normal sigue', () => {
    assert.strictEqual(destino({ obsoleto: false, esElActual: true, hayBuzon: true }), 'seguir');
});

test('destino: obsoleto con el siguiente esperando en el buzón → devolver', () => {
    assert.strictEqual(destino({ obsoleto: true, esElActual: true, hayBuzon: true, pausado: false }), 'devolver');
});

test('destino: el siguiente ya arrancó → tirar (su historial ya trae este mensaje)', () => {
    assert.strictEqual(destino({ obsoleto: true, esElActual: false, hayBuzon: false }), 'tirar');
    assert.strictEqual(destino({ obsoleto: true, esElActual: false, hayBuzon: true }), 'tirar');
});

test('destino: el chat se pausó y no hay buzón → tirar', () => {
    assert.strictEqual(destino({ obsoleto: true, esElActual: true, hayBuzon: false, pausado: true }), 'tirar');
});

test('destino: lo que llegó no traía nada y nadie más contesta → seguir', () => {
    assert.strictEqual(destino({ obsoleto: true, esElActual: true, hayBuzon: false, pausado: false }), 'seguir');
});

test('quitarLineaFinal saca la línea del turno solo si es la última', () => {
    const h = 'Bot: hola\nCliente: 2 tacos\n';
    assert.strictEqual(quitarLineaFinal(h, 'Cliente: 2 tacos'), 'Bot: hola\n');
    assert.strictEqual(quitarLineaFinal(h + 'Bot: ya\n', 'Cliente: 2 tacos'), null);
    assert.strictEqual(quitarLineaFinal(h, undefined), null);
    assert.strictEqual(quitarLineaFinal(undefined, 'x'), null);
});

test('devolverAlBuzon pone lo viejo delante de lo nuevo', () => {
    const buzon = { texto: ' sin cebolla', info: '\n🚨 GPS B', imagen: null };
    devolverAlBuzon({ texto: '2 tacos', info: '\n📦 CARRITO A', imagen: { a: 1 } }, buzon, { conTexto: true });
    assert.strictEqual(buzon.texto.trim(), '2 tacos sin cebolla');
    assert.strictEqual(buzon.info, '\n📦 CARRITO A\n🚨 GPS B');
    assert.deepStrictEqual(buzon.imagen, { a: 1 });
});

test('devolverAlBuzon sin texto: solo la imagen, y no pisa la del mensaje nuevo', () => {
    const buzon = { texto: ' ya transferí', info: '', imagen: { nueva: true } };
    devolverAlBuzon({ texto: 'captura', info: 'x', imagen: { vieja: true } }, buzon, { conTexto: false });
    assert.strictEqual(buzon.texto, ' ya transferí');
    assert.strictEqual(buzon.info, '');
    assert.deepStrictEqual(buzon.imagen, { nueva: true });
});

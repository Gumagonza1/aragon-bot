const test = require('node:test');
const assert = require('node:assert');
const { crearVigilante, FALLOS_PARA_RENDIRSE } = require('../src/bot/vigilante_chrome');

test('recién creado no se rinde', () => {
    const v = crearVigilante();
    assert.strictEqual(v.seguidos(), 0);
});

test('un fallo suelto no tira el proceso', () => {
    // getState() también truena por un tirón de red. Reiniciar por uno solo
    // dejaría al bot dando vueltas de reinicio en plena hora de servicio.
    const v = crearVigilante();
    assert.strictEqual(v.fallo(), false);
});

test('se rinde al tercer fallo seguido', () => {
    const v = crearVigilante();
    assert.strictEqual(v.fallo(), false);
    assert.strictEqual(v.fallo(), false);
    assert.strictEqual(v.fallo(), true);
});

test('un acierto en medio borra la cuenta', () => {
    const v = crearVigilante();
    v.fallo();
    v.fallo();
    v.exito();
    assert.strictEqual(v.seguidos(), 0);
    assert.strictEqual(v.fallo(), false, 'después del acierto vuelve a empezar');
});

test('cuenta los fallos seguidos', () => {
    const v = crearVigilante();
    v.fallo();
    v.fallo();
    assert.strictEqual(v.seguidos(), 2);
});

test('una vez rendido sigue diciendo que sí', () => {
    // El watchdog corre en un setInterval: entre que decide rendirse y que el
    // proceso muere puede entrar otro tick.
    const v = crearVigilante();
    v.fallo(); v.fallo(); v.fallo();
    assert.strictEqual(v.fallo(), true);
});

test('el límite se puede ajustar', () => {
    const v = crearVigilante(1);
    assert.strictEqual(v.fallo(), true, 'con límite 1 se rinde al primero');
});

test('con límite alto aguanta más', () => {
    const v = crearVigilante(5);
    for (let i = 0; i < 4; i++) assert.strictEqual(v.fallo(), false, `fallo ${i + 1}`);
    assert.strictEqual(v.fallo(), true);
});

test('dos vigilantes no comparten cuenta', () => {
    // Cada uno lleva la suya: un bug de estado compartido haría que el
    // segundo naciera ya castigado por los fallos del primero.
    const a = crearVigilante();
    const b = crearVigilante();
    a.fallo(); a.fallo();
    assert.strictEqual(b.seguidos(), 0);
});

test('el límite por defecto es el que usa el bot', () => {
    assert.strictEqual(FALLOS_PARA_RENDIRSE, 3);
});

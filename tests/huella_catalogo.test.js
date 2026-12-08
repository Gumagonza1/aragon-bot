// 🧪 PRUEBAS DE LA HUELLA DEL CATÁLOGO
//
// De aquí sale la respuesta a "¿hay que republicar la carta?". Si se equivoca
// por lo bajo, la página se queda enseñando un precio viejo o una foto que ya
// no es; si se equivoca por lo alto, se vuelven a bajar 40 fotos del CDN de
// WhatsApp cada pocos minutos sin razón.
//
// Correr: node --test tests/huella_catalogo.test.js

const test = require('node:test');
const assert = require('node:assert');

const { huellaDe, cambiosEntre } = require('../src/utilidades/huella_catalogo');

const producto = (extra = {}) => ({
    id: '111', nombre: 'Taco de asada', descripcion: 'Al carbón',
    precio: 45, moneda: 'MXN', oculto: false, imagenHash: 'aaa',
    ...extra,
});

const categoria = (extra = {}) => ({
    id: 'c1', nombre: 'Tacos', productos: ['111', '222'], ...extra,
});

// ── Lo que debe mover la huella ──────────────────────────────────────────────

test('el mismo catálogo da la misma huella', () => {
    assert.equal(huellaDe([producto()]), huellaDe([producto()]));
});

test('subir un precio la mueve', () => {
    assert.notEqual(huellaDe([producto()]), huellaDe([producto({ precio: 50 })]));
});

test('cambiar la foto la mueve, aunque el producto sea el mismo', () => {
    // El id del producto no cambia al cambiarle la imagen: sin mirar el hash,
    // la web se quedaría con la foto anterior para siempre.
    assert.notEqual(huellaDe([producto()]), huellaDe([producto({ imagenHash: 'bbb' })]));
});

test('renombrar la mueve', () => {
    assert.notEqual(huellaDe([producto()]), huellaDe([producto({ nombre: 'Taco de tripa' })]));
});

test('cambiar la descripción la mueve', () => {
    assert.notEqual(huellaDe([producto()]), huellaDe([producto({ descripcion: 'Otra cosa' })]));
});

test('esconder un producto la mueve', () => {
    assert.notEqual(huellaDe([producto()]), huellaDe([producto({ oculto: true })]));
});

test('agregar un producto la mueve', () => {
    assert.notEqual(
        huellaDe([producto()]),
        huellaDe([producto(), producto({ id: '222', nombre: 'Quesadilla' })]),
    );
});

test('quitar un producto la mueve', () => {
    const dos = [producto(), producto({ id: '222', nombre: 'Quesadilla' })];
    assert.notEqual(huellaDe(dos), huellaDe([producto()]));
});

test('mover un producto de categoría la mueve', () => {
    assert.notEqual(
        huellaDe([producto()], [categoria()]),
        huellaDe([producto()], [categoria({ productos: ['222', '111'] })]),
    );
});

test('renombrar una categoría la mueve', () => {
    assert.notEqual(
        huellaDe([producto()], [categoria()]),
        huellaDe([producto()], [categoria({ nombre: 'Taquitos' })]),
    );
});

// ── Lo que NO debe moverla ───────────────────────────────────────────────────

test('el orden en que WhatsApp entregue los productos no la mueve', () => {
    // Al leer, la colección no promete un orden estable. Si el orden contara,
    // se republicaría la carta entera sin que nada hubiera cambiado.
    const a = [producto(), producto({ id: '222', nombre: 'Quesadilla' })];
    const b = [producto({ id: '222', nombre: 'Quesadilla' }), producto()];

    assert.equal(huellaDe(a), huellaDe(b));
});

test('dos campos pegados no se confunden con uno solo', () => {
    // Sin un separador que no pueda salir en un nombre, "Taco" + "de asada"
    // y "Taco de asada" + "" darían la misma huella.
    assert.notEqual(
        huellaDe([producto({ nombre: 'Taco', descripcion: 'de asada' })]),
        huellaDe([producto({ nombre: 'Taco de asada', descripcion: '' })]),
    );
});

test('un catálogo vacío tiene huella, no revienta', () => {
    assert.match(huellaDe([]), /^[0-9a-f]{64}$/);
    assert.match(huellaDe([], []), /^[0-9a-f]{64}$/);
});

test('un producto sin foto no es igual a uno con foto', () => {
    assert.notEqual(huellaDe([producto({ imagenHash: null })]), huellaDe([producto()]));
});

// ── Qué cambió, en castellano ────────────────────────────────────────────────

test('sin cambios no dice nada', () => {
    assert.deepEqual(cambiosEntre([producto()], [producto()]), []);
});

test('dice el precio de antes y el de ahora', () => {
    const cambios = cambiosEntre([producto()], [producto({ precio: 50 })]);

    assert.equal(cambios.length, 1);
    assert.match(cambios[0], /\$45 → \$50/);
});

test('avisa de un producto nuevo por su nombre', () => {
    const cambios = cambiosEntre([producto()], [producto(), producto({ id: '222', nombre: 'Papa Rellena' })]);

    assert.deepEqual(cambios, ['nuevo: Papa Rellena']);
});

test('avisa de uno que ya no está', () => {
    const cambios = cambiosEntre([producto(), producto({ id: '222', nombre: 'Papa Rellena' })], [producto()]);

    assert.deepEqual(cambios, ['ya no está: Papa Rellena']);
});

test('distingue esconder de volver a poner', () => {
    assert.deepEqual(
        cambiosEntre([producto()], [producto({ oculto: true })]),
        ['escondido: Taco de asada'],
    );
    assert.deepEqual(
        cambiosEntre([producto({ oculto: true })], [producto()]),
        ['de vuelta: Taco de asada'],
    );
});

test('avisa de la foto nueva', () => {
    assert.deepEqual(
        cambiosEntre([producto()], [producto({ imagenHash: 'bbb' })]),
        ['foto nueva: Taco de asada'],
    );
});

test('una carta publicada antes de que hubiera hashes no grita "foto nueva" en todo', () => {
    // Pasó de verdad la primera vez: la carta vieja no traía imagenHash y la
    // comparación marcó los 40 productos como foto nueva.
    const vieja = producto();
    delete vieja.imagenHash;

    assert.deepEqual(cambiosEntre([vieja], [producto()]), []);
});

test('varios cambios a la vez salen todos', () => {
    const cambios = cambiosEntre(
        [producto()],
        [producto({ nombre: 'Taco de asadita', precio: 50 })],
    );

    assert.equal(cambios.length, 2);
});

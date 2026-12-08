// 🧪 PRUEBAS DEL RESPALDO DE CATEGORÍAS
//
// El 18-nov-2026 WhatsApp empezó a fallar al dar las colecciones del catálogo
// y la carta se publicaba sin categorías un minuto y con ellas el siguiente:
// la página y el menú de Rappi se republicaban sin parar. Estas pruebas
// cuidan que una consulta fallida nunca se tome como "no hay categorías".
//
// Correr: node --test tests/categorias_respaldo.test.js

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { elegir, leerRespaldo, guardadas, guardarRespaldo } = require('../src/utilidades/categorias_respaldo');

const tacos = { id: 'c1', nombre: 'Tacos', productos: ['111', '222'] };
const minis = { id: 'c2', nombre: 'Los minis', productos: ['333'] };

function carpeta() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'categorias-'));
}

// ── elegir ───────────────────────────────────────────────────────────────────

test('lo que da WhatsApp manda cuando la consulta sale bien', () => {
    assert.deepEqual(elegir([minis], [tacos]), { categorias: [minis], origen: 'whatsapp' });
});

test('si la consulta falla se usan las últimas buenas', () => {
    assert.deepEqual(elegir(null, [tacos, minis]), { categorias: [tacos, minis], origen: 'respaldo' });
});

test('una respuesta vacía con respaldo también se trata como falla', () => {
    assert.deepEqual(elegir([], [tacos]), { categorias: [tacos], origen: 'respaldo' });
});

test('sin respaldo, una respuesta vacía se respeta', () => {
    assert.deepEqual(elegir([], null), { categorias: [], origen: 'whatsapp' });
});

test('sin consulta y sin respaldo no se inventa nada', () => {
    assert.deepEqual(elegir(null, null), { categorias: [], origen: 'ninguna' });
    assert.deepEqual(elegir(undefined, []), { categorias: [], origen: 'ninguna' });
});

// ── archivo ──────────────────────────────────────────────────────────────────

test('lo guardado se vuelve a leer igual', () => {
    const ruta = path.join(carpeta(), 'catalogo_categorias.json');
    assert.equal(guardarRespaldo(ruta, [tacos, minis]), true);
    assert.deepEqual(leerRespaldo(ruta), [tacos, minis]);
});

test('una lista vacía no borra el respaldo', () => {
    const ruta = path.join(carpeta(), 'catalogo_categorias.json');
    guardarRespaldo(ruta, [tacos]);
    assert.equal(guardarRespaldo(ruta, []), false);
    assert.equal(guardarRespaldo(ruta, null), false);
    assert.deepEqual(leerRespaldo(ruta), [tacos]);
});

test('no reescribe el archivo si las categorías no cambiaron', () => {
    const ruta = path.join(carpeta(), 'catalogo_categorias.json');
    guardarRespaldo(ruta, [tacos]);
    assert.equal(guardarRespaldo(ruta, [tacos]), false);
    assert.equal(guardarRespaldo(ruta, [tacos, minis]), true);
});

test('sin archivo o con el archivo roto no hay respaldo', () => {
    const dir = carpeta();
    assert.equal(leerRespaldo(path.join(dir, 'no-existe.json')), null);
    const roto = path.join(dir, 'roto.json');
    fs.writeFileSync(roto, '{ esto no es json');
    assert.equal(leerRespaldo(roto), null);
});

test('no deja el archivo temporal tirado', () => {
    const dir = carpeta();
    guardarRespaldo(path.join(dir, 'catalogo_categorias.json'), [tacos]);
    assert.deepEqual(fs.readdirSync(dir), ['catalogo_categorias.json']);
});

// ── guardadas (los minutos en que el vigía no pregunta) ──────────────────────

test('sin preguntar se usan las categorías guardadas', () => {
    const ruta = path.join(carpeta(), 'catalogo_categorias.json');
    guardarRespaldo(ruta, [tacos, minis]);
    assert.deepEqual(guardadas(ruta), [tacos, minis]);
});

test('sin respaldo hay que preguntar', () => {
    assert.equal(guardadas(path.join(carpeta(), 'no-existe.json')), null);
});

test('un respaldo vacío o roto también obliga a preguntar', () => {
    const dir = carpeta();
    const vacio = path.join(dir, 'vacio.json');
    fs.writeFileSync(vacio, JSON.stringify({ categorias: [] }));
    assert.equal(guardadas(vacio), null);
    const roto = path.join(dir, 'roto.json');
    fs.writeFileSync(roto, '{ esto no es json');
    assert.equal(guardadas(roto), null);
});

// 🧪 PRECIOS DEL CATÁLOGO DE WHATSAPP DESDE LOYVERSE
//
// El caso que las motivó (17-nov-2026): el Taqueso subió a $55 en Loyverse y
// el catálogo de WhatsApp siguió en $50. Equivocarse aquí cambia lo que ven
// los clientes, así que lo dudoso se avisa en vez de aplicarse.
//
// Correr: node --test tests/precios_catalogo.test.js

const test = require('node:test');
const assert = require('node:assert');

const { planearPrecios, preciosDeLoyverse, precioDeVariante } = require('../src/utilidades/precios_catalogo');

const TIENDA = 'tienda-1';
const articulo = (variantId, { tienda, base, borrado = null } = {}) => ({
    deleted_at: borrado,
    variants: [{ variant_id: variantId, default_price: base ?? null,
                 stores: tienda === undefined ? [] : [{ store_id: TIENDA, price: tienda }] }],
});
const producto = (id, precio, extra = {}) => ({ id, nombre: `P${id}`, precio, precioLista: null, ...extra });

// ── Precio de Loyverse ───────────────────────────────────────────────────────

test('manda el precio de la sucursal sobre el default', () => {
    assert.equal(precioDeVariante({ default_price: 75, stores: [{ store_id: TIENDA, price: 85 }] }, TIENDA), 85);
});

test('sin precio de sucursal usa el default; el de otra sucursal no cuenta', () => {
    assert.equal(precioDeVariante({ default_price: 40, stores: [{ store_id: 'otra', price: 999 }] }, TIENDA), 40);
});

test('deja fuera borrados, variables y en cero', () => {
    const precios = preciosDeLoyverse([
        articulo('v1', { tienda: 55 }),
        articulo('borrado', { tienda: 50, borrado: '2026-11-01' }),
        articulo('variable'),
        articulo('cero', { tienda: 0 }),
    ], TIENDA);
    assert.deepEqual([...precios], [['v1', 55]]);
});

// ── Qué se cambia ────────────────────────────────────────────────────────────

test('el Taqueso a $50 en WhatsApp y $55 en Loyverse se cambia', () => {
    const plan = planearPrecios([producto('1', 50)], { 1: { variant_id: 'v1' } }, new Map([['v1', 55]]));
    assert.deepEqual(plan.cambiar, [{ id: '1', nombre: 'P1', antes: 50, ahora: 55 }]);
});

test('lo que ya coincide no se toca', () => {
    const plan = planearPrecios([producto('1', 49)], { 1: { variant_id: 'v1' } }, new Map([['v1', 49]]));
    assert.deepEqual(plan, { cambiar: [], aMano: [], sinMapa: [] });
});

test('lo que no está en el mapa no se toca y se reporta', () => {
    const plan = planearPrecios([producto('9', 45)], {}, new Map([['v9', 50]]));
    assert.deepEqual(plan.cambiar, []);
    assert.deepEqual(plan.sinMapa, [{ id: '9', nombre: 'P9' }]);
});

test('sin precio en Loyverse (variable o borrado) no se toca', () => {
    const plan = planearPrecios([producto('1', 50)], { 1: { variant_id: 'v1' } }, new Map());
    assert.deepEqual(plan, { cambiar: [], aMano: [], sinMapa: [] });
});

test('un producto con oferta no se cambia solo: se avisa', () => {
    // El Combo Familiar: $350 tachado y $319 de oferta.
    const plan = planearPrecios([producto('1', 319, { precioLista: 350 })], { 1: { variant_id: 'v1' } },
        new Map([['v1', 299]]));
    assert.deepEqual(plan.cambiar, []);
    assert.equal(plan.aMano.length, 1);
    assert.match(plan.aMano[0].porque, /oferta/);
});

test('una oferta que ya coincide con Loyverse no se reporta', () => {
    const plan = planearPrecios([producto('1', 319, { precioLista: 350 })], { 1: { variant_id: 'v1' } },
        new Map([['v1', 319]]));
    assert.deepEqual(plan, { cambiar: [], aMano: [], sinMapa: [] });
});

test('un salto de más de 50% huele a mapa equivocado: se avisa y no se aplica', () => {
    const plan = planearPrecios([producto('1', 20)], { 1: { variant_id: 'v1' } }, new Map([['v1', 159]]));
    assert.deepEqual(plan.cambiar, []);
    assert.match(plan.aMano[0].porque, /50%/);
});

test('con la liga revisada, la tortilla de maíz de $2 a $5 (150%) sí se aplica', () => {
    // 2-dic-2026: con el tope de 50% las tortillas se quedaron dos días al precio viejo.
    const plan = planearPrecios([producto('1', 2)], { 1: { variant_id: 'v1', revisado: true } }, new Map([['v1', 5]]));
    assert.deepEqual(plan.cambiar, [{ id: '1', nombre: 'P1', antes: 2, ahora: 5 }]);
    assert.deepEqual(plan.aMano, []);
});

test('con la liga revisada, bajar a menos de la mitad también se aplica', () => {
    const plan = planearPrecios([producto('1', 100)], { 1: { variant_id: 'v1', revisado: true } }, new Map([['v1', 40]]));
    assert.equal(plan.cambiar[0].ahora, 40);
});

test('con la liga revisada, un cero de más se avisa y no se aplica', () => {
    const plan = planearPrecios([producto('1', 49)], { 1: { variant_id: 'v1', revisado: true } }, new Map([['v1', 490]]));
    assert.deepEqual(plan.cambiar, []);
    assert.match(plan.aMano[0].porque, /300%/);
    assert.match(plan.aMano[0].porque, /cero/);
});

test('justo en el tope de la liga revisada (x4) todavía se aplica', () => {
    const plan = planearPrecios([producto('1', 5)], { 1: { variant_id: 'v1', revisado: true } }, new Map([['v1', 20]]));
    assert.equal(plan.cambiar[0].ahora, 20);
});

test('revisado tiene que ser true: un "si" escrito a mano no quita el tope de 50%', () => {
    const plan = planearPrecios([producto('1', 2)], { 1: { variant_id: 'v1', revisado: 'si' } }, new Map([['v1', 5]]));
    assert.deepEqual(plan.cambiar, []);
    assert.match(plan.aMano[0].porque, /50%/);
});

test('bajar los taquitos de $25 a $20 (20%) sí se aplica', () => {
    const plan = planearPrecios([producto('1', 25)], { 1: { variant_id: 'v1' } }, new Map([['v1', 20]]));
    assert.equal(plan.cambiar[0].ahora, 20);
});

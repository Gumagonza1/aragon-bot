'use strict';
// 🧪 El pedido se escribe una sola vez (src/bot/pedido_escrito.js).
//   node --test tests/pedido_escrito.test.js
// No necesita datos/: el menú va aquí mismo.

const test   = require('node:test');
const assert = require('node:assert');

const pe = require('../src/bot/pedido_escrito');

const MENU = {
    'taco de asada': 49, 'taco de adobada': 40, 'taco de tripa': 50, 'planchada de asada': 85,
    'combo mini': 89, 'tortilla de maiz': 2, 'cocacola': 35, 'extra guacamole': 0, 'agua': 0,
};
const titulo = k => k.charAt(0).toUpperCase() + k.slice(1);
// Un resolvedor de juguete: exacto, o "Taco" + la carne del paréntesis.
function resolver(nombre, mods = '') {
    const n = nombre.toLowerCase().trim();
    if (n in MENU) return { producto: { nombre: titulo(n), precio: MENU[n] }, como: 'exacto', sobrante: '' };
    if (n === 'coca cola') return { producto: { nombre: 'Cocacola', precio: 35 }, como: 'mismas_palabras', sobrante: '' };
    const carne = mods.split(',')[0].trim().toLowerCase().replace(/^de\s+/, '');
    if (n === 'taco' && `taco de ${carne}` in MENU) {
        return { producto: { nombre: titulo(`taco de ${carne}`), precio: MENU[`taco de ${carne}`] }, como: 'con_el_parentesis', sobrante: '' };
    }
    if (n === 'taco de asada sin cebolla') return { producto: { nombre: 'Taco de asada', precio: 49 }, como: 'con_instruccion_en_el_nombre', sobrante: 'sin cebolla' };
    if (n === 'agua de jamaica') return { producto: null, motivo: 'ambiguo', opciones: ['Agua Jamaica litro', 'Agua Jamaica medio'] };
    return { producto: null, motivo: 'no_esta', opciones: ['Combo mini'] };
}
const CARNES = new Set(['asada', 'adobada', 'tripa', 'ubre']);
const ctx = (mas = {}) => ({ resolver, carnes: CARNES, ...mas });

const BLOQUE = (renglones) => `¡Listo!\n✅ --- ORDEN CONFIRMADA --- ✅\n🌮 PEDIDO:\n${renglones}\n📍 ENTREGA: Para recoger en local\n` +
    `💰 TOTAL: $\n💳 PAGO: Efectivo\n------------------------------------\n¡Listo! Comenzaremos a prepararlo.`;
const orden = (items) => ({ texto: '', orden_confirmada: true, orden: { items, metodo_pago: 'efectivo', modalidad: 'recoger' } });

// ── partir preparaciones ─────────────────────────────────────────────────────

test('un renglón con dos preparaciones se parte en dos', () => {
    assert.deepStrictEqual(
        pe.partirPreparaciones([{ qty: 2, name: 'Planchada de asada', mods: 'asada, (1 natural, 1 con todo)' }]),
        [{ qty: 1, name: 'Planchada de asada', mods: 'asada, natural' }, { qty: 1, name: 'Planchada de asada', mods: 'asada, con todo' }]);
    assert.deepStrictEqual(
        pe.partirPreparaciones([{ qty: 3, name: 'Taco de asada', mods: '2 con todo y 1 natural' }]).map(x => [x.qty, x.mods]),
        [[2, 'con todo'], [1, 'natural']]);
});

test('no se parte lo que no son preparaciones ni lo que no suma', () => {
    const igual = (it) => assert.deepStrictEqual(pe.partirPreparaciones([it]), [it]);
    igual({ qty: 2, name: 'combo del mes', mods: 'mixto asada y adobada, con todo, 2 tortillas doradas' });
    igual({ qty: 9, name: 'Porción de asada', mods: 'asada, separadas en 3 órdenes' });
    igual({ qty: 3, name: 'Taco de asada', mods: '1 natural, 1 con todo' });      // faltaría uno
    igual({ qty: 1, name: 'Taco de asada', mods: 'asada, con todo' });
    igual({ qty: 2, name: 'Taco de asada' });
    assert.deepStrictEqual(pe.partirPreparaciones(null), []);
});

// ── armar ────────────────────────────────────────────────────────────────────

test('armar deja el nombre del menú y pasa a las instrucciones lo que sobraba', () => {
    const l = pe.armar([{ qty: 2, name: 'Taco', mods: 'tripa, con todo' }, { qty: 1, name: 'Taco de asada sin cebolla' }, { qty: 1, name: 'Coca Cola' }], resolver);
    assert.deepStrictEqual(pe.comoItems(l), [
        { qty: 2, name: 'Taco de tripa', mods: 'tripa, con todo' },
        { qty: 1, name: 'Taco de asada', mods: 'sin cebolla' },
        { qty: 1, name: 'Cocacola', mods: '' },
    ]);
});

test('lo que no es del menú se queda con su nombre y dice por qué', () => {
    const [r] = pe.armar([{ qty: 1, name: 'Combo aniversario', mods: 'asada' }], resolver);
    assert.strictEqual(r.name, 'Combo aniversario');
    assert.strictEqual(r.producto, null);
    assert.strictEqual(r.motivo, 'no_esta');
    assert.deepStrictEqual(r.opciones, ['Combo mini']);
});

test('armar quita los paréntesis de adentro y los renglones sin nombre', () => {
    const l = pe.armar([{ qty: 1, name: 'Taco de asada', mods: 'mixto (asada y adobada), con todo' }, { qty: 1, name: '  ' }], resolver);
    assert.strictEqual(l.length, 1);
    assert.strictEqual(l[0].mods, 'mixto asada y adobada, con todo');
});

// ── escribir / preparar ──────────────────────────────────────────────────────

test('[PEDIDO] se cambia por los renglones de orden.items', () => {
    const json = orden([{ qty: 2, name: 'Taco de asada', mods: 'asada, con todo' }, { qty: 1, name: 'Coca Cola' }]);
    const r = pe.preparar(json, BLOQUE('[PEDIDO]'), { resolver });
    assert.ok(r.escrito);
    assert.ok(r.texto.includes('🌮 PEDIDO:\n- 2 Taco de asada (asada, con todo)\n- 1 Cocacola\n📍 ENTREGA'));
    assert.ok(!pe.tieneMarca(r.texto));
    assert.deepStrictEqual(json.orden.items[1], { qty: 1, name: 'Cocacola', mods: '' });
    assert.strictEqual(json.orden.metodo_pago, 'efectivo');   // lo demás de la orden no se toca
});

test('si la IA escribió los renglones, se cambian por los de la lista', () => {
    const json = orden([{ qty: 2, name: 'Planchada de asada', mods: '1 natural, 1 con todo' }]);
    const r = pe.preparar(json, BLOQUE('- 2 Planchada de asada (1 natural, 1 con todo)'), { resolver });
    assert.ok(r.texto.includes('PEDIDO:\n- 1 Planchada de asada (natural)\n- 1 Planchada de asada (con todo)\n📍'));
    assert.strictEqual((r.texto.match(/Planchada/g) || []).length, 2);
});

test('el renglón de guiones del final no se confunde con un producto', () => {
    const r = pe.preparar(orden([{ qty: 1, name: 'Taco de asada' }]), BLOQUE('[PEDIDO]'), { resolver });
    assert.ok(r.texto.includes('------------------------------------\n¡Listo! Comenzaremos'));
});

test('sin `orden` en el JSON se usan los renglones del texto, y la orden queda con la lista', () => {
    const json = { orden_confirmada: true, orden: null };
    const r = pe.preparar(json, BLOQUE('- 2 Taco (tripa, con todo)'), { resolver });
    assert.ok(r.texto.includes('- 2 Taco de tripa (tripa, con todo)'));
    assert.deepStrictEqual(json.orden.items, [{ qty: 2, name: 'Taco de tripa', mods: 'tripa, con todo' }]);
    assert.strictEqual(r.deLaFicha, false);
});

test('confirmó sin lista: se arma con la ficha y se avisa', () => {
    const json = { orden_confirmada: true, orden: null };
    const ficha = [{ nombre: 'Taco de asada', cantidad: 2, carne: 'asada', modificadores: ['con todo'] }];
    const r = pe.preparar(json, BLOQUE('[PEDIDO]'), { resolver, ficha });
    assert.strictEqual(r.deLaFicha, true);
    assert.ok(r.texto.includes('- 2 Taco de asada (asada, con todo)'));
    assert.deepStrictEqual(json.orden.items, [{ qty: 2, name: 'Taco de asada', mods: 'asada, con todo' }]);
});

test('sin lista y sin ficha no inventa: quita la marca y nada más', () => {
    const r = pe.preparar({ orden_confirmada: true, orden: null }, BLOQUE('[PEDIDO]'), { resolver, ficha: [] });
    assert.strictEqual(r.escrito, false);
    assert.deepStrictEqual(r.lista, []);
    assert.ok(!pe.tieneMarca(r.texto));
});

test('un mensaje que no confirma no se toca; una marca suelta se quita', () => {
    const t = 'Anotado 🌮\n¿Algo más?';
    assert.deepStrictEqual(pe.preparar({ orden_confirmada: false }, t, { resolver }),
        { texto: t, lista: null, escrito: false, deLaFicha: false, marcaSuelta: false });
    const r = pe.preparar({ orden_confirmada: false }, 'Tu pedido:\n[PEDIDO]\n¿Algo más?', { resolver });
    assert.strictEqual(r.marcaSuelta, true);
    assert.strictEqual(r.texto, 'Tu pedido:\n¿Algo más?');
});

test('la lista de la cuenta también queda con los nombres del menú y partida', () => {
    const json = { orden_confirmada: false, cuenta: { items: [{ qty: 2, name: 'Taco', mods: '1 de asada, 1 de tripa' }], modalidad: 'recoger' } };
    pe.preparar(json, 'Ta-da! La cuenta suma:\n[CUENTA]', { resolver });
    assert.deepStrictEqual(json.cuenta.items.map(x => [x.qty, x.name]), [[1, 'Taco de asada'], [1, 'Taco de tripa']]);
});

test('texto sin JSON (vino cortado): se escriben igual los renglones', () => {
    const r = pe.preparar(null, BLOQUE('- 1 Coca Cola'), { resolver });
    assert.ok(r.texto.includes('- 1 Cocacola'));
});

// ── revisar ──────────────────────────────────────────────────────────────────

const tipos = (json, texto, c) => pe.revisar(json, texto, ctx(c)).problemas.map(p => p.tipo);

test('una confirmación que cuadra no tiene problemas', () => {
    assert.deepStrictEqual(tipos(orden([{ qty: 2, name: 'Taco de asada', mods: 'asada, con todo' }, { qty: 1, name: 'Extra guacamole' }]), BLOQUE('[PEDIDO]')), []);
});

test('producto fuera del menú, nombre ambiguo y producto sin precio', () => {
    assert.deepStrictEqual(tipos(orden([{ qty: 1, name: 'Combo aniversario' }, { qty: 1, name: 'Agua de jamaica' }, { qty: 1, name: 'Agua' }]), BLOQUE('[PEDIDO]')),
        ['no_esta', 'ambiguo', 'sin_precio']);
});

test('la carne del paréntesis no es la del producto', () => {
    assert.deepStrictEqual(tipos(orden([{ qty: 1, name: 'Taco de asada', mods: 'adobada, con todo' }]), BLOQUE('[PEDIDO]')), ['carne_distinta']);
    // dos carnes, o la carne no va primero: no se afirma nada
    assert.deepStrictEqual(tipos(orden([{ qty: 1, name: 'Taco de asada', mods: 'asada y adobada, con todo' }]), BLOQUE('[PEDIDO]')), []);
    assert.deepStrictEqual(tipos(orden([{ qty: 1, name: 'Taco de asada', mods: 'con todo, cebolla asada' }]), BLOQUE('[PEDIDO]')), []);
});

test('confirmar sin productos', () => {
    assert.deepStrictEqual(tipos({ orden_confirmada: true, orden: null }, BLOQUE('[PEDIDO]')), ['sin_lista']);
});

test('dice que confirmó pero el texto no trae el bloque', () => {
    const json = orden([{ qty: 2, name: 'Taco de asada', mods: 'asada, con todo' }]);
    assert.deepStrictEqual(tipos(json, 'Ta-da! La cuenta suma:\n[CUENTA]'), ['sin_bloque']);
    assert.match(pe.aviso(pe.revisar(json, 'Ta-da! La cuenta suma:\n[CUENTA]', ctx()).problemas), /no trae el bloque/);
    assert.match(pe.resumen([{ tipo: 'sin_bloque' }]), /sin mandarle la confirmación/);
    // Con el bloque, o sin la bandera, no hay nada que decir.
    assert.deepStrictEqual(tipos(json, BLOQUE('[PEDIDO]')), []);
    assert.deepStrictEqual(tipos({ orden_confirmada: false, orden: null }, '¿Algo más?'), []);
});

test('confirmar otra cosa que la última cuenta que vio el cliente', () => {
    const vista = pe.huella([{ qty: 2, name: 'Taco de asada' }, { qty: 1, name: 'Cocacola' }]);
    const c = { cuentaVista: vista, cuentaVistaTexto: '2 Taco de asada, 1 Cocacola' };
    const igual = orden([{ qty: 1, name: 'Coca Cola' }, { qty: 2, name: 'Taco de asada', mods: 'con todo' }]);
    assert.deepStrictEqual(tipos(igual, BLOQUE('[PEDIDO]'), c), []);
    const otra = orden([{ qty: 2, name: 'Taco de asada' }]);
    assert.deepStrictEqual(tipos(otra, BLOQUE('[PEDIDO]'), c), ['no_es_la_cuenta']);
    // Si la cuenta nueva va en el mismo mensaje, el cliente la está viendo: no hay nada que comparar.
    assert.deepStrictEqual(tipos(otra, `[CUENTA]\n${BLOQUE('[PEDIDO]')}`, c), []);
});

test('en un mensaje con [CUENTA] se revisa la lista de la cuenta; en uno normal, nada', () => {
    const json = { orden_confirmada: false, cuenta: { items: [{ qty: 1, name: 'Combo aniversario' }] } };
    assert.deepStrictEqual(tipos(json, 'Serían:\n[CUENTA]'), ['no_esta']);
    assert.deepStrictEqual(tipos(json, '¿Algo más?'), []);
    assert.deepStrictEqual(tipos(null, ''), []);
});

test('el aviso le dice a la IA qué falló y con qué opciones', () => {
    const { problemas } = pe.revisar(orden([{ qty: 1, name: 'Agua de jamaica' }]), BLOQUE('[PEDIDO]'), ctx());
    const a = pe.aviso(problemas);
    assert.match(a, /"1 Agua de jamaica"/);
    assert.match(a, /Agua Jamaica litro, Agua Jamaica medio/);
    assert.match(a, /NO confirmes/);
    assert.strictEqual(pe.aviso([]), '');
    assert.strictEqual(pe.conAviso('historial\nBot:', a), `historial\n${a}\nBot:`);
    assert.deepStrictEqual(pe.conAviso(['p\nBot:', { foto: 1 }], 'X'), ['p\nX\nBot:', { foto: 1 }]);
});

test('mejora: solo si la segunda respuesta tiene menos problemas', () => {
    assert.strictEqual(pe.mejora({ problemas: [1, 2] }, { problemas: [1] }), true);
    assert.strictEqual(pe.mejora({ problemas: [1] }, { problemas: [1] }), false);
});

test('al admin solo se le cuenta lo que no se avisa en otro lado', () => {
    assert.strictEqual(pe.resumen([{ tipo: 'no_esta', renglon: '1 X' }, { tipo: 'sin_precio', renglon: '1 Agua' }]), '');
    assert.match(pe.resumen([{ tipo: 'sin_lista' }]), /sin lista/);
});

// ── la última cuenta ─────────────────────────────────────────────────────────

test('la cuenta que vio el cliente se anota, se lee y se olvida', () => {
    pe.anotarCuenta('k1', [{ qty: 2, name: 'Taco', mods: 'tripa' }], resolver);
    assert.strictEqual(pe.cuentaVista('k1').huella, '2xtaco de tripa');
    assert.strictEqual(pe.cuentaVista('k1').texto, '2 Taco de tripa');
    pe.olvidarCuenta('k1');
    assert.strictEqual(pe.cuentaVista('k1'), null);
    pe.anotarCuenta('k2', [], resolver);              // una cuenta vacía no se anota
    assert.strictEqual(pe.cuentaVista('k2'), null);
});

test('una cuenta con un renglón que no es del menú no sirve de referencia, y borra la anterior', () => {
    pe.anotarCuenta('k3', [{ qty: 1, name: 'Taco de asada' }], resolver);
    assert.ok(pe.cuentaVista('k3'));
    pe.anotarCuenta('k3', [{ qty: 1, name: 'Taco de asada' }, { qty: 1, name: 'Combo aniversario' }], resolver);
    assert.strictEqual(pe.cuentaVista('k3'), null);
});

test('con un renglón sin producto no se compara contra la cuenta (ya hay otro aviso)', () => {
    const c = { cuentaVista: pe.huella([{ qty: 2, name: 'Taco de asada' }]), cuentaVistaTexto: '2 Taco de asada' };
    assert.deepStrictEqual(tipos(orden([{ qty: 2, name: 'Taco de asada' }, { qty: 1, name: 'Combo aniversario' }]), BLOQUE('[PEDIDO]'), c), ['no_esta']);
});

test('huella: productos y cantidades, sin importar el orden ni las instrucciones', () => {
    assert.strictEqual(pe.huella([{ qty: 1, name: 'Taco de Asada', mods: 'x' }, { qty: 2, name: 'taco de asada' }, { qty: 1, name: 'Agua' }]),
        '1xagua|3xtaco de asada');
    assert.strictEqual(pe.huella([]), '');
});

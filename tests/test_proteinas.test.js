// Pruebas de la expansión de proteínas. Los nombres son los reales del catálogo
// de WhatsApp (40 productos, leídos el 21-ago-2026), no inventados: las trampas
// que importan solo aparecen con los nombres tal como están escritos allá.
const { test } = require('node:test');
const assert = require('node:assert');
const { expandir, planear, proteinaDe } = require('../src/utilidades/proteinas');

const CATALOGO = [
    { id: '1',  nombre: 'Torta de carne Asada',              oculto: false },
    { id: '2',  nombre: 'Combo Martes',                      oculto: true  },
    { id: '3',  nombre: 'Tostinachos de Asada',              oculto: false },
    { id: '4',  nombre: 'Orden Grande de Salchichas Asadas', oculto: false },
    { id: '5',  nombre: 'Orden Chica de Salchichas Asadas',  oculto: false },
    { id: '6',  nombre: 'Taco de carne asada',               oculto: false },
    { id: '7',  nombre: 'Taquito de asadita',                oculto: false },
    { id: '8',  nombre: 'Quesadillita de asadita',           oculto: false },
    { id: '9',  nombre: 'Pellizcada de carne asada',         oculto: false },
    { id: '10', nombre: 'Pellizcada de adobada',             oculto: false },
    { id: '11', nombre: 'Taquito de adobadita',              oculto: false },
    { id: '12', nombre: 'Quesadillita de adobadita',         oculto: false },
    { id: '13', nombre: 'Taco de tripa',                     oculto: false },
    { id: '14', nombre: 'Taco de ubre',                      oculto: true  },
    { id: '15', nombre: 'Planchada de ubre',                 oculto: true  },
    { id: '16', nombre: 'Quesadilla de ubre',                oculto: true  },
    { id: '17', nombre: 'Combo Jueves',                      oculto: false },
    { id: '18', nombre: 'Coca Cola 600',                     oculto: false },
];

const nombres = (lista) => lista.map((p) => p.nombre).sort();

test('las salchichas asadas no son carne asada', () => {
    const r = nombres(expandir('asada', CATALOGO));
    assert.ok(!r.includes('Orden Grande de Salchichas Asadas'),
        'ocultó salchichas: "asadas" coincide por subcadena pero es otro producto');
    assert.ok(!r.includes('Orden Chica de Salchichas Asadas'));
});

test('los diminutivos cuentan como la proteína', () => {
    const r = nombres(expandir('asada', CATALOGO));
    assert.ok(r.includes('Taquito de asadita'), '"asadita" no contiene "asada"');
    assert.ok(r.includes('Quesadillita de asadita'));

    const a = nombres(expandir('adobada', CATALOGO));
    assert.ok(a.includes('Taquito de adobadita'));
    assert.ok(a.includes('Quesadillita de adobadita'));
});

test('los combos no se ocultan: el cliente elige la carne', () => {
    for (const proteina of ['asada', 'adobada', 'tripa', 'ubre']) {
        const r = nombres(expandir(proteina, CATALOGO));
        assert.ok(!r.includes('Combo Jueves'), `${proteina} ocultó un combo`);
    }
});

test('ubre expande a todos los productos de ubre', () => {
    assert.deepStrictEqual(nombres(expandir('ubre', CATALOGO)),
        ['Planchada de ubre', 'Quesadilla de ubre', 'Taco de ubre']);
});

test('un término que no es proteína se busca tal cual', () => {
    assert.deepStrictEqual(nombres(expandir('coca', CATALOGO)), ['Coca Cola 600']);
});

test('un término sin coincidencias no revienta ni oculta nada', () => {
    assert.deepStrictEqual(expandir('tonicol', CATALOGO), []);
    const plan = planear(['tonicol'], CATALOGO);
    assert.deepStrictEqual(plan.sinCoincidencia, ['tonicol']);
    assert.deepStrictEqual(plan.ocultar, []);
});

test('no distingue mayúsculas ni acentos', () => {
    assert.strictEqual(expandir('UBRE', CATALOGO).length, 3);
    assert.strictEqual(proteinaDe('Asada'), 'asada');
});

test('planear no repropone lo que ya está oculto', () => {
    const plan = planear(['ubre'], CATALOGO);
    assert.deepStrictEqual(plan.ocultar, [], 'los tres de ubre ya estaban ocultos');
    assert.strictEqual(plan.yaCorrectos.length, 3);
});

test('planear solo vuelve a mostrar lo que ocultó la herramienta', () => {
    const nuestros = new Set(['14', '15', '16']);  // los tres de ubre
    const plan = planear([], CATALOGO, nuestros);
    assert.deepStrictEqual(nombres(plan.mostrar),
        ['Planchada de ubre', 'Quesadilla de ubre', 'Taco de ubre']);
});

test('planear nunca destapa lo que Antonio ocultó a mano', () => {
    // "Combo Martes" está oculto por ser de martes, no por falta de existencias.
    // Si la sincronización lo destapara, aparecería un jueves en la carta.
    const plan = planear([], CATALOGO, new Set(['14', '15', '16']));
    assert.ok(!nombres(plan.mostrar).includes('Combo Martes'));
});

test('sin registro previo, planear no muestra nada', () => {
    assert.deepStrictEqual(planear([], CATALOGO).mostrar, [],
        'por omisión la herramienta solo oculta, nunca destapa');
});

test('planear dice por qué oculta cada producto', () => {
    const plan = planear(['tripa'], CATALOGO);
    assert.strictEqual(plan.ocultar.length, 1);
    assert.strictEqual(plan.ocultar[0].producto.nombre, 'Taco de tripa');
    assert.deepStrictEqual(plan.ocultar[0].porque, ['tripa']);
});

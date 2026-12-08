// Pruebas de la agenda por día. Las fechas se fijan a mano para que no dependan
// de cuándo se corran, y se escriben en GMT-7 explícito: en UTC, la noche de
// servicio (18:00–23:30) ya es el día siguiente y el resultado cambiaría.
const { test } = require('node:test');
const assert = require('node:assert');
const { agendaDe, tocaHoy, planearAgenda } = require('../src/utilidades/agenda');

const MIERCOLES_TARDE = new Date('2026-08-19T20:00:00-07:00');
const JUEVES_TARDE    = new Date('2026-08-20T20:00:00-07:00');
const VIERNES_TARDE   = new Date('2026-08-21T20:00:00-07:00');
const SABADO_TARDE    = new Date('2026-08-22T20:00:00-07:00');

test('lee el día del nombre, con acento o sin él', () => {
    assert.deepStrictEqual(agendaDe('Combo Miércoles'), { tipo: 'dias', dias: [3] });
    assert.deepStrictEqual(agendaDe('combo miercoles'), { tipo: 'dias', dias: [3] });
    assert.deepStrictEqual(agendaDe('Combo Jueves'),    { tipo: 'dias', dias: [4] });
});

test('finde son sábado y domingo', () => {
    assert.deepStrictEqual(agendaDe('Combo finde'), { tipo: 'dias', dias: [6, 0] });
    assert.ok(tocaHoy('Combo finde', SABADO_TARDE));
    assert.ok(!tocaHoy('Combo finde', VIERNES_TARDE));
});

test('los productos sin día no los toca la agenda', () => {
    for (const n of ['Combo Familiar', 'Taco de ubre', 'Coca Cola 600', 'Papa Rellena']) {
        assert.strictEqual(agendaDe(n), null, n);
        assert.ok(tocaHoy(n, VIERNES_TARDE), n);
    }
});

test('"Combo del Mes" se vende todos los días', () => {
    assert.strictEqual(agendaDe('Combo del Mes'), null);
    assert.ok(tocaHoy('Combo del Mes', VIERNES_TARDE));
});

test('el combo del día solo toca su día', () => {
    assert.ok(tocaHoy('Combo Miércoles', MIERCOLES_TARDE));
    assert.ok(!tocaHoy('Combo Miércoles', JUEVES_TARDE));
    assert.ok(tocaHoy('Combo Jueves', JUEVES_TARDE));
    assert.ok(!tocaHoy('Combo Jueves', VIERNES_TARDE));
});

test('a las 8 de la noche sigue siendo el mismo día del negocio', () => {
    // En UTC esto ya es jueves; en GMT-7 todavía es miércoles y el combo se vende.
    const miercoles2330 = new Date('2026-08-19T23:30:00-07:00');
    assert.ok(tocaHoy('Combo Miércoles', miercoles2330),
        'se ocultó el combo a media venta por comparar en UTC');
});

test('los meses también se leen del nombre', () => {
    assert.deepStrictEqual(agendaDe('Combo Agosto'), { tipo: 'meses', meses: [7] });
    assert.ok(tocaHoy('Combo Agosto', VIERNES_TARDE));
    assert.ok(!tocaHoy('Combo Agosto', new Date('2026-09-02T20:00:00-07:00')));
});

const CATALOGO = [
    { id: '1', nombre: 'Combo Miércoles', oculto: true  },
    { id: '2', nombre: 'Combo Jueves',    oculto: false },
    { id: '3', nombre: 'Combo Familiar',  oculto: false },
    { id: '4', nombre: 'Taco de ubre',    oculto: true  },
];

test('el viernes se ocultan los dos combos de día', () => {
    const plan = planearAgenda(CATALOGO, VIERNES_TARDE);
    assert.deepStrictEqual(plan.ocultar.map((x) => x.producto.nombre), ['Combo Jueves']);
    assert.deepStrictEqual(plan.mostrar, [], 'el de miércoles ya estaba oculto');
});

test('el miércoles destapa el suyo y esconde el de jueves', () => {
    const plan = planearAgenda(CATALOGO, MIERCOLES_TARDE);
    assert.deepStrictEqual(plan.mostrar.map((x) => x.producto.nombre), ['Combo Miércoles']);
    assert.deepStrictEqual(plan.ocultar.map((x) => x.producto.nombre), ['Combo Jueves']);
});

test('la agenda no destapa lo que está agotado', () => {
    const agotados = new Set(['1']);
    const plan = planearAgenda(CATALOGO, MIERCOLES_TARDE, agotados);
    assert.deepStrictEqual(plan.mostrar, [],
        'era miércoles pero el combo estaba agotado: no debe reaparecer');
});

test('la agenda nunca toca productos sin día, ni ocultos ni visibles', () => {
    const plan = planearAgenda(CATALOGO, VIERNES_TARDE);
    const tocados = [...plan.ocultar, ...plan.mostrar].map((x) => x.producto.nombre);
    assert.ok(!tocados.includes('Taco de ubre'));
    assert.ok(!tocados.includes('Combo Familiar'));
});

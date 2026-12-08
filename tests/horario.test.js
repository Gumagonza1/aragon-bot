// 🧪 PRUEBAS DEL HORARIO DEL NEGOCIO (src/bot/horario.js)
//
// De esta función depende si el bot atiende o manda "cerrado", y si el cron
// autónomo corre. El horario vivía copiado en varios archivos y siempre se
// quedaba alguno atrás — pasó con el miércoles en jul-2026 y en sep-2026.
//
// Horario real: de martes a domingo, 18:00–23:59 (America/Hermosillo).
// Cerrado el lunes. El miércoles cerró sep–oct 2026 y reabrió el 28-oct-2026.
//
// Las fechas se construyen en UTC a propósito: si se apoyaran en el reloj local,
// pasarían en el contenedor (TZ=America/Hermosillo) y mentirían en cualquier
// otra máquina. Hermosillo es GMT-7 todo el año, así que 18:00 local = 01:00 UTC
// del día siguiente.
//
// Correr: node --test tests/horario.test.js

const test   = require('node:test');
const assert = require('node:assert');

const horario = require('../src/bot/horario');

// hora de Culiacán (GMT-7) → instante UTC real
const enCuliacan = (y, mo, d, h, m = 0) => new Date(Date.UTC(y, mo, d, h + 7, m));

// Septiembre 2026: 1=martes, 2=miércoles, 3=jueves, 4=viernes, 5=sábado, 6=domingo, 7=lunes.
const martes    = (h, m) => enCuliacan(2026, 8, 1, h, m);
const miercoles = (h, m) => enCuliacan(2026, 8, 2, h, m);
const jueves    = (h, m) => enCuliacan(2026, 8, 3, h, m);
const domingo   = (h, m) => enCuliacan(2026, 8, 6, h, m);
const lunes     = (h, m) => enCuliacan(2026, 8, 7, h, m);

// ── Dentro del horario ───────────────────────────────────────────────────────

test('un jueves a las 20:00 el negocio está atendiendo', () => {
    assert.strictEqual(horario.estaAbierto(jueves(20)), true);
});

test('las 18:00 en punto ya es horario de servicio', () => {
    assert.strictEqual(horario.estaAbierto(jueves(18, 0)), true);
});

test('el domingo también se atiende', () => {
    assert.strictEqual(horario.estaAbierto(domingo(21)), true);
});

test('el martes se atiende', () => {
    assert.strictEqual(horario.estaAbierto(martes(20)), true);
});

// ── Fuera del horario ────────────────────────────────────────────────────────

test('el lunes está cerrado aunque sean las 20:00', () => {
    assert.strictEqual(horario.estaAbierto(lunes(20)), false);
});

test('el MIÉRCOLES se atiende: reabrió el 28-oct-2026', () => {
    // El miércoles ya cambió tres veces (jul, ago y sep-2026). Si la lista de
    // días cerrados se queda atrás, el bot les dice "cerrado" a los clientes de
    // un día que sí abre, y esta prueba lo canta.
    assert.strictEqual(horario.estaAbierto(miercoles(20)), true);
    assert.strictEqual(horario.esDiaAbierto(miercoles(20)), true);
});

test('el único día de descanso semanal es el lunes', () => {
    assert.deepStrictEqual(horario.DIAS_CERRADOS, [1]);
});

test('las 17:59 todavía no es horario de servicio', () => {
    assert.strictEqual(horario.estaAbierto(jueves(17, 59)), false);
});

test('las 23:30 siguen siendo horario de servicio (el cierre se movió a 23:59)', () => {
    assert.strictEqual(horario.estaAbierto(jueves(23, 30)), true);
    assert.strictEqual(horario.estaAbierto(jueves(23, 29)), true);
});

test('el bot sigue después de medianoche: 00:29 es el último minuto (desde el 20-nov-2026)', () => {
    // enCuliacan(…, 24, m) cae en el día siguiente: la noche del jueves sigue.
    assert.strictEqual(horario.estaAbierto(jueves(23, 59)), true);
    assert.strictEqual(horario.estaAbierto(jueves(24, 0)), true);
    assert.strictEqual(horario.estaAbierto(jueves(24, 29)), true);
    assert.strictEqual(horario.estaAbierto(jueves(24, 30)), false);
    assert.strictEqual(horario.estaAbierto(jueves(25, 0)), false);
});

test('la noche del domingo sigue el lunes a las 00:15 aunque el lunes se descanse', () => {
    assert.strictEqual(horario.estaAbierto(domingo(24, 15)), true);
    assert.strictEqual(horario.estaAbierto(lunes(0, 45)), false);
});

test('la noche del lunes no existe: el martes a las 00:15 está cerrado', () => {
    assert.strictEqual(horario.estaAbierto(lunes(24, 15)), false);
    const texto = horario.mensajeCerrado(lunes(24, 15));
    assert.doesNotMatch(texto, /Hoy lunes/, 'ya es martes: no dice "hoy lunes"');
    assert.match(texto, /cerrados/);
});

test('diaDeServicio: pasada la medianoche es el día que abrió', () => {
    const dia = d => new Date(horario.diaDeServicio(d).toLocaleString('en-US', { timeZone: 'America/Hermosillo' })).getDay();
    assert.strictEqual(dia(martes(24, 10)), 2, 'miércoles 00:10 → servicio del martes (Combo Martes)');
    assert.strictEqual(dia(martes(20)), 2);
    assert.strictEqual(dia(miercoles(0, 30)), 3, 'a las 00:30 ya es el día nuevo');
});

test('los mensajes de cerrado dicen el horario nuevo, hasta las 12:30 AM', () => {
    assert.match(horario.mensajeCerrado(lunes(14)), /6:00 PM a 12:30 AM/);
    assert.match(horario.mensajeCerrado(jueves(14)), /6:00 PM a 12:30 AM/);
    assert.doesNotMatch(horario.mensajeCerrado(jueves(14)), /11:59/);
});

test('las 04:45 de la madrugada está cerrado', () => {
    assert.strictEqual(horario.estaAbierto(jueves(4, 45)), false);
});

// ── esDiaAbierto: solo el día, sin mirar la hora ────────────────────────────

test('esDiaAbierto: de martes a domingo sí; lunes no', () => {
    assert.strictEqual(horario.esDiaAbierto(martes(4)), true);
    assert.strictEqual(horario.esDiaAbierto(miercoles(4)), true);
    assert.strictEqual(horario.esDiaAbierto(jueves(4)), true);
    assert.strictEqual(horario.esDiaAbierto(domingo(4)), true);
    assert.strictEqual(horario.esDiaAbierto(lunes(4)), false);
});

// ── mensajeCerrado ─────────────────────────────────────────────────────────

test('mensajeCerrado nombra el día de descanso correcto', () => {
    assert.match(horario.mensajeCerrado(lunes(14)), /Hoy lunes \*descansamos\*/);
});

test('un miércoles antes de abrir no dice que hoy se descansa', () => {
    const texto = horario.mensajeCerrado(miercoles(14));
    assert.doesNotMatch(texto, /descansamos\*/);
    assert.doesNotMatch(texto, /mi[eé]rcoles/i);
    assert.match(texto, /de martes a domingo/);
});

test('mensajeCerrado ya no menciona el miércoles como descanso', () => {
    for (const d of [lunes(14), miercoles(14), jueves(2)]) {
        const texto = horario.mensajeCerrado(d);
        assert.doesNotMatch(texto, /lunes y mi[eé]rcoles/i);
        assert.match(texto, /martes a domingo/);
    }
});

// ── No depende del TZ del proceso ──────────────────────────────────────────

test('no depende del TZ del proceso', () => {
    const tzPrevio = process.env.TZ;
    try {
        process.env.TZ = 'UTC';
        assert.strictEqual(horario.estaAbierto(jueves(20)), true);
        assert.strictEqual(horario.estaAbierto(lunes(20)), false);
        process.env.TZ = 'Asia/Tokyo';
        assert.strictEqual(horario.estaAbierto(jueves(20)), true);
    } finally {
        if (tzPrevio === undefined) delete process.env.TZ;
        else process.env.TZ = tzPrevio;
    }
});

// ── Cierres puntuales ──────────────────────────────────────────────────────

test('un día de cierre especial está cerrado aunque sea día y hora hábil', () => {
    // 2026-04-01 es miércoles de por sí; usar uno que caiga en día hábil sería
    // más ilustrativo, pero basta con que la lista se respete.
    const [y, mo, d] = horario.DIAS_CERRADO_ESPECIAL[0].fecha.split('-').map(Number);
    assert.strictEqual(horario.estaAbierto(enCuliacan(y, mo - 1, d, 20)), false);
});

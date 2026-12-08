'use strict';
// 🧪 La cuenta la escribe el código: [CUENTA] → renglones, subtotal, envío,
// descuento y total; la ORDEN CONFIRMADA cobra lo mismo; el cambio lo saca el
// código. Con un catálogo falso: no necesita datos/.
//   node --test tests/cuenta_escrita.test.js

const test   = require('node:test');
const assert = require('node:assert');
const ce     = require('../src/bot/cuenta_escrita');

const CATALOGO = {
  'taco de asada':           { nombre: 'Taco de asada', precio: 49 },
  'quesadilla harina asada': { nombre: 'Quesadilla harina asada', precio: 85 },
  'agua jamaica litro':      { nombre: 'Agua Jamaica litro', precio: 32 },
  'agua':                    { nombre: 'Agua', precio: 0 },
  'extra guacamole':         { nombre: 'Extra guacamole', precio: 0 },
};
const buscar = (n) => CATALOGO[String(n).toLowerCase().trim()] || null;

const PEDIDO = [
  { qty: 2, name: 'Taco de asada' },
  { qty: 1, name: 'Quesadilla harina asada' },
  { qty: 1, name: 'Agua Jamaica litro' },
];
const NAVIDAD = { aplica: true, codigo: 'NAVIDAD15', porcentaje: 15, motivo: null };

test('tieneMarca reconoce [CUENTA] con espacios o minúsculas', () => {
  assert.ok(ce.tieneMarca('Ta-da!\n[CUENTA]'));
  assert.ok(ce.tieneMarca('[ cuenta ]'));
  assert.ok(!ce.tieneMarca('Subtotal: $100'));
  assert.ok(!ce.tieneMarca(null));
});

test('para recoger: un renglón por producto y el TOTAL, sin subtotal ni envío', () => {
  const r = ce.escribir('Ta-da! La cuenta suma:\n[CUENTA]', { items: PEDIDO, modalidad: 'recoger', envio: 0, buscar });
  assert.strictEqual(r.texto, [
    'Ta-da! La cuenta suma:',
    '2 × Taco de asada ($49 c/u) — $98',
    '1 × Quesadilla harina asada — $85',
    '1 × Agua Jamaica litro — $32',
    '💰 TOTAL: $215',
  ].join('\n'));
  assert.strictEqual(r.total, 215);
  assert.strictEqual(r.completa, true);
});

test('a domicilio: subtotal, envío y total, y la pregunta de pago queda abajo', () => {
  const r = ce.escribir('[CUENTA]\n¿Con cuánto vas a pagar?', { items: PEDIDO, modalidad: 'domicilio', envio: 25, buscar });
  assert.ok(r.texto.endsWith('Subtotal: $215\n🛵 Envío: $25\n💰 TOTAL: $240\n¿Con cuánto vas a pagar?'));
  assert.strictEqual(r.total, 240);
});

test('con descuento: Subtotal → Envío → Descuento → Total, el descuento solo sobre alimentos', () => {
  const r = ce.escribir('[CUENTA]', { items: PEDIDO, modalidad: 'domicilio', envio: 25, descuento: NAVIDAD, buscar });
  // 15 % de 215 = 32.25 → 32. Total = 215 - 32 + 25.
  assert.ok(r.texto.endsWith('Subtotal: $215\n🛵 Envío: $25\nDescuento NAVIDAD15 (-15% sobre alimentos): -$32\n💰 TOTAL: $208'));
  assert.strictEqual(r.descuento, 32);
});

test('para recoger con descuento sí lleva subtotal', () => {
  const r = ce.escribir('[CUENTA]', { items: PEDIDO, modalidad: 'recoger', envio: 0, descuento: NAVIDAD, buscar });
  assert.ok(r.texto.endsWith('Subtotal: $215\nDescuento NAVIDAD15 (-15% sobre alimentos): -$32\n💰 TOTAL: $183'));
});

test('un código que no aplica no descuenta y se reporta', () => {
  const r = ce.escribir('[CUENTA]', { items: PEDIDO, modalidad: 'recoger', envio: 0, buscar,
    descuento: { aplica: false, codigo: 'GRACIAS10', motivo: 'vencido' } });
  assert.strictEqual(r.total, 215);
  assert.ok(!r.texto.includes('Descuento'));
  assert.deepStrictEqual(r.descuentoRechazado, { codigo: 'GRACIAS10', motivo: 'vencido' });
});

test('un producto sin precio: renglones y "precio por confirmar", sin inventar total', () => {
  const r = ce.escribir('Ta-da! La cuenta suma:\n[CUENTA]',
    { items: [{ qty: 1, name: 'Agua' }, { qty: 2, name: 'Taco de asada' }], modalidad: 'recoger', envio: 0, buscar });
  assert.strictEqual(r.completa, false);
  assert.strictEqual(r.total, null);
  assert.ok(r.texto.includes('1 × Agua — precio por confirmar\n2 × Taco de asada ($49 c/u) — $98'), 'respeta el orden del pedido');
  assert.ok(!r.texto.includes('TOTAL'));
  assert.deepStrictEqual(r.sinPrecio.map(s => s.nombre), ['Agua']);
});

test('los extras en $0 salen "sin costo"', () => {
  const r = ce.escribir('[CUENTA]', { items: [{ qty: 1, name: 'Taco de asada' }, { qty: 1, name: 'Extra guacamole' }],
    modalidad: 'recoger', envio: 0, buscar });
  assert.ok(r.texto.includes('1 × Extra guacamole — sin costo'));
  assert.strictEqual(r.total, 49);
});

test('envío: el del código manda; sin él, el de la IA; sin ninguno, "por confirmar" y sin total', () => {
  const base = { items: PEDIDO, modalidad: 'domicilio', buscar };
  assert.strictEqual(ce.escribir('[CUENTA]', { ...base, envio: 30, envioIA: 20 }).total, 245);
  const deIA = ce.escribir('[CUENTA]', { ...base, envio: null, envioIA: 20 });
  assert.deepStrictEqual([deIA.total, deIA.envioDeLaIA], [235, true]);
  const nadie = ce.escribir('[CUENTA]', { ...base, envio: null, envioIA: null });
  assert.strictEqual(nadie.total, null);
  assert.ok(nadie.texto.includes('🛵 Envío: por confirmar'));
  assert.ok(!nadie.texto.includes('TOTAL'));
  // Envío gratis sabido (0) no es "no sé".
  assert.strictEqual(ce.escribir('[CUENTA]', { ...base, envio: 0 }).total, 215);
});

test('pedido adicional a domicilio: envío $0 con su leyenda', () => {
  const r = ce.escribir('[CUENTA]', { items: [{ qty: 1, name: 'Taco de asada' }], modalidad: 'domicilio', envio: 25, adicional: true, buscar });
  assert.ok(r.texto.includes('🛵 Envío: $0 (va con tu pedido anterior)\n💰 TOTAL: $49'));
});

test('la marca pegada a una frase queda en su propio renglón y una segunda marca se quita', () => {
  const r = ce.escribir('Ta-da! La cuenta suma: [CUENTA] ¿Algo más? [CUENTA]',
    { items: [{ qty: 1, name: 'Taco de asada' }], modalidad: 'recoger', envio: 0, buscar });
  assert.strictEqual(r.texto, 'Ta-da! La cuenta suma:\n1 × Taco de asada — $49\n💰 TOTAL: $49\n¿Algo más?');
});

test('la ORDEN CONFIRMADA del mismo mensaje cobra lo mismo que la cuenta, envío incluido', () => {
  const texto = 'Ta-da! La cuenta suma:\n[CUENTA]\n✅ --- ORDEN CONFIRMADA --- ✅\n🌮 PEDIDO:\n- 2 Taco de asada (asada, con todo)\n' +
    '🛵 ENVIO: 1.20 km (Costo: $15)\n💰 TOTAL: $199\n💳 PAGO: Efectivo';
  const r = ce.escribir(texto, { items: PEDIDO, modalidad: 'domicilio', envio: 25, buscar });
  assert.ok(r.texto.includes('(Costo: $25)'));
  assert.strictEqual(ce.totalDelTexto(r.texto), 240);
  assert.ok(!/TOTAL: \$199/.test(r.texto));
});

test('sin lista que cobrar: se quita la marca y se avisa', () => {
  const r = ce.escribir('Te paso la cuenta:\n[CUENTA]', { items: [], modalidad: 'recoger', envio: 0, buscar });
  assert.strictEqual(r.sinRenglones, true);
  assert.strictEqual(r.texto, 'Te paso la cuenta:');
});

test('ajustarPago: el cambio lo pone el código, también si la IA ya escribió uno', () => {
  const orden = (pago) => `✅ --- ORDEN CONFIRMADA --- ✅\n💰 TOTAL: $342\n💳 PAGO: Efectivo (${pago})`;
  assert.ok(ce.ajustarPago(orden('paga con $500'), 342).texto.endsWith('(paga con $500, cambio $158)'));
  assert.ok(ce.ajustarPago(orden('paga con $500, cambio $168'), 342).texto.endsWith('(paga con $500, cambio $158)'));
  assert.ok(ce.ajustarPago(orden('paga con 1,000'), 342).texto.endsWith('(paga con $1000, cambio $658)'));
  assert.ok(ce.ajustarPago(orden('paga con $342'), 342).texto.endsWith('(paga exacto)'));
});

test('ajustarPago: si no alcanza no toca nada y dice cuánto falta', () => {
  const t = '✅ --- ORDEN CONFIRMADA --- ✅\n💰 TOTAL: $540\n💳 PAGO: Efectivo (paga con $500)';
  const r = ce.ajustarPago(t, 540);
  assert.deepStrictEqual([r.texto, r.faltan, r.pagaCon], [t, 40, 500]);
});

test('ajustarPago: "paga exacto", otro método o sin ORDEN CONFIRMADA no se tocan', () => {
  const exacto = '✅ --- ORDEN CONFIRMADA --- ✅\n💳 PAGO: Efectivo (paga exacto)';
  assert.strictEqual(ce.ajustarPago(exacto, 200).texto, exacto);
  const transf = '✅ --- ORDEN CONFIRMADA --- ✅\n💳 PAGO: Transferencia';
  assert.strictEqual(ce.ajustarPago(transf, 200).texto, transf);
  const sinOrden = 'PAGO: Efectivo (paga con $500)';
  assert.strictEqual(ce.ajustarPago(sinOrden, 200).texto, sinOrden);
  assert.strictEqual(ce.ajustarPago(exacto, null).texto, exacto);
});

test('sinConfirmacion: si no alcanza se quita la ORDEN CONFIRMADA y se pregunta con la resta del código', () => {
  const t = 'Ta-da! La cuenta suma:\n1 × Combo — $540\n💰 TOTAL: $540\n✅ --- ORDEN CONFIRMADA --- ✅\n🌮 PEDIDO:\n- 1 Combo\n' +
    '💰 TOTAL: $540\n💳 PAGO: Efectivo (paga con $500)\n------------------------------------\n¡Listo! Comenzaremos a prepararlo.';
  const r = ce.sinConfirmacion(t, { pagaCon: 500, total: 540 });
  assert.ok(!r.includes('ORDEN CONFIRMADA'));
  assert.ok(!r.includes('¡Listo!'));
  assert.ok(r.startsWith('Ta-da! La cuenta suma:\n1 × Combo — $540\n💰 TOTAL: $540\n'));
  assert.ok(r.endsWith('Con $500 no alcanza: el total es $540, te faltan $40. ¿Con cuánto vas a pagar, para llevarte cambio? 💵'));
});

test('red de seguridad: sin poder escribir la cuenta no llega "[CUENTA]" ni un TOTAL vacío', () => {
  const t = 'Ta-da! La cuenta suma:\n[CUENTA]\n✅ --- ORDEN CONFIRMADA --- ✅\n💰 TOTAL: $\n💳 PAGO: Efectivo';
  const fuera = ce.llenarTotalVacio(ce.quitarMarca(t), null).texto;
  assert.ok(!ce.tieneMarca(fuera));
  assert.strictEqual(fuera, 'Ta-da! La cuenta suma:\n✅ --- ORDEN CONFIRMADA --- ✅\n💰 TOTAL: por confirmar\n💳 PAGO: Efectivo');
  assert.strictEqual(ce.quitarMarca('[CUENTA]\n\n\n¿Con cuánto vas a pagar?'), '¿Con cuánto vas a pagar?');
});

test('llenarTotalVacio: el TOTAL sin número de la confirmación toma el de la cuenta', () => {
  const orden = (t) => `Ta-da! La cuenta suma:\n2 × Taco de asada ($49 c/u) — $98\n💰 TOTAL: $98\n` +
    `✅ --- ORDEN CONFIRMADA --- ✅\n🌮 PEDIDO:\n- 2 Taco de Asada\n💰 TOTAL: ${t}\n💳 PAGO: Efectivo`;
  for (const vacio of ['$', '$[TOTAL]', '(lo pone el sistema)', '']) {
    const r = ce.llenarTotalVacio(orden(vacio), 98);
    assert.ok(r.lleno, JSON.stringify(vacio));
    assert.deepStrictEqual(r.texto.match(/💰[^\n]*/g), ['💰 TOTAL: $98', '💰 TOTAL: $98']);
  }
});

test('llenarTotalVacio: con número no toca nada; sin total sabido dice "por confirmar"; sin confirmación no hace nada', () => {
  const con = '✅ --- ORDEN CONFIRMADA --- ✅\n💰 TOTAL: $130\n💳 PAGO: Efectivo';
  assert.strictEqual(ce.llenarTotalVacio(con, 98).lleno, false);
  const sin = '✅ --- ORDEN CONFIRMADA --- ✅\n💰 TOTAL: $\n💳 PAGO: Efectivo';
  assert.strictEqual(ce.llenarTotalVacio(sin, null).texto, '✅ --- ORDEN CONFIRMADA --- ✅\n💰 TOTAL: por confirmar\n💳 PAGO: Efectivo');
  assert.strictEqual(ce.llenarTotalVacio('💰 TOTAL: $', 98).lleno, false);
});

test('ajustarPago juntos: en lo que se agrega, el cambio sale del total de los pedidos', () => {
  // Ticket anterior $175 en efectivo + lo nuevo $70 = $245 (ejemplo de <pedido_adicional>)
  const orden = (pago) => `✅ --- ORDEN CONFIRMADA --- ✅\n➕ ADICIONAL DEL TICKET #4851\n💰 TOTAL: $70\n💳 PAGO: Efectivo (${pago})`;
  const fin = '(paga con $300 por los pedidos, cambio $55)';
  assert.ok(ce.ajustarPago(orden('paga con $300 por los pedidos'), 245, { juntos: true }).texto.endsWith(fin));
  // La IA sacó el cambio de lo nuevo ($70): el código lo corrige
  assert.ok(ce.ajustarPago(orden('paga con $300 por los pedidos, cambio $230'), 245, { juntos: true }).texto.endsWith(fin));
  // Sin "por los pedidos" el código lo agrega, para que el repartidor sepa qué cubre
  assert.ok(ce.ajustarPago(orden('paga con $300'), 245, { juntos: true }).texto.endsWith(fin));
  assert.ok(ce.ajustarPago(orden('paga con $245 por los pedidos'), 245, { juntos: true }).texto.endsWith('(paga exacto)'));
  const r = ce.ajustarPago(orden('paga con $200 por los pedidos'), 245, { juntos: true });
  assert.strictEqual(r.faltan, 45);
  assert.strictEqual(r.texto, orden('paga con $200 por los pedidos'));
});

test('sinConfirmacion juntos: dice que es el total de los pedidos', () => {
  const t = '[cuenta]\n✅ --- ORDEN CONFIRMADA --- ✅\n💳 PAGO: Efectivo (paga con $200 por los pedidos)';
  assert.strictEqual(ce.sinConfirmacion(t, { pagaCon: 200, total: 245, juntos: true }),
    '[cuenta]\nCon $200 no alcanza: el total de tus pedidos es $245, te faltan $45. ¿Con cuánto vas a pagar, para llevarte cambio? 💵');
});

test('sinConfirmacion: respeta lo que va antes de un ===SEPARAR=== y lo que sigue', () => {
  const t = '¡Anotado!\n===SEPARAR===\n✅ --- ORDEN CONFIRMADA --- ✅\n💳 PAGO: Efectivo (paga con $100)\n===SEPARAR===\nGracias 🌮';
  assert.strictEqual(ce.sinConfirmacion(t, { pagaCon: 100, total: 130 }),
    '¡Anotado!\nCon $100 no alcanza: el total es $130, te faltan $30. ¿Con cuánto vas a pagar, para llevarte cambio? 💵\n===SEPARAR===\nGracias 🌮');
  assert.strictEqual(ce.sinConfirmacion('sin bloque', { pagaCon: 1, total: 2 }), 'sin bloque');
});

test('corregirFaltante: las frases reales del historial quedan igual cuando la resta está bien', () => {
  for (const f of [
    'Tu total es $231 pero mencionaste $200, faltan $31. ¿Con cuánto vas a pagar?',
    'Tu total es de $262 pero mencionaste $250, faltan $12. ¿Con cuánto vas a pagar?',
  ]) assert.deepStrictEqual(ce.corregirFaltante(f), { texto: f, corregido: false });
});

test('corregirFaltante: si la IA restó mal, el código pone la diferencia', () => {
  const r = ce.corregirFaltante('Tu total es $540 pero mencionaste $500, faltan $60. ¿Con cuánto vas a pagar?');
  assert.strictEqual(r.texto, 'Tu total es $540 pero mencionaste $500, faltan $40. ¿Con cuánto vas a pagar?');
  assert.deepStrictEqual([r.corregido, r.antes, r.despues], [true, 60, 40]);
  // Con la pregunta de pago nueva del prompt (7-dic-2026)
  assert.strictEqual(
    ce.corregirFaltante('Tu total es $540 pero mencionaste $500, faltan $30. ¿Con cuánto vas a pagar, para llevarte cambio? 💵').texto,
    'Tu total es $540 pero mencionaste $500, faltan $40. ¿Con cuánto vas a pagar, para llevarte cambio? 💵');
  assert.strictEqual(ce.corregirFaltante('Tu total sería de $1,024 y me dices $1,000, faltarían $4').texto,
    'Tu total sería de $1,024 y me dices $1,000, faltarían $24');
});

test('corregirFaltante: sin la frase o con un monto que sí alcanza no toca nada', () => {
  assert.strictEqual(ce.corregirFaltante('¡Listo! Comenzaremos a prepararlo.').corregido, false);
  assert.strictEqual(ce.corregirFaltante('Tu total es $200 y pagas con $500, faltan $0').corregido, false);
  assert.strictEqual(ce.corregirFaltante(null).texto, '');
});

test('la instrucción para la IA menciona la marca y el campo cuenta', () => {
  assert.ok(ce.INSTRUCCION.includes('[CUENTA]'));
  assert.ok(ce.INSTRUCCION.includes('"cuenta"'));
  assert.ok(ce.INSTRUCCION.includes('<cuenta_la_escribe_el_codigo>') && ce.INSTRUCCION.includes('</cuenta_la_escribe_el_codigo>'));
});

test('una cotización ("¿cuánto sería por…?") también va con [CUENTA]; el precio de un producto lo dice la IA', () => {
  assert.match(ce.INSTRUCCION, /cuánto\s+sale una combinación/);
  assert.match(ce.INSTRUCCION, /modalidad "recoger"/);
  assert.match(ce.INSTRUCCION, /precio de UN solo producto sí lo dices tú/);
  // La cuenta de una cotización para recoger: renglones y TOTAL, sin envío
  const r = ce.escribir('Serían:\n[CUENTA]', { items: PEDIDO, modalidad: 'recoger', envio: 0, buscar });
  assert.ok(r.completa);
  assert.ok(!/Env[íi]o/.test(r.texto));
  assert.match(r.texto, /^Serían:\n/);
});

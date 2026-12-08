// 🧪 PRUEBAS DE LA CUENTA (src/bot/cuenta.js)
//
// De aquí sale el número que el cliente paga. El 18-sep-2026 la IA dijo $449 en
// un pedido que sumaba $544 y el cliente pagó eso por transferencia — $95 de
// menos, con el ticket de Loyverse correcto y el mensaje equivocado.
//
// El caso de aquel pedido está abajo tal cual, con sus cinco renglones.
//
// Correr: node --test tests/cuenta.test.js

const test   = require('node:test');
const assert = require('node:assert');

const cuenta = require('../src/bot/cuenta');

// El pedido real del ticket 4708.
const PEDIDO_4708 = [
  { qty: 3, name: 'Quesadilla harina asada' },
  { qty: 3, name: 'Taco de asada' },
  { qty: 2, name: 'Taco de asada' },
  { qty: 1, name: 'Agua Jamaica litro' },
  { qty: 1, name: 'Agua cebada Litro' },
];

test('el pedido que se cobró mal ahora da el número correcto', () => {
  const c = cuenta.calcular(PEDIDO_4708, { envio: 20 });
  assert.strictEqual(c.subtotal, 544, 'el subtotal real era 544, no 449');
  assert.strictEqual(c.total, 564);
  assert.strictEqual(c.completa, true);
});

test('el mismo producto en dos renglones se suma, no se pisa', () => {
  // El pedido traía "3 Taco de asada" y "2 Taco de asada" por separado
  // (con todo y naturales). Si se colapsaran, faltarían $90.
  const c = cuenta.calcular(PEDIDO_4708, { envio: 0 });
  const tacos = c.renglones.filter(r => /taco de asada/i.test(r.nombre));
  assert.strictEqual(tacos.length, 2);
  assert.strictEqual(tacos.reduce((s, r) => s + r.importe, 0), 225);
});

test('corrige el mensaje que la IA iba a mandar', () => {
  const malo = 'Subtotal: $449\n🛵 Envío: $20\n💰 TOTAL: $469\n¿Con cuánto vas a pagar?';
  const c = cuenta.calcular(PEDIDO_4708, { envio: 20 });
  const r = cuenta.corregirMontos(malo, c);
  assert.strictEqual(r.corregido, true);
  assert.ok(r.texto.includes('Subtotal: $544'));
  assert.ok(r.texto.includes('TOTAL: $564'));
  // Lo que la IA escribe bien no se toca.
  assert.ok(r.texto.includes('¿Con cuánto vas a pagar?'));
  assert.ok(r.texto.includes('🛵 Envío: $20'), 'el envío no se recalcula aquí');
});

test('un mensaje con la cuenta correcta se deja intacto', () => {
  const bueno = 'Subtotal: $544\n🛵 Envío: $20\n💰 TOTAL: $564';
  const c = cuenta.calcular(PEDIDO_4708, { envio: 20 });
  const r = cuenta.corregirMontos(bueno, c);
  assert.strictEqual(r.texto, bueno);
});

test('el envío entra al total pero no se recalcula', () => {
  // El costo lo decide el DATO INTERNO (zona guardada o distancia del pin) y ya
  // viene calculado. Aquí sólo se suma.
  const a = cuenta.calcular(PEDIDO_4708, { envio: 0 });
  const b = cuenta.calcular(PEDIDO_4708, { envio: 35 });
  assert.strictEqual(a.total, 544);
  assert.strictEqual(b.total, 579);
  assert.strictEqual(a.subtotal, b.subtotal);
});

test('el descuento se resta del subtotal, no del envío', () => {
  const c = cuenta.calcular(PEDIDO_4708, { envio: 20, descuento: 54 });
  assert.strictEqual(c.total, 544 - 54 + 20);
});

test('un descuento absurdo no deja el pedido en negativo', () => {
  const c = cuenta.calcular(PEDIDO_4708, { envio: 20, descuento: 99999 });
  assert.strictEqual(c.total, 20, 'el envío se sigue cobrando, los productos quedan en 0');
  assert.ok(c.total >= 0);
});

test('un producto que no se puede tarificar NO produce un total inventado', () => {
  // Es la regla que manda: más vale avisar que mandar otro número equivocado.
  const c = cuenta.calcular([...PEDIDO_4708, { qty: 1, name: 'Producto que no existe xyz' }],
    { envio: 20 });
  assert.strictEqual(c.completa, false);
  assert.strictEqual(c.sinPrecio.length, 1);
  // Y con `completa:false`, corregirMontos no toca nada.
  const malo = 'Subtotal: $449\n💰 TOTAL: $469';
  assert.strictEqual(cuenta.corregirMontos(malo, c).texto, malo);
});

test('una lista vacía no se da por buena', () => {
  const c = cuenta.calcular([], { envio: 20 });
  assert.strictEqual(c.completa, false, 'sin renglones no hay cuenta que corregir');
  assert.strictEqual(c.subtotal, 0);
});

test('aguanta lo que la IA manda mal formado', () => {
  const c = cuenta.calcular([
    { qty: 0, name: 'Taco de asada' },          // cantidad 0 → cuenta como 1
    { qty: '2', name: 'Taco de asada' },        // cantidad como texto
    { qty: 1, name: '   ' },                    // nombre vacío → se ignora
    null,                                        // renglón nulo
  ], { envio: 0 });
  assert.strictEqual(c.subtotal, 45 + 90);
  assert.strictEqual(c.renglones.length, 2);
});

test('los montos con separador de miles se leen bien', () => {
  // La IA escribe "1,024" en pedidos grandes; sin esto se leería 1.
  const grande = [{ qty: 20, name: 'Quesadilla harina asada' }];
  const c = cuenta.calcular(grande, { envio: 20 });
  assert.strictEqual(c.subtotal, 1700);
  const r = cuenta.corregirMontos('Subtotal: $1,024\n💰 TOTAL: $1,044', c);
  assert.strictEqual(r.antes.subtotal, 1024);
  assert.ok(r.texto.includes('Subtotal: $1700'));
});

test('el nombre real del catálogo manda sobre el que escribió la IA', () => {
  // Si la IA lo escribe distinto, el renglón guarda cómo se pidió y cómo se
  // llama de verdad — el precio sale del catálogo.
  const c = cuenta.calcular([{ qty: 1, name: 'quesadilla harina asada' }], { envio: 0 });
  assert.strictEqual(c.renglones[0].precio, 85);
  assert.strictEqual(c.renglones[0].pedido, 'quesadilla harina asada');
});

// ─── EL ENVÍO TIENE TRES ESTADOS ─────────────────────────────────────────────
// El 19-sep-2026 salió esta cuenta: "Subtotal: $138 / 🛵 Envío: $15 / TOTAL: $138".
// El código no sabía el envío, lo tomó por 0, corrigió el total y dejó el
// renglón del envío intacto. Tres números que no cuadran entre sí.

const COMBOS_VICKY = [{ qty: 2, name: 'Combo Taquitos de asada' }];

test('envío gratis conocido: se reescriben los tres números, no sólo el total', () => {
  const c = cuenta.calcular(COMBOS_VICKY, { envio: 0 });
  const malo = 'Subtotal: $138\n🛵 Envío: $15\n💰 TOTAL: $153';
  const r = cuenta.corregirMontos(malo, c);
  assert.ok(r.texto.includes('🛵 Envío: $0'), 'el renglón del envío tiene que bajar a $0');
  assert.ok(r.texto.includes('💰 TOTAL: $138'));
  // La cuenta que ve el cliente cuadra: subtotal + envío = total.
  assert.strictEqual(r.despues.subtotal + r.despues.envio, r.despues.total);
});

test('envío NO sabido: se respeta el del mensaje y se suma al total', () => {
  // Sin pin, sin tarifa en el nombre y sin marca: el único dato del envío es lo
  // que escribió la IA. Darlo por gratis sería cobrar de menos.
  const c = cuenta.calcular(COMBOS_VICKY, { envio: null });
  assert.strictEqual(c.envioConocido, false);
  assert.strictEqual(c.total, null, 'sin envío sabido no hay total que ofrecer');
  const texto = 'Subtotal: $138\n🛵 Envío: $25\n💰 TOTAL: $163';
  const r = cuenta.corregirMontos(texto, c);
  assert.ok(r.texto.includes('🛵 Envío: $25'), 'no se toca un envío que el código no conoce');
  assert.strictEqual(r.total, 163);
  assert.strictEqual(r.texto, texto, 'la cuenta ya cuadraba: nada que corregir');
});

test('envío NO sabido: se corrige la suma sin regalar el envío', () => {
  const c = cuenta.calcular(COMBOS_VICKY, { envio: undefined });
  const r = cuenta.corregirMontos('Subtotal: $100\n🛵 Envío: $25\n💰 TOTAL: $125', c);
  assert.ok(r.texto.includes('Subtotal: $138'));
  assert.ok(r.texto.includes('🛵 Envío: $25'));
  assert.ok(r.texto.includes('💰 TOTAL: $163'), '138 + 25, el envío sigue cobrándose');
});

test('un envío sabido se mete al total aunque la IA lo haya olvidado', () => {
  const c = cuenta.calcular(COMBOS_VICKY, { envio: 30 });
  const r = cuenta.corregirMontos('Subtotal: $138\n🛵 Envío: $0\n💰 TOTAL: $138', c);
  assert.ok(r.texto.includes('🛵 Envío: $30'));
  assert.ok(r.texto.includes('💰 TOTAL: $168'));
});

test('el envío del bloque ORDEN CONFIRMADA también se corrige', () => {
  const c = cuenta.calcular(COMBOS_VICKY, { envio: 0 });
  const r = cuenta.corregirMontos('🛵 ENVIO: 1.20 km (Costo: $15)\n💰 TOTAL: $153', c);
  assert.ok(r.texto.includes('(Costo: $0)'), 'el ticket que va a Loyverse sale de aquí');
  assert.ok(r.texto.includes('💰 TOTAL: $138'));
});

test('la marca del nombre se lee como la escribe quien guarda el contacto', () => {
  const envio = require('../src/bot/envio');
  for (const n of ['Lupita 0 No Cobrar Domicilio', 'lupita no cobrarle el envio',
                   'Pepe Domicilio Gratis', 'Ana sin costo de envío']) {
    assert.strictEqual(envio.envioGratisPorNombre(n), true, n);
  }
  for (const n of ['Mario Pérez 20', 'usuario_ejemplo04', 'Lupita', '']) {
    assert.strictEqual(envio.envioGratisPorNombre(n), false, n);
  }
});

// ─── LA LISTA DEL CÓDIGO ES UNA COTA INFERIOR ────────────────────────────────
// 19-sep-2026, "Beto 10": el cliente agregó un agua de horchata en su último
// mensaje. La IA la cobró bien ($212 de subtotal), pero la lista estructurada de
// ese turno traía sólo los tres antojitos. El código sumó $180 y bajó el total
// de $222 a $190 — le quitó $32 al pedido. La confirmación posterior volvió a
// decir $222 y el ticket de Loyverse quedó bien, así que la pre-cuenta fue lo
// único equivocado.

const PEDIDO_NOE_SIN_AGUA = [
  { qty: 1, name: 'Planchada de asada' },
  { qty: 1, name: 'Taco de asada' },
  { qty: 1, name: 'Taco de tripa' },
];

test('una lista atrasada NO baja la cuenta', () => {
  const c = cuenta.calcular(PEDIDO_NOE_SIN_AGUA, { envio: 10 });
  const bueno = 'Subtotal: $212\n🛵 Envío: $10\n💰 TOTAL: $222';
  const r = cuenta.corregirMontos(bueno, c);
  assert.strictEqual(r.texto, bueno, 'el agua que el código no ve no se le quita al cliente');
  assert.strictEqual(r.listaAtrasada, true);
  assert.strictEqual(r.corregido, false);
});

test('con la lista atrasada el envío sabido sí se sigue aplicando', () => {
  // Lo de la lista no desarma la otra mitad: el envío no sale de los renglones.
  const c = cuenta.calcular(PEDIDO_NOE_SIN_AGUA, { envio: 0 });
  const r = cuenta.corregirMontos('Subtotal: $212\n🛵 Envío: $10\n💰 TOTAL: $222', c);
  assert.ok(r.texto.includes('Subtotal: $212'), 'el subtotal de la IA se respeta');
  assert.ok(r.texto.includes('🛵 Envío: $0'));
  assert.ok(r.texto.includes('💰 TOTAL: $212'));
});

test('la corrección hacia arriba sigue funcionando', () => {
  // El caso de Mario no se toca: ahí el código suma MÁS que la IA y manda.
  const c = cuenta.calcular(PEDIDO_4708, { envio: 20 });
  const r = cuenta.corregirMontos('Subtotal: $449\n🛵 Envío: $20\n💰 TOTAL: $469', c);
  assert.strictEqual(r.listaAtrasada, false);
  assert.ok(r.texto.includes('Subtotal: $544'));
  assert.ok(r.texto.includes('💰 TOTAL: $564'));
});

test('un total mal sumado se corrige aunque la lista vaya atrasada', () => {
  // Subtotal $212 bien, pero el total no cuadra: 212 + 10 = 222, no 200.
  const c = cuenta.calcular(PEDIDO_NOE_SIN_AGUA, { envio: 10 });
  const r = cuenta.corregirMontos('Subtotal: $212\n🛵 Envío: $10\n💰 TOTAL: $200', c);
  assert.ok(r.texto.includes('Subtotal: $212'));
  assert.ok(r.texto.includes('💰 TOTAL: $222'));
});

// ─── EL TICKET 4720: LA DISTANCIA NO ES EL PRECIO ────────────────────────────
// 19-sep-2026, "jose (Laura) 20". La pre-cuenta salió bien ($176 + $20 = $196),
// pero en la ORDEN CONFIRMADA la expresión del envío agarró "🛵 ENVIO: 1.07 km"
// y leyó el 1 de la DISTANCIA como si fuera el costo: total $177. El cliente
// pagaba con $200 y se le iban a devolver $23 en vez de $4.

const COMBOS_JOSE = [
  { qty: 1, name: 'Combo aniversario' },
  { qty: 1, name: 'Combo aniversario' },
];

const ORDEN_4720 = [
  '✅ --- ORDEN CONFIRMADA --- ✅',
  '🌮 PEDIDO:',
  '- 1 Combo aniversario (asada, Pellizcada y taco, sin picante, mucha cebollita)',
  '- 1 Combo aniversario (asada, Planchada y taco, sin picante, mucha cebollita)',
  '📍 ENTREGA: A domicilio (GPS recibido)',
  '🛵 ENVIO: 1.07 km (Costo: $20)',
  '💰 TOTAL: $196',
  '💳 PAGO: Efectivo (paga con $200)',
].join('\n');

test('la distancia del bloque ORDEN CONFIRMADA no se confunde con el costo', () => {
  const c = cuenta.calcular(COMBOS_JOSE, { envio: 20 });
  const r = cuenta.corregirMontos(ORDEN_4720, c);
  assert.strictEqual(r.antes.envio, 20, 'el envío son $20, no el 1 de "1.07 km"');
  assert.strictEqual(r.total, 196);
  assert.ok(r.texto.includes('💰 TOTAL: $196'));
  assert.ok(r.texto.includes('🛵 ENVIO: 1.07 km (Costo: $20)'), 'la distancia se queda como estaba');
});

test('sin saber el envío, el bloque tampoco se lee mal', () => {
  // Era el caso real: envío "no sabido" y el texto como única fuente.
  const c = cuenta.calcular(COMBOS_JOSE, { envio: null });
  const r = cuenta.corregirMontos(ORDEN_4720, c);
  assert.strictEqual(r.envioFinal, 20);
  assert.strictEqual(r.total, 196);
  assert.strictEqual(r.texto, ORDEN_4720, 'todo estaba bien: no se toca nada');
});

test('una distancia de dos cifras tampoco engaña', () => {
  const c = cuenta.calcular(COMBOS_JOSE, { envio: null });
  const r = cuenta.corregirMontos('🛵 ENVIO: 12.5 km (Costo: $40)\n💰 TOTAL: $216', c);
  assert.strictEqual(r.envioFinal, 40);
  assert.strictEqual(r.total, 216);
});

test('la pre-cuenta se sigue leyendo igual de bien', () => {
  const c = cuenta.calcular(COMBOS_JOSE, { envio: 20 });
  const r = cuenta.corregirMontos('Subtotal: $176\n🛵 Envío: $20\n💰 TOTAL: $196', c);
  assert.strictEqual(r.antes.envio, 20);
  assert.strictEqual(r.corregido, false);
});

test('un envío escrito sin el signo de pesos sigue contando', () => {
  const c = cuenta.calcular(COMBOS_JOSE, { envio: null });
  const r = cuenta.corregirMontos('Subtotal: $176\n🛵 Envío: 20\n💰 TOTAL: $180', c);
  assert.strictEqual(r.envioFinal, 20);
  assert.ok(r.texto.includes('💰 TOTAL: $196'));
});

// ─── LO QUE SALIÓ DE REVISAR EL FLUJO COMPLETO (20-sep-2026) ─────────────────
// Tres agujeros que no había tocado ningún caso real todavía, pero que están en
// el camino del dinero: el mensaje que la IA manda ES lo que el cliente paga
// (el recibo bonito de Loyverse nunca se le envía).

test('dos totales en el mismo mensaje se corrigen LOS DOS', () => {
  // Hay 15 mensajes así entre las conversaciones guardadas: la pre-cuenta y el
  // bloque ORDEN CONFIRMADA juntos. Corrigiendo sólo el primero, el cliente ve
  // dos totales distintos y Loyverse lee el de abajo.
  const c = cuenta.calcular(PEDIDO_4708, { envio: 20 });
  const doble = [
    'Subtotal: $449', '🛵 Envío: $20', '💰 TOTAL: $469', '',
    '✅ --- ORDEN CONFIRMADA --- ✅',
    '🛵 ENVIO: 0.20 km (Costo: $20)',
    '💰 TOTAL: $469',
  ].join('\n');
  const r = cuenta.corregirMontos(doble, c);
  assert.strictEqual((r.texto.match(/💰 TOTAL: \$564/g) || []).length, 2, 'los dos totales');
  assert.ok(!r.texto.includes('$469'), 'no queda ningún total viejo');
});

test('en el bloque ORDEN CONFIRMADA una lista atrasada tampoco baja el total', () => {
  // Ahí no hay renglón "Subtotal:", así que el subtotal de la IA se deduce de su
  // propio total. Sin eso, el agujero del caso Beto seguía abierto justo en el
  // mensaje que define lo que cobra el repartidor.
  const c = cuenta.calcular(PEDIDO_NOE_SIN_AGUA, { envio: 10 });   // el código ve $180
  const orden = [
    '✅ --- ORDEN CONFIRMADA --- ✅',
    '🛵 ENVIO: 0.80 km (Costo: $10)',
    '💰 TOTAL: $222',                 // la IA sí contó el agua: $212 + $10
  ].join('\n');
  const r = cuenta.corregirMontos(orden, c);
  assert.strictEqual(r.listaAtrasada, true);
  assert.strictEqual(r.total, 222, 'el total se queda en el de la IA');
  assert.strictEqual(r.corregido, false);
});

test('un código de descuento activo NO se pierde al recalcular', () => {
  // Hoy no hay ninguno activo, pero se activan editando datos/descuentos.txt y
  // el código no conoce los códigos. Sin leer el renglón, el total se
  // recalcularía sin descuento y el cliente pagaría de más.
  const c = cuenta.calcular(PEDIDO_4708, { envio: 20 });   // productos $544
  const conDescuento = [
    'Subtotal: $449',                                       // mal sumado a propósito
    '🛵 Envío: $20',
    'Descuento GRACIAS10 (-10% sobre alimentos): -$54',
    '💰 TOTAL: $415',
  ].join('\n');
  const r = cuenta.corregirMontos(conDescuento, c);
  assert.strictEqual(r.descuento, 54, 'el descuento se lee del mensaje');
  assert.ok(r.texto.includes('Subtotal: $544'));
  assert.ok(r.texto.includes('💰 TOTAL: $510'), '544 - 54 + 20');
  assert.ok(r.texto.includes('-$54'), 'el renglón del descuento no se toca');
});

test('el descuento sale del mensaje aunque el bloque no traiga subtotal', () => {
  const c = cuenta.calcular(PEDIDO_4708, { envio: 20 });
  const orden = '🛵 ENVIO: 0.5 km (Costo: $20)\nDescuento VERANO (-10% sobre alimentos): -$54\n💰 TOTAL: $510';
  const r = cuenta.corregirMontos(orden, c);
  assert.strictEqual(r.total, 510, '544 - 54 + 20: ya estaba bien');
  assert.strictEqual(r.corregido, false);
});

test('dos totales que no coinciden: manda el mayor, nunca el menor', () => {
  const c = cuenta.calcular(PEDIDO_NOE_SIN_AGUA, { envio: 10 });
  const r = cuenta.corregirMontos('💰 TOTAL: $222\n💰 TOTAL: $190', c);
  assert.strictEqual(r.antes.total, 222);
  assert.strictEqual(r.total, 222);
});

// ─── EL TICKET 4807: EL ENVÍO CONTADO DOS VECES ──────────────────────────────
// 3-oct-2026, "Beto 15". La pre-cuenta salió bien ($212 + $15 = $227), pero el
// bloque ORDEN CONFIRMADA dijo TOTAL $242. Como el bloque no trae subtotal, se
// deducía 242 - 15 = 227 y parecía una lista atrasada: se respetaba el $242.
// Loyverse y el repartidor quedaron en $227; el cliente leyó $242.

const PEDIDO_4807 = [
  { qty: 1, name: 'Planchada de asada' },
  { qty: 1, name: 'Taco de asada' },
  { qty: 1, name: 'Taco de tripa' },
  { qty: 1, name: 'Agua Jamaica litro' },
];

const ORDEN_4807 = [
  '✅ --- ORDEN CONFIRMADA --- ✅',
  '🌮 PEDIDO:',
  '- 1 Planchada de asada (asada, con todo)',
  '- 1 Taco de asada (asada, con todo)',
  '- 1 Taco de tripa (tripa, con todo)',
  '- 1 Agua Jamaica litro',
  '📍 ENTREGA: A domicilio (misma direccion de siempre)',
  '🛵 ENVIO: Tarifa de siempre (Costo: $15)',
  '💰 TOTAL: $242',
  '💳 PAGO: Efectivo (paga exacto)',
].join('\n');

test('ticket 4807: el envío sumado dos veces en la confirmación se quita', () => {
  const c = cuenta.calcular(PEDIDO_4807, { envio: 15 });
  assert.strictEqual(c.subtotal, 212, 'lo mismo que registró Loyverse en productos');
  const r = cuenta.corregirMontos(ORDEN_4807, c);
  assert.strictEqual(r.envioDuplicado, true);
  assert.strictEqual(r.listaAtrasada, false, 'no es un producto que falta');
  assert.strictEqual(r.total, 227);
  assert.ok(r.texto.includes('💰 TOTAL: $227'));
  assert.ok(r.texto.includes('(Costo: $15)'), 'el renglón del envío no cambia');
  assert.strictEqual(r.corregido, true, 'corregido → al admin le llega el aviso');
});

test('el envío doble se detecta aunque el código no sepa el envío (lo toma del bloque)', () => {
  const c = cuenta.calcular(PEDIDO_4807, { envio: null });
  const r = cuenta.corregirMontos(ORDEN_4807, c);
  assert.strictEqual(r.envioDuplicado, true);
  assert.strictEqual(r.total, 227);
});

test('la confirmación de 4807 bien sumada se deja intacta', () => {
  const c = cuenta.calcular(PEDIDO_4807, { envio: 15 });
  const bien = ORDEN_4807.replace('$242', '$227');
  const r = cuenta.corregirMontos(bien, c);
  assert.strictEqual(r.envioDuplicado, false);
  assert.strictEqual(r.corregido, false);
  assert.strictEqual(r.texto, bien);
});

test('si a la lista le falta algo que NO cuesta lo mismo que el envío, sigue mandando la IA', () => {
  // El caso Beto del 19-sep: faltaba un agua de $32 y el envío era $10.
  const c = cuenta.calcular(PEDIDO_NOE_SIN_AGUA, { envio: 10 });
  const r = cuenta.corregirMontos('🛵 ENVIO: 0.80 km (Costo: $10)\n💰 TOTAL: $222', c);
  assert.strictEqual(r.envioDuplicado, false);
  assert.strictEqual(r.listaAtrasada, true);
  assert.strictEqual(r.total, 222);
});

test('con envío gratis no hay envío que duplicar', () => {
  const c = cuenta.calcular(PEDIDO_4807, { envio: 0 });
  const r = cuenta.corregirMontos('🛵 ENVIO: Gratis (Costo: $0)\n💰 TOTAL: $212', c);
  assert.strictEqual(r.envioDuplicado, false);
  assert.strictEqual(r.total, 212);
});

test('en la pre-cuenta (con subtotal) el envío doble ya se corregía y se sigue corrigiendo', () => {
  const c = cuenta.calcular(PEDIDO_4807, { envio: 15 });
  const r = cuenta.corregirMontos('Subtotal: $212\n🛵 Envío: $15\n💰 TOTAL: $242', c);
  assert.strictEqual(r.envioDuplicado, false, 'aquí el subtotal viene escrito, no se deduce');
  assert.ok(r.texto.includes('💰 TOTAL: $227'));
});

// ─── LA LISTA DEL RECIBO (24-nov-2026, tickets 5042 y 5043) ──────────────────
// En la ORDEN CONFIRMADA la IA escribió $886 y $477; el ticket, armado con la
// misma lista, sumaba $876 y $476. Estas pruebas no leen el menú: la cuenta se
// arma a mano para que no dependan de los precios del día.

const cuentaDe = (subtotal, envio = null) => ({
  subtotal, envio, envioConocido: envio !== null, descuento: 0, completa: true,
});

// El ticket 5042, tal cual (para recoger).
const LISTA_5042 = [
  { qty: 5, name: 'combo del mes', mods: 'asada, con todo' },
  { qty: 1, name: 'Combo martes', mods: 'asada, con todo' },
  { qty: 1, name: 'Quesadilla harina asada', mods: 'asada, con todo' },
  { qty: 2, name: 'Taco de asada', mods: 'asada, con todo' },
  { qty: 1, name: 'CocaCola' },
];
const BLOQUE_5042 = `Ta-da! La cuenta suma: $886

✅ --- ORDEN CONFIRMADA --- ✅
🌮 PEDIDO:
- 5 combo del mes (asada, con todo)
- 1 Combo martes (asada, con todo)
- 1 Quesadilla harina asada (asada, con todo)
- 2 Taco de asada (asada, con todo)
- 1 CocaCola
📍 ENTREGA: Para recoger en local
💰 TOTAL: $886
💳 PAGO: Efectivo`;

const pedidoAdicional = require('../src/bot/pedido_adicional');

test('5042: el bloque confirmado con la lista del ticket se reconoce como del recibo', () => {
  assert.strictEqual(cuenta.esLaDelRecibo({
    texto: BLOQUE_5042, items: LISTA_5042, bloque: pedidoAdicional.itemsDelTexto(BLOQUE_5042),
  }), true);
});

test('5042: en la confirmación el total BAJA al del ticket ($886 → $876)', () => {
  const r = cuenta.corregirMontos(BLOQUE_5042, cuentaDe(876, 0), { delRecibo: true });
  assert.strictEqual(r.total, 876);
  assert.ok(r.texto.includes('💰 TOTAL: $876'));
  assert.strictEqual(r.bajoAlRecibo, true);
  assert.strictEqual(r.listaAtrasada, false);
});

test('5043: también un peso de más se corrige ($477 → $476)', () => {
  const texto = 'Ta-da! La cuenta suma: $477\n\n✅ --- ORDEN CONFIRMADA --- ✅\n🌮 PEDIDO:\n' +
    '- 1 combo del mes (asada, naturales)\n- 2 Taco de tripa (tripa, naturales)\n' +
    '- 3 Quesadilla harina asada (asada, naturales)\n📍 ENTREGA: Para recoger en local\n💰 TOTAL: $477\n💳 PAGO: Efectivo';
  const r = cuenta.corregirMontos(texto, cuentaDe(476, 0), { delRecibo: true });
  assert.ok(r.texto.includes('💰 TOTAL: $476'));
});

test('sin ser la lista del recibo se queda la cota inferior (como antes)', () => {
  const r = cuenta.corregirMontos(BLOQUE_5042, cuentaDe(876, 0));
  assert.strictEqual(r.total, 886);
  assert.strictEqual(r.listaAtrasada, true);
});

test('la pre-cuenta no es del recibo aunque las listas coincidan', () => {
  const pre = 'Subtotal: $219\n🛵 Envío: $15\n💰 TOTAL: $234\n¿Con cuánto vas a pagar?';
  assert.strictEqual(cuenta.esLaDelRecibo({ texto: pre, items: [{ qty: 1, name: 'x' }], bloque: [] }), false);
});

test('si el bloque trae un renglón que la lista no, la lista va atrasada y no manda', () => {
  const conAgua = BLOQUE_5042.replace('- 1 CocaCola', '- 1 CocaCola\n- 1 Agua Jamaica Litro');
  assert.strictEqual(cuenta.esLaDelRecibo({
    texto: conAgua, items: LISTA_5042, bloque: pedidoAdicional.itemsDelTexto(conAgua),
  }), false);
});

test('mismos renglones pero distinta cantidad: tampoco es del recibo', () => {
  const seis = BLOQUE_5042.replace('- 5 combo del mes', '- 6 combo del mes');
  assert.strictEqual(cuenta.esLaDelRecibo({
    texto: seis, items: LISTA_5042, bloque: pedidoAdicional.itemsDelTexto(seis),
  }), false);
});

test('del recibo con envío: el total es productos del ticket + envío', () => {
  const texto = '✅ --- ORDEN CONFIRMADA --- ✅\n🌮 PEDIDO:\n- 3 combo del mes (asada, con todo)\n' +
    '📍 ENTREGA: A domicilio (misma direccion de siempre)\n🛵 ENVIO: Tarifa de siempre (Costo: $20)\n💰 TOTAL: $357\n💳 PAGO: Efectivo';
  const r = cuenta.corregirMontos(texto, cuentaDe(327, 20), { delRecibo: true });
  assert.ok(r.texto.includes('💰 TOTAL: $347'));
});

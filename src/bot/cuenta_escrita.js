'use strict';
// ─── LA CUENTA LA ESCRIBE EL CÓDIGO ──────────────────────────────────────────
//
// cuenta.js corrige los números que escribe la IA, pero la IA seguía sumando
// y quedaban huecos (8-dic-2026): la cuenta para recoger ("Ta-da! La cuenta
// suma: $X") no se revisaba, el cambio y el descuento eran de la IA, el
// subtotal solo se podía subir, y una bebida mal nombrada dejaba toda la
// cuenta sin revisar. Sumar es justo donde se atoran todos los modelos que se
// han probado.
//
// Ahora la IA no escribe montos: pone [CUENTA] donde va la cuenta y manda en
// el campo `cuenta` la lista de lo que se cobra. Aquí se escribe un renglón por
// producto con su precio vigente, el envío que decidió el código, el descuento
// de datos/descuentos.txt (descuentos.js) y el total. La lista y el texto
// salen de la MISMA respuesta, así que la lista no puede ir atrasada (la
// lección del 19-sep-2026 en cuenta.js); y como el cliente ve cada renglón, si
// la IA se comió un producto se nota en el mensaje, no en el cobro.
//
// Si un producto no tiene precio, no se inventa un total: van los renglones,
// "precio por confirmar" y nada más, y quien llama avisa al admin.

const cuenta = require('./cuenta');

const RE_MARCA      = /\[\s*CUENTA\s*\]/i;
const RE_MARCA_G    = /\[\s*CUENTA\s*\]/gi;
const RE_TOTAL_G    = new RegExp(cuenta.RE_TOTAL.source, 'gi');
const RE_ENVIO_KM_G = new RegExp(cuenta.RE_ENVIO_KM.source, 'gi');
// "💳 PAGO: Efectivo (paga con $500)" — lo que va dentro del paréntesis.
const RE_PAGO_EFECTIVO = /(PAGO:\s*Efectivo\s*\()([^)]*)(\))/i;
// "paga con $500" y, si la IA ya lo puso, su ", cambio $158". En lo que se
// agrega a un pedido que se paga junto puede ir "paga con $300 por los pedidos".
const RE_PAGA_CON = /paga\s+con\s+\$?\s*([\d,]+)(?:\s+por\s+(?:los|tus|sus|ambos|todos\s+los)\s+pedidos|\s+por\s+todo)?(?:\s*,?\s*(?:y\s+)?(?:su\s+)?cambio\s*(?:de\s*)?:?\s*\$?\s*[\d,]+)?/i;

const numero = (s) => parseInt(String(s).replace(/,/g, ''), 10);

/** ¿El texto trae la marca donde va la cuenta? */
const tieneMarca = (texto) => RE_MARCA.test(String(texto || ''));

/** Quita la marca sin poner cuenta: si algo falló, "[CUENTA]" no debe llegarle al cliente. */
const RE_RENGLON_MARCA_G = new RegExp(`^[ \\t]*${RE_MARCA.source}[ \\t]*(?:\\n|$)`, 'gim');
const quitarMarca = (texto) => String(texto || '').replace(RE_RENGLON_MARCA_G, '').replace(RE_MARCA_G, '')
  .replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();

function renglon(r) {
  if (r.precio === 0)  return `${r.cantidad} × ${r.nombre} — sin costo`;
  if (r.cantidad > 1)  return `${r.cantidad} × ${r.nombre} ($${r.precio} c/u) — $${r.importe}`;
  return `1 × ${r.nombre} — $${r.importe}`;
}

/** La marca en su propio renglón, aunque la IA la haya escrito pegada a una frase. */
function ponerEnSuRenglon(texto, bloque) {
  const m = texto.match(RE_MARCA);
  const antes = texto.slice(0, m.index), despues = texto.slice(m.index + m[0].length);
  const sep1 = antes && !/\n\s*$/.test(antes) ? '\n' : '';
  const sep2 = despues && !/^\s*\n/.test(despues) ? '\n' : '';
  // Una segunda marca (la IA la repitió) no lleva otra cuenta: se quita.
  return (antes.replace(/[ \t]+$/, '') + sep1 + bloque + sep2 + despues.replace(/^[ \t]+/, ''))
    .replace(RE_MARCA_G, '').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n');
}

/**
 * Reemplaza [CUENTA] por la cuenta escrita por el código.
 *
 * @param {string} texto lo que escribió la IA
 * @param {object} ctx
 * @param {Array}  ctx.items       lo que se cobra (campo `cuenta.items`, u `orden.items` al confirmar)
 * @param {'domicilio'|'recoger'} ctx.modalidad
 * @param {number|null} ctx.envio  el que decidió el código; null = no lo sabe
 * @param {number|null} [ctx.envioIA]  el `cuenta.costo_envio` de la IA: solo cuenta si el código no lo sabe
 * @param {object|null} [ctx.descuento] lo que devolvió descuentos.evaluar
 * @param {boolean} [ctx.adicional] lo que se agrega a un pedido confirmado: el envío va con el anterior
 * @param {function} [ctx.buscar]  buscador de productos (para las pruebas)
 */
function escribir(texto, ctx = {}) {
  const domicilio = ctx.modalidad === 'domicilio';
  const sabido = (v) => v !== null && v !== undefined && Number.isFinite(Number(v));
  let envio = 0, envioDeLaIA = false;
  if (domicilio) {
    if (ctx.adicional) envio = 0;
    else if (sabido(ctx.envio)) envio = Math.max(0, Number(ctx.envio));
    else if (sabido(ctx.envioIA)) { envio = Math.max(0, Number(ctx.envioIA)); envioDeLaIA = true; }
    else envio = null;
  }
  const desc = ctx.descuento && ctx.descuento.aplica ? ctx.descuento : null;
  const c = cuenta.calcular(ctx.items, { envio, descuentoPct: desc ? desc.porcentaje : 0, buscar: ctx.buscar });

  const lineas = [
    ...c.renglones.map(r => ({ i: r.i, t: renglon(r) })),
    ...c.sinPrecio.map(s => ({ i: s.i, t: `${s.cantidad} × ${s.nombre} — precio por confirmar` })),
  ].sort((a, b) => a.i - b.i).map(x => x.t);

  const conTotal = c.completa && envio !== null;
  if (c.completa) {
    if (domicilio || desc) lineas.push(`Subtotal: $${c.subtotal}`);
    if (domicilio) {
      lineas.push(envio === null ? '🛵 Envío: por confirmar'
        : ctx.adicional ? '🛵 Envío: $0 (va con tu pedido anterior)' : `🛵 Envío: $${envio}`);
    }
    if (desc && c.descuento > 0) lineas.push(`Descuento ${desc.codigo} (-${desc.porcentaje}% sobre alimentos): -$${c.descuento}`);
    if (conTotal) lineas.push(`💰 TOTAL: $${c.total}`);
  }

  let fuera = lineas.length ? ponerEnSuRenglon(texto, lineas.join('\n')) : texto.replace(RE_MARCA_G, '').trim();

  // La ORDEN CONFIRMADA del mismo mensaje cobra lo mismo que esta cuenta.
  if (conTotal && /ORDEN CONFIRMADA/i.test(fuera)) {
    // Con función, no con "$1…": un monto en el texto de reemplazo se leería como grupo.
    fuera = fuera.replace(RE_TOTAL_G, (_, a) => `${a}${c.total}`);
    if (domicilio) fuera = fuera.replace(RE_ENVIO_KM_G, (_, a, b, z) => `${a}${envio}${z}`);
  }

  return {
    texto: fuera,
    completa: conTotal,
    subtotal: c.subtotal,
    envio,
    envioDeLaIA,
    descuento: c.descuento,
    total: conTotal ? c.total : null,
    sinPrecio: c.sinPrecio,
    sinRenglones: !c.renglones.length && !c.sinPrecio.length,
    descuentoRechazado: ctx.descuento && !ctx.descuento.aplica && ctx.descuento.motivo !== 'sin_codigo'
      ? { codigo: ctx.descuento.codigo, motivo: ctx.descuento.motivo } : null,
  };
}

/** El TOTAL más alto del mensaje (como cuenta.js: ante dos, el pedido vale más). */
function totalDelTexto(texto) {
  const todos = [...String(texto || '').matchAll(RE_TOTAL_G)].map(m => numero(m[2]));
  return todos.length ? Math.max(...todos) : null;
}

// "💰 TOTAL:" sin ningún número en el renglón ("$", "$[TOTAL]", "(lo pone el
// sistema)"): así lo deja la IA en la ORDEN CONFIRMADA cuando la cuenta va en
// el mismo mensaje y todavía no conoce el total.
const RE_TOTAL_VACIO_G = /(💰[ \t]*TOTAL:?)[^\n\d]*$/gim;

/**
 * Llena el TOTAL sin monto de una ORDEN CONFIRMADA. Sin total sabido queda
 * "por confirmar": un "$" suelto o un "[TOTAL]" no deben llegarle al cliente.
 * Un renglón que ya trae número no se toca (de eso se encargan las cuentas).
 */
function llenarTotalVacio(texto, total) {
  const t = String(texto || '');
  if (!/ORDEN CONFIRMADA/i.test(t)) return { texto: t, lleno: false };
  const monto = Number.isFinite(total) ? `$${total}` : 'por confirmar';
  const fuera = t.replace(RE_TOTAL_VACIO_G, (_, a) => `${a} ${monto}`);
  return { texto: fuera, lleno: fuera !== t };
}

/**
 * El cambio de "PAGO: Efectivo (paga con $X)" lo saca el código.
 * Con lo mismo que el total queda "paga exacto". Si paga con MENOS no se toca
 * nada: se devuelve `faltan` para que quien llama avise.
 * `juntos`: lo que se agrega a un pedido que el repartidor cobra junto en
 * efectivo. Entonces `total` es el de todos los pedidos y el renglón dice
 * "paga con $X por los pedidos, cambio $C".
 */
function ajustarPago(texto, total, { juntos = false } = {}) {
  const igual = { texto, pagaCon: null, cambio: null, faltan: null };
  if (!Number.isFinite(total) || !/ORDEN CONFIRMADA/i.test(String(texto || ''))) return igual;
  const m = texto.match(RE_PAGO_EFECTIVO);
  const pc = m && m[2].match(RE_PAGA_CON);
  if (!pc) return igual;   // "paga exacto", o no dijo con cuánto
  const pagaCon = numero(pc[1]);
  if (pagaCon < total) return { ...igual, pagaCon, faltan: total - pagaCon };
  const nuevo = pagaCon === total ? 'paga exacto'
    : `paga con $${pagaCon}${juntos ? ' por los pedidos' : ''}, cambio $${pagaCon - total}`;
  const dentro = m[2].replace(RE_PAGA_CON, () => nuevo);
  return { texto: texto.replace(RE_PAGO_EFECTIVO, (_, a, b, z) => `${a}${dentro}${z}`),
    pagaCon, cambio: pagaCon - total, faltan: null };
}

/**
 * Quita la ORDEN CONFIRMADA cuando con lo que paga no alcanza, y pregunta otra vez.
 *
 * Pasa cuando el cliente dijo de entrada con cuánto paga ("llevo 500"): la IA
 * manda la cuenta y la confirmación juntas, y como el total ya no lo saca ella,
 * no puede saber si alcanza. Sin esto el pedido se registraba y se cocinaba.
 * Se corta del renglón de la confirmación hasta el siguiente ===SEPARAR=== (o
 * el final): el bloque va siempre al final de su mensaje.
 */
function sinConfirmacion(texto, { pagaCon, total, juntos = false }) {
  const t = String(texto || '');
  const i = t.search(/[^\n]*ORDEN CONFIRMADA/i);
  if (i < 0) return t;
  const j = t.indexOf('===SEPARAR===', i);
  const antes = t.slice(0, i).replace(/(?:\s*===SEPARAR===)?\s*$/, '');
  const despues = j < 0 ? '' : t.slice(j);
  const pregunta = `Con $${pagaCon} no alcanza: el total${juntos ? ' de tus pedidos' : ''} es $${total}, ` +
    `te faltan $${total - pagaCon}. ¿Con cuánto vas a pagar, para llevarte cambio? 💵`;
  return `${antes}${antes ? '\n' : ''}${pregunta}${despues ? '\n' + despues : ''}`;
}

// "Tu total es $231 pero mencionaste $200, faltan $31": así contesta la IA
// cuando el cliente ofrece menos que el total que ya vio. Detectarlo lo hace
// bien (comparar dos números); la resta se revisa aquí con los dos montos de
// la misma frase.
const RE_FALTANTE = /(total\s+(?:es|era|seria|sería)\s+(?:de\s+)?\$\s*)([\d,]+)([^\n]*?\$\s*)([\d,]+)([^\n]*?falta(?:n|rían|rian)?\s+\$\s*)([\d,]+)/i;

/** Corrige el "faltan $X" con el total y el monto de la misma frase. */
function corregirFaltante(texto) {
  const t = String(texto || '');
  const m = t.match(RE_FALTANTE);
  if (!m) return { texto: t, corregido: false };
  const total = numero(m[2]), ofrece = numero(m[4]), dice = numero(m[6]);
  if (!(total > ofrece) || dice === total - ofrece) return { texto: t, corregido: false };
  const fuera = t.replace(RE_FALTANTE, (_, a, b, c, d, e) => `${a}${b}${c}${d}${e}${total - ofrece}`);
  return { texto: fuera, corregido: true, antes: dice, despues: total - ofrece };
}

// Va al final de las instrucciones del sistema (index.js) y manda sobre las
// secciones de datos/instrucciones.txt que todavía le piden sumar.
const INSTRUCCION = `
<cuenta_la_escribe_el_codigo>
  ESTA REGLA MANDA sobre cualquier otra parte de estas instrucciones que te pida sumar o
  calcular un subtotal, un total, un descuento o un cambio.

  Tú NO escribes los montos de la cuenta. Donde va la cuenta escribe, en su propio renglón,
  la marca [CUENTA], y llena el campo "cuenta" del JSON. El sistema cambia [CUENTA] por un
  renglón por producto con su precio, el subtotal, el envío, el descuento y el total.
  [CUENTA] es la única marca permitida en "texto" además de ===SEPARAR===.

  CUÁNDO: en cada mensaje donde antes presentabas la cuenta (Subtotal / Envío / TOTAL, o
  "Ta-da! La cuenta suma"), también en la cuenta de un PEDIDO ADICIONAL (solo lo nuevo).
  También cuando el cliente pregunta cuánto sale una combinación de productos ("¿cuánto
  sería por 3 tacos y 2 aguas?"): contesta con [CUENTA] y esos productos en "cuenta". Si
  todavía no dijo si es para recoger o a domicilio, pon modalidad "recoger": el envío se
  agrega cuando lo sepas. El precio de UN solo producto sí lo dices tú, con PRECIOS VIGENTES.
  {Cliente: "¿cuánto sería por 3 tacos de asada y 2 aguas de jamaica?" → Serían:\\n[CUENTA]:positivo}
  {Cliente: "¿cuánto sería por 3 tacos de asada y 2 aguas de jamaica?" → Serían $211 — sumaste tú:negativo}
  {Cliente: "¿cuánto cuesta la torta?" → La torta de asada está en $99 🌮:positivo}

  CAMPO "cuenta" (null en los demás mensajes):
  - items: TODOS los productos que se cobran en esta cuenta, con el nombre exacto del menú
    CSV y el tamaño en las bebidas ("Agua Jamaica litro"), igual que en "orden".
  - modalidad: "domicilio" o "recoger".
  - codigo_descuento: el código que escribió el cliente, tal cual; null si no dio ninguno.
    No digas que ya quedó aplicado: si es válido, la cuenta lo muestra.
  - costo_envio: el costo de envío del DATO INTERNO; null si no te dio uno.

  Para recoger escribe "Ta-da! La cuenta suma:" y en el renglón siguiente [CUENTA].
  A domicilio escribe [CUENTA] y abajo la pregunta de pago que toque.
  {Ta-da! La cuenta suma:\\n[CUENTA]:positivo}
  {¡Anotada la bebida! 🥤\\n===SEPARAR===\\n[CUENTA]\\n¿Cómo vas a pagar? (efectivo, CoDi, transferencia, tarjeta o link de pago) Si es en efectivo, dime con cuánto para llevarte cambio 💵:positivo}
  {Subtotal: $178\\n🛵 Envío: $20\\n💰 TOTAL: $198 — escribiste los montos:negativo}
  {Ta-da! La cuenta suma: $180 — escribiste el total:negativo}

  En la ORDEN CONFIRMADA copia el TOTAL de la última cuenta que viste en el historial; el
  sistema lo revisa contra el ticket. Si la cuenta va en este mismo mensaje todavía no lo
  ves: escribe "💰 TOTAL: $" sin número y el sistema lo llena.
  En "PAGO: Efectivo (paga con $X)" pon solo con cuánto paga: el cambio lo pone el sistema.
  Si paga con lo mismo que el total, "paga exacto".
  Si la cuenta ya está en el historial y con lo que paga no alcanza su TOTAL, NO emitas la
  ORDEN CONFIRMADA: dile cuánto falta y pregúntale otra vez con cuánto va a pagar. Si la
  cuenta va en este mismo mensaje, confirma igual: el sistema revisa si alcanza y, si no,
  quita la confirmación y se lo pregunta.
</cuenta_la_escribe_el_codigo>
`;

module.exports = { tieneMarca, quitarMarca, escribir, totalDelTexto, llenarTotalVacio, ajustarPago, sinConfirmacion, corregirFaltante, INSTRUCCION };

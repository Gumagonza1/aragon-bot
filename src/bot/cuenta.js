'use strict';
// ─── LA CUENTA LA SACA EL CÓDIGO, NO LA IA ───────────────────────────────────
//
// El 18-sep-2026 el bot le dijo a un cliente $449 de subtotal en un pedido de
// cinco renglones que de verdad sumaba $544. El ticket de Loyverse quedó bien
// —ahí los renglones se arman uno por uno contra el catálogo— pero el cliente
// pagó por transferencia lo que decía el mensaje. $95 de menos.
//
// Los precios estaban bien. Lo que falló fue la SUMA, y una suma no se le pide
// a un modelo de lenguaje: se calcula. Aquí se tarifa la lista de renglones que
// la IA ya devuelve estructurada, con el mismo buscador de productos que usa el
// registro en Loyverse — el que sí dio los $544.
//
// EL ENVÍO TIENE TRES ESTADOS, NO DOS. Es la lección del 19-sep-2026: se mandó
// una cuenta que decía "Subtotal: $138 / 🛵 Envío: $15 / 💰 TOTAL: $138", tres
// números que no cuadran entre sí. El código había puesto el envío en 0 porque
// no lo sabía, corrigió el total y dejó intacto el renglón del envío. Un envío
// que no se conoce NO es un envío gratis: si el código no lo sabe, el número
// que manda es el que escribió la IA y el renglón no se toca; si lo sabe, manda
// el código y entonces se reescriben los tres números juntos, para que la
// cuenta siempre cuadre a la vista del cliente.
//
// LA LISTA DEL CÓDIGO ES UNA COTA INFERIOR, NO LA VERDAD. Es la lección del
// 19-sep-2026: un cliente agregó un agua de litro en su último mensaje y la IA
// la cobró bien ($212), pero la lista estructurada de ese turno todavía no la
// traía. El código tarificó tres renglones en vez de cuatro y BAJÓ la cuenta
// $32. La lista puede ir atrasada, pero no inventa productos: entonces sólo
// prueba que el pedido vale AL MENOS eso. Por eso el subtotal se corrige sólo
// HACIA ARRIBA — si el código suma menos que la IA, el que manda es el de la
// IA. El envío es distinto: no sale de la lista, y ahí el código manda en las
// dos direcciones cuando lo sabe.
//
// EXCEPCIÓN: LA LISTA DEL RECIBO. Es la lección del 24-nov-2026 (tickets 5042
// y 5043). En la ORDEN CONFIRMADA la IA escribió $886 y $477; el código sumó
// $876 y $476 y, por la cota inferior, dejó pasar los de la IA. Pero el ticket
// de Loyverse se arma con ESA MISMA lista, así que el cliente leyó un total y
// en caja se le cobraba otro; uno se puso a preguntar el precio de cada cosa.
// Cuando la lista tarifada es la del recibo —bloque ORDEN CONFIRMADA con los
// mismos renglones y piezas que la lista— no puede ir atrasada: manda el código
// hacia arriba y hacia abajo (ver esLaDelRecibo). En la pre-cuenta sigue la cota.
//
// REGLA QUE MANDA: si un renglón no se puede tarificar, esto NO inventa un
// total. Devuelve `completa: false` y quien llama decide; más vale escalar a un
// humano que mandar otro número equivocado.

const { buscarProducto } = require('../integraciones/loyverse');
const descuentos = require('./descuentos');

// Los extras del catálogo en $0 ("Extra guacamole", "Extra Cebollita"…) van sin
// costo: así lo dice el prompt ("confírmalo como incluido sin costo") y así los
// cobra el ticket. El "Extra" a secas no: ese es de precio abierto, como "Agua".
const EXTRA_SIN_COSTO = /^extra\s+\S/i;

/**
 * Tarifa los renglones de un pedido.
 *
 * @param {Array<{qty:number, name:string, mods?:string}>} items  lo que devuelve la IA
 * @param {object} [op]
 * @param {number|null} [op.envio]    costo de envío ya decidido (ver bot/envio.js).
 *                                    `null`/`undefined` = el código NO lo sabe;
 *                                    `0` = se sabe que es gratis. No es lo mismo.
 * @param {number} [op.descuento=0]   monto a restar, ya calculado
 * @param {number} [op.descuentoPct]  porcentaje sobre los alimentos (ver descuentos.js);
 *                                    si viene, manda sobre `descuento`
 * @param {function} [op.buscar]      buscador de productos (para las pruebas)
 * @returns {{subtotal:number, envio:number|null, envioConocido:boolean,
 *            descuento:number, total:number|null, totalCon:function,
 *            renglones:Array, sinPrecio:Array, completa:boolean}}
 *          Cada renglón y cada sinPrecio lleva `i`, su lugar en `items`.
 */
function calcular(items, op = {}) {
  const envioConocido = op.envio !== null && op.envio !== undefined
    && Number.isFinite(Number(op.envio));
  const envio  = envioConocido ? Math.max(0, Number(op.envio)) : null;
  const buscar = typeof op.buscar === 'function' ? op.buscar : buscarProducto;

  const renglones = [];
  const sinPrecio = [];

  (Array.isArray(items) ? items : []).forEach((it, i) => {
    const cantidad = Math.max(1, parseInt(it?.qty, 10) || 1);
    const nombre   = String(it?.name || '').trim();
    if (!nombre) return;

    // Con las instrucciones: "Planchada (asada, con todo)" es Planchada de asada.
    const prod = buscar(nombre, it?.mods);
    const sinCosto = !!prod && prod.precio === 0 && EXTRA_SIN_COSTO.test(prod.nombre);
    // Fuera de los extras, precio 0 es "se cotiza aparte" en el catálogo, no
    // gratis: tampoco se puede tarificar solo.
    if (!prod || !(prod.precio > 0 || sinCosto)) { sinPrecio.push({ i, cantidad, nombre }); return; }

    renglones.push({
      i,
      cantidad,
      nombre: prod.nombre,
      pedido: nombre,
      precio: prod.precio,
      importe: cantidad * prod.precio,
    });
  });

  const subtotal = renglones.reduce((s, r) => s + r.importe, 0);
  const descuento = op.descuentoPct !== undefined && op.descuentoPct !== null
    ? descuentos.monto(subtotal, op.descuentoPct)
    : Math.max(0, Number(op.descuento) || 0);
  // El descuento no puede dejar el pedido en negativo aunque venga mal.
  const productos = Math.max(0, subtotal - Math.min(descuento, subtotal));
  const totalCon = (costoEnvio) => productos + Math.max(0, Number(costoEnvio) || 0);
  // Igual que totalCon, pero sobre un subtotal que puede no ser el de esta lista:
  // cuando la lista va atrasada, el subtotal bueno es el que escribió la IA.
  const totalDe = (sub, costoEnvio) => Math.max(0, Math.max(0, Number(sub) || 0)
    - Math.min(descuento, Math.max(0, Number(sub) || 0))) + Math.max(0, Number(costoEnvio) || 0);

  return {
    subtotal, envio, envioConocido, descuento,
    total: envioConocido ? totalCon(envio) : null,
    totalCon, totalDe, renglones, sinPrecio,
    completa: sinPrecio.length === 0 && renglones.length > 0,
  };
}

// Las tres líneas de dinero que la IA escribe. Se capturan con el signo y los
// separadores de miles opcionales, porque a veces escribe "1,024".
const RE_SUBTOTAL = /(Subtotal:?\s*\$?)([\d,]+)/i;
// El del bloque ORDEN CONFIRMADA: "🛵 ENVIO: 1.20 km (Costo: $20)". Se lee
// PRIMERO porque es el más específico: los dos renglones empiezan igual.
// Se lee IGUAL que el ticket (loyverse.detectarDomicilio): cualquier "Costo:
// $N". Hasta el 8-dic-2026 se exigía "🛵 ENVIO: … (Costo:" y en 49 de 596
// confirmaciones guardadas la IA escribió otra forma ("🛵 ENVIO: Costo: $15",
// "ENVÍO", otro emoji, "Tarifa de siempre (Costo: $15)"): el ticket cobraba un
// envío que la cuenta no veía y no podía corregir. El tercer grupo va vacío
// para conservar la forma de antes ($1 monto $3).
const RE_ENVIO_KM = /(Costo:\s*\$?)(\d[\d,]*)()/i;
// El de la pre-cuenta: "🛵 Envío: $20". El candado del final es por el ticket
// 4720 del 19-sep-2026: sin él esta misma expresión leía "🛵 ENVIO: 1.07 km" y
// se traía el 1 de la DISTANCIA como si fuera el costo. El total salió $177 en
// vez de $196 y el cliente iba a pagar $19 de menos. El guion es por "🛵 ENVÍO:
// 0-1 km": se leía el 0 del rango. Sin el 🛵 vale con los dos puntos, como lo
// lee el ticket ("😟 Envío: $30").
const RE_ENVIO    = /((?:🛵\s*Env[íi]o:?|Env[íi]o:)\s*\$?)(\d[\d,]*)(?![\d.,\-–]*\s*km)/i;
const RE_TOTAL    = /(💰\s*TOTAL:?\s*\$?)([\d,]+)/i;
// "Descuento GRACIAS10 (-10% sobre alimentos): -$54". El código NO conoce los
// códigos —viven en datos/descuentos.txt y los aplica la IA— así que este
// renglón se lee y se resta, pero nunca se reescribe. Sin esto, el día que se
// active un código el total se recalcularía sin él y el cliente pagaría de más.
const RE_DESCUENTO = /(Descuento[^\n:]*:\s*-?\s*\$?)([\d,]+)/i;

// Un mismo mensaje puede traer la pre-cuenta Y el bloque ORDEN CONFIRMADA, con
// DOS renglones de total. Hay 15 así entre las conversaciones guardadas. Sin la
// bandera global sólo se arreglaba el primero y el cliente veía dos totales
// distintos — y el que Loyverse lee es el segundo.
const global = (re) => new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
const RE_SUBTOTAL_G = global(RE_SUBTOTAL);
const RE_ENVIO_G    = global(RE_ENVIO);
const RE_ENVIO_KM_G = global(RE_ENVIO_KM);
const RE_TOTAL_G    = global(RE_TOTAL);

const leer = (texto, re) => {
  const m = texto.match(re);
  return m ? parseInt(m[2].replace(/,/g, ''), 10) : null;
};

/** El costo de envío escrito en el mensaje: primero el del bloque, luego el de la pre-cuenta. */
const leerEnvio = (texto) => leer(texto, RE_ENVIO_KM) ?? leer(texto, RE_ENVIO);

/**
 * El mayor de todos los montos de ese renglón en el mensaje.
 *
 * Cuando hay dos totales y no coinciden, quedarse con el más chico sería bajar
 * la cuenta por una inconsistencia de la IA. Ante la duda, el pedido vale más.
 */
const mayor = (texto, reGlobal) => {
  const todos = [...texto.matchAll(reGlobal)].map(m => parseInt(m[2].replace(/,/g, ''), 10));
  return todos.length ? Math.max(...todos) : null;
};

/**
 * Corrige los montos de un mensaje ya redactado por la IA.
 *
 * No reescribe el mensaje: sólo sustituye los números. Así se conserva el tono
 * y el orden de lo que la IA escribió, que es lo que hace bien, y se le quita
 * lo que hace mal.
 *
 * El envío sólo se reescribe cuando el código lo sabe. Cuando no lo sabe, el
 * número del mensaje es la única evidencia que hay y se respeta — incluso para
 * sumarlo al total: dar por gratis un envío que nadie calculó es cobrar de
 * menos, que es justo el error que esto viene a evitar.
 *
 * @param {object}  [op]
 * @param {boolean} [op.delRecibo=false] la lista de `cuenta` es con la que se
 *                  arma el ticket (ver esLaDelRecibo): el subtotal también baja.
 * @returns {{texto:string, corregido:boolean, antes:object, despues:object}}
 */
function corregirMontos(texto, cuenta, { delRecibo = false } = {}) {
  if (!texto || !cuenta || !cuenta.completa) {
    return { texto, corregido: false, antes: {}, despues: {} };
  }

  const antes = {
    subtotal:  mayor(texto, RE_SUBTOTAL_G),
    envio:     leerEnvio(texto),
    descuento: leer(texto, RE_DESCUENTO),
    total:     mayor(texto, RE_TOTAL_G),
  };

  const envioFinal = cuenta.envioConocido ? cuenta.envio : (antes.envio ?? 0);
  // El descuento de la IA manda: los códigos viven en datos/descuentos.txt y el
  // código no los conoce. Si no escribió ninguno, vale el que le pasaron.
  const descuento = antes.descuento ?? cuenta.descuento;

  // Cuánto valen los productos SEGÚN LA IA. El bloque ORDEN CONFIRMADA no lleva
  // renglón de "Subtotal:", así que ahí se deduce de su propio total — sin esto,
  // una lista atrasada bajaba la cuenta en silencio justo en el mensaje que
  // define lo que paga el cliente.
  const subtotalIA = antes.subtotal ?? (antes.total !== null
    ? antes.total - (antes.envio ?? envioFinal) + descuento
    : null);

  // EL ENVÍO CONTADO DOS VECES (ticket 4807, 3-oct-2026, "Beto 15"). La
  // pre-cuenta decía $212 + $15 = $227 y el bloque ORDEN CONFIRMADA salió con
  // TOTAL $242: la IA sumó el envío encima de un total que ya lo traía. Como el
  // bloque no lleva subtotal, de ahí se deducía 242 - 15 = 227, y eso parecía
  // "una lista atrasada" (al código le faltarían $15 de productos): se respetaba
  // el total de la IA. Loyverse y el repartidor quedaron en $227; el cliente leyó
  // $242. Si lo que el código no ve es EXACTAMENTE un envío, no es un producto
  // que falta: es el envío otra vez.
  const envioDuplicado = antes.subtotal === null && subtotalIA !== null
    && envioFinal > 0 && subtotalIA - cuenta.subtotal === envioFinal;

  // El subtotal nunca baja: la lista del código puede ir incompleta y eso se
  // vería como un pedido más barato, no como un pedido distinto. Salvo que sea
  // la lista del recibo: esa es justo lo que se va a cobrar.
  const subtotalFinal = (envioDuplicado || delRecibo) ? cuenta.subtotal : Math.max(cuenta.subtotal, subtotalIA ?? 0);
  const listaAtrasada = !envioDuplicado && !delRecibo && subtotalIA !== null && cuenta.subtotal < subtotalIA;
  const bajoAlRecibo = delRecibo && !envioDuplicado && subtotalIA !== null && cuenta.subtotal < subtotalIA;

  const total = Math.max(0, subtotalFinal - Math.min(descuento, subtotalFinal)) + envioFinal;

  let fuera = texto;
  if (antes.subtotal !== null) fuera = fuera.replace(RE_SUBTOTAL_G, `$1${subtotalFinal}`);
  if (cuenta.envioConocido) {
    fuera = fuera.replace(RE_ENVIO_G,    `$1${envioFinal}`);
    fuera = fuera.replace(RE_ENVIO_KM_G, `$1${envioFinal}$3`);
  }
  if (antes.total !== null) fuera = fuera.replace(RE_TOTAL_G, `$1${total}`);

  const despues = {
    subtotal:  mayor(fuera, RE_SUBTOTAL_G),
    envio:     leerEnvio(fuera),
    descuento: leer(fuera, RE_DESCUENTO),
    total:     mayor(fuera, RE_TOTAL_G),
  };

  return {
    texto: fuera, corregido: fuera !== texto, antes, despues,
    subtotalIA, subtotalFinal, envioFinal, descuento, total, listaAtrasada, envioDuplicado, bajoAlRecibo,
  };
}

const piezas = (lista) => lista.reduce((s, it) => s + Math.max(1, parseInt(it?.qty, 10) || 1), 0);

/**
 * ¿La lista que se tarifó es con la que se arma el ticket de Loyverse?
 *
 * Solo en la ORDEN CONFIRMADA, y solo si el bloque que lee el cliente trae los
 * mismos renglones y las mismas piezas que la lista: si el bloque trae algo que
 * la lista no, la lista sí va atrasada y se respeta la cota inferior.
 *
 * @param {object} p
 * @param {string} p.texto   el mensaje que se va a mandar
 * @param {Array}  p.items   la lista tarifada (la estructurada de la IA)
 * @param {Array}  p.bloque  los renglones del bloque (pedido_adicional.itemsDelTexto)
 */
function esLaDelRecibo({ texto, items, bloque } = {}) {
  if (!/ORDEN CONFIRMADA/i.test(String(texto || ''))) return false;
  if (!Array.isArray(items) || !Array.isArray(bloque) || !items.length) return false;
  return items.length === bloque.length && piezas(items) === piezas(bloque);
}

module.exports = {
  calcular, corregirMontos, leerEnvio, esLaDelRecibo,
  RE_SUBTOTAL, RE_ENVIO, RE_TOTAL, RE_ENVIO_KM, RE_DESCUENTO,
};

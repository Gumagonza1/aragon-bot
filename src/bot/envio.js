'use strict';
// ─── TARIFARIO DE ENVÍO POR DISTANCIA ────────────────────────────────────────
//
// Única fuente de verdad del costo de domicilio. La tabla también está escrita
// en datos/instrucciones.txt para que la IA sepa explicarla al cliente, y los
// artículos que la cobran viven en datos/loyverse_config.json — pero el monto
// que se COBRA sale siempre de aquí: si el texto y el código difieren, manda
// el código.
//
// Por qué existe este archivo: la escalera de precios estaba copiada dentro de
// index.js (flujo de llamada) y descrita en instrucciones.txt, y la IA decidía
// el monto leyendo el texto. Un cliente con zona guardada en el nombre mandó su
// pin a 3.15 km y se le cobró $15 en vez de $30, porque el DATO INTERNO le
// ordenaba usar el monto del nombre mientras el bloque de GPS le ordenaba usar
// la distancia. Con el costo ya calculado en Node, la IA ya no elige.
//
// Tarifa vigente desde el 18-sep-2026 (+$5 sobre la anterior de $15–$35).
// Desde el 27-nov-2026 los km son de RUTA, no de línea recta (ver
// distancia_envio.js), y se agregó la zona 6 (5–6 km, $50) para no dejar fuera
// a los que antes caían en la orilla: 4.6 km en recta pueden ser 5.5 de ruta.
// La zona es el identificador estable, no el precio: el precio cambia y el
// artículo de Loyverse se sigue eligiendo por zona. Los clientes con tarifa
// heredada en el nombre del contacto conservan su monto — ver PRECIOS_HEREDADOS.

// hasta = límite superior de la zona en km, inclusive.
const ZONAS = [
  { zona: 1, hasta: 1, costo: 20, etiqueta: '0-1 km' },
  { zona: 2, hasta: 2, costo: 25, etiqueta: '1-2 km' },
  { zona: 3, hasta: 3, costo: 30, etiqueta: '2-3 km' },
  { zona: 4, hasta: 4, costo: 35, etiqueta: '3-4 km' },
  { zona: 5, hasta: 5, costo: 40, etiqueta: '4-5 km' },
  { zona: 6, hasta: 6, costo: 50, etiqueta: '5-6 km' },
];

const KM_MAX_COBERTURA = ZONAS[ZONAS.length - 1].hasta;

// Tarifa anterior guardada en el nombre del contacto → zona a la que correspondía.
// Los frecuentes conservan su precio, pero el ticket debe ir al artículo de SU
// zona, no al que hoy cuesta ese monto: hoy "$25" es zona 2 y antes era zona 3.
const PRECIOS_HEREDADOS = { 15: 1, 20: 2, 25: 3, 30: 4, 35: 5 };

// Montos que se aceptan como tarifa heredada en el nombre de un contacto. Es una
// lista CERRADA de la tarifa vieja, no de la vigente: el $10 ya no corresponde a
// ninguna zona (era una tarifa especial) y por eso no está en PRECIOS_HEREDADOS,
// pero se sigue reconociendo para no perder el cobro de quien lo tenga guardado.
// ⚠️ Guardar un contacto NUEVO con número aquí lo cobra a la tarifa VIEJA.
const TARIFAS_HEREDADAS = [10, 15, 20, 25, 30, 35];

/**
 * Zona que corresponde a una distancia.
 * @param {number|string} km distancia al negocio
 * @returns {{zona:number, costo:number, etiqueta:string}|null} null si está
 *          fuera de cobertura o la distancia es inválida.
 */
function zonaPorDistancia(km) {
  const d = typeof km === 'number' ? km : parseFloat(km);
  // NaN e Infinity entran aquí: fuera de cobertura es la respuesta segura, porque
  // devolver la zona 1 cobraría de menos una entrega que ni siquiera cubrimos.
  if (!Number.isFinite(d) || d < 0) return null;
  return ZONAS.find(z => d <= z.hasta) || null;
}

/**
 * Costo de envío que corresponde a una distancia.
 * @returns {number|null} el costo en pesos, o null si está fuera de cobertura.
 */
function costoPorDistancia(km) {
  const z = zonaPorDistancia(km);
  return z ? z.costo : null;
}

/** Zona a la que pertenece un monto: primero la tarifa vigente, luego la heredada. */
function zonaPorCosto(costo, { heredado = false } = {}) {
  const n = parseInt(costo, 10);
  if (!Number.isFinite(n)) return null;
  if (heredado) {
    const z = PRECIOS_HEREDADOS[n];
    return z ? ZONAS.find(x => x.zona === z) : null;
  }
  return ZONAS.find(z => z.costo === n) || null;
}

// Marca de "a este cliente no le cobres el domicilio" escrita en el nombre del
// contacto, igual que la tarifa heredada. Es una decisión del dueño, no una
// promoción: vale siempre, esté o no activa la promo del día, y sin importar la
// distancia. El 19-sep-2026 un contacto guardado como "Lupita 0 No Cobrar
// Domicilio" recibió una cuenta que le cobraba $15 de envío porque esto sólo lo
// leía la IA en el nombre, y la IA lo pasó por alto.
const ENVIO_GRATIS_EN_NOMBRE = [
  /no\s*(le\s*)?cobrar(le)?\s*(el\s*)?(domicilio|env[ii\u00ed]o)/i,
  /(domicilio|env[ii\u00ed]o)\s*gratis/i,
  /sin\s*(costo\s*de\s*)?(domicilio|env[ii\u00ed]o)/i,
];

/**
 * ¿El nombre del contacto dice que a este cliente no se le cobra el domicilio?
 * @param {string} nombre nombre guardado del contacto
 * @returns {boolean}
 */
function envioGratisPorNombre(nombre) {
  const n = String(nombre || '');
  return ENVIO_GRATIS_EN_NOMBRE.some(re => re.test(n));
}

/** La tabla en texto, para inyectarla en el prompt sin volver a escribirla a mano. */
function tablaTexto() {
  return ZONAS.map(z => `${z.etiqueta} = $${z.costo}`).join(', ')
    + `, más de ${KM_MAX_COBERTURA} km = NO CUBRIMOS`;
}

module.exports = {
  ZONAS, KM_MAX_COBERTURA, PRECIOS_HEREDADOS, TARIFAS_HEREDADAS,
  ENVIO_GRATIS_EN_NOMBRE,
  zonaPorDistancia, costoPorDistancia, zonaPorCosto, tablaTexto,
  envioGratisPorNombre,
};

'use strict';

/**
 * estado_pedido.js
 * Mantiene un JSON de estado por conversación, independiente del historial de texto.
 * Se actualiza parseando la respuesta del bot con regex (sin cambiar el formato de Gemini).
 * Se inyecta antes del historial como FUENTE DE VERDAD para evitar que Gemini "olvide"
 * datos cuando el historial se trunca.
 *
 * Uso:
 *   const estadoPedido = require('./estado_pedido');
 *
 *   // Inyectar al inicio del prompt (antes del historial):
 *   const bloque = estadoPedido.inyectar(memKey);
 *
 *   // Después de obtener respuesta de Gemini:
 *   estadoPedido.actualizar(memKey, textoRespuesta);
 *
 *   // Si se detectó GPS este turno:
 *   estadoPedido.setGPS(memKey, lat, lon, dist_km);
 *
 *   // Al iniciar nueva conversación / reset:
 *   estadoPedido.reset(memKey);
 */

const _estados = new Map();

/** Estado vacío inicial */
function estadoVacio() {
  return {
    productos:    [],       // [{ nombre, cantidad, carne, modificadores }]
    modalidad:    null,     // 'domicilio' | 'recoger'
    gps:          null,     // 'lat,lon'
    distancia_km: null,
    costo_envio:  0,
    total:        null,
    pago: {
      metodo: null,         // 'efectivo' | 'transferencia' | 'tarjeta' | 'link de pago'
      monto:  null
    },
    confirmada: false       // true después de ORDEN CONFIRMADA
  };
}

/**
 * Actualiza el estado parseando el texto de respuesta del bot con regex.
 * Solo sobreescribe campos cuando los detecta — no borra lo que ya estaba.
 */
function extraerDeLaRespuesta(textoBot, estadoAnterior) {
  const e = JSON.parse(JSON.stringify(estadoAnterior));

  // Modalidad
  if (/para recoger en local/i.test(textoBot))        e.modalidad = 'recoger';
  else if (/a domicilio/i.test(textoBot))             e.modalidad = 'domicilio';

  // Método de pago (desde bloque ORDEN CONFIRMADA o pregunta de pago)
  const mPago = textoBot.match(/💳\s*PAGO:\s*(efectivo|transferencia|tarjeta|link de pago)/i);
  if (mPago) e.pago.metodo = mPago[1].toLowerCase();

  // Costo de envío
  const mEnvio = textoBot.match(/Costo:\s*\$(\d+)/i);
  if (mEnvio) e.costo_envio = parseInt(mEnvio[1], 10);

  // Total
  const mTotal = textoBot.match(/💰\s*TOTAL:\s*\$(\d+)/i);
  if (mTotal) e.total = parseInt(mTotal[1], 10);

  // Productos desde bloque ORDEN CONFIRMADA (líneas "- N Nombre (carne, mod)")
  if (textoBot.includes('ORDEN CONFIRMADA')) {
    const productos = [];
    const lineas = textoBot.split('\n');
    let enPedido = false;
    for (const linea of lineas) {
      if (linea.includes('🌮 PEDIDO:')) { enPedido = true; continue; }
      if (enPedido && linea.startsWith('- ')) {
        const mProd = linea.match(/^-\s+(\d+)\s+(.+?)(?:\s*\((.+)\))?$/);
        if (mProd) {
          const partes = (mProd[3] || '').split(',').map(s => s.trim());
          productos.push({
            nombre:       mProd[2].trim(),
            cantidad:     parseInt(mProd[1], 10),
            carne:        partes[0] || null,
            modificadores: partes.slice(1)
          });
        }
      }
      if (enPedido && (linea.startsWith('📍') || linea.startsWith('🛵') || linea.startsWith('💰'))) {
        enPedido = false;
      }
    }
    if (productos.length > 0) e.productos = productos;
  }

  return e;
}

// ── API pública ────────────────────────────────────────────────────────────────

function get(memKey) {
  return _estados.get(memKey) || estadoVacio();
}

/** Parsea la respuesta del bot y actualiza el estado en memoria. */
function actualizar(memKey, textoBot) {
  if (!textoBot) return;
  const actual = get(memKey);
  const nuevo  = extraerDeLaRespuesta(textoBot, actual);
  _estados.set(memKey, nuevo);
}

/** Merge directo desde JSON estructurado de Gemini — sin regex. */
function actualizarDesdeJSON(memKey, delta) {
  if (!delta) return;
  const e = get(memKey);

  if (Array.isArray(delta.productos) && delta.productos.length > 0) {
    e.productos = delta.productos.map(p => ({
      nombre:       p.nombre,
      cantidad:     p.cantidad || 1,
      carne:        p.carne || null,
      modificadores: p.modificadores ? p.modificadores.split(',').map(s => s.trim()) : []
    }));
  }
  if (delta.modalidad)        e.modalidad   = delta.modalidad;
  if (delta.pago_metodo)      e.pago.metodo = delta.pago_metodo;
  if (delta.total != null)    e.total       = delta.total;
  if (delta.costo_envio != null) e.costo_envio = delta.costo_envio;

  _estados.set(memKey, e);
}

/** Guarda coordenadas GPS detectadas en este turno. */
function setGPS(memKey, lat, lon, dist_km) {
  const e = get(memKey);
  e.gps          = `${lat},${lon}`;
  e.distancia_km = dist_km;
  _estados.set(memKey, e);
}

/** Sobreescribe la lista de productos (útil si se detectan desde el historial). */
function setProductos(memKey, productos) {
  const e = get(memKey);
  e.productos = productos;
  _estados.set(memKey, e);
}

/** Elimina el estado de memoria (nueva conversación o reset). */
function reset(memKey) {
  _estados.delete(memKey);
}

/**
 * Genera el bloque de texto a inyectar en el prompt.
 * Retorna '' si el estado no tiene datos útiles aún (primer mensaje).
 */
function inyectar(memKey) {
  const e = get(memKey);
  const tieneInfo = e.productos.length > 0 || e.modalidad || e.gps || e.pago.metodo;
  if (!tieneInfo) return '';

  return (
    '\n--- ESTADO DEL PEDIDO EN CURSO (FUENTE DE VERDAD — no contradecir) ---\n' +
    JSON.stringify(e, null, 2) +
    '\n--- FIN ESTADO ---\n'
  );
}

/**
 * Marca la orden como confirmada. Los productos, el total y el pago se vacían:
 * ya están en su ticket, y si el cliente agrega algo es un ticket aparte
 * (pedido_adicional.js). Dejarlos aquí haría que la cuenta de lo nuevo los
 * sumara otra vez. La modalidad y el GPS se quedan: lo nuevo va igual.
 */
function setConfirmada(memKey) {
  const e = get(memKey);
  e.confirmada = true;
  e.productos  = [];
  e.total      = null;
  e.pago       = { metodo: null, monto: null };
  _estados.set(memKey, e);
}

module.exports = { get, actualizar, actualizarDesdeJSON, setGPS, setProductos, reset, inyectar, setConfirmada };

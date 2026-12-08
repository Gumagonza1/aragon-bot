/**
 * utilidades/resumen_ventas.js
 * Venta neta, pedidos y productos de un rango de recibos de Loyverse.
 *
 * Loyverse no borra ventas: un reembolso es otro recibo, con
 * receipt_type 'REFUND' y el importe EN POSITIVO, igual que una venta. Sumar
 * total_money de todo lo que regresa /receipts, como se hacía, contaba cada
 * reembolso como otra venta: una venta de $45 devuelta el mismo día salía en
 * el cierre como $90, y no como $0.
 *
 *   • Venta neta = ventas − reembolsos. El reembolso cuenta el día en que se
 *     hace, igual que en los reportes de Loyverse: devolver hoy una venta de
 *     ayer baja el neto de hoy.
 *   • Los recibos cancelados (cancelled_at) no cuentan para nada.
 *   • Pedidos: las ventas del rango que no se devolvieron completas.
 *   • Productos: lo vendido menos lo devuelto.
 */

// Tolerancia para comparar pesos con centavos que vienen como flotantes.
const CENTAVO = 0.005;

const esReembolso = r => r.receipt_type === 'REFUND' || Boolean(r.refund_for);
const importe     = r => Math.abs(Number(r.total_money) || 0);
const redondear   = n => Math.round(n * 100) / 100;

function resumir(recibos) {
  const vigentes   = (recibos || []).filter(r => !r.cancelled_at);
  const ventas     = vigentes.filter(r => !esReembolso(r));
  const reembolsos = vigentes.filter(esReembolso);

  const bruto       = ventas.reduce((s, r) => s + importe(r), 0);
  const reembolsado = reembolsos.reduce((s, r) => s + importe(r), 0);

  // Cuánto se devolvió de cada venta, para saber si se devolvió completa.
  const devuelto = new Map();
  for (const r of reembolsos) {
    const original = String(r.refund_for ?? '');
    devuelto.set(original, (devuelto.get(original) || 0) + importe(r));
  }
  const pedidos = ventas.filter(r => {
    const d = devuelto.get(String(r.receipt_number));
    return d === undefined || d < importe(r) - CENTAVO;
  }).length;

  const conteo = {};
  const sumar = (r, signo) => (r.line_items || []).forEach(li => {
    const n = li.item_name || '?';
    conteo[n] = (conteo[n] || 0) + signo * Math.abs(Number(li.quantity) || 1);
  });
  ventas.forEach(r => sumar(r, 1));
  reembolsos.forEach(r => sumar(r, -1));
  const netos = Object.entries(conteo).filter(([, c]) => c > 0);
  const top = netos.sort((a, b) => b[1] - a[1]).slice(0, 5);

  return {
    total: redondear(bruto - reembolsado),   // venta neta
    bruto: redondear(bruto),
    reembolsado: redondear(reembolsado),
    reembolsos: reembolsos.length,
    pedidos,
    top,
    vendidos: new Set(netos.map(([n]) => n)),
  };
}

module.exports = { resumir };

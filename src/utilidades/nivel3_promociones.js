/**
 * utilidades/nivel3_promociones.js
 * Diseño de la promoción de retención por cliente + generación del PDF.
 *
 * Lo consume nivel3_retencion.js. Aquí no hay lógica de negocio de a quién
 * perseguir (eso vive en nivel3_retencion.js) — solo: dado un cliente, ¿qué
 * promoción?, y cómo se ve el reporte.
 *
 * Cadena para diseñar la promo, igual que el bot de pedidos:
 *   modelo principal (GEMINI_MODEL, 45s) → modelo estable
 *   (GEMINI_MODEL_FALLBACK_503, 25s) → promo por reglas (determinista).
 */

'use strict';

const fs   = require('fs');
const path = require('path');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const { thinkingConfigPara } = require('./config_gemini');

const RUTA_PDF = path.join(__dirname, '../../datos', 'reporte_retencion.pdf');
const TZ       = 'America/Hermosillo';

const TIMEOUT_GEMINI_MS          = 45_000; // una llamada colgada no debe congelar la corrida
const TIMEOUT_GEMINI_FALLBACK_MS = 25_000; // el reintento con el modelo estable va más corto
const DESCUENTO_MAX_PCT          = 20;
// Los tokens de pensamiento cuentan contra este tope; un 2.5 ya no se puede
// apagar (thinkingBudget se dio de baja) y con 1200 podía truncar el JSON.
const MAX_TOKENS_PROMO           = 4096;

// gemini-2.5-flash se da de baja el 1-dic-2026; los mismos que el chat del bot.
const MODELO_PRINCIPAL = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
const MODELO_FALLBACK  = process.env.GEMINI_MODEL_FALLBACK_503 || process.env.GEMINI_MODEL_FALLBACK || 'gemini-4-hydrogen';

const TIPOS_PROMO = ['envio_gratis', 'descuento_10', 'descuento_15', 'descuento_20', 'bebida_regalo'];

function ahoraLocal() {
  return new Date(new Date().toLocaleString('en-US', { timeZone: TZ }));
}

// Elegir una promo no necesita razonamiento. Acotar el "thinking" baja la
// latencia de ~12s a ~1.5s. Solo Gemini 3 en adelante acepta `thinkingLevel`; un
// 2.5 no recibe nada, porque `thinkingBudget` se dio de baja (ver config_gemini.js).
function sinRazonar(modelo) {
  return thinkingConfigPara(modelo);
}

// ─── Promoción por reglas (respaldo si Gemini falla o no está) ───────────────
function promoPorReglas(cliente) {
  const favorito   = (cliente.top_productos || [])[0]?.[0];
  const menciona   = favorito ? ` Aprovéchalo con tu ${favorito} 🌮` : '';
  const domicilio  = cliente.domicilio >= cliente.recoger;
  const ticketAlto = cliente.ticket_promedio >= 350;

  let tipo, valor, texto;
  if (cliente.estado === 'perdido' && ticketAlto) {
    tipo = 'descuento_20'; valor = 20;
    texto = `¡Te extrañamos en Tacos Aragón! 💫 20% de descuento en tu próximo pedido para que vuelvas.${menciona}`;
  } else if (cliente.estado === 'perdido' && domicilio) {
    tipo = 'envio_gratis'; valor = 0;
    texto = `¡Hace rato que no te vemos! 🌮 Envío GRATIS en tu próximo pedido a domicilio.${menciona}`;
  } else if (cliente.estado === 'perdido') {
    tipo = 'descuento_15'; valor = 15;
    texto = `¡Te extrañamos! 🔥 15% de descuento en tu próximo pedido en Tacos Aragón.${menciona}`;
  } else if (cliente.pedidos >= 4) {
    tipo = 'bebida_regalo'; valor = 0;
    texto = `¡Gracias por ser cliente frecuente! 💫 Tu próxima agua de litro va por la casa.${menciona}`;
  } else if (domicilio) {
    tipo = 'envio_gratis'; valor = 0;
    texto = `¿Se te antojan unos tacos? 🌮 Envío GRATIS en tu próximo pedido esta semana.${menciona}`;
  } else {
    tipo = 'descuento_10'; valor = 10;
    texto = `¿Se te antojan? 🔥 10% de descuento en tu próximo pedido en Tacos Aragón.${menciona}`;
  }
  return {
    tipo,
    descripcion: `${tipo} (regla: ${cliente.estado}, ticket $${Math.round(cliente.ticket_promedio)})`,
    valor_porcentaje: valor,
    mensaje_wa: texto.slice(0, 200),
    razon: 'Promoción por reglas (Gemini no disponible).',
  };
}

// ─── Diseño de promoción con Gemini ─────────────────────────────────────────
function construirPromptPromo(cliente, perfil) {
  const favoritos = (cliente.top_productos || []).map(([n, c]) => `${n} (${c}x)`).join(', ')
    || perfil.PRODUCTOS_FRECUENTES || 'sin datos';
  const prefiere = cliente.domicilio > cliente.recoger ? 'Domicilio (envío)'
                 : cliente.recoger > cliente.domicilio ? 'Recoger en sucursal'
                 : (perfil.TIPO_ENTREGA || 'sin preferencia clara');

  return `<rol>Asistente de retención de Tacos Aragón (restaurante en Culiacán, Sinaloa).</rol>

<cliente>
  <estado>${cliente.estado} — ${cliente.dias_sin_pedir} días sin pedir</estado>
  <pedidos_180d>${cliente.pedidos}</pedidos_180d>
  <total_gastado_mxn>${Math.round(cliente.total_gastado)}</total_gastado_mxn>
  <ticket_promedio_mxn>${Math.round(cliente.ticket_promedio)}</ticket_promedio_mxn>
  <preferencia>${prefiere}</preferencia>
  <productos_favoritos>${favoritos}</productos_favoritos>
  <preferencia_carne>${perfil.PREFERENCIA_CARNE || 'sin datos'}</preferencia_carne>
  <bebida_favorita>${perfil.BEBIDA_FAVORITA || 'sin datos'}</bebida_favorita>
  <ultimo_pedido>${cliente.ultimo_pedido || 'desconocido'}</ultimo_pedido>
</cliente>

<opciones valor_max="${DESCUENTO_MAX_PCT}%">
  <opcion id="envio_gratis">Envío gratis en el próximo pedido (solo si prefiere domicilio)</opcion>
  <opcion id="descuento_10">10% de descuento en el próximo pedido</opcion>
  <opcion id="descuento_15">15% de descuento en el próximo pedido</opcion>
  <opcion id="descuento_20">20% de descuento (solo perdidos con ticket alto)</opcion>
  <opcion id="bebida_regalo">Una bebida de regalo con el pedido (para clientes con varios pedidos)</opcion>
</opciones>

<instrucciones>
  1. Elige la promoción más estratégica para recuperar a ESTE cliente.
  2. Redacta un mensaje de WhatsApp cálido, breve (máx 200 caracteres), SIN usar el nombre del cliente.
  3. Si hay un producto favorito claro, menciónalo de forma natural.
  4. Usa 1–2 emojis apropiados (🌮🔥💫).
  5. Responde SOLO con JSON válido, sin texto adicional:
</instrucciones>

<formato_salida>
{"tipo":"envio_gratis|descuento_10|descuento_15|descuento_20|bebida_regalo","descripcion":"1 línea para el reporte","valor_porcentaje":0,"mensaje_wa":"mensaje para el cliente","razon":"por qué esta promo (1 línea)"}
</formato_salida>`;
}

function normalizarPromo(promo) {
  if (!TIPOS_PROMO.includes(promo.tipo)) {
    const t = String(promo.tipo || '').toLowerCase();
    // número en el tipo ("descuento 20%"), o si no, el valor_porcentaje
    const n = (t.match(/(\d+)/) || [])[1] || String(Math.round(Number(promo.valor_porcentaje) || 0));
    if (t.includes('envio') || t.includes('envío')) promo.tipo = 'envio_gratis';
    else if (t.includes('bebida') || t.includes('regalo')) promo.tipo = 'bebida_regalo';
    else promo.tipo = `descuento_${n}`;
    if (!TIPOS_PROMO.includes(promo.tipo)) promo.tipo = 'descuento_10';
  }
  if (Number(promo.valor_porcentaje) > DESCUENTO_MAX_PCT) promo.valor_porcentaje = DESCUENTO_MAX_PCT;
  if (!promo.mensaje_wa || typeof promo.mensaje_wa !== 'string') throw new Error('respuesta sin mensaje_wa');
  promo.mensaje_wa = promo.mensaje_wa.slice(0, 240);
  return promo;
}

async function invocarModeloPromo(modelo, prompt, geminiKey, timeoutMs) {
  const genAI = new GoogleGenerativeAI(geminiKey);
  const model = genAI.getGenerativeModel({
    model: modelo,
    generationConfig: { maxOutputTokens: MAX_TOKENS_PROMO, thinkingConfig: sinRazonar(modelo) },
  });
  const result = await Promise.race([
    model.generateContent(prompt),
    new Promise((_, rej) => setTimeout(() => rej(new Error(`${modelo} no respondió en ${timeoutMs / 1000}s`)), timeoutMs)),
  ]);
  const texto = result.response.text().trim();
  const match = texto.match(/\{[\s\S]*\}/);
  if (!match) throw new Error(`${modelo} no devolvió JSON válido`);
  return normalizarPromo(JSON.parse(match[0]));
}

// `invocar` se inyecta en las pruebas.
async function disenarPromocion(cliente, perfil, geminiKey, log = () => {}, invocar = invocarModeloPromo) {
  const prompt = construirPromptPromo(cliente, perfil);
  try {
    return await invocar(MODELO_PRINCIPAL, prompt, geminiKey, TIMEOUT_GEMINI_MS);
  } catch (e) {
    if (MODELO_FALLBACK === MODELO_PRINCIPAL) throw e;
    log(`${e.message} → reintento con ${MODELO_FALLBACK}`);
    return await invocar(MODELO_FALLBACK, prompt, geminiKey, TIMEOUT_GEMINI_FALLBACK_MS);
  }
}

// La Helvetica de pdfkit no dibuja emojis: en el PDF salen como basura. Se
// quitan solo para el PDF; en el mensaje que se le manda al cliente sí van.
function sinEmojis(txt) {
  return String(txt || '')
    .replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}️]/gu, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// ─── Generación de PDF ──────────────────────────────────────────────────────
function generarPDF(resumen, clientes) {
  const PDFDocument = require('pdfkit');

  return new Promise((resolve, reject) => {
    const doc    = new PDFDocument({ margin: 50, size: 'A4' });
    const stream = fs.createWriteStream(RUTA_PDF);
    doc.pipe(stream);

    const COLOR_TITULO  = '#C0392B';
    const COLOR_SECCION = '#2C3E50';
    const COLOR_GRIS    = '#7F8C8D';

    doc.rect(0, 0, 595, 120).fill(COLOR_TITULO);
    doc.fill('#FFFFFF').fontSize(22).font('Helvetica-Bold')
       .text('Tacos Aragón', 50, 30, { align: 'center' });
    doc.fontSize(14).font('Helvetica')
       .text('Reporte de Retención de Clientes', { align: 'center' });
    doc.fontSize(10)
       .text(`Generado el ${ahoraLocal().toLocaleString('es-MX')} (GMT-7)`, { align: 'center' });

    doc.fill(COLOR_SECCION).y = 140;
    doc.moveDown(1);

    doc.fontSize(13).font('Helvetica-Bold').fill(COLOR_TITULO)
       .text('Resumen', { underline: true });
    doc.moveDown(0.5);
    doc.fontSize(11).font('Helvetica').fill('#000000');
    doc.text(`Clientes con actividad (${resumen.dias_historial} días):  ${resumen.total}`);
    doc.text(`Activos (< 2 sem):        ${resumen.activos}`);
    doc.text(`Inactivos (2–4 sem):      ${resumen.inactivos}`);
    doc.text(`Perdidos (+1 mes):        ${resumen.perdidos}`);
    doc.text(`Promociones diseñadas:    ${clientes.length}  (objetivo accionable, tope ${resumen.tope || clientes.length})`);
    doc.moveDown(1.5);

    doc.fontSize(13).font('Helvetica-Bold').fill(COLOR_TITULO)
       .text('Detalle de Clientes y Promociones', { underline: true });
    doc.moveDown(0.8);

    for (const c of clientes) {
      if (doc.y > 680) doc.addPage();

      doc.moveTo(50, doc.y).lineTo(545, doc.y).strokeColor('#CCCCCC').stroke();
      doc.moveDown(0.3);

      const etiqueta  = c.estado === 'perdido' ? '[ PERDIDO ]' : '[ INACTIVO ]';
      const idCliente = c.telefono ? `Tel ***${String(c.telefono).slice(-4)}` : `WA ***${String(c.wa_id).slice(-4)}`;
      doc.fontSize(12).font('Helvetica-Bold').fill(COLOR_SECCION)
         .text(`${idCliente}  ${etiqueta}`, { continued: false });

      doc.fontSize(10).font('Helvetica').fill('#000000');
      doc.text(`Días sin pedir: ${c.dias_sin_pedir}   |   Pedidos (${resumen.dias_historial}d): ${c.pedidos}   |   Ticket prom: $${Math.round(c.ticket_promedio)}   |   Total: $${Math.round(c.total_gastado)}`);
      doc.text(`Preferencia: ${c.domicilio > c.recoger ? 'Domicilio' : c.recoger > c.domicilio ? 'Recoger' : 'Mixta'}   |   Canal: ${c.es_lid ? 'LID' : 'teléfono'}`);
      if ((c.top_productos || []).length > 0) {
        doc.text(`Favoritos: ${c.top_productos.map(([n, cnt]) => `${n} (${cnt}x)`).join(', ')}`);
      }

      doc.moveDown(0.5);
      doc.font('Helvetica-Bold').fill(COLOR_TITULO).text('Promoción propuesta:');
      doc.font('Helvetica').fill('#000000');
      doc.text(`Tipo: ${c.promo.tipo}   |   Valor: ${c.promo.valor_porcentaje}%`);
      doc.text(`Por qué: ${c.promo.razon}`);

      doc.moveDown(0.3);
      doc.font('Helvetica-Bold').fill(COLOR_GRIS).text('Mensaje a enviar por WhatsApp:');
      doc.font('Helvetica').fill('#000000')
         .text(`"${sinEmojis(c.promo.mensaje_wa)}"`, { width: 450 });

      doc.moveDown(1.2);
    }

    doc.fontSize(9).fill(COLOR_GRIS)
       .text('Generado automáticamente por el agente autónomo de Tacos Aragón. Datos: tickets.db (archivo nocturno).',
             50, doc.page.height - 50, { align: 'center' });

    doc.end();
    stream.on('finish', () => resolve(RUTA_PDF));
    stream.on('error', reject);
  });
}

module.exports = {
  ahoraLocal,
  promoPorReglas,
  disenarPromocion,
  generarPDF,
  RUTA_PDF,
  MODELO_PRINCIPAL,
  MODELO_FALLBACK,
  // helpers para pruebas
  construirPromptPromo,
  normalizarPromo,
  sinEmojis,
  sinRazonar,
};

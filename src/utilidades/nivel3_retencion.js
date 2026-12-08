/**
 * utilidades/nivel3_retencion.js
 * Nivel 3 — Retención mensual de clientes.
 *
 * Se ejecuta el 1° de cada mes a las 14:00 GMT-7 (cron en autonomo.js).
 *
 * Flujo:
 *  1. Pide a tacos-api la actividad de clientes de los últimos 180 días
 *     (GET /interno/retencion/clientes) — sale de tickets.db, el archivo
 *     nocturno, NO de la API de Loyverse.
 *  2. Selecciona el objetivo accionable: inactivos (14–29 días) y perdidos
 *     recientes (30–75 días) que ya eran clientes de repetir.
 *  3. Para cada uno, nivel3_promociones.disenarPromocion() diseña la promo
 *     (modelo principal → modelo estable → promo por reglas).
 *  4. Genera un PDF con el reporte y lo manda al admin por WhatsApp.
 *  5. Guarda las promociones en datos/promociones_pendientes.json.
 *
 * Cuando el admin responde "autorizo las promociones":
 *  → enviarPromocionesAprobadas() manda el mensaje a cada cliente.
 *
 * POR QUÉ NO USA LOYVERSE
 * ----------------------
 * El plan de Loyverse solo devuelve 31 días de recibos: más atrás responde
 * HTTP 402. Este módulo pedía 60 días, no revisaba el status, tomaba el 402
 * como "cero recibos" y le reportaba al admin "no hay ningún cliente inactivo
 * ni perdido. ¡Excelente!". Falso negativo, en silencio, cada 1° de mes.
 * Además Loyverse mete todos los domicilios en un cliente genérico y todas las
 * recolecciones en otro, así que agrupar por customer_id nunca funcionó.
 * La identidad real del cliente vive en la nota del recibo ("WA <id>") y eso es
 * lo que tacos-api devuelve ya agregado.
 */

'use strict';

const http  = require('http');
const https = require('https');
const fs    = require('fs');
const path  = require('path');
const { construirChatId } = require('../bot/chat_id');
const {
  ahoraLocal,
  promoPorReglas,
  disenarPromocion,
  generarPDF,
} = require('./nivel3_promociones');

const RUTA_DATOS      = path.join(__dirname, '../../datos');
const RUTA_PENDIENTES = path.join(RUTA_DATOS, 'promociones_pendientes.json');
const RUTA_PERFILES   = path.join(RUTA_DATOS, 'clientes');

// ── Constantes de negocio (nunca hardcodear valores sueltos) ──────────────────
const DIAS_HISTORIAL          = 180;  // ventana que se le pide a tacos-api
const MAX_PROMOS              = 40;   // tope de promociones por corrida
const DIAS_PERDIDO_ACCIONABLE = 75;   // un perdido más frío que esto ya no vuelve por WhatsApp
const MIN_PEDIDOS_PERDIDO     = 2;    // a un perdido solo lo perseguimos si ya era recurrente
const PAUSA_PROMO_MS          = 3500; // entre clientes: 40 llamadas seguidas muy rápido disparan 503 por ráfaga

// ─── Actividad de clientes desde tacos-api ───────────────────────────────────
function pedirJson(urlStr, apiToken) {
  return new Promise((resolve, reject) => {
    let url;
    try { url = new URL(urlStr); } catch (e) { return reject(new Error(`URL inválida: ${urlStr}`)); }
    const mod = url.protocol === 'https:' ? https : http;
    const req = mod.request(url, {
      method:  'GET',
      headers: { 'x-api-token': apiToken || '', 'Accept': 'application/json' },
      timeout: 20_000,
    }, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          return reject(new Error(`tacos-api respondió ${res.statusCode}: ${data.slice(0, 200)}`));
        }
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(new Error(`tacos-api devolvió algo que no es JSON: ${data.slice(0, 120)}`)); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('tacos-api no respondió (timeout)')); });
    req.end();
  });
}

async function obtenerActividad(apiUrl, apiToken, dias = DIAS_HISTORIAL) {
  if (!apiUrl)   throw new Error('TACOS_API_URL no configurada');
  if (!apiToken) throw new Error('TACOS_API_TOKEN no configurado');
  const base = apiUrl.replace(/\/+$/, '');
  const data = await pedirJson(`${base}/interno/retencion/clientes?dias=${encodeURIComponent(dias)}`, apiToken);
  if (!data || !Array.isArray(data.clientes)) {
    throw new Error('respuesta de tacos-api sin lista de clientes');
  }
  return data;
}

// ─── Selección del objetivo accionable ───────────────────────────────────────
function esAccionable(c) {
  if (c.estado === 'inactivo') return true;
  if (c.estado === 'perdido') {
    return c.dias_sin_pedir != null
        && c.dias_sin_pedir <= DIAS_PERDIDO_ACCIONABLE
        && c.pedidos >= MIN_PEDIDOS_PERDIDO;
  }
  return false;
}

function seleccionarObjetivo(clientes) {
  return clientes
    .filter(esAccionable)
    .sort((a, b) => b.total_gastado - a.total_gastado)
    .slice(0, MAX_PROMOS);
}

// ─── Perfil del cliente (enriquecimiento best-effort) ────────────────────────
// datos/clientes/<wa_id>.txt — lo escribe el bot; no todos los clientes lo tienen.
function leerPerfil(waId) {
  try {
    const txt = fs.readFileSync(path.join(RUTA_PERFILES, `${waId}.txt`), 'utf8');
    const p = {};
    for (const linea of txt.split('\n')) {
      const i = linea.indexOf(':');
      if (i > 0) p[linea.slice(0, i).trim().toUpperCase()] = linea.slice(i + 1).trim();
    }
    return p;
  } catch { return {}; }
}

// ─── Análisis + diseño de promociones (sin efectos de WhatsApp) ──────────────
async function analizarYPreparar({ geminiKey, apiUrl, apiToken, lidMap = {}, dias = DIAS_HISTORIAL, log = () => {}, actividad = null }) {
  const data     = actividad || await obtenerActividad(apiUrl, apiToken, dias);
  const objetivo = seleccionarObjetivo(data.clientes);

  const resumen = {
    dias_historial: data.dias_historial,
    total:          data.total,
    activos:        data.por_estado?.activo   || 0,
    inactivos:      data.por_estado?.inactivo || 0,
    perdidos:       data.por_estado?.perdido  || 0,
    tope:           MAX_PROMOS,
  };

  const conPromo = [];
  let porReglas = 0;
  for (const c of objetivo) {
    const perfil = leerPerfil(c.wa_id);
    const tag = `***${String(c.wa_id).slice(-4)}`;
    let promo;
    try {
      promo = geminiKey
        ? await disenarPromocion(c, perfil, geminiKey, (m) => log(`${tag}: ${m}`))
        : promoPorReglas(c);
    } catch (e) {
      log(`${tag}: ${e.message} — se usa promo por reglas`);
      promo = promoPorReglas(c);
      porReglas++;
    }
    conPromo.push({ ...c, promo, chatId: construirChatId(c.wa_id, lidMap) });
    await new Promise(r => setTimeout(r, PAUSA_PROMO_MS));
  }

  return { resumen, objetivo, conPromo, porReglas };
}

// ─── Ejecución principal (llamada desde el cron) ─────────────────────────────
async function ejecutarAnalisisMensual({ geminiKey, notificarAdmin, enviarArchivo, apiUrl, apiToken, lidMap = {} }) {
  console.log('[Nivel3] 🔍 Iniciando análisis mensual de retención...');
  try {
    await notificarAdmin('🤖 *Análisis mensual de retención iniciado*\nLeyendo la actividad de clientes de los últimos 180 días...');

    let prep;
    try {
      prep = await analizarYPreparar({
        geminiKey, apiUrl, apiToken, lidMap,
        log: (m) => console.error(`[Nivel3] ⚠️ ${m}`),
      });
    } catch (e) {
      console.error('[Nivel3] ❌ No se pudo leer la actividad de clientes:', e.message);
      await notificarAdmin(
        `❌ *Retención: no se pudo leer el historial de clientes*\n${e.message}\n` +
        `No se generó el reporte este mes. Revisa que tacos-api esté arriba.`,
      );
      return;
    }

    const { resumen, conPromo, porReglas } = prep;
    console.log(`[Nivel3] 📊 ${resumen.total} clientes con actividad · ${resumen.inactivos} inactivos · ${resumen.perdidos} perdidos · ${conPromo.length} promos (${porReglas} por reglas)`);

    if (conPromo.length === 0) {
      await notificarAdmin(
        `✅ *Análisis mensual de retención*\n` +
        `Clientes con actividad (180 d): ${resumen.total}\n` +
        `🟡 Inactivos: ${resumen.inactivos}   🔴 Perdidos: ${resumen.perdidos}\n` +
        `Ninguno cumple el criterio accionable este mes (inactivo, o perdido reciente que ya era de repetir).`,
      );
      return;
    }

    const pdfPath = await generarPDF(resumen, conPromo);
    console.log('[Nivel3] 📄 PDF generado');

    const pendientes = conPromo
      .filter(c => c.chatId)
      .map(c => ({
        waId:    c.chatId,
        wa_id:   c.wa_id,
        estado:  c.estado,
        mensaje: c.promo.mensaje_wa,
        tipo:    c.promo.tipo,
      }));

    fs.writeFileSync(RUTA_PENDIENTES, JSON.stringify({
      fecha:    new Date().toISOString(),
      clientes: pendientes,
    }, null, 2));

    await enviarArchivo(
      pdfPath,
      'reporte_retencion.pdf',
      `📊 *Reporte de retención — ${ahoraLocal().toLocaleDateString('es-MX')}*\n` +
      `🟡 Inactivos: ${resumen.inactivos}   🔴 Perdidos: ${resumen.perdidos}\n` +
      `Promociones diseñadas: ${conPromo.length}` +
      (porReglas ? `  (${porReglas} por reglas, Gemini no respondió)` : '') + `\n\n` +
      `Revisa el PDF con el detalle.\n` +
      `Responde *autorizo las promociones* para enviarlas a los clientes.`,
    );

    console.log('[Nivel3] ✅ Análisis mensual completado');
  } catch (e) {
    console.error('[Nivel3] ❌ Error en análisis mensual:', e.message);
    try { await notificarAdmin(`❌ *Error en análisis de retención*\n${e.message}`); } catch {}
  }
}

// ─── Envío de promociones aprobadas ─────────────────────────────────────────
async function enviarPromocionesAprobadas(enviarMensaje) {
  if (!fs.existsSync(RUTA_PENDIENTES)) {
    throw new Error('No hay promociones pendientes. El análisis mensual aún no se ha ejecutado.');
  }

  const data     = JSON.parse(fs.readFileSync(RUTA_PENDIENTES, 'utf8'));
  const clientes = data.clientes || [];

  if (clientes.length === 0) {
    throw new Error('La lista de promociones está vacía.');
  }

  let enviados = 0, errores = 0;
  for (const c of clientes) {
    try {
      await enviarMensaje(c.waId, c.mensaje);
      enviados++;
      await new Promise(r => setTimeout(r, 2500)); // 2.5s entre mensajes para no bloquear WA
    } catch (e) {
      console.error(`[Nivel3] Error enviando a ***${String(c.wa_id || c.waId).slice(-4)}: ${e.message}`);
      errores++;
    }
  }

  fs.unlinkSync(RUTA_PENDIENTES);
  return { enviados, errores, total: clientes.length };
}

module.exports = {
  ejecutarAnalisisMensual,
  enviarPromocionesAprobadas,
  analizarYPreparar,
  // helpers para pruebas
  obtenerActividad,
  seleccionarObjetivo,
  esAccionable,
  DIAS_HISTORIAL,
  MAX_PROMOS,
};

// ─── CLI: node src/utilidades/nivel3_retencion.js [--dias=N] [--promos] [--fuente=archivo.json]
if (require.main === module) {
  (async () => {
    try { require('dotenv').config({ path: path.join(__dirname, '../../.env') }); } catch { /* opcional */ }
    const args = process.argv.slice(2);
    const dias = Number((args.find(a => a.startsWith('--dias=')) || '').split('=')[1]) || DIAS_HISTORIAL;
    const apiUrl    = process.env.TACOS_API_URL   || 'http://localhost:3001';
    const apiToken  = process.env.TACOS_API_TOKEN || process.env.API_TOKEN || '';
    const geminiKey = process.env.GEMINI_KEY || '';

    const fuente = (args.find(a => a.startsWith('--fuente=')) || '').split('=')[1];
    const cargar = async () => fuente
      ? JSON.parse(fs.readFileSync(fuente, 'utf8'))
      : obtenerActividad(apiUrl, apiToken, dias);

    if (!args.includes('--promos')) {
      const data = await cargar();
      const obj  = seleccionarObjetivo(data.clientes);
      console.log(`Ventana: ${data.dias_historial} días  |  Hoy: ${data.hoy_local}`);
      console.log(`Clientes con actividad: ${data.total}  ->  ${JSON.stringify(data.por_estado)}`);
      console.log(`Objetivo accionable: ${obj.length} (tope ${MAX_PROMOS})`);
      console.log(`Gasto histórico del objetivo: $${obj.reduce((s, c) => s + c.total_gastado, 0).toFixed(0)}`);
      for (const c of obj) {
        console.log(`  ***${String(c.wa_id).slice(-4)}  ${c.estado.padEnd(8)} ${String(c.dias_sin_pedir).padStart(3)}d  ${c.pedidos}ped  $${String(Math.round(c.total_gastado)).padStart(5)}  [${(c.top_productos || []).map(p => p[0]).join(', ')}]`);
      }
      return;
    }

    const { resumen, conPromo } = await analizarYPreparar({
      geminiKey, apiUrl, apiToken, dias, log: (m) => console.error('  ' + m),
      actividad: fuente ? await cargar() : null,
    });
    const pdf = await generarPDF(resumen, conPromo);
    console.log(`PDF: ${pdf}  (${conPromo.length} promociones)`);
  })().catch(e => { console.error(e); process.exit(1); });
}

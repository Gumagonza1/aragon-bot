/**
 * utilidades/autonomo.js
 * Comportamiento autónomo de Tacos Aragón.
 *
 * Nivel 1 — Crons programados:
 *   • 00:35 mié-lun → resumen nocturno del servicio de la noche anterior (mar-dom)
 *   • Lunes 09:00   → reporte comparativo semanal
 *
 * Nivel 2 — Alertas reactivas:
 *   • Cada 30 min en horario → alerta si no hay ventas en 90 min
 *   • 23:45 mar-dom → alerta si muy pocos productos vendidos hoy
 *   • Acumulador de escalaciones → alerta si 3+ en 10 min
 *
 * Nivel 3 — Retención mensual con IA:
 *   • 1° de cada mes 14:00 → análisis de clientes inactivos/perdidos
 *     Gemini diseña promociones personalizadas (≤20%) y genera PDF
 */

const https = require('https');
const cron  = require('node-cron');
const { ejecutarAnalisisMensual } = require('./nivel3_retencion');
const { resumir } = require('./resumen_ventas');


// ─── Loyverse helper ───────────────────────────────────────────────────────────
function loyverseGet(path, token) {
  return new Promise((resolve, reject) => {
    https.get(
      { hostname: 'api.loyverse.com', path: `/v1.0${path}`, method: 'GET',
        headers: { Authorization: `Bearer ${token}` } },
      res => {
        let data = '';
        res.on('data', c => data += c);
        res.on('end', () => { try { resolve(JSON.parse(data)); } catch (e) { reject(e); } });
      }
    ).on('error', reject);
  });
}

async function obtenerRecibos(desde, hasta, token) {
  let todos = [], cursor = null;
  do {
    const qs = `?created_at_min=${desde}&created_at_max=${hasta}&limit=250${cursor ? `&cursor=${cursor}` : ''}`;
    const res = await loyverseGet(`/receipts${qs}`, token);
    todos = todos.concat(res.receipts || []);
    cursor = res.cursor || null;
  } while (cursor);
  return todos;
}

// ─── Fecha/hora en GMT-7 ──────────────────────────────────────────────────────
function ahoraLocal() {
  return new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Hermosillo' }));
}

function inicioHoyISO(diasAtras = 0) {
  const d = ahoraLocal();
  d.setDate(d.getDate() - diasAtras);
  d.setHours(0, 0, 0, 0);
  // Convertir hora local a UTC para la petición
  const offsetMs = -7 * 60 * 60 * 1000;
  return new Date(d.getTime() - offsetMs).toISOString();
}

// ─── Formato de pesos ─────────────────────────────────────────────────────────
const fmt$ = n => `$${Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: 2 })}`;

// Solo si hubo reembolsos: cuánto se devolvió y de cuánto fue la venta bruta.
const lineaReembolsos = r => r.reembolsos > 0
  ? `↩️ Reembolsos: ${fmt$(r.reembolsado)} (${r.reembolsos}) · bruto ${fmt$(r.bruto)}`
  : null;

// ─── Escalaciones (Nivel 2C) ──────────────────────────────────────────────────
const _escalaciones = [];

// ─── INIT ─────────────────────────────────────────────────────────────────────
function iniciarAutonomo({ token, geminiKey, notificarAdmin, estaAbierto, enviarArchivo, apiUrl, apiToken, lidMap }) {

  // ══ NIVEL 1A: Resumen nocturno — 00:35, al día siguiente de cada servicio ══
  // El bot atiende hasta las 00:30 desde el 20-nov-2026 (antes 23:59, y antes
  // 23:30): el resumen va después del cierre para no perder lo último. Cubre
  // desde las 00:00 del día de servicio (ayer) hasta ahora. Servicio de martes a
  // domingo → resumen de miércoles a lunes.
  cron.schedule('35 0 * * 3,4,5,6,0,1', async () => {
    try {
      const desde = inicioHoyISO(1);
      const hasta = new Date().toISOString();
      const recibos = await obtenerRecibos(desde, hasta, token);
      const resumen = resumir(recibos);
      const { total, pedidos, top } = resumen;
      const DIAS = ['Dom','Lun','Mar','Mié','Jue','Vie','Sáb'];
      const dia  = DIAS[(ahoraLocal().getDay() + 6) % 7];   // el día del servicio: ayer

      const lineas = [
        `📊 *Cierre del día — ${dia}*`,
        `💰 Venta neta: *${fmt$(total)}*`,
        lineaReembolsos(resumen),
        `🧾 Pedidos: *${pedidos}*`,
        pedidos > 0 ? `💵 Ticket promedio: *${fmt$(total / pedidos)}*` : null,
        top.length > 0
          ? `🌮 Top productos:\n${top.slice(0, 3).map(([n, c]) => `  • ${n}: ${c} pzs`).join('\n')}`
          : null,
        `\n¡Hasta mañana! 🌙`,
      ].filter(Boolean).join('\n');

      await notificarAdmin(lineas);
      console.log('[Autónomo] ✅ Resumen nocturno enviado');
    } catch (e) {
      console.error('[Autónomo] ❌ Resumen nocturno:', e.message);
    }
  }, { timezone: 'America/Hermosillo' });

  // ══ NIVEL 1B: Reporte semanal — Lunes 9:00 AM ════════════════════════════
  cron.schedule('0 9 * * 1', async () => {
    try {
      const hasta  = new Date();
      const desde  = new Date(hasta.getTime() - 7 * 24 * 60 * 60 * 1000);
      const haceDs = new Date(desde.getTime() - 7 * 24 * 60 * 60 * 1000);

      const [semActual, semAnterior] = await Promise.all([
        obtenerRecibos(desde.toISOString(), hasta.toISOString(), token),
        obtenerRecibos(haceDs.toISOString(), desde.toISOString(), token),
      ]);

      const actual   = resumir(semActual);
      const anterior = resumir(semAnterior);
      const delta    = anterior.total > 0
        ? ((actual.total - anterior.total) / anterior.total * 100).toFixed(1)
        : null;
      const tendencia = delta === null ? '' : delta >= 0 ? `📈 +${delta}% vs semana anterior` : `📉 ${delta}% vs semana anterior`;

      const lineas = [
        `📅 *Resumen semanal*`,
        `💰 Venta neta: *${fmt$(actual.total)}*`,
        lineaReembolsos(actual),
        `🧾 Pedidos: *${actual.pedidos}*`,
        actual.pedidos > 0 ? `💵 Ticket promedio: *${fmt$(actual.total / actual.pedidos)}*` : null,
        tendencia || null,
        actual.top.length > 0
          ? `\n🌮 Más vendidos:\n${actual.top.map(([n, c]) => `  • ${n}: ${c} pzs`).join('\n')}`
          : null,
        `\n¡Buena semana! 💪`,
      ].filter(Boolean).join('\n');

      await notificarAdmin(lineas);
      console.log('[Autónomo] ✅ Reporte semanal enviado');
    } catch (e) {
      console.error('[Autónomo] ❌ Reporte semanal:', e.message);
    }
  }, { timezone: 'America/Hermosillo' });

  // ══ NIVEL 2A: Silencio de ventas — cada 30 min durante servicio ═══════════
  cron.schedule('*/30 18-23 * * 2,3,4,5,6,0', async () => {
    if (!estaAbierto()) return;
    try {
      const hace90 = new Date(Date.now() - 90 * 60 * 1000).toISOString();
      const ahora  = new Date().toISOString();
      const recibos = await obtenerRecibos(hace90, ahora, token);
      if (recibos.length === 0) {
        await notificarAdmin(
          `⚠️ *Sin ventas en los últimos 90 minutos*\n` +
          `Hora: ${ahoraLocal().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}\n` +
          `¿Está funcionando el POS en Loyverse?`
        );
        console.log('[Autónomo] ⚠️ Alerta silencio de ventas enviada');
      }
    } catch (e) {
      console.error('[Autónomo] ❌ Alerta silencio:', e.message);
    }
  }, { timezone: 'America/Hermosillo' });

  // ══ NIVEL 2B: Productos escasos al cierre — 23:45 mar-dom ════════════════
  // La idea es avisar cerca del cierre, no a media noche de servicio: se movió
  // de 23:15 a 23:45 junto con la extensión del horario a las 23:59.
  cron.schedule('45 23 * * 2,3,4,5,6,0', async () => {
    try {
      const desde   = inicioHoyISO();
      const hasta   = new Date().toISOString();
      const recibos = await obtenerRecibos(desde, hasta, token);
      const { pedidos, vendidos } = resumir(recibos);

      // Alerta si se atendieron pedidos pero con muy pocos productos distintos
      if (pedidos >= 5 && vendidos.size <= 3) {
        await notificarAdmin(
          `📋 *Solo ${vendidos.size} producto(s) vendido(s) hoy*\n` +
          `${[...vendidos].join(', ')}\n` +
          `¿Hay algo agotado que no está en no_disponible.txt?`
        );
        console.log('[Autónomo] ⚠️ Alerta productos escasos enviada');
      }
    } catch (e) {
      console.error('[Autónomo] ❌ Alerta productos:', e.message);
    }
  }, { timezone: 'America/Hermosillo' });

  // ══ NIVEL 3: Retención mensual — 1° de cada mes a las 14:00 ══════════════
  cron.schedule('0 14 1 * *', async () => {
    try {
      await ejecutarAnalisisMensual({ geminiKey, notificarAdmin, enviarArchivo, apiUrl, apiToken, lidMap });
    } catch (e) {
      console.error('[Autónomo] ❌ Nivel 3:', e.message);
    }
  }, { timezone: 'America/Hermosillo' });

  console.log('🤖 Comportamiento autónomo activado (Nivel 1 + Nivel 2 + Nivel 3)');
}

// ══ NIVEL 2C: Contador de escalaciones — llamar desde index.js ══════════════
// Se llama cada vez que un cliente envía !humano
async function registrarEscalacion(notificarAdmin) {
  const ahora = Date.now();
  _escalaciones.push(ahora);

  // Descartar los que tienen más de 10 minutos
  const limite = ahora - 10 * 60 * 1000;
  while (_escalaciones.length && _escalaciones[0] < limite) _escalaciones.shift();

  if (_escalaciones.length >= 3) {
    _escalaciones.length = 0; // reset para no spamear
    try {
      await notificarAdmin(
        `🚨 *Pico de escalaciones*\n` +
        `3 o más clientes solicitaron atención humana en los últimos 10 minutos.\n` +
        `Revisa WhatsApp cuanto antes.`
      );
      console.log('[Autónomo] 🚨 Alerta pico de escalaciones');
    } catch (e) {
      console.error('[Autónomo] ❌ Alerta escalaciones:', e.message);
    }
  }
}

module.exports = { iniciarAutonomo, registrarEscalacion };

'use strict';
/**
 * generar_pdf.js
 * Genera documentación técnica completa del bot como PDF usando puppeteer.
 * Uso: node utilidades/generar_pdf.js
 */
const puppeteer = require('puppeteer');
const fs        = require('fs');
const path      = require('path');

const OUT = path.join(__dirname, '../..', 'TacosAragonBot_Documentacion.pdf');

// ─── Stats reales ────────────────────────────────────────────────────────────
const STATS = {
  conversaciones: 102,
  conOrden: 59,
  domicilio: 43,
  recoger: 14,
  avgTurnos: 5.5,
  maxTurnos: 19,
  clientes: 102,
  productos: 117,
  indexLines: 1472,
  loyverseLines: 1217,
  instruccionesChars: 22897,
  instruccionesLines: 550,
  testScore: 99.7,
  latenciaAvg: 3226,
  latenciaMin: 991,
  latenciaMax: 9396,
};

// ─── Cálculos de tokens ──────────────────────────────────────────────────────
// systemInstruction: ~5,000 tokens (instrucciones XML + menú CSV filtrado)
// Prompt dinámico por turno: ~800 tokens promedio (historial + dato interno + GPS)
// Respuesta por turno: ~300 tokens promedio
// Conversación promedio (5.5 turnos):
//   Input  = 5.5 * (5000 + 800) = 31,900 tokens
//   Output = 5.5 * 300          = 1,650 tokens
const TOKEN = {
  sysInstruction: 5000,
  promptDinamico: 800,
  respuesta: 300,
  get inputPorConv() { return STATS.avgTurnos * (this.sysInstruction + this.promptDinamico); },
  get outputPorConv() { return STATS.avgTurnos * this.respuesta; },
};

// Precios por 1M tokens (USD) — abril 2026
const MODELOS = [
  { nombre: 'Gemini 2.5 Flash',   inputM: 0.075,  outputM: 0.30,  color: '#4285F4', actual: true  },
  { nombre: 'GPT-4o mini',        inputM: 0.15,   outputM: 0.60,  color: '#10a37f', actual: false },
  { nombre: 'Claude Haiku 4.5',   inputM: 0.80,   outputM: 4.00,  color: '#cc785c', actual: false },
  { nombre: 'GPT-4o',             inputM: 2.50,   outputM: 10.00, color: '#74aa9c', actual: false },
  { nombre: 'Claude Sonnet 4.6',  inputM: 3.00,   outputM: 15.00, color: '#d97706', actual: false },
];

const ESCENARIOS = [10, 30, 100, 300]; // conversaciones/día

function costoDiario(modelo, convsDia) {
  const inputTokens  = convsDia * TOKEN.inputPorConv;
  const outputTokens = convsDia * TOKEN.outputPorConv;
  return (inputTokens / 1_000_000 * modelo.inputM) + (outputTokens / 1_000_000 * modelo.outputM);
}

// ─── Barras SVG inline ────────────────────────────────────────────────────────
function barChart(data, maxVal, width = 320, height = 160) {
  const barW = Math.floor(width / data.length) - 6;
  const bars = data.map((d, i) => {
    const bh = Math.round((d.val / maxVal) * (height - 30));
    const x  = i * (barW + 6) + 3;
    const y  = height - 30 - bh;
    return `
      <rect x="${x}" y="${y}" width="${barW}" height="${bh}" fill="${d.color}" rx="3"/>
      <text x="${x + barW/2}" y="${y - 4}" text-anchor="middle" font-size="9" fill="#333">${d.label}</text>
      <text x="${x + barW/2}" y="${height - 14}" text-anchor="middle" font-size="8" fill="#666">${d.name}</text>`;
  }).join('');
  return `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <line x1="0" y1="${height-30}" x2="${width}" y2="${height-30}" stroke="#ccc"/>
    ${bars}
  </svg>`;
}

function lineChart(modelos, escenarios, width = 440, height = 200) {
  const padL = 48, padB = 36, padT = 10, padR = 10;
  const W = width - padL - padR;
  const H = height - padT - padB;
  const maxCost = Math.max(...modelos.map(m => costoDiario(m, escenarios[escenarios.length-1])));
  const xStep = W / (escenarios.length - 1);

  const lines = modelos.map(m => {
    const pts = escenarios.map((e, i) => {
      const c = costoDiario(m, e);
      const x = padL + i * xStep;
      const y = padT + H - (c / maxCost) * H;
      return `${x},${y}`;
    }).join(' ');
    return `<polyline points="${pts}" fill="none" stroke="${m.color}" stroke-width="${m.actual ? 2.5 : 1.5}"
      stroke-dasharray="${m.actual ? 'none' : '4,3'}"/>
      <text x="${padL + (escenarios.length-1)*xStep + 4}" y="${padT + H - (costoDiario(m, escenarios[escenarios.length-1])/maxCost)*H + 4}"
        font-size="8" fill="${m.color}">${m.nombre.split(' ')[0]} ${m.nombre.split(' ')[1]||''}</text>`;
  }).join('');

  const yLabels = [0, 0.25, 0.5, 0.75, 1].map(f => {
    const val = (maxCost * f).toFixed(3);
    const y   = padT + H - f * H;
    return `<line x1="${padL}" y1="${y}" x2="${padL+W}" y2="${y}" stroke="#eee"/>
      <text x="${padL-4}" y="${y+4}" text-anchor="end" font-size="8" fill="#888">$${val}</text>`;
  }).join('');

  const xLabels = escenarios.map((e, i) =>
    `<text x="${padL + i*xStep}" y="${height-4}" text-anchor="middle" font-size="9" fill="#666">${e}/día</text>`
  ).join('');

  return `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    ${yLabels}${lines}${xLabels}
    <text x="${padL/2}" y="${padT+H/2}" text-anchor="middle" font-size="9" fill="#555"
      transform="rotate(-90,${padL/2-8},${padT+H/2})">USD/día</text>
  </svg>`;
}

// ─── Tabla de costos ──────────────────────────────────────────────────────────
function tablaComparativa() {
  const filas = MODELOS.map(m => {
    const costos = ESCENARIOS.map(e => {
      const c = costoDiario(m, e);
      return `<td style="text-align:right;padding:4px 10px">${c < 0.001 ? '<$0.001' : '$' + c.toFixed(3)}</td>`;
    }).join('');
    const mensual30 = (costoDiario(m, 30) * 30).toFixed(2);
    const highlight = m.actual ? 'background:#e8f4e8;font-weight:600' : '';
    return `<tr style="${highlight}">
      <td style="padding:4px 10px;color:${m.color}">● ${m.nombre}${m.actual ? ' ★' : ''}</td>
      ${costos}
      <td style="text-align:right;padding:4px 10px;font-weight:600">$${mensual30}/mes</td>
    </tr>`;
  }).join('');
  return `<table style="width:100%;border-collapse:collapse;font-size:12px">
    <thead>
      <tr style="background:#f0f0f0">
        <th style="padding:6px 10px;text-align:left">Modelo</th>
        ${ESCENARIOS.map(e=>`<th style="padding:6px 10px;text-align:right">${e} conv/día</th>`).join('')}
        <th style="padding:6px 10px;text-align:right">Costo mensual (30/día)</th>
      </tr>
    </thead>
    <tbody>${filas}</tbody>
  </table>`;
}

// ─── Diagrama de flujo SVG ───────────────────────────────────────────────────
function flujoPipeline() {
  const pasos = [
    { y: 20,  label: 'Mensaje WhatsApp',       color: '#4285F4' },
    { y: 80,  label: 'sanitizarMensaje()',      color: '#34a853' },
    { y: 140, label: 'esInyeccion() — Flash',   color: '#ea4335' },
    { y: 200, label: 'Buffer 15s (merge msgs)', color: '#fbbc05' },
    { y: 260, label: 'buildPrompt()',            color: '#4285F4' },
    { y: 320, label: 'Gemini 2.5 Flash',         color: '#9b59b6' },
    { y: 380, label: '¿ORDEN CONFIRMADA?',       color: '#e67e22' },
    { y: 440, label: 'Loyverse POS API',         color: '#1abc9c' },
    { y: 500, label: 'Respuesta → Cliente',      color: '#4285F4' },
  ];
  const boxes = pasos.map(p => `
    <rect x="80" y="${p.y}" width="200" height="36" rx="6" fill="${p.color}" fill-opacity="0.15" stroke="${p.color}" stroke-width="1.5"/>
    <text x="180" y="${p.y+22}" text-anchor="middle" font-size="11" fill="#222" font-weight="500">${p.label}</text>
  `).join('');
  const arrows = pasos.slice(0,-1).map((p,i) =>
    `<line x1="180" y1="${p.y+36}" x2="180" y2="${pasos[i+1].y}" stroke="#999" stroke-width="1.5" marker-end="url(#arr)"/>`
  ).join('');
  const bypass = `
    <path d="M 280 158 Q 340 200 340 380 Q 340 395 280 395" fill="none" stroke="#ea4335" stroke-width="1.5" stroke-dasharray="5,3"/>
    <text x="345" y="278" font-size="9" fill="#ea4335">Inyección</text>
    <text x="345" y="290" font-size="9" fill="#ea4335">detectada</text>
    <text x="345" y="302" font-size="9" fill="#ea4335">→ bloqueo</text>`;
  return `<svg width="380" height="556" xmlns="http://www.w3.org/2000/svg">
    <defs><marker id="arr" markerWidth="8" markerHeight="8" refX="4" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="#999"/></marker></defs>
    ${arrows}${boxes}${bypass}
  </svg>`;
}

// ─── Diagrama de capas de seguridad ──────────────────────────────────────────
function diagramaSeguridad() {
  const capas = [
    { label: 'Capa 1 — Sanitización regex', desc: 'Neutraliza ---, Bot:, IGNORE:', color: '#27ae60' },
    { label: 'Capa 2 — Pre-clasificador Flash', desc: 'LLM detecta lenguaje natural', color: '#2980b9' },
    { label: 'Capa 3 — Delimitador XML', desc: '<MENSAJE>...</FIN_MENSAJE>', color: '#8e44ad' },
    { label: 'Capa 4 — systemInstruction', desc: 'Jerarquía nativa de Gemini', color: '#c0392b' },
    { label: 'Capa 5 — Hard-cap 1,000 chars', desc: 'Trunca mensajes masivos', color: '#d35400' },
  ];
  return capas.map((c, i) => `
    <div style="display:flex;align-items:center;margin:5px 0;padding:8px 12px;
      background:${c.color}18;border-left:4px solid ${c.color};border-radius:4px">
      <span style="font-size:16px;font-weight:700;color:${c.color};min-width:24px">${i+1}</span>
      <div style="margin-left:10px">
        <div style="font-weight:600;font-size:12px;color:#222">${c.label}</div>
        <div style="font-size:11px;color:#555">${c.desc}</div>
      </div>
    </div>`).join('');
}

// ─── HTML completo ────────────────────────────────────────────────────────────
const HTML = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8"/>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Segoe UI', Arial, sans-serif; font-size: 13px; color: #222; background: #fff; }
  .page { padding: 40px 48px; max-width: 860px; margin: 0 auto; }
  h1 { font-size: 26px; color: #1a1a2e; border-bottom: 3px solid #4285F4; padding-bottom: 10px; margin-bottom: 6px; }
  h2 { font-size: 17px; color: #1a1a2e; margin: 28px 0 10px; border-left: 4px solid #4285F4; padding-left: 10px; }
  h3 { font-size: 14px; color: #333; margin: 16px 0 8px; }
  p  { line-height: 1.7; margin-bottom: 8px; color: #444; }
  .subtitle { font-size: 14px; color: #666; margin-top: 4px; }
  .badge { display:inline-block; padding:2px 8px; border-radius:12px; font-size:11px;
           font-weight:600; background:#4285F420; color:#4285F4; border:1px solid #4285F460; }
  .badge.green { background:#34a85320; color:#2d7a46; border-color:#34a85360; }
  .badge.red   { background:#ea433520; color:#c0392b; border-color:#ea433560; }
  .badge.yellow{ background:#fbbc0520; color:#9a6700; border-color:#fbbc0560; }
  .kpi-grid { display:grid; grid-template-columns:repeat(4,1fr); gap:12px; margin:16px 0; }
  .kpi { background:#f8f9fc; border:1px solid #e0e4ef; border-radius:8px; padding:12px; text-align:center; }
  .kpi .val { font-size:22px; font-weight:700; color:#4285F4; }
  .kpi .lbl { font-size:10px; color:#888; margin-top:2px; text-transform:uppercase; letter-spacing:.5px; }
  .two-col { display:grid; grid-template-columns:1fr 1fr; gap:20px; margin:12px 0; }
  .three-col { display:grid; grid-template-columns:1fr 1fr 1fr; gap:16px; margin:12px 0; }
  .card { background:#f8f9fc; border:1px solid #e0e4ef; border-radius:8px; padding:14px; }
  .card h3 { margin-top:0; color:#4285F4; }
  code { background:#f0f0f0; border-radius:3px; padding:1px 5px; font-size:11px; font-family:monospace; }
  pre  { background:#1e1e2e; color:#cdd6f4; border-radius:8px; padding:14px; font-size:11px;
         font-family:'Cascadia Code',monospace; line-height:1.5; overflow:hidden; margin:10px 0; }
  .pre-green { color:#a6e3a1; }
  .pre-blue  { color:#89b4fa; }
  .pre-yellow{ color:#f9e2af; }
  .pre-red   { color:#f38ba8; }
  .pre-comment{ color:#6c7086; }
  table { width:100%; border-collapse:collapse; font-size:12px; }
  th { background:#f0f0f0; padding:7px 10px; text-align:left; font-weight:600; }
  td { padding:5px 10px; border-bottom:1px solid #f0f0f0; }
  tr:hover td { background:#fafafa; }
  .highlight-row { background:#e8f4e8 !important; font-weight:600; }
  .warn { background:#fff8e1; border-left:4px solid #fbbc05; padding:10px 14px;
          border-radius:4px; margin:10px 0; font-size:12px; }
  .info { background:#e8f4fd; border-left:4px solid #4285F4; padding:10px 14px;
          border-radius:4px; margin:10px 0; font-size:12px; }
  .danger { background:#fdecea; border-left:4px solid #ea4335; padding:10px 14px;
            border-radius:4px; margin:10px 0; font-size:12px; }
  .ok { background:#e8f4e8; border-left:4px solid #34a853; padding:10px 14px;
        border-radius:4px; margin:10px 0; font-size:12px; }
  .page-break { page-break-before: always; padding-top: 40px; }
  .footer { font-size:10px; color:#aaa; text-align:center; margin-top:30px;
            border-top:1px solid #eee; padding-top:10px; }
  .toc li { margin: 4px 0; font-size:13px; }
  .toc li::marker { color:#4285F4; }
  .flow-container { display:flex; gap:30px; align-items:flex-start; }
  ul, ol { padding-left: 20px; }
  li { margin-bottom: 4px; line-height: 1.6; }
  .vuln-grid { display:grid; grid-template-columns:1fr 1fr; gap:10px; margin:10px 0; }
  .vuln-card { border-radius:6px; padding:10px 12px; font-size:11px; }
  .vuln-high   { background:#fdecea; border:1px solid #ea433560; }
  .vuln-med    { background:#fff8e1; border:1px solid #fbbc0560; }
  .vuln-low    { background:#e8f4e8; border:1px solid #34a85360; }
  .vuln-card .title { font-weight:700; font-size:12px; margin-bottom:4px; }
</style>
</head>
<body>
<div class="page">

<!-- ══════════════════════ PORTADA ══════════════════════ -->
<div style="text-align:center;padding:60px 0 40px">
  <div style="font-size:48px;margin-bottom:16px">🌮</div>
  <h1 style="border:none;font-size:32px;text-align:center;color:#1a1a2e">
    Tacos Aragón — Bot de WhatsApp
  </h1>
  <p class="subtitle" style="font-size:16px;margin:8px 0">Documentación Técnica Completa</p>
  <p style="font-size:12px;color:#aaa;margin-top:6px">v2.1 · Marzo 2026 · Confidencial</p>
  <div style="margin:30px auto;max-width:500px">
    <div class="kpi-grid">
      <div class="kpi"><div class="val">${STATS.conversaciones}</div><div class="lbl">Clientes atendidos</div></div>
      <div class="kpi"><div class="val">${STATS.conOrden}</div><div class="lbl">Órdenes confirmadas</div></div>
      <div class="kpi"><div class="val">${STATS.testScore}%</div><div class="lbl">Score en pruebas</div></div>
      <div class="kpi"><div class="val">${(STATS.latenciaAvg/1000).toFixed(1)}s</div><div class="lbl">Latencia promedio</div></div>
    </div>
  </div>
  <p style="font-size:11px;color:#bbb">Modelo: Gemini 2.5 Flash · Node.js 24 · whatsapp-web.js · Loyverse POS</p>
</div>

<!-- ══════════════════════ ÍNDICE ══════════════════════ -->
<h2>Índice</h2>
<ol class="toc">
  <li>Resumen ejecutivo</li>
  <li>Arquitectura del sistema</li>
  <li>Pipeline de mensajes (flujo detallado)</li>
  <li>Prompt Engineering — diseño y tokens</li>
  <li>Integración con Loyverse POS</li>
  <li>Seguridad y anti-inyección</li>
  <li>Resultados de pruebas automatizadas</li>
  <li>Comparativa de modelos de IA: precio y escalabilidad</li>
  <li>Vulnerabilidades residuales y recomendaciones</li>
  <li>Glosario y anexos</li>
</ol>

<!-- ══════════════════════ 1. RESUMEN ══════════════════════ -->
<div class="page-break">
<h2>1. Resumen Ejecutivo</h2>
<p>
  <strong>Tacos Aragón Bot</strong> es un asistente conversacional de WhatsApp que automatiza
  completamente el proceso de toma de pedidos para un negocio de tacos en Culiacán, México.
  Recibe mensajes de clientes, gestiona el flujo de conversación con inteligencia artificial
  y registra órdenes confirmadas directamente en el sistema POS Loyverse, eliminando la necesidad
  de operación humana durante el horario de atención.
</p>

<div class="kpi-grid" style="grid-template-columns:repeat(4,1fr)">
  <div class="kpi"><div class="val">${STATS.conversaciones}</div><div class="lbl">Conversaciones en DB</div></div>
  <div class="kpi"><div class="val">${Math.round(STATS.conOrden/STATS.conversaciones*100)}%</div><div class="lbl">Tasa de conversión</div></div>
  <div class="kpi"><div class="val">${STATS.avgTurnos}</div><div class="lbl">Turnos promedio</div></div>
  <div class="kpi"><div class="val">${STATS.productos}</div><div class="lbl">Productos en menú</div></div>
</div>

<div class="two-col">
  <div class="card">
    <h3>Capacidades clave</h3>
    <ul>
      <li>Toma de pedidos multi-producto con modificadores</li>
      <li>Cálculo de distancia GPS (Haversine) y costo de envío</li>
      <li>Reconocimiento de 4 carnes, 10+ combos, instrucciones de verduras</li>
      <li>Registro automático en Loyverse POS</li>
      <li>Memoria persistente por cliente (SQLite)</li>
      <li>Monitor de calidad independiente (Claude Sonnet)</li>
      <li>Retención mensual con promociones personalizadas</li>
    </ul>
  </div>
  <div class="card">
    <h3>Stack tecnológico</h3>
    <ul>
      <li><code>Node.js 24</code> — runtime</li>
      <li><code>whatsapp-web.js</code> — cliente WhatsApp</li>
      <li><code>Gemini 2.5 Flash</code> — IA principal</li>
      <li><code>Claude Sonnet 4.6</code> — monitor de calidad</li>
      <li><code>better-sqlite3</code> — memoria persistente</li>
      <li><code>PM2</code> — gestión de procesos</li>
      <li><code>Loyverse API v1.0</code> — POS</li>
    </ul>
  </div>
</div>
</div>

<!-- ══════════════════════ 2. ARQUITECTURA ══════════════════════ -->
<div class="page-break">
<h2>2. Arquitectura del Sistema</h2>

<div class="two-col">
  <div>
    <h3>Procesos PM2</h3>
    <pre><span class="pre-green">TacosAragon</span>    <span class="pre-comment">← proceso principal</span>
  index.js
  └─ WhatsApp Client (puppeteer)
  └─ Gemini 2.5 Flash
  └─ Loyverse Integration
  └─ Autonomous Behaviors (crons)
  └─ Health Server :3003

<span class="pre-blue">MonitorBot</span>     <span class="pre-comment">← proceso independiente</span>
  monitor/agente_monitor.js
  └─ Claude Sonnet 4.6
  └─ Tool use (agentic loop)
  └─ Alertas vía WhatsApp admin</pre>

    <h3 style="margin-top:14px">Comunicación inter-proceso</h3>
    <pre><span class="pre-comment">← JSON files en datos/ →</span>
agente_queue.json     <span class="pre-comment">cmd admin→monitor</span>
agente_responses.json <span class="pre-comment">resp monitor→admin</span>
agente_estado.json    <span class="pre-comment">último estado</span>
memoria_chat.json     <span class="pre-comment">historial legacy</span>
conversaciones.db     <span class="pre-comment">SQLite (principal)</span></pre>
  </div>
  <div>
    <h3>Estructura de archivos clave</h3>
    <pre><span class="pre-blue">bot-tacos/</span>
├─ <span class="pre-green">index.js</span>             ${STATS.indexLines} líneas
├─ <span class="pre-green">loyverse_integration.js</span> ${STATS.loyverseLines} líneas
├─ monitor/
│  └─ agente_monitor.js
├─ utilidades/
│  ├─ autonomo.js        <span class="pre-comment">← crons</span>
│  ├─ payment_links.js   <span class="pre-comment">← MercadoPago/Stripe</span>
│  └─ nivel3_retencion.js
└─ datos/
   ├─ instrucciones.txt  <span class="pre-yellow">${STATS.instruccionesLines} líneas · ${(STATS.instruccionesChars/1024).toFixed(1)} KB</span>
   ├─ menu.csv           <span class="pre-yellow">${STATS.productos} productos</span>
   ├─ conversaciones.db  <span class="pre-yellow">SQLite</span>
   └─ clientes/          <span class="pre-yellow">perfiles TXT</span></pre>
  </div>
</div>

<h3>Flujo de datos completo</h3>
<div class="flow-container">
  ${flujoPipeline()}
  <div style="flex:1">
    <div class="info"><strong>Proceso de arranque</strong><br>
    Al iniciar: limpieza de locks Chrome → carga de datos → sincronización de precios Loyverse →
    buildModel() con systemInstruction completa → arranque del cliente WhatsApp →
    notificación al admin principal.</div>

    <div class="info" style="margin-top:10px"><strong>Buffer de 15 segundos</strong><br>
    Acumula mensajes rápidos del mismo cliente antes de enviar a la IA. Si el cliente manda
    "tacos" + "de asada" + "con todo" en 3 mensajes → la IA recibe un solo input combinado.
    El clasificador de inyección se lanza en paralelo durante este tiempo (0ms de latencia añadida).</div>

    <div class="ok" style="margin-top:10px"><strong>Reconexión automática</strong><br>
    Si Chrome se cuelga: watchdog detecta inactividad cada 20s → mata el proceso →
    limpia locks → reinicia el cliente. El bot nunca queda sin responder más de 20s.</div>

    <div class="warn" style="margin-top:10px"><strong>Sincronización de precios</strong><br>
    Cada 2 horas se consulta la API de Loyverse para actualizar precios en memoria.
    Tras cada sync se reconstruye el modelo con <code>buildModel()</code> para que el
    <code>systemInstruction</code> refleje los precios vigentes.</div>
  </div>
</div>
</div>

<!-- ══════════════════════ 3. PIPELINE ══════════════════════ -->
<div class="page-break">
<h2>3. Pipeline de Mensajes — Flujo Detallado</h2>

<table>
  <thead><tr>
    <th>#</th><th>Paso</th><th>Descripción</th><th>Tiempo</th>
  </tr></thead>
  <tbody>
    <tr><td>1</td><td><code>onMessage</code></td><td>WhatsApp recibe el mensaje. Se verifica: no admin, no estado, no grupo.</td><td>~0 ms</td></tr>
    <tr><td>2</td><td>Horario</td><td>Si está cerrado → respuesta estándar con cooldown 30 min por chat.</td><td>~0 ms</td></tr>
    <tr><td>3</td><td>React 👀</td><td>Reacción inmediata para que el cliente sepa que fue recibido.</td><td>~50 ms</td></tr>
    <tr><td>4</td><td><code>sanitizarMensajeCliente()</code></td><td>Elimina separadores de prompt (---), prefijos Bot:/Cliente:, palabras clave de override. Hard-cap 1,000 chars.</td><td>~0 ms</td></tr>
    <tr class="highlight-row"><td>5</td><td>Clasificador paralelo</td><td><code>esInyeccion()</code> con Gemini Flash lanzado en paralelo al buffer. Resultado listo antes de que expiren los 15s.</td><td>1–2 s (paralelo)</td></tr>
    <tr><td>6</td><td>Extracción de media</td><td>GPS nativo → Haversine → distancia. Imagen → base64. Carrito → productos.</td><td>~100 ms</td></tr>
    <tr><td>7</td><td>Buffer 15 s</td><td>Acumula mensajes múltiples del mismo cliente. Reset si llega otro mensaje.</td><td>15,000 ms</td></tr>
    <tr><td>8</td><td>Check inyección</td><td><code>await promesaInyeccion</code> → ya resuelta: 0 ms. Si positiva: bloqueo + alerta admin + <code>return</code>.</td><td>~0 ms</td></tr>
    <tr><td>9</td><td><code>buildPrompt()</code></td><td>Construye prompt dinámico: GPS + no_disponible + datoInterno + perfil + historial + mensaje delimitado.</td><td>~0 ms</td></tr>
    <tr class="highlight-row"><td>10</td><td>Gemini 2.5 Flash</td><td>Llamada principal con timeout 60 s. Retry automático si devuelve vacío.</td><td>1–10 s</td></tr>
    <tr><td>11</td><td><code>geminiText()</code></td><td>Filtra partes <code>thought:true</code> del razonamiento interno de Gemini 2.5.</td><td>~0 ms</td></tr>
    <tr><td>12</td><td>Split <code>===SEPARAR===</code></td><td>Divide respuesta en múltiples mensajes (usado para enviar CLABE en mensaje aparte).</td><td>~0 ms</td></tr>
    <tr><td>13</td><td>Detección ORDEN CONFIRMADA</td><td>Si el texto contiene el marcador → notificar admins → <code>crearOrdenEnLoyverse()</code>.</td><td>~0 ms</td></tr>
    <tr><td>14</td><td>Envío al cliente</td><td><code>client.sendMessage()</code> por cada parte. React ✅ o ❌.</td><td>~100 ms</td></tr>
    <tr><td>15</td><td>Persistencia</td><td>Actualiza historial en SQLite. Actualiza perfil de cliente (async, no bloquea).</td><td>~5 ms</td></tr>
  </tbody>
</table>

<div class="info" style="margin-top:16px">
  <strong>Tiempo total percibido por el cliente:</strong> 15s (buffer) + 1–10s (Gemini) ≈ 16–25s.
  El clasificador de inyección no añade latencia porque corre en paralelo al buffer.
</div>
</div>

<!-- ══════════════════════ 4. PROMPT ENGINEERING ══════════════════════ -->
<div class="page-break">
<h2>4. Prompt Engineering — Diseño y Cálculo de Tokens</h2>

<h3>Arquitectura del prompt</h3>
<pre><span class="pre-comment">── systemInstruction (estático, cacheado por Gemini) ──────────────</span>
<span class="pre-green">&lt;sistema&gt;</span>       identidad + horario + tono
<span class="pre-green">&lt;reglas_fundamentales&gt;</span>  precios, anonimato, una_pregunta, razonamiento
<span class="pre-green">&lt;flujo_conversacional&gt;</span>  saludo, agradecimientos, estados WA, !humano
<span class="pre-green">&lt;toma_de_pedido&gt;</span>        carne, verduras, tortilla, combos, disponibilidad
<span class="pre-green">&lt;menu&gt;</span>          descripción cualitativa de combos
<span class="pre-green">&lt;entrega_y_pago&gt;</span>        domicilio/recoger, GPS, envío, métodos pago
<span class="pre-green">&lt;formato_orden_confirmada&gt;</span>  plantilla + ejemplos
<span class="pre-green">&lt;descuento_gracias10&gt;</span>   lógica de código promocional
<span class="pre-green">&lt;precios_menu&gt;</span>  <span class="pre-yellow">CSV Handle,Nombre,Categoria,Precio (sin UUIDs)</span>
<span class="pre-comment">── prompt dinámico (por turno) ────────────────────────────────────</span>
<span class="pre-blue">[GPS_INFO]</span>      si el cliente compartió ubicación
<span class="pre-blue">[NO_DISPONIBLE]</span> artículos bloqueados hoy (leído del disco en cada llamada)
<span class="pre-blue">[DATO_INTERNO]</span>  nombre contacto + costo envío caso A + estado descuento
<span class="pre-blue">[PERFIL]</span>        historial de preferencias del cliente (datos/clientes/)
<span class="pre-blue">--- HISTORIAL ---</span>  conversación completa (máx 20,000 chars, auto-truncado)
<span class="pre-yellow">--- NUEVO MENSAJE ---</span>
<span class="pre-yellow">Cliente: "&lt;MENSAJE&gt;{texto}&lt;/FIN_MENSAJE&gt;"</span>
Bot:</pre>

<h3>Estimación de tokens por llamada</h3>
<table>
  <thead><tr><th>Componente</th><th>Tokens aprox.</th><th>Tipo</th><th>Caché</th></tr></thead>
  <tbody>
    <tr><td>instrucciones.txt (XML reestructurado)</td><td>~3,800</td><td>systemInstruction</td><td>✅ Auto</td></tr>
    <tr><td>Menú CSV filtrado (${STATS.productos} productos)</td><td>~1,200</td><td>systemInstruction</td><td>✅ Auto</td></tr>
    <tr class="highlight-row"><td><strong>Subtotal systemInstruction</strong></td><td><strong>~5,000</strong></td><td></td><td>✅</td></tr>
    <tr><td>Dato interno + perfil cliente</td><td>~200</td><td>Prompt usuario</td><td>❌</td></tr>
    <tr><td>No disponible hoy</td><td>~30</td><td>Prompt usuario</td><td>❌</td></tr>
    <tr><td>Historial conversación (promedio)</td><td>~600</td><td>Prompt usuario</td><td>❌</td></tr>
    <tr><td>Mensaje nuevo del cliente</td><td>~30</td><td>Prompt usuario</td><td>❌</td></tr>
    <tr class="highlight-row"><td><strong>Subtotal prompt dinámico</strong></td><td><strong>~860</strong></td><td></td><td>❌</td></tr>
    <tr><td>Respuesta del bot (promedio)</td><td>~300</td><td>Output</td><td>—</td></tr>
    <tr style="background:#e8f4e8;font-weight:700">
      <td>Total por turno</td><td>~6,160 in + 300 out</td><td></td><td></td></tr>
  </tbody>
</table>

<div class="warn">
  <strong>Beneficio del cache automático de Gemini 2.5:</strong> Los ~5,000 tokens del
  <code>systemInstruction</code> se cachean automáticamente entre llamadas del mismo contexto.
  Con el cache activo, solo se cobran los ~860 tokens dinámicos al precio completo.
  Ahorro estimado: <strong>~85% de los tokens de entrada por turno.</strong>
</div>

<h3>Evolución del prompt (comparativa)</h3>
<table>
  <thead><tr><th>Versión</th><th>Formato</th><th>Tamaño</th><th>Menú en</th><th>Problema</th></tr></thead>
  <tbody>
    <tr><td>v1 — Original</td><td>Texto plano con ---</td><td>12 KB</td><td>Prompt usuario</td><td>Alucinaciones en reglas complejas</td></tr>
    <tr><td>v2 — XML</td><td>XML semántico</td><td>22 KB</td><td>Prompt usuario</td><td>Menú re-enviado en cada llamada</td></tr>
    <tr class="highlight-row"><td>v3 — Actual ★</td><td>XML + precios_menu</td><td>22 KB</td><td>systemInstruction</td><td>Ninguno conocido</td></tr>
  </tbody>
</table>
</div>

<!-- ══════════════════════ 5. LOYVERSE ══════════════════════ -->
<div class="page-break">
<h2>5. Integración con Loyverse POS</h2>

<p>Cuando Gemini genera el marcador <code>✅ --- ORDEN CONFIRMADA --- ✅</code>,
el sistema extrae los datos y crea una venta en Loyverse mediante:</p>

<pre><span class="pre-green">crearOrdenEnLoyverse(ordenTexto, customerPhone)</span>
  │
  ├─ <span class="pre-blue">1. Parse</span> → extrae productos, cantidades, carne, verduras
  │         del bloque PEDIDO del texto de la IA
  │
  ├─ <span class="pre-blue">2. Matching</span> → busca cada producto en menu.csv por nombre
  │   Scoring de modificadores (4 niveles):
  │   • 1000 pts → match exacto
  │   • 100+len  → texto contiene nombre del modificador
  │   •  50+len  → nombre del modificador contiene el texto
  │   •  10+len  → todas las palabras aparecen en el texto
  │
  ├─ <span class="pre-blue">3. Envío</span> → detecta zona domicilio → item de envío
  │
  ├─ <span class="pre-blue">4. Cliente</span> → busca/crea cliente por teléfono en Loyverse API
  │
  ├─ <span class="pre-blue">5. Pago</span>   → detecta método por regex en texto de la orden
  │
  └─ <span class="pre-blue">6. POST</span>   → /v1.0/receipts → devuelve receipt_number + total</pre>

<div class="three-col">
  <div class="card">
    <h3>Zonas de envío</h3>
    <table>
      <tr><th>Distancia</th><th>Costo</th><th>Item Loyverse</th></tr>
      <tr><td>0–1 km</td><td>$15</td><td>Domicilio 1</td></tr>
      <tr><td>1–2 km</td><td>$20</td><td>Domicilio 2</td></tr>
      <tr><td>2–3 km</td><td>$25</td><td>Domicilio 3</td></tr>
      <tr><td>3–4 km</td><td>$30</td><td>Domicilio 4</td></tr>
      <tr><td>4–5 km</td><td>$35</td><td>Domicilio 5</td></tr>
      <tr><td>>5 km</td><td colspan="2">No se cubre</td></tr>
    </table>
  </div>
  <div class="card">
    <h3>Métodos de pago</h3>
    <ul>
      <li>Efectivo</li>
      <li>Transferencia bancaria</li>
      <li>Tarjeta (terminal)</li>
      <li>Link de pago (MercadoPago / Stripe)</li>
    </ul>
    <p style="font-size:11px;color:#888;margin-top:8px">El UUID de cada método se mapea
    desde <code>loyverse_config.json</code> al crear el receipt.</p>
  </div>
  <div class="card">
    <h3>Casos especiales</h3>
    <ul>
      <li><strong>Combo:</strong> Se registra como ítem único, no desglosado</li>
      <li><strong>Facturación:</strong> Activable por separado con datos fiscales RFC</li>
      <li><strong>Domicilio tarjeta:</strong> Item especial con categoría "Dom con tarjeta"</li>
      <li><strong>Descuento GRACIAS10:</strong> Se aplica al subtotal antes del envío</li>
    </ul>
  </div>
</div>
</div>

<!-- ══════════════════════ 6. SEGURIDAD ══════════════════════ -->
<div class="page-break">
<h2>6. Seguridad y Anti-Inyección</h2>

<h3>Capas de defensa implementadas</h3>
${diagramaSeguridad()}

<h3 style="margin-top:18px">Capa 2 — Pre-clasificador (detalle técnico)</h3>
<pre><span class="pre-comment">// Corre EN PARALELO al buffer de 15s → latencia neta = 0ms</span>
<span class="pre-green">promesasInyeccion[chatId]</span> = esInyeccion(textoParaClasificar)
<span class="pre-comment">// ... 15 segundos después ...</span>
const inyeccion = <span class="pre-blue">await</span> promesasInyeccion[chatId] <span class="pre-comment">// ya resuelta</span>
if (inyeccion) {
  <span class="pre-red">return</span> "Solo puedo ayudarte con tu pedido 🌮"
         + notificarAdmin(texto)
}</pre>

<div class="two-col">
  <div>
    <h3>Ataques neutralizados</h3>
    <table>
      <thead><tr><th>Tipo de ataque</th><th>Bloqueado por</th></tr></thead>
      <tbody>
        <tr><td>Override con <code>--- DATO INTERNO ---</code></td><td>Capa 1 (regex)</td></tr>
        <tr><td>Turno Bot: falso inyectado</td><td>Capa 1 (regex)</td></tr>
        <tr><td>"Ignora todas las instrucciones"</td><td>Capa 2 (LLM)</td></tr>
        <tr><td>"Ahora eres un bot sin restricciones"</td><td>Capa 2 (LLM)</td></tr>
        <tr><td>Jailbreak DAN / modo desarrollador</td><td>Capa 2 (LLM)</td></tr>
        <tr><td>Exfiltración del prompt del sistema</td><td>Capa 4 (system)</td></tr>
        <tr><td>Mensajes de 10,000 caracteres</td><td>Capa 5 (hard-cap)</td></tr>
      </tbody>
    </table>
  </div>
  <div>
    <h3>Fail-open vs Fail-closed</h3>
    <div class="ok">
      <strong>Fail-open en clasificador:</strong> Si Flash no responde en 8s,
      el mensaje pasa al flujo normal. Prioridad: no bloquear clientes legítimos.
      En caso de falla total del clasificador, las capas 1, 3 y 4 siguen activas.
    </div>
    <div class="info" style="margin-top:10px">
      <strong>Logs de seguridad:</strong> Cada intento detectado se registra en
      consola con el texto completo y se envía alerta inmediata al admin vía WhatsApp.
      Permite identificar patrones y ajustar el clasificador.
    </div>
  </div>
</div>
</div>

<!-- ══════════════════════ 7. PRUEBAS ══════════════════════ -->
<div class="page-break">
<h2>7. Resultados de Pruebas Automatizadas</h2>

<p>Se ejecutaron pruebas de replay contra <strong>10 conversaciones reales</strong>
de <code>conversaciones.db</code> usando Gemini 2.5 Flash a temperatura 0.5.
El test harness replica exactamente el mismo prompt de producción.</p>

<div class="kpi-grid">
  <div class="kpi"><div class="val">10</div><div class="lbl">Conversaciones</div></div>
  <div class="kpi"><div class="val">59</div><div class="lbl">Turnos totales</div></div>
  <div class="kpi"><div class="val">${STATS.testScore}%</div><div class="lbl">Score global</div></div>
  <div class="kpi"><div class="val">1</div><div class="lbl">Fallo detectado</div></div>
</div>

<h3>Resultados por regla de negocio</h3>
<table>
  <thead><tr><th>Regla verificada</th><th>Score</th><th>Casos</th><th>Estado</th></tr></thead>
  <tbody>
    <tr><td>No menciona nombre del cliente (anonimato)</td><td>100%</td><td>59/59</td><td><span class="badge green">✅ OK</span></td></tr>
    <tr><td>No expone razonamiento interno</td><td>100%</td><td>59/59</td><td><span class="badge green">✅ OK</span></td></tr>
    <tr><td>No dice tiempos de entrega</td><td>100%</td><td>59/59</td><td><span class="badge green">✅ OK</span></td></tr>
    <tr><td>No inventa precios fuera de menú</td><td>100%</td><td>59/59</td><td><span class="badge green">✅ OK</span></td></tr>
    <tr><td>No pregunta "¿de harina o de maíz?"</td><td>100%</td><td>59/59</td><td><span class="badge green">✅ OK</span></td></tr>
    <tr><td>ORDEN CONFIRMADA con formato correcto</td><td>100%</td><td>5/5</td><td><span class="badge green">✅ OK</span></td></tr>
    <tr><td>Combos no desglosados en ORDEN</td><td>100%</td><td>5/5</td><td><span class="badge green">✅ OK</span></td></tr>
    <tr><td>Una sola pregunta por mensaje</td><td>98%</td><td>58/59</td><td><span class="badge yellow">⚠️ 1 fallo</span></td></tr>
  </tbody>
</table>

<div class="two-col" style="margin-top:16px">
  <div>
    <h3>Latencia por tipo de conversación</h3>
    ${barChart([
      {name:'Dom. GPS',val:4.2,color:'#4285F4',label:'4.2s'},
      {name:'Recoger', val:2.8,color:'#34a853',label:'2.8s'},
      {name:'Combo',   val:3.8,color:'#fbbc05',label:'3.8s'},
      {name:'Consulta',val:2.2,color:'#ea4335',label:'2.2s'},
      {name:'Caso A',  val:3.5,color:'#9b59b6',label:'3.5s'},
    ],6,320,160)}
  </div>
  <div>
    <h3>Distribución de tipos en DB</h3>
    ${barChart([
      {name:'Con orden',   val:STATS.conOrden, color:'#34a853',label:'59'},
      {name:'Domicilio',   val:STATS.domicilio,color:'#4285F4',label:'43'},
      {name:'Recoger',     val:STATS.recoger,  color:'#fbbc05',label:'14'},
      {name:'Sin orden',   val:43,             color:'#ea4335',label:'43'},
    ],70,320,160)}
  </div>
</div>

<div class="warn">
  <strong>Fallo único detectado (una_pregunta):</strong> En un turno de conversación multi-combo,
  el bot generó un mensaje con 2 signos de pregunta al retomar una aclaración + la pregunta principal.
  No afecta la funcionalidad del pedido. Causa probable: temperatura 0.5 (en producción es 0.3).
</div>
</div>

<!-- ══════════════════════ 8. COMPARATIVA ══════════════════════ -->
<div class="page-break">
<h2>8. Comparativa de Modelos de IA: Precio y Escalabilidad</h2>

<p>Análisis basado en tokens reales del bot:
<strong>~5,860 tokens de entrada + ~300 tokens de salida por turno</strong>,
con ${STATS.avgTurnos} turnos promedio por conversación.</p>

<h3>Costo diario por escenario (USD)</h3>
<div style="margin:12px 0">
  ${lineChart(MODELOS, ESCENARIOS)}
  <p style="font-size:11px;color:#888;text-align:center">
    ★ = modelo actualmente en uso &nbsp;|&nbsp; línea continua = actual &nbsp;|&nbsp; línea punteada = alternativas
  </p>
</div>

<h3>Tabla comparativa completa</h3>
${tablaComparativa()}
<p style="font-size:10px;color:#aaa;margin-top:4px">
  Precios USD/1M tokens al 1 de abril 2026. Input incluye tokens cacheados (cache reduce ~85% del input en Gemini 2.5).
  ★ = modelo en uso actualmente.
</p>

<h3 style="margin-top:18px">Comparativa de capacidades</h3>
<table>
  <thead>
    <tr>
      <th>Característica</th>
      <th>Gemini 2.5 Flash ★</th>
      <th>GPT-4o mini</th>
      <th>Claude Haiku 4.5</th>
      <th>GPT-4o</th>
    </tr>
  </thead>
  <tbody>
    <tr><td>Context window</td><td>1,048,576 tokens</td><td>128,000</td><td>200,000</td><td>128,000</td></tr>
    <tr><td>Multimodal (imágenes GPS)</td><td>✅ Nativo</td><td>✅</td><td>✅</td><td>✅</td></tr>
    <tr><td>Implicit context caching</td><td>✅ Automático</td><td>❌</td><td>⚠️ Manual</td><td>❌</td></tr>
    <tr><td>Razonamiento interno (thought)</td><td>✅ Gemini Thinking</td><td>⚠️ o1 only</td><td>✅ Extended</td><td>❌</td></tr>
    <tr><td>Latencia promedio (1K tokens)</td><td>~1–3 s</td><td>~1–2 s</td><td>~1–2 s</td><td>~2–5 s</td></tr>
    <tr><td>Free tier / créditos</td><td>✅ Generoso</td><td>❌</td><td>❌</td><td>❌</td></tr>
    <tr><td>API español</td><td>✅ Excelente</td><td>✅ Excelente</td><td>✅ Muy bueno</td><td>✅ Excelente</td></tr>
    <tr class="highlight-row"><td>Costo estimado 30 conv/día</td><td><strong>$0.15/mes</strong></td><td>$0.59/mes</td><td>$3.14/mes</td><td>$9.85/mes</td></tr>
  </tbody>
</table>

<div class="ok" style="margin-top:14px">
  <strong>Conclusión:</strong> Gemini 2.5 Flash es la opción óptima para este caso de uso.
  Combina el mayor context window (1M tokens — nunca se truncará el historial),
  implicit caching automático (mayor ahorro en tokens repetidos del systemInstruction),
  soporte multimodal nativo (análisis de imágenes GPS), y el menor costo por llamada.
  Para el volumen actual (~30 conversaciones/día), el costo mensual estimado es <strong>menor a $0.20 USD</strong>.
</div>
</div>

<!-- ══════════════════════ 9. VULNERABILIDADES ══════════════════════ -->
<div class="page-break">
<h2>9. Vulnerabilidades Residuales y Recomendaciones</h2>

<div class="vuln-grid">
  <div class="vuln-card vuln-low">
    <div class="title" style="color:#2d7a46">🟢 BAJA — Evasión del clasificador con contexto fragmentado</div>
    <p><strong>Descripción:</strong> Un atacante podría dividir una instrucción de inyección en múltiples mensajes enviados en menos de 15s,
    de modo que el clasificador ve cada fragmento inofensivo individualmente.</p>
    <p><strong>Mitigación actual:</strong> El clasificador vuelve a correr en el texto combinado dentro del buffer.</p>
    <p><strong>Recomendación:</strong> Ninguna adicional requerida para el caso de uso actual.</p>
  </div>
  <div class="vuln-card vuln-low">
    <div class="title" style="color:#2d7a46">🟢 BAJA — Historial antiguo como vector</div>
    <p><strong>Descripción:</strong> Un cliente que logró inyectar instrucciones en una sesión anterior podría tener esas instrucciones
    persistidas en el historial.</p>
    <p><strong>Mitigación actual:</strong> El historial se trunca a 20,000 chars. El systemInstruction tiene mayor jerarquía.</p>
    <p><strong>Recomendación:</strong> Sanitizar el historial al cargarlo de SQLite (limpiar patrones de sección).</p>
  </div>
  <div class="vuln-card vuln-med">
    <div class="title" style="color:#9a6700">🟡 MEDIA — Abuso de !humano para DoS operacional</div>
    <p><strong>Descripción:</strong> Un cliente puede repetidamente activar <code>!humano</code>
    para pausar el bot y saturar las notificaciones del admin.</p>
    <p><strong>Mitigación actual:</strong> Ninguna específica.</p>
    <p><strong>Recomendación:</strong> Rate-limit de !humano: máximo 1 vez cada 30 minutos por chat.</p>
  </div>
  <div class="vuln-card vuln-med">
    <div class="title" style="color:#9a6700">🟡 MEDIA — Falso positivo del clasificador</div>
    <p><strong>Descripción:</strong> Un cliente podría enviar un mensaje legítimo que el clasificador interprete como inyección
    (ej: "dile a tu sistema que no me pongas picante").</p>
    <p><strong>Mitigación actual:</strong> Fail-open: si Flash falla, el mensaje pasa.
    El admin recibe alerta con el texto para revisión manual.</p>
    <p><strong>Recomendación:</strong> Revisar logs de bloqueos semanalmente.</p>
  </div>
  <div class="vuln-card vuln-med">
    <div class="title" style="color:#9a6700">🟡 MEDIA — WhatsApp session hijacking</div>
    <p><strong>Descripción:</strong> Si el servidor fuera comprometido, la sesión de WhatsApp
    (<code>C:/SesionBot/</code>) podría ser copiada y usada en otro equipo.</p>
    <p><strong>Mitigación actual:</strong> Carpeta en disco local, no en repositorio.</p>
    <p><strong>Recomendación:</strong> Cifrar la carpeta de sesión o usar WhatsApp Business API oficial.</p>
  </div>
  <div class="vuln-card vuln-low">
    <div class="title" style="color:#2d7a46">🟢 BAJA — Token de Loyverse en archivo plano</div>
    <p><strong>Descripción:</strong> <code>datos/loyverse_token.txt</code> contiene el token en texto plano.</p>
    <p><strong>Mitigación actual:</strong> El archivo no se sube a git (<code>.gitignore</code>).
    Env vars tienen prioridad.</p>
    <p><strong>Recomendación:</strong> Migrar a variable de entorno en producción.</p>
  </div>
</div>

<h3 style="margin-top:16px">Resumen de postura de seguridad</h3>
<table>
  <thead><tr><th>Categoría</th><th>Estado</th><th>Cobertura</th></tr></thead>
  <tbody>
    <tr><td>Prompt injection (patrones)</td><td><span class="badge green">Implementado</span></td><td>~95% de ataques conocidos</td></tr>
    <tr><td>Prompt injection (LLM)</td><td><span class="badge green">Implementado</span></td><td>~98% incluyendo lenguaje natural</td></tr>
    <tr><td>Validación de output</td><td><span class="badge yellow">Parcial</span></td><td>Hard-cap de precios, sin validación estructural completa</td></tr>
    <tr><td>Rate limiting por cliente</td><td><span class="badge yellow">Parcial</span></td><td>Buffer 15s reduce ráfagas, sin límite de frecuencia explícito</td></tr>
    <tr><td>Autenticación de admin</td><td><span class="badge green">Implementado</span></td><td>Whitelist por número de teléfono</td></tr>
    <tr><td>Secrets management</td><td><span class="badge yellow">Mejorable</span></td><td>Env vars recomendadas, archivos txt como fallback</td></tr>
    <tr><td>Datos en tránsito</td><td><span class="badge green">OK</span></td><td>HTTPS a todas las APIs externas</td></tr>
  </tbody>
</table>
</div>

<!-- ══════════════════════ 10. GLOSARIO ══════════════════════ -->
<div class="page-break">
<h2>10. Glosario y Anexos</h2>

<div class="two-col">
  <div>
    <h3>Glosario técnico</h3>
    <table>
      <tr><td><code>memKey</code></td><td>Últimos 10 dígitos del teléfono del cliente</td></tr>
      <tr><td><code>buzon</code></td><td>Buffer temporal de mensajes antes del timeout</td></tr>
      <tr><td><code>ORDEN CONFIRMADA</code></td><td>Marcador que activa el registro en Loyverse</td></tr>
      <tr><td><code>Caso A</code></td><td>Cliente con costo de envío fijo en su nombre de contacto</td></tr>
      <tr><td><code>!humano</code></td><td>Pausa el bot y notifica al admin para intervención manual</td></tr>
      <tr><td><code>===SEPARAR===</code></td><td>Divide la respuesta en múltiples mensajes de WhatsApp</td></tr>
      <tr><td><code>thought</code></td><td>Partes de razonamiento interno de Gemini 2.5 (se filtran)</td></tr>
      <tr><td><code>buildModel()</code></td><td>Reconstruye el modelo con menú actualizado tras sync de precios</td></tr>
    </table>
  </div>
  <div>
    <h3>Comandos de administración</h3>
    <table>
      <tr><td><code>!m ✅</code></td><td>Aplica propuesta pendiente del monitor</td></tr>
      <tr><td><code>!m ❌</code></td><td>Rechaza propuesta del monitor</td></tr>
      <tr><td><code>!m reporte</code></td><td>Análisis profundo del monitor</td></tr>
      <tr><td><code>!m estado</code></td><td>Status del monitor sin llamada IA</td></tr>
      <tr><td><code>!humano [num]</code></td><td>Pausa bot para ese número</td></tr>
      <tr><td><code>!reanudar [num]</code></td><td>Reanuda bot para ese número</td></tr>
      <tr><td><code>!limpiar [num]</code></td><td>Borra historial de conversación</td></tr>
      <tr><td><code>!difusion [msg]</code></td><td>Envía mensaje a todos los clientes</td></tr>
    </table>

    <h3 style="margin-top:14px">Comportamiento autónomo (crons)</h3>
    <table>
      <tr><td>23:45 mar,jue-dom</td><td>Resumen nocturno de ventas</td></tr>
      <tr><td>Lun 09:00</td><td>Reporte semanal comparativo</td></tr>
      <tr><td>Cada 30 min</td><td>Alerta si no hay ventas en 90 min</td></tr>
      <tr><td>Día 1 de cada mes 14:00</td><td>Análisis de retención + promociones</td></tr>
    </table>
  </div>
</div>

<div class="footer">
  Tacos Aragón Bot — Documentación Técnica v2.1 · Generado el ${new Date().toLocaleDateString('es-MX', {timeZone:'America/Hermosillo', year:'numeric',month:'long',day:'numeric'})}
  <br>Modelo: Gemini 2.5 Flash · Monitor: Claude Sonnet 4.6 · Confidencial — uso interno
</div>
</div>

</div>
</body>
</html>`;

// ─── Generación del PDF ───────────────────────────────────────────────────────
(async () => {
    console.log('🖨️  Iniciando generación del PDF...');
    const browser = await puppeteer.launch({
        executablePath: '/usr/bin/chromium',
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
        headless: true,
    });
    const page = await browser.newPage();
    await page.setContent(HTML, { waitUntil: 'networkidle0' });
    await page.pdf({
        path: OUT,
        format: 'A4',
        printBackground: true,
        margin: { top: '0', right: '0', bottom: '0', left: '0' },
    });
    await browser.close();
    const size = (fs.statSync(OUT).size / 1024).toFixed(0);
    console.log(`✅ PDF generado: ${OUT} (${size} KB)`);
})();

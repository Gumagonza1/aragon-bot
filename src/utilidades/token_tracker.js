/**
 * utilidades/token_tracker.js — Acumula tokens consumidos por Gemini por día y modelo.
 * Expone stats vía getStats() para el health endpoint.
 */

'use strict';

const fs   = require('fs');
const path = require('path');

// Configurable solo para poder probar sin escribir sobre los datos reales.
const ARCHIVO = process.env.TOKEN_USAGE_FILE
  || path.join(__dirname, '../..', 'datos', 'token_usage.json');
const TZ_OFFSET_MS = -7 * 60 * 60 * 1000;

function hoyLocal() {
  return new Date(Date.now() + TZ_OFFSET_MS).toISOString().slice(0, 10);
}

// Campos de un registro diario por modelo. `cached` se agregó después, así que
// los archivos ya guardados no lo traen: sumar sobre undefined da NaN, que se
// serializa como null y deja el histórico inservible. Por eso todo pasa por
// normalizarEntrada() antes de tocarse.
const CAMPOS = ['calls', 'prompt', 'cached', 'completion', 'thoughts'];

function entradaVacia() {
  const e = {};
  for (const c of CAMPOS) e[c] = 0;
  return e;
}

function normalizarEntrada(entry) {
  for (const c of CAMPOS) {
    if (typeof entry[c] !== 'number' || !Number.isFinite(entry[c])) entry[c] = 0;
  }
  return entry;
}

let datos = {};

// Cargar datos existentes
try {
  datos = JSON.parse(fs.readFileSync(ARCHIVO, 'utf8'));
} catch { datos = {}; }

let writeTimer = null;

function guardar() {
  if (writeTimer) return;
  writeTimer = setTimeout(() => {
    writeTimer = null;
    try { fs.writeFileSync(ARCHIVO, JSON.stringify(datos, null, 2)); } catch {}
  }, 5000);
}

/**
 * Registra tokens de una respuesta de Gemini.
 * @param {string} modelo - 'pro' o 'flash'
 * @param {object} result - resultado de generateContent()
 */
function registrar(modelo, result) {
  try {
    const meta = result?.usageMetadata || result?.response?.usageMetadata;
    if (!meta) return;

    const fecha = hoyLocal();
    if (!datos[fecha]) datos[fecha] = {};
    if (!datos[fecha][modelo]) datos[fecha][modelo] = entradaVacia();

    const entry = normalizarEntrada(datos[fecha][modelo]);
    entry.calls      += 1;
    entry.prompt     += meta.promptTokenCount || 0;
    // promptTokenCount YA INCLUYE lo que pegó en caché ("this is still the total
    // effective prompt size", dice el SDK). Se guarda aparte porque la entrada en
    // caché se factura ~10x más barata: lo que se cobra a tarifa completa es
    // prompt - cached. Sin este campo no hay forma de estimar el gasto real.
    entry.cached     += meta.cachedContentTokenCount || 0;
    entry.completion += meta.candidatesTokenCount || 0;
    entry.thoughts   += meta.thoughtsTokenCount || 0;

    guardar();
  } catch {}
}

/**
 * Stats de uso. Si no se pasa fecha, devuelve hoy.
 */
function getStats(fecha) {
  const f = fecha || hoyLocal();
  const dia = datos[f] || {};
  const pro   = normalizarEntrada({ ...(dia.pro   || {}) });
  const flash = normalizarEntrada({ ...(dia.flash || {}) });
  const cached = pro.cached + flash.cached;
  return {
    fecha: f,
    pro,
    flash,
    totalTokens: pro.prompt + pro.completion + pro.thoughts + flash.prompt + flash.completion + flash.thoughts,
    totalCalls:  pro.calls + flash.calls,
    cached,
    // Entrada que se factura a tarifa completa (el resto pegó en caché).
    promptSinCache: (pro.prompt - pro.cached) + (flash.prompt - flash.cached),
  };
}

/** Stats de los últimos N días */
function getHistorial(dias = 7) {
  const result = [];
  for (let i = 0; i < dias; i++) {
    const d = new Date(Date.now() + TZ_OFFSET_MS - i * 86400000);
    result.push(getStats(d.toISOString().slice(0, 10)));
  }
  return result;
}

// Limpiar datos de más de 90 días
function limpiar() {
  const limite = new Date(Date.now() + TZ_OFFSET_MS - 90 * 86400000).toISOString().slice(0, 10);
  for (const f of Object.keys(datos)) {
    if (f < limite) delete datos[f];
  }
  guardar();
}
limpiar();

// Flush al salir
process.on('exit', () => {
  try { fs.writeFileSync(ARCHIVO, JSON.stringify(datos, null, 2)); } catch {}
});

module.exports = { registrar, getStats, getHistorial };

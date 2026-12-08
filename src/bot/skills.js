'use strict';

/**
 * skills.js
 * Parsea instrucciones.txt por sus XML tags de primer nivel y retorna
 * solo las secciones relevantes según el paso actual de la conversación.
 * También carga reglas del monitor (datos/reglas_monitor.txt) y
 * descuentos activos (datos/descuentos.txt).
 */

const fs   = require('fs');
const path = require('path');
const descuentos = require('./descuentos');

const INSTR_PATH   = path.join(__dirname, '../../datos', 'instrucciones.txt');
const DESC_PATH    = path.join(__dirname, '../../datos', 'descuentos.txt');
const MONITOR_PATH = path.join(__dirname, '../../datos', 'reglas_monitor.txt');

// Cache de secciones parseadas (se carga una sola vez)
let _secciones = null;
// Cache de reglas monitor por sección (se recarga cada vez — archivo pequeño)
let _reglasMonitor = null;
let _reglasMonitorMtime = 0;

/**
 * Parsea instrucciones.txt y descuentos.txt, extrae cada bloque XML de primer nivel.
 */
function parsearSecciones() {
  let texto = fs.readFileSync(INSTR_PATH, 'utf8');

  // Cargar descuentos activos si el archivo existe
  try {
    // Sin los comentarios: el de arriba del archivo menciona <descuentos_activos>
    // y el bloque empezaba ahí, llevándose la plantilla como si fuera un descuento.
    const activos = descuentos.bloqueActivos(fs.readFileSync(DESC_PATH, 'utf8'));
    if (activos) texto += '\n' + activos;
  } catch {}

  const secciones = {};

  // Bloques <tag>...</tag> de primer nivel (no anidados con el mismo nombre)
  const re = /<([a-z][a-z_0-9]*)>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = re.exec(texto)) !== null) {
    const nombre = m[1].toLowerCase();
    if (!secciones[nombre]) {
      secciones[nombre] = m[0];
    }
  }

  return secciones;
}

function getSecciones() {
  if (!_secciones) _secciones = parsearSecciones();
  return _secciones;
}

/**
 * Carga reglas del monitor agrupadas por sección (pedido, entrega, pago, saludo, general).
 * Recarga si el archivo cambió desde la última lectura.
 */
function getReglasMonitor() {
  try {
    const mtime = fs.statSync(MONITOR_PATH).mtimeMs;
    if (_reglasMonitor && mtime === _reglasMonitorMtime) return _reglasMonitor;
    _reglasMonitorMtime = mtime;
  } catch { return {}; }

  const agrupadas = { general: [], saludo: [], pedido: [], entrega: [], pago: [] };
  try {
    const txt = fs.readFileSync(MONITOR_PATH, 'utf8');
    const activas = txt.match(/<reglas_activas>([\s\S]*?)<\/reglas_activas>/i);
    if (!activas) return (_reglasMonitor = agrupadas);

    const re = /<regla\s[^>]*?seccion="([^"]*)"[^>]*>([\s\S]*?)<\/regla>/gi;
    let m;
    while ((m = re.exec(activas[1])) !== null) {
      const sec = m[1].toLowerCase();
      const texto = m[0];
      if (agrupadas[sec]) agrupadas[sec].push(texto);
      else agrupadas.general.push(texto);
    }
  } catch {}

  _reglasMonitor = agrupadas;
  return agrupadas;
}

/**
 * Retorna las reglas del monitor relevantes para un paso dado.
 */
function reglasParaPaso(paso) {
  const rm = getReglasMonitor();
  const partes = [...(rm.general || [])];

  switch (paso) {
    case 'saludo':        partes.push(...(rm.saludo  || [])); break;
    case 'pedido':        partes.push(...(rm.pedido  || [])); break;
    case 'entrega':       partes.push(...(rm.entrega || [])); break;
    case 'pago':
    case 'post_confirmacion': partes.push(...(rm.pago || [])); break;
  }

  if (!partes.length) return '';
  return '<reglas_monitor>\n' + partes.join('\n') + '\n</reglas_monitor>';
}

/**
 * Detecta en qué paso está la conversación basándose en las últimas 8 líneas.
 */
function detectarPaso(historial) {
  const reciente = (historial || '').split('\n').slice(-8).join('\n').toLowerCase();

  // Historial vacío o solo saludo del cliente = primer contacto
  if (!reciente || /^(cliente:\s*)?(hola|buenas|hey|qué tal|buenos?|ola)\b/i.test(reciente.trim()))
    return 'saludo';

  if (/orden confirmada/.test(reciente)) return 'post_confirmacion';

  if (/¿con cuánto|con cuanto|transferencia|efectivo|tarjeta|link de pago|la cuenta suma|ta-da|el total|cuánto ser[ií]a/.test(reciente))
    return 'pago';

  if (/domicilio|a recoger|para recoger|tu\s+ubicaci[oó]n|comparte.*pin|pin.*whatsapp|📍|costo.*env[ií]|costo de env[ií]|km de distancia/.test(reciente))
    return 'entrega';

  if (/¿qué.*antoja|bienvenid|hola.*tac|el d[ií]a de hoy tenemos/.test(reciente) &&
      !/producto|carne|taco|combo|quesadilla|pellizcada/.test(reciente))
    return 'saludo';

  return 'pedido';
}

/**
 * Retorna las secciones de instrucciones.txt relevantes para el paso actual,
 * más reglas del monitor y descuentos si aplican.
 */
function getSkill(historial) {
  const s   = getSecciones();
  const paso = detectarPaso(historial);
  const reglasMon = reglasParaPaso(paso);

  // Secciones que se incluyen siempre (pequeñas, siempre relevantes)
  const nucleo = [
    s['sistema']                  || '',
    s['reglas_criticas']          || '',
    s['reglas_fundamentales']     || '',
    s['formato_json_respuesta']   || ''
  ].filter(Boolean).join('\n\n');

  let partes;
  switch (paso) {
    case 'saludo':
      partes = [nucleo, s['flujo_conversacional'] || ''];
      break;
    case 'pedido':
      partes = [nucleo, s['toma_de_pedido'] || '', s['menu'] || ''];
      break;
    case 'entrega':
      partes = [nucleo, s['entrega_y_pago'] || ''];
      break;
    case 'pago':
    case 'post_confirmacion':
      partes = [
        nucleo,
        s['formato_orden_confirmada'] || '',
        s['descuentos_activos']       || '',
        s['entrega_y_pago']           || ''
      ];
      break;
    default:
      partes = [nucleo, s['toma_de_pedido'] || ''];
  }

  // Agregar reglas del monitor al final (solo las del paso actual + generales)
  if (reglasMon) partes.push(reglasMon);

  return partes.filter(Boolean).join('\n\n');
}

/**
 * Retorna la lista de secciones disponibles (útil para debug).
 */
function listarSecciones() {
  return Object.keys(getSecciones());
}

module.exports = { getSkill, detectarPaso, listarSecciones };

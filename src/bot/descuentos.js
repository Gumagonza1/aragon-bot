'use strict';
// ─── LOS DESCUENTOS LOS CALCULA EL CÓDIGO ────────────────────────────────────
//
// Hasta el 8-dic-2026 la IA leía datos/descuentos.txt, decidía si el código
// seguía vigente y sacaba el porcentaje. Un porcentaje es una multiplicación, y
// eso no se le pide a un modelo (ver cuenta.js). Aquí se lee el mismo archivo:
// la IA solo dice qué código escribió el cliente, y el código revisa que exista,
// que siga vigente, y saca el monto sobre los alimentos (nunca sobre el envío).
//
// El archivo empieza con un comentario que menciona <descuentos_activos> y trae
// una <plantilla> con un código de ejemplo. Los comentarios se quitan ANTES de
// buscar el bloque: sin eso el "bloque activo" empezaba en el comentario y se
// llevaba la plantilla entera, con su NOMBRE_DEL_CODIGO al 10%.
//
// Se lee el archivo cada vez que se pide: así un código nuevo vale desde el
// siguiente pedido, sin reiniciar el bot.

const fs   = require('fs');
const path = require('path');

const RUTA_DESCUENTOS = path.join(__dirname, '../../datos', 'descuentos.txt');

// Culiacán está en GMT-7 todo el año (sin horario de verano).
const HORAS_DETRAS_DE_UTC = 7;

const MESES = {
  enero: 0, febrero: 1, marzo: 2, abril: 3, mayo: 4, junio: 5, julio: 6, agosto: 7,
  septiembre: 8, setiembre: 8, octubre: 9, noviembre: 10, diciembre: 11,
};

const sinComentarios = (t) => String(t || '').replace(/<!--[\s\S]*?-->/g, '');
const sinAcentos     = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * El bloque <descuentos_activos>…</descuentos_activos> sin comentarios, o '' si
 * no hay ningún descuento escrito adentro.
 */
function bloqueActivos(texto) {
  const m = sinComentarios(texto).match(/<descuentos_activos>([\s\S]*?)<\/descuentos_activos>/i);
  return m && m[1].trim() ? m[0] : '';
}

/**
 * "Válido hasta el 13 de marzo de 2026." → el primer instante del 14 de marzo
 * en Culiacán: el código vale todo el día que dice. null si no trae una fecha
 * que se pueda leer.
 */
function finDeVigencia(texto) {
  const m = sinAcentos(texto).toLowerCase()
    .match(/(\d{1,2})\s+de\s+([a-z]+)\s+(?:de|del)\s+(\d{4})/);
  if (!m || !(m[2] in MESES)) return null;
  const dia = parseInt(m[1], 10), mes = MESES[m[2]], anio = parseInt(m[3], 10);
  // "31 de febrero" no es una fecha: se descarta en vez de recorrerla a marzo.
  if (new Date(Date.UTC(anio, mes, dia)).getUTCMonth() !== mes) return null;
  return new Date(Date.UTC(anio, mes, dia + 1, HORAS_DETRAS_DE_UTC));
}

/**
 * Los descuentos escritos en el bloque activo.
 * Uno sin código o con un porcentaje fuera de 1–100 se ignora: mal llenado no
 * se aplica.
 * @returns {Array<{codigo:string, porcentaje:number, vigencia:string|null, hasta:Date|null}>}
 */
function leerActivos(texto) {
  const bloque = bloqueActivos(texto);
  if (!bloque) return [];
  const activos = [];
  for (const m of bloque.matchAll(/<(descuento_[a-z0-9_]+)>([\s\S]*?)<\/\1>/gi)) {
    const campo = (nombre) => {
      const c = m[2].match(new RegExp(`<${nombre}>([\\s\\S]*?)</${nombre}>`, 'i'));
      return c ? c[1].trim() : null;
    };
    const codigo     = (campo('codigo') || '').toUpperCase();
    const porcentaje = Number(String(campo('porcentaje') || '').replace(/[%\s]/g, ''));
    if (!codigo || !(porcentaje > 0 && porcentaje <= 100)) continue;
    const vigencia = campo('vigencia');
    activos.push({ codigo, porcentaje, vigencia, hasta: finDeVigencia(vigencia) });
  }
  return activos;
}

/** Los descuentos activos del archivo de datos ([] si no existe). */
function cargar(ruta = RUTA_DESCUENTOS) {
  try { return leerActivos(fs.readFileSync(ruta, 'utf8')); } catch { return []; }
}

/**
 * ¿Aplica el código que escribió el cliente?
 *
 * Una vigencia sin fecha legible SÍ aplica: el dueño lo puso en el bloque de
 * activos, que es como se activa un descuento. Se marca con motivo 'sin_fecha'
 * para que quede en el log.
 *
 * @returns {{aplica:boolean, codigo?:string, porcentaje?:number,
 *            motivo:null|'sin_codigo'|'no_existe'|'vencido'|'sin_fecha'}}
 */
function evaluar(codigo, { activos = cargar(), ahora = new Date() } = {}) {
  const pedido = String(codigo || '').trim().toUpperCase();
  if (!pedido) return { aplica: false, motivo: 'sin_codigo' };
  const d = activos.find(x => x.codigo === pedido);
  if (!d) return { aplica: false, codigo: pedido, motivo: 'no_existe' };
  if (d.hasta && ahora >= d.hasta) return { aplica: false, codigo: pedido, motivo: 'vencido' };
  return { aplica: true, codigo: d.codigo, porcentaje: d.porcentaje, motivo: d.hasta ? null : 'sin_fecha' };
}

/** El monto del descuento sobre los alimentos, redondeado al peso. */
function monto(subtotal, porcentaje) {
  const s = Math.max(0, Number(subtotal) || 0);
  const p = Math.min(100, Math.max(0, Number(porcentaje) || 0));
  return Math.round(s * p / 100);
}

module.exports = { bloqueActivos, finDeVigencia, leerActivos, cargar, evaluar, monto, RUTA_DESCUENTOS };

'use strict';

/**
 * horario.js — Horario del negocio, en un solo lugar.
 *
 * Antes esto vivía copiado en index.js, autonomo.js (3 crons), server.py y
 * instrucciones.txt. Cambiar un día implicaba tocar todo y siempre se olvidaba
 * alguno — pasó en jul-2026 (miércoles) y volvió a pasar. autonomo.js y el
 * prompt siguen con su propia copia (cron y texto no comparten módulo JS), pero
 * la lógica de "¿está abierto?" sale toda de aquí.
 *
 * Tacos Aragón abre **de martes a domingo** desde las 6:00 PM (GMT-7).
 * Descansa **solo el lunes**. El miércoles cerró de sep a oct-2026 y volvió a
 * abrir el 28-oct-2026.
 *
 * El BOT atiende hasta las 12:30 AM desde el 20-nov-2026 (la página y Rappi
 * siguen cerrando a las 11:59 PM, cada uno con su horario). Pasada la
 * medianoche sigue el servicio de la noche anterior: el domingo a las 00:15 del
 * lunes se atiende, y el lunes a las 00:15 del martes no (el lunes se descansa).
 */

const TZ = 'America/Hermosillo';

// getDay(): domingo=0, lunes=1, martes=2, miércoles=3, jueves=4, viernes=5, sábado=6.
const DIAS_CERRADOS = [1]; // solo lunes (el miércoles reabrió el 28-oct-2026)
const APERTURA = 18;          // 18:00
// Horas contadas desde la medianoche del día de servicio: 24.5 = 00:30 del día
// siguiente. Borde exclusivo: el último minuto abierto es el 00:29.
const CIERRE = 24.5;
const HORA_MS = 60 * 60 * 1000;

// Cierres puntuales (vacaciones, festivos). Fecha local YYYY-MM-DD.
const DIAS_CERRADO_ESPECIAL = [
  { fecha: '2026-04-01', motivo: 'Semana Santa' },
  { fecha: '2026-04-02', motivo: 'Semana Santa' },
];

/** Date cuyos campos (getDay/getHours/getDate) reflejan la hora de Culiacán, sea cual sea el TZ del proceso. */
function enCuliacan(fecha = new Date()) {
  return new Date(fecha.toLocaleString('en-US', { timeZone: TZ }));
}

function _fechaISO(d) {
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** Devuelve {fecha, motivo} si hoy es un cierre puntual, o null. */
function diaCerradoEspecial(fecha = new Date()) {
  const iso = _fechaISO(enCuliacan(fecha));
  return DIAS_CERRADO_ESPECIAL.find((d) => d.fecha === iso) || null;
}

/** True si el día de la semana es día de operación (no mira la hora). */
function esDiaAbierto(fecha = new Date()) {
  return !DIAS_CERRADOS.includes(enCuliacan(fecha).getDay());
}

/**
 * El servicio al que pertenece este momento: pasada la medianoche y antes del
 * cierre, todavía es el de la noche anterior.
 * @returns {{dia: Date, t: number}} dia = un instante de ese día de servicio;
 *          t = horas desde su medianoche (00:15 de después = 24.25)
 */
function servicio(fecha = new Date()) {
  const local = enCuliacan(fecha);
  const t = local.getHours() + local.getMinutes() / 60;
  if (t < CIERRE - 24) return { dia: new Date(fecha.getTime() - 24 * HORA_MS), t: t + 24 };
  return { dia: fecha, t };
}

/** Un instante del día de servicio de este momento (ver servicio()). */
function diaDeServicio(fecha = new Date()) {
  return servicio(fecha).dia;
}

/** True si el negocio está atendiendo en este momento. */
function estaAbierto(fecha = new Date()) {
  const { dia, t } = servicio(fecha);
  if (diaCerradoEspecial(dia)) return false;
  if (!esDiaAbierto(dia)) return false;
  return t >= APERTURA && t < CIERRE;
}

/** Texto que se le manda al cliente cuando escribe fuera de horario. */
function mensajeCerrado(fecha = new Date()) {
  const local = enCuliacan(fecha);
  const { dia, t } = servicio(fecha);

  const especial = diaCerradoEspecial(dia);
  if (especial && t >= APERTURA && t < CIERRE) {
    return `¡Hola! 👋 Hoy descansamos por *${especial.motivo}* 🙏✨\n\n¡Volvemos pronto con los mejores tacos! 🌮🔥`;
  }

  if (DIAS_CERRADOS.includes(local.getDay())) {
    const nombre = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'][local.getDay()];
    return `¡Hola! 👋 Hoy ${nombre} *descansamos* 😴\n\nAbrimos *de martes a domingo* de 6:00 PM a 12:30 AM 🌮🔥`;
  }

  return '¡Hola! 👋 Por el momento estamos *cerrados* 🔒\n\nNuestro horario es de 6:00 PM a 12:30 AM. Abrimos *de martes a domingo* (descansamos los lunes) 🌮\n\n¡Te esperamos!';
}

module.exports = {
  estaAbierto,
  esDiaAbierto,
  diaDeServicio,
  diaCerradoEspecial,
  mensajeCerrado,
  enCuliacan,
  DIAS_CERRADOS,
  DIAS_CERRADO_ESPECIAL,
  APERTURA,
  CIERRE,
};

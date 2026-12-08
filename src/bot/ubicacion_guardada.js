'use strict';
// ─── UBICACIÓN DEL CLIENTE PARA LA ENTREGA ───────────────────────────────────
//
// El repartidor saca la ruta en Maps con el GPS de la entrega (gps_cliente en
// tacos-aragon-entregas); sin él, la app ni muestra el botón de navegar. El bot
// solo lo mandaba si el cliente compartió su pin en ESA sesión: gpsCliente vive
// en RAM y se borra tras 3 h. El cliente frecuente dice "la misma dirección de
// siempre" y no manda pin, así que su entrega llegaba sin ubicación: el 3 y el
// 4 de oct-2026, 1 de 27 entregas traía GPS.
//
// Ahora cada pin se guarda en la tabla `ubicaciones` (src/datos/ubicaciones_db.js)
// y de ahí sale el GPS cuando no hay pin en la sesión.
//
// Con dos o más lugares (casa y trabajo) antes no se adivinaba y la entrega iba
// sin GPS. El 24-nov-2026 dos de tres domicilios salieron así (tickets 5040 y
// 5041); en uno el repartidor tuvo que corregir el pin. Antonio: "la de
// siempre" es donde con más frecuencia pide. Se manda el lugar con más pines
// (los del cliente y los del repartidor al entregar) y, si empatan, el más
// reciente.
//
// Tampoco se usa si la confirmación escribe otra dirección en texto
// ("📍 ENTREGA: A domicilio (Calle Roble 120, col. Centro)"): el cliente está
// mandando a otro lado y un GPS viejo llevaría al repartidor a la casa equivocada.

// Dos pines del mismo cliente o caen a menos de 50 m (la misma casa con el error
// del GPS) o a más de 1 km (otro lugar): en 49 pares medidos no hubo nada en
// medio. 150 m deja margen sin juntar dos casas distintas.
const RADIO_MISMO_LUGAR_M = 150;
const RADIO_TIERRA_M = 6371000;

// Lugares que se le ofrecen al repartidor para escoger. El cliente con más
// lugares hoy tiene 3 (nov-2026); más de cinco no caben en la pantalla.
const OPCIONES_MAX = 5;

// Un par "lat,lon" con al menos 4 decimales (~11 m). Así no se confunde con
// precios ni distancias en km, que traen 2 decimales.
const RE_COORDENADAS = /(-?\d{1,2}\.\d{4,})\s*,\s*(-?\d{1,3}\.\d{4,})/g;

// Lo que la plantilla de la ORDEN CONFIRMADA escribe cuando NO hay una
// dirección nueva en texto (datos/instrucciones.txt, <plantilla>).
const RE_MARCAS_SIN_DIRECCION = /\((?:misma direcci[oó]n(?: de siempre)?|GPS recibido)\)/gi;

function coordenadaValida(lat, lon) {
  return Number.isFinite(lat) && Number.isFinite(lon)
    && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
    && !(lat === 0 && lon === 0);
}

/** Pares de coordenadas en un texto, en el orden en que aparecen. */
function extraerPuntos(texto) {
  const puntos = [];
  for (const [, a, b] of String(texto || '').matchAll(RE_COORDENADAS)) {
    const lat = Number(a);
    const lon = Number(b);
    if (coordenadaValida(lat, lon)) puntos.push({ lat, lon });
  }
  return puntos;
}

/** Distancia en metros (haversine). */
function distanciaM(a, b) {
  const rad = x => x * Math.PI / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * RADIO_TIERRA_M * Math.asin(Math.sqrt(h));
}

function mismoLugar(a, b) {
  return distanciaM(a, b) <= RADIO_MISMO_LUGAR_M;
}

/**
 * ¿La confirmación trae una dirección escrita distinta de "la de siempre"?
 * Las referencias de la casa ("| Ref: portón negro") no cambian el lugar.
 * Sin renglón de ENTREGA no hay nada que contradiga al lugar guardado.
 */
function confirmacionConOtraDireccion(textoOrden) {
  const m = /📍\s*ENTREGA:\s*([^\n]*)/i.exec(String(textoOrden || ''));
  if (!m) return false;
  const resto = m[1]
    .split(/🛵|💰|💳|\\n/)[0]
    .replace(/[|(]?\s*Ref:.*$/i, '')
    .replace(RE_MARCAS_SIN_DIRECCION, '')
    .replace(/a domicilio/i, '')
    .replace(/[\s.,;:|()—-]+/g, '');
  return resto !== '';
}

/**
 * De dónde sale el GPS que se le manda al repartidor.
 * @param {object}   p
 * @param {{lat:number, lon:number}|undefined} p.gpsSesion pin de esta sesión
 * @param {Array<{lat:number, lon:number, pines?:number, ts_ultimo?:number}>} p.lugares
 *                   lugares guardados del cliente
 * @param {string}   p.textoOrden la ORDEN CONFIRMADA
 * @param {'frecuente'|'ninguno'} [p.conVarios='frecuente'] qué hacer con dos
 *                   o más lugares: el más frecuente (pedidos del bot) o ninguno
 *                   (la búsqueda manual del repartidor, regla de oct-2026)
 * @returns {{gps: {lat:number, lon:number}|null, motivo: string}}
 *   motivo: 'pin_de_la_sesion' | 'lugar_guardado' | 'lugar_frecuente'
 *           | 'varios_lugares' | 'sin_ubicacion' | 'otra_direccion'
 */
function elegirParaEntrega({ gpsSesion, lugares = [], textoOrden = '', conVarios = 'frecuente' } = {}) {
  if (gpsSesion && coordenadaValida(Number(gpsSesion.lat), Number(gpsSesion.lon))) {
    return { gps: { lat: Number(gpsSesion.lat), lon: Number(gpsSesion.lon) }, motivo: 'pin_de_la_sesion' };
  }
  const validos = lugares.filter(l => coordenadaValida(Number(l?.lat), Number(l?.lon)));
  if (validos.length === 0) return { gps: null, motivo: 'sin_ubicacion' };
  if (validos.length > 1 && conVarios === 'ninguno') return { gps: null, motivo: 'varios_lugares' };
  if (confirmacionConOtraDireccion(textoOrden)) return { gps: null, motivo: 'otra_direccion' };
  const lugar = masFrecuente(validos);
  return {
    gps: { lat: Number(lugar.lat), lon: Number(lugar.lon) },
    motivo: validos.length === 1 ? 'lugar_guardado' : 'lugar_frecuente',
  };
}

/** Del más frecuente al menos: más pines primero; si empatan, el más reciente. */
function porFrecuencia(lugares) {
  const pines = l => Number(l.pines) || 1;
  const ultimo = l => Number(l.ts_ultimo) || 0;
  return [...lugares].sort((a, b) => (pines(b) - pines(a)) || (ultimo(b) - ultimo(a)));
}

/** El lugar con más pines; si empatan, el usado más recientemente. */
function masFrecuente(lugares) {
  return porFrecuencia(lugares)[0];
}

/**
 * Los lugares que el repartidor puede escoger cuando el cliente tiene varios y
 * la entrega llegó sin GPS (alta a mano con el número). Antonio, 26-nov-2026:
 * "dale a elegir al repartidor a dónde se va a dirigir", siempre que sean
 * lugares distintos y no el mismo pin corrido. Dos pines a RADIO_MISMO_LUGAR_M
 * o menos ya se juntan al guardarse; aquí se vuelve a revisar por si al
 * corregir uno quedó cerca de otro.
 * Van del más frecuente al menos, que es el orden en que el bot los escogería.
 * @returns {Array<{lat:number, lon:number, origen:string|null, pines:number, ts_ultimo:number|null}>}
 */
function opcionesParaRepartidor(lugares = []) {
  const opciones = [];
  for (const l of porFrecuencia(lugares.filter(l => coordenadaValida(Number(l?.lat), Number(l?.lon))))) {
    const punto = { lat: Number(l.lat), lon: Number(l.lon) };
    if (opciones.some(o => mismoLugar(o, punto))) continue;
    opciones.push({
      ...punto,
      origen: l.origen || null,
      pines: Number(l.pines) || 1,
      ts_ultimo: Number(l.ts_ultimo) || null,
    });
    if (opciones.length === OPCIONES_MAX) break;
  }
  return opciones;
}

module.exports = {
  extraerPuntos,
  distanciaM,
  mismoLugar,
  confirmacionConOtraDireccion,
  elegirParaEntrega,
  opcionesParaRepartidor,
  RADIO_MISMO_LUGAR_M,
  OPCIONES_MAX,
};

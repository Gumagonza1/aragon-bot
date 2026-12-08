'use strict';
// ─── DISTANCIA PARA COBRAR EL ENVÍO: KM DE RUTA ──────────────────────────────
//
// Desde el 27-nov-2026 el envío se cobra por los kilómetros que de verdad
// recorre la moto, no por la línea recta (Antonio: "antes se hacía por
// círculos, ahora sea por ruta"). La ruta sale de la Routes API de Google, la
// misma que dibuja el camino en la página de rastreo: en carro y sin tráfico,
// para que el mismo pin cueste siempre lo mismo.
//
// En 80 entregas reales la ruta mide 1.42 veces la línea recta (mediana; va de
// 1.0 a 3.4 cuando hay que rodear un canal o una vía). Si Google no contesta, o
// no hay llave, se cobra la línea recta × FACTOR_SIN_RUTA (decisión de Antonio):
// se acerca a la ruta y el pedido nunca se detiene por esto.
//
// ARCHIVO GEMELO: bot-tacos/src/bot/distancia_envio.js y
// tacos-aragon-api/services/distancia_envio.js son el mismo archivo, renglón por
// renglón, para que un pin cueste lo mismo por WhatsApp que por la página. Si
// cambia uno, se copia al otro y se comprueba con `diff`.

const GOOGLE_RUTAS_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes';
// La Routes API cobra según los campos que se piden: solo la distancia.
const GOOGLE_CAMPOS = 'routes.distanceMeters';
// Un pin no puede tardar la respuesta al cliente: sin ruta a tiempo, va la recta.
const TIEMPO_LIMITE_MS = 5000;
const FACTOR_SIN_RUTA = 1.4;
const RADIO_TIERRA_KM = 6371;
// El mismo pin vuelve varias veces en una sesión (al cobrar, al confirmar):
// se recuerda un día y se pregunta una sola vez. ~5 decimales = 1 m.
const RECORDAR_MS = 24 * 60 * 60 * 1000;
const RECORDAR_MAX = 500;
const DECIMALES_LLAVE = 5;

/** Línea recta (haversine), en km. */
function kmEnLineaRecta(a, b) {
  const rad = g => g * (Math.PI / 180);
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return RADIO_TIERRA_KM * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/** Dos decimales, como siempre se ha escrito la distancia en el pedido. */
function redondear(km) {
  return Number(km.toFixed(2));
}

function coordenadaValida(p) {
  return p && Number.isFinite(p.lat) && Number.isFinite(p.lon)
    && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
}

async function kmPorRuta(origen, destino, { llave, fetch, tiempoLimiteMs }) {
  const control = new AbortController();
  const reloj = setTimeout(() => control.abort(), tiempoLimiteMs);
  try {
    const resp = await fetch(GOOGLE_RUTAS_URL, {
      method: 'POST',
      signal: control.signal,
      headers: {
        'content-type': 'application/json',
        'X-Goog-Api-Key': llave,
        'X-Goog-FieldMask': GOOGLE_CAMPOS,
      },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude: origen.lat, longitude: origen.lon } } },
        destination: { location: { latLng: { latitude: destino.lat, longitude: destino.lon } } },
        travelMode: 'DRIVE',
        routingPreference: 'TRAFFIC_UNAWARE',
      }),
    });
    if (!resp.ok) throw new Error(`Routes API respondió ${resp.status}`);
    const datos = await resp.json();
    const metros = datos?.routes?.[0]?.distanceMeters;
    // Sin "routes" Google no encontró camino (un pin en el mar, otra ciudad).
    if (!Number.isFinite(metros)) throw new Error('Routes API sin ruta');
    return metros / 1000;
  } finally {
    clearTimeout(reloj);
  }
}

/**
 * @param {object}   opts
 * @param {() => {lat:number, lon:number}} opts.origen  la taquería (se lee en
 *                   cada cálculo: el bot la carga al arrancar)
 * @param {string}   [opts.llave]  llave de la Routes API; sin ella, siempre recta × factor
 * @param {Function} [opts.fetch]
 * @param {number}   [opts.tiempoLimiteMs]
 * @param {() => number} [opts.ahora]
 * @param {(msg: string) => void} [opts.avisar]  a dónde va el aviso cuando falla Google
 * @returns {(destino: {lat:number, lon:number}) => Promise<{km:number, fuente:'ruta'|'recta', kmRecta:number}>}
 *   km ya redondeado a 2 decimales; fuente 'recta' = línea recta × FACTOR_SIN_RUTA.
 */
function crearDistanciaEnvio({
  origen,
  llave = '',
  fetch = globalThis.fetch,
  tiempoLimiteMs = TIEMPO_LIMITE_MS,
  ahora = () => Date.now(),
  avisar = msg => console.warn(msg),
} = {}) {
  const recordadas = new Map(); // "lat,lon" → { km, ts }

  return async function distancia(destino) {
    const o = origen();
    const d = { lat: Number(destino?.lat), lon: Number(destino?.lon) };
    if (!coordenadaValida(o) || !coordenadaValida(d)) throw new Error('distancia_envio: coordenadas inválidas');

    const kmRecta = redondear(kmEnLineaRecta(o, d));
    const llaveCache = `${d.lat.toFixed(DECIMALES_LLAVE)},${d.lon.toFixed(DECIMALES_LLAVE)}`;
    const guardada = recordadas.get(llaveCache);
    if (guardada && ahora() - guardada.ts < RECORDAR_MS) return { km: guardada.km, fuente: 'ruta', kmRecta };

    if (llave) {
      try {
        const km = redondear(await kmPorRuta(o, d, { llave, fetch, tiempoLimiteMs }));
        if (recordadas.size >= RECORDAR_MAX) recordadas.delete(recordadas.keys().next().value);
        recordadas.set(llaveCache, { km, ts: ahora() });
        return { km, fuente: 'ruta', kmRecta };
      } catch (e) {
        avisar(`⚠️ Distancia por ruta falló (${e.name === 'AbortError' ? 'tardó más de ' + tiempoLimiteMs + ' ms' : e.message}): se cobra la línea recta × ${FACTOR_SIN_RUTA}`);
      }
    }
    return { km: redondear(kmRecta * FACTOR_SIN_RUTA), fuente: 'recta', kmRecta };
  };
}

module.exports = {
  crearDistanciaEnvio,
  kmEnLineaRecta,
  FACTOR_SIN_RUTA,
  TIEMPO_LIMITE_MS,
};

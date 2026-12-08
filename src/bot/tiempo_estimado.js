'use strict';
// ─── EL TIEMPO ESTIMADO AL CONFIRMAR ─────────────────────────────────────────
//
// Desde el 20-nov-2026 el bot le dice a cada cliente en cuánto estará su
// pedido, en un renglón "⏱️" al final de la confirmación. Antes tenía prohibido
// dar tiempos; con la pantalla de cocina ya se puede medir lo que hay en la
// plancha (tacos-api GET /api/cocina/carga). Regla de Antonio, cada pedido se
// lleva unos 5 minutos:
//
//   domicilio — 15 minutos con 0 o 1 pedido en la plancha; 5 más por cada otro.
//               Y lo lejos que vive, por lo que paga de envío: con $15, $20 o
//               $25 queda igual; de $30 en adelante, 5 minutos más por cada $5
//               arriba de $25 ($30 → +5, $35 → +10, $40 → +15).
//   recoger   —  5 minutos sin pedidos; 5 más por cada uno. El envío no cuenta
//               (hay clientes con monto en el nombre que a veces pasan por él).
//
// Cuándo: nunca antes de la confirmación final. Con transferencia el pedido no
// se prepara ni llega a la pantalla hasta la captura, así que el tiempo va
// con "¡Transferencia recibida!". Lo agregado a un pedido ya confirmado
// también lleva su tiempo (a todos los clientes, siempre: Antonio); a
// domicilio va en el viaje del primero, así que cuenta el envío de ese.
//
// Si la pantalla de cocina no contesta, no se manda tiempo (Antonio). La IA no
// calcula ni escribe tiempos: un renglón "⏱️" suyo se quita.

const MIN_POR_PEDIDO = 5;
const DOMICILIO_MIN = 15;
const DOMICILIO_INCLUIDOS = 1;   // los pedidos que caben en los 15 minutos de domicilio
const RECOGER_MIN = 5;
const ENVIO_INCLUIDO = 25;       // hasta este envío ($15, $20, $25) no se suma nada
const PESOS_POR_PASO = 5;        // de ahí, cada $5 de envío...
const MIN_POR_PASO_ENVIO = 5;    // ...son 5 minutos más de camino
const ESPERA_COCINA_MS = 2500;
// La captura de una transferencia llega en minutos; pasado esto, lo guardado
// ya no es de este pedido.
const VIGENCIA_TRANSFERENCIA_MS = 3 * 60 * 60 * 1000;
const MARCA = '⏱️';
const RENGLON_TIEMPO = /^\s*⏱/;

const entero = x => (x == null || x === '' || !Number.isFinite(Number(x)) ? 0 : Math.max(0, Math.floor(Number(x))));

/** Los minutos de camino que suma un envío de [envio] pesos. */
function minutosPorEnvio(envio) {
    const e = entero(envio);
    if (e <= ENVIO_INCLUIDO) return 0;
    return MIN_POR_PASO_ENVIO * Math.floor((e - ENVIO_INCLUIDO) / PESOS_POR_PASO);
}

/**
 * Los minutos que se le dicen al cliente.
 * @param {'domicilio'|'recoger'} modalidad
 * @param {number} enPlancha  pedidos por delante (sin marcar listo)
 * @param {number} [envio]    lo que paga de envío; solo cuenta a domicilio
 * @returns {number|null} null si la modalidad no se sabe
 */
function minutos(modalidad, enPlancha, envio = 0) {
    const n = entero(enPlancha);
    if (modalidad === 'domicilio') {
        return DOMICILIO_MIN + MIN_POR_PEDIDO * Math.max(0, n - DOMICILIO_INCLUIDOS) + minutosPorEnvio(envio);
    }
    if (modalidad === 'recoger') return RECOGER_MIN + MIN_POR_PEDIDO * n;
    return null;
}

/** El renglón para el cliente; null si no hay minutos. */
function frase(modalidad, min) {
    if (!min) return null;
    if (modalidad === 'domicilio') return `${MARCA} Tiempo estimado de entrega: ${min} minutos aprox.`;
    if (modalidad === 'recoger') return `${MARCA} Tu pedido estará listo para recoger en unos ${min} minutos.`;
    return null;
}

/** Quita los renglones de tiempo que haya escrito la IA. */
function quitarTiempos(texto) {
    const t = String(texto == null ? '' : texto);
    if (!t.includes('⏱')) return t;
    return t.split('\n').filter(l => !RENGLON_TIEMPO.test(l)).join('\n').replace(/\n{3,}/g, '\n\n').trimEnd();
}

/** El texto con el renglón de tiempo al final (si hay renglón). */
function agregar(texto, renglon) {
    const t = quitarTiempos(texto);
    return renglon ? `${t.trimEnd()}\n\n${renglon}` : t;
}

/**
 * @param {object} op
 * @param {string} op.apiUrl    tacos-api
 * @param {string} op.apiToken  token de servicio; sin él no se pregunta
 */
function crearTiempoEstimado({ apiUrl, apiToken, fetch = globalThis.fetch, esperaMs = ESPERA_COCINA_MS,
    ahora = Date.now, log = console } = {}) {
    // memKey → { modalidad, envio, ts }: transferencias esperando su captura.
    const porPagar = new Map();
    // memKey → { envio, ts }: el envío del pedido principal. Lo agregado viaja
    // con él y su cuenta trae envío $0, pero el camino es el mismo.
    const envios = new Map();

    function envioDelViaje(memKey, envio, adicional) {
        const t = ahora();
        if (!adicional) {
            for (const [k, v] of envios) if (t - v.ts > VIGENCIA_TRANSFERENCIA_MS) envios.delete(k);
            envios.set(memKey, { envio: entero(envio), ts: t });
            return entero(envio);
        }
        const p = envios.get(memKey);
        const delPrincipal = p && t - p.ts <= VIGENCIA_TRANSFERENCIA_MS ? p.envio : 0;
        return Math.max(entero(envio), delPrincipal);
    }

    /** Los pedidos en la plancha según la pantalla; null si no contesta. */
    async function enPlancha() {
        if (!apiToken) return null;
        try {
            const r = await fetch(new URL('/api/cocina/carga', apiUrl), {
                headers: { 'x-api-token': apiToken },
                signal: AbortSignal.timeout(esperaMs),
            });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            const n = Number((await r.json())?.en_plancha);
            if (!Number.isFinite(n) || n < 0) throw new Error('respuesta sin en_plancha');
            return n;
        } catch (e) {
            log.error(`⏱️ La pantalla de cocina no contestó (${e.message}): va sin tiempo`);
            return null;
        }
    }

    async function renglon({ modalidad, envio = 0 }) {
        if (modalidad !== 'domicilio' && modalidad !== 'recoger') return null;
        const n = await enPlancha();
        if (n == null) return null;
        return frase(modalidad, minutos(modalidad, n, envio));
    }

    /**
     * Se confirmó un pedido. Hay que llamarlo ANTES de crear el ticket, para
     * que el pedido no se cuente a sí mismo en la plancha.
     * Con `pagada` la captura llegó junto con la confirmación: el tiempo va de una vez.
     * @returns {Promise<string|null>} el renglón para el final de la confirmación
     */
    function alConfirmar({ memKey, modalidad, metodo, envio = 0, adicional = false, pagada = false }) {
        envio = modalidad === 'domicilio' ? envioDelViaje(memKey, envio, adicional) : 0;
        if (metodo === 'transferencia' && !pagada) {
            porPagar.set(memKey, { modalidad, envio, ts: ahora() });
            return Promise.resolve(null);
        }
        porPagar.delete(memKey);
        return renglon({ modalidad, envio });
    }

    /**
     * Llegó la captura de la transferencia: ahora sí empieza a prepararse.
     * Hay que llamarlo ANTES de mandar su ticket a la cocina.
     */
    async function alPagar(memKey) {
        const p = porPagar.get(memKey);
        if (!p) return null;
        porPagar.delete(memKey);
        if (ahora() - p.ts > VIGENCIA_TRANSFERENCIA_MS) return null;
        return renglon({ modalidad: p.modalidad, envio: p.envio });
    }

    return { alConfirmar, alPagar };
}

module.exports = { crearTiempoEstimado, minutos, minutosPorEnvio, frase, quitarTiempos, agregar };

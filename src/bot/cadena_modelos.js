'use strict';

/**
 * cadena_modelos.js
 * A qué modelo de Gemini se le pregunta, y en qué orden, cuando uno falla.
 *
 * El principal es rápido pero se satura (503) en horas pico. Antes había un solo
 * respaldo: la conversación se quedaba fija en él y, si ese respaldo tardaba de más
 * una sola vez, el cliente quedaba pausado esperando a un humano (1-oct-2026). Ahora
 * los tres modelos tienen su oportunidad antes de escalar:
 *
 *   principal ──503─────▶ respaldo de 503     ──falla──▶ respaldo de timeout
 *             └─timeout─▶ respaldo de timeout ──falla──▶ respaldo de 503
 *
 * Los respaldos son de otra familia que el principal a propósito: cuando Google
 * satura los flash 3.x suelen caer juntos. Si los dos respaldos son el mismo modelo
 * (desde nov-2026, gemini-4-hydrogen), la cadena queda en dos intentos: principal y
 * respaldo. Un tercer modelo que cobra mal es peor que pasar al cliente con un humano.
 *
 * La conversación se queda fija en el modelo que contestó, para no volver a pagar
 * la espera del principal en cada mensaje. Si el modelo fijo falla, se prueban los
 * otros dos, el principal al final.
 *
 * Lista de respaldos (dic-2026). Si se pasa `respaldos` (en el .env,
 * GEMINI_MODELOS_RESPALDO), el orden ya no depende de la falla: principal y luego
 * cada respaldo en el orden de la lista, 30 s a cada uno. El 7-dic-2026 3.8-flash,
 * hydrogen y carbon pasaron el día saturados, mientras gemini-3.1-flash-lite
 * contestaba todo en 2-3 s a una quinta parte del costo. Antonio decidió:
 * 3.8-flash → 3.1-flash-lite → hydrogen → carbon. Los caros solo entran si fallan
 * los dos baratos. 30 s por modelo deja el peor caso igual que con tres
 * (30 + 60 + 30). Con la conversación fija: fijo → los demás respaldos en orden →
 * el principal.
 */

// Lo que se le espera a cada intento, en orden. El principal espera 30 s: cuando
// Google lo satura no contesta en minuto y medio (8-oct-2026), y cada conversación
// nueva se comía el minuto entero antes de pasar al respaldo. Los respaldos
// conservan su espera para que una falla siga bajando por la cadena. El tercero son
// los 30 s de más para que el último modelo tenga su oportunidad antes de pasar al
// cliente con un humano.
const TIMEOUT_PRINCIPAL_MS = 30000;
const TIMEOUT_RESPALDO_MS = 60000;
const TIMEOUT_TERCERO_MS = 30000;
// Con lista de respaldos, cada intento espera lo mismo.
const TIMEOUT_LISTA_MS = 30000;

/** "a, b,,c" → ['a', 'b', 'c']: la lista de respaldos tal como viene del .env. */
function leerListaModelos(texto) {
    return String(texto || '').split(',').map((m) => m.trim()).filter(Boolean);
}

/**
 * Con lista de respaldos: los que siguen después de que `fallido` falló. Los
 * respaldos en su orden y el principal al final, sin repetir ni volver al que falló.
 */
function siguientesEnLista(fallido, principal, respaldos) {
    return [...new Set([...respaldos, principal])].filter((m) => m && m !== fallido);
}

/** Promise.race contra un timeout; limpia su propio setTimeout al terminar. */
function conTimeout(promesa, ms, mensajeError) {
    let t;
    const limite = new Promise((_, reject) => {
        t = setTimeout(() => reject(new Error(mensajeError)), ms);
    });
    return Promise.race([promesa, limite]).finally(() => clearTimeout(t));
}

/** Un timeout o un 503 pueden salir bien con otro modelo; cualquier otro error, no. */
function esFallaPasajera(err) {
    return /Timeout:/.test((err && err.message) || '') || (err && err.status) === 503;
}

/**
 * Los modelos que se prueban, en orden, después de que `fallido` falló con `err`.
 * Primero el respaldo que corresponde a la falla, luego el otro respaldo y al final
 * el principal. Nunca repite un modelo.
 */
function siguientesModelos(fallido, err, { principal, respaldo, respaldo503 }) {
    const porMotivo = err && err.status === 503 ? respaldo503 : respaldo;
    const otro = porMotivo === respaldo503 ? respaldo : respaldo503;
    return [...new Set([porMotivo, otro, principal])].filter((m) => m && m !== fallido);
}

/**
 * Crea la función que le pregunta a la IA con hasta tres modelos.
 *
 * @param {object} opts
 * @param {(contenido: any, modelo: string) => Promise<any>} opts.llamarModelo
 * @param {string} opts.principal
 * @param {string} opts.respaldo     Respaldo cuando el principal tarda de más.
 * @param {string} opts.respaldo503  Respaldo cuando el principal está saturado (503).
 * @param {string[]} [opts.respaldos]  Respaldos en orden. Si trae alguno, manda sobre
 *        `respaldo` y `respaldo503` y el orden ya no depende de la falla.
 * @param {Map<string, string>} [opts.fijos]  memKey → modelo en que quedó la conversación.
 * @param {number[]} [opts.timeoutsMs]  Espera de cada intento, en orden.
 * @param {(msg: string) => void} [opts.log]
 * @returns {(contenido: any, memKey?: string) => Promise<any>}
 */
function crearLlamadaConRespaldos(opts) {
    const { llamarModelo, principal, respaldo, respaldo503 } = opts;
    const fijos = opts.fijos ?? new Map();
    const lista = [...new Set(opts.respaldos ?? [])].filter((m) => m && m !== principal);
    const conLista = lista.length > 0;
    const timeouts = opts.timeoutsMs ?? (conLista
        ? Array(lista.length + 1).fill(TIMEOUT_LISTA_MS)
        : [TIMEOUT_PRINCIPAL_MS, TIMEOUT_RESPALDO_MS, TIMEOUT_TERCERO_MS]);
    const log = opts.log ?? console.log;

    return async function llamarConRespaldos(contenido, memKey) {
        const fijo = memKey ? fijos.get(memKey) : undefined;
        let modelo = fijo || principal;
        // Un modelo fijo ya es un respaldo: se le espera lo de un respaldo.
        let ms = fijo ? timeouts[1] : timeouts[0];
        let pendientes = null;

        for (let intento = 1; ; intento++) {
            try {
                const resultado = await conTimeout(
                    llamarModelo(contenido, modelo),
                    ms,
                    `Timeout: ${modelo} tardó más de ${ms / 1000} segundos`
                );
                if (memKey && modelo !== (fijo || principal)) {
                    if (modelo === principal) fijos.delete(memKey);
                    else {
                        fijos.set(memKey, modelo);
                        log(`📌 Conversación ${memKey} fija en ${modelo} para el resto de la sesión`);
                    }
                }
                return resultado;
            } catch (err) {
                if (!esFallaPasajera(err)) throw err;
                if (pendientes === null) {
                    pendientes = conLista
                        ? siguientesEnLista(modelo, principal, lista)
                        : siguientesModelos(modelo, err, { principal, respaldo, respaldo503 });
                }
                else pendientes = pendientes.filter((m) => m !== modelo);
                if (pendientes.length === 0 || intento >= timeouts.length) throw err;

                const motivo = err.status === 503 ? '503 (modelo sobrecargado)' : 'timeout';
                const siguiente = pendientes[0];
                ms = timeouts[intento];
                log(`⚠️ ${modelo} ${motivo} → fallback a ${siguiente} (${ms / 1000}s)`);
                modelo = siguiente;
            }
        }
    };
}

module.exports = {
    crearLlamadaConRespaldos,
    siguientesModelos,
    siguientesEnLista,
    leerListaModelos,
    esFallaPasajera,
    TIMEOUT_PRINCIPAL_MS,
    TIMEOUT_RESPALDO_MS,
    TIMEOUT_TERCERO_MS,
    TIMEOUT_LISTA_MS,
};

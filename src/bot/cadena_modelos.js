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
 * 3.8-flash → 3.1-flash-lite → hydrogen → carbon. El 9-dic-2026 pasó hydrogen
 * antes que el lite: 3.8-flash → hydrogen → 3.1-flash-lite → carbon. Hydrogen no
 * acepta la caché explícita (ningún Gemini 4), pero Google cobra con 95 % de
 * descuento la parte que se repite entre llamadas (caché implícita). Carbon, el
 * más caro, sigue al final.
 *
 * Carrera escalonada (con lista, 8-dic-2026, Antonio). Esperar 30 s a un modelo
 * colgado y luego soltarlo tiraba su respuesta: el 8-dic Google contestaba a los
 * 40-120 s. Ahora, si el modelo no contesta en 12 s, también se le pregunta al
 * siguiente sin soltar al primero, y gana la primera respuesta. Nunca hay más de dos
 * llamadas a la vez. Un 503 o los 30 s completos de un modelo dan paso al siguiente
 * al momento si ya no queda otra llamada corriendo; si queda, el siguiente espera
 * otros 12 s, para que un modelo caro no entre mientras uno barato todavía puede
 * contestar. Peor caso con los cuatro colgados: 84 s en vez de 120.
 * Con la conversación fija la carrera empieza en su modelo y sigue el orden de la
 * lista (principal, hydrogen, lite, carbon) sin él: así los caros siguen entrando
 * al final. Si el principal sigue caído, el disyuntor (disyuntor_modelos.js) lo salta.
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
// Carrera escalonada: tras esto sin respuesta se le pregunta también al siguiente.
// Valor de arranque: el bot no guarda cuánto tarda cada modelo en producción.
const ESPERA_CARRERA_MS = 12000;
const MAX_EN_VUELO = 2;

/** "a, b,,c" → ['a', 'b', 'c']: la lista de respaldos tal como viene del .env. */
function leerListaModelos(texto) {
    return String(texto || '').split(',').map((m) => m.trim()).filter(Boolean);
}

/**
 * Con lista: el orden de la carrera. Empieza en `inicio` (el principal o el modelo
 * fijo de la conversación) y sigue principal → respaldos, sin repetir.
 */
function ordenEnLista(inicio, principal, respaldos) {
    return [...new Set([inicio, principal, ...respaldos])].filter(Boolean);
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

function motivoFalla(err) {
    if (err && err.status === 503) return '503 (modelo sobrecargado)';
    return esFallaPasajera(err) ? 'timeout' : `error (${(err && err.message) || err})`;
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
 * La carrera escalonada sobre `orden` (ver el encabezado). Un error que no es 503 ni
 * timeout ya no lanza más modelos: sale en cuanto no queda otra llamada corriendo.
 * Los modelos en pausa del disyuntor se saltan, salvo que ya no quede ningún otro.
 * @returns {Promise<{resultado: any, modelo: string}>}
 */
function carrera(contenido, orden, { llamarModelo, timeouts, esperaCarreraMs, maxEnVuelo, disyuntor, log }) {
    return new Promise((resolve, reject) => {
        const cola = [...orden];
        const saltados = [];
        const corriendo = new Set();
        let lanzadas = 0;
        let terminada = false;
        let sinMas = false;
        let ultimoError = null;
        let reloj = null;

        const terminar = (fn, valor) => {
            if (terminada) return;
            terminada = true;
            clearTimeout(reloj);
            fn(valor);
        };

        // El que sigue, o null. Uno en pausa solo entra si no queda nada corriendo
        // ni otro a quién preguntar: mejor un modelo en pausa que nada.
        const siguiente = () => {
            if (sinMas || lanzadas >= timeouts.length) return null;
            while (cola.length > 0) {
                const m = cola.shift();
                if (!disyuntor || disyuntor.puedeIntentar(m)) return m;
                saltados.push(m);
                log(`🔌 ${m} en pausa por fallas recientes: se salta`);
            }
            if (corriendo.size === 0 && saltados.length > 0) {
                const m = saltados.shift();
                log(`🔌 ${m} está en pausa, pero no queda otro: se le pregunta`);
                return m;
            }
            return null;
        };

        const armarReloj = () => {
            clearTimeout(reloj);
            reloj = setTimeout(() => {
                if (terminada || corriendo.size >= maxEnVuelo) return;
                const otro = siguiente();
                if (!otro) return;
                const lento = [...corriendo].pop();
                log(`🏁 ${lento} lleva ${esperaCarreraMs / 1000} s sin contestar → también se le pregunta a ${otro}`);
                lanzar(otro);
            }, esperaCarreraMs);
        };

        const alFallar = (modelo, err) => {
            corriendo.delete(modelo);
            const pasajera = esFallaPasajera(err);
            if (pasajera && disyuntor) disyuntor.registrarFalla(modelo);
            if (terminada) return;
            ultimoError = err;
            if (!pasajera) sinMas = true;
            if (corriendo.size > 0) {
                // Otra llamada sigue corriendo: el siguiente entra con la regla de la carrera.
                log(`⚠️ ${modelo} ${motivoFalla(err)}; se sigue esperando a ${[...corriendo].join(' y ')}`);
                if (!sinMas) armarReloj();
                return;
            }
            const otro = siguiente();
            if (!otro) return terminar(reject, ultimoError);
            log(`⚠️ ${modelo} ${motivoFalla(err)} → fallback a ${otro} (${timeouts[lanzadas] / 1000}s)`);
            lanzar(otro);
        };

        const alContestar = (modelo, resultado) => {
            corriendo.delete(modelo);
            if (disyuntor) disyuntor.registrarExito(modelo);
            terminar(resolve, { resultado, modelo });
        };

        function lanzar(modelo) {
            const ms = timeouts[lanzadas];
            lanzadas++;
            corriendo.add(modelo);
            armarReloj();
            conTimeout(llamarModelo(contenido, modelo), ms, `Timeout: ${modelo} tardó más de ${ms / 1000} segundos`)
                .then((r) => alContestar(modelo, r), (err) => alFallar(modelo, err))
                // Un error del propio manejo no puede quedar como rechazo sin atender.
                .catch((err) => terminar(reject, err));
        }

        const primero = siguiente();
        if (!primero) return terminar(reject, new Error('No hay modelo de IA a quién preguntar'));
        lanzar(primero);
    });
}

/** Sin lista: un modelo a la vez y el siguiente según la falla. */
async function cadenaSegunFalla(contenido, inicio, esFijo, { llamarModelo, timeouts, principal, respaldo, respaldo503, log }) {
    let modelo = inicio;
    // Un modelo fijo ya es un respaldo: se le espera lo de un respaldo.
    let ms = esFijo ? timeouts[1] : timeouts[0];
    let pendientes = null;

    for (let intento = 1; ; intento++) {
        try {
            const resultado = await conTimeout(
                llamarModelo(contenido, modelo),
                ms,
                `Timeout: ${modelo} tardó más de ${ms / 1000} segundos`
            );
            return { resultado, modelo };
        } catch (err) {
            if (!esFallaPasajera(err)) throw err;
            if (pendientes === null) pendientes = siguientesModelos(modelo, err, { principal, respaldo, respaldo503 });
            else pendientes = pendientes.filter((m) => m !== modelo);
            if (pendientes.length === 0 || intento >= timeouts.length) throw err;

            const siguiente = pendientes[0];
            ms = timeouts[intento];
            log(`⚠️ ${modelo} ${motivoFalla(err)} → fallback a ${siguiente} (${ms / 1000}s)`);
            modelo = siguiente;
        }
    }
}

/**
 * Crea la función que le pregunta a la IA con varios modelos.
 *
 * @param {object} opts
 * @param {(contenido: any, modelo: string) => Promise<any>} opts.llamarModelo
 * @param {string} opts.principal
 * @param {string} opts.respaldo     Respaldo cuando el principal tarda de más.
 * @param {string} opts.respaldo503  Respaldo cuando el principal está saturado (503).
 * @param {string[]} [opts.respaldos]  Respaldos en orden. Si trae alguno, manda sobre
 *        `respaldo` y `respaldo503`, el orden ya no depende de la falla y se corre
 *        la carrera escalonada.
 * @param {Map<string, string>} [opts.fijos]  memKey → modelo en que quedó la conversación.
 * @param {number[]} [opts.timeoutsMs]  Espera de cada intento, en orden.
 * @param {number} [opts.esperaCarreraMs]  Con lista: cuándo entra el siguiente.
 * @param {number} [opts.maxEnVuelo]  Con lista: llamadas a la vez.
 * @param {object} [opts.disyuntor]  Con lista: el de disyuntor_modelos.js.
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
    const deCarrera = {
        llamarModelo,
        timeouts,
        esperaCarreraMs: opts.esperaCarreraMs ?? ESPERA_CARRERA_MS,
        maxEnVuelo: opts.maxEnVuelo ?? MAX_EN_VUELO,
        disyuntor: opts.disyuntor ?? null,
        log,
    };

    return async function llamarConRespaldos(contenido, memKey) {
        const fijo = memKey ? fijos.get(memKey) : undefined;
        const inicio = fijo || principal;
        const { resultado, modelo } = conLista
            ? await carrera(contenido, ordenEnLista(inicio, principal, lista), deCarrera)
            : await cadenaSegunFalla(contenido, inicio, Boolean(fijo), { llamarModelo, timeouts, principal, respaldo, respaldo503, log });

        if (memKey && modelo !== inicio) {
            if (modelo === principal) fijos.delete(memKey);
            else {
                fijos.set(memKey, modelo);
                log(`📌 Conversación ${memKey} fija en ${modelo} para el resto de la sesión`);
            }
        }
        return resultado;
    };
}

module.exports = {
    crearLlamadaConRespaldos,
    siguientesModelos,
    ordenEnLista,
    leerListaModelos,
    esFallaPasajera,
    conTimeout,
    TIMEOUT_PRINCIPAL_MS,
    TIMEOUT_RESPALDO_MS,
    TIMEOUT_TERCERO_MS,
    TIMEOUT_LISTA_MS,
    ESPERA_CARRERA_MS,
    MAX_EN_VUELO,
};

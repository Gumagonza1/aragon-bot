'use strict';

/**
 * cache_explicita.js
 * Caché explícita de Gemini para las instrucciones del chat.
 *
 * Cada llamada del chat manda las mismas instrucciones: unos 39 mil de los 45 mil
 * tokens de la entrada. Desde mediados de nov-2026 el modelo principal ya no las
 * toma de su caché automática (0 % de tokens en caché del 17-nov al 8-dic), y
 * reenviarlas es el 97 % de lo que cuesta el chat. Con la caché explícita las
 * instrucciones se suben una vez a Google y cada llamada manda el nombre de esa
 * caché más lo que cambia (historial, mensaje, precios). Los tokens que salen de
 * la caché se cobran a la décima parte.
 *
 * Probado el 9-dic-2026 con los 38 turnos reales de la noche anterior: las 38
 * llamadas pegaron en la caché, mismo paso que producción en las 38, mismos
 * productos, pago y modalidad en 8 de 9 pedidos, y 77 % menos por llamada.
 *
 * Cómo vive:
 *   - Aquí no hay horario. La primera llamada del principal sale como siempre, con
 *     las instrucciones completas, y mientras tanto se crea la caché; las
 *     siguientes ya la usan.
 *   - Guardarla una hora cuesta menos de lo que ahorra una sola llamada. Por eso
 *     dura TTL_S y se renueva cuando una llamada la encuentra con menos de
 *     RENOVAR_SI_QUEDAN_MS: vence sola a la hora de que se fue el último cliente.
 *   - Solo la usa el modelo principal: una caché es de un solo modelo, y los
 *     respaldos entran pocas veces.
 *   - Las instrucciones se leen al arrancar, y la caché se crea con ese mismo
 *     texto. Un reinicio con otro prompt crea otra caché; la anterior vence sola.
 *
 * Si algo falla, el cliente no se entera:
 *   - Si no se puede crear o renovar, las llamadas salen sin caché, como antes, y
 *     se vuelve a intentar a los ESPERA_ENTRE_INTENTOS_MS.
 *   - Si una llamada con caché truena con 400, 403 o 404 (lo que contesta Google
 *     cuando la caché venció o ya no la acepta), esa misma llamada se repite sin
 *     caché. Si así sale, la caché se tira y se crea otra. A las
 *     FALLAS_PARA_APAGAR seguidas se apaga hasta el siguiente reinicio y se avisa.
 *   - Un 503 o un timeout no son de la caché: suben a cadena_modelos.js como siempre.
 *
 * Se apaga con GEMINI_CACHE_EXPLICITA=no en el .env.
 */

const { conTimeout } = require('./cadena_modelos');

// Lo que dura la caché en Google sin que nadie la use.
const TTL_S = 3600;
// Una llamada que la encuentra con menos que esto le pone otra vez TTL_S.
const RENOVAR_SI_QUEDAN_MS = 30 * 60 * 1000;
// Una caché a punto de vencer ya no se usa: puede vencer mientras viaja la llamada.
const MARGEN_VENCIMIENTO_MS = 60 * 1000;
// Tras una falla al crear, al renovar o al usarla, lo que se espera para volver a intentar.
const ESPERA_ENTRE_INTENTOS_MS = 5 * 60 * 1000;
// Lo que se le espera a Google al crear o renovar. Corre aparte: no detiene a ningún cliente.
const LIMITE_OPERACION_MS = 30 * 1000;
// Cachés seguidas que fallaron al usarse antes de apagarla hasta el siguiente reinicio.
const FALLAS_PARA_APAGAR = 3;
// Lo que responde Google cuando el problema es la caché: no existe, venció o no
// se puede usar con esa petición. Otra cosa puede dar 400 (una imagen que rechaza),
// por eso la caché solo se tira si la llamada sí sale sin ella.
const ESTADOS_DE_FALLA_DE_CACHE = [400, 403, 404];
// Con este nombre se ve en la lista de cachés de la cuenta de Google.
const NOMBRE_VISIBLE = 'bot-tacos-instrucciones';

/** GEMINI_CACHE_EXPLICITA: prendida salvo que diga 0, no, off o false. */
function leerActiva(valor) {
    return !/^(0|no|off|false)$/i.test(String(valor ?? '').trim());
}

/**
 * La configuración de una llamada. Con caché lleva su nombre y NO las
 * instrucciones: ya van dentro, y Google rechaza la petición que trae las dos.
 */
function configDeLlamada(base, instruccion, nombreCache) {
    return nombreCache
        ? { ...base, cachedContent: nombreCache }
        : { ...base, systemInstruction: instruccion };
}

function esFallaDeCache(err) {
    return ESTADOS_DE_FALLA_DE_CACHE.includes(err && err.status);
}

/**
 * El motivo de un error en una línea. El SDK deja en `message` el JSON completo
 * que contestó Google ({"error":{"code":403,"message":"CachedContent not found…"}}).
 */
function motivo(err) {
    const texto = String((err && err.message) || err);
    try {
        const dentro = JSON.parse(texto);
        return String((dentro.error && dentro.error.message) || texto).split('\n')[0];
    } catch {
        return texto;
    }
}

/**
 * @param {object} opts
 * @param {() => object} opts.cliente  Devuelve el GoogleGenAI (se crea después de este módulo).
 * @param {string} opts.modelo  El modelo dueño de la caché.
 * @param {string} opts.instruccion  El system prompt completo.
 * @param {boolean} [opts.activa]  false = nunca se crea.
 * @param {(msg: string) => void} [opts.avisar]  Para decirle al admin que se apagó.
 * @param {() => number} [opts.ahora]
 * @param {(msg: string) => void} [opts.log]
 * @param {number} [opts.ttlS]
 * @param {number} [opts.renovarSiQuedanMs]
 * @param {number} [opts.margenMs]
 * @param {number} [opts.esperaMs]
 * @param {number} [opts.limiteMs]
 * @param {number} [opts.fallasParaApagar]
 * @returns {{conCache: (pedir: (nombreCache: string|null) => Promise<any>) => Promise<any>, estado: () => object}}
 */
function crearCacheExplicita(opts) {
    const { cliente, modelo, instruccion } = opts;
    const ahora = opts.ahora ?? Date.now;
    const log = opts.log ?? console.log;
    const avisar = opts.avisar ?? (() => {});
    const ttlS = opts.ttlS ?? TTL_S;
    const renovarSiQuedanMs = opts.renovarSiQuedanMs ?? RENOVAR_SI_QUEDAN_MS;
    const margenMs = opts.margenMs ?? MARGEN_VENCIMIENTO_MS;
    const esperaMs = opts.esperaMs ?? ESPERA_ENTRE_INTENTOS_MS;
    const limiteMs = opts.limiteMs ?? LIMITE_OPERACION_MS;
    const fallasParaApagar = opts.fallasParaApagar ?? FALLAS_PARA_APAGAR;
    const minutos = Math.round(ttlS / 60);

    let apagada = opts.activa === false;
    let cache = null;          // { nombre, vence } — vence en ms, como Date.now()
    let enCurso = false;       // hay una creación o renovación corriendo
    let proximoIntento = 0;
    let fallasSeguidas = 0;

    const leQueda = () => (cache ? cache.vence - ahora() : 0);

    // Google dice cuándo vence; si no lo dijera, se cuenta desde aquí.
    function vencimiento(respuesta) {
        const t = Date.parse(respuesta && respuesta.expireTime);
        return Number.isFinite(t) ? t : ahora() + ttlS * 1000;
    }

    async function crear() {
        const r = await conTimeout(
            cliente().caches.create({
                model: modelo,
                config: { systemInstruction: instruccion, displayName: NOMBRE_VISIBLE, ttl: `${ttlS}s` },
            }),
            limiteMs,
            `Timeout: crear la caché tardó más de ${limiteMs / 1000} segundos`
        );
        if (!r || !r.name) throw new Error('Google no devolvió el nombre de la caché');
        cache = { nombre: r.name, vence: vencimiento(r) };
        const tokens = r.usageMetadata && r.usageMetadata.totalTokenCount;
        log(`🧊 Caché de instrucciones creada para ${modelo}${tokens ? ` (${tokens} tokens)` : ''}: dura ${minutos} min y se renueva con el uso`);
    }

    async function renovar(nombre) {
        const r = await conTimeout(
            cliente().caches.update({ name: nombre, config: { ttl: `${ttlS}s` } }),
            limiteMs,
            `Timeout: renovar la caché tardó más de ${limiteMs / 1000} segundos`
        );
        if (cache && cache.nombre === nombre) cache.vence = vencimiento(r);
        log(`🧊 Caché de instrucciones renovada: ${minutos} min más`);
    }

    // Crea la caché si no hay o la renueva si le queda poco. Corre aparte: la
    // llamada del cliente no espera a que termine.
    function mantener() {
        if (apagada || enCurso || ahora() < proximoIntento) return;
        const queda = leQueda();
        if (cache && queda >= renovarSiQuedanMs) return;
        const seRenueva = Boolean(cache) && queda > margenMs;
        const nombre = seRenueva ? cache.nombre : null;
        enCurso = true;
        Promise.resolve()
            .then(() => (seRenueva ? renovar(nombre) : crear()))
            .catch((err) => {
                proximoIntento = ahora() + esperaMs;
                log(`⚠️ No se pudo ${seRenueva ? 'renovar' : 'crear'} la caché de instrucciones (${motivo(err)}); se intenta otra vez en ${Math.round(esperaMs / 60000)} min`);
            })
            .finally(() => { enCurso = false; });
    }

    function tirar(nombre, err) {
        // Dos llamadas a la vez pueden fallar con la misma caché: cuenta una vez.
        if (!cache || cache.nombre !== nombre) return;
        cache = null;
        fallasSeguidas++;
        proximoIntento = ahora() + esperaMs;
        log(`⚠️ La caché de instrucciones falló (${(err && err.status) || ''} ${motivo(err)}) y la llamada salió sin ella; se crea otra en ${Math.round(esperaMs / 60000)} min`);
        if (fallasSeguidas < fallasParaApagar) return;
        apagada = true;
        log(`🛑 Caché de instrucciones apagada hasta el siguiente reinicio: ${fallasSeguidas} fallaron seguidas`);
        avisar(`🧊 La caché de instrucciones de Gemini falló ${fallasSeguidas} veces seguidas y se apagó hasta el siguiente reinicio. ` +
            `El bot sigue contestando igual, pero cada llamada cuesta completa.\nÚltimo error: ${motivo(err)}`);
    }

    /**
     * Hace la llamada con la caché si hay una vigente, y sin ella si no.
     * @param {(nombreCache: string|null) => Promise<any>} pedir
     */
    async function conCache(pedir) {
        const nombre = !apagada && cache && leQueda() > margenMs ? cache.nombre : null;
        mantener();
        if (!nombre) return pedir(null);

        let respuesta;
        try {
            respuesta = await pedir(nombre);
        } catch (err) {
            if (!esFallaDeCache(err)) throw err;
            // Si sin caché tampoco sale, no era la caché: truena aquí, como antes.
            respuesta = await pedir(null);
            tirar(nombre, err);
            return respuesta;
        }
        fallasSeguidas = 0;
        return respuesta;
    }

    function estado() {
        return {
            activa: !apagada,
            nombre: cache ? cache.nombre : null,
            vence: cache ? cache.vence : null,
            fallasSeguidas,
        };
    }

    return { conCache, estado };
}

module.exports = {
    crearCacheExplicita,
    configDeLlamada,
    esFallaDeCache,
    motivo,
    leerActiva,
    TTL_S,
    RENOVAR_SI_QUEDAN_MS,
    MARGEN_VENCIMIENTO_MS,
    ESPERA_ENTRE_INTENTOS_MS,
    LIMITE_OPERACION_MS,
    FALLAS_PARA_APAGAR,
    NOMBRE_VISIBLE,
};

'use strict';

/**
 * disyuntor_modelos.js
 * Deja de preguntarle por un rato a un modelo de Gemini que acaba de fallar seguido.
 *
 * La conversación fija de cadena_modelos.js solo le ahorra la espera al cliente que
 * ya la pagó: cuando Google satura el principal, cada conversación nueva le volvía a
 * preguntar primero a él y se comía sus 30 s antes de pasar al respaldo. Con el
 * disyuntor, dos fallas (503 o timeout) en 3 minutos lo ponen en pausa 5 minutos y
 * todas las conversaciones se lo saltan. Al terminar la pausa, una sola llamada lo
 * prueba: si contesta vuelve a la cadena; si falla, otra pausa. No hace llamadas
 * propias: aprende de las que ya hace el bot (Antonio, 8-dic-2026).
 */

const FALLAS_PARA_PAUSAR = 2;
const VENTANA_FALLAS_MS = 3 * 60 * 1000;
const PAUSA_MS = 5 * 60 * 1000;

/**
 * @param {object} [opts]
 * @param {number} [opts.fallasParaPausar]
 * @param {number} [opts.ventanaMs]  Fallas más viejas que esto ya no cuentan.
 * @param {number} [opts.pausaMs]
 * @param {() => number} [opts.ahora]
 * @param {(msg: string) => void} [opts.log]
 */
function crearDisyuntor(opts = {}) {
    const fallasParaPausar = opts.fallasParaPausar ?? FALLAS_PARA_PAUSAR;
    const ventanaMs = opts.ventanaMs ?? VENTANA_FALLAS_MS;
    const pausaMs = opts.pausaMs ?? PAUSA_MS;
    const ahora = opts.ahora ?? Date.now;
    const log = opts.log ?? console.log;

    const fallas = new Map();     // modelo → ms de sus fallas recientes
    const pausaHasta = new Map(); // modelo → ms en que termina su pausa
    const enPrueba = new Set();   // modelos con su llamada de prueba corriendo

    function pausar(modelo, motivo) {
        pausaHasta.set(modelo, ahora() + pausaMs);
        fallas.delete(modelo);
        log(`🔌 ${modelo} ${motivo}: se salta ${Math.round(pausaMs / 60000)} min`);
    }

    return {
        /**
         * ¿Se le pregunta? En pausa, no. Al terminar la pausa deja pasar una sola
         * llamada de prueba; las demás se lo siguen saltando mientras corre.
         * Llamarla solo justo antes de preguntarle: apartar la prueba es su efecto.
         */
        puedeIntentar(modelo) {
            const hasta = pausaHasta.get(modelo);
            if (hasta === undefined) return true;
            if (ahora() < hasta || enPrueba.has(modelo)) return false;
            enPrueba.add(modelo);
            return true;
        },

        /** Contestó: se borra su historial de fallas y, si estaba en pausa, vuelve. */
        registrarExito(modelo) {
            fallas.delete(modelo);
            enPrueba.delete(modelo);
            if (pausaHasta.delete(modelo)) log(`🔌 ${modelo} volvió a contestar: regresa a la cadena`);
        },

        /** Un 503 o un timeout. Los demás errores no dicen nada de la saturación. */
        registrarFalla(modelo) {
            if (pausaHasta.has(modelo)) {
                // En pausa solo cuenta la prueba; una llamada que salió antes de la
                // pausa y falla tarde no la alarga.
                if (enPrueba.delete(modelo)) pausar(modelo, 'falló la prueba');
                return;
            }
            const t = ahora();
            const recientes = (fallas.get(modelo) || []).filter((f) => t - f < ventanaMs);
            recientes.push(t);
            fallas.set(modelo, recientes);
            if (recientes.length >= fallasParaPausar) {
                pausar(modelo, `falló ${recientes.length} veces en ${Math.round(ventanaMs / 60000)} min`);
            }
        },
    };
}

module.exports = { crearDisyuntor, FALLAS_PARA_PAUSAR, VENTANA_FALLAS_MS, PAUSA_MS };

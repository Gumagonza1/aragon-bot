'use strict';
// ─── EL PIN AL ABRIR UNA SESIÓN NUEVA ───────────────────────────────────────
//
// Después de más de 3 h sin escribir empieza una sesión nueva, y el pin de la
// sesión anterior se olvida: el cliente puede estar en otro lado. Pero el pin
// se guarda en cuanto llega el mensaje, y la sesión nueva se abre después,
// cuando el buffer suelta el turno. Si el pin venía entre los primeros mensajes
// de la sesión, la limpieza lo borraba como si fuera viejo.
//
// 21-nov-2026: un cliente con "20" en el nombre (tarifa heredada), que no
// escribía desde hacía 53 días, mandó "Combo del mes" y su pin a 1.58 km en el
// mismo segundo. El pin se borró, y la cuenta "corrigió" el envío de $25 (lo
// que toca por el pin) a $20 (lo del nombre). La IA sí había visto el pin.

/**
 * ¿El pin guardado es de la sesión anterior?
 * @param {{ts?: number}|undefined} pin  el de gpsCliente[memKey]
 * @param {number} ultimoTurno  cuándo se contestó el último turno de la sesión anterior
 * @returns {boolean} true si hay que olvidarlo
 */
function pinDeSesionAnterior(pin, ultimoTurno) {
    if (!pin) return false;
    // Sin hora no se sabe de cuándo es: se olvida, como antes.
    if (!Number.isFinite(pin.ts)) return true;
    return !(pin.ts > ultimoTurno);
}

module.exports = { pinDeSesionAnterior };

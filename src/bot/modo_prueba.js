'use strict';
// ─── MODO PRUEBA DEL HACKATÓN ────────────────────────────────────────────────
//
// Antonio (30-nov-2026, Hackatón México): los jueces escriben la palabra clave
// ("Hackatón CoDi") y siguen el flujo REAL: carta, cuenta, ORDEN CONFIRMADA,
// ticket en Loyverse y cobro CoDi de verdad. Lo único distinto:
//   - contesta a cualquier hora (el jurado evalúa del 12 al 14-dic y el 14 es
//     lunes, cerrado);
//   - es para recoger (el domicilio solo llega en Culiacán) y se paga con CoDi
//     aunque sea para recoger: el cobro es de $1;
//   - el ticket de Loyverse lleva "PRUEBA HACKATON - NO COCINAR" en la nota
//     (las vistas de ventas dejan fuera 'PRUEBA%', aragon-mlops MARCAS_PRUEBA);
//   - NO se imprime, no entra a la pantalla de cocina ni a la app del
//     repartidor: si estamos en horario de cocina, no se prepara.
//
// Que un reinicio a media prueba no lo vuelva pedido real: el chat sigue en
// modo prueba mientras la bienvenida esté en la sesión actual de su historial
// (que sí se guarda), no solo en memoria.
//
// "Cualquier celular que escriba eso debe poder acceder al demo" (Antonio,
// 30-nov-2026): la palabra clave entra también desde un número admin (que si
// no, el bot solo escucha como consola de comandos) y desde un chat pausado
// (pidió humano, se acabó el tiempo de la IA o alguien contestó a mano): se
// reanuda. Ver entrada().

const VIGENCIA_MS = 3 * 60 * 60_000;           // lo mismo que dura una sesión del bot
const MONTO_PRUEBA = 1;
const NOTA_PRUEBA = 'PRUEBA HACKATON - NO COCINAR';
const MARCA_HISTORIAL = 'Modo prueba del Hackatón activado';
const MARCA_SESION = '--- NUEVA SESIÓN';
const RECIBOS_MAX = 500;

const normalizar = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * ¿El mensaje trae la palabra clave? ("Hackatón CoDi", sin importar acentos ni
 * mayúsculas; también "Hackathon CoDi", como lo escribe medio mundo)
 */
const esClave = texto => /\bhackath?on\s*codi\b/.test(normalizar(texto));

/** ¿La sesión actual del historial tiene la bienvenida del modo prueba? */
function enHistorial(historial) {
    const h = String(historial || '');
    const inicio = h.lastIndexOf(MARCA_SESION);
    return h.slice(inicio < 0 ? 0 : inicio).includes(MARCA_HISTORIAL);
}

/**
 * Qué pasa con un mensaje entrante antes del flujo de siempre.
 *   'consola' → comando de un admin ("!…", "autorizo las promociones").
 *   'clave'   → la palabra clave: prende el modo prueba desde cualquier
 *               celular, aunque sea admin o el chat esté pausado.
 *   'callar'  → admin fuera del modo prueba, o chat pausado: no se contesta.
 *   'seguir'  → el flujo de siempre (un admin en modo prueba es un cliente más).
 */
function entrada({ admin = false, comando = false, clave = false, enPrueba = false, pausado = false } = {}) {
    if (admin && comando) return 'consola';
    if (clave) return 'clave';
    if (admin && !enPrueba) return 'callar';
    if (pausado) return 'callar';
    return 'seguir';
}

function crearModoPrueba({ ahora = () => Date.now(), vigenciaMs = VIGENCIA_MS } = {}) {
    const chats = new Map();      // chatId → hasta cuándo
    const recibos = new Set();    // tickets de prueba: nunca a la impresora

    function activar(chatId) { chats.set(chatId, ahora() + vigenciaMs); }

    /** @param {string} [historial] el del chat, por si el bot se reinició */
    function activo(chatId, historial) {
        const hasta = chats.get(chatId);
        if (hasta && ahora() <= hasta) return true;
        chats.delete(chatId);
        if (enHistorial(historial)) { activar(chatId); return true; }
        return false;
    }

    function marcarRecibo(recibo) {
        recibos.add(String(recibo));
        if (recibos.size > RECIBOS_MAX) recibos.delete(recibos.values().next().value);
    }
    const esReciboDePrueba = recibo => recibos.has(String(recibo));

    return { activar, activo, marcarRecibo, esReciboDePrueba };
}

const BIENVENIDA =
    `🧪 *${MARCA_HISTORIAL}.*\n\n` +
    'Haz tu pedido como cualquier cliente, *para recoger* (el domicilio solo llega en Culiacán). ' +
    'Por ejemplo: «2 tacos de asada para recoger».\n\n' +
    'Al confirmar te llega a la app de tu banco un cobro *CoDi* de *$1*. ' +
    'Es un pedido de prueba: no se prepara.\n\n' +
    'Si algo se atora, vuelve a escribir «Hackatón CoDi».';

// Va en el DATO INTERNO de cada mensaje de un chat en modo prueba.
const CONTEXTO_IA =
    '🧪 MODO PRUEBA DEL HACKATÓN: este cliente es un juez probando el cobro con CoDi. ' +
    'Atiéndelo exactamente como a cualquier cliente (carta, cuenta y ORDEN CONFIRMADA), con esta excepción: ' +
    'el pedido es PARA RECOGER y se paga con CoDi. Si pide domicilio, dile que en la prueba es solo para recoger ' +
    'porque el domicilio solo llega en Culiacán. En la ORDEN CONFIRMADA escribe "PAGO: CoDi" aunque sea para ' +
    'recoger, sin preguntar con cuánto paga. Si pregunta, el pedido de prueba no se prepara y el cobro CoDi es de $1.';

module.exports = {
    crearModoPrueba, esClave, enHistorial, entrada,
    BIENVENIDA, CONTEXTO_IA, MONTO_PRUEBA, NOTA_PRUEBA, MARCA_HISTORIAL,
};

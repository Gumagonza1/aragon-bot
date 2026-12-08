// 📅 PRODUCTOS CON DÍA PROPIO — qué debe verse hoy y qué no.
//
// Varios productos traen el día escrito en el nombre: "Combo Miércoles",
// "Combo Jueves". Hoy se ocultan y se muestran a mano, y por eso se desfasan:
// el 21-ago-2026, viernes, el Combo Miércoles estaba oculto pero el Combo Jueves
// seguía visible. Este módulo decide por el nombre, sin listas que mantener.
//
// La zona es GMT-7 fija (America/Hermosillo, sin horario de verano), igual que
// el resto del bot. Sin eso, entre las 18:00 y las 23:30 —que en UTC ya es el
// día siguiente— el combo del día se ocultaría a media venta.

const ZONA = 'America/Hermosillo';

const DIAS = {
    domingo: 0, lunes: 1, martes: 2, miercoles: 3,
    jueves: 4, viernes: 5, sabado: 6,
};

const MESES = {
    enero: 0, febrero: 1, marzo: 2, abril: 3, mayo: 4, junio: 5,
    julio: 6, agosto: 7, septiembre: 8, octubre: 9, noviembre: 10, diciembre: 11,
};

// "Finde" en el negocio es sábado y domingo. Si algún día entra el viernes,
// se cambia aquí y en ningún otro lado.
const FINDE = [DIAS.sabado, DIAS.domingo];

function normalizar(texto) {
    return String(texto || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')  // marcas de acento combinantes
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

/** La hora del negocio, no la del servidor. */
function ahora(momento = new Date()) {
    return new Date(momento.toLocaleString('en-US', { timeZone: ZONA }));
}

/**
 * Qué agenda declara el nombre de un producto.
 *
 * - `{ tipo: 'dias', dias: [3] }`   → "Combo Miércoles"
 * - `{ tipo: 'meses', meses: [7] }` → "Combo Agosto"
 * - `null`                          → sin día propio; la agenda no lo toca
 *
 * "Combo del Mes" devuelve null a propósito: es el combo del mes en curso, se
 * vende todos los días, y no hay nada que programar.
 */
function agendaDe(nombre) {
    const n = normalizar(nombre);
    const palabras = new Set(n.split(' '));

    const dias = [];
    for (const [dia, numero] of Object.entries(DIAS)) {
        // Singular y plural: "miercoles" ya es igual en ambos, "jueves" también,
        // pero "sabado"/"sabados" y "domingo"/"domingos" no.
        if (palabras.has(dia) || palabras.has(dia + 's')) dias.push(numero);
    }
    if (palabras.has('finde') || n.includes('fin de semana')) dias.push(...FINDE);
    if (dias.length) return { tipo: 'dias', dias: [...new Set(dias)] };

    if (n.includes('del mes') || n.includes('de la semana')) return null;

    const meses = [];
    for (const [mes, numero] of Object.entries(MESES)) {
        if (palabras.has(mes)) meses.push(numero);
    }
    if (meses.length) return { tipo: 'meses', meses };

    return null;
}

/** True si ese producto toca venderse en ese momento. */
function tocaHoy(nombre, momento = new Date()) {
    const agenda = agendaDe(nombre);
    if (!agenda) return true;
    const base = ahora(momento);
    if (agenda.tipo === 'dias') return agenda.dias.includes(base.getDay());
    return agenda.meses.includes(base.getMonth());
}

/**
 * Qué mover hoy por agenda, sin tocar nada.
 *
 * `ocultadosPorExistencias` son los productos que la sincronización de
 * no_disponible.txt tiene ocultos. La agenda no los destapa aunque sea su día:
 * si se acabó, se acabó, aunque hoy sea miércoles.
 */
function planearAgenda(productos, momento = new Date(), ocultadosPorExistencias = new Set()) {
    const ocultar = [];
    const mostrar = [];

    for (const p of productos) {
        const agenda = agendaDe(p.nombre);
        if (!agenda) continue;
        const debeVerse = tocaHoy(p.nombre, momento);

        if (!debeVerse && !p.oculto) ocultar.push({ producto: p, agenda });
        if (debeVerse && p.oculto && !ocultadosPorExistencias.has(p.id)) {
            mostrar.push({ producto: p, agenda });
        }
    }

    return { ocultar, mostrar, momento: ahora(momento) };
}

module.exports = { DIAS, MESES, FINDE, ZONA, normalizar, ahora, agendaDe, tocaHoy, planearAgenda };

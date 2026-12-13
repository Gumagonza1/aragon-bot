'use strict';
// ─── BANCOS Y FECHAS PARA EL CEP ────────────────────────────────────────────
//
// El CEP de Banxico pide el banco que manda y el que recibe por su código de
// participante SPEI (5 dígitos). El comprobante trae el nombre como lo escribe
// cada banco ("Citibanamex", "Nu", "BBVA Bancomer"…), así que aquí se traduce
// contra la lista de Banxico (instituciones.do). Si Banxico no da la lista, se
// usa BANCOS_RESPALDO.

// Los más comunes, de la lista de Banxico del 12-dic-2026.
const BANCOS_RESPALDO = [
    ['40002', 'BANAMEX'], ['40012', 'BBVA MEXICO'], ['40014', 'SANTANDER'], ['40021', 'HSBC'],
    ['40030', 'BAJIO'], ['40036', 'INBURSA'], ['40044', 'SCOTIABANK'], ['40058', 'BANREGIO'],
    ['40062', 'AFIRME'], ['40072', 'BANORTE'], ['40127', 'AZTECA'], ['40130', 'COMPARTAMOS'],
    ['40137', 'BANCOPPEL'], ['40138', 'UALA'], ['40167', 'HEY BANCO'], ['40170', 'REVOLUT BANK'],
    ['40638', 'NUBANK'], ['90646', 'STP'], ['90661', 'KLAR'], ['90699', 'FONDEADORA'],
    ['90721', 'albo'], ['90722', 'Mercado Pago W'], ['90723', 'Cuenca'], ['90728', 'SPIN BY OXXO'],
].map(([codigo, nombre]) => ({ codigo, nombre }));

const CODIGO_STP = '90646';

// Cómo lo escriben los comprobantes → cómo se llama en la lista de Banxico.
const ALIAS = {
    citibanamex: 'banamex', 'banco nacional de mexico': 'banamex',
    bancomer: 'bbva mexico', 'bbva bancomer': 'bbva mexico', bbva: 'bbva mexico',
    nu: 'nubank', 'nu mexico': 'nubank',
    'mercado pago': 'mercado pago w', mercadopago: 'mercado pago w',
    spin: 'spin by oxxo', 'spin oxxo': 'spin by oxxo',
    hey: 'hey banco', 'banco azteca': 'azteca', coppel: 'bancoppel', 'banco coppel': 'bancoppel',
    scotia: 'scotiabank', 'banco del bajio': 'bajio', revolut: 'revolut bank',
    'banco inbursa': 'inbursa', 'banco santander': 'santander',
};

const PALABRAS_DE_RELLENO = /\b(banco|bank|s\.?\s?a\.?|de c\.?v\.?|institucion de banca multiple|grupo financiero|mexico|méxico)\b/g;

/** minúsculas, sin acentos ni signos. */
function normalizar(s) {
    return String(s || '')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** El código de participante de un banco escrito como venga; null si no se reconoce. */
function codigoDeBanco(nombre, instituciones = BANCOS_RESPALDO) {
    const n = normalizar(nombre);
    if (!n) return null;
    const buscado = ALIAS[n] || n;
    const lista = instituciones.map((i) => ({ ...i, n: normalizar(i.nombre) }));
    const exacto = lista.find((i) => i.n === buscado);
    if (exacto) return exacto.codigo;
    // Sin "banco", "S.A.", "México"…: "Banco Santander México" → "santander".
    const corto = normalizar(buscado.replace(PALABRAS_DE_RELLENO, ' '));
    if (corto.length < 3) return null;
    const aliasCorto = ALIAS[corto] || corto;
    const igual = lista.find((i) => i.n === aliasCorto || normalizar(i.n.replace(PALABRAS_DE_RELLENO, ' ')) === aliasCorto);
    if (igual) return igual.codigo;
    const contiene = lista.filter((i) => i.n.length >= 3 && (aliasCorto.includes(i.n) || i.n.includes(aliasCorto)));
    return contiene.length === 1 ? contiene[0].codigo : null;
}

/**
 * Los emisores a probar, en orden: el del comprobante y STP (las apps que usan
 * STP por detrás aparecen así en Banxico). Máximo dos.
 */
function emisoresAProbar(nombre, instituciones) {
    const codigo = codigoDeBanco(nombre, instituciones);
    return [...new Set([codigo, CODIGO_STP].filter(Boolean))].slice(0, 2);
}

/** El participante de una CLABE: sus 3 primeros dígitos son los 3 últimos del código. */
function codigoDeClabe(clabe, instituciones = BANCOS_RESPALDO) {
    const pref = String(clabe || '').replace(/\D/g, '').slice(0, 3);
    if (pref.length !== 3) return null;
    const hay = instituciones.filter((i) => i.codigo.endsWith(pref));
    return hay.length === 1 ? hay[0].codigo : null;
}

/** AAAA-MM-DD → dd-mm-aaaa, como lo pide Banxico. */
function fechaBanxico(iso) {
    const [a, m, d] = String(iso).split('-');
    return `${d}-${m}-${a}`;
}

/** El día (AAAA-MM-DD) y la hora en el centro del país. */
function enElCentro(ms) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
    return { dia: `${p.year}-${p.month}-${p.day}`, hora: Number(p.hour) };
}

/**
 * Los días a consultar (dd-mm-aaaa), máximo dos: el del comprobante y el de hoy
 * en el centro; pasada la medianoche del centro, también el de ayer.
 */
function fechasAConsultar({ fechaComprobante, ahora }) {
    const hoy = enElCentro(ahora);
    const dias = [];
    if (fechaComprobante) dias.push(fechaComprobante);
    dias.push(hoy.dia);
    if (hoy.hora < 2) dias.push(enElCentro(ahora - 3 * 60 * 60 * 1000).dia);
    return [...new Set(dias)].slice(0, 2).map(fechaBanxico);
}

/** Las combinaciones fecha × emisor de cada vuelta: máximo dos consultas. */
function consultasDeUnaVuelta(fechas, emisores) {
    const res = [];
    for (const emisor of emisores) for (const fecha of fechas) res.push({ fecha, emisor });
    // Primero la fecha del comprobante con su banco; luego lo más probable que falte.
    return res.sort((a, b) => (fechas.indexOf(a.fecha) + emisores.indexOf(a.emisor)) - (fechas.indexOf(b.fecha) + emisores.indexOf(b.emisor))).slice(0, 2);
}

module.exports = {
    BANCOS_RESPALDO, CODIGO_STP, normalizar, codigoDeBanco, emisoresAProbar, codigoDeClabe,
    fechasAConsultar, consultasDeUnaVuelta, enElCentro,
};

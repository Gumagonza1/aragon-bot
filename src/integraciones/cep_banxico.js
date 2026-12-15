'use strict';
// ─── CEP DE BANXICO ─────────────────────────────────────────────────────────
//
// Toda transferencia SPEI tiene un Comprobante Electrónico de Pago (CEP) que
// cualquiera puede consultar en banxico.org.mx/cep con la fecha, la clave de
// rastreo, el banco que manda, el que recibe, la cuenta y el monto. No hay API
// oficial: es el formulario de la página. Probado el 12-dic-2026 con un pago
// real de Banamex a la cuenta del negocio (Antonio pidió validar así las
// transferencias: los que pagan por STP o neobancos no tienen CoDi).
//
// Banxico detecta robots, así que aquí se consulta con cuidado:
// - nunca dos peticiones con menos de CEP_ESPACIO_MIN_MS, aunque haya varios
//   clientes a la vez (van en fila);
// - una sola sesión (cookie) para varias consultas;
// - si pide el código de seguridad, contesta algo raro o un 403/429, se deja de
//   consultar CEP_PAUSA_MS y NO se intenta resolver el captcha.
//
// Trampas (ver memoria reference_cep_banxico):
// - `fecha` es el día en que se hizo la transferencia (hora del centro), no la
//   FechaOperacion: una del sábado sale con FechaOperacion del lunes.
// - El emisor es el participante SPEI: las apps que usan STP por detrás
//   aparecen como STP (90646) aunque el comprobante diga otro nombre.

const CEP_BASE            = 'https://www.banxico.org.mx/cep';
const CEP_TIMEOUT_MS      = 15000;
const CEP_ESPACIO_MIN_MS  = 10000;
const CEP_SESION_MS       = 15 * 60 * 1000;
const CEP_PAUSA_MS        = 60 * 60 * 1000;
const CEP_USER_AGENT      = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

class CepPausado extends Error {
    constructor(motivo, hasta) {
        super(`CEP en pausa: ${motivo}`);
        this.name = 'CepPausado';
        this.motivo = motivo;
        this.hasta = hasta;
    }
}

/** Los atributos de una etiqueta del XML del CEP (sin dependencias). */
function atributos(xml, etiqueta) {
    const m = new RegExp(`<${etiqueta}\\b([^>]*)>`).exec(xml);
    const res = {};
    if (!m) return res;
    for (const a of m[1].matchAll(/([A-Za-z_][\w.-]*)="([^"]*)"/g)) res[a[1]] = a[2];
    return res;
}

/** Lo que importa del XML <SPEI_Tercero> que devuelve Banxico. */
function leerXmlCep(xml) {
    const t = atributos(xml, 'SPEI_Tercero');
    const b = atributos(xml, 'Beneficiario');
    const o = atributos(xml, 'Ordenante');
    if (!t.claveRastreo && !b.MontoPago) return null;
    return {
        claveRastreo:  t.claveRastreo || null,
        fechaOperacion: t.FechaOperacion || null,
        hora:          t.Hora || null,
        bancoReceptor: b.BancoReceptor || null,
        cuenta:        b.Cuenta || null,
        monto:         b.MontoPago != null ? Number(b.MontoPago) : null,
        concepto:      b.Concepto || null,
        bancoEmisor:   o.BancoEmisor || null,
        ordenante:     o.Nombre || null,
    };
}

/** ¿Qué dijo valida.do? encontrado | no_encontrado | raro */
function leerRespuestaValida(html) {
    const texto = String(html || '');
    if (/Descargar CEP/i.test(texto)) return 'encontrado';
    if (/Operaci(?:ó|o|&oacute;)n no encontrada/i.test(texto)) return 'no_encontrado';
    return 'raro';
}

/**
 * @param {object} [o]
 * @param {Function} [o.fetch]   fetch de Node (se inyecta en las pruebas)
 * @param {Function} [o.ahora]   reloj en ms
 * @param {Function} [o.dormir]  espera en ms
 */
function crearClienteCep({ fetch = globalThis.fetch, ahora = Date.now, dormir, log = console } = {}) {
    dormir = dormir || ((ms) => new Promise((r) => setTimeout(r, ms)));
    let cookies = new Map();
    let sesionDesde = 0;
    let ultimaPeticion = 0;
    let fila = Promise.resolve();
    let pausaHasta = 0;
    let pausaMotivo = '';
    const institucionesPorFecha = new Map();

    function pausar(motivo) {
        pausaHasta = ahora() + CEP_PAUSA_MS;
        pausaMotivo = motivo;
        cookies = new Map();
        sesionDesde = 0;
        log.error?.(`⏸️ CEP de Banxico en pausa 1 h: ${motivo}`);
        throw new CepPausado(motivo, pausaHasta);
    }

    function revisarPausa() {
        if (ahora() < pausaHasta) throw new CepPausado(pausaMotivo, pausaHasta);
    }

    /** Una petición, en fila y con el espacio mínimo desde la anterior. */
    function pedir(url, opciones = {}) {
        const turno = fila.then(async () => {
            revisarPausa();
            const falta = ultimaPeticion + CEP_ESPACIO_MIN_MS - ahora();
            if (falta > 0) await dormir(falta);
            ultimaPeticion = ahora();
            const headers = {
                'User-Agent': CEP_USER_AGENT,
                'Accept-Language': 'es-MX,es;q=0.9',
                ...(opciones.headers || {}),
            };
            if (cookies.size) headers.Cookie = [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');
            const r = await fetch(url, { ...opciones, headers, signal: AbortSignal.timeout(CEP_TIMEOUT_MS) });
            const nuevas = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [];
            for (const c of nuevas) {
                const [par] = c.split(';');
                const i = par.indexOf('=');
                if (i > 0) cookies.set(par.slice(0, i).trim(), par.slice(i + 1).trim());
            }
            const texto = await r.text();
            if (r.status === 403 || r.status === 429) pausar(`Banxico contestó ${r.status}`);
            if (r.status >= 400) throw new Error(`CEP ${r.status}`);
            return texto;
        });
        fila = turno.catch(() => {});
        return turno;
    }

    // Una sola sesión aunque lleguen varias consultas a la vez.
    let sesionEnCurso = null;
    function asegurarSesion() {
        if (sesionDesde && ahora() - sesionDesde < CEP_SESION_MS) return Promise.resolve();
        if (!sesionEnCurso) {
            cookies = new Map();
            sesionEnCurso = pedir(`${CEP_BASE}/`)
                .then(() => { sesionDesde = ahora(); })
                .finally(() => { sesionEnCurso = null; });
        }
        return sesionEnCurso;
    }

    /** Los bancos de SPEI de ese día: [{ codigo, nombre }]. Uno por día. */
    async function instituciones(fecha) {
        if (institucionesPorFecha.has(fecha)) return institucionesPorFecha.get(fecha);
        const texto = await pedir(`${CEP_BASE}/instituciones.do?fecha=${encodeURIComponent(fecha)}`);
        let lista = [];
        try {
            lista = (JSON.parse(texto).instituciones || [])
                .filter((x) => Array.isArray(x) && x.length >= 2)
                .map(([codigo, nombre]) => ({ codigo: String(codigo), nombre: String(nombre) }));
        } catch (e) {
            throw new Error('CEP: la lista de bancos no es JSON');
        }
        if (lista.length) institucionesPorFecha.set(fecha, lista);
        return lista;
    }

    /**
     * Busca una transferencia.
     * @param {{fecha:string, clave:string, emisor:string, receptor:string, cuenta:string, monto:number}} q
     *        fecha en dd-mm-aaaa
     * @returns {Promise<{encontrado:boolean, cep?:object}>}
     * @throws {CepPausado} si Banxico pidió captcha o contestó algo inesperado
     */
    async function consultar(q) {
        revisarPausa();
        await asegurarSesion();
        const cuerpo = new URLSearchParams({
            tipoCriterio: 'T',
            fecha: q.fecha,
            criterio: q.clave,
            emisor: q.emisor,
            receptor: q.receptor,
            cuenta: q.cuenta,
            receptorParticipante: '0',
            monto: Number(q.monto).toFixed(2),
            captcha: 'c',
            tipoConsulta: '1',
        });
        const html = await pedir(`${CEP_BASE}/valida.do`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: `${CEP_BASE}/` },
            body: cuerpo.toString(),
        });
        const lectura = leerRespuestaValida(html);
        if (lectura === 'no_encontrado') return { encontrado: false };
        if (lectura === 'raro') {
            pausar(/captcha|c(?:ó|o|&oacute;)digo de seguridad/i.test(html)
                ? 'pidió el código de seguridad'
                : 'contestó una página que no se reconoce');
        }
        const xml = await pedir(`${CEP_BASE}/descarga.do?formato=XML`, { headers: { Referer: `${CEP_BASE}/valida.do` } });
        const cep = leerXmlCep(xml);
        // Lo encontró pero no dio el XML: cuenta como encontrado, sin detalle.
        return { encontrado: true, cep };
    }

    return { consultar, instituciones, pausadoHasta: () => pausaHasta };
}

module.exports = {
    crearClienteCep, leerXmlCep, leerRespuestaValida, CepPausado,
    CEP_ESPACIO_MIN_MS, CEP_PAUSA_MS,
};

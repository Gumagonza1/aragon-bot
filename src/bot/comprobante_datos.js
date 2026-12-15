'use strict';
// ─── LOS DATOS DEL COMPROBANTE ──────────────────────────────────────────────
//
// Para buscar una transferencia en el CEP de Banxico (validar_transferencia.js)
// hacen falta la clave de rastreo, el banco que la mandó, el monto y la fecha.
// Vienen en la captura o el PDF que manda el cliente: Gemini los lee aquí, en
// una llamada aparte de la plática y con un esquema chico.

const ESQUEMA = {
    type: 'OBJECT',
    properties: {
        es_comprobante: { type: 'BOOLEAN' },
        clave_rastreo:  { type: 'STRING', nullable: true },
        banco_emisor:   { type: 'STRING', nullable: true },
        banco_receptor: { type: 'STRING', nullable: true },
        monto:          { type: 'NUMBER', nullable: true },
        fecha:          { type: 'STRING', nullable: true },
    },
    required: ['es_comprobante', 'clave_rastreo', 'banco_emisor', 'banco_receptor', 'monto', 'fecha'],
};

const INSTRUCCION = `<tarea>
Lee el archivo adjunto. Puede ser la captura o el PDF de una transferencia bancaria de México (SPEI).
</tarea>
<campos>
- es_comprobante: true solo si es el comprobante de una transferencia o pago ya hecho.
- clave_rastreo: la "Clave de rastreo" copiada EXACTA, letras y números, sin espacios. No es el número de autorización, ni la referencia, ni el folio.
- banco_emisor: el banco o la app desde donde se mandó (el de la cuenta de origen), como aparece.
- banco_receptor: el banco de la cuenta destino, como aparece.
- monto: el importe transferido en pesos, como número (238.5, sin signo ni comas).
- fecha: el día de la transferencia en formato AAAA-MM-DD.
</campos>
<reglas>
Si un dato no aparece o no se lee con seguridad, pon null. PROHIBIDO inventar o completar dígitos.
</reglas>`;

const RE_CLAVE = /^[A-Za-z0-9]{6,30}$/;
const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** Limpia lo que contestó el modelo; lo dudoso queda en null. */
function limpiar(crudo) {
    if (!crudo || typeof crudo !== 'object') return null;
    const clave = typeof crudo.clave_rastreo === 'string' ? crudo.clave_rastreo.replace(/[\s-]/g, '') : '';
    const monto = Number(crudo.monto);
    const fecha = typeof crudo.fecha === 'string' ? crudo.fecha.trim() : '';
    const texto = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 60) : null);
    return {
        esComprobante: crudo.es_comprobante === true,
        clave:         RE_CLAVE.test(clave) ? clave : null,
        bancoEmisor:   texto(crudo.banco_emisor),
        bancoReceptor: texto(crudo.banco_receptor),
        monto:         Number.isFinite(monto) && monto > 0 ? Math.round(monto * 100) / 100 : null,
        fecha:         RE_FECHA.test(fecha) ? fecha : null,
    };
}

/**
 * @param {object} o
 * @param {Function} o.generar  (contents, config) → Promise<string>: el texto JSON del modelo
 */
function crearLectorComprobante({ generar, log = console }) {
    /**
     * @param {{inlineData:{data:string, mimeType:string}}} adjunto  la imagen o el PDF tal como va a Gemini
     * @returns {Promise<object|null>} null si no se pudo leer
     */
    async function leer(adjunto) {
        if (!adjunto?.inlineData?.data) return null;
        try {
            const texto = await generar(
                [{ text: INSTRUCCION }, adjunto],
                { responseMimeType: 'application/json', responseSchema: ESQUEMA, maxOutputTokens: 1024 },
            );
            return limpiar(JSON.parse(texto));
        } catch (e) {
            log.error?.('⚠️ No se pudo leer el comprobante:', e.message);
            return null;
        }
    }
    return { leer };
}

module.exports = { crearLectorComprobante, limpiar, ESQUEMA };

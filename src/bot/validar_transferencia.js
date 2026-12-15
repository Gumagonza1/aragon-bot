'use strict';
// ─── VALIDAR LA TRANSFERENCIA CON BANXICO ───────────────────────────────────
//
// Antes, con la captura el bot decía «¡Transferencia recibida!» y el pedido
// entraba a la cocina sin que nadie viera si el dinero llegó. Ahora (Antonio,
// 12-dic-2026):
//
// 1. Llega la captura o el PDF → el bot dice «Espera un momento mientras
//    validamos tu transferencia» y el pedido todavía NO entra a la cocina.
// 2. Gemini lee del comprobante la clave de rastreo, el banco, el monto y la
//    fecha (comprobante_datos.js) y se busca en el CEP de Banxico al minuto, a
//    los 2 y a los 3 min (cep_banxico.js; nunca dos consultas con menos de 10 s).
// 3. Si aparece con el monto del pedido → «¡Transferencia recibida!» con el
//    tiempo estimado, y entra a la cocina.
// 4. Si a los 3 min no aparece → entra a la cocina igual, pero el bot NO dice
//    «recibida» ("si la transferencia no aparece, no puede decir recibida"):
//    «Ya estamos preparando tu pedido. Tu transferencia todavía no se refleja;
//    en cuanto llegue te confirmamos». Se avisa al admin y se sigue buscando a
//    los 6, 12, 20 y 30 min; si aparece, se le dice «¡Transferencia recibida!».
// 5. Lo que no se puede validar (sin clave de rastreo, del mismo banco que la
//    cuenta, comprobante ya usado en otro pedido, Banxico pidió captcha) va
//    como el 4, sin esperar.
//
// CEP_VALIDAR=apagado regresa al flujo de antes.

const {
    emisoresAProbar, codigoDeBanco, codigoDeClabe, fechasAConsultar, consultasDeUnaVuelta,
    enElCentro, BANCOS_RESPALDO,
} = require('./bancos_spei');

const PLAN_MS     = [60e3, 120e3, 180e3, 360e3, 720e3, 1200e3, 1800e3];
const DECISION_MS = 180e3;
const TOLERANCIA_MONTO = 0.5;

const MSG_VALIDANDO       = 'Espera un momento mientras validamos tu transferencia 🙏';
const MSG_SIGUE_VALIDANDO = 'Seguimos validando tu transferencia, en un momento te confirmamos 🙏';
const MSG_RECIBIDA        = '¡Transferencia recibida! Muchas gracias. 🌮';
const MSG_SIN_CONFIRMAR   = 'Ya estamos preparando tu pedido 🌮 Tu transferencia todavía no se refleja; en cuanto llegue te confirmamos.';
const MSG_NO_SE_REFLEJA   = 'Tu transferencia todavía no se refleja; en cuanto llegue te confirmamos. Tu pedido ya se está preparando 🌮';

// «¡Transferencia recibida! Muchas gracias. 🌮» y variantes de la IA.
const RE_FRASE_RECIBIDA = /¡?\s*Transferencia recibida\s*[!.]*(?:\s*(?:muchas\s+)?gracias[!.]*)?(?:\s*(?:🌮|😋|🙌|🙏|✅|😊))*/giu;

/** Cambia la frase «Transferencia recibida…» de la IA por otra (la primera; las demás se quitan). */
function reescribirRecibida(texto, reemplazo) {
    let primera = true;
    return String(texto || '').replace(RE_FRASE_RECIBIDA, () => {
        if (!primera) return '';
        primera = false;
        return reemplazo;
    }).replace(/\n{3,}/g, '\n\n').trim();
}

/** El renglón del DATO INTERNO mientras su transferencia no está confirmada. */
function bloqueDatoInterno(estado) {
    if (estado === 'validando') {
        return '🔎 SU TRANSFERENCIA SE ESTÁ VALIDANDO con el banco (tarda unos minutos): si pregunta, dile que en un momento le confirmamos. PROHIBIDO decir que ya se recibió.';
    }
    if (estado === 'sin_confirmar') {
        return '💸 SU TRANSFERENCIA TODAVÍA NO SE REFLEJA en el banco, pero su pedido ya se está preparando: si pregunta, dile eso. PROHIBIDO decir que ya se recibió.';
    }
    return '';
}

function textoAlerta(v, motivo, datos, extra = {}) {
    const razones = {
        no_se_leyo:        'no pude leer el comprobante',
        no_es_comprobante: 'el archivo no parece un comprobante de transferencia',
        sin_clave:         'el comprobante no trae clave de rastreo (o no se lee)',
        repetida:          `ese comprobante ya se usó${extra.previa ? ` en el #${extra.previa.receipts.join(', #')}` : ' en otro pedido'}`,
        mismo_banco:       'es del mismo banco que la cuenta: no pasa por Banxico',
        no_aparece:        'no apareció en Banxico en 3 min (sigo buscando hasta 30 min)',
        banxico_pausado:   'Banxico pidió el código de seguridad o contestó raro: dejé de consultarlo 1 h',
        monto_menor:       `Banxico dice $${extra.montoCep} y el pedido es de $${v.total}`,
        reinicio:          'el bot se reinició mientras la validaba',
        error:             'falló la validación',
    };
    const clave = datos?.clave ? `\nClave de rastreo: ${datos.clave}${datos.bancoEmisor ? ` (${datos.bancoEmisor})` : ''}` : '';
    return `⚠️ *Transferencia sin confirmar* — ${v.nombre || v.chatId}\n` +
        `#${v.receipts.join(', #')} · $${v.total}\n${razones[motivo] || motivo}${clave}\n` +
        'Ya entró a cocina: revísala en el banco antes de que salga la moto.';
}

/**
 * @param {object} o
 * @param {object} o.db            validaciones_transferencia_db.js
 * @param {object} o.cep           cep_banxico.js
 * @param {object} o.lector        comprobante_datos.js
 * @param {string} o.clabe         la cuenta a la que pagan
 * @param {boolean} o.activo       false = flujo de antes
 * @param {Function} o.enviarCliente  (v, texto) → Promise: manda y lo anota en el historial
 * @param {Function} o.cocinar     (receipts[]) → manda los tickets a la cocina
 * @param {Function} o.tiempoAlPagar (memKey) → Promise<string|null> (antes de cocinar)
 * @param {Function} o.avisarAdmin (texto) → Promise
 */
function crearValidadorTransferencias({
    db, cep, lector, clabe, activo, enviarCliente, cocinar, tiempoAlPagar, avisarAdmin,
    ahora = Date.now, dormir, log = console,
}) {
    dormir = dormir || ((ms) => new Promise((r) => setTimeout(r, ms)));
    const habilitado = () => Boolean(activo && db && cep && lector && clabe);

    async function mandar(v, texto) {
        try { await enviarCliente(v, texto); } catch (e) { log.error?.(`❌ No se pudo mandar a ${v.chatId}:`, e.message); }
    }
    function alertar(texto) {
        Promise.resolve().then(() => avisarAdmin(texto)).catch(() => {});
    }
    async function renglonTiempo(v) {
        try { return await tiempoAlPagar(v.memKey); } catch (e) { return null; }
    }

    /** A la cocina sin decir «recibida» (Antonio: si no aparece, no puede decir recibida). */
    async function soltarSinConfirmar(v, motivo, datos, extra = {}) {
        if (v.cocinado) return;
        v.cocinado = true;
        db.estado(v.id, extra.seguir ? 'sin_confirmar' : 'sin_validar', { motivo, tsFin: extra.seguir ? null : ahora() });
        const tiempo = await renglonTiempo(v);
        cocinar(v.receipts);
        log.log?.(`💸 #${v.receipts.join(', #')} a la cocina SIN confirmar la transferencia (${motivo})`);
        await mandar(v, MSG_SIN_CONFIRMAR + (tiempo ? `\n\n${tiempo}` : ''));
        alertar(textoAlerta(v, motivo, datos, extra));
    }

    async function encontrada(v, datos, cepLeido, monto) {
        const montoCep = cepLeido?.monto ?? monto;
        if (montoCep + TOLERANCIA_MONTO < Number(v.total)) {
            if (!v.cocinado) return soltarSinConfirmar(v, 'monto_menor', datos, { montoCep });
            db.estado(v.id, 'sin_validar', { motivo: 'monto_menor', tsFin: ahora() });
            alertar(textoAlerta(v, 'monto_menor', datos, { montoCep }));
            return;
        }
        db.estado(v.id, 'confirmada', { tsFin: ahora() });
        log.log?.(`✅ Transferencia del #${v.receipts.join(', #')} confirmada en Banxico ($${montoCep})`);
        if (!v.cocinado) {
            v.cocinado = true;
            const tiempo = await renglonTiempo(v);
            cocinar(v.receipts);
            await mandar(v, MSG_RECIBIDA + (tiempo ? `\n\n${tiempo}` : ''));
        } else {
            await mandar(v, MSG_RECIBIDA);
            alertar(`✅ Ya apareció en Banxico la transferencia del #${v.receipts.join(', #')} ($${montoCep}).`);
        }
    }

    async function listaDeBancos() {
        try {
            const lista = await cep.instituciones(enElCentro(ahora()).dia.split('-').reverse().join('-'));
            return lista.length ? lista : BANCOS_RESPALDO;
        } catch (e) {
            if (e.name === 'CepPausado') throw e;
            return BANCOS_RESPALDO;
        }
    }

    async function correr(v) {
        const datos = await lector.leer(v.adjunto);
        if (!datos) return soltarSinConfirmar(v, 'no_se_leyo', datos);
        if (!datos.esComprobante) return soltarSinConfirmar(v, 'no_es_comprobante', datos);
        if (!datos.clave) return soltarSinConfirmar(v, 'sin_clave', datos);
        db.anotarClave(v.id, datos.clave);
        const previa = db.claveUsada(datos.clave, v.id);
        if (previa) return soltarSinConfirmar(v, 'repetida', datos, { previa });

        let bancos;
        try { bancos = await listaDeBancos(); } catch (e) { return soltarSinConfirmar(v, 'banxico_pausado', datos); }
        const receptor = codigoDeClabe(clabe, bancos) || codigoDeClabe(clabe);
        if (receptor && codigoDeBanco(datos.bancoEmisor, bancos) === receptor) return soltarSinConfirmar(v, 'mismo_banco', datos);

        const consultas = consultasDeUnaVuelta(
            fechasAConsultar({ fechaComprobante: datos.fecha, ahora: v.inicio }),
            emisoresAProbar(datos.bancoEmisor, bancos),
        );
        const monto = datos.monto || Number(v.total);
        log.log?.(`🔎 #${v.receipts.join(', #')}: buscando en Banxico la clave ${datos.clave} (${datos.bancoEmisor || 'banco ?'}, $${monto})`);

        for (const t of PLAN_MS) {
            const falta = v.inicio + t - ahora();
            if (falta > 0) await dormir(falta);
            for (const c of consultas) {
                let r;
                try {
                    r = await cep.consultar({ ...c, clave: datos.clave, receptor, cuenta: clabe, monto });
                } catch (e) {
                    if (e.name !== 'CepPausado') { log.error?.('⚠️ CEP:', e.message); continue; }
                    if (!v.cocinado) return soltarSinConfirmar(v, 'banxico_pausado', datos);
                    db.estado(v.id, 'sin_validar', { motivo: 'banxico_pausado', tsFin: ahora() });
                    return;
                }
                if (r.encontrado) return encontrada(v, datos, r.cep, monto);
            }
            if (t === DECISION_MS && !v.cocinado) await soltarSinConfirmar(v, 'no_aparece', datos, { seguir: true });
        }
        db.estado(v.id, 'no_aparecio', { motivo: 'no_aparece', tsFin: ahora() });
        alertar(`❌ La transferencia del #${v.receipts.join(', #')} ($${v.total}) no apareció en Banxico en 30 min. Revísala en el banco.`);
    }

    /**
     * Empieza a validar. Si devuelve true, los tickets NO se mandan a la cocina:
     * lo hace la validación. Si devuelve false, va el flujo de antes.
     */
    function iniciar({ memKey, chatId, nombre, adjunto, receipts, total }) {
        if (!habilitado() || !receipts?.length || !adjunto?.inlineData?.data) return false;
        let id;
        try { id = db.crear({ memKey, chatId, nombre, receipts, total, ts: ahora() }); } catch (e) {
            log.error?.('❌ No se pudo anotar la validación:', e.message);
            return false;
        }
        const v = { id, memKey, chatId, nombre, adjunto, receipts, total, inicio: ahora(), cocinado: false };
        correr(v).catch((e) => {
            log.error?.('❌ Validación de transferencia:', e.message);
            return soltarSinConfirmar(v, 'error', null);
        }).catch(() => {});
        return true;
    }

    /** 'validando' | 'sin_confirmar' | null: cómo va la transferencia del cliente. */
    function activa(memKey) {
        if (!habilitado()) return null;
        try {
            const e = db.activa(memKey, ahora());
            if (!e || e === 'confirmada') return null;
            return e === 'validando' ? 'validando' : 'sin_confirmar';
        } catch (e) { return null; }
    }

    /** Al arrancar: lo que esperaba a Banxico va a la cocina; nada se queda sin cocinar. */
    async function reanudarPendientes() {
        if (!db) return;
        let filas = [];
        try { filas = db.pendientes(); } catch (e) { return; }
        for (const f of filas) {
            const v = { id: f.id, memKey: f.mem_key, chatId: f.chat_id, nombre: f.nombre, receipts: f.receipts, total: f.total, cocinado: f.estado !== 'validando' };
            db.estado(v.id, 'sin_validar', { motivo: 'reinicio', tsFin: ahora() });
            if (ahora() - f.ts_inicio > 6 * 60 * 60 * 1000) continue;
            if (!v.cocinado) {
                cocinar(v.receipts);
                await mandar(v, MSG_SIN_CONFIRMAR);
            }
            alertar(textoAlerta(v, 'reinicio', { clave: f.clave }));
        }
    }

    return { habilitado, iniciar, activa, reanudarPendientes };
}

module.exports = {
    crearValidadorTransferencias, reescribirRecibida, bloqueDatoInterno, textoAlerta,
    MSG_VALIDANDO, MSG_SIGUE_VALIDANDO, MSG_RECIBIDA, MSG_SIN_CONFIRMAR, MSG_NO_SE_REFLEJA,
    PLAN_MS, DECISION_MS,
};

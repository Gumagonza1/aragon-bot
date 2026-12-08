'use strict';
// ─── COBRO CODI AL CONFIRMAR LA ORDEN ────────────────────────────────────────
//
// Antonio (30-nov-2026, Hackatón México): el cliente que escoge CoDi recibe el
// cobro en la app de su banco y, si no lo acepta, una liga de pey (CoDi o
// tarjeta). El pedido NO entra a la cocina hasta que pey confirme el pago.
//
// El bot solo pide el cobro y le dice al cliente qué hacer. Todo lo demás lo
// hace tacos-api (POST /api/cobros/codi, services/cobros_codi.js): recibe el
// aviso de pago de pey, manda el ticket a la cocina, le confirma al cliente por
// la cola de WhatsApp y le manda la liga si a los 6 min no ha pagado (la
// notificación de pey vence a los 6 min, así no puede pagar las dos).
//
// Si no se puede cobrar con CoDi (pey o tacos-api caídos), el pedido no se
// queda atorado: va a la cocina y se cobra al entregar.

const TIEMPO_MS = 15_000;
const RE_CODI = /\bcodi\b/i;
const PREFIJO_COLA = 'codi-';   // los mensajes que tacos-api deja en la cola (cola_wa prefijo 'codi')

/** ¿El método de pago de la orden es CoDi? ("código" no cuenta). */
const esCodi = metodo => RE_CODI.test(String(metodo || ''));

/** ¿Este mensaje de la cola es de un cobro CoDi? Esos sí van a la memoria del chat. */
const esDeCobro = item => String(item?.id || '').startsWith(PREFIJO_COLA);

const dinero = n => `$${Number(n).toFixed(2).replace(/\.00$/, '')}`;

function crearCobroCodi({ apiUrl, token, fetch: f = (...a) => fetch(...a) }) {
    /** Nunca truena: si algo falla, { modo: 'error', motivo }. */
    async function cobrar({ recibo, telefono, monto, origen = 'bot' }) {
        try {
            const r = await f(new URL('/api/cobros/codi', apiUrl), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-api-token': token || '' },
                body: JSON.stringify({ recibo: String(recibo), telefono: telefono || undefined, monto: Number(monto), origen }),
                signal: AbortSignal.timeout(TIEMPO_MS),
            });
            const d = await r.json().catch(() => null);
            if (!r.ok || !d?.modo) return { modo: 'error', motivo: d?.error || `HTTP ${r.status}` };
            return d;
        } catch (e) {
            return { modo: 'error', motivo: e.message };
        }
    }
    return { cobrar };
}

/**
 * Lo que se le dice al cliente después de la confirmación, o null si nada.
 * @param {{prueba?: boolean}} [op]  pedido de prueba del hackatón (modo_prueba.js)
 */
function mensajeAlCliente(r, monto, { prueba = false } = {}) {
    if (prueba && r?.modo === 'push') {
        return `📲 Te mandé el cobro CoDi de prueba por *${dinero(monto)}* a la app de tu banco. ` +
            'Acéptalo ahí y en unos segundos te confirmo el pago.\n\n' +
            'Si no te llega en unos minutos, te mando una liga para pagar.';
    }
    if (prueba && r?.modo === 'liga' && r.url) {
        return `📲 Paga el pedido de prueba de *${dinero(monto)}* con CoDi o tarjeta aquí 👇\n${r.url}\n\n` +
            'En cuanto se registre el pago, te lo confirmo.';
    }
    if (prueba && r?.modo === 'error') {
        return 'No pude generar el cobro CoDi de prueba 😕 Vuelve a escribir «Hackatón CoDi» en unos minutos para intentarlo otra vez.';
    }
    if (r?.modo === 'push') {
        return `📲 Te mandé el cobro CoDi por *${dinero(monto)}* a la app de tu banco. ` +
            'Acéptalo ahí y tu pedido entra a la cocina en ese momento.\n\n' +
            'Si no te llega en unos minutos, te mando una liga para pagar.';
    }
    if (r?.modo === 'liga' && r.url) {
        return `📲 Paga tu pedido de *${dinero(monto)}* con CoDi o tarjeta aquí 👇\n${r.url}\n\n` +
            'En cuanto se registre el pago, tu pedido entra a la cocina.';
    }
    if (r?.modo === 'ya_pagado') return null;
    return 'No pude generar tu cobro CoDi 😕 Tu pedido ya va a la cocina; puedes pagar al recibirlo.';
}

module.exports = { crearCobroCodi, mensajeAlCliente, esCodi, esDeCobro };

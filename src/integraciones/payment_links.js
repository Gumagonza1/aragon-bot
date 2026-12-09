/**
 * payment_links.js — Generación de links de pago para Tacos Aragón.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * PASARELA ACTIVA — variable de entorno PASARELA_PAGO (docker-compose.yml)
 *   'stripe'      → Stripe (Checkout Session que arma tacos-api)
 *   'mercadopago' → Mercado Pago (Preference API), la de antes
 *   'none'        → Desactivado (no genera links)
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Stripe (Antonio, 9-dic-2026: "los link de pago que manda el bot cambialos por
 * stripe"): la liga la arma tacos-api (POST /api/cobros/stripe/liga,
 * services/liga_stripe_bot.js), que tiene las llaves de Stripe; el bot no las
 * guarda. Es la página de pago de Stripe por el total del ticket, vence a los
 * 30 min y lleva la referencia del ticket (TA-<ticket>). Como con Mercado
 * Pago, el ticket ya está en la cocina cuando se manda: la liga no decide nada.
 */

const fs   = require('fs');
const path = require('path');

const PASARELA_ACTIVA = process.env.PASARELA_PAGO || 'none';

const RUTA_DATOS = path.join(__dirname, '..', 'datos');
const TIEMPO_API_MS = 15_000;

function leerArchivo(nombre) {
    try { return fs.readFileSync(path.join(RUTA_DATOS, nombre), 'utf8').trim(); } catch(e) { return ''; }
}

// Credenciales — env var tiene prioridad sobre archivo en datos/
const MP_ACCESS_TOKEN  = process.env.MP_ACCESS_TOKEN  || leerArchivo('mp_access_token.txt');

/**
 * Genera un link de pago por el monto exacto del ticket.
 * @param {number} total       — Monto total en pesos MXN
 * @param {string} descripcion — Descripción visible en el link (ej. "Pedido Tacos Aragón #4096")
 * @param {string} referencia  — Referencia interna (ej. "TA-4096")
 * @returns {Promise<string|null>} URL del link de pago, o null si PASARELA_ACTIVA es 'none'
 */
async function generarLinkDePago(total, descripcion, referencia) {
    if (PASARELA_ACTIVA === 'mercadopago') return generarLinkMP(total, descripcion, referencia);
    if (PASARELA_ACTIVA === 'stripe')      return generarLinkStripe(total, descripcion, referencia);
    return null;
}

// ── Mercado Pago ──────────────────────────────────────────────────────────────
async function generarLinkMP(total, descripcion, referencia) {
    if (!MP_ACCESS_TOKEN) throw new Error('MP_ACCESS_TOKEN no configurado');
    const { MercadoPagoConfig, Preference } = require('mercadopago');
    const mpClient   = new MercadoPagoConfig({ accessToken: MP_ACCESS_TOKEN });
    const preference = new Preference(mpClient);
    const resp = await preference.create({
        body: {
            items: [{
                title:      descripcion,
                quantity:   1,
                unit_price: Number(total),
                currency_id: 'MXN',
            }],
            payment_methods: {
                excluded_payment_types: [
                    { id: 'ticket' },
                    { id: 'bank_transfer' },
                    { id: 'atm' },
                ],
            },
            expiration_date_to: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
            external_reference: referencia,
        }
    });
    return resp.init_point; // URL de pago en producción
}

// ── Stripe (por tacos-api) ────────────────────────────────────────────────────

/**
 * El cliente de POST /api/cobros/stripe/liga. Truena con el motivo si tacos-api
 * no da la liga: quien llama avisa al admin, como con Mercado Pago.
 */
function crearLigaStripe({ apiUrl, token, fetch: f = (...a) => fetch(...a) }) {
    return async function liga(total, descripcion, referencia) {
        if (!token) throw new Error('TACOS_API_TOKEN no configurado');
        let r;
        try {
            r = await f(new URL('/api/cobros/stripe/liga', apiUrl), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-api-token': token },
                body: JSON.stringify({ recibo: String(referencia), monto: Number(total), descripcion }),
                signal: AbortSignal.timeout(TIEMPO_API_MS),
            });
        } catch (e) {
            throw new Error(`tacos-api no contestó: ${e.message}`);
        }
        const d = await r.json().catch(() => null);
        // Solo una liga de Stripe: el bot nunca le manda al cliente otra cosa.
        if (!r.ok || typeof d?.url !== 'string' || !d.url.startsWith('https://')) {
            throw new Error(`tacos-api ${r.status}: ${d?.error || 'sin liga'}`);
        }
        return d.url;
    };
}

let _ligaStripe = null;
function generarLinkStripe(total, descripcion, referencia) {
    if (!_ligaStripe) {
        _ligaStripe = crearLigaStripe({
            apiUrl: process.env.TACOS_API_URL || 'http://tacos-api:3001',
            token: process.env.TACOS_API_TOKEN || '',
        });
    }
    return _ligaStripe(total, descripcion, referencia);
}

module.exports = { generarLinkDePago, crearLigaStripe, PASARELA_ACTIVA };

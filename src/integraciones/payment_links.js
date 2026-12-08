/**
 * payment_links.js — Generación de links de pago para Tacos Aragón.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * PASARELA ACTIVA — cambiar aquí o via variable de entorno PASARELA_PAGO
 *   'mercadopago' → Mercado Pago (Preference API)
 *   'stripe'      → Stripe (Checkout Session)
 *   'none'        → Desactivado (no genera links)
 * ─────────────────────────────────────────────────────────────────────────────
 */

const fs   = require('fs');
const path = require('path');

const PASARELA_ACTIVA = process.env.PASARELA_PAGO || 'none'; // ← CAMBIAR AQUÍ

const RUTA_DATOS = path.join(__dirname, '..', 'datos');

function leerArchivo(nombre) {
    try { return fs.readFileSync(path.join(RUTA_DATOS, nombre), 'utf8').trim(); } catch(e) { return ''; }
}

// Credenciales — env var tiene prioridad sobre archivo en datos/
const MP_ACCESS_TOKEN  = process.env.MP_ACCESS_TOKEN  || leerArchivo('mp_access_token.txt');
const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || leerArchivo('stripe_secret_key.txt');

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

// ── Stripe ────────────────────────────────────────────────────────────────────
async function generarLinkStripe(total, descripcion, referencia) {
    if (!STRIPE_SECRET_KEY) throw new Error('STRIPE_SECRET_KEY no configurado');
    const stripe  = require('stripe')(STRIPE_SECRET_KEY);
    const session = await stripe.checkout.sessions.create({
        payment_method_types: ['card'],
        line_items: [{
            price_data: {
                currency:     'mxn',
                product_data: { name: descripcion },
                unit_amount:  Math.round(Number(total) * 100), // Stripe usa centavos
            },
            quantity: 1,
        }],
        mode:        'payment',
        metadata:    { referencia },
        success_url: `https://wa.me/${process.env.WHATSAPP_NEGOCIO || ''}`,
        cancel_url:  `https://wa.me/${process.env.WHATSAPP_NEGOCIO || ''}`,
    });
    return session.url;
}

module.exports = { generarLinkDePago, PASARELA_ACTIVA };

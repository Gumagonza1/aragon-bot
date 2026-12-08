'use strict';
// ─── EL PEDIDO SE ESCRIBE UNA SOLA VEZ ───────────────────────────────────────
//
// Al confirmar, la IA escribía los productos hasta cuatro veces en la misma
// respuesta: los renglones del bloque ORDEN CONFIRMADA (lo que lee el cliente),
// `orden.items` (de donde sale el ticket), `cuenta.items` (lo que se cobra) y la
// ficha. Cada copia era una oportunidad de que no coincidieran, y cuando no
// coincidían el cliente leía una cosa y a la cocina le llegaba otra.
//
// Desde el 8-dic-2026 hay UNA lista: la de `orden.items`. La IA pone [PEDIDO]
// debajo de "🌮 PEDIDO:" y aquí se escriben los renglones desde esa lista, igual
// que cuenta_escrita.js escribe la cuenta donde va [CUENTA]. Si la IA escribe los
// renglones ella (por costumbre, o porque así se ven en el historial), se cambian
// igual por los del código: lo que manda es la lista.
//
// Antes de escribirla, la lista se arregla con reglas, sin adivinar:
//   - el nombre de cada producto se cambia por el del menú (producto_menu.js);
//   - un renglón con dos preparaciones ("2 planchadas, 1 natural y 1 con todo")
//     se parte en dos, porque un renglón del ticket lleva un solo modificador.
//
// Y se revisa (revisar): un producto que no es del menú, que no tiene precio o
// cuya carne no es la del nombre, una confirmación sin productos o con otros
// que los de la última cuenta que vio el cliente. Con eso index.js le pide otra
// respuesta a la IA una vez, diciéndole qué falló; si insiste, el pedido sigue
// y el admin se entera. Nada sale callado.

const cuentaEscrita = require('./cuenta_escrita');
const { itemsDelTexto } = require('./pedido_adicional');

const RE_MARCA   = /\[\s*PEDIDO\s*\]/i;
const RE_MARCA_G = /\[\s*PEDIDO\s*\]/gi;
// El encabezado del bloque y lo que sigue hasta el primer renglón que no es ni
// producto ("- 2 Taco…") ni la marca: ahí van los renglones del código.
// "(?!-)": el renglón de guiones que cierra el bloque no es un producto.
const RE_ENCABEZADO = /(PEDIDO:[ \t]*\n(?:[ \t]*\n)*)((?:[ \t]*(?:[-•*](?!-)[^\n]*|\[\s*PEDIDO\s*\][ \t]*)(?:\n|$))*)/i;
const RE_CONFIRMADA = /ORDEN CONFIRMADA/i;

// Los extras del catálogo en $0 van sin costo (ver cuenta.js): no son "sin precio".
const EXTRA_SIN_COSTO = /^extra\s+\S/i;

const sinAcentos = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const cantidad = it => Math.max(1, parseInt(it?.qty, 10) || 1);
/** Las instrucciones sin paréntesis de adentro ni comas sueltas: así las lee el ticket. */
const aplanar = mods => String(mods || '').replace(/[()]/g, ' ').replace(/\s+/g, ' ')
    .replace(/\s+,/g, ',').replace(/(?:,\s*){2,}/g, ', ').replace(/^[\s,]+|[\s,]+$/g, '');

const resolverDelMenu = (nombre, mods) => require('../integraciones/loyverse').resolverProducto(nombre, mods);
const carnesDelMenu = () => require('../integraciones/loyverse').carnesDelMenu();

/** ¿El texto trae la marca donde van los renglones del pedido? */
const tieneMarca = (texto) => RE_MARCA.test(String(texto || ''));

/** ¿Esta respuesta confirma una orden? */
const confirma = (json, texto) => !!json?.orden_confirmada || RE_CONFIRMADA.test(String(texto || ''));

// ── La lista ────────────────────────────────────────────────────────────────

// Cómo empieza una preparación: lo que distingue a una pieza de otra del mismo
// producto. "2 tortillas doradas" o "3 órdenes" no lo son.
const RE_PREPARACION = /^(?:con todo|complet|normal|natural|sin |sol[oa]s? |pur[oa] |de |asada|adobada|tripa|ubre|mixt|revuelt|dorad|semidorad|medio dorad|bien dorad)/;

/**
 * Parte en renglones un producto que trae varias preparaciones:
 *   {2, Planchada de asada, "asada, 1 natural, 1 con todo"}
 *     → {1, …, "asada, natural"} y {1, …, "asada, con todo"}
 * Solo si las piezas numeradas suman la cantidad y cada una es una preparación;
 * si no, el renglón se queda como vino.
 */
function partirPreparaciones(items) {
    const fuera = [];
    for (const it of Array.isArray(items) ? items : []) {
        const n = cantidad(it);
        const partes = aplanar(it?.mods).split(/\s*,\s*|\s+y\s+(?=\d)/).map(p => p.trim()).filter(Boolean);
        const numeradas = [], comunes = [];
        for (const p of partes) {
            const m = p.match(/^(\d+)\s+(.+)$/);
            if (m && RE_PREPARACION.test(sinAcentos(m[2]))) numeradas.push({ n: parseInt(m[1], 10), resto: m[2].trim() });
            else comunes.push(p);
        }
        const suma = numeradas.reduce((s, x) => s + x.n, 0);
        if (n < 2 || numeradas.length < 2 || suma !== n) { fuera.push(it); continue; }
        for (const x of numeradas) fuera.push({ ...it, qty: x.n, mods: [...comunes, x.resto].join(', ') });
    }
    return fuera;
}

/**
 * La lista ya arreglada: renglones partidos, y cada producto con el nombre del
 * menú cuando se pudo resolver. Lo que sobraba del nombre ("Orden de tripa")
 * pasa a las instrucciones. `producto` es null si no es del menú.
 *
 * @param {Array<{qty, name, mods}>} items
 * @param {function} [resolver]  (nombre, mods) → resultado de producto_menu.resolver
 */
function armar(items, resolver = resolverDelMenu) {
    return partirPreparaciones(items).filter(it => String(it?.name || '').trim()).map(it => {
        const mods = aplanar(it.mods);
        const r = resolver(String(it.name).trim(), mods) || { producto: null, motivo: 'no_esta', opciones: [] };
        const conSobrante = r.producto && r.sobrante ? [r.sobrante, mods].filter(Boolean).join(', ') : mods;
        return {
            qty: cantidad(it),
            name: r.producto ? r.producto.nombre : String(it.name).trim(),
            mods: conSobrante,
            pedido: String(it.name).trim(),          // como lo escribió la IA
            producto: r.producto || null,
            como: r.como || null,
            motivo: r.producto ? null : (r.motivo || 'no_esta'),
            opciones: r.producto ? [] : (r.opciones || []),
        };
    });
}

/** Como lo espera el resto del código: [{qty, name, mods}]. */
const comoItems = lista => lista.map(r => ({ qty: r.qty, name: r.name, mods: r.mods }));

/** Productos y cantidades, sin las instrucciones: para comparar dos listas. */
function huella(lista) {
    const suma = new Map();
    for (const r of lista || []) {
        const k = sinAcentos(r.name).replace(/\s+/g, ' ').trim();
        if (k) suma.set(k, (suma.get(k) || 0) + cantidad(r));
    }
    return [...suma].sort(([a], [b]) => a.localeCompare(b)).map(([k, q]) => `${q}x${k}`).join('|');
}

const enPalabras = lista => (lista || []).map(r => `${cantidad(r)} ${r.name}`).join(', ') || 'nada';

// ── El texto ────────────────────────────────────────────────────────────────

const renglon = r => `- ${r.qty} ${r.name}${r.mods ? ` (${r.mods})` : ''}`;

/** Quita la marca: si no hay lista, "[PEDIDO]" no debe llegarle al cliente. */
const RE_RENGLON_MARCA_G = new RegExp(`^[ \\t]*${RE_MARCA.source}[ \\t]*(?:\\n|$)`, 'gim');
function quitarMarca(texto) {
    const t = String(texto || '');
    if (!RE_MARCA.test(t)) return t;
    return t.replace(RE_RENGLON_MARCA_G, '').replace(RE_MARCA_G, '')
        .replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n');
}

/**
 * Escribe los renglones del bloque ORDEN CONFIRMADA desde la lista.
 * Cambia [PEDIDO] o los renglones que haya escrito la IA. Sin lista no toca los
 * renglones de la IA (solo quita la marca, si venía).
 * @returns {{texto: string, escrito: boolean}}
 */
function escribir(texto, lista) {
    const t = String(texto || '');
    if (!lista || !lista.length) return { texto: quitarMarca(t), escrito: false };
    const bloque = lista.map(renglon).join('\n');
    // El encabezado del bloque: el "PEDIDO:" que viene después de "ORDEN CONFIRMADA".
    const desde = Math.max(0, t.search(RE_CONFIRMADA));
    const m = t.slice(desde).match(RE_ENCABEZADO);
    if (m) {
        const ini = desde + m.index;
        const sigue = t.slice(ini + m[0].length);
        const junto = t.slice(0, ini) + m[1] + bloque + (sigue && !sigue.startsWith('\n') ? '\n' : '') + sigue;
        return { texto: quitarMarca(junto), escrito: true };
    }
    // Sin "PEDIDO:" (la IA puso la marca en otro lado): los renglones van donde está.
    if (RE_MARCA.test(t)) {
        const i = t.search(RE_MARCA);
        const antes = t.slice(0, i), despues = t.slice(i).replace(RE_MARCA, '');
        const sep1 = antes && !/\n\s*$/.test(antes) ? '\n' : '';
        const sep2 = despues && !/^\s*\n/.test(despues) ? '\n' : '';
        return { texto: quitarMarca(antes.replace(/[ \t]+$/, '') + sep1 + bloque + sep2 + despues.replace(/^[ \t]+/, '')), escrito: true };
    }
    return { texto: t, escrito: false };
}

/** Lo que confirma la respuesta, como lo mandó la IA: `orden.items` o, si no vino, los renglones del texto. */
const listaDeLaIA = (json, texto) => (json?.orden?.items?.length ? json.orden.items : itemsDelTexto(quitarMarca(texto)));

/** Los productos de la ficha (estado_pedido.js) como renglones del pedido. */
const deLaFicha = productos => (productos || []).filter(p => p && p.nombre).map(p => ({
    qty: p.cantidad || 1,
    name: p.nombre,
    mods: [p.carne, ...(Array.isArray(p.modificadores) ? p.modificadores : [p.modificadores])].filter(Boolean).join(', '),
}));

/**
 * Deja la respuesta con una sola lista: arregla `cuenta.items` y, si confirma,
 * `orden.items`, y escribe con ella los renglones del bloque. Cambia `json` en
 * su lugar.
 *
 * Si la IA confirmó sin lista (ni `orden.items` ni renglones en el texto), se
 * usa lo anotado en la ficha de la plática y se avisa con `deLaFicha`: desde que
 * los renglones los escribe el código, sin esa red la confirmación saldría vacía.
 *
 * @param {object|null} json
 * @param {string} texto
 * @param {object} [op]
 * @param {function} [op.resolver]
 * @param {Array} [op.ficha]   productos de estado_pedido, por si no vino la lista
 * @returns {{texto: string, lista: Array|null, escrito: boolean, deLaFicha: boolean, marcaSuelta: boolean}}
 *          `lista` es la del pedido confirmado (armar), o null si no confirma.
 */
function preparar(json, texto, op = {}) {
    const resolver = op.resolver || resolverDelMenu;
    const t = String(texto || '');
    if (json?.cuenta?.items?.length) json.cuenta.items = comoItems(armar(json.cuenta.items, resolver));
    if (!confirma(json, t)) {
        return { texto: quitarMarca(t), lista: null, escrito: false, deLaFicha: false, marcaSuelta: tieneMarca(t) };
    }
    let crudos = listaDeLaIA(json, t);
    const usoFicha = !crudos.length && deLaFicha(op.ficha).length > 0;
    if (usoFicha) crudos = deLaFicha(op.ficha);
    const lista = armar(crudos, resolver);
    if (json && lista.length) json.orden = { ...(json.orden || {}), items: comoItems(lista) };
    const r = escribir(t, lista);
    return { texto: r.texto, lista, escrito: r.escrito, deLaFicha: usoFicha, marcaSuelta: false };
}

// ── La revisión ─────────────────────────────────────────────────────────────

/**
 * ¿La carne del paréntesis es otra que la del nombre? "Taco de asada (adobada,
 * con todo)": se cobraría asada y la cocina leería "adobada" en una nota.
 * Solo cuando lo primero del paréntesis es UNA carne y el producto nombra otra.
 */
function carneDistinta(r, carnes) {
    if (!r.producto || !carnes || !carnes.size) return null;
    const delNombre = sinAcentos(r.producto.nombre).split(/\s+/).filter(w => carnes.has(w));
    const primera = sinAcentos(r.mods).split(',')[0].trim();
    if (delNombre.length !== 1 || !carnes.has(primera) || primera === delNombre[0]) return null;
    return { delNombre: delNombre[0], pedida: primera };
}

/**
 * Lo que no cuadra en la lista de una respuesta.
 *
 * @param {object|null} json   la respuesta de la IA
 * @param {string} texto       su texto
 * @param {object} [ctx]
 * @param {function} [ctx.resolver]
 * @param {Set<string>} [ctx.carnes]        palabras que son una carne en el menú
 * @param {string|null} [ctx.cuentaVista]   huella de la última cuenta que vio el cliente
 * @param {string} [ctx.cuentaVistaTexto]   esa cuenta en palabras, para el aviso
 * @returns {{problemas: Array<{tipo, renglon?, opciones?, detalle?}>, lista: Array}}
 */
function revisar(json, texto, ctx = {}) {
    const resolver = ctx.resolver || resolverDelMenu;
    const carnes = ctx.carnes || carnesDelMenu();
    const t = String(texto || '');
    const esConfirmacion = confirma(json, t);
    const conCuenta = cuentaEscrita.tieneMarca(t);
    const crudos = esConfirmacion ? listaDeLaIA(json, t) : (conCuenta ? (json?.cuenta?.items || []) : []);
    const lista = armar(crudos, resolver);
    const problemas = [];

    // Dice que confirmó, pero el cliente no va a leer ninguna confirmación: el
    // ticket se registraría sin que él lo sepa (lite, 8-dic-2026: mandó solo la
    // cuenta con orden_confirmada: true).
    if (json?.orden_confirmada && !RE_CONFIRMADA.test(t)) problemas.push({ tipo: 'sin_bloque' });
    if (esConfirmacion && !lista.length) problemas.push({ tipo: 'sin_lista' });
    for (const r of lista) {
        const ren = `${r.qty} ${r.pedido}${r.mods ? ` (${r.mods})` : ''}`;
        if (!r.producto) { problemas.push({ tipo: r.motivo === 'ambiguo' ? 'ambiguo' : 'no_esta', renglon: ren, opciones: r.opciones }); continue; }
        if (!(r.producto.precio > 0) && !EXTRA_SIN_COSTO.test(r.producto.nombre)) {
            problemas.push({ tipo: 'sin_precio', renglon: ren, opciones: [] });
            continue;
        }
        const carne = carneDistinta(r, carnes);
        if (carne) problemas.push({ tipo: 'carne_distinta', renglon: ren, detalle: carne });
    }
    // Confirma sin cuenta en el mensaje: tiene que ser lo que el cliente ya vio cobrado.
    // Solo si todo se pudo leer: con un renglón sin producto no hay qué comparar.
    if (esConfirmacion && !conCuenta && ctx.cuentaVista && lista.length && lista.every(r => r.producto)
        && huella(lista) !== ctx.cuentaVista) {
        problemas.push({ tipo: 'no_es_la_cuenta', detalle: { cuenta: ctx.cuentaVistaTexto || '', pedido: enPalabras(lista) } });
    }
    return { problemas, lista };
}

/** El aviso que se le agrega al prompt para pedir otra respuesta. */
function aviso(problemas) {
    const renglones = (problemas || []).map(p => {
        const op = p.opciones && p.opciones.length ? ` Los del menú que más se parecen: ${p.opciones.join(', ')}.` : '';
        switch (p.tipo) {
            case 'no_esta':   return `- "${p.renglon}": ese producto no está en el menú.${op}`;
            case 'ambiguo':   return `- "${p.renglon}": ese nombre no es de un solo producto del menú (falta la carne o el tamaño).${op}`;
            case 'sin_precio': return `- "${p.renglon}": ese producto no tiene precio en el menú y no se puede cobrar así. Usa el producto con precio que pidió el cliente (con su carne o su tamaño).`;
            case 'carne_distinta': return `- "${p.renglon}": el producto dice ${p.detalle.delNombre} y la instrucción dice ${p.detalle.pedida}. Usa el producto de la carne que pidió el cliente.`;
            case 'sin_lista': return '- Confirmaste la orden pero "orden" vino en null o sin "items": el sistema no tiene de dónde escribir ' +
                'los productos donde pusiste [PEDIDO], ni el ticket. Contesta lo mismo, con "orden" lleno: ' +
                '{"items": [{"qty": 1, "name": "nombre exacto de PRECIOS VIGENTES", "mods": "carne, instrucciones"}], ' +
                '"total": 0, "metodo_pago": "...", "modalidad": "..."} y todos los productos que pidió el cliente.';
            case 'sin_bloque': return '- Pusiste "orden_confirmada": true pero tu texto no trae el bloque ✅ --- ORDEN CONFIRMADA --- ✅: ' +
                'el cliente no vería ninguna confirmación. Si el pedido ya está completo (productos, entrega y pago), escribe el bloque ' +
                'completo en "texto"; si todavía falta algo, pon "orden_confirmada": false y "orden": null.';
            case 'no_es_la_cuenta': return `- Lo que confirmas (${p.detalle.pedido}) no es lo de la última cuenta que vio el cliente (${p.detalle.cuenta}). ` +
                'Si el cliente cambió su pedido, manda la cuenta nueva con [CUENTA] en este mismo mensaje; si no cambió nada, confirma lo de esa cuenta.';
            default: return '';
        }
    }).filter(Boolean);
    if (!renglones.length) return '';
    return '\n⚠️ AVISO DEL SISTEMA (el cliente no lo ve): tu respuesta anterior a este mismo mensaje no se pudo registrar:\n' +
        renglones.join('\n') +
        '\nContesta otra vez el mismo mensaje del cliente. En "orden" y en "cuenta" usa el nombre exacto de PRECIOS VIGENTES. ' +
        'Si no sabes qué producto, carne o tamaño quiere, NO confirmes: pregúntaselo.';
}

/**
 * Lo que el admin tiene que saber cuando la IA no lo arregló. Solo lo que no se
 * avisa en otro lado: un producto fuera del menú o sin precio ya sale en la
 * cuenta sin total o en la nota del ticket.
 */
function resumen(problemas) {
    return (problemas || []).map(p => {
        switch (p.tipo) {
            case 'carne_distinta': return `• "${p.renglon}": el producto dice ${p.detalle.delNombre} y la instrucción dice ${p.detalle.pedida}.`;
            case 'sin_lista': return '• Confirmó sin lista de productos.';
            case 'sin_bloque': return '• Marcó el pedido como confirmado sin mandarle la confirmación al cliente (el ticket sí se registra).';
            case 'no_es_la_cuenta': return `• Confirmó ${p.detalle.pedido}, y la última cuenta que vio el cliente era de ${p.detalle.cuenta}.`;
            default: return '';
        }
    }).filter(Boolean).join('\n');
}

/** El prompt con el aviso justo antes de que conteste el bot (como transferencia_sin_pedido). */
function conAviso(contenido, textoAviso) {
    const agregar = p => (/Bot:\s*$/.test(p) ? p.replace(/Bot:\s*$/, `${textoAviso}\nBot:`) : `${p}${textoAviso}`);
    return Array.isArray(contenido) ? [agregar(String(contenido[0])), ...contenido.slice(1)] : agregar(String(contenido));
}

/** ¿La segunda respuesta quedó mejor que la primera? Menos problemas, o ninguno. */
const mejora = (antes, despues) => despues.problemas.length < antes.problemas.length;

// ── La última cuenta que vio cada cliente ───────────────────────────────────
// En memoria: si el bot se reinicia a media plática solo se pierde esa revisión.
const CUENTA_VISTA_DURA_MS = 3 * 60 * 60 * 1000;
const _cuentas = new Map();

/** Guarda lo que se cobró en la cuenta que se le acaba de mandar. */
function anotarCuenta(memKey, items, resolver = resolverDelMenu) {
    const lista = armar(items, resolver);
    if (!memKey) return;
    // Una cuenta vacía o con un renglón que no es del menú no sirve de referencia
    // (y la anterior ya no es la última que vio).
    if (!lista.length || lista.some(r => !r.producto)) { _cuentas.delete(memKey); return; }
    _cuentas.set(memKey, { huella: huella(lista), texto: enPalabras(lista), ts: Date.now() });
}

/** La última cuenta de la plática, o null si no hay o ya es vieja. */
function cuentaVista(memKey) {
    const c = _cuentas.get(memKey);
    if (!c) return null;
    if (Date.now() - c.ts > CUENTA_VISTA_DURA_MS) { _cuentas.delete(memKey); return null; }
    return c;
}

/** Al confirmar (o al empezar otra plática) esa cuenta ya no cuenta. */
const olvidarCuenta = (memKey) => { _cuentas.delete(memKey); };

// Va al final de las instrucciones del sistema, después de la de la cuenta.
const INSTRUCCION = `
<pedido_lo_escribe_el_codigo>
  ESTA REGLA MANDA sobre <formato_orden_confirmada> y sobre cualquier ejemplo o mensaje del
  historial donde los renglones de productos aparezcan escritos dentro de la ORDEN CONFIRMADA.

  Tú NO escribes los renglones de productos de la ORDEN CONFIRMADA. Debajo de "🌮 PEDIDO:"
  escribe, en su propio renglón, la marca [PEDIDO], y pon la lista en "orden.items". El sistema
  cambia [PEDIDO] por un renglón por producto, y de esa MISMA lista salen el ticket de la cocina
  y el cobro: lo que no esté en orden.items no se cocina ni se cobra.
  [PEDIDO] va solo dentro del bloque ORDEN CONFIRMADA, también en el de un PEDIDO ADICIONAL
  (ahí orden.items lleva solo lo nuevo).
  [PEDIDO] y "orden" van SIEMPRE juntos en el mismo mensaje: cuando orden_confirmada es true,
  "orden" NUNCA es null. El sistema no conoce el pedido: solo copia lo que tú pongas en orden.items.

  orden.items lleva un renglón por producto y por preparación:
  - "name": el nombre exacto de PRECIOS VIGENTES, con la carne y con el tamaño en las bebidas.
  - "mods": la carne y las instrucciones de ese producto tal como las dijo el cliente, separadas
    por coma y sin paréntesis adentro ("asada, sin frijol, sin picante"). Es lo único que ve la
    cocina: lo que no vaya aquí no se prepara.
  - Si de un mismo producto pidió preparaciones distintas, va un renglón por cada una.
    Cliente: "dos planchadas de asada, una natural y otra con todo"
    {[{"qty":1,"name":"Planchada de asada","mods":"asada, natural"},{"qty":1,"name":"Planchada de asada","mods":"asada, con todo"}]:positivo}
    {[{"qty":2,"name":"Planchada de asada","mods":"1 natural, 1 con todo"}]:negativo}
  - Lo que se cobra aparte (tortillas, extras, bebidas) es su propio renglón, nunca una
    instrucción de otro producto.
    {[{"qty":1,"name":"Taco de asada","mods":"asada, con todo"},{"qty":2,"name":"Tortilla de maiz","mods":"doradas"}]:positivo}
    {[{"qty":1,"name":"Taco de asada","mods":"asada, con todo, 2 tortillas doradas"}]:negativo}

  {✅ --- ORDEN CONFIRMADA --- ✅\\n🌮 PEDIDO:\\n[PEDIDO]\\n📍 ENTREGA: Para recoger en local\\n💰 TOTAL: $\\n💳 PAGO: Efectivo\\n------------------------------------\\n¡Listo! Comenzaremos a prepararlo.:positivo}
  {🌮 PEDIDO:\\n- 2 Taco de Asada (asada, con todo) — escribiste los renglones:negativo}
  {✅ --- ORDEN CONFIRMADA --- ✅ con [PEDIDO] y "orden": null — sin orden.items no hay pedido:negativo}
</pedido_lo_escribe_el_codigo>
`;

module.exports = {
    tieneMarca, quitarMarca, confirma, partirPreparaciones, armar, comoItems, huella,
    escribir, preparar, revisar, aviso, resumen, conAviso, mejora,
    anotarCuenta, cuentaVista, olvidarCuenta, INSTRUCCION,
};

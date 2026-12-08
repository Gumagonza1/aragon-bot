// 🔧 MÓDULO DE INTEGRACIÓN CON LOYVERSE
// Este código se agrega a tu index.js

const https = require('https');
const { NOTA_PRUEBA } = require('../bot/modo_prueba');
const fs = require('fs');
const path = require('path');
const envio = require('../bot/envio');   // tarifario de zonas: única fuente del costo
const { gruposEntreParentesis } = require('./parentesis');
const preciosLoyverse = require('./precios_loyverse');
const { notaEmpaque } = require('./empaque');
const productoMenu = require('./producto_menu');
const modsTicket = require('./modificadores_ticket');
const { normalizar } = productoMenu;
const { extraerVerduras, extraerInstruccionesCustom, resolverLineNote } = modsTicket;

// 🔑 TOKEN DE LOYVERSE (env var o datos/loyverse_token.txt)
let LOYVERSE_TOKEN = '';
try {
    LOYVERSE_TOKEN = process.env.LOYVERSE_TOKEN || fs.readFileSync(path.join(__dirname, '../../datos', 'loyverse_token.txt'), 'utf8').trim();
} catch (e) {
    console.log('⚠️ No se encontró token de Loyverse. Configura LOYVERSE_TOKEN o crea datos/loyverse_token.txt');
}

// 🏪 ID DE TU TIENDA/SUCURSAL (lo obtienes del script de setup)
let STORE_ID = '';
try {
    STORE_ID = fs.readFileSync(path.join(__dirname, '../../datos', 'loyverse_store_id.txt'), 'utf8').trim();
} catch (e) {
    console.log('⚠️ No se encontró Store ID. Crea datos/loyverse_store_id.txt');
}

// 💳 ID DEL TIPO DE PAGO (para órdenes pendientes/custom)
let PAYMENT_TYPE_ID = null; // null = usará el primer tipo de pago disponible
try {
    const paymentTypeFile = fs.readFileSync(path.join(__dirname, '../../datos', 'loyverse_payment_type_id.txt'), 'utf8').trim();
    if (paymentTypeFile && paymentTypeFile !== '') {
        PAYMENT_TYPE_ID = paymentTypeFile;
        console.log(`💳 Usando payment type ID: ${PAYMENT_TYPE_ID.substring(0, 20)}...`);
    }
} catch (e) {
    console.log('⚠️ No se encontró payment_type_id. Ejecuta: node obtener_payment_types.js');
}

// 🗺️ CONFIGURACIÓN COMPLETA (Payment Types + Domicilios + Modificadores)
let LOYVERSE_CONFIG = null;
try {
    const configFile = fs.readFileSync(path.join(__dirname, '../../datos', 'loyverse_config.json'), 'utf8');
    LOYVERSE_CONFIG = JSON.parse(configFile);
    const tieneModificadores = LOYVERSE_CONFIG.modificadores ? '+ modificadores' : '(sin modificadores aún)';
    console.log(`✅ Configuración de Loyverse cargada (payment types + domicilios ${tieneModificadores})`);
    
    if (LOYVERSE_CONFIG && LOYVERSE_CONFIG.payment_types) {
        PAYMENT_TYPE_ID = LOYVERSE_CONFIG.payment_types.default;
    }
} catch (e) {
    console.log('⚠️ No se encontró loyverse_config.json. Ejecuta: node configurar_loyverse.js');
}

// 📱 ID DEL PDV (POS Device) para asignar ventas
let POS_DEVICE_ID = null;
try {
    POS_DEVICE_ID = fs.readFileSync(path.join(__dirname, '../../datos', 'loyverse_pos_device_id.txt'), 'utf8').trim();
    console.log(`📱 PDV asignado: ${POS_DEVICE_ID.substring(0, 20)}...`);
} catch (e) {
    console.log('⚠️ No se encontró pos_device_id. Las ventas no se asignarán a un PDV.');
}

// 👤 CLIENTES TIPO (DOMICILIO / RECOGER) para asignar en cada ticket
let CLIENTES_TIPO = null;
try {
    const clientesFile = fs.readFileSync(path.join(__dirname, '../../datos', 'loyverse_clientes_tipo.json'), 'utf8');
    CLIENTES_TIPO = JSON.parse(clientesFile);
    console.log(`👤 Clientes tipo cargados: DOMICILIO=${CLIENTES_TIPO.domicilio.substring(0,8)}... | RECOGER=${CLIENTES_TIPO.recoger.substring(0,8)}...`);
} catch (e) {
    console.log('⚠️ No se encontró loyverse_clientes_tipo.json. Ejecuta: node obtener_clientes_tipo.js');
}

// 🎛️ MAPA DE MODIFICADORES VÁLIDOS POR PRODUCTO (item_id → modifier_ids permitidos)
let ITEM_MODIFIERS = {};
try {
    const imFile = fs.readFileSync(path.join(__dirname, '../../datos', 'loyverse_item_modifiers.json'), 'utf8');
    ITEM_MODIFIERS = JSON.parse(imFile);
    console.log(`🎛️ Modificadores por producto cargados: ${Object.keys(ITEM_MODIFIERS).length} productos`);
} catch (e) {
    console.log('⚠️ No se encontró loyverse_item_modifiers.json. Ejecuta: node obtener_modificadores_por_producto.js');
}

// 🔍 HELPER: Buscar cliente en Loyverse por número de teléfono
// Retorna { id, name } si encuentra coincidencia, o null
async function buscarClientePorTelefono(numeroCliente) {
    if (!LOYVERSE_TOKEN || !numeroCliente) return null;
    try {
        // Últimos 10 dígitos (sin código de país) para buscar
        const num10 = String(numeroCliente).replace(/\D/g, '').slice(-10);
        const resultado = await loyverseRequest('GET', `/v1.0/customers?q=${num10}&limit=5`);
        const clientes = resultado.customers || [];
        
        // Buscar coincidencia exacta en los últimos 10 dígitos del teléfono guardado
        for (const c of clientes) {
            const telGuardado = (c.phone_number || '').replace(/\D/g, '').slice(-10);
            if (telGuardado === num10) {
                console.log(`  👤 Cliente encontrado en Loyverse: "${c.name}" (${c.id.substring(0,8)}...)`);
                return { id: c.id, name: c.name };
            }
        }
        
        console.log(`  👤 No se encontró cliente con teléfono ${num10} en Loyverse`);
        return null;
    } catch (e) {
        console.log(`  ⚠️ Error buscando cliente: ${e.message}`);
        return null;
    }
}

// 🏠 HELPER: Extraer costo de domicilio desde el nombre del cliente
// Ej: "<nombre> 15" → 15 | "<nombre compuesto> 30" → 30 | "<nombre sin número>" → null
function extraerDomicilioDesdeNombre(nombreCliente) {
    if (!nombreCliente) return null;
    const match = nombreCliente.trim().match(/(\d+)$/);
    if (!match) return null;
    const costo = parseInt(match[1]);
    // Solo tarifas heredadas válidas — la lista vive en el tarifario, no aquí.
    if (envio.TARIFAS_HEREDADAS.includes(costo)) {
        return costo;
    }
    return null;
}

// 🗺️ MAPA DE PRODUCTOS (carga menu.csv con IDs)
let ITEMS_MAP = {};
function cargarMenuConIDs() {
    try {
        const menuCSV = fs.readFileSync(path.join(__dirname, '../../datos', 'menu.csv'), 'utf8');
        const lineas = menuCSV.split('\n');
        
        // Buscar índice de columnas (robusto)
        const header = lineas[0].replace(/^\uFEFF/, '').split(','); // Quitar BOM si existe
        const idxNombre = header.indexOf('Nombre');
        const idxItemId = header.indexOf('ITEM_ID');
        const idxVariantId = header.indexOf('VARIANT_ID');
        // Precio: buscar columna que empiece con "Precio"
        const idxPrecio = header.findIndex(h => h.startsWith('Precio'));
        const idxCategoria = header.indexOf('Categoria');
        
        if (idxItemId === -1) {
            console.log('⚠️ El menu.csv NO tiene columna ITEM_ID. Ejecuta obtener_ids_loyverse.js primero');
            return;
        }
        
        if (idxVariantId === -1) {
            console.log('⚠️ El menu.csv NO tiene columna VARIANT_ID. Ejecuta obtener_ids_loyverse.js de nuevo');
            return;
        }
        
        for (let i = 1; i < lineas.length; i++) {
            const linea = lineas[i].trim();
            if (!linea) continue;
            
            const partes = linea.split(',');
            const nombre = partes[idxNombre]?.trim();
            const itemId = partes[idxItemId]?.trim();
            const variantId = partes[idxVariantId]?.trim();
            const precioRaw = partes[idxPrecio]?.trim();
            const precio = (precioRaw && precioRaw !== 'variable') ? parseFloat(precioRaw) || 0 : 0;
            
            if (nombre && itemId && itemId !== 'NO_ENCONTRADO' && variantId && variantId !== 'NO_ENCONTRADO') {
                const entrada = {
                    id: itemId,
                    variant_id: variantId,
                    nombre: nombre,
                    precio: precio,
                    // Para saber qué es de venta y qué es insumo (producto_menu.deVenta).
                    // Sin la columna queda undefined y todo cuenta como de venta.
                    categoria: idxCategoria === -1 ? undefined : (partes[idxCategoria] || '').trim(),
                    variable: precioRaw === 'variable'
                };
                // Guardar con key normalizado para mejor matching
                ITEMS_MAP[nombre.toLowerCase().trim()] = entrada;
                ITEMS_MAP[normalizar(nombre)] = entrada; // También versión sin acentos
            }
        }
        
        console.log(`✅ Cargados ${Object.keys(ITEMS_MAP).length / 2} productos con IDs de Loyverse`);
    } catch (e) {
        console.log('⚠️ Error cargando menu.csv:', e.message);
    }
}

cargarMenuConIDs();

// 🎛️ Los modificadores y la nota de un renglón (modificadores_ticket.js), con la
// configuración de Loyverse de este negocio.
const filtrarModificadoresValidos = (modificadores, itemId) =>
    modsTicket.filtrarModificadoresValidos(modificadores, itemId, ITEM_MODIFIERS);
const obtenerModificadoresLoyverse = (textoCompleto, nombreProducto) =>
    modsTicket.obtenerModificadoresLoyverse(textoCompleto, nombreProducto, LOYVERSE_CONFIG?.modificadores);

// 🔍 Qué producto del menú es un nombre (producto_menu.js). No adivina por
// parecido: si no hay uno solo que cuadre, queda sin resolver.
const VOCABULARIO_MODS = productoMenu.vocabularioDe(LOYVERSE_CONFIG?.modificadores);

/**
 * @param {string} nombre  como lo escribió la IA
 * @param {string} [mods]  lo que va entre paréntesis: completa un nombre corto
 * @returns {{producto: object|null, como?: string, sobrante?: string, motivo?: string, opciones?: string[]}}
 */
function resolverProducto(nombre, mods = '') {
    return productoMenu.resolver(ITEMS_MAP, nombre, mods, VOCABULARIO_MODS);
}

/**
 * Las palabras que son una carne en este menú (asada, adobada, tripa…): las
 * opciones de una palabra de los grupos de carne de Loyverse. "carne" no: es
 * otra forma de decir asada.
 */
function carnesDelMenu() {
    const carnes = new Set();
    for (const grupo of ['carnes', 'carne_orden', 'carne_simple']) {
        for (const clave of Object.keys(LOYVERSE_CONFIG?.modificadores?.[grupo] || {})) {
            if (!clave.startsWith('_') && !/\s/.test(clave) && clave !== 'carne') carnes.add(normalizar(clave));
        }
    }
    return carnes;
}

/** El producto del menú, o null si el nombre no es de uno solo. */
function buscarProducto(nombre, mods = '') {
    return resolverProducto(nombre, mods).producto;
}

// El precio de menu.csv es solo el del arranque: el recibo tiene que salir con
// el vigente de Loyverse (index.js llama esto al sincronizar). Devuelve los
// precios por variant_id para que la carta de la IA use exactamente los mismos.
function actualizarPrecios(articulos) {
    const precios = preciosLoyverse.preciosPorVariante(articulos, STORE_ID);
    return { precios, actualizados: preciosLoyverse.aplicarAlMapa(ITEMS_MAP, precios) };
}

// 💳 Función helper: Detectar método de pago del texto
function detectarMetodoPago(texto) {
    if (!LOYVERSE_CONFIG || !LOYVERSE_CONFIG.payment_types) {
        return PAYMENT_TYPE_ID; // Fallback al default
    }
    
    const textoLower = texto.toLowerCase();

    // 📲 CoDi va primero, también para recoger: se cobra antes de prepararlo
    // (ver src/bot/cobro_codi.js). Palabra completa: "código" no cuenta.
    if (/\bcodi\b/i.test(texto) && LOYVERSE_CONFIG.payment_types.codi) {
        console.log('  📲 Detectado: CoDi');
        return LOYVERSE_CONFIG.payment_types.codi;
    }

    // 🏪 PEDIDO PARA RECOGER → WhatsApp (no se pregunta método de pago)
    const esParaRecoger = textoLower.includes('recoge') || 
                          textoLower.includes('para recoger') ||
                          textoLower.includes('a recoger') ||
                          textoLower.includes('en tienda') ||
                          textoLower.includes('en local');
    
    if (esParaRecoger) {
        console.log('  🏪 Detectado: Para Recoger → WhatsApp');
        return LOYVERSE_CONFIG.payment_types.whatsapp || LOYVERSE_CONFIG.payment_types.efectivo;
    }
    
    // 🏠 PEDIDO A DOMICILIO → Detectar método explícito
    if (textoLower.includes('transferencia') || textoLower.includes('transfer')) {
        console.log('  💳 Detectado: Transferencia');
        return LOYVERSE_CONFIG.payment_types.transferencia;
    }
    
    if (textoLower.includes('link de pago') || textoLower.includes('link')) {
        console.log('  🔗 Detectado: Link de Pago');
        return LOYVERSE_CONFIG.payment_types.link;
    }
    
    if (textoLower.includes('tarjeta') || textoLower.includes('card')) {
        console.log('  💳 Detectado: Tarjeta');
        return LOYVERSE_CONFIG.payment_types.tarjeta;
    }
    
    // Default domicilio: efectivo
    console.log('  💵 Detectado: Efectivo (default)');
    return LOYVERSE_CONFIG.payment_types.efectivo || LOYVERSE_CONFIG.payment_types.default;
}

// 🚚 Función helper: Detectar domicilio y retornar item para agregar
//
// El artículo se elige por ZONA, no por precio. Antes se elegía por precio y la
// nota del ticket salía de ahí: una entrega a 3.15 km cobrada en $15 quedó
// anotada como "Envío 0-1 km" (sep-2026). Además, con la tarifa nueva un mismo
// monto puede ser dos zonas distintas — $25 es zona 2 hoy y era zona 3 antes —
// así que el precio ya no alcanza para identificar el artículo.
//
// Orden: la distancia del ticket manda; el precio solo desempata cuando no hay
// distancia que leer. El monto cobrado siempre es el del texto, para respetar
// las tarifas heredadas de los clientes frecuentes.
function armarLineaDomicilio(zona, precio, origen) {
    console.log(`  🚚 Domicilio ${origen}: $${precio} → ${zona.nombre} (${zona.distancia})`);
    return {
        item_id: zona.item_id,
        variant_id: zona.variant_id,
        quantity: 1,
        price: precio,
        cost: 0,
        line_note: `Envío ${zona.distancia}`,
        taxes: []
    };
}

function detectarDomicilio(texto) {
    const zonas = LOYVERSE_CONFIG && LOYVERSE_CONFIG.domicilios && LOYVERSE_CONFIG.domicilios.zonas;
    if (!zonas) return null;

    // Buscar patrón: "ENVÍO: X km (Costo: $XX)" o "Domicilio: $XX"
    const patterns = [
        /costo:\s*\$?(\d+)/i,
        // Con o sin acento: "🛵 ENVIO: $20" salía sin renglón de envío (8-dic-2026).
        // El candado del final no deja leer la distancia ("ENVIO: 1.20 km") como costo.
        /env[íi]o:\s*\$?(\d+)(?![\d.,\-–]*\s*km)/i,
        /domicilio:\s*\$?(\d+)/i,
        /delivery:\s*\$?(\d+)/i
    ];

    let costo = null;
    for (const pattern of patterns) {
        const match = texto.match(pattern);
        if (match) { costo = parseInt(match[1], 10); break; }
    }
    if (costo === null) return null;

    // 1) Por distancia — es lo que de verdad dice a qué zona se entregó.
    const mKm = texto.match(/env[íi]o:?\s*([\d.]+)\s*km/i);
    if (mKm) {
        const z = envio.zonaPorDistancia(mKm[1]);
        if (z && zonas[String(z.zona)]) {
            return armarLineaDomicilio(zonas[String(z.zona)], costo, `${mKm[1]} km`);
        }
    }

    // 2) Sin distancia legible: el precio vigente identifica la zona.
    const zPrecio = envio.zonaPorCosto(costo);
    if (zPrecio && zonas[String(zPrecio.zona)]) {
        return armarLineaDomicilio(zonas[String(zPrecio.zona)], costo, 'por precio');
    }

    // 3) Monto que no es de ninguna zona vigente (tarifa heredada suelta):
    //    se registra en el artículo de precio abierto para no perder el cobro.
    const abierto = LOYVERSE_CONFIG.domicilios.abierto;
    if (abierto) return armarLineaDomicilio(abierto, costo, 'monto fuera de tabla');

    return null;
}

// 📡 Función para hacer request a Loyverse API (con reintentos para 429/5xx)
function loyverseRequest(method, endpoint, data = null, retries = 3) {
    return new Promise((resolve, reject) => {
        const options = {
            hostname: 'api.loyverse.com',
            path: endpoint,
            method: method,
            headers: {
                'Authorization': `Bearer ${LOYVERSE_TOKEN}`,
                'Content-Type': 'application/json'
            }
        };

        const req = https.request(options, (res) => {
            let responseData = '';
            res.on('data', chunk => responseData += chunk);
            res.on('end', () => {
                if (res.statusCode >= 200 && res.statusCode < 300) {
                    resolve(responseData ? JSON.parse(responseData) : {});
                } else if ((res.statusCode === 429 || res.statusCode >= 500) && retries > 0) {
                    // Retry con backoff exponencial: 2s, 4s, 8s
                    const espera = Math.pow(2, 4 - retries) * 1000;
                    console.log(`  ⏳ Loyverse ${res.statusCode} — reintentando en ${espera/1000}s (${retries-1} intentos restantes)`);
                    setTimeout(() => {
                        loyverseRequest(method, endpoint, data, retries - 1)
                            .then(resolve).catch(reject);
                    }, espera);
                } else {
                    reject(new Error(`Error ${res.statusCode}: ${responseData}`));
                }
            });
        });

        req.on('error', (err) => {
            if (retries > 0) {
                const espera = Math.pow(2, 4 - retries) * 1000;
                console.log(`  ⏳ Error de red Loyverse — reintentando en ${espera/1000}s`);
                setTimeout(() => {
                    loyverseRequest(method, endpoint, data, retries - 1)
                        .then(resolve).catch(reject);
                }, espera);
            } else {
                reject(err);
            }
        });
        
        if (data) {
            req.write(JSON.stringify(data));
        }
        
        req.end();
    });
}

// Lo que no se pudo cobrar como producto va escrito en la nota del ticket, al
// final (tacos-api clasifica el canal por el principio de la nota): hasta el
// 8-dic-2026 ese renglón se quitaba sin avisar y nadie lo cocinaba.
const NOTA_RENGLON_MAX = 70;
function notaSinResolver(sinResolver) {
    if (!sinResolver || !sinResolver.length) return '';
    return ` | REVISAR, NO ESTA EN EL MENU: ${sinResolver
        .map(x => `${x.cantidad} ${x.texto}`.slice(0, NOTA_RENGLON_MAX)).join('; ')}`;
}

// 🛒 FUNCIÓN PRINCIPAL: Crear orden en Loyverse
// ventaJSON (opcional): datos estructurados de la IA { items: [{qty, name, mods}], total }
// opciones.adicionalDe (opcional): ticket principal cuando esto es lo que el
// cliente AGREGÓ a un pedido ya confirmado (bot/pedido_adicional.js). Ese ticket
// no lleva envío —ni el del texto ni el del nombre del contacto— y su nota dice
// de cuál es adicional, para que la cocina y el repartidor los junten.
async function crearOrdenEnLoyverse(pedidoTexto, nombreCliente, numeroCliente, ventaJSON = null, opciones = {}) {
    const { adicionalDe = null, prueba = false } = opciones;
    try {
        if (!LOYVERSE_TOKEN) {
            console.log('⚠️ Token de Loyverse no configurado');
            return null;
        }
        
        if (!STORE_ID) {
            console.log('⚠️ Store ID no configurado');
            return null;
        }
        
        console.log('🛒 Creando orden en Loyverse...');
        console.log('📋 TEXTO RECIBIDO:\n' + pedidoTexto.substring(0, 800));
        
        // 🧩 Si hay JSON estructurado de la IA, construir líneas limpias desde él
        // Esto evita errores de parseo por cambios de formato de la IA
        let lineasDesdeJSON = null;
        if (ventaJSON && ventaJSON.items && Array.isArray(ventaJSON.items) && ventaJSON.items.length > 0) {
            console.log('  🧩 Usando JSON estructurado de la IA');
            // Construir líneas desde JSON y usarlas directamente en el parser
            // (evita fallos cuando PEDIDO: va sin salto de línea previo a los ítems)
            const lineasJSON = ventaJSON.items.map(item => {
                const mods = item.mods ? ` (${item.mods})` : '';
                return `- ${item.qty || 1} ${item.name}${mods}`;
            });
            console.log(`  🧩 Líneas desde JSON:\n${lineasJSON.join('\n')}`);
            lineasDesdeJSON = lineasJSON;
        }
        
        // 1. PARSEAR EL PEDIDO
        // La IA puede formatear de dos maneras:
        // A) Una línea por producto: "- 2 Taco de asada\n- 1 Agua Jamaica"
        // B) Todo en una línea con comas: "2 Tacos de Asada, 1 Agua de Cebada Litro."
        // Este parser maneja ambos casos.
        
        // Extraer la sección de PEDIDO del texto
        // ⚠️ IMPORTANTE: buscar "PEDIDO:" con dos puntos para evitar capturar
        // el saludo de la IA que a veces dice "Pedido recibido y anotado..."
        let seccionPedido = pedidoTexto;
        const matchPedido = pedidoTexto.match(/PEDIDO:\s*\n((?:[ \t]*-[^\n]+\n?)+)/i);
        if (matchPedido) {
            seccionPedido = matchPedido[1];
        } else {
            // Fallback: buscar cualquier bloque de líneas con guión
            const matchOrden = pedidoTexto.match(/CONFIRMADA[\s\S]+?\n((?:[ \t]*-[^\n]+\n?)+)/i);
            if (matchOrden) seccionPedido = matchOrden[1];
        }
        
        // Detectar si la IA usó formato de una sola línea con comas
        // Señal: hay números seguidos de texto separados por comas en pocas líneas
        const lineasRaw = seccionPedido.split('\n').filter(l => l.trim());
        const hayFormatoLinea = lineasRaw.some(l => /^\s*[-•*]\s*\d/.test(l));
        const hayFormatoComa  = !hayFormatoLinea && seccionPedido.includes(',') && 
                                /\d+\s+[A-ZÁÉÍÓÚÑ]/i.test(seccionPedido);
        
        // Si hay JSON estructurado de la IA, usarlo directamente (más confiable que parsear texto)
        let lineas;
        if (lineasDesdeJSON) {
            lineas = lineasDesdeJSON;
        } else if (hayFormatoComa) {
            console.log('  📝 Detectado formato coma — dividiendo por comas');
            lineas = seccionPedido
                .replace(/\.$/, '') // Quitar punto final
                .split(/,\s*/)
                .map(l => l.trim())
                .filter(l => l.length > 2);
        } else {
            lineas = lineasRaw;
        }
        
        const lineItems = [];
        // Renglones cuyo producto no es del menú: no se cocinan solos, pero tampoco
        // se pierden callados (van en la nota del ticket y quien llama avisa).
        const sinResolver = [];
        let totalPedido = 0;
        
        // Log de diagnóstico: ver exactamente qué líneas se van a procesar
        console.log(`  📊 seccionPedido (primeros 300 chars): "${seccionPedido.substring(0,300)}"`);
        console.log(`  📊 Total líneas a procesar: ${lineas.length}`);
        lineas.forEach((l, i) => console.log(`  📊 Línea[${i}]: "${l}"`));
        
        for (const linea of lineas) {
            // Patrón flexible — captura cualquier formato:
            // "- 3 Taco de asada"  "• 2 Quesadilla"  "3x Taco"  "3 Taco de asada"
            const match = linea.match(/(?:[-•*🌮🌯🥤🍹🧃]\s*)?(\d+)\s*x?\s+([A-ZÁÉÍÓÚÑ][^\n]{3,})/i) ||
                          linea.match(/(?:[-•*]\s*)?(\d+)x?\s+(.{4,})/);
            if (!match) continue;
            // Filtrar líneas que no son productos
            const lineaLower = linea.toLowerCase();
            if (lineaLower.includes('total') || lineaLower.includes('envío') || 
                lineaLower.includes('costo') || lineaLower.includes('pago') ||
                lineaLower.includes('entrega') || lineaLower.includes('gracias')) continue;
            
            const cantidad = parseInt(match[1]);
            let textoCompleto = match[2].trim();
            
            // Separar nombre del producto de instrucciones de verdura
            // Buscar donde empiezan los paréntesis o instrucciones
            const idxParen = textoCompleto.indexOf('(');
            let nombreProducto = idxParen > -1
                ? textoCompleto.substring(0, idxParen).trim()
                : textoCompleto.replace(/\s*(con todo|sin frijol|sin cebolla|sin picante|sin jugo|puro jugo|naturales|sin verdura).*/i, '').trim();
            
            // Buscar el producto en el menú. Lo del paréntesis completa un nombre
            // corto ("Planchada (asada, con todo)"); nunca se adivina por parecido.
            const resuelto = resolverProducto(nombreProducto, gruposEntreParentesis(textoCompleto).join(', '));
            const productoEncontrado = resuelto.producto;
            if (productoEncontrado && resuelto.como !== 'exacto' && resuelto.como !== 'mismas_palabras') {
                // De aquí en adelante el renglón lleva el nombre del menú, y lo que
                // sobraba del nombre ("Orden de tripa") va con las instrucciones.
                let resto = textoCompleto.slice(textoCompleto.indexOf(nombreProducto) + nombreProducto.length).trim();
                if (resuelto.sobrante) {
                    resto = resto.startsWith('(') ? `(${resuelto.sobrante}, ${resto.slice(1)}` : `(${resuelto.sobrante}) ${resto}`.trim();
                }
                console.log(`  🔎 "${nombreProducto}" es "${productoEncontrado.nombre}" (${resuelto.como})`);
                nombreProducto = productoEncontrado.nombre;
                textoCompleto = `${nombreProducto} ${resto}`.trim();
            }
            
            // Extraer instrucciones de verdura
            const verduras = extraerVerduras(textoCompleto);
            
            console.log(`  🔍 Línea: "${linea.trim()}" → producto: "${nombreProducto}"`);
            if (productoEncontrado) {
                const precioTotal = productoEncontrado.precio * cantidad;
                const esComboProducto = normalizar(nombreProducto).includes('combo');
                
                let modificadores = [];
                let lineNote = null;
                
                if (esComboProducto) {
                    // 🎛️ COMBOS: Detectar si las instrucciones son uniformes o mixtas
                    // Uniforme: "Combo del Amor (Planchada y taco, asada, con todo)" → modifiers
                    // Mixto: "Combo del Amor (Planchada sin frijol, taco natural)" → line_note
                    const gruposParen = gruposEntreParentesis(textoCompleto);
                    const instrucciones = (gruposParen[0] || '').toLowerCase();
                    
                    // Contar instrucciones de verdura distintas
                    const verdurasKeys = ['con todo', 'sin frijol', 'sin cebolla', 'sin picante', 'sin jugo', 'puro jugo', 'naturales', 'natural', 'sin verdura'];
                    const verdurasEncontradas = verdurasKeys.filter(v => instrucciones.includes(v))
                        // "naturales" trae adentro "natural": es una instrucción, no dos. Contarla
                        // doble mandaba a la nota todo combo "naturales" y sin modificador.
                        .filter((v, _, todas) => !(v === 'natural' && todas.includes('naturales')));

                    // Detectar si hay múltiples carnes distintas (combinación especial por pieza)
                    // Ej: "quesadillita de adobada y taquito de asada" → esMixto
                    const carneKeys = ['asada', 'adobada', 'pastor', 'cabeza', 'tripa', 'chorizo', 'suadero', 'birria', 'lengua', 'arrachera', 'machaca'];
                    const carnesEncontradas = carneKeys.filter(c => instrucciones.includes(c));

                    const esMixto = verdurasEncontradas.length >= 2 || carnesEncontradas.length >= 2;
                    
                    if (esMixto) {
                        // MIXTO: cada producto del combo lleva instrucciones distintas → todo a line_note
                        if (gruposParen.length) {
                            lineNote = gruposParen.join(' | ');
                        } else if (verduras) {
                            lineNote = verduras;
                        }
                        console.log(`  📦 Combo MIXTO → sin modifiers, line_note: "${lineNote || ''}"`);
                    } else {
                        // UNIFORME: misma instrucción para todo el combo → usar modifiers normal
                        const resultado_mods = obtenerModificadoresLoyverse(textoCompleto, nombreProducto);
                        modificadores = resultado_mods.modifiers;
                        const yaEnModifier = resultado_mods.yaEnModifier;
                        
                        if (verduras) {
                            lineNote = resolverLineNote(verduras, yaEnModifier);
                        }
                        console.log(`  📦 Combo UNIFORME → ${modificadores.length} modifier(s), note: "${lineNote || ''}"`);
                    }
                } else {
                    // 🎛️ PRODUCTOS NORMALES: Usar modificadores vía API Loyverse
                    // Extraer instrucciones custom ANTES de buscar modifiers para evitar falsos matches
                    const { instrucciones: instrCustom, textoLimpio } = extraerInstruccionesCustom(textoCompleto);
                    if (instrCustom) {
                        lineNote = lineNote ? `${lineNote}, ${instrCustom}` : instrCustom;
                        console.log(`  📝 Instrucciones custom → line_note: "${instrCustom}"`);
                    }

                    const resultado_mods = obtenerModificadoresLoyverse(textoLimpio, nombreProducto);
                    modificadores = resultado_mods.modifiers;
                    const yaEnModifier = resultado_mods.yaEnModifier;

                    // line_note: instrucciones de verdura del texto limpio (sin instrucciones custom)
                    const verdurasLimpias = verduras ? extraerInstruccionesCustom(verduras).textoLimpio.trim() : null;
                    if (verdurasLimpias) {
                        const prodNormVerd = nombreProducto.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
                        // Filtrar partes que ya están en el nombre del producto (ej: "revuelta" en "Quesadilla harina revuelta")
                        const partesFiltradas = verdurasLimpias.split(',').map(p => p.trim()).filter(p => {
                            if (!p) return false;
                            const pNorm = p.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
                            return !prodNormVerd.includes(pNorm);
                        });
                        if (partesFiltradas.length > 0) {
                            const notaVerdura = resolverLineNote(partesFiltradas.join(', '), yaEnModifier);
                            if (notaVerdura) lineNote = lineNote ? `${lineNote}, ${notaVerdura}` : notaVerdura;
                        }
                    }

                    if (modificadores.length > 0) {
                        console.log(`  🎛️ ${modificadores.length} modifier(s) para "${nombreProducto}"`);
                    } else {
                        console.log(`  ℹ️  Sin modifiers para "${nombreProducto}"`);
                    }
                }
                
                const lineItem = {
                    item_id: productoEncontrado.id,
                    variant_id: productoEncontrado.variant_id,
                    quantity: cantidad,
                    price: productoEncontrado.precio,
                    cost: 0,
                    taxes: []
                };
                
                // 🔒 Validar que los modificadores pertenecen a este producto
                if (modificadores.length > 0) {
                    const { validos, rechazados } = filtrarModificadoresValidos(modificadores, productoEncontrado.id);
                    
                    if (validos.length > 0) lineItem.line_modifiers = validos;
                    
                    // Rechazados → buscar su nombre y agregar al line_note
                    if (rechazados.length > 0) {
                        // Nombres de modifiers válidos para no duplicar (ej: "sin frijol" ya cubre "frijol")
                        const nombresValidos = validos.map(v => {
                            if (LOYVERSE_CONFIG && LOYVERSE_CONFIG.modificadores) {
                                for (const grupo of Object.values(LOYVERSE_CONFIG.modificadores)) {
                                    if (!grupo || typeof grupo !== 'object') continue;
                                    for (const [key, val] of Object.entries(grupo)) {
                                        if (key.startsWith('_')) continue;
                                        if (val.option_id === v.modifier_option_id) return key.toLowerCase();
                                    }
                                }
                            }
                            return null;
                        }).filter(Boolean);

                        const prodLow = (productoEncontrado.nombre || '').toLowerCase()
                            .normalize("NFD").replace(/[\u0300-\u036f]/g, "");

                        const nombresRechazados = rechazados.map(r => {
                            // Buscar el nombre de la opción en la config
                            if (LOYVERSE_CONFIG && LOYVERSE_CONFIG.modificadores) {
                                for (const grupo of Object.values(LOYVERSE_CONFIG.modificadores)) {
                                    if (!grupo || typeof grupo !== 'object') continue;
                                    for (const [key, val] of Object.entries(grupo)) {
                                        if (key.startsWith('_')) continue;
                                        if (val.option_id === r.modifier_option_id) return key;
                                    }
                                }
                            }
                            return null;
                        }).filter(Boolean)
                        .filter(nombre => {
                            const nLow = nombre.toLowerCase();
                            // Omitir si un modifier válido ya cubre este ingrediente
                            // Ej: "sin frijol" válido → no agregar "frijol" al note
                            if (nombresValidos.some(v => v.includes(nLow) || nLow.includes(v))) return false;
                            // Omitir si el nombre ya está en el nombre del producto (ej: "asada" en "Quesadilla harina asada")
                            if (prodLow.includes(nLow)) return false;
                            return true;
                        });

                        if (nombresRechazados.length > 0) {
                            // No agregar si ya aparece en lineNote (evitar duplicados)
                            const noteActual = (lineNote || '').toLowerCase();
                            const nuevos = nombresRechazados.filter(n => !noteActual.includes(n.toLowerCase()));
                            if (nuevos.length > 0) {
                                const textoRechazado = nuevos.join(', ');
                                lineNote = lineNote ? `${lineNote}, ${textoRechazado}` : textoRechazado;
                                console.log(`  📝 Modifiers rechazados → line_note: "${textoRechazado}"`);
                            }
                        }
                    }
                    
                    console.log(`  🔒 Modifiers: ${validos.length} válidos, ${rechazados.length} rechazados`);
                }
                if (lineNote) lineItem.line_note = lineNote;
                
                lineItems.push(lineItem);
                totalPedido += precioTotal;
                console.log(`  ✅ ${cantidad}x ${productoEncontrado.nombre} | mods=${modificadores.length} | note="${lineNote||''}" | $${precioTotal}`);
            } else {
                console.log(`  ⚠️ Sin match: "${nombreProducto}" (${resuelto.motivo})`);
                sinResolver.push({ cantidad, nombre: nombreProducto, texto: textoCompleto,
                    motivo: resuelto.motivo, opciones: resuelto.opciones || [] });
            }
        }
        
        if (lineItems.length === 0) {
            console.log('❌ No se encontraron productos válidos en el pedido');
            return null;
        }
        
        // 1.5 DETECTAR SI ES PARA RECOGER (necesario antes de evaluar domicilio)
        const esParaRecoger = /recoge|para recoger|a recoger|en tienda|en local/i.test(pedidoTexto);

        // 1.6 DETECTAR DOMICILIO
        // Prioridad: texto del ticket (ubicación real del cliente) > nombre del contacto
        // Si es para recoger, omitir completamente el domicilio (incluso si el nombre tiene número)
        let domicilioItem = null;
        if (esParaRecoger) {
            console.log(`  🏪 Pedido para recoger — sin costo de domicilio`);
        } else if (adicionalDe) {
            // El nombre del contacto trae la tarifa de siempre: sin este corte,
            // el fallback de abajo le cobraría el envío otra vez.
            console.log(`  ➕ Adicional del #${adicionalDe} — sin costo de domicilio`);
        } else {
            domicilioItem = detectarDomicilio(pedidoTexto);
            if (domicilioItem) {
                console.log(`  🚚 Domicilio desde texto del ticket: $${domicilioItem.price}`);
            } else {
                // Fallback: el número guardado en el nombre del contacto (ej: "... 15").
                // Ese número es la tarifa ANTERIOR, que el cliente frecuente conserva.
                // Se cobra ese monto, pero el artículo es el de SU zona de entonces:
                // hoy "$25" es la zona 2 y antes era la 3, así que mapearlo por precio
                // vigente mandaría el ticket al artículo equivocado.
                const costoDesdNombre = extraerDomicilioDesdeNombre(nombreCliente);
                if (costoDesdNombre) {
                    const zonas = LOYVERSE_CONFIG?.domicilios?.zonas;
                    const z = envio.zonaPorCosto(costoDesdNombre, { heredado: true });
                    const dom = (z && zonas) ? zonas[String(z.zona)] : LOYVERSE_CONFIG?.domicilios?.abierto;
                    if (dom) {
                        domicilioItem = armarLineaDomicilio(dom, costoDesdNombre,
                            `tarifa heredada del nombre del contacto`);
                    }
                }
            }
        }

        if (domicilioItem) {
            lineItems.push(domicilioItem);
            totalPedido += domicilioItem.price;
        }

        // 1.7 DETECTAR MÉTODO DE PAGO
        const paymentTypeId = ((prueba && LOYVERSE_CONFIG?.payment_types?.codi) || detectarMetodoPago(pedidoTexto));
        const entregaNota = esParaRecoger ? 'Para recoger' : 'Domicilio';
        
        // Extraer info de pago del texto para incluirla en la nota
        // Formatos posibles: "Efectivo (paga con $500)", "Efectivo (paga exacto)", "Efectivo (paga con $200)"
        let pagaConNota = '';
        const matchPago = pedidoTexto.match(/PAGO:\s*Efectivo\s*\(([^)]+)\)/i);
        if (matchPago) {
            pagaConNota = ` | ${matchPago[1].trim()}`;
            console.log(`  💵 Detectado pago: "${matchPago[1].trim()}"`);
        } else {
            console.log(`  💵 Sin info de "paga con" en el texto`);
        }
        
        // Hora actual para el campo order
        // Hora en formato 24h corto para que quepa en los 20 chars del campo order
        // Hora actual en GMT-7 (Culiacán/Hermosillo) para el campo order
        const _now = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Hermosillo' }));
        const horaOrden = _now.getHours().toString().padStart(2,'0') + ':' + _now.getMinutes().toString().padStart(2,'0');
        // Últimos 10 dígitos del número (sin código de país) para el campo order
        const numCorto = String(numeroCliente).replace(/\D/g,'').slice(-10);
        // dining_option: 'DOMICILIO' o 'RECOGER' — campo tipo de pedido en Loyverse
        const diningOption = esParaRecoger ? 'RECOGER' : 'DOMICILIO';

        // 1.8 BUSCAR CLIENTE POR TELÉFONO EN LOYVERSE
        // Si existe → usar su nombre real | Si no → fallback a DOMICILIO/RECOGER
        let clienteId = CLIENTES_TIPO 
            ? (esParaRecoger ? CLIENTES_TIPO.recoger : CLIENTES_TIPO.domicilio) 
            : undefined;
        
        const clienteEncontrado = await buscarClientePorTelefono(numeroCliente);
        if (clienteEncontrado) {
            clienteId = clienteEncontrado.id;
            console.log(`  👤 Asignando cliente real: "${clienteEncontrado.name}"`);
        } else {
            console.log(`  👤 Usando cliente genérico: ${diningOption}`);
        }

        // 2. CREAR LA ORDEN EN LOYVERSE
        const ordenData = {
            store_id: STORE_ID,
            line_items: lineItems,
            payments: [
                {
                    payment_type_id: paymentTypeId,
                    amount: 0
                }
            ],
            // order: aparece como "Pedido" en el ticket — número de teléfono y hora
            order: `${numCorto} ${horaOrden}`,  // máx 20 chars: 10 dígitos + espacio + HH:MM
            // dining_option: la API lo ignora, pero lo dejamos por si Loyverse lo activa en el futuro
            dining_option: diningOption,
            // Empieza con el tipo a propósito: tacos-api clasifica el canal por
            // el principio de la nota (resolverCanal).
            note: `${prueba ? `${NOTA_PRUEBA} | ` : ''}${diningOption} | WA ${numeroCliente}${adicionalDe ? ` | ADICIONAL DEL #${adicionalDe}` : ''}${pagaConNota}${notaEmpaque(pedidoTexto)}${notaSinResolver(sinResolver)}`,
            receipt_email: null,
            pos_device_id: POS_DEVICE_ID || undefined,
            customer_id: clienteId
        };
        
        console.log('──────────────────────────────────────');
        console.log('📤 PAYLOAD ENVIADO A LOYVERSE:');
        console.log(JSON.stringify(ordenData, null, 2));
        console.log('──────────────────────────────────────');
        const resultado = await loyverseRequest('POST', '/v1.0/receipts', ordenData);
        
        console.log('📥 RESPUESTA DE LOYVERSE:');
        console.log(JSON.stringify(resultado, null, 2));
        
        // Verificar si los modifiers fueron aceptados en la respuesta
        if (resultado.line_items) {
            resultado.line_items.forEach((li, i) => {
                const enviados = lineItems[i]?.line_modifiers?.length || 0;
                const enResp   = li.line_modifiers?.length || 0;
                const status   = enviados > 0
                    ? (enResp > 0 ? `✅ ${enResp} aceptados` : '❌ ENVIADOS PERO NO EN RESPUESTA')
                    : 'ℹ️  sin modifiers';
                console.log(`  📦 Item[${i}] "${li.item_id?.substring(0,8)}..." → ${status}`);
            });
        } else {
            console.log('⚠️  Respuesta sin line_items — claves:', Object.keys(resultado).join(', '));
        }
        
        const receiptId = resultado.id || resultado.receipt_id || '(no encontrado)';
        console.log('══════════════════════════════════════');
        console.log('✅ ORDEN CREADA EN LOYVERSE');
        console.log(`   🧾 Ticket: ${resultado.receipt_number}`);
        console.log(`   💰 Total:  $${totalPedido}`);
        console.log(`   📦 Items:  ${lineItems.length}`);
        console.log(`   🆔 ID:     ${receiptId}`);
        console.log('══════════════════════════════════════');
        
        // Generar recibo para enviar al cliente por WhatsApp
        const textoRecibo = generarRecibo(resultado, totalPedido, numeroCliente);

        return {
            receipt_number: resultado.receipt_number,
            receipt_id: receiptId,
            total: totalPedido,
            items_count: lineItems.length,
            // Lo que no entró como producto (va en la nota): quien llama avisa al admin.
            sin_resolver: sinResolver,
            status: 'PENDIENTE',
            recibo: textoRecibo
        };
        
    } catch (error) {
        console.error('══════════════════════════════════════');
        console.error('❌ ERROR CREANDO ORDEN EN LOYVERSE');
        console.error(`   Mensaje: ${error.message}`);
        if (error.stack) console.error(`   Línea:   ${error.stack.split('\n')[1]?.trim()}`);
        console.error('══════════════════════════════════════');
        return null;
    }
}

// 🧾 FUNCIÓN: Generar recibo formateado para WhatsApp
function generarRecibo(resultado, totalPedido, numeroCliente) {
    const fmt    = n => '$' + Number(n).toFixed(2);
    const esEnvio = n => /domicilio|envío|envio|delivery/i.test(n || '');

    // Hora del ticket
    let horaStr = '';
    try {
        const d = new Date(resultado.receipt_date || resultado.created_at);
        horaStr = d.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Hermosillo' });
    } catch(e) {}

    // Tipo de pedido
    const dining     = (resultado.dining_option || '').toUpperCase();
    const tipoEmoji  = dining === 'DOMICILIO' ? '🛵' : dining === 'RECOGER' ? '🏪' : '🧾';

    // Separar productos de envío
    const envioItem  = resultado.line_items?.find(l => esEnvio(l.item_name));
    const costoEnvio = envioItem ? envioItem.total_money : 0;
    const subtotal   = totalPedido - costoEnvio;

    // Construir líneas de productos
    let lineasItems = '';
    for (const li of (resultado.line_items || [])) {
        if (esEnvio(li.item_name)) continue;
        const mods = (li.line_modifiers || []).map(m => m.option).join(', ');
        const nota = li.line_note ? ` _(${li.line_note})_` : '';
        lineasItems += `
  ${li.quantity}× *${li.item_name}*`;
        if (mods) lineasItems += `
   › ${mods}`;
        if (nota) lineasItems += nota;
        lineasItems += `   ${fmt(li.total_money)}`;
    }

    // Pago y cambio
    const pagoNombre = resultado.payments?.[0]?.name || 'Efectivo';
    // note con número = "paga con" (ej: "220") o "paga exacto"
    const esExacto = resultado.note && /paga\s+exacto/i.test(resultado.note);
    const noteNum = resultado.note ? parseFloat(resultado.note) : null;
    const pagaCon = (!esExacto && noteNum && !isNaN(noteNum) && noteNum > 0) ? noteNum : null;
    const cambio  = (pagaCon !== null) ? pagaCon - totalPedido : null;

    // Teléfono sin código de país para mostrar
    const telMostrar = String(numeroCliente).replace(/^521?/, '');

    const lineas = [
        `━━━━━━━━━━━━━━━━━━━━━`,
        `🌮 *TACOS ARAGÓN*`,
        `━━━━━━━━━━━━━━━━━━━━━`,
        `🧾 Ticket: *#${resultado.receipt_number}*`,
        `📱 Pedido: *${telMostrar}*  ${horaStr}`,
        dining ? `${tipoEmoji} Tipo: *${dining}*` : null,
        ``,
        `*── PRODUCTOS ──*`,
        lineasItems,
        ``,
        costoEnvio > 0 ? `Subtotal:        ${fmt(subtotal)}` : null,
        costoEnvio > 0 ? `Envío:           ${fmt(costoEnvio)}` : null,
        `*TOTAL:          ${fmt(totalPedido)}*`,
        ``,
        `💳 Pago: ${pagoNombre}`,
        esExacto          ? `💵 Paga: *Exacto*`                   : null,
        pagaCon !== null  ? `💵 Paga con: ${fmt(pagaCon)}`       : null,
        (cambio !== null && cambio >= 0) ? `🔄 Cambio: *${fmt(cambio)}*` : null,
        ``,
        `📌 WA ${numeroCliente}`,
        `━━━━━━━━━━━━━━━━━━━━━`,
    ].filter(l => l !== null && l !== undefined);

    return lineas.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// 💸 REEMBOLSO DE RECIBO POR NÚMERO DE TICKET
// POST /receipts/{receipt_number}/refund
async function reembolsarRecibo(receiptNumber) {
    const num = String(receiptNumber).trim();

    // 1. Obtener el recibo original para extraer line_items
    const recibo = await new Promise((resolve, reject) => {
        const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString(); // últimos 90 días
        https.get(`https://api.loyverse.com/v1.0/receipts?created_at_min=${encodeURIComponent(since)}&limit=250`, {
            headers: { Authorization: `Bearer ${LOYVERSE_TOKEN}` }
        }, res => {
            let data = '';
            res.on('data', d => data += d);
            res.on('end', () => {
                if (res.statusCode !== 200) return reject(new Error(`Loyverse HTTP ${res.statusCode}`));
                const recibos = (JSON.parse(data).receipts || []);
                const r = recibos.find(x => x.receipt_number === num);
                if (!r) return reject(new Error(`Recibo #${num} no encontrado`));
                if (r.receipt_type === 'REFUND') return reject(new Error(`#${num} ya es un reembolso`));
                if (r.refund_for) return reject(new Error(`#${num} ya fue reembolsado`));
                resolve(r);
            });
        }).on('error', reject);
    });

    // 2. Crear reembolso
    const body = JSON.stringify({
        line_items: recibo.line_items.map(li => ({
            id: li.id,
            quantity: li.quantity
        }))
    });

    return new Promise((resolve, reject) => {
        const req = https.request({
            hostname: 'api.loyverse.com',
            path: `/v1.0/receipts/${num}/refund`,
            method: 'POST',
            headers: {
                Authorization: `Bearer ${LOYVERSE_TOKEN}`,
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(body)
            }
        }, res => {
            let data = '';
            res.on('data', d => data += d);
            res.on('end', () => {
                if (res.statusCode !== 200) return reject(new Error(`Loyverse HTTP ${res.statusCode}: ${data.slice(0, 200)}`));
                const resp = JSON.parse(data);
                resolve({
                    receipt_number: resp.receipt_number,
                    refund_for: resp.refund_for,
                    total: resp.total_money,
                    items: (resp.line_items || []).map(li => `${li.quantity}x ${li.item_name}`)
                });
            });
        });
        req.on('error', reject);
        req.write(body);
        req.end();
    });
}

// 📤 EXPORTAR FUNCIONES
module.exports = {
    crearOrdenEnLoyverse,
    generarRecibo,
    reembolsarRecibo,
    actualizarPrecios,
    // Expuestos para tests:
    buscarProducto,
    resolverProducto,
    carnesDelMenu,
    extraerVerduras,
    normalizar,
    detectarDomicilio,
    detectarMetodoPago,
    extraerDomicilioDesdeNombre
};

// Si ejecutas este archivo directamente (para testing)
if (require.main === module) {
    const pedidoTest = `
✅ --- ORDEN CONFIRMADA --- ✅
🌮 PEDIDO:
- 1 Combo del Amor (Planchada y taco, asada, planchada sin frijol, taco natural)
- 1 Combo del Amor (Quesadilla y taco, adobada, quesadilla con todo, taco sin cebolla)
- 1 Combo del Amor (Pellizcada y taco, asada, con todo)
📍 ENTREGA: A domicilio (GPS recibido)
🛵 ENVÍO: 1.5 km (Costo: $20)
💰 TOTAL: $296
💳 PAGO: Efectivo (paga con $300)
------------------------------------
¡Gracias por tu compra!
    `;

    console.log('═══════════════════════════════════════════');
    console.log('🧪 PRUEBA: 3 Combos del Amor');
    console.log('  1️⃣  MIXTO: Planchada sin frijol + taco natural');
    console.log('  2️⃣  MIXTO: Quesadilla con todo + taco sin cebolla');
    console.log('  3️⃣  UNIFORME: Pellizcada y taco, asada, con todo');
    console.log('═══════════════════════════════════════════\n');

    crearOrdenEnLoyverse(pedidoTest, 'Doña Perros 20', '5216671234567')
        .then(resultado => {
            if (resultado) {
                console.log('\n═══════════════════════════════════════════');
                console.log('✅ PRUEBA EXITOSA');
                console.log(`  🧾 Ticket: ${resultado.receipt_number}`);
                console.log(`  💰 Total:  $${resultado.total}`);
                console.log(`  📦 Items:  ${resultado.items_count}`);
                console.log('═══════════════════════════════════════════');
            } else {
                console.log('\n❌ PRUEBA FALLÓ');
            }
        });
}
'use strict';

/**
 * Tests para la migración a JSON mode de Gemini.
 *
 * Nivel 1 — Unitarios (sin API): validan parseo, estado_pedido, fallbacks.
 * Nivel 2 — Integración real: una llamada a Gemini con el schema para confirmar
 *           que devuelve JSON válido con los campos esperados.
 *
 * Ejecutar:  node --test tests/json_mode.test.js
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

// ─── Nivel 1: Unitarios ───────────────────────────────────────────────────────

describe('estado_pedido — actualizarDesdeJSON', () => {
    const estadoPedido = require('../src/bot/estado_pedido');

    it('debe crear estado desde delta con productos', () => {
        const key = 'test_json_1';
        estadoPedido.reset(key);

        estadoPedido.actualizarDesdeJSON(key, {
            productos: [
                { nombre: 'Taco de Asada', cantidad: 3, carne: 'asada', modificadores: 'con todo' },
                { nombre: 'Agua Jamaica Litro', cantidad: 1, carne: null, modificadores: null }
            ],
            modalidad: 'domicilio',
            pago_metodo: 'transferencia',
            total: 195,
            costo_envio: 25
        });

        const e = estadoPedido.get(key);
        assert.equal(e.productos.length, 2);
        assert.equal(e.productos[0].nombre, 'Taco de Asada');
        assert.equal(e.productos[0].cantidad, 3);
        assert.equal(e.productos[0].carne, 'asada');
        assert.deepEqual(e.productos[0].modificadores, ['con todo']);
        assert.equal(e.productos[1].nombre, 'Agua Jamaica Litro');
        assert.deepEqual(e.productos[1].modificadores, []);
        assert.equal(e.modalidad, 'domicilio');
        assert.equal(e.pago.metodo, 'transferencia');
        assert.equal(e.total, 195);
        assert.equal(e.costo_envio, 25);

        estadoPedido.reset(key);
    });

    it('debe hacer merge parcial sin borrar campos existentes', () => {
        const key = 'test_json_2';
        estadoPedido.reset(key);

        // Primer turno: solo productos
        estadoPedido.actualizarDesdeJSON(key, {
            productos: [{ nombre: 'Quesadilla', cantidad: 2, carne: 'asada', modificadores: 'sin frijol' }]
        });
        assert.equal(estadoPedido.get(key).productos.length, 1);
        assert.equal(estadoPedido.get(key).modalidad, null);

        // Segundo turno: solo modalidad
        estadoPedido.actualizarDesdeJSON(key, { modalidad: 'recoger' });
        assert.equal(estadoPedido.get(key).productos.length, 1, 'productos no deben borrarse');
        assert.equal(estadoPedido.get(key).modalidad, 'recoger');

        // Tercer turno: pago
        estadoPedido.actualizarDesdeJSON(key, { pago_metodo: 'efectivo', total: 120 });
        assert.equal(estadoPedido.get(key).productos.length, 1);
        assert.equal(estadoPedido.get(key).modalidad, 'recoger');
        assert.equal(estadoPedido.get(key).pago.metodo, 'efectivo');
        assert.equal(estadoPedido.get(key).total, 120);

        estadoPedido.reset(key);
    });

    it('debe ignorar delta null o vacío', () => {
        const key = 'test_json_3';
        estadoPedido.reset(key);
        estadoPedido.actualizarDesdeJSON(key, null);
        estadoPedido.actualizarDesdeJSON(key, {});
        const e = estadoPedido.get(key);
        assert.equal(e.productos.length, 0);
        assert.equal(e.modalidad, null);
        estadoPedido.reset(key);
    });

    it('debe manejar costo_envio = 0 (zona cercana)', () => {
        const key = 'test_json_4';
        estadoPedido.reset(key);
        estadoPedido.actualizarDesdeJSON(key, { costo_envio: 0 });
        // 0 es falsy pero != null, debe asignarse
        assert.equal(estadoPedido.get(key).costo_envio, 0);
        estadoPedido.reset(key);
    });

    it('debe manejar total = 0', () => {
        const key = 'test_json_5';
        estadoPedido.reset(key);
        estadoPedido.actualizarDesdeJSON(key, { total: 0 });
        assert.equal(estadoPedido.get(key).total, 0);
        estadoPedido.reset(key);
    });
});

describe('parseo de respuesta JSON — simulado', () => {
    // Simula la lógica de index.js sin cargar todo el bot

    function parsearRespuesta(rawText) {
        let text = '';
        let respuestaJSON = null;
        try {
            respuestaJSON = JSON.parse(rawText);
            text = respuestaJSON.texto || '';
        } catch(e) {
            text = rawText; // fallback
        }
        return { text, respuestaJSON };
    }

    it('debe parsear JSON válido de Gemini', () => {
        const raw = JSON.stringify({
            texto: '¡Hola! Bienvenido a Tacos Aragón 🌮',
            orden_confirmada: false,
            orden: null,
            estado_delta: null,
            pedir_humano: false
        });
        const { text, respuestaJSON } = parsearRespuesta(raw);
        assert.equal(text, '¡Hola! Bienvenido a Tacos Aragón 🌮');
        assert.equal(respuestaJSON.orden_confirmada, false);
        assert.equal(respuestaJSON.pedir_humano, false);
        assert.equal(respuestaJSON.orden, null);
    });

    it('debe parsear JSON con orden confirmada', () => {
        const raw = JSON.stringify({
            texto: '✅ --- ORDEN CONFIRMADA --- ✅\n🌮 PEDIDO:\n- 2 Taco de Asada (asada, con todo)\n📍 ENTREGA: Para recoger\n💰 TOTAL: $70\n💳 PAGO: Efectivo\n----\n¡Listo!',
            orden_confirmada: true,
            orden: {
                items: [{ qty: 2, name: 'Taco de Asada', mods: 'asada, con todo' }],
                total: 70,
                metodo_pago: 'efectivo',
                modalidad: 'recoger',
                costo_envio: null,
                descuento: null
            },
            estado_delta: {
                productos: [{ nombre: 'Taco de Asada', cantidad: 2, carne: 'asada', modificadores: 'con todo' }],
                modalidad: 'recoger',
                pago_metodo: 'efectivo',
                total: 70
            },
            pedir_humano: false
        });
        const { text, respuestaJSON } = parsearRespuesta(raw);
        assert.ok(text.includes('ORDEN CONFIRMADA'));
        assert.equal(respuestaJSON.orden_confirmada, true);
        assert.equal(respuestaJSON.orden.items.length, 1);
        assert.equal(respuestaJSON.orden.total, 70);
        assert.equal(respuestaJSON.orden.metodo_pago, 'efectivo');
    });

    it('debe hacer fallback a texto raw si JSON inválido', () => {
        const raw = 'Esto no es JSON, es texto plano del bot';
        const { text, respuestaJSON } = parsearRespuesta(raw);
        assert.equal(text, raw);
        assert.equal(respuestaJSON, null);
    });

    it('debe detectar pedir_humano desde JSON', () => {
        const raw = JSON.stringify({
            texto: 'Necesito ayuda de un humano para resolver esto.',
            orden_confirmada: false,
            orden: null,
            estado_delta: null,
            pedir_humano: true
        });
        const { respuestaJSON } = parsearRespuesta(raw);
        assert.equal(respuestaJSON.pedir_humano, true);
    });

    it('debe extraer orden.descuento GRACIAS10', () => {
        const raw = JSON.stringify({
            texto: '✅ --- ORDEN CONFIRMADA --- ✅\n...',
            orden_confirmada: true,
            orden: {
                items: [{ qty: 1, name: 'Combo del Mes', mods: 'asada, con todo' }],
                total: 81,
                metodo_pago: 'transferencia',
                modalidad: 'domicilio',
                costo_envio: 15,
                descuento: 'GRACIAS10'
            },
            estado_delta: null,
            pedir_humano: false
        });
        const { respuestaJSON } = parsearRespuesta(raw);
        assert.equal(respuestaJSON.orden.descuento, 'GRACIAS10');
    });

    it('debe extraer metodo_pago link de pago', () => {
        const raw = JSON.stringify({
            texto: '✅ --- ORDEN CONFIRMADA --- ✅\n...',
            orden_confirmada: true,
            orden: {
                items: [{ qty: 2, name: 'Taco de Asada', mods: 'asada' }],
                total: 70,
                metodo_pago: 'link de pago',
                modalidad: 'recoger'
            },
            estado_delta: null,
            pedir_humano: false
        });
        const { respuestaJSON } = parsearRespuesta(raw);
        assert.equal(respuestaJSON.orden.metodo_pago, 'link de pago');
    });

    it('debe manejar texto con ===SEPARAR===', () => {
        const raw = JSON.stringify({
            texto: 'Parte 1 del mensaje===SEPARAR===Parte 2 del mensaje',
            orden_confirmada: false,
            orden: null,
            estado_delta: null,
            pedir_humano: false
        });
        const { text } = parsearRespuesta(raw);
        const partes = text.split('===SEPARAR===');
        assert.equal(partes.length, 2);
        assert.equal(partes[0].trim(), 'Parte 1 del mensaje');
        assert.equal(partes[1].trim(), 'Parte 2 del mensaje');
    });
});

describe('fallback marcadores de texto (backward compat)', () => {
    it('debe detectar ORDEN CONFIRMADA por texto si respuestaJSON es null', () => {
        const text = '✅ --- ORDEN CONFIRMADA --- ✅\n🌮 PEDIDO:\n- 1 Taco de Asada';
        const respuestaJSON = null;
        const esOrden = (respuestaJSON?.orden_confirmada) || text.includes('ORDEN CONFIRMADA');
        assert.ok(esOrden);
    });

    it('debe detectar !humano por texto si respuestaJSON es null', () => {
        const text = 'Necesito transferirte. !humano';
        const respuestaJSON = null;
        const esHumano = (respuestaJSON?.pedir_humano) || text.toLowerCase().includes('!humano');
        assert.ok(esHumano);
    });

    it('debe extraer ventaJSON desde marcadores viejos si no hay respuestaJSON.orden', () => {
        let text = 'Orden confirmada!\n!!!VENTA_JSON_INICIO!!!{"items":[{"qty":1,"name":"Taco"}],"total":35}!!!VENTA_JSON_FIN!!!';
        const respuestaJSON = null;

        let ventaJSON = null;
        if (respuestaJSON?.orden) {
            ventaJSON = respuestaJSON.orden;
        } else {
            const jsonMatch = text.match(/!!!VENTA_JSON_INICIO!!!([\s\S]+?)!!!VENTA_JSON_FIN!!!/);
            if (jsonMatch) {
                try { ventaJSON = JSON.parse(jsonMatch[1].trim()); } catch(e) {}
                text = text.replace(/!!!VENTA_JSON_INICIO!!![\s\S]+?!!!VENTA_JSON_FIN!!!/, '').trim();
            }
        }

        assert.ok(ventaJSON);
        assert.equal(ventaJSON.total, 35);
        assert.ok(!text.includes('VENTA_JSON'), 'marcadores deben limpiarse del texto');
    });

    it('no debe detectar orden si respuestaJSON.orden_confirmada es false y texto no tiene marcador', () => {
        const text = 'Claro, aquí tienes el menú de tacos...';
        const respuestaJSON = { texto: text, orden_confirmada: false, pedir_humano: false };
        const esOrden = (respuestaJSON?.orden_confirmada) || text.includes('ORDEN CONFIRMADA');
        assert.ok(!esOrden);
    });
});

describe('schema RESPONSE_SCHEMA — estructura', () => {
    const { SchemaType } = require('@google/generative-ai');

    // Reconstruir el schema tal como está en index.js para validar su estructura
    const RESPONSE_SCHEMA = {
        type: SchemaType.OBJECT,
        properties: {
            texto:            { type: SchemaType.STRING },
            orden_confirmada: { type: SchemaType.BOOLEAN },
            orden: {
                type: SchemaType.OBJECT, nullable: true,
                properties: {
                    items:       { type: SchemaType.ARRAY, items: { type: SchemaType.OBJECT, properties: { qty: { type: SchemaType.INTEGER }, name: { type: SchemaType.STRING }, mods: { type: SchemaType.STRING } }, required: ['qty', 'name'] } },
                    total:       { type: SchemaType.INTEGER },
                    metodo_pago: { type: SchemaType.STRING, enum: ['efectivo', 'transferencia', 'tarjeta', 'link de pago'] },
                    modalidad:   { type: SchemaType.STRING, enum: ['domicilio', 'recoger'] },
                    costo_envio: { type: SchemaType.INTEGER, nullable: true },
                    descuento:   { type: SchemaType.STRING, nullable: true }
                },
                required: ['items', 'total', 'metodo_pago', 'modalidad']
            },
            estado_delta: {
                type: SchemaType.OBJECT, nullable: true,
                properties: {
                    productos:   { type: SchemaType.ARRAY, nullable: true, items: { type: SchemaType.OBJECT, properties: { nombre: { type: SchemaType.STRING }, cantidad: { type: SchemaType.INTEGER }, carne: { type: SchemaType.STRING, nullable: true }, modificadores: { type: SchemaType.STRING, nullable: true } }, required: ['nombre', 'cantidad'] } },
                    modalidad:   { type: SchemaType.STRING, nullable: true },
                    pago_metodo: { type: SchemaType.STRING, nullable: true },
                    total:       { type: SchemaType.INTEGER, nullable: true },
                    costo_envio: { type: SchemaType.INTEGER, nullable: true }
                }
            },
            pedir_humano: { type: SchemaType.BOOLEAN }
        },
        required: ['texto', 'orden_confirmada', 'pedir_humano']
    };

    it('debe tener los 5 campos requeridos en top level', () => {
        const props = Object.keys(RESPONSE_SCHEMA.properties);
        assert.ok(props.includes('texto'));
        assert.ok(props.includes('orden_confirmada'));
        assert.ok(props.includes('orden'));
        assert.ok(props.includes('estado_delta'));
        assert.ok(props.includes('pedir_humano'));
    });

    it('orden debe tener items, total, metodo_pago, modalidad como required', () => {
        assert.deepEqual(RESPONSE_SCHEMA.properties.orden.required, ['items', 'total', 'metodo_pago', 'modalidad']);
    });

    it('orden y estado_delta deben ser nullable', () => {
        assert.equal(RESPONSE_SCHEMA.properties.orden.nullable, true);
        assert.equal(RESPONSE_SCHEMA.properties.estado_delta.nullable, true);
    });

    it('metodo_pago debe tener 4 opciones en enum', () => {
        const enums = RESPONSE_SCHEMA.properties.orden.properties.metodo_pago.enum;
        assert.deepEqual(enums, ['efectivo', 'transferencia', 'tarjeta', 'link de pago']);
    });

    it('modalidad debe tener 2 opciones en enum', () => {
        const enums = RESPONSE_SCHEMA.properties.orden.properties.modalidad.enum;
        assert.deepEqual(enums, ['domicilio', 'recoger']);
    });
});

// ─── Nivel 2: Integración real contra Gemini ──────────────────────────────────

// Estas llaman a la API real de Gemini: cuestan dinero, tardan y dependen de un
// servicio de terceros, así que no corren por defecto. Se activan a propósito:
//
//   PRUEBAS_RED=1 GEMINI_KEY=... node --test tests/json_mode.test.js
//
// Antes caían a datos/llave ia.txt cuando no había GEMINI_KEY. Ese archivo
// quedó con una key vieja que la API rechaza, así que el guard de skip creía
// tener credencial, no saltaba, y la suite salía roja en cada corrida sin que
// nada estuviera mal en el bot. La key buena vive en GEMINI_KEY (.env), que es
// también la que usa producción: se lee solo de ahí.
describe('integración Gemini JSON mode', { timeout: 30000 }, () => {
    const { GoogleGenerativeAI, SchemaType } = require('@google/generative-ai');

    const redActiva = process.env.PRUEBAS_RED === '1';
    const apiKey    = process.env.GEMINI_KEY || null;
    const motivoSkip = !redActiva
        ? 'prueba de red: correr con PRUEBAS_RED=1'
        : (!apiKey ? 'PRUEBAS_RED=1 pero falta GEMINI_KEY' : false);

    const RESPONSE_SCHEMA = {
        type: SchemaType.OBJECT,
        properties: {
            texto:            { type: SchemaType.STRING, description: 'Respuesta natural para el cliente.' },
            orden_confirmada: { type: SchemaType.BOOLEAN, description: 'true SOLO cuando el pedido está confirmado.' },
            orden:            { type: SchemaType.OBJECT, nullable: true, properties: {
                items:       { type: SchemaType.ARRAY, items: { type: SchemaType.OBJECT, properties: { qty: { type: SchemaType.INTEGER }, name: { type: SchemaType.STRING }, mods: { type: SchemaType.STRING } }, required: ['qty', 'name'] } },
                total:       { type: SchemaType.INTEGER },
                metodo_pago: { type: SchemaType.STRING, enum: ['efectivo', 'transferencia', 'tarjeta', 'link de pago'] },
                modalidad:   { type: SchemaType.STRING, enum: ['domicilio', 'recoger'] },
                costo_envio: { type: SchemaType.INTEGER, nullable: true },
                descuento:   { type: SchemaType.STRING, nullable: true }
            }, required: ['items', 'total', 'metodo_pago', 'modalidad'] },
            estado_delta: { type: SchemaType.OBJECT, nullable: true, properties: {
                productos:   { type: SchemaType.ARRAY, nullable: true, items: { type: SchemaType.OBJECT, properties: { nombre: { type: SchemaType.STRING }, cantidad: { type: SchemaType.INTEGER }, carne: { type: SchemaType.STRING, nullable: true }, modificadores: { type: SchemaType.STRING, nullable: true } }, required: ['nombre', 'cantidad'] } },
                modalidad:   { type: SchemaType.STRING, nullable: true },
                pago_metodo: { type: SchemaType.STRING, nullable: true },
                total:       { type: SchemaType.INTEGER, nullable: true },
                costo_envio: { type: SchemaType.INTEGER, nullable: true }
            }},
            pedir_humano: { type: SchemaType.BOOLEAN, description: 'true si se necesita intervención humana.' }
        },
        required: ['texto', 'orden_confirmada', 'pedir_humano']
    };

    it('saludo simple — debe devolver JSON con texto y orden_confirmada=false', { skip: motivoSkip }, async () => {
        const genAI = new GoogleGenerativeAI(apiKey);
        const model = genAI.getGenerativeModel({
            model: 'gemini-2.5-flash',
            generationConfig: {
                maxOutputTokens: 4096,
                responseMimeType: 'application/json',
                responseSchema: RESPONSE_SCHEMA
            },
            systemInstruction: 'Eres el bot de Tacos Aragón, una taquería. Responde en español amigable y breve. Tu respuesta siempre es JSON con los campos: texto, orden_confirmada, orden, estado_delta, pedir_humano.'
        });

        const result = await model.generateContent('Hola, buenas noches');
        const parts = result?.response?.candidates?.[0]?.content?.parts;
        const raw = parts.filter(p => !p.thought).map(p => p.text || '').join('').trim();

        console.log('  📦 Raw Gemini response:', raw.substring(0, 300));

        const parsed = JSON.parse(raw);
        assert.ok(parsed.texto, 'debe tener campo texto');
        assert.equal(typeof parsed.texto, 'string');
        assert.equal(parsed.orden_confirmada, false, 'un saludo no debe confirmar orden');
        assert.equal(parsed.pedir_humano, false, 'un saludo no debe pedir humano');
        console.log('  ✅ texto:', parsed.texto.substring(0, 100));
    });

    it('pedido con confirmación — debe devolver orden_confirmada=true con items', { skip: motivoSkip }, async () => {
        const genAI = new GoogleGenerativeAI(apiKey);
        const model = genAI.getGenerativeModel({
            model: 'gemini-2.5-flash',
            generationConfig: {
                maxOutputTokens: 4096,
                responseMimeType: 'application/json',
                responseSchema: RESPONSE_SCHEMA
            },
            systemInstruction: `Eres el bot de Tacos Aragón. Menú: Taco de Asada $35, Agua Jamaica Litro $40. Tu respuesta siempre es JSON.
Cuando el cliente ya confirmó todo (productos, modalidad, pago), emite el bloque ORDEN CONFIRMADA en "texto" y llena "orden" con los datos estructurados.`
        });

        const prompt = `Historial:
Cliente: Quiero 2 tacos de asada con todo, para recoger, pago en efectivo
Bot: {"texto":"Perfecto, ¿confirmo tu pedido?","orden_confirmada":false,"pedir_humano":false}
Cliente: Sí, confirma`;

        const result = await model.generateContent(prompt);
        const parts = result?.response?.candidates?.[0]?.content?.parts;
        const raw = parts.filter(p => !p.thought).map(p => p.text || '').join('').trim();

        console.log('  📦 Raw Gemini response:', raw.substring(0, 500));

        const parsed = JSON.parse(raw);
        assert.ok(parsed.texto, 'debe tener campo texto');
        assert.equal(parsed.orden_confirmada, true, 'debe confirmar la orden');

        if (parsed.orden) {
            assert.ok(Array.isArray(parsed.orden.items), 'orden.items debe ser array');
            assert.ok(parsed.orden.items.length > 0, 'debe tener al menos 1 item');
            assert.ok(parsed.orden.total > 0, 'total debe ser > 0');
            assert.ok(['efectivo', 'transferencia', 'tarjeta', 'link de pago'].includes(parsed.orden.metodo_pago));
            assert.ok(['domicilio', 'recoger'].includes(parsed.orden.modalidad));
            console.log('  ✅ orden:', JSON.stringify(parsed.orden));
        } else {
            console.log('  ⚠️ orden_confirmada=true pero orden es null (Gemini no llenó el campo)');
        }

        if (parsed.estado_delta) {
            console.log('  ✅ estado_delta:', JSON.stringify(parsed.estado_delta));
        }
    });
});

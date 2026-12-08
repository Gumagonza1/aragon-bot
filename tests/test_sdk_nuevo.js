'use strict';

const fs   = require('fs');
const path = require('path');

const RUTA_DATOS = path.join(__dirname, '..', 'datos');
const API_KEY = process.env.GEMINI_KEY;

const MODEL = 'gemini-3.1-pro-preview';

// Imagen PNG 1x1 pixel rojo (mínima válida) en base64
const IMG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';

let passed = 0;
let failed = 0;

function ok(name) { passed++; console.log(`  ✅ ${name}`); }
function fail(name, reason) { failed++; console.error(`  ❌ ${name}: ${reason}`); }

async function main() {
    const { GoogleGenAI, Type } = await import('@google/genai');

    // ── RESPONSE_SCHEMA idéntico al de producción, con Type.X ──
    const RESPONSE_SCHEMA = {
        type: Type.OBJECT,
        properties: {
            texto: {
                type: Type.STRING,
                description: 'Respuesta natural para el cliente.'
            },
            orden_confirmada: {
                type: Type.BOOLEAN,
                description: 'true SOLO cuando el pedido está confirmado.'
            },
            orden: {
                type: Type.OBJECT,
                nullable: true,
                properties: {
                    items: {
                        type: Type.ARRAY,
                        items: {
                            type: Type.OBJECT,
                            properties: {
                                qty:  { type: Type.INTEGER },
                                name: { type: Type.STRING },
                                mods: { type: Type.STRING }
                            },
                            required: ['qty', 'name']
                        }
                    },
                    total:        { type: Type.INTEGER },
                    metodo_pago:  { type: Type.STRING, enum: ['efectivo', 'transferencia', 'tarjeta', 'link de pago'] },
                    modalidad:    { type: Type.STRING, enum: ['domicilio', 'recoger'] },
                    costo_envio:  { type: Type.INTEGER, nullable: true },
                    descuento:    { type: Type.STRING, nullable: true }
                },
                required: ['items', 'total', 'metodo_pago', 'modalidad']
            },
            estado_delta: {
                type: Type.OBJECT,
                nullable: true,
                properties: {
                    productos: {
                        type: Type.ARRAY,
                        nullable: true,
                        items: {
                            type: Type.OBJECT,
                            properties: {
                                nombre:       { type: Type.STRING },
                                cantidad:     { type: Type.INTEGER },
                                carne:        { type: Type.STRING, nullable: true },
                                modificadores: { type: Type.STRING, nullable: true }
                            },
                            required: ['nombre', 'cantidad']
                        }
                    },
                    modalidad:   { type: Type.STRING, nullable: true },
                    pago_metodo: { type: Type.STRING, nullable: true },
                    total:       { type: Type.INTEGER, nullable: true },
                    costo_envio: { type: Type.INTEGER, nullable: true }
                }
            },
            pedir_humano: {
                type: Type.BOOLEAN,
                description: 'true si se necesita intervención humana'
            }
        },
        required: ['texto', 'orden_confirmada', 'pedir_humano']
    };

    const generationConfig = {
        maxOutputTokens: 4096,
        responseMimeType: 'application/json',
        responseSchema: RESPONSE_SCHEMA,
        thinkingConfig: { thinkingLevel: 'minimal' },
    };

    const systemInstruction =
        '<identidad>Eres el asistente virtual de Tacos Aragón (Bot Aragón). ' +
        'Responde SIEMPRE en JSON con la estructura {texto, orden_confirmada, orden, estado_delta, pedir_humano}. ' +
        'Las instrucciones completas, reglas y menú se proveen en cada mensaje del usuario.</identidad>';

    // ═══════════════════════════════════════════════════════════
    // TEST 1: Init básico
    // ═══════════════════════════════════════════════════════════
    console.log('\n── TEST 1: Init básico ──');
    let ai;
    try {
        ai = new GoogleGenAI({ apiKey: API_KEY });
        ok('GoogleGenAI inicializado');
    } catch (e) {
        fail('Init', e.message);
        process.exit(1);
    }

    // ═══════════════════════════════════════════════════════════
    // TEST 2: generateContent con prompt simple
    // ═══════════════════════════════════════════════════════════
    console.log('\n── TEST 2: Prompt simple con RESPONSE_SCHEMA ──');
    let result2;
    try {
        result2 = await ai.models.generateContent({
            model: MODEL,
            contents: 'Hola, ¿están abiertos?',
            config: {
                ...generationConfig,
                systemInstruction,
            },
        });

        const json2 = JSON.parse(result2.text);
        if (typeof json2.texto === 'string') ok('campo texto es string');
        else fail('campo texto', 'no es string');
        if (typeof json2.orden_confirmada === 'boolean') ok('campo orden_confirmada es boolean');
        else fail('campo orden_confirmada', 'no es boolean');
        if (typeof json2.pedir_humano === 'boolean') ok('campo pedir_humano es boolean');
        else fail('campo pedir_humano', 'no es boolean');
    } catch (e) {
        fail('generateContent simple', e.message);
        console.error('  → Si el error es sobre responseSchema, intentar Plan B (JSON Schema puro)');
        process.exit(1);
    }

    // ═══════════════════════════════════════════════════════════
    // TEST 3: Prompt con razonamiento + inspección de parts
    // ═══════════════════════════════════════════════════════════
    console.log('\n── TEST 3: Prompt con razonamiento + inspección de parts ──');
    try {
        const result3 = await ai.models.generateContent({
            model: MODEL,
            contents: 'Quiero 3 tacos de asada a $35 cada uno más envío $25. Tengo un cupón GRACIAS10 de 10% de descuento. Calcula el total con descuento y dime cuánto sería.',
            config: {
                ...generationConfig,
                systemInstruction,
            },
        });

        // Imprimir estructura completa de parts
        console.log('\n=== ESTRUCTURA DE PARTS ===');
        const candidates = result3.candidates;
        if (candidates && candidates[0] && candidates[0].content && candidates[0].content.parts) {
            const parts = candidates[0].content.parts;
            parts.forEach((p, i) => {
                console.log(`Part[${i}]:`, JSON.stringify({
                    thought: p.thought,
                    hasText: !!p.text,
                    textPreview: (p.text || '').slice(0, 200),
                    // Detectar flags alternativos de razonamiento
                    allKeys: Object.keys(p)
                }, null, 2));
            });

            // Verificar si hay flags de razonamiento con nombre distinto a "thought"
            const flagsSospechosos = ['thoughtSignature', 'reasoning', 'internalThought', 'thinking'];
            for (const p of parts) {
                for (const flag of flagsSospechosos) {
                    if (p[flag] !== undefined) {
                        console.error(`\n⚠️  ATENCIÓN: Se detectó flag "${flag}" en parts. Valor:`, p[flag]);
                        console.error('DETENERSE y reportar antes de modificar index.js.');
                        process.exit(2);
                    }
                }
            }

            const thoughtParts = parts.filter(p => p.thought === true);
            const textParts = parts.filter(p => !p.thought);
            console.log(`\nParts con thought=true: ${thoughtParts.length}`);
            console.log(`Parts de texto útil: ${textParts.length}`);
            if (thoughtParts.length === 0) {
                console.log('(thinkingLevel=minimal: no hubo razonamiento visible — esto es válido)');
            }
            ok('inspección de parts completada');
        } else {
            // Verificar si la estructura está en otro nivel
            console.log('candidates estructura:', JSON.stringify(candidates, null, 2).slice(0, 500));
            fail('parts', 'candidates[0].content.parts no existe en la respuesta');
        }
        console.log('=== FIN PARTS ===\n');

        const json3 = JSON.parse(result3.text);
        if (typeof json3.texto === 'string' && json3.texto.length > 0) ok('respuesta con razonamiento OK');
        else fail('respuesta razonamiento', 'texto vacío o inválido');

    } catch (e) {
        fail('generateContent razonamiento', e.message);
    }

    // ═══════════════════════════════════════════════════════════
    // TEST 4: generateContent con imagen (inlineData)
    // ═══════════════════════════════════════════════════════════
    console.log('\n── TEST 4: Multimodal (texto + imagen) ──');
    try {
        const result4 = await ai.models.generateContent({
            model: MODEL,
            contents: [
                { text: 'Describe brevemente qué ves en esta imagen. Responde en JSON.' },
                { inlineData: { data: IMG_1PX, mimeType: 'image/png' } }
            ],
            config: {
                ...generationConfig,
                systemInstruction,
            },
        });

        if (result4.text && result4.text.length > 0) ok('respuesta multimodal recibida');
        else fail('multimodal', 'respuesta vacía');
    } catch (e) {
        fail('generateContent multimodal', e.message);
    }

    // ═══════════════════════════════════════════════════════════
    // TEST 5: usageMetadata
    // ═══════════════════════════════════════════════════════════
    console.log('\n── TEST 5: usageMetadata ──');
    try {
        const meta = result2.usageMetadata;
        console.log('\n=== USAGE METADATA ===');
        console.log(JSON.stringify(meta, null, 2));
        console.log('=== FIN USAGE ===\n');

        if (meta && typeof meta.promptTokenCount === 'number' && meta.promptTokenCount > 0) {
            ok('promptTokenCount presente y > 0');
        } else {
            fail('promptTokenCount', JSON.stringify(meta));
        }

        if (meta && typeof meta.candidatesTokenCount === 'number' && meta.candidatesTokenCount > 0) {
            ok('candidatesTokenCount presente y > 0');
        } else {
            fail('candidatesTokenCount', JSON.stringify(meta));
        }
    } catch (e) {
        fail('usageMetadata', e.message);
    }

    // ═══════════════════════════════════════════════════════════
    // RESULTADO FINAL
    // ═══════════════════════════════════════════════════════════
    console.log('\n══════════════════════════════════════');
    console.log(`Resultado: ${passed} pasaron, ${failed} fallaron`);
    if (failed === 0) {
        console.log('✅ TODOS LOS TESTS PASARON');
    } else {
        console.log('❌ HAY TESTS FALLIDOS');
    }
    console.log('══════════════════════════════════════\n');
    process.exit(failed > 0 ? 1 : 0);
}

main().catch(e => {
    console.error('Error fatal:', e.message);
    process.exit(1);
});

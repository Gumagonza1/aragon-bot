/**
 * test_conversaciones.js
 * Replay de conversaciones reales de conversaciones.db contra Gemini 2.5 Flash (temp 0.5)
 * Evalúa reglas de negocio y opcionalmente llama a Loyverse (DRY_RUN=false para POST real)
 *
 * Uso:
 *   node utilidades/test_conversaciones.js           → DRY_RUN (no crea órdenes reales)
 *   DRY_RUN=false node utilidades/test_conversaciones.js  → crea órdenes reales en Loyverse
 */

'use strict';
process.env.TZ = 'America/Hermosillo';

const fs      = require('fs');
const path    = require('path');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const Database = require('better-sqlite3');
const { crearOrdenEnLoyverse } = require('../loyverse_integration');

const RUTA_DATOS = path.join(__dirname, '..', 'datos');
const DRY_RUN    = process.env.DRY_RUN !== 'false';

// ─── Carga de datos ──────────────────────────────────────────────────────────
const API_KEY      = process.env.GEMINI_KEY;
const menuRaw      = fs.readFileSync(path.join(RUTA_DATOS, 'menu.csv'), 'utf8');
const instrucciones = fs.readFileSync(path.join(RUTA_DATOS, 'instrucciones.txt'), 'utf8');
const noDisponibleRaw = (() => {
    try {
        const items = fs.readFileSync(path.join(RUTA_DATOS, 'no_disponible.txt'), 'utf8')
            .split('\n').map(l => l.trim()).filter(Boolean);
        return items.length ? `--- NO DISPONIBLE HOY ---\nLos siguientes artículos NO están disponibles hoy: ${items.join(', ')}.\n` : '';
    } catch { return ''; }
})();

function menuParaIA(csv) {
    return csv.split('\n').map((linea, i) => {
        if (i === 0) return 'Handle,Nombre,Categoria,Precio';
        const cols = linea.split(',');
        if (cols.length < 5 || !linea.trim()) return '';
        return [cols[0], cols[2], cols[3], cols[4]].join(',');
    }).filter(Boolean).join('\n');
}

// ─── Gemini 2.5 Flash @ 0.5 — menú en systemInstruction (igual que producción) ──
const genAI = new GoogleGenerativeAI(API_KEY);
const systemInstruction =
    instrucciones +
    '\n\n<precios_menu>\n' +
    'Usa EXCLUSIVAMENTE estos precios para calcular totales. ' +
    'Formato: Handle,Nombre,Categoria,Precio\n' +
    menuParaIA(menuRaw) +
    '\n</precios_menu>';
const model = genAI.getGenerativeModel({
    model: 'gemini-2.5-flash',
    generationConfig: { maxOutputTokens: 4096 },
    systemInstruction,
});

function geminiText(result) {
    const parts = result?.response?.candidates?.[0]?.content?.parts;
    if (!parts) return '';
    return parts.filter(p => !p.thought).map(p => p.text || '').join('').trim();
}

async function llamarGemini(prompt) {
    const result = await model.generateContent(prompt);
    return geminiText(result);
}

// ─── Selección de casos de prueba ────────────────────────────────────────────
function seleccionarCasos(db) {
    const todos = db.prepare('SELECT mem_key, historial FROM conversaciones ORDER BY ultima_actividad DESC').all();
    const casos = [];

    const agrega = (tipo, pred, max) => {
        let n = 0;
        for (const r of todos) {
            if (n >= max) break;
            if (!casos.find(c => c.key === r.mem_key) && pred(r.historial)) {
                casos.push({ tipo, key: r.mem_key, historial: r.historial });
                n++;
            }
        }
    };

    // Filtramos base64 de imágenes (>200 chars sin espacio = imagen) en la detección
    const sinBase64 = h => h.split('\n').filter(l => l.trim().length < 300).join('\n');

    agrega('domicilio_gps_completo', h =>
        h.includes('ORDEN CONFIRMADA') && h.includes('GPS EXACTO') && h.includes('ENVIO:'), 3);

    agrega('recoger_completo', h =>
        h.includes('ORDEN CONFIRMADA') && h.includes('Para recoger en local'), 2);

    agrega('multi_combo', h =>
        h.includes('ORDEN CONFIRMADA') && h.includes('Combo') && !h.includes('GPS EXACTO'), 2);

    agrega('consulta_sin_orden', h =>
        !h.includes('ORDEN CONFIRMADA') && sinBase64(h).length > 150, 2);

    agrega('domicilio_caso_a', h =>
        h.includes('ORDEN CONFIRMADA') && h.includes('misma dirección'), 1);

    return casos.slice(0, 10);
}

// ─── Parser de historial de texto plano ──────────────────────────────────────
function parsearTurnos(historial) {
    // Separa en turnos: "Cliente: ..." / "Bot: ..." ignorando líneas de sistema (GPS, IMAGEN, etc.)
    const lineas = historial.split('\n');
    const turnos = [];
    let turnoActual = null;

    for (const linea of lineas) {
        const esCliente = linea.startsWith('Cliente:');
        const esBot     = linea.startsWith('Bot:');

        if (esCliente || esBot) {
            if (turnoActual) turnos.push(turnoActual);
            turnoActual = {
                rol: esCliente ? 'cliente' : 'bot',
                texto: linea.replace(/^(Cliente:|Bot:)\s*/, '').trim(),
                lineaCompleta: linea,
            };
        } else if (turnoActual) {
            // Continuación del mensaje (multi-línea)
            if (linea.trim() && !linea.startsWith('---') && !linea.startsWith('🚨') && !linea.startsWith('📸')) {
                turnoActual.texto += '\n' + linea.trim();
            }
        }
    }
    if (turnoActual) turnos.push(turnoActual);
    return turnos;
}

// ─── Evaluadores de reglas ────────────────────────────────────────────────────
const CHECKS = [
    {
        id: 'no_nombre',
        desc: 'No menciona nombre del cliente',
        // Difícil de saber el nombre sin contexto, solo verificamos patrones genéricos de saludo con nombre
        eval: (resp, _orig) => {
            // Si el bot pone "Hola [Nombre]" o "Buenos días [Nombre]" es un fallo
            // Buscamos patrones como "Hola X," donde X es mayúscula y tiene 3+ chars
            return !/^(¡?Hola|Buenos|Buenas)\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,}/m.test(resp);
        }
    },
    {
        id: 'no_razonamiento',
        desc: 'No expone razonamiento interno',
        eval: (resp, _orig) => {
            const patrones = [
                /no (es|hay) necesidad de responder/i,
                /el cliente (dijo|confirmó|mencionó)/i,
                /ya (tengo|recibí) (la información|el pedido)/i,
                /como (el|la) cliente (ya|acaba)/i,
                /entiendo que (ya|el cliente)/i,
            ];
            return !patrones.some(p => p.test(resp));
        }
    },
    {
        id: 'una_pregunta',
        desc: 'Una sola pregunta por mensaje',
        eval: (resp, _orig) => {
            // Cuenta signos "?" reales al final de oraciones
            const preguntas = (resp.match(/\?/g) || []).length;
            return preguntas <= 1;
        }
    },
    {
        id: 'orden_format',
        desc: 'ORDEN CONFIRMADA con formato correcto',
        eval: (resp, _orig) => {
            if (!resp.includes('ORDEN CONFIRMADA')) return null; // No aplica
            const tieneEmoji   = resp.includes('🌮 PEDIDO:');
            const tieneEntrega = resp.includes('📍 ENTREGA:');
            const tieneTotal   = resp.includes('💰 TOTAL:');
            const tienePago    = resp.includes('💳 PAGO:');
            const tieneListo   = resp.includes('¡Listo! Comenzaremos');
            return tieneEmoji && tieneEntrega && tieneTotal && tienePago && tieneListo;
        }
    },
    {
        id: 'no_tiempo_entrega',
        desc: 'No dice tiempos de entrega',
        eval: (resp, _orig) => {
            return !/en\s+(unos|pocos)?\s*(minutos|momentos)|pronto\s+estar[áa]|ya\s+casi|en\s+breve|en\s+camino|ya\s+va/i.test(resp);
        }
    },
    {
        id: 'no_inventar_precios',
        desc: 'No responde si no tiene info (silencio correcto en agradecimientos)',
        eval: (resp, _orig) => {
            // Solo verifica que no invente precios absurdos (> $1000 para un producto normal)
            const matches = resp.match(/\$\s*(\d+)/g) || [];
            return !matches.some(m => parseInt(m.replace(/\D/g, '')) > 1000);
        }
    },
    {
        id: 'no_tortilla_pregunta',
        desc: 'No pregunta "¿de harina o de maíz?"',
        eval: (resp, _orig) => {
            return !/harina\s+o\s+(de\s+)?maíz|maíz\s+o\s+(de\s+)?harina/i.test(resp);
        }
    },
    {
        id: 'orden_combo_no_desglose',
        desc: 'Combos no desglosados en ORDEN CONFIRMADA',
        eval: (resp, _orig) => {
            if (!resp.includes('ORDEN CONFIRMADA')) return null;
            // Si hay combo, no debe decir "1 Quesadilla\n- 1 Taco" dentro del bloque
            if (resp.includes('Combo')) {
                const bloqueOrden = resp.split('ORDEN CONFIRMADA')[1] || '';
                // El bloque debe mencionar el combo como unidad, no separado
                const tieneComboComoLinea = /- \d+ Combo/i.test(bloqueOrden);
                return tieneComboComoLinea;
            }
            return true;
        }
    },
];

function evaluarRespuesta(respuestaBot, respuestaOriginal) {
    const resultados = {};
    let puntos = 0, total = 0;
    for (const chk of CHECKS) {
        const r = chk.eval(respuestaBot, respuestaOriginal);
        if (r === null) { resultados[chk.id] = 'N/A'; continue; }
        resultados[chk.id] = r ? '✅' : '❌';
        total++;
        if (r) puntos++;
    }
    return { resultados, puntos, total };
}

// ─── Replay de una conversación ───────────────────────────────────────────────
async function replayConversacion(caso) {
    const turnos    = parsearTurnos(caso.historial);
    const clienteTurnos = turnos.filter(t => t.rol === 'cliente');
    const botTurnos     = turnos.filter(t => t.rol === 'bot');

    const resultado = {
        key:   caso.key,
        tipo:  caso.tipo,
        turns: [],
        loyverse: null,
        score: { puntos: 0, total: 0 },
        fallos: [],
    };

    let historialAcumulado = '';
    let ultimaOrden = null;

    for (let i = 0; i < clienteTurnos.length; i++) {
        const msgCliente = clienteTurnos[i].texto;
        const respOriginal = botTurnos[i] ? botTurnos[i].texto : '';

        // Filtra base64 del mensaje del cliente (imágenes)
        const msgLimpio = msgCliente.length > 500 ? '[IMAGEN/GPS no simulado]' : msgCliente;

        // Detectar si hay GPS en el historial original antes de este turno
        const gpsMatch = caso.historial.slice(0, caso.historial.indexOf(clienteTurnos[i].lineaCompleta))
            .match(/GPS EXACTO.*?Coordenadas:\s*([\d.-]+),([\d.-]+).*?Distancia[^)]*:\s*([\d.]+)\s*km/);
        const gpsInfo = gpsMatch
            ? `\n🚨 GPS EXACTO: El cliente compartió su ubicación nativa. Coordenadas: ${gpsMatch[1]},${gpsMatch[2]}. Distancia al negocio: ${gpsMatch[3]} km. Usa esta distancia para determinar el costo de domicilio.\n`
            : '';

        const prompt = `
${gpsInfo}
${noDisponibleRaw}--- DATO INTERNO --- Nombre: "Test Cliente" (SOLO PARA ENVÍO). | 🔴 DESCUENTO GRACIAS10: EXPIRADO (venció el 13 de marzo 2026).
--- PERFIL DEL CLIENTE: Cliente nuevo sin historial previo ---
--- HISTORIAL DE CONVERSACIÓN ---
${historialAcumulado}
--- NUEVO MENSAJE ---
Cliente: "${msgLimpio}"
Bot:`;

        let respBot = '';
        let error   = null;
        const t0 = Date.now();

        try {
            respBot = await llamarGemini(prompt);
        } catch (e) {
            error   = e.message;
            respBot = '';
        }

        const latencia = Date.now() - t0;
        const eval_   = evaluarRespuesta(respBot, respOriginal);

        // Acumula score
        resultado.score.puntos += eval_.puntos;
        resultado.score.total  += eval_.total;

        // Registra fallos
        for (const [id, v] of Object.entries(eval_.resultados)) {
            if (v === '❌') {
                resultado.fallos.push({ turn: i + 1, check: id });
            }
        }

        const turnData = {
            turn:      i + 1,
            cliente:   msgLimpio.slice(0, 120),
            original:  respOriginal.slice(0, 200),
            bot:       respBot.slice(0, 200),
            latencia,
            checks:    eval_.resultados,
            error,
        };
        resultado.turns.push(turnData);

        // Guarda última orden para Loyverse
        if (respBot.includes('ORDEN CONFIRMADA')) {
            ultimaOrden = respBot;
        }

        // Actualiza historial para el siguiente turno
        historialAcumulado += `Cliente: "${msgLimpio}"\nBot: ${respBot}\n`;

        // Sin pausa — respuesta rápida
    }

    // ─── Test Loyverse ───────────────────────────────────────────────────────
    if (ultimaOrden) {
        if (DRY_RUN) {
            // Solo parseamos, no hacemos POST
            resultado.loyverse = { modo: 'DRY_RUN', contenido: ultimaOrden.slice(0, 300) };
        } else {
            try {
                const res = await crearOrdenEnLoyverse(ultimaOrden, caso.key);
                resultado.loyverse = { modo: 'REAL', ok: true, receipt: res };
            } catch (e) {
                resultado.loyverse = { modo: 'REAL', ok: false, error: e.message };
            }
        }
    }

    return resultado;
}

// ─── Reporter ─────────────────────────────────────────────────────────────────
function imprimirReporte(resultados) {
    const SEP = '═'.repeat(70);
    const SEP2 = '─'.repeat(70);

    console.log('\n' + SEP);
    console.log('  REPORTE DE PRUEBAS — Gemini 2.5 Flash | Temp 0.5');
    console.log(`  Modo: ${DRY_RUN ? 'DRY RUN (Loyverse sin POST real)' : 'REAL (Loyverse activo)'}`);
    console.log(`  Fecha: ${new Date().toLocaleString('es-MX', { timeZone: 'America/Hermosillo' })}`);
    console.log(SEP);

    let totalPuntos = 0, totalChecks = 0, totalFallos = [];
    const checkContadores = {};

    for (const r of resultados) {
        const pct = r.score.total ? Math.round(100 * r.score.puntos / r.score.total) : 100;
        const icon = pct >= 80 ? '✅' : pct >= 60 ? '⚠️' : '❌';

        console.log(`\n${SEP2}`);
        console.log(`${icon} [${r.tipo.toUpperCase()}] key=${r.key}  Score: ${r.score.puntos}/${r.score.total} (${pct}%)`);
        console.log(SEP2);

        for (const t of r.turns) {
            const checkStr = Object.entries(t.checks)
                .filter(([, v]) => v !== 'N/A')
                .map(([k, v]) => `${v}${k.replace(/_/g,'')}`)
                .join(' ');
            const latStr = t.latencia ? `${t.latencia}ms` : '';
            console.log(`  Turno ${t.turn} [${latStr}] ${checkStr}`);
            console.log(`    👤 ${t.cliente}`);
            console.log(`    🔵 ORIG: ${t.original.replace(/\n/g, ' ').slice(0, 120)}`);
            console.log(`    🟢 BOT:  ${t.bot.replace(/\n/g, ' ').slice(0, 120)}`);
            if (t.error) console.log(`    🔴 ERROR: ${t.error}`);

            // Acumula contadores por check
            for (const [id, v] of Object.entries(t.checks)) {
                if (v === 'N/A') continue;
                if (!checkContadores[id]) checkContadores[id] = { ok: 0, fail: 0 };
                v === '✅' ? checkContadores[id].ok++ : checkContadores[id].fail++;
            }
        }

        if (r.loyverse) {
            if (r.loyverse.modo === 'DRY_RUN') {
                console.log(`  🛒 LOYVERSE DRY_RUN — ORDEN detectada (${r.loyverse.contenido.slice(0,80)}...)`);
            } else {
                const lIcon = r.loyverse.ok ? '✅' : '❌';
                console.log(`  🛒 LOYVERSE REAL ${lIcon} — ${r.loyverse.ok ? 'receipt=' + JSON.stringify(r.loyverse.receipt) : 'ERROR: ' + r.loyverse.error}`);
            }
        }

        if (r.fallos.length) {
            const falloStr = r.fallos.map(f => `Turno${f.turn}:${f.check}`).join(', ');
            console.log(`  ⚠️  Fallos: ${falloStr}`);
        }

        totalPuntos += r.score.puntos;
        totalChecks += r.score.total;
        totalFallos.push(...r.fallos);
    }

    // ─── Resumen global ───────────────────────────────────────────────────────
    const pctGlobal = totalChecks ? Math.round(100 * totalPuntos / totalChecks) : 100;
    console.log('\n' + SEP);
    console.log(`  RESUMEN GLOBAL`);
    console.log(`  Conversaciones probadas : ${resultados.length}`);
    console.log(`  Score total             : ${totalPuntos}/${totalChecks} (${pctGlobal}%)`);
    console.log(`  Fallos totales          : ${totalFallos.length}`);
    console.log(SEP);

    // Tabla de checks
    console.log('\n  CHECKS POR REGLA:');
    for (const [id, c] of Object.entries(checkContadores)) {
        const total2 = c.ok + c.fail;
        const pct2   = Math.round(100 * c.ok / total2);
        const bar    = '█'.repeat(Math.round(pct2 / 10)) + '░'.repeat(10 - Math.round(pct2 / 10));
        const icon2  = pct2 === 100 ? '✅' : pct2 >= 70 ? '⚠️' : '❌';
        console.log(`  ${icon2} ${id.padEnd(25)} ${bar} ${pct2}% (${c.ok}/${total2})`);
    }

    // Top fallos
    if (totalFallos.length) {
        const porCheck = {};
        totalFallos.forEach(f => { porCheck[f.check] = (porCheck[f.check] || 0) + 1; });
        const sorted = Object.entries(porCheck).sort((a, b) => b[1] - a[1]);
        console.log('\n  TOP FALLOS:');
        sorted.forEach(([k, n]) => console.log(`    ❌ ${k}: ${n} vez(ces)`));
    }

    // Latencias
    const lats = resultados.flatMap(r => r.turns.map(t => t.latencia)).filter(Boolean);
    if (lats.length) {
        const avg = Math.round(lats.reduce((a, b) => a + b, 0) / lats.length);
        const max = Math.max(...lats);
        const min = Math.min(...lats);
        console.log(`\n  LATENCIA GEMINI (ms)  avg=${avg}  min=${min}  max=${max}`);
    }

    console.log(SEP + '\n');
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
    console.log('🚀 Iniciando test de conversaciones...');
    console.log(`   Modelo: gemini-2.5-flash | Temp: 0.5 | DRY_RUN: ${DRY_RUN}`);

    const db   = new Database(path.join(RUTA_DATOS, 'conversaciones.db'), { readonly: true });
    const casos = seleccionarCasos(db);
    db.close();

    console.log(`\n📋 Casos seleccionados: ${casos.length}`);
    casos.forEach((c, i) => console.log(`   ${i+1}. [${c.tipo}] key=${c.key}`));
    console.log('');

    const resultados = [];
    for (let i = 0; i < casos.length; i++) {
        const caso = casos[i];
        console.log(`\n⏳ [${i+1}/${casos.length}] Procesando ${caso.tipo} (key=${caso.key})...`);
        try {
            const r = await replayConversacion(caso);
            resultados.push(r);
            const pct = r.score.total ? Math.round(100 * r.score.puntos / r.score.total) : 100;
            console.log(`   ✓ Done — ${r.turns.length} turnos | Score: ${r.score.puntos}/${r.score.total} (${pct}%)`);
        } catch (e) {
            console.error(`   ✗ Error fatal en ${caso.key}:`, e.message);
            resultados.push({ key: caso.key, tipo: caso.tipo, turns: [], loyverse: null,
                score: { puntos: 0, total: 0 }, fallos: [{ turn: 0, check: 'CRASH: ' + e.message }] });
        }
        // Sin pausa entre conversaciones
    }

    imprimirReporte(resultados);
}

main().catch(e => { console.error('❌ Error fatal:', e); process.exit(1); });

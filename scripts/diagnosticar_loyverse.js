// 🔍 DIAGNOSTICAR POR QUÉ LOYVERSE IGNORA dining_option Y pos_device_id
// Uso: node diagnosticar_loyverse.js

const https = require('https');
const fs = require('fs');
const path = require('path');

let TOKEN = '';
try {
    TOKEN = fs.readFileSync(path.join(__dirname, 'datos', 'loyverse_token.txt'), 'utf8').trim();
} catch (e) {
    console.error('❌ No se encontró datos/loyverse_token.txt');
    process.exit(1);
}

function loyverseGet(endpoint) {
    return new Promise((resolve, reject) => {
        const options = {
            hostname: 'api.loyverse.com',
            path: endpoint,
            method: 'GET',
            headers: {
                'Authorization': `Bearer ${TOKEN}`,
                'Content-Type': 'application/json'
            }
        };
        const req = https.request(options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                if (res.statusCode >= 200 && res.statusCode < 300) {
                    resolve(JSON.parse(data));
                } else {
                    reject(new Error(`Error ${res.statusCode}: ${data}`));
                }
            });
        });
        req.on('error', reject);
        req.end();
    });
}

async function main() {
    console.log('🔍 DIAGNÓSTICO DE LOYVERSE\n');

    // 1. TIENDAS
    console.log('══════════════════════════════════════');
    console.log('🏪 TIENDAS');
    console.log('══════════════════════════════════════');
    try {
        const stores = await loyverseGet('/v1.0/stores');
        for (const s of (stores.stores || [])) {
            console.log(`  Nombre: ${s.name}`);
            console.log(`  ID:     ${s.id}`);
            console.log('──────────────────────────────────────');
        }
    } catch (e) { console.error('  Error:', e.message); }

    // 2. PDV (POS DEVICES)
    console.log('\n══════════════════════════════════════');
    console.log('📱 POS DEVICES (PDVs)');
    console.log('══════════════════════════════════════');
    try {
        const pos = await loyverseGet('/v1.0/pos_devices');
        for (const d of (pos.pos_devices || [])) {
            console.log(`  Nombre:   ${d.name}`);
            console.log(`  ID:       ${d.id}`);
            console.log(`  Tienda:   ${d.store_id}`);
            console.log(`  Estado:   ${d.status || '(no reportado)'}`);
            // Mostrar TODOS los campos del dispositivo
            console.log(`  TODOS LOS CAMPOS:`);
            console.log(`  ${JSON.stringify(d, null, 4)}`);
            console.log('──────────────────────────────────────');
        }
    } catch (e) { console.error('  Error:', e.message); }

    // 3. DINING OPTIONS
    console.log('\n══════════════════════════════════════');
    console.log('🍽️  DINING OPTIONS');
    console.log('══════════════════════════════════════');
    try {
        const dining = await loyverseGet('/v1.0/dining_options');
        const opciones = dining.dining_options || [];
        if (opciones.length === 0) {
            console.log('  ⚠️ NO hay dining options configuradas.');
            console.log('  💡 Necesitas crearlas en Loyverse Back Office:');
            console.log('     Configuración → Opciones de comedor');
        } else {
            for (const d of opciones) {
                console.log(`  Nombre: ${d.name}`);
                console.log(`  ID:     ${d.id}`);
                console.log(`  TODOS LOS CAMPOS:`);
                console.log(`  ${JSON.stringify(d, null, 4)}`);
                console.log('──────────────────────────────────────');
            }
        }
        console.log(`\n  📋 Total: ${opciones.length} dining option(s)`);
    } catch (e) {
        console.error('  Error:', e.message);
        console.log('  💡 Si dice 404, tu plan de Loyverse puede no soportar dining options via API');
    }

    // 4. ÚLTIMO RECIBO (para comparar formato)
    console.log('\n══════════════════════════════════════');
    console.log('🧾 ÚLTIMO RECIBO (referencia)');
    console.log('══════════════════════════════════════');
    try {
        const recibos = await loyverseGet('/v1.0/receipts?limit=1');
        const ultimo = (recibos.receipts || [])[0];
        if (ultimo) {
            console.log(`  Ticket:         #${ultimo.receipt_number}`);
            console.log(`  pos_device_id:  ${ultimo.pos_device_id}`);
            console.log(`  dining_option:  ${ultimo.dining_option}`);
            console.log(`  store_id:       ${ultimo.store_id}`);
            console.log(`  note:           ${ultimo.note}`);
            console.log(`  order:          ${ultimo.order}`);
            console.log(`  source:         ${ultimo.source}`);
        }
    } catch (e) { console.error('  Error:', e.message); }

    console.log('\n✅ Diagnóstico completo. Copia el resultado y compártelo.');
}

main();

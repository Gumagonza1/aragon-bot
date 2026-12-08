// Sincroniza precios desde Loyverse API → datos/menu.csv
// Uso: node scripts/sincronizar_precios.js

const https = require('https');
const fs = require('fs');
const path = require('path');

const TOKEN = fs.readFileSync(path.join(__dirname, '../datos/loyverse_token.txt'), 'utf8').trim();
const STORE_ID = fs.readFileSync(path.join(__dirname, '../datos/loyverse_store_id.txt'), 'utf8').trim();
const MENU_CSV = path.join(__dirname, '../datos/menu.csv');

function loyverseGet(endpoint) {
    return new Promise((resolve, reject) => {
        const options = {
            hostname: 'api.loyverse.com',
            path: endpoint,
            method: 'GET',
            headers: { 'Authorization': `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }
        };
        const req = https.request(options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try { resolve(JSON.parse(data)); }
                catch (e) { reject(new Error('JSON inválido: ' + data.substring(0, 200))); }
            });
        });
        req.on('error', reject);
        req.end();
    });
}

async function fetchAllItems() {
    let items = [];
    let cursor = null;
    do {
        const url = cursor ? `/v1.0/items?limit=250&cursor=${cursor}` : '/v1.0/items?limit=250';
        const resp = await loyverseGet(url);
        if (resp.errors) throw new Error(JSON.stringify(resp.errors));
        items = items.concat(resp.items || []);
        cursor = resp.cursor || null;
    } while (cursor);
    return items;
}

async function main() {
    console.log('🔄 Obteniendo items de Loyverse...');
    const items = await fetchAllItems();
    console.log(`✅ ${items.length} items obtenidos`);

    // Mapa: item_id -> precio (primera variante)
    const preciosPorId = {};
    for (const item of items) {
        if (!item.variants || item.variants.length === 0) continue;
        const variante = item.variants[0];
        const storeEntry = (variante.stores || []).find(s => s.store_id === STORE_ID);
        const precio = storeEntry?.price ?? variante.default_price ?? 0;
        preciosPorId[item.id] = precio;
    }

    const csvRaw = fs.readFileSync(MENU_CSV, 'utf8');
    const lineas = csvRaw.split('\n');
    const header = lineas[0];
    const partes_header = header.split(',');

    const idxPrecio = partes_header.findIndex(h => h.trim().toLowerCase().startsWith('precio'));
    const idxItemId = partes_header.findIndex((h, i) => i > 0 && h.trim().toUpperCase() === 'ITEM_ID');

    if (idxPrecio === -1 || idxItemId === -1) {
        console.error('❌ No se encontraron columnas Precio o ITEM_ID en el CSV');
        process.exit(1);
    }
    console.log(`📋 Columna Precio: [${idxPrecio}] | ITEM_ID: [${idxItemId}]`);

    let actualizados = 0;
    let sinCambio = 0;
    let noEncontrados = 0;

    const nuevasLineas = lineas.map((linea, idx) => {
        if (idx === 0 || !linea.trim()) return linea;
        const partes = linea.split(',');
        const itemId = partes[idxItemId]?.trim();
        if (!itemId || !preciosPorId.hasOwnProperty(itemId)) {
            noEncontrados++;
            return linea;
        }
        const precioActual = parseFloat(partes[idxPrecio]?.trim()) || 0;
        const precioNuevo = preciosPorId[itemId];
        if (precioActual === precioNuevo) {
            sinCambio++;
            return linea;
        }
        console.log(`  💰 ${partes[2]?.trim()}: $${precioActual} → $${precioNuevo}`);
        partes[idxPrecio] = precioNuevo;
        actualizados++;
        return partes.join(',');
    });

    // Backup antes de sobreescribir
    fs.writeFileSync(MENU_CSV + '.bak', csvRaw, 'utf8');
    fs.writeFileSync(MENU_CSV, nuevasLineas.join('\n'), 'utf8');

    console.log('\n📊 Resultado:');
    console.log(`  ✅ Actualizados: ${actualizados}`);
    console.log(`  — Sin cambio:   ${sinCambio}`);
    console.log(`  ⚠️  No encontrados en Loyverse: ${noEncontrados}`);
    console.log('\n✅ datos/menu.csv actualizado (backup en menu.csv.bak)');
}

main().catch(err => {
    console.error('❌ Error:', err.message);
    process.exit(1);
});

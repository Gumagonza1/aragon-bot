// 📱 LISTAR TODOS LOS PDV (POS DEVICES) DE TU CUENTA LOYVERSE
// Uso: node obtener_pos_devices.js
// Requiere: datos/loyverse_token.txt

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
    console.log('📱 Consultando PDVs de Loyverse...\n');

    try {
        const resultado = await loyverseGet('/v1.0/pos_devices');
        const dispositivos = resultado.pos_devices || [];

        if (dispositivos.length === 0) {
            console.log('⚠️  No se encontraron PDVs en tu cuenta.');
            return;
        }

        console.log(`✅ Se encontraron ${dispositivos.length} PDV(s):\n`);
        console.log('══════════════════════════════════════════════════════');

        dispositivos.forEach((d, i) => {
            console.log(`  📱 PDV #${i + 1}`);
            console.log(`     Nombre:    ${d.name || '(sin nombre)'}`);
            console.log(`     ID:        ${d.id}`);
            console.log(`     Tienda:    ${d.store_id || '(sin tienda)'}`);
            console.log('──────────────────────────────────────────────────────');
        });

        console.log('\n💡 Copia el ID del PDV que quieras usar y guárdalo en:');
        console.log('   datos/loyverse_pos_device_id.txt');
        console.log('\n   Ejemplo:');
        console.log(`   ${dispositivos[0].id}`);

    } catch (error) {
        console.error('❌ Error:', error.message);
    }
}

main();

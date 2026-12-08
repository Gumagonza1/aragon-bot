// 🔍 BUSCAR CLIENTES "DOMICILIO" Y "RECOGER" EN LOYVERSE
// Uso: node obtener_clientes_tipo.js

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
    console.log('🔍 Buscando clientes DOMICILIO y RECOGER...\n');

    try {
        // Loyverse API: buscar por nombre
        const resDom = await loyverseGet('/v1.0/customers?q=DOMICILIO&limit=5');
        const resRec = await loyverseGet('/v1.0/customers?q=RECOGER&limit=5');

        const clientes = [
            ...(resDom.customers || []),
            ...(resRec.customers || [])
        ];

        if (clientes.length === 0) {
            console.log('⚠️ No se encontraron clientes con esos nombres.');
            console.log('   Asegúrate de haberlos creado en Loyverse.');
            return;
        }

        console.log('══════════════════════════════════════');
        for (const c of clientes) {
            console.log(`  👤 Nombre: ${c.name}`);
            console.log(`  🆔 ID:     ${c.id}`);
            console.log(`  📧 Email:  ${c.email || '(sin email)'}`);
            console.log('──────────────────────────────────────');
        }

        // Buscar los IDs exactos
        const domicilio = clientes.find(c => c.name.toUpperCase().includes('DOMICILIO'));
        const recoger = clientes.find(c => c.name.toUpperCase().includes('RECOGER'));

        console.log('\n💡 RESULTADO PARA TU CONFIGURACIÓN:\n');

        if (domicilio) {
            console.log(`  ✅ DOMICILIO → ${domicilio.id}`);
        } else {
            console.log('  ❌ No se encontró cliente DOMICILIO');
        }

        if (recoger) {
            console.log(`  ✅ RECOGER  → ${recoger.id}`);
        } else {
            console.log('  ❌ No se encontró cliente RECOGER');
        }

        if (domicilio && recoger) {
            // Guardar config automáticamente
            const config = {
                domicilio: domicilio.id,
                recoger: recoger.id
            };
            const rutaConfig = path.join(__dirname, 'datos', 'loyverse_clientes_tipo.json');
            fs.writeFileSync(rutaConfig, JSON.stringify(config, null, 2));
            console.log(`\n✅ Guardado en: datos/loyverse_clientes_tipo.json`);
            console.log(JSON.stringify(config, null, 2));
        }

    } catch (error) {
        console.error('❌ Error:', error.message);
    }
}

main();

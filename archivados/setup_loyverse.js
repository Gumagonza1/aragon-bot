const https = require('https');
const fs = require('fs');

// 🔑 Token de Loyverse desde variable de entorno o archivo local
const API_TOKEN = process.env.LOYVERSE_TOKEN
    || (() => { try { return require('fs').readFileSync('./datos/loyverse_token.txt', 'utf8').trim(); } catch(e) { return ''; } })();

if (!API_TOKEN) {
    console.error('❌ No se encontró LOYVERSE_TOKEN (env) ni datos/loyverse_token.txt');
    process.exit(1);
}

console.log('🏪 Obteniendo información de tu tienda...\n');

function loyverseRequest(endpoint) {
    return new Promise((resolve, reject) => {
        const options = {
            hostname: 'api.loyverse.com',
            path: endpoint,
            method: 'GET',
            headers: {
                'Authorization': `Bearer ${API_TOKEN}`
            }
        };

        https.get(options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                if (res.statusCode === 200) {
                    resolve(JSON.parse(data));
                } else {
                    reject(new Error(`Error ${res.statusCode}: ${data}`));
                }
            });
        }).on('error', reject);
    });
}

async function main() {
    try {
        // Obtener todas las tiendas
        const response = await loyverseRequest('/v1.0/stores');
        const stores = response.stores;
        
        console.log(`📊 Se encontraron ${stores.length} tienda(s):\n`);
        
        stores.forEach((store, index) => {
            console.log(`${index + 1}. ${store.name}`);
            console.log(`   ID: ${store.id}`);
            console.log(`   Dirección: ${store.address || 'No especificada'}`);
            console.log('');
        });
        
        // Guardar el ID de la primera tienda
        if (stores.length > 0) {
            const storeId = stores[0].id;
            fs.writeFileSync('./datos/loyverse_store_id.txt', storeId, 'utf8');
            console.log(`✅ Store ID guardado: ${storeId}`);
            console.log(`   Archivo: datos/loyverse_store_id.txt`);
            
            if (stores.length > 1) {
                console.log('\n⚠️  Tienes múltiples tiendas. Se guardó la primera.');
                console.log('   Si quieres usar otra, edita datos/loyverse_store_id.txt');
            }
        }
        
        // Guardar el token también
        fs.writeFileSync('./datos/loyverse_token.txt', API_TOKEN, 'utf8');
        console.log('\n✅ Token guardado en: datos/loyverse_token.txt');
        
        console.log('\n🎯 SIGUIENTE PASO:');
        console.log('Ejecuta: node obtener_ids_loyverse.js');
        
    } catch (error) {
        console.error('❌ ERROR:', error.message);
        
        if (error.message.includes('401')) {
            console.error('\n⚠️  El token de Loyverse es inválido o expiró.');
        }
    }
}

main();

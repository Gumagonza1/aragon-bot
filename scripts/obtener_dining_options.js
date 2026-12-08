// Ejecuta: node obtener_dining_options.js
// Te mostrará los IDs reales de tus opciones de comedor en Loyverse

const fs   = require('fs');
const path = require('path');
const https = require('https');

const token = fs.readFileSync(path.join('loyverse_token.txt'), 'utf8').trim();

const options = {
    hostname: 'api.loyverse.com',
    path: '/v1.0/dining_options',
    method: 'GET',
    headers: { 'Authorization': `Bearer ${token}` }
};

const req = https.request(options, res => {
    let data = '';
    res.on('data', chunk => data += chunk);
    res.on('end', () => {
        const json = JSON.parse(data);
        console.log('\n══════════════════════════════════');
        console.log('   OPCIONES DE COMEDOR - LOYVERSE');
        console.log('══════════════════════════════════');
        if (!json.dining_options || json.dining_options.length === 0) {
            console.log('⚠️  No hay dining options configuradas en tu cuenta.');
            console.log('    Ve a Loyverse Back Office → Configuración → Opciones de comedor');
            console.log('    y crea dos: DOMICILIO y RECOGER');
        } else {
            json.dining_options.forEach(d => {
                console.log(`\n  Nombre: ${d.name}`);
                console.log(`  ID:     ${d.id}`);
            });
            console.log('\n══════════════════════════════════');
            console.log('📋 Copia los IDs y agrégalos a:');
            console.log('   datos/loyverse_config.json');
            console.log('   Como: "dining_domicilio": "UUID-aqui"');
            console.log('          "dining_recoger":   "UUID-aqui"');
        }
        console.log('══════════════════════════════════\n');
    });
});
req.on('error', e => console.error('❌ Error:', e.message));
req.end();

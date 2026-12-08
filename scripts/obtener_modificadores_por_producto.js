// 🔍 OBTENER MODIFICADORES ASIGNADOS A CADA PRODUCTO EN LOYVERSE
// Uso: node obtener_modificadores_por_producto.js
// Genera: datos/loyverse_item_modifiers.json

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
    console.log('🔍 Descargando productos con sus modificadores...\n');

    try {
        // 1. Obtener TODOS los items (paginado)
        let todosItems = [];
        let cursor = null;
        let pagina = 1;

        do {
            const url = cursor 
                ? `/v1.0/items?limit=250&cursor=${cursor}` 
                : '/v1.0/items?limit=250';
            console.log(`  📄 Página ${pagina}...`);
            const resultado = await loyverseGet(url);
            const items = resultado.items || [];
            todosItems = todosItems.concat(items);
            cursor = resultado.cursor || null;
            pagina++;
        } while (cursor);

        console.log(`\n✅ ${todosItems.length} productos encontrados\n`);

        // 2. Obtener TODOS los modificadores para tener los nombres
        console.log('🔍 Descargando grupos de modificadores...');
        let todosModifiers = [];
        let cursorMod = null;

        do {
            const url = cursorMod 
                ? `/v1.0/modifiers?limit=250&cursor=${cursorMod}` 
                : '/v1.0/modifiers?limit=250';
            const resultado = await loyverseGet(url);
            const mods = resultado.modifiers || [];
            todosModifiers = todosModifiers.concat(mods);
            cursorMod = resultado.cursor || null;
        } while (cursorMod);

        console.log(`✅ ${todosModifiers.length} grupos de modificadores encontrados\n`);

        // 3. Crear mapa de modifier_id → nombre y opciones
        const modMap = {};
        for (const m of todosModifiers) {
            modMap[m.id] = {
                name: m.name,
                options: (m.options || []).map(o => ({ id: o.id, name: o.name }))
            };
        }

        // 4. Construir el mapa: item_id → modifier_ids válidos
        const itemModifiers = {};
        let conModifiers = 0;
        let sinModifiers = 0;

        console.log('══════════════════════════════════════════════');
        for (const item of todosItems) {
            const modIds = item.modifier_ids || [];
            
            if (modIds.length > 0) {
                conModifiers++;
                itemModifiers[item.id] = {
                    nombre: item.item_name,
                    modifier_ids: modIds,
                    modifiers_detalle: modIds.map(mid => {
                        const info = modMap[mid];
                        return info ? { id: mid, nombre: info.name, opciones: info.options.map(o => o.name) } : { id: mid, nombre: '(desconocido)' };
                    })
                };

                console.log(`  📦 ${item.item_name}`);
                for (const mid of modIds) {
                    const info = modMap[mid];
                    if (info) {
                        console.log(`     🎛️  ${info.name}: ${info.options.map(o => o.name).join(', ')}`);
                    } else {
                        console.log(`     ⚠️  ${mid} (no encontrado)`);
                    }
                }
                console.log('──────────────────────────────────────────────');
            } else {
                sinModifiers++;
            }
        }

        console.log(`\n📊 Resumen: ${conModifiers} con modificadores | ${sinModifiers} sin modificadores`);

        // 5. Guardar archivo
        const rutaSalida = path.join(__dirname, 'datos', 'loyverse_item_modifiers.json');
        fs.writeFileSync(rutaSalida, JSON.stringify(itemModifiers, null, 2));
        console.log(`\n✅ Guardado en: datos/loyverse_item_modifiers.json`);
        console.log(`   ${Object.keys(itemModifiers).length} productos con modificadores mapeados`);

    } catch (error) {
        console.error('❌ Error:', error.message);
    }
}

main();

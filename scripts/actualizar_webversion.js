// Actualiza automáticamente el webVersion de WhatsApp Web fijado en src/bot/index.js
// a la última versión disponible en el repositorio curado wppconnect-team/wa-version.
//
// Motivo: WhatsApp Web actualiza su frontend constantemente y deja atrás a whatsapp-web.js.
// Fijamos una webVersion concreta (webVersionCache remoto) para estabilidad; cada tanto
// hay que subirla a una versión más nueva que WhatsApp aún acepte.
//
// Uso:
//   node scripts/actualizar_webversion.js            → actualiza src/bot/index.js
//   node scripts/actualizar_webversion.js --dry-run  → solo muestra qué haría, sin escribir
//
// Después de actualizar hay que reconstruir el contenedor para que surta efecto:
//   docker compose up -d --build bot

const https = require('https');
const fs = require('fs');
const path = require('path');

const RUTA_INDEX = path.join(__dirname, '..', 'src', 'bot', 'index.js');
const API_URL = 'https://api.github.com/repos/wppconnect-team/wa-version/contents/html?per_page=1000';
const DRY_RUN = process.argv.includes('--dry-run');

function httpGetJson(url) {
    return new Promise((resolve, reject) => {
        const req = https.get(url, { headers: { 'User-Agent': 'tacos-aragon-bot-webversion-updater' } }, (res) => {
            if (res.statusCode !== 200) {
                res.resume();
                return reject(new Error(`HTTP ${res.statusCode} al consultar ${url}`));
            }
            let data = '';
            res.on('data', (c) => (data += c));
            res.on('end', () => {
                try { resolve(JSON.parse(data)); }
                catch (e) { reject(new Error('Respuesta JSON inválida de GitHub')); }
            });
        });
        req.on('error', reject);
        req.setTimeout(20000, () => req.destroy(new Error('Timeout consultando GitHub')));
    });
}

// Compara versiones "2.<a>.<b>[-alpha]" numéricamente (mayor = más nueva)
function comparar(v1, v2) {
    const n = (v) => (v.match(/^2\.(\d+)\.(\d+)/) || []).slice(1).map(Number);
    const [a1, b1] = n(v1);
    const [a2, b2] = n(v2);
    if (a1 !== a2) return a1 - a2;
    return b1 - b2;
}

(async () => {
    try {
        console.log('🔎 Consultando versiones disponibles de WhatsApp Web...');
        const archivos = await httpGetJson(API_URL);
        if (!Array.isArray(archivos)) throw new Error('GitHub no devolvió un listado de archivos');

        const versiones = archivos
            .map((f) => f.name)
            .filter((nombre) => /^2\.\d+\.\d+.*\.html$/.test(nombre))
            .map((nombre) => nombre.replace(/\.html$/, ''));

        if (versiones.length === 0) throw new Error('No se encontraron versiones .html en el remoto');

        const ultima = versiones.sort(comparar).pop();
        console.log(`✅ Última versión disponible: ${ultima}`);

        const contenido = fs.readFileSync(RUTA_INDEX, 'utf8');
        const regexWebVersion = /(webVersion:\s*['"])([^'"]+)(['"])/;
        const actual = contenido.match(regexWebVersion);

        if (!actual) throw new Error(`No se encontró la línea "webVersion: '...'" en ${RUTA_INDEX}`);
        const versionActual = actual[2];

        if (versionActual === ultima) {
            console.log(`👍 Ya está en la última versión (${versionActual}). Nada que hacer.`);
            return;
        }

        console.log(`📌 webVersion actual: ${versionActual}`);
        console.log(`🆕 webVersion nueva:  ${ultima}`);

        if (DRY_RUN) {
            console.log('🧪 --dry-run: no se escribió ningún cambio.');
            return;
        }

        const nuevoContenido = contenido.replace(regexWebVersion, `$1${ultima}$3`);
        fs.writeFileSync(RUTA_INDEX, nuevoContenido);
        console.log(`💾 Actualizado ${path.relative(path.join(__dirname, '..'), RUTA_INDEX)}`);
        console.log('♻️  Recuerda reconstruir el contenedor: docker compose up -d --build bot');
    } catch (err) {
        console.error(`❌ Error: ${err.message}`);
        process.exit(1);
    }
})();

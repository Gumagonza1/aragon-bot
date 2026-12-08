#!/usr/bin/env node
// 📦 CATÁLOGO DE WHATSAPP — leer y escribir el catálogo real del negocio.
//
// La Graph API NO sirve para esto: el catálogo es de tipo SMB y Meta responde
// "(#10) This operation can not be performed on SMB business type" en todas las
// versiones. La única vía es la sesión que ya tiene el bot: Chrome corre con
// --remote-debugging-port=0, así que se entra por el protocolo de DevTools y se
// llama a los módulos internos de WhatsApp Web. No hace falta reiniciar nada.
//
// Se ejecuta DENTRO del contenedor (el puerto es 127.0.0.1 del contenedor).
// Desde el anfitrión, usar scripts/catalogo.sh.

const fs = require('fs');
const path = require('path');
const { planear, expandir } = require('./proteinas');
const { planearAgenda, agendaDe } = require('./agenda');
const { huellaDe, cambiosEntre } = require('./huella_catalogo');
const respaldoCategorias = require('./categorias_respaldo');
const { conectar } = require('./catalogo_conexion');
const { LEER, LEER_CATEGORIAS, fijar, renombrarEn, bajarImagen } = require('./catalogo_pagina');
const { sincronizarPrecios } = require('./catalogo_precios');

const RUTA_DATOS = '/app/datos';
const RUTA_NO_DISPONIBLE = path.join(RUTA_DATOS, 'no_disponible.txt');
// Registro de lo que ocultó esta herramienta. Sin él, sincronizar destaparía lo
// que Antonio oculta a mano por otros motivos (ver proteinas.js).
const RUTA_ESTADO = path.join(RUTA_DATOS, 'catalogo_ocultos.json');
// Carta para la página web: el JSON y las fotos bajadas del CDN de WhatsApp.
const RUTA_MENU = path.join(RUTA_DATOS, 'menu');
// Las últimas categorías que WhatsApp sí entregó (ver categorias_respaldo.js).
// Fuera de menu/ para que no viaje a la página con la carta.
const RUTA_CATEGORIAS = path.join(RUTA_DATOS, 'catalogo_categorias.json');

// ── Estado y lista de no disponibles ─────────────────────────────────────────

function leerEstado() {
    try {
        return new Set(JSON.parse(fs.readFileSync(RUTA_ESTADO, 'utf8')).ocultos || []);
    } catch (e) {
        return new Set();
    }
}

function guardarEstado(ids) {
    const contenido = { ocultos: [...ids], actualizado: new Date().toISOString() };
    fs.writeFileSync(RUTA_ESTADO, JSON.stringify(contenido, null, 2) + '\n');
}

function leerNoDisponibles() {
    try {
        return fs.readFileSync(RUTA_NO_DISPONIBLE, 'utf8')
            .split('\n').map((l) => l.trim()).filter(Boolean);
    } catch (e) {
        return [];
    }
}

// Con qué se avisa al vigía de que hay algo que republicar. No es 1: ese lo
// devuelve cualquier error, y confundirlos haría que un WhatsApp caído se
// viera como "cambió el menú" y disparara una exportación que va a fallar.
const HAY_CAMBIOS = 10;

/** La carta que está publicada ahora mismo, o null si todavía no hay. */
function leerCartaPublicada() {
    try {
        return JSON.parse(fs.readFileSync(path.join(RUTA_MENU, 'carta.json'), 'utf8'));
    } catch (e) {
        return null;
    }
}

/** Las categorías tal como las da WhatsApp, o null si la consulta falla. */
async function leerCategorias(sesion) {
    try {
        return await sesion.evaluar(LEER_CATEGORIAS);
    } catch (e) {
        console.error(`  ⚠️  WhatsApp no dio las categorías: ${e.message}`);
        return null;
    }
}

/**
 * Las categorías con las que se compara y se publica. Si WhatsApp falla, las
 * últimas buenas: una consulta fallida no puede desacomodar la carta.
 *
 * Con `sinPreguntar` se usan las guardadas sin consultar (el vigía lo pide en
 * los minutos en que no le toca preguntar). Si no hay guardadas, se pregunta.
 */
async function categoriasDelCatalogo(sesion, { sinPreguntar = false } = {}) {
    if (sinPreguntar) {
        const guardadas = respaldoCategorias.guardadas(RUTA_CATEGORIAS);
        if (guardadas) return guardadas;
    }
    const leidas = await leerCategorias(sesion);
    const { categorias, origen } = respaldoCategorias.elegir(
        leidas, respaldoCategorias.leerRespaldo(RUTA_CATEGORIAS),
    );
    if (origen === 'whatsapp') {
        try {
            respaldoCategorias.guardarRespaldo(RUTA_CATEGORIAS, categorias);
        } catch (e) {
            console.error(`  ⚠️  no se guardó el respaldo de categorías: ${e.message}`);
        }
    } else if (origen === 'respaldo') {
        console.error(`  ↩️  se usan las últimas categorías buenas (${categorias.length})`);
    }
    return categorias;
}

// ── Comandos ─────────────────────────────────────────────────────────────────

function pintar(productos) {
    for (const p of productos) {
        const marca = p.oculto ? 'OCULTO ' : '       ';
        console.log(`  ${marca} ${String(p.id).padStart(18)}  $${String(p.precio).padStart(4)}  ${p.nombre}`);
    }
}

function describirPlan(plan, terminos) {
    console.log(`no_disponible.txt: ${terminos.length ? terminos.join(', ') : '(vacío)'}\n`);
    if (plan.ocultar.length) {
        console.log(`OCULTAR (${plan.ocultar.length}):`);
        for (const x of plan.ocultar) console.log(`  - ${x.producto.nombre}   ← ${x.porque.join(', ')}`);
    }
    if (plan.mostrar.length) {
        console.log(`\nMOSTRAR de nuevo (${plan.mostrar.length}):`);
        for (const p of plan.mostrar) console.log(`  - ${p.nombre}`);
    }
    if (plan.yaCorrectos.length) console.log(`\nYa estaban ocultos: ${plan.yaCorrectos.length}`);
    if (plan.sinCoincidencia.length) {
        console.log(`\n⚠️  Sin producto en el catálogo: ${plan.sinCoincidencia.join(', ')}`);
        console.log('   (el bot igual los menciona como agotados; solo no hay nada que ocultar)');
    }
    if (!plan.ocultar.length && !plan.mostrar.length) console.log('\nNada que cambiar.');
}

async function main() {
    const [comando, ...args] = process.argv.slice(2);
    const simular = args.includes('--simular');
    const sesion = await conectar();

    try {
        const { catalogId, productos } = await sesion.evaluar(LEER);

        if (!comando || comando === 'listar') {
            console.log(`catálogo ${catalogId} — ${productos.length} productos\n`);
            pintar(productos);
            return;
        }

        if (comando === 'plan' || comando === 'sincronizar') {
            const terminos = leerNoDisponibles();
            const estado = leerEstado();
            const plan = planear(terminos, productos, estado);
            describirPlan(plan, terminos);

            if (comando === 'plan' || simular) return;

            for (const x of plan.ocultar) {
                await sesion.evaluar(fijar(x.producto.id, true));
                estado.add(x.producto.id);
                console.log(`  ✅ oculto: ${x.producto.nombre}`);
            }
            for (const p of plan.mostrar) {
                await sesion.evaluar(fijar(p.id, false));
                estado.delete(p.id);
                console.log(`  ✅ visible: ${p.nombre}`);
            }
            guardarEstado(estado);
            return;
        }

        if (comando === 'ocultar' || comando === 'mostrar') {
            const oculto = comando === 'ocultar';
            const busqueda = args.filter((a) => !a.startsWith('--')).join(' ').toLowerCase();
            if (!busqueda) throw new Error(`uso: ${comando} <id | parte del nombre>`);
            // Un id es exacto; cualquier otra cosa pasa por la misma regla que
            // sincronizar, para que "oculta la asada" no se lleve las salchichas
            // asadas ni deje fuera los taquitos de asadita.
            const porId = productos.filter((p) => String(p.id) === busqueda);
            const objetivo = porId.length ? porId : expandir(busqueda, productos);
            if (!objetivo.length) throw new Error(`ningún producto coincide con "${busqueda}"`);

            const estado = leerEstado();
            for (const p of objetivo) {
                if (p.oculto === oculto) { console.log(`  = sin cambio: ${p.nombre}`); continue; }
                if (simular) { console.log(`  (simulado) ${comando}: ${p.nombre}`); continue; }
                await sesion.evaluar(fijar(p.id, oculto));
                oculto ? estado.add(p.id) : estado.delete(p.id);
                console.log(`  ✅ ${oculto ? 'oculto' : 'visible'}: ${p.nombre}`);
            }
            if (!simular) guardarEstado(estado);
            return;
        }

        if (comando === 'exportar') {
            fs.mkdirSync(RUTA_MENU, { recursive: true });
            const forzar = args.includes('--forzar');
            const visibles = productos.filter((p) => !p.oculto);
            let bajadas = 0, reusadas = 0, fallidas = 0;

            // Con qué foto se exportó cada producto la última vez. El archivo
            // se llama por el id del PRODUCTO, así que cambiarle la foto en
            // WhatsApp no cambia el nombre del archivo: sin comparar el hash,
            // el archivo viejo se reusaba para siempre y la web se quedaba con
            // la foto anterior sin que nada avisara.
            const hashesPrevios = new Map();
            for (const p of (leerCartaPublicada() || {}).productos || []) {
                if (p.imagen && p.imagenHash) hashesPrevios.set(String(p.id), p.imagenHash);
            }

            const carta = [];
            for (const p of productos) {
                let archivo = null;
                if (p.imagen) {
                    const nombreArchivo = `${p.id}.jpg`;
                    const destino = path.join(RUTA_MENU, nombreArchivo);
                    const mismaFoto = p.imagenHash
                        && hashesPrevios.get(String(p.id)) === p.imagenHash;
                    if (!forzar && mismaFoto && fs.existsSync(destino)) {
                        archivo = nombreArchivo;
                        reusadas++;
                    } else {
                        try {
                            const img = await sesion.evaluar(bajarImagen(p.imagen));
                            fs.writeFileSync(destino, Buffer.from(img.base64, 'base64'));
                            archivo = nombreArchivo;
                            bajadas++;
                        } catch (e) {
                            console.log(`  ⚠️  sin foto: ${p.nombre} (${e.message})`);
                            fallidas++;
                        }
                    }
                }
                carta.push({
                    id: p.id, nombre: p.nombre, descripcion: p.descripcion || '',
                    precio: p.precio, precioLista: p.precioLista || null,
                    moneda: p.moneda, oculto: p.oculto, imagen: archivo,
                    imagenHash: p.imagenHash || null,
                });
            }

            const categorias = await categoriasDelCatalogo(sesion);

            const salida = {
                catalogo: catalogId,
                actualizado: new Date().toISOString(),
                total: carta.length,
                visibles: visibles.length,
                categorias,
                productos: carta,
            };
            fs.writeFileSync(path.join(RUTA_MENU, 'carta.json'), JSON.stringify(salida, null, 2) + '\n');
            console.log(`carta.json: ${carta.length} productos (${visibles.length} visibles), ${categorias.length} categorías`);
            console.log(`fotos: ${bajadas} bajadas, ${reusadas} ya estaban, ${fallidas} sin foto`);
            console.log(`en ${RUTA_MENU}`);
            return;
        }

        if (comando === 'agenda') {
            // La agenda no lleva registro propio: el nombre del producto y la
            // fecha ya dicen todo. Solo consulta el de existencias para no
            // destapar algo agotado aunque hoy sea su día.
            const agotados = leerEstado();
            const plan = planearAgenda(productos, new Date(), agotados);
            const dia = plan.momento.toLocaleDateString('es-MX', {
                weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Hermosillo',
            });
            console.log(`Hoy es ${dia} (GMT-7)\n`);

            const conAgenda = productos.filter((p) => agendaDe(p.nombre));
            for (const p of conAgenda) {
                const toca = !plan.ocultar.some((x) => x.producto.id === p.id)
                    && (p.oculto ? plan.mostrar.some((x) => x.producto.id === p.id) : true);
                console.log(`  ${toca ? 'se vende hoy' : 'no es su día '}  ${p.nombre}`);
            }

            if (!plan.ocultar.length && !plan.mostrar.length) {
                console.log('\nTodo está como debe.');
                return;
            }
            console.log('');
            for (const x of plan.ocultar) {
                if (simular) { console.log(`  (simulado) ocultar: ${x.producto.nombre}`); continue; }
                await sesion.evaluar(fijar(x.producto.id, true));
                console.log(`  ✅ oculto: ${x.producto.nombre}`);
            }
            for (const x of plan.mostrar) {
                if (simular) { console.log(`  (simulado) mostrar: ${x.producto.nombre}`); continue; }
                await sesion.evaluar(fijar(x.producto.id, false));
                console.log(`  ✅ visible: ${x.producto.nombre}`);
            }
            return;
        }

        if (comando === 'renombrar') {
            const [busqueda, ...resto] = args.filter((a) => !a.startsWith('--'));
            const nombreNuevo = resto.join(' ');
            if (!busqueda || !nombreNuevo) {
                throw new Error('uso: renombrar <id | nombre actual> "<nombre nuevo>"');
            }
            const porId = productos.filter((p) => String(p.id) === busqueda);
            const objetivo = porId.length
                ? porId
                : productos.filter((p) => p.nombre.toLowerCase().includes(busqueda.toLowerCase()));
            if (objetivo.length === 0) throw new Error(`ningún producto coincide con "${busqueda}"`);
            if (objetivo.length > 1) {
                throw new Error(
                    `"${busqueda}" coincide con ${objetivo.length} productos; usa el id:\n` +
                    objetivo.map((p) => `  ${p.id}  ${p.nombre}`).join('\n'),
                );
            }
            if (simular) {
                console.log(`  (simulado) "${objetivo[0].nombre}" → "${nombreNuevo}"`);
                return;
            }
            const r = await sesion.evaluar(renombrarEn(objetivo[0].id, nombreNuevo));
            console.log(`  ✅ "${r.antes}" → "${r.ahora}"`);
            return;
        }

        if (comando === 'precios') {
            // Iguala los precios del catálogo a los de Loyverse (ver
            // catalogo_precios.js). Sale con HAY_CAMBIOS si cambió alguno.
            process.exitCode = await sincronizarPrecios(sesion, productos, { simular });
            return;
        }

        if (comando === 'huella') {
            // Resumen de TODO lo que la página enseña del catálogo. Si esto no
            // cambia, no hay nada que republicar; si cambia, algo se movió en
            // WhatsApp: una foto, un precio, un nombre, un producto nuevo, uno
            // borrado, uno escondido o el orden de las categorías.
            //
            // Se imprime la huella y, con --detalle, qué cambió respecto a lo
            // último publicado, que es lo que sirve para el registro.
            console.log(huellaDe(productos, await categoriasDelCatalogo(sesion)));
            if (args.includes('--detalle')) {
                const publicada = leerCartaPublicada();
                const cambios = publicada ? cambiosEntre(publicada.productos || [], productos) : null;
                if (!cambios) console.log('  no hay carta publicada todavía');
                else for (const linea of (cambios.length ? cambios : ['sin cambios'])) console.log(`  ${linea}`);
            }
            return;
        }

        if (comando === 'revisar') {
            // ¿Hay algo que republicar? Se compara contra la carta que YA está
            // publicada, no contra un archivo de estado aparte: si alguien
            // borra la carta o la exporta a mano, esto se entera solo. Un
            // archivo de estado se desincroniza y nadie se da cuenta hasta que
            // la página lleva días enseñando un precio viejo.
            const categorias = await categoriasDelCatalogo(sesion, {
                sinPreguntar: args.includes('--categorias-guardadas'),
            });
            const ahora = huellaDe(productos, categorias);
            const publicada = leerCartaPublicada();

            if (!publicada) {
                console.log('no hay carta publicada todavía');
                process.exitCode = HAY_CAMBIOS;
                return;
            }

            if (huellaDe(publicada.productos || [], publicada.categorias || []) === ahora) {
                console.log('sin cambios');
                return;
            }

            const cambios = cambiosEntre(publicada.productos || [], productos);
            // La huella puede moverse sin que cambiosEntre() diga nada: pasa
            // cuando lo que cambió fue el orden o el nombre de una categoría.
            console.log(cambios.length ? cambios.join('\n') : 'cambió el acomodo de las categorías');
            process.exitCode = HAY_CAMBIOS;
            return;
        }

        throw new Error(`comando desconocido: ${comando}`);
    } finally {
        sesion.cerrar();
    }
}

main().catch((e) => { console.error(`❌ ${e.message}`); process.exit(1); });

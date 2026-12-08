// 📊 REPORTE MENSUAL DE CLIENTES — Tacos Aragón
// Genera un archivo XLSX con análisis de clientes del mes anterior y lo envía al admin.
// Se llama desde index.js el día 1 de cada mes.

'use strict';

const https = require('https');
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');

const RUTA_DATOS = path.join(__dirname, '../..', 'datos');
const RUTA_CLIENTES = path.join(RUTA_DATOS, 'clientes');

// ─── Token de Loyverse ───────────────────────────────────────────────────────
function getLoyverseToken() {
    try {
        return process.env.LOYVERSE_TOKEN
            || fs.readFileSync(path.join(RUTA_DATOS, 'loyverse_token.txt'), 'utf8').trim();
    } catch (e) {
        throw new Error('No se encontró el token de Loyverse');
    }
}

// ─── Helper: petición GET a Loyverse con paginación ──────────────────────────
function loyverseGet(endpoint, token) {
    return new Promise((resolve, reject) => {
        const options = {
            hostname: 'api.loyverse.com',
            path: endpoint,
            method: 'GET',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            }
        };
        const req = https.request(options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                if (res.statusCode >= 200 && res.statusCode < 300) {
                    resolve(data ? JSON.parse(data) : {});
                } else {
                    reject(new Error(`Loyverse ${res.statusCode}: ${data}`));
                }
            });
        });
        req.on('error', reject);
        req.end();
    });
}

// ─── Obtener TODOS los recibos de un rango de fechas (con paginación) ────────
async function obtenerRecibos(fechaMin, fechaMax, token) {
    const recibos = [];
    let cursor = null;

    do {
        let url = `/v1.0/receipts?created_at_min=${fechaMin}&created_at_max=${fechaMax}&limit=250`;
        if (cursor) url += `&cursor=${cursor}`;

        const resp = await loyverseGet(url, token);
        const items = resp.receipts || [];
        recibos.push(...items);
        cursor = resp.cursor || null;
    } while (cursor);

    return recibos;
}

// ─── Obtener info de cliente por ID (nombre, email, phone) ───────────────────
const _cacheClientes = {};
async function obtenerCliente(customerId, token) {
    if (!customerId) return null;
    if (_cacheClientes[customerId]) return _cacheClientes[customerId];
    try {
        const resp = await loyverseGet(`/v1.0/customers/${customerId}`, token);
        _cacheClientes[customerId] = resp;
        return resp;
    } catch (e) {
        return null;
    }
}

// ─── Analizar recibos y construir resumen por cliente ────────────────────────
async function analizarClientes(recibos, token, mesAnteriorStart) {
    const porCliente = {}; // customerId → { nombre, phone, totalCompras, totalMonto, ultimaCompra }

    for (const r of recibos) {
        const cid = r.customer_id || '__desconocido__';
        const monto = parseFloat(r.total_money || 0);
        const fecha = new Date(r.receipt_date || r.created_at);

        if (!porCliente[cid]) {
            porCliente[cid] = {
                customerId: cid,
                nombre: '(Sin nombre)',
                phone: '',
                totalCompras: 0,
                totalMonto: 0,
                ultimaCompra: fecha
            };

            if (cid !== '__desconocido__') {
                const info = await obtenerCliente(cid, token);
                if (info) {
                    const nombre = [info.name, info.surname].filter(Boolean).join(' ') || info.email || '(Sin nombre)';
                    porCliente[cid].nombre = nombre;
                    porCliente[cid].phone = info.phone_number || '';
                }
            }
        }

        porCliente[cid].totalCompras += 1;
        porCliente[cid].totalMonto += monto;
        if (fecha > porCliente[cid].ultimaCompra) {
            porCliente[cid].ultimaCompra = fecha;
        }
    }

    // Calcular ticket promedio
    const lista = Object.values(porCliente).map(c => ({
        ...c,
        ticketPromedio: c.totalCompras > 0 ? c.totalMonto / c.totalCompras : 0,
        ultimaCompraStr: c.ultimaCompra.toLocaleDateString('es-MX')
    }));

    return lista;
}

// ─── Detectar clientes "perdidos" (sin compra en 45+ días) ───────────────────
// Para esto necesitamos buscar sus últimas compras en un rango más amplio
async function detectarClientesPerdidos(token, diasInactividad = 45) {
    const hoy = new Date();
    const limite = new Date(hoy);
    limite.setDate(limite.getDate() - diasInactividad);

    // Buscar recibos de los últimos 6 meses para tener historial
    const hace6Meses = new Date(hoy);
    hace6Meses.setMonth(hace6Meses.getMonth() - 6);

    const recibos6m = await obtenerRecibos(
        hace6Meses.toISOString(),
        hoy.toISOString(),
        token
    );

    // Última compra por cliente
    const ultimaCompra = {};
    for (const r of recibos6m) {
        const cid = r.customer_id;
        if (!cid) continue;
        const fecha = new Date(r.receipt_date || r.created_at);
        if (!ultimaCompra[cid] || fecha > ultimaCompra[cid]) {
            ultimaCompra[cid] = fecha;
        }
    }

    // Los que su última compra fue antes del límite
    const perdidos = [];
    for (const [cid, fecha] of Object.entries(ultimaCompra)) {
        if (fecha < limite) {
            perdidos.push({ customerId: cid, ultimaCompra: fecha });
        }
    }

    return perdidos;
}

// ─── Generar archivo XLSX ─────────────────────────────────────────────────────
function generarXLSX(datos, rutaSalida) {
    const {
        mesNombre,
        anio,
        masActivos,
        ticketAlto,
        ticketBajo,
        nuevosClientes,
        clientesPerdidos,
        totalVentas,
        totalRecibos
    } = datos;

    const wb = XLSX.utils.book_new();

    // ── Hoja 1: Resumen general ──
    const resumenData = [
        ['REPORTE MENSUAL — TACOS ARAGÓN'],
        [`Período: ${mesNombre} ${anio}`],
        [`Generado: ${new Date().toLocaleDateString('es-MX')}`],
        [],
        ['Total de ventas del mes', `$${totalVentas.toFixed(2)}`],
        ['Total de órdenes del mes', totalRecibos],
        ['Clientes nuevos este mes', nuevosClientes.length],
        ['Clientes perdidos (+45 días sin compra)', clientesPerdidos.length]
    ];
    const wsResumen = XLSX.utils.aoa_to_sheet(resumenData);
    wsResumen['!cols'] = [{ wch: 38 }, { wch: 18 }];
    XLSX.utils.book_append_sheet(wb, wsResumen, 'Resumen');

    // ── Hoja 2: Clientes más activos ──
    const activosHeader = ['#', 'Nombre', 'Teléfono', 'Compras en el mes', 'Total gastado', 'Ticket promedio'];
    const activosRows = masActivos.map((c, i) => [
        i + 1,
        c.nombre,
        c.phone,
        c.totalCompras,
        `$${c.totalMonto.toFixed(2)}`,
        `$${c.ticketPromedio.toFixed(2)}`
    ]);
    const wsActivos = XLSX.utils.aoa_to_sheet([activosHeader, ...activosRows]);
    wsActivos['!cols'] = [{ wch: 4 }, { wch: 28 }, { wch: 16 }, { wch: 18 }, { wch: 16 }, { wch: 16 }];
    XLSX.utils.book_append_sheet(wb, wsActivos, 'Mas Activos');

    // ── Hoja 3: Ticket promedio más alto ──
    const altoHeader = ['#', 'Nombre', 'Teléfono', 'Compras', 'Total gastado', 'Ticket promedio'];
    const altoRows = ticketAlto.map((c, i) => [
        i + 1,
        c.nombre,
        c.phone,
        c.totalCompras,
        `$${c.totalMonto.toFixed(2)}`,
        `$${c.ticketPromedio.toFixed(2)}`
    ]);
    const wsAlto = XLSX.utils.aoa_to_sheet([altoHeader, ...altoRows]);
    wsAlto['!cols'] = [{ wch: 4 }, { wch: 28 }, { wch: 16 }, { wch: 12 }, { wch: 16 }, { wch: 16 }];
    XLSX.utils.book_append_sheet(wb, wsAlto, 'Ticket Alto');

    // ── Hoja 4: Ticket promedio más bajo ──
    const bajoHeader = ['#', 'Nombre', 'Teléfono', 'Compras', 'Total gastado', 'Ticket promedio'];
    const bajoRows = ticketBajo.map((c, i) => [
        i + 1,
        c.nombre,
        c.phone,
        c.totalCompras,
        `$${c.totalMonto.toFixed(2)}`,
        `$${c.ticketPromedio.toFixed(2)}`
    ]);
    const wsBajo = XLSX.utils.aoa_to_sheet([bajoHeader, ...bajoRows]);
    wsBajo['!cols'] = [{ wch: 4 }, { wch: 28 }, { wch: 16 }, { wch: 12 }, { wch: 16 }, { wch: 16 }];
    XLSX.utils.book_append_sheet(wb, wsBajo, 'Ticket Bajo');

    // ── Hoja 5: Clientes nuevos ──
    const nuevosHeader = ['#', 'Nombre', 'Teléfono', 'Primera compra', 'Total gastado'];
    const nuevosRows = nuevosClientes.map((c, i) => [
        i + 1,
        c.nombre,
        c.phone,
        c.ultimaCompraStr,
        `$${c.totalMonto.toFixed(2)}`
    ]);
    const wsNuevos = XLSX.utils.aoa_to_sheet([nuevosHeader, ...nuevosRows]);
    wsNuevos['!cols'] = [{ wch: 4 }, { wch: 28 }, { wch: 16 }, { wch: 16 }, { wch: 16 }];
    XLSX.utils.book_append_sheet(wb, wsNuevos, 'Clientes Nuevos');

    // ── Hoja 6: Clientes perdidos ──
    const perdidosHeader = ['#', 'Nombre', 'Teléfono', 'Última compra', 'Días sin comprar'];
    const hoy = new Date();
    const perdidosRows = clientesPerdidos.map((c, i) => {
        const dias = Math.floor((hoy - new Date(c.ultimaCompra)) / 86400000);
        return [
            i + 1,
            c.nombre || '(Sin nombre)',
            c.phone || '',
            new Date(c.ultimaCompra).toLocaleDateString('es-MX'),
            dias
        ];
    });
    const wsPerdidos = XLSX.utils.aoa_to_sheet([perdidosHeader, ...perdidosRows]);
    wsPerdidos['!cols'] = [{ wch: 4 }, { wch: 28 }, { wch: 16 }, { wch: 16 }, { wch: 18 }];
    XLSX.utils.book_append_sheet(wb, wsPerdidos, 'Clientes Perdidos');

    XLSX.writeFile(wb, rutaSalida);
    return rutaSalida;
}

// ─── Función principal exportada ─────────────────────────────────────────────
async function generarReporteMensual() {
    const token = getLoyverseToken();

    // Calcular rango del mes anterior
    const hoy = new Date();
    const anio = hoy.getMonth() === 0 ? hoy.getFullYear() - 1 : hoy.getFullYear();
    const mesAnterior = hoy.getMonth() === 0 ? 11 : hoy.getMonth() - 1; // 0=Ene

    const inicio = new Date(anio, mesAnterior, 1, 0, 0, 0);
    const fin = new Date(anio, mesAnterior + 1, 1, 0, 0, 0); // primer día del mes actual

    const MESES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio',
                   'Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
    const mesNombre = MESES[mesAnterior];

    console.log(`📊 Generando reporte de ${mesNombre} ${anio}...`);

    // Obtener recibos del mes anterior
    const recibos = await obtenerRecibos(inicio.toISOString(), fin.toISOString(), token);
    console.log(`  📋 ${recibos.length} recibos encontrados`);

    if (recibos.length === 0) {
        console.log('  ⚠️ Sin ventas en el período — no se genera reporte');
        return null;
    }

    // Totales generales
    const totalVentas = recibos.reduce((s, r) => s + parseFloat(r.total_money || 0), 0);
    const totalRecibos = recibos.length;

    // Analizar clientes del mes
    const clientes = await analizarClientes(recibos, token, inicio);
    console.log(`  👥 ${clientes.length} clientes distintos`);

    // Clientes más activos (top 15 por número de compras)
    const masActivos = [...clientes]
        .sort((a, b) => b.totalCompras - a.totalCompras)
        .slice(0, 15);

    // Ticket promedio más alto (mínimo 2 compras, top 10)
    const ticketAlto = [...clientes]
        .filter(c => c.totalCompras >= 2)
        .sort((a, b) => b.ticketPromedio - a.ticketPromedio)
        .slice(0, 10);

    // Ticket promedio más bajo (mínimo 2 compras, top 10)
    const ticketBajo = [...clientes]
        .filter(c => c.totalCompras >= 2)
        .sort((a, b) => a.ticketPromedio - b.ticketPromedio)
        .slice(0, 10);

    // Clientes nuevos: sólo tienen compras en este mes (no aparecen en los 6 meses previos)
    // Obtener recibos de los 6 meses anteriores al mes anterior
    const hace6Meses = new Date(inicio);
    hace6Meses.setMonth(hace6Meses.getMonth() - 6);
    const recibosAntiguos = await obtenerRecibos(hace6Meses.toISOString(), inicio.toISOString(), token);
    const idsAntiguos = new Set(recibosAntiguos.map(r => r.customer_id).filter(Boolean));

    const nuevosClientes = clientes.filter(c => c.customerId !== '__desconocido__' && !idsAntiguos.has(c.customerId));
    console.log(`  🆕 ${nuevosClientes.length} clientes nuevos`);

    // Clientes perdidos (sin compra en 45+ días)
    const perdidosRaw = await detectarClientesPerdidos(token, 45);
    // Enriquecer con nombres
    const clientesPerdidos = [];
    for (const p of perdidosRaw) {
        const info = await obtenerCliente(p.customerId, token);
        clientesPerdidos.push({
            ...p,
            nombre: info ? ([info.name, info.surname].filter(Boolean).join(' ') || info.email || '(Sin nombre)') : '(Sin nombre)',
            phone: info ? (info.phone_number || '') : ''
        });
    }
    clientesPerdidos.sort((a, b) => new Date(a.ultimaCompra) - new Date(b.ultimaCompra));
    console.log(`  😶 ${clientesPerdidos.length} clientes sin compras en 45+ días`);

    // Generar XLSX
    const nombreArchivo = `reporte_${mesNombre.toLowerCase()}_${anio}.xlsx`;
    const rutaSalida = path.join(RUTA_DATOS, nombreArchivo);

    generarXLSX({
        mesNombre,
        anio,
        masActivos,
        ticketAlto,
        ticketBajo,
        nuevosClientes,
        clientesPerdidos,
        totalVentas,
        totalRecibos
    }, rutaSalida);

    console.log(`  ✅ Reporte guardado: ${rutaSalida}`);
    return { rutaSalida, nombreArchivo, mesNombre, anio, totalVentas, totalRecibos };
}

module.exports = { generarReporteMensual, generarXLSX };

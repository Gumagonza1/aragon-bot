'use strict';

// El Excel del reporte mensual de clientes (src/utilidades/reporte_mensual.js).
//
// Se escribió al cambiar xlsx 0.18.5 de npm (prototype pollution y ReDoS sin
// arreglo ahí) por la 0.20.3 del CDN oficial de SheetJS: arma el libro con
// generarXLSX, lo vuelve a leer con la misma librería y revisa hojas y celdas.
// Tiene que pasar igual con las dos versiones.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const XLSX = require('xlsx');
const { generarXLSX } = require('../src/utilidades/reporte_mensual');

const cliente = (nombre, phone, compras, monto) => ({
    nombre, phone, totalCompras: compras, totalMonto: monto,
    ticketPromedio: monto / compras, ultimaCompraStr: '03/09/2026',
});

const DATOS = {
    mesNombre: 'Septiembre',
    anio: 2026,
    masActivos: [cliente('Sofía Núñez', '5550000001', 9, 1234.5), cliente('Óscar Peña', '5550000002', 7, 980)],
    ticketAlto: [cliente('Óscar Peña', '5550000002', 7, 980)],
    ticketBajo: [cliente('Sofía Núñez', '5550000001', 9, 1234.5)],
    nuevosClientes: [cliente('Cliente Nuevo', '5550000003', 1, 150)],
    clientesPerdidos: [{ nombre: '', phone: '5550000004', ultimaCompra: '2026-07-01T20:00:00Z' }],
    totalVentas: 98765.4,
    totalRecibos: 412,
};

/** Arma el reporte en un directorio temporal y lo vuelve a leer. */
function armar(opcionesLectura = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reporte-xlsx-'));
    const ruta = path.join(dir, 'reporte.xlsx');
    try {
        const devuelta = generarXLSX(DATOS, ruta);
        return { devuelta, ruta, libro: XLSX.readFile(ruta, opcionesLectura) };
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

const filas = (libro, hoja) => XLSX.utils.sheet_to_json(libro.Sheets[hoja], { header: 1, defval: null });

test('escribe el archivo en la ruta pedida y la devuelve', () => {
    const { devuelta, ruta } = armar();
    assert.strictEqual(devuelta, ruta);
});

test('el libro trae las seis hojas en orden', () => {
    const { libro } = armar();
    assert.deepStrictEqual(libro.SheetNames, ['Resumen', 'Mas Activos', 'Ticket Alto', 'Ticket Bajo', 'Clientes Nuevos', 'Clientes Perdidos']);
});

test('el resumen trae título con acento, período y totales', () => {
    const r = filas(armar().libro, 'Resumen');
    assert.strictEqual(r[0][0], 'REPORTE MENSUAL — TACOS ARAGÓN');
    assert.strictEqual(r[1][0], 'Período: Septiembre 2026');
    assert.deepStrictEqual(r[4], ['Total de ventas del mes', '$98765.40']);
    assert.deepStrictEqual(r[5], ['Total de órdenes del mes', 412]);
    assert.deepStrictEqual(r[6], ['Clientes nuevos este mes', 1]);
    assert.deepStrictEqual(r[7], ['Clientes perdidos (+45 días sin compra)', 1]);
});

test('los más activos conservan nombres con acentos, teléfonos como texto y montos', () => {
    const r = filas(armar().libro, 'Mas Activos');
    assert.deepStrictEqual(r[0], ['#', 'Nombre', 'Teléfono', 'Compras en el mes', 'Total gastado', 'Ticket promedio']);
    assert.deepStrictEqual(r[1], [1, 'Sofía Núñez', '5550000001', 9, '$1234.50', '$137.17']);
    assert.deepStrictEqual(r[2], [2, 'Óscar Peña', '5550000002', 7, '$980.00', '$140.00']);
});

test('un cliente perdido sin nombre sale como "(Sin nombre)" con sus días', () => {
    const r = filas(armar().libro, 'Clientes Perdidos');
    assert.strictEqual(r[1][1], '(Sin nombre)');
    assert.strictEqual(r[1][2], '5550000004');
    assert.ok(Number.isInteger(r[1][4]) && r[1][4] > 45, `días: ${r[1][4]}`);
});

test('las hojas guardan el ancho de columnas', () => {
    const cols = armar({ cellStyles: true }).libro.Sheets['Resumen']['!cols'];
    assert.ok(Array.isArray(cols) && cols.length >= 2, 'sin !cols');
    assert.ok(Math.round(cols[0].wch) >= 37, `ancho: ${JSON.stringify(cols[0])}`);
});

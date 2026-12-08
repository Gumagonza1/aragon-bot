'use strict';

// 🧪 PRUEBAS DE LA COLA DE MENSAJES (src/datos/mensajes_db.js)
//
// Reemplaza a orch_routing.test.js, que no probaba nada del bot: no importaba
// ningún módulo de src/ — se definía su propio esquema SQLite y sus propios
// helpers, y los probaba contra sí mismos. Sus asserts de formato eran
// tautologías: comparaban un string escrito en el test contra un regex escrito
// en el test, así que no podían fallar pasara lo que pasara con el bot.
//
// Aquí se prueba el módulo real. Todo lo que se cubre valida ANTES de tocar la
// base: mensajes_db abre la DB dentro de obtenerDb(), y las validaciones lanzan
// antes de llegar ahí. Así que estas pruebas no abren ni escriben mensajes.db —
// no tocan datos de producción y no necesitan una DB de prueba.
//
// Eso además las hace correr sin el binding nativo de better-sqlite3, que se
// carga de forma perezosa en `new Database()` y no en el require. La suite vieja
// no podía: su hook `before` instanciaba una DB, y por eso moría con
// "Could not locate the bindings file" en cualquier host sin toolchain.
//
// Lo más importante que se cubre es validarFilePath: encolarMedia recibe una
// ruta y el bot la manda por WhatsApp, así que sin ese guard se podría filtrar
// cualquier archivo del servidor. No es un detalle de estilo.
//
// Correr: node --test tests/mensajes_db.test.js

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path   = require('path');

const db = require('../src/datos/mensajes_db');

const TEMP_DIR = path.resolve(path.join(__dirname, '..', 'temp'));

describe('validación de IDs', () => {

    test('un id vacío se rechaza', () => {
        assert.throws(() => db.encolarMensaje('', 'hola'), /ID invalido/);
    });

    test('un id null se rechaza', () => {
        assert.throws(() => db.encolarMensaje(null, 'hola'), /ID invalido/);
    });

    test('un id que no es string se rechaza', () => {
        assert.throws(() => db.encolarMensaje(12345, 'hola'), /ID invalido/);
    });

    test('un id de más de 128 chars se rechaza', () => {
        assert.throws(() => db.encolarMensaje('a'.repeat(129), 'hola'), /ID invalido/);
    });

    test('marcarEnviado también valida el id', () => {
        assert.throws(() => db.marcarEnviado(''), /ID invalido/);
    });
});

describe('validación de mensajes', () => {

    test('un mensaje de más de 10000 chars se rechaza', () => {
        assert.throws(() => db.encolarMensaje('id-ok', 'x'.repeat(10_001)), /excede limite/);
    });

    test('un mensaje que no es string se rechaza', () => {
        assert.throws(() => db.encolarMensaje('id-ok', { texto: 'hola' }), /debe ser string/);
    });
});

describe('validarFilePath — guard contra fuga de archivos', () => {

    test('una ruta absoluta fuera de temp/ se rechaza', () => {
        assert.throws(() => db.encolarMedia('id-1', 'image', '/etc/passwd', 'cap'),
            /fuera del directorio permitido/);
    });

    test('un escape con .. se rechaza aunque arranque en temp/', () => {
        // path.resolve normaliza, así que el guard no se engaña con ../
        const escape = path.join(TEMP_DIR, '..', 'datos', 'loyverse_token.txt');
        assert.throws(() => db.encolarMedia('id-2', 'image', escape, 'cap'),
            /fuera del directorio permitido/);
    });

    test('la sesión de WhatsApp no se puede exfiltrar', () => {
        assert.throws(() => db.encolarMedia('id-3', 'image', '/data/session/Default/Cookies', 'cap'),
            /fuera del directorio permitido/);
    });

    test('una ruta vacía se rechaza', () => {
        assert.throws(() => db.encolarMedia('id-4', 'image', '', 'cap'), /filePath invalido/);
    });

    test('una ruta que no es string se rechaza', () => {
        assert.throws(() => db.encolarMedia('id-5', 'image', null, 'cap'), /filePath invalido/);
    });

    test('el id se valida antes que la ruta', () => {
        // Si el orden se invirtiera, un id malo devolvería el error de ruta y
        // costaría rastrear de dónde vino.
        assert.throws(() => db.encolarMedia('', 'image', '/etc/passwd', 'cap'), /ID invalido/);
    });
});

describe('validación de entregas a WhatsApp', () => {

    test('un teléfono vacío se rechaza', () => {
        assert.throws(() => db.encolarEntregaWa('id-ok', '', 'hola'), /Telefono invalido/);
    });

    test('un teléfono que no es string se rechaza', () => {
        assert.throws(() => db.encolarEntregaWa('id-ok', 5216675550104, 'hola'), /Telefono invalido/);
    });

    test('el id se valida antes que el teléfono', () => {
        assert.throws(() => db.encolarEntregaWa('', '', 'hola'), /ID invalido/);
    });
});

describe('generarId', () => {

    test('lleva el prefijo que se le pide', () => {
        assert.match(db.generarId('cfo'), /^cfo-\d+-[0-9a-f]{8}$/);
    });

    test('dos ids seguidos no chocan', () => {
        // Date.now() solo no basta: dos llamadas en el mismo milisegundo darían
        // el mismo id y crearSolicitudCfo lo usa como PRIMARY KEY.
        const ids = new Set();
        for (let i = 0; i < 1000; i++) ids.add(db.generarId('cfo'));
        assert.equal(ids.size, 1000);
    });

    test('el sufijo aleatorio cambia aunque el prefijo sea el mismo', () => {
        const [a, b] = [db.generarId('x'), db.generarId('x')];
        assert.notEqual(a.split('-').pop(), b.split('-').pop());
    });
});

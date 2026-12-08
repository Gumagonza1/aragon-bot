// Los guiones de catalogo_pagina.js corren dentro de WhatsApp Web. Aquí se
// evalúan contra una página de mentira con vm, para cubrir el cambio de
// WhatsApp Web 2.3000.1055 (17-nov-2026): se fue getMeUserOrThrow y llegó
// getMaybeMePnUser.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');

const pagina = require('../src/utilidades/catalogo_pagina');

const NUMERO = 'numero-propio@c.us';
const usuario = (ser) => ({ _serialized: ser, server: ser.split('@')[1] });

/** Una página con los módulos internos que se le pasen. */
function evaluar(guion, modulos) {
    const ventana = {
        require: (nombre) => {
            if (!(nombre in modulos)) throw new Error(`módulo inexistente: ${nombre}`);
            return modulos[nombre];
        },
    };
    return vm.runInNewContext(guion, { window: ventana });
}

/** Un catálogo de mentira con dos productos, guardado bajo el número propio. */
function catalogoFalso() {
    const productos = [
        { id: 1, name: 'Papa Rellena', priceAmount1000: 120000, isHidden: false },
        { id: 2, name: 'Agua de horchata Litro', priceAmount1000: 32000, isHidden: true },
    ];
    const lista = { getModelsArray: () => productos, get: (id) => productos.find((p) => String(p.id) === id) };
    const modelo = { catalogId: 'cat-1', productCollection: lista, collections: [] };
    return {
        modelo,
        CatalogCollection: {
            get: (ser) => (ser === NUMERO ? modelo : undefined),
            findQuery: async () => {},
            findNextProductPage: async () => {},
        },
    };
}

test('YO usa getMaybeMePnUser en la versión nueva de WhatsApp Web', () => {
    const yo = evaluar(pagina.YO, {
        WAWebUserPrefsMeUser: {
            getMaybeMePnUser: () => usuario(NUMERO),
            getMaybeMeLidUser: () => usuario('123@lid'),
        },
    });
    assert.strictEqual(yo._serialized, NUMERO);
});

test('YO sigue funcionando con la versión vieja (getMeUserOrThrow)', () => {
    const yo = evaluar(pagina.YO, {
        WAWebUserPrefsMeUser: { getMeUserOrThrow: () => usuario(NUMERO) },
    });
    assert.strictEqual(yo._serialized, NUMERO);
});

test('YO prefiere el número aunque la página traiga las dos funciones', () => {
    const yo = evaluar(pagina.YO, {
        WAWebUserPrefsMeUser: {
            getMaybeMePnUser: () => usuario(NUMERO),
            getMeUserOrThrow: () => usuario('otro@c.us'),
        },
    });
    assert.strictEqual(yo._serialized, NUMERO);
});

test('YO avisa claro si la sesión está cerrada (número null)', () => {
    assert.throws(
        () => evaluar(pagina.YO, { WAWebUserPrefsMeUser: { getMaybeMePnUser: () => null } }),
        /no sabe el número propio/,
    );
});

test('YO avisa claro si WhatsApp Web vuelve a cambiar el módulo', () => {
    assert.throws(
        () => evaluar(pagina.YO, { WAWebUserPrefsMeUser: { hasLoggedIn: () => true } }),
        /WhatsApp Web cambió otra vez/,
    );
});

test('ningún guion llama a getMeUserOrThrow por fuera de YO', () => {
    const guiones = [pagina.LEER, pagina.LEER_CATEGORIAS, pagina.fijar('1', true),
        pagina.renombrarEn('1', 'x'), pagina.fijarPrecioEn('1', 10)];
    for (const g of guiones) {
        assert.ok(g.includes(pagina.YO), 'el guion no usa YO');
        assert.strictEqual(g.replace(pagina.YO, '').includes('getMeUserOrThrow'), false);
    }
});

test('LEER lee el catálogo con la versión nueva de WhatsApp Web', async () => {
    const { CatalogCollection } = catalogoFalso();
    const r = await evaluar(pagina.LEER, {
        WAWebUserPrefsMeUser: { getMaybeMePnUser: () => usuario(NUMERO) },
        WAWebCatalogCollection: { CatalogCollection },
        WAWebWidFactory: { createWid: (s) => usuario(s) },
    });
    assert.strictEqual(r.catalogId, 'cat-1');
    assert.deepStrictEqual(r.productos.map((p) => [p.nombre, p.precio, p.oculto]), [
        ['Papa Rellena', 120, false],
        ['Agua de horchata Litro', 32, true],
    ]);
});

test('fijar oculta el producto en el modelo local con la versión nueva', async () => {
    const { CatalogCollection, modelo } = catalogoFalso();
    const llamadas = [];
    const ok = await evaluar(pagina.fijar('1', true), {
        WAWebUserPrefsMeUser: { getMaybeMePnUser: () => usuario(NUMERO) },
        WAWebCatalogCollection: { CatalogCollection },
        WAWebBizProductCatalogBridge: { productVisibilitySet: async (id, oculto) => llamadas.push([id, oculto]) },
    });
    assert.strictEqual(ok, true);
    assert.deepStrictEqual(llamadas, [['1', true]]);
    assert.strictEqual(modelo.productCollection.get('1').isHidden, true);
});

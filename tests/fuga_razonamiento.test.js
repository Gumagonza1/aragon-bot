// 🧪 PRUEBAS DEL RAZONAMIENTO QUE SE CUELA EN EL MENSAJE (src/bot/fuga_razonamiento.js)
//
// Lo que no puede pasar: que al cliente le llegue lo que el modelo piensa en voz
// alta (21-nov-2026: "El cliente dijo 'Me manda'… Caso B…"), ni que el filtro
// toque un mensaje normal o el bloque ORDEN CONFIRMADA que lee Loyverse.
//
//   node --test tests/fuga_razonamiento.test.js

const test   = require('node:test');
const assert = require('node:assert');

const { quitarRazonamiento } = require('../src/bot/fuga_razonamiento');

const REAL_21NOV = "¡Anotado de asada! 🥩 Sí manejamos Coca-Cola ($35) y Coca-Cola sin azúcar ($35). ¿Te gustaría agregar alguna?" +
    "===SEPARAR===El cliente dijo 'Me manda', por lo que es a domicilio. Como el contacto es 'T🦦' (sin número, Caso B), " +
    "para el envío: Para calcular el costo de envío, ¿me compartes tu ubicación con el pin de WhatsApp? 📍";

test('el mensaje del 21-nov: se quita el razonamiento y queda la pregunta del pin', () => {
    const r = quitarRazonamiento(REAL_21NOV);
    assert.strictEqual(r.texto, "¡Anotado de asada! 🥩 Sí manejamos Coca-Cola ($35) y Coca-Cola sin azúcar ($35). ¿Te gustaría agregar alguna?" +
        "===SEPARAR===Para calcular el costo de envío, ¿me compartes tu ubicación con el pin de WhatsApp? 📍");
    assert.deepStrictEqual(r.quitado, [
        "El cliente dijo 'Me manda', por lo que es a domicilio.",
        "Como el contacto es 'T🦦' (sin número, Caso B), para el envío:",
    ]);
    assert.ok(!r.texto.includes('T🦦'), 'el nombre del contacto no sale');
});

test('un mensaje normal sale idéntico', () => {
    const t = '¡Anotado 1 Combo del Mes! 📝 ¿Lo quieres de asada, adobada o mixto?===SEPARAR===¿Iría con todo o con alguna instrucción especial?';
    assert.deepStrictEqual(quitarRazonamiento(t), { texto: t, quitado: [] });
});

test('el bloque ORDEN CONFIRMADA no se toca aunque una nota diga "el cliente"', () => {
    const t = '✅ --- ORDEN CONFIRMADA --- ✅\n🌮 PEDIDO:\n- 3 Taco de asada (el cliente los quiere dorados)\n' +
        '📍 ENTREGA: A domicilio\n💰 TOTAL: $172\n------------------------------------\n¡Listo! Comenzaremos a prepararlo.';
    assert.deepStrictEqual(quitarRazonamiento(t), { texto: t, quitado: [] });
});

test('un mensaje que era puro razonamiento se quita entero, con su separador', () => {
    const t = '¡Anotado! 📝===SEPARAR===El cliente no ha dicho la modalidad, aplico el Caso A.===SEPARAR===¿Lo pasas a recoger o te lo llevamos?';
    const r = quitarRazonamiento(t);
    assert.strictEqual(r.texto, '¡Anotado! 📝===SEPARAR===¿Lo pasas a recoger o te lo llevamos?');
    assert.strictEqual(r.quitado.length, 1);
});

test('el separador mal escrito se conserva como vino', () => {
    const t = 'Hola 👋==SEPARAR==Según el DATO INTERNO no hay envío gratis. ¿Me mandas tu ubicación?';
    assert.strictEqual(quitarRazonamiento(t).texto, 'Hola 👋==SEPARAR==¿Me mandas tu ubicación?');
});

test('en un mensaje de varios renglones solo cambia el renglón con razonamiento', () => {
    const t = 'Tu cuenta:\nSubtotal: $198\n🛵 Envío: $25\nEl contacto no tiene número en el nombre.\n💰 TOTAL: $223';
    assert.strictEqual(quitarRazonamiento(t).texto, 'Tu cuenta:\nSubtotal: $198\n🛵 Envío: $25\n💰 TOTAL: $223');
});

test('vacío o raro no truena', () => {
    assert.deepStrictEqual(quitarRazonamiento(undefined), { texto: '', quitado: [] });
    assert.deepStrictEqual(quitarRazonamiento(''), { texto: '', quitado: [] });
});

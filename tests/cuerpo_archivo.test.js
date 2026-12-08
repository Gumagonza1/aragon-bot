// 🧪 EL CUERPO DE UNA FOTO NO ES UN MENSAJE
//
// El 19-sep-2026 un cliente mandó una foto y su ubicación. El cuerpo del mensaje
// —el JPEG en base64— se pegó al historial como si fueran sus palabras, y la IA
// contestó "¡Anotadas las bebidas!" cobrando $90 que nadie pidió. 105 de 264
// conversaciones guardadas tenían esa basura, 141 mil caracteres en total.
//
// Correr: node --test tests/cuerpo_archivo.test.js

const test   = require('node:test');
const assert = require('node:assert');
const fs     = require('fs');
const path   = require('path');

// index.js arranca WhatsApp al importarlo, así que la función se lee del fuente.
// Es fea la forma, pero la alternativa es no probar esto.
const fuente = fs.readFileSync(path.join(__dirname, '..', 'src', 'bot', 'index.js'), 'utf8');
const bloque = fuente.match(
  /const INICIOS_DE_ARCHIVO = [\s\S]*?\n}\n/);
assert.ok(bloque, 'no encontré esCuerpoDeArchivo en index.js');
const esCuerpoDeArchivo = new Function(`${bloque[0]}; return esCuerpoDeArchivo;`)();

const JPEG  = '/9j/4AAQSkZJRgABAQAASABIAAD' + 'A'.repeat(1000);
const PNG   = 'iVBORw0KGgoAAAANSUhEUg' + 'B'.repeat(1000);
const WEBP  = 'UklGRiQAAABXRUJQVlA4' + 'C'.repeat(1000);

test('un JPEG en base64 no es un mensaje', () => {
  assert.strictEqual(esCuerpoDeArchivo(JPEG), true);
});

test('tampoco un PNG ni un WebP (los stickers)', () => {
  assert.strictEqual(esCuerpoDeArchivo(PNG), true);
  assert.strictEqual(esCuerpoDeArchivo(WEBP), true);
});

test('base64 sin encabezado conocido también se detecta', () => {
  // 200+ caracteres del alfabeto base64 y ni un solo espacio: no lo escribió nadie.
  assert.strictEqual(esCuerpoDeArchivo('QWxndW5vIG1hbmRvIHVuIGFyY2hpdm8=' + 'x'.repeat(400)), true);
});

test('un pedido largo de verdad SÍ pasa', () => {
  const pedido = 'Buenas noches, quiero 3 quesadillas de harina de asada con todo, '
    + '2 tacos de tripa naturales, un agua de jamaica de litro y otra de cebada. '
    + 'Es a domicilio a la misma dirección de siempre, por favor. Ah y que la '
    + 'quesadilla no lleve cebolla porque a mi esposa no le gusta, gracias.';
  assert.ok(pedido.length > 200, 'el caso interesante es un texto largo');
  assert.strictEqual(esCuerpoDeArchivo(pedido), false);
});

test('una dirección pegada sin espacios no se confunde', () => {
  // Corta: por debajo del umbral, nunca se descarta.
  assert.strictEqual(esCuerpoDeArchivo('Blvd.Emiliano-Zapata_1234'), false);
});

test('un mensaje vacío o nulo no truena', () => {
  for (const v of ['', '   ', null, undefined, 0]) {
    assert.strictEqual(esCuerpoDeArchivo(v), false, String(v));
  }
});

test('un enlace largo de Google Maps NO es un archivo', () => {
  // Es el caso que más se parece: cadena larga sin espacios. Pero trae "://" y
  // puntos, que no están en el alfabeto de base64.
  const link = 'https://www.google.com/maps/place/Tacos+Aragon/@24.8001234,-107.4001234,17z/'
    + 'data=!3m1!4b1!4m6!3m5!1s0x86bcd0f' + 'a'.repeat(200);
  assert.strictEqual(esCuerpoDeArchivo(link), false);
});

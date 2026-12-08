// 📜 GUIONES QUE CORREN DENTRO DE WHATSAPP WEB
//
// Cada constante es código que se evalúa en la página del bot por DevTools
// (ver conectar() en catalogo_whatsapp.js) y llama a los módulos internos de
// WhatsApp Web. Viven aparte porque catalogo_whatsapp.js pasaba de 500 líneas.

// Quién es el dueño del catálogo: el número de la cuenta (@c.us), no su LID,
// porque el catálogo propio se guarda con esa llave. WhatsApp Web 2.3000.1055
// (17-nov-2026) quitó getMeUserOrThrow y dejó getMaybeMePnUser; sin esto TODO
// lo del catálogo tronaba ("getMeUserOrThrow is not a function"): no se
// ocultaban los agotados ni se publicaba la carta. Se prueba el nuevo primero y
// el viejo de respaldo, por si la página vuelve a cargar una versión anterior.
const YO = `(() => {
    const u = window.require('WAWebUserPrefsMeUser');
    const yo = typeof u.getMaybeMePnUser === 'function' ? u.getMaybeMePnUser()
      : typeof u.getMeUserOrThrow === 'function' ? u.getMeUserOrThrow()
      : undefined;
    if (yo === undefined) throw new Error('WAWebUserPrefsMeUser ya no trae getMaybeMePnUser ni getMeUserOrThrow: WhatsApp Web cambió otra vez');
    if (!yo) throw new Error('WhatsApp Web no sabe el número propio (¿sesión cerrada?)');
    return yo;
  })()`;

// El catálogo llega de 10 en 10; findNextProductPage avanza hasta que deja de crecer.
const LEER = `
(async () => {
  const col = window.require('WAWebCatalogCollection').CatalogCollection;
  const yo = ${YO};
  const wid = window.require('WAWebWidFactory').createWid(yo._serialized);
  let m = col.get(yo._serialized);
  if (!m) { await col.findQuery(wid); m = col.get(yo._serialized); }
  if (!m) throw new Error('no se encontró el catálogo propio');
  for (let i = 0; i < 30; i++) {
    const antes = m.productCollection.getModelsArray().length;
    await col.findNextProductPage(wid);
    if (m.productCollection.getModelsArray().length === antes) break;
  }
  return {
    catalogId: m.catalogId,
    productos: m.productCollection.getModelsArray().map((x) => ({
      id: String(x.id), nombre: x.name, descripcion: x.description || '', oculto: !!x.isHidden,
      // Cuando un producto trae precio de oferta, ESE es el que paga el cliente
      // y el que WhatsApp enseña; el otro sale tachado. Leyendo solo
      // priceAmount1000 la web anunciaba el Combo Familiar en $350 cuando en
      // WhatsApp costaba $319.
      precio: (x.salePriceAmount1000 || x.priceAmount1000 || 0) / 1000,
      precioLista: x.salePriceAmount1000 ? (x.priceAmount1000 || 0) / 1000 : null,
      moneda: x.currency,
      disponibilidad: x.availability, imagen: x.imageCdnUrl || null,
      // El hash identifica a la FOTO, no al producto: es lo único que cambia
      // cuando a un producto se le pone otra imagen, porque el id sigue
      // siendo el mismo y la URL trae firma que caduca sola.
      imagenHash: x.imageHash || null,
    })),
  };
})()`;

// Las categorías del catálogo ("Los minis 👶", "Antojazos 😋"...). No se deducen
// del nombre del producto: son colecciones de verdad, con su orden y sus nombres,
// tal como Antonio las tiene puestas en WhatsApp. Deducirlas por nombre metía
// "Taqueso" en su propia categoría y "Torta de carne Asada" en otra, cuando allá
// viven en Tacos y en Antojazos.
const LEER_CATEGORIAS = `
(async () => {
  const consultar = window.require('WAWebQueryProductCollections');
  const yo = ${YO};
  const wid = window.require('WAWebWidFactory').createWid(yo._serialized);
  const r = await consultar({ catalogWid: wid, limit: 50, productsCount: 200, width: 800, height: 800 });
  return (r.collections || []).map((c) => ({
    id: String(c.id),
    nombre: c.name,
    productos: (c.products || []).map((p) => String(p.id)),
  }));
})()`;

// Réplica de lo que hace WAWebManageActions al usar el botón de la interfaz:
// llama al puente y luego deja el modelo local al día, para que la caché de la
// página no quede mintiendo hasta la siguiente recarga.
const fijar = (id, oculto) => `
(async () => {
  const col = window.require('WAWebCatalogCollection').CatalogCollection;
  const yo = ${YO};
  const m = col.get(yo._serialized);
  await window.require('WAWebBizProductCatalogBridge').productVisibilitySet(${JSON.stringify(String(id))}, ${oculto});
  const colecciones = [m.productCollection].concat((m.collections || []).map((c) => c.productCollection));
  colecciones.forEach((c) => { const p = c && c.get(${JSON.stringify(String(id))}); if (p) p.isHidden = ${oculto}; });
  return true;
})()`;

// Editar un campo del producto (nombre o precio). editProduct(modelo, ancho,
// alto) reenvía el producto completo, así que hay que mutar el modelo y pasarlo
// tal cual: el serializador vuelve a mandar la URL de la imagen que ya tiene y
// la foto se conserva.
//
// ancho y alto NO son opcionales: van sueltos en la entrada de la mutación, y
// mandarlos vacíos revienta con "noncoercible_variable_value". Se miden de la
// propia imagen del producto, cargándola en la página.
const editarCampoEn = (id, campo, valor) => `
(async () => {
  const col = window.require('WAWebCatalogCollection').CatalogCollection;
  const yo = ${YO};
  const m = col.get(yo._serialized);
  const p = m.productCollection.get(${JSON.stringify(String(id))});
  if (!p) throw new Error('ese producto no está en el catálogo');

  let ancho = 0, alto = 0;
  if (p.imageCdnUrl) {
    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = p.imageCdnUrl;
      await img.decode();
      ancho = img.naturalWidth; alto = img.naturalHeight;
    } catch (e) { /* sin medida: se manda 0 y el servidor conserva la imagen */ }
  }

  const campo = ${JSON.stringify(campo)};
  const antes = p[campo];
  // Mismo tipo que traía el modelo: el serializador no convierte.
  p[campo] = typeof antes === 'string' ? String(${JSON.stringify(valor)}) : ${JSON.stringify(valor)};
  try {
    await window.require('WAWebBizProductCatalogBridge').editProduct(p, ancho, alto);
  } catch (e) {
    p[campo] = antes;  // dejar el modelo local como estaba si el servidor no aceptó
    throw e;
  }
  return { antes, ahora: p[campo], ancho, alto };
})()`;

const renombrarEn = (id, nombre) => editarCampoEn(id, 'name', nombre);

// El precio va en milésimas (priceAmount1000): $55 son 55000.
const fijarPrecioEn = (id, precio) => editarCampoEn(id, 'priceAmount1000', Math.round(precio * 1000));

// Bajar una imagen del CDN de WhatsApp. Se hace desde la página porque las URLs
// llevan firma y caducan: fuera de esa sesión devuelven 403. Por eso tampoco se
// pueden poner directo en la web —se quedaría sin fotos sin avisar— y hay que
// guardar el archivo.
const bajarImagen = (url) => `
(async () => {
  const r = await fetch(${JSON.stringify(url)});
  if (!r.ok) throw new Error('el CDN respondió ' + r.status);
  const buf = await r.arrayBuffer();
  let binario = '';
  const bytes = new Uint8Array(buf);
  const TROZO = 0x8000;  // convertir de golpe revienta la pila con imágenes grandes
  for (let i = 0; i < bytes.length; i += TROZO) {
    binario += String.fromCharCode.apply(null, bytes.subarray(i, i + TROZO));
  }
  return { tipo: r.headers.get('content-type') || '', base64: btoa(binario) };
})()`;


module.exports = { YO, LEER, LEER_CATEGORIAS, fijar, renombrarEn, fijarPrecioEn, bajarImagen };

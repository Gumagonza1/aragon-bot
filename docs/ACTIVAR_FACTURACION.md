# Activar Facturación Automática en el Bot

El módulo de facturación está implementado pero **desactivado**. Cuando quieras activarlo, sigue estos pasos.

---

## Requisitos previos

1. `tacos-aragon-api` corriendo en `http://localhost:3001` (o la URL que configures).
2. Credenciales de Facturama configuradas en el `ecosystem.config.js` de la API.
3. `API_TOKEN` definido en la API.

---

## Paso 1 — Variables de entorno en `ecosystem.config.js` (bot-tacos)

Descomenta y completa estas líneas:

```js
TACOS_API_URL: 'http://localhost:3001',
TACOS_API_TOKEN: 'el-mismo-token-que-tiene-la-api',
```

---

## Paso 2 — Descomentar `utilidades/facturacion_bot.js`

Quita los `//` de todo el bloque de código y elimina la línea vacía del `module.exports` al final.
El resultado debe quedar como un módulo funcional que exporta `{ FACTURACION_ACTIVA, solicitarFactura }`.

Cambia `FACTURACION_ACTIVA = false` a `FACTURACION_ACTIVA = true`.

---

## Paso 3 — Descomentar el import en `index.js`

Busca esta línea (cerca del inicio del archivo):

```js
// const { FACTURACION_ACTIVA, solicitarFactura } = require('./utilidades/facturacion_bot');
```

Quita el `//` del inicio.

---

## Paso 4 — Implementar recolección de datos fiscales

El bot ya envía el mensaje pidiendo los datos fiscales cuando el cliente mencionó "factur".
Lo que falta es **recolectar la respuesta** del cliente y llamar a la API.

### Flujo a implementar en `index.js`:

1. Agregar un mapa de estado por chat: `const esperandoFactura = {};`
2. Cuando el bot envíe el mensaje de datos fiscales, marcar: `esperandoFactura[chatId] = { ticketNumero, pasos: 0 }`.
3. En el pipeline de mensajes entrantes, **antes** del buffer de 15 segundos, detectar si `esperandoFactura[chatId]` está activo.
4. Acumular los datos en múltiples mensajes o parsearlos de un solo mensaje estructurado.
5. Cuando estén completos (RFC, nombre, email, CP, régimen, usoCFDI), llamar:

```js
const resultado = await solicitarFactura(esperandoFactura[chatId].ticketNumero, {
    rfc:          datosCliente.rfc,
    nombre:       datosCliente.nombre,
    email:        datosCliente.email,
    codigoPostal: datosCliente.cp,
    regimenFiscal: datosCliente.regimen,
    usoCFDI:      datosCliente.uso,
});
```

6. Si la API devuelve éxito, avisar al cliente que su factura fue generada y enviar el PDF por WhatsApp (si la API lo soporta).
7. Limpiar `esperandoFactura[chatId]`.

---

## Endpoint de la API

```
POST http://localhost:3001/api/facturar
Headers:
  x-api-token: <TACOS_API_TOKEN>
  Content-Type: application/json

Body:
{
  "ticket_numero": "4096",
  "cliente": {
    "rfc": "XAXX010101000",
    "nombre": "Nombre Empresa S.A.",
    "email": "correo@ejemplo.com",
    "codigoPostal": "80000",
    "regimenFiscal": "601",
    "usoCFDI": "G03"
  }
}
```

Respuesta exitosa incluye datos del CFDI timbrado (folio, UUID, etc.).

---

## Línea del TODO en index.js

Busca este comentario dentro del bloque `if (pidioFactura)`:

```js
// TODO (cuando se active): await solicitarFactura(ordenLoyverse.receipt_number, datosCliente);
// Ver ACTIVAR_FACTURACION.md para el flujo completo
```

Ese es el punto de integración. Reemplázalo con la llamada real cuando el flujo de recolección de datos esté implementado.

# Aragón Bot

Bot de pedidos por WhatsApp de **Tacos Aragón**, una taquería de Culiacán, Sinaloa. Atiende a los clientes en lenguaje natural con Google Gemini, arma la cuenta, cobra el envío por kilómetros de ruta, registra cada orden en el punto de venta **Loyverse** y cobra con **CoDi a través de pey**. Corre en producción todas las noches, con pedidos y dinero reales.

![Node.js 24](https://img.shields.io/badge/Node.js-24-339933?style=flat-square&logo=nodedotjs&logoColor=white)
![Gemini](https://img.shields.io/badge/Google_Gemini-3.8_flash-4285F4?style=flat-square&logo=googlegemini&logoColor=white)
![WhatsApp](https://img.shields.io/badge/whatsapp--web.js-1.34-25D366?style=flat-square&logo=whatsapp&logoColor=white)
![Loyverse](https://img.shields.io/badge/Loyverse-POS-FF6600?style=flat-square)
![CoDi con pey](https://img.shields.io/badge/CoDi-pey-00A86B?style=flat-square)
![Docker](https://img.shields.io/badge/Docker-2496ED?style=flat-square&logo=docker&logoColor=white)

> ### Pago con CoDi a través de pey
>
> El cliente que elige CoDi recibe el cobro **directo en la app de su banco**: no tiene que copiar una CLABE, escribir el monto ni mandar captura. Si no lo acepta en 6 minutos, le llega una liga de pey para pagar con CoDi o con tarjeta. **El pedido entra a la cocina solo cuando pey confirma el pago**, y el cliente recibe la confirmación por el mismo chat.
>
> Detalle en [Cobro con CoDi vía pey](#cobro-con-codi-vía-pey).

---

## Contenido

- [Qué hace](#qué-hace)
- [Arquitectura](#arquitectura)
- [Cobro con CoDi vía pey](#cobro-con-codi-vía-pey)
- [Recorrido de un mensaje](#recorrido-de-un-mensaje)
- [Modelos de IA](#modelos-de-ia)
- [Del pedido al ticket de Loyverse](#del-pedido-al-ticket-de-loyverse)
- [Envío por kilómetros de ruta](#envío-por-kilómetros-de-ruta)
- [Después de confirmar](#después-de-confirmar)
- [Catálogo de WhatsApp](#catálogo-de-whatsapp)
- [Horario](#horario)
- [Consola de administración](#consola-de-administración)
- [Tareas automáticas](#tareas-automáticas)
- [Modo prueba del hackatón](#modo-prueba-del-hackatón)
- [Estructura del proyecto](#estructura-del-proyecto)
- [Puesta en marcha con Docker](#puesta-en-marcha-con-docker)
- [Carpeta datos/](#carpeta-datos)
- [Variables de entorno](#variables-de-entorno)
- [Pruebas](#pruebas)
- [Qué pasa cuando algo falla](#qué-pasa-cuando-algo-falla)

---

## Qué hace

- **Toma pedidos en lenguaje natural**: texto, notas de voz, fotos y carritos del catálogo de WhatsApp. Junta los mensajes que el cliente manda en los 15 s desde el primero y contesta una sola vez.
- **Arma la cuenta en código**, no en el modelo: subtotal, envío, descuento y total salen de Node, y la IA solo los redacta.
- **Cobra el envío por kilómetros de ruta** con Google Routes API, en zonas de $20 a $50 hasta 6 km.
- **Registra la orden en Loyverse** con producto, variante, modificadores, cliente, tipo de pago y artículo de envío, con los precios vigentes de Loyverse.
- **Cobra como el cliente prefiera**: CoDi con pey, transferencia (el pedido espera la captura), efectivo, tarjeta al entregar o liga de Mercado Pago.
- **Dice en cuánto estará el pedido** según la carga real de la cocina, y contesta "¿ya viene?" con el estado de la entrega.
- **Recuerda los lugares de entrega** de cada cliente y se los pasa al repartidor.
- **Mantiene el catálogo de WhatsApp** con los precios de Loyverse.
- **Avisa al dueño**: cada venta, cada cliente que pide un humano, el resumen de cada noche, un reporte semanal y una campaña de retención mensual.

## Arquitectura

```
                          Cliente (WhatsApp)
                                 │
                                 ▼
┌──────────────────────────────────────────────────────────────┐
│ aragon-bot  (este repo)                                      │
│ whatsapp-web.js + Chromium · Node 24                         │
│                                                              │
│  turno de 15 s ─► Gemini (cadena de modelos) ─► cuenta.js    │
│        │                                          │          │
│  ubicaciones · memoria · perfiles (SQLite)        ▼          │
│                                    ✅ ORDEN CONFIRMADA        │
└────────┬───────────────────────┬──────────────────┬──────────┘
         │                       │                  │
         ▼                       ▼                  ▼
   Loyverse POS            tacos-api           Google Routes API
   (ticket, cliente,       ├─ cobro CoDi ──► pey ──► app del banco
    precios)               ├─ pantalla de cocina
                           ├─ servicio de entregas / app del repartidor
                           └─ facturación CFDI
```

El bot es un solo proceso de Node dentro de Docker (`init: true`, sin PM2). Habla con **tacos-api**, la API central del ecosistema, para todo lo que no es conversación: el cobro con pey, la cocina, las entregas y la facturación. Si tacos-api no está, el bot sigue tomando pedidos y registrándolos en Loyverse.

## Cobro con CoDi vía pey

[CoDi](https://www.banxico.org.mx/sistemas-de-pago/codi-cobro-digital-banco-me.html) es el cobro digital de Banxico sobre SPEI: el comercio manda una solicitud de cobro y el cliente la autoriza en la app de su banco. [pey](https://pey.mx) es la plataforma que la envía y avisa cuando el pago entra.

```
Cliente elige CoDi
        │
        ▼
✅ ORDEN CONFIRMADA ──► ticket en Loyverse (tipo de pago "codi")
        │               el ticket NO va a la cocina todavía
        ▼
bot ──► tacos-api  POST /api/cobros/codi { recibo, telefono, monto }
                       │
                       ▼
                     pey ──► solicitud de cobro en la app del banco del cliente
                       │        (vence a los 6 min → liga de pey: CoDi o tarjeta)
                       ▼
             pey confirma el pago (webhook firmado a tacos-api)
                       │
                       ├─► el ticket entra a la cocina
                       └─► el cliente recibe la confirmación en el chat
```

- **El bot solo pide el cobro y le explica al cliente qué hacer** ([src/bot/cobro_codi.js](src/bot/cobro_codi.js)). Todo lo demás vive en tacos-api, porque pey da un solo webhook por llave: recibir el aviso de pago, soltar el ticket a la cocina, confirmarle al cliente por la cola de WhatsApp (mensajes con id `codi-…`, que también quedan en la memoria del chat) y mandar la liga de respaldo a los 6 minutos. La liga sale cuando la solicitud del banco ya venció, así el cliente no puede pagar dos veces.
- **El mensaje del bot sobre el cobro sale después de la confirmación del pedido**, para que el cliente lea primero qué pidió y cuánto es.
- **Si no se puede crear el cobro** (pey o tacos-api caídos), el pedido no se queda atorado: entra a la cocina y se cobra al entregar.
- El mismo cobro lo usan el sitio web (que manda directo a la liga de pey) y la app del repartidor (cobro al entregar).

## Recorrido de un mensaje

```
Mensaje entrante
  ├─ admin / grupo / estado ─────► consola de admin o se ignora
  ├─ fuera de horario ───────────► respuesta con la próxima apertura
  ├─ chat pausado o pausa global ► no contesta (un humano atiende)
  ▼
👀 reacción · extrae medios, ubicación GPS, cita y carrito del catálogo
  ▼
turno de 15 s desde el primer mensaje (junta lo que el cliente mande en ese rato)
  ▼
anti-inyección (modelo auxiliar) · contexto: prompt, perfil, estado del pedido,
skills de la etapa, descuentos, envío ya calculado, historial
  ▼
Gemini (cadena de modelos, respuesta en JSON)
  ▼
cuenta.js corrige montos · se quita el razonamiento que se haya colado al texto
  ▼
¿trae "✅ --- ORDEN CONFIRMADA --- ✅"?
  └─ sí ─► ticket en Loyverse · aviso a los admins · tiempo estimado
           · cobro CoDi / espera de captura · lugar de entrega al repartidor
  ▼
respuesta (partida en varios mensajes con ===SEPARAR===) · ✅
```

Si la IA falla del todo, el cliente no recibe ningún mensaje de error. El chat se pausa y los admins reciben el aviso para atenderlo a mano ([src/bot/falla_ia.js](src/bot/falla_ia.js)).

## Modelos de IA

| Uso | Modelo | Notas |
|---|---|---|
| Conversación (principal) | `gemini-3.8-flash` | `GEMINI_MODEL`. Respuesta en JSON, `thinkingLevel: low`, 8192 tokens de salida |
| Respaldos | lista en `GEMINI_MODELOS_RESPALDO` | Por ejemplo `gemini-3.1-flash-lite,gemini-4-hydrogen,gemini-4-carbon`: primero los baratos, 30 s a cada uno |
| Respaldos (sin lista) | `GEMINI_MODEL_FALLBACK` / `GEMINI_MODEL_FALLBACK_503` | Uno para cuando el principal tarda y otro para cuando Google responde 503 |
| Anti-inyección y perfiles | `gemini-3.5-flash-lite` | Clasificación rápida; si falla, el mensaje pasa |

- La conversación se queda con el modelo que contestó, para no volver a esperar al principal en cada mensaje ([src/bot/cadena_modelos.js](src/bot/cadena_modelos.js)).
- Si toda la cadena falla, hay un reintento 5 s después ([src/bot/reintento_ia.js](src/bot/reintento_ia.js)).
- No se mandan `temperature`, `topP`, `topK` ni `thinkingBudget`: Google los retiró y los modelos nuevos los rechazan ([src/utilidades/config_gemini.js](src/utilidades/config_gemini.js)).
- El modelo principal toma las instrucciones de una caché explícita de Gemini: se suben una vez y cada llamada manda el nombre de la caché más lo que cambia, así que esos tokens se cobran a la décima parte. Se crea con la primera llamada, se renueva mientras haya clientes y vence sola una hora después del último. Si falla, la llamada sale con las instrucciones completas ([src/bot/cache_explicita.js](src/bot/cache_explicita.js)). `GEMINI_CACHE_EXPLICITA=no` la apaga.
- El prompt de sistema vive en `datos/instrucciones.txt` y se carga en cada arranque. [src/bot/skills.js](src/bot/skills.js) agrega solo las secciones que tocan según la etapa de la plática.

## Del pedido al ticket de Loyverse

Cuando la respuesta trae el bloque `✅ --- ORDEN CONFIRMADA --- ✅`, [src/integraciones/loyverse.js](src/integraciones/loyverse.js):

1. Lee cada renglón del pedido y lo empata con un producto de `datos/menu.csv` (ITEM_ID y VARIANT_ID). Lo que va entre paréntesis lo interpreta [parentesis.js](src/integraciones/parentesis.js).
2. Escoge los modificadores válidos de cada producto (`datos/loyverse_item_modifiers.json`) por puntaje:

   | Puntos | Condición |
   |---|---|
   | 1000 | Coincidencia exacta |
   | 100 + largo | El texto contiene el nombre completo del modificador |
   | 50 + largo | El nombre del modificador contiene el texto |
   | 10 + largo | Todas las palabras del modificador aparecen en el texto |

3. Agrega el artículo de envío de la zona que toca.
4. Busca o crea al cliente en Loyverse por teléfono. Los chats que llegan con LID de WhatsApp se resuelven al teléfono real.
5. Detecta el tipo de pago (efectivo, transferencia, tarjeta, CoDi, liga de pago).
6. Crea el ticket con los precios vigentes de Loyverse, que se refrescan cada 15 minutos ([precios_loyverse.js](src/integraciones/precios_loyverse.js)), y devuelve número de ticket y total.

También maneja reembolsos (`!reembolso`), pedidos con empaque por separado (anotados en la nota del ticket) y pedidos adicionales que se agregan a una orden ya confirmada.

## Envío por kilómetros de ruta

Cuando el cliente manda su ubicación, ya sea pin nativo, liga de Maps o una ubicación vieja que cita, [src/bot/distancia_envio.js](src/bot/distancia_envio.js) le pide a Google Routes API los km en coche, sin tráfico. Guarda el resultado un día por pin y espera 5 s como máximo. Si Google falla o no hay llave, usa la línea recta × 1.4.

| Zona | Km de ruta | Envío |
|---|---|---|
| 1 | 0 – 1 | $20 |
| 2 | 1 – 2 | $25 |
| 3 | 2 – 3 | $30 |
| 4 | 3 – 4 | $35 |
| 5 | 4 – 5 | $40 |
| 6 | 5 – 6 | $50 |
| — | más de 6 | sin servicio a domicilio |

El monto que se cobra sale siempre de [src/bot/envio.js](src/bot/envio.js), no de lo que escriba la IA. Cada pin queda en la tabla `ubicaciones` de SQLite, una fila por lugar y por cliente: un pin a menos de 150 m de un lugar conocido lo actualiza. Si la orden no trae pin, el repartidor recibe el lugar más frecuente del cliente ([ubicacion_guardada.js](src/bot/ubicacion_guardada.js)).

El servicio de entregas consulta esos lugares por una API interna en el puerto 3003, protegida con `x-api-token` ([api_ubicaciones.js](src/bot/api_ubicaciones.js)):

- `GET /interno/ubicaciones/:telefono` devuelve el GPS si el cliente tiene un solo lugar, y todos sus lugares en `opciones` para que el repartidor escoja.
- `POST /interno/ubicaciones` guarda el pin que marca el repartidor.

## Después de confirmar

- **Tiempo estimado**: se calcula con lo que hay en la plancha (`GET /api/cocina/carga` de tacos-api). Para domicilio son 15 min con 0 o 1 pedido en cocina, 5 más por cada otro y más tiempo si el cliente vive lejos. Para recoger son 5 min más 5 por pedido ([tiempo_estimado.js](src/bot/tiempo_estimado.js)).
- **Transferencia**: el ticket no va a la cocina hasta que llega la captura, aunque llegue en el mismo mensaje que la confirmación ([captura_transferencia.js](src/bot/captura_transferencia.js)). Una captura sin pedido no se da por recibida.
- **Pedido adicional**: si el cliente agrega algo después de confirmar, sale un ticket adicional con su propio tiempo ([pedido_adicional.js](src/bot/pedido_adicional.js)).
- **"¿Ya viene?"**: el bot consulta el estado de la entrega y lo dice ([estado_entrega.js](src/bot/estado_entrega.js)).
- **Llamadas de WhatsApp**: si nadie contesta, el bot le escribe al cliente ([llamada_perdida.js](src/bot/llamada_perdida.js)).

## Catálogo de WhatsApp

El bot lee y escribe el catálogo real del negocio a través de su propio Chromium ([src/utilidades/catalogo_whatsapp.js](src/utilidades/catalogo_whatsapp.js)):

- El comando `precios` iguala los precios del catálogo a los de Loyverse.
- Un vigía en el anfitrión ([scripts/host/catalogo_vigia.sh](scripts/host/catalogo_vigia.sh)) revisa el catálogo cada minuto, iguala precios, conserva las categorías ("Los minis", "Antojazos"…) y republica la carta en tacos-api cuando algo cambia.
- Los carritos que el cliente arma en el catálogo llegan al bot como pedido ([carrito_whatsapp.js](src/integraciones/carrito_whatsapp.js)).
- Los productos con día propio (combo del martes, del jueves…) solo se ofrecen ese día ([agenda.js](src/utilidades/agenda.js)).

## Horario

| Día | Horario (GMT-7, `America/Hermosillo`) |
|---|---|
| Martes a domingo | 18:00 – 00:30 |
| Lunes | Cerrado |

Pasada la medianoche sigue contando como el servicio de la noche anterior. Todo el cálculo vive en [src/bot/horario.js](src/bot/horario.js). Los números de `NUMEROS_TEST` pueden usar el bot a cualquier hora.

## Consola de administración

Los números de `NUMEROS_ADMIN` manejan el bot desde WhatsApp. El primero es el admin principal y recibe el aviso de arranque. Todos reciben las ventas y los clientes que piden un humano.

| Comando | Qué hace |
|---|---|
| `!ayuda` | Lista de comandos |
| `!estado` | Estadísticas del bot |
| `!ver [número]` | Perfil y últimas líneas del cliente |
| `!limpiar [número]` | Borra el historial del cliente |
| `!pausa [número]` / `!reanudar [número]` | Pausa o reanuda el bot en ese chat |
| `!reanudartodos` | Reanuda todos los chats pausados |
| `!pausaglobal` / `!reanudarbot` | Pausa todo el bot (contesta que se acabaron los tacos) o lo regresa |
| `!reembolso [ticket]` | Reembolsa un ticket de Loyverse |
| `!difusion [mensaje]` | Manda un mensaje a todos los clientes del historial |
| `!m …`, `!o …`, `!cfo …` | Pasan el mensaje a otros agentes del ecosistema (monitor de calidad, orquestador, agente CFO) |

Cualquier cliente puede escribir `!humano` para pausar el bot en su chat y avisar a los admins.

## Tareas automáticas

[src/utilidades/autonomo.js](src/utilidades/autonomo.js), con `node-cron`:

| Cuándo | Qué |
|---|---|
| 00:35, de miércoles a lunes | Resumen de ventas de la noche anterior |
| Lunes 09:00 | Reporte semanal comparado con la semana anterior |
| Cada 30 min en horario | Alerta si pasan 90 min sin ventas |
| 23:45 en horario | Alerta si se vendieron pocos productos |
| Día 1 de cada mes, 14:00 | Retención: Gemini revisa los clientes inactivos y perdidos, diseña promociones personalizadas (máximo 20%) y manda un PDF al admin. Las promociones salen a los clientes solo si el admin responde "autorizo las promociones" |

## Modo prueba del hackatón

Un chat que escribe "Hackatón CoDi" entra a un modo de prueba de 3 horas, a cualquier hora ([src/bot/modo_prueba.js](src/bot/modo_prueba.js)). Sigue el flujo real, pero el pedido es para recoger y se paga con un cobro CoDi de $1. El ticket de Loyverse lleva la nota `PRUEBA HACKATON - NO COCINAR`: nunca se imprime, no llega a la pantalla de cocina ni a la app del repartidor y no cuenta en las ventas.

## Estructura del proyecto

```
src/
├── bot/            # index.js (cliente de WhatsApp y flujo), horario, cadena de
│                   # modelos, cuenta, envío, ubicaciones, cobro CoDi, transferencia,
│                   # pedido adicional, tiempo estimado, modo prueba, vigilante de Chrome…
├── integraciones/  # Loyverse, precios vigentes, carrito del catálogo, entregas,
│                   # links de pago (Mercado Pago / Stripe), facturación
├── datos/          # acceso a SQLite: memoria, mensajes, tickets de la sesión, ubicaciones
└── utilidades/     # tareas automáticas, retención, reportes (XLSX/PDF), catálogo de
                    # WhatsApp, configuración de Gemini, contador de tokens
scripts/            # utilidades de una sola vez y el vigía del catálogo
mcp-server/         # servidor MCP que usa el agente monitor (repositorio aparte)
tests/              # pruebas con node:test
docs/               # notas técnicas (migración a Gemini 3, activar facturación…)
datos/              # NO versionado: prompt, carta, config de Loyverse, bases de datos
```

## Puesta en marcha con Docker

[docker-compose.example.yml](docker-compose.example.yml) levanta el bot solo, sin el resto del ecosistema:

```bash
cp .env.example .env                  # llena tus llaves
mkdir -p datos logs                   # ver "Carpeta datos/"
sudo chown -R 1001:1001 datos logs    # el contenedor corre como el usuario 1001
docker compose -f docker-compose.example.yml up -d --build
```

Abre `http://localhost:3003/qr` y escanea el código con el WhatsApp que va a atender. La sesión queda en el volumen `session-data`.

> **No hay modo de simulación.** Cada orden confirmada crea un ticket real en la cuenta de Loyverse del token, y el bot le contesta a cualquiera que escriba al número vinculado. Para probar, usa un número de WhatsApp y una cuenta de Loyverse de prueba.

`docker-compose.yml` es el de producción: espera la red externa `ecosistema-net` para hablar con tacos-api por DNS de Docker.

```bash
curl -s http://localhost:3003/health    # 200 {"ok":true} con WhatsApp conectado, 503 si no
docker logs -f aragon-bot
```

Si Chromium se cae y deja candados en la sesión:

```bash
docker stop aragon-bot
docker run --rm -v <proyecto>_session-data:/data alpine \
  sh -c "rm -f /data/SingletonLock /data/SingletonCookie /data/SingletonSocket /data/DevToolsActivePort"
docker start aragon-bot
```

## Carpeta datos/

La carpeta no se versiona porque lleva la operación del negocio. El bot espera encontrar:

| Archivo | Para qué |
|---|---|
| `instrucciones.txt` | Prompt de sistema completo (la CLABE y el titular se inyectan desde el `.env`) |
| `menu.csv` | Carta con `ITEM_ID` y `VARIANT_ID` de Loyverse |
| `loyverse_config.json` | Tipos de pago (incluido `codi`), artículos de envío por zona, grupos de modificadores |
| `loyverse_item_modifiers.json` | Modificadores válidos por producto (`node scripts/obtener_modificadores_por_producto.js`) |
| `no_disponible.txt` | Productos que el bot nunca debe ofrecer |
| `descuentos.txt` | Descuentos activos |
| `coordenadas.txt` | Latitud y longitud del negocio |
| `bot_config.json` | Ruta de Chromium, carpeta de sesión, modo headless |

El bot crea solo lo demás: `conversaciones.db` (historial, perfiles, ubicaciones), `memoria_chat.json` y `token_usage.json`.

## Variables de entorno

La plantilla completa está en [.env.example](.env.example). Las principales:

| Variable | Para qué |
|---|---|
| `NUMEROS_ADMIN` | Admins, separados por coma (el primero es el principal) |
| `NUMEROS_TEST` | Números o LIDs que pueden usar el bot fuera de horario |
| `GEMINI_KEY` | Llave de Google Gemini |
| `GEMINI_MODEL`, `GEMINI_MODELOS_RESPALDO` | Modelo principal y lista ordenada de respaldos |
| `GEMINI_CACHE_EXPLICITA` | `no` apaga la caché explícita de las instrucciones (va prendida) |
| `LOYVERSE_TOKEN` | Token de la API de Loyverse |
| `TACOS_API_URL`, `TACOS_API_TOKEN` | tacos-api: cobro CoDi con pey, cocina, entregas, facturación |
| `GMAPS_RUTAS_KEY` | Google Routes API para cobrar el envío por km de ruta |
| `NEGOCIO_LAT`, `NEGOCIO_LON`, `NEGOCIO_DIRECCION` | Ubicación del negocio |
| `BANCO_CLABE`, `BANCO_NOMBRE`, `BANCO_TITULAR` | Datos para transferencias |
| `PASARELA_PAGO`, `MP_ACCESS_TOKEN`, `STRIPE_SECRET_KEY` | Links de pago: `mercadopago`, `stripe` o `none` |

## Pruebas

```bash
node --test tests/*.test.js              # toda la suite
node --test tests/cobro_codi.test.js     # un módulo
```

Son 54 archivos con `node:test`, sin dependencias extra. Los módulos puros (horario, envío, cuenta, cadena de modelos, cobro CoDi, ubicaciones…) se prueban sin red ni WhatsApp. Cinco archivos cargan la carta y necesitan `datos/loyverse_config.json` y `datos/menu.csv`: `buscar_producto_pellizcada`, `cuenta`, `domicilio_loyverse`, `pedido_adicional` y `precios_loyverse`.

## Qué pasa cuando algo falla

| Falla | Qué hace el bot |
|---|---|
| El modelo principal tarda o responde 503 | Pasa al siguiente de la cadena (30 s por intento) |
| Toda la cadena falla | Reintenta a los 5 s. Si vuelve a fallar, no le manda nada al cliente, pausa el chat y avisa a los admins |
| El modelo escribe su razonamiento en la respuesta | Se quita antes de mandarla ([fuga_razonamiento.js](src/bot/fuga_razonamiento.js)) |
| La IA suma mal | `cuenta.js` corrige subtotal, envío y total con los precios reales |
| Loyverse falla | Se registra el error y se avisa a los admins |
| pey o tacos-api no responden al cobrar con CoDi | El pedido va a la cocina y se cobra al entregar |
| Google Routes API falla | Línea recta × 1.4 |
| Chromium deja de responder | Tras 3 fallos seguidos del watchdog (un minuto), el proceso termina y Docker lo levanta de nuevo ([vigilante_chrome.js](src/bot/vigilante_chrome.js)) |
| Se pierde la sesión de WhatsApp | Nuevo QR en `/qr` |

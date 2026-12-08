# PROMPT PARA CLAUDE CODE — Optimización de costos Gemini en WhatsApp Bot

## CONTEXTO
Tengo un bot de WhatsApp para mi taquería "Tacos Aragón" en `index.js`. Usa Gemini como IA conversacional para tomar pedidos. El costo de Gemini se disparó porque estoy usando `gemini-2.5-pro` y enviando todo el contexto (instrucciones + menú + historial) como texto plano en cada llamada con `generateContent()`.

## OBJETIVO
Reducir el costo de Gemini ~95% sin cambiar el comportamiento del bot. El bot debe seguir respondiendo exactamente igual a los clientes.

## LOS 4 CAMBIOS QUE NECESITO (en orden de prioridad)

### CAMBIO 1: Cambiar modelo de `gemini-2.5-pro` a `gemini-2.0-flash`
- Busca en `index.js` donde se define el modelo (línea con `model: "gemini-2.5-pro"`)
- Cambiarlo a `model: "gemini-2.0-flash"`
- Mantener los mismos `generationConfig` (temperature, topP, topK, maxOutputTokens)

### CAMBIO 2: Mover instrucciones y menú a `systemInstruction`
- Actualmente el prompt se construye así (busca `const prompt = `):
```js
const prompt = `
    ${instrucciones}
    ${infoFull}
    --- MENÚ --- ${menuRaw}
    --- DATO INTERNO --- Nombre: "${nombreFull}" (SOLO PARA ENVÍO).
    --- HISTORIAL DE CONVERSACIÓN --- 
    ${historial[memKey]}
    --- NUEVO MENSAJE --- 
    Cliente: "${textoFull}"
    Bot:`;
```
- `instrucciones` y `menuRaw` son ESTÁTICOS (no cambian entre mensajes). Deben ir en `systemInstruction` del modelo para que Gemini los cachee.
- El modelo debe crearse así:
```js
const model = genAI.getGenerativeModel({ 
    model: "gemini-2.0-flash",
    systemInstruction: `${instrucciones}\n\n--- MENÚ ---\n${menuRaw}`,
    generationConfig: generationConfig 
});
```
- El prompt por mensaje solo debe contener lo DINÁMICO: info del contexto, nombre del cliente, historial, y mensaje actual.

### CAMBIO 3: Usar `startChat()` + `sendMessage()` en vez de `generateContent()`
- Actualmente cada llamada usa `model.generateContent(prompt)` enviando todo el historial como texto plano
- Cambiar a la API de chat de Gemini que maneja turnos internamente
- IMPORTANTE: El historial actual se guarda en `historial[memKey]` como texto plano (ej: "Cliente: hola\nBot: ¡Hola! ¿Qué se te antoja?\nCliente: 2 tacos\n...")
- Necesito convertir ese formato a el formato de `history` de Gemini:
```js
[
    { role: "user", parts: [{ text: "hola" }] },
    { role: "model", parts: [{ text: "¡Hola! ¿Qué se te antoja?" }] },
]
```
- Crear una función `convertirHistorialAChat(historialTexto)` que parsee el texto plano a formato Gemini
- El flujo debe ser:
  1. Parsear `historial[memKey]` a formato Gemini history
  2. Crear chat: `const chat = model.startChat({ history: historialParseado })`
  3. Enviar mensaje: `const result = await chat.sendMessage(mensajeActual)`
  4. Donde `mensajeActual` incluye SOLO lo dinámico: infoFull, nombreFull, textoFull
- IMPORTANTE: Si hay `imagenData` (el cliente envió imagen), `sendMessage` acepta arrays: `chat.sendMessage([textoMensaje, imagenData])`
- IMPORTANTE: Seguir guardando `historial[memKey]` en formato texto plano como antes (para compatibilidad con memoria en disco). Solo convertir a formato Gemini al momento de llamar la API.

### CAMBIO 4: Reducir MAX_HISTORIAL
- Busca `const MAX_HISTORIAL = 35000`
- Cambiarlo a `const MAX_HISTORIAL = 8000`
- La función `recortarHistorial()` ya existe y maneja esto, solo cambia el valor

## RESTRICCIONES CRÍTICAS — NO ROMPER NADA
1. El bot DEBE seguir respondiendo igual a los clientes (mismo tono, mismas reglas)
2. El formato de `historial[memKey]` en disco (texto plano "Cliente: ...\nBot: ...") NO debe cambiar — es la memoria persistente del bot
3. La función `generarResumenDeEmergencia()` también usa `model.generateContent()` — esa puede quedarse así (se llama pocas veces, no impacta costo)
4. La detección de `ORDEN CONFIRMADA`, `!humano`, `===SEPARAR===`, `!!!VENTA_JSON_INICIO!!!` debe seguir funcionando exactamente igual
5. El manejo de imágenes (`imagenData`) debe seguir funcionando
6. El timeout de 60 segundos (`conTimeout`) debe seguir aplicando
7. El retry cuando Gemini devuelve vacío debe seguir funcionando
8. NO tocar `loyverse_integration.js` — solo `index.js`
9. La guardia de horario (`estaAbierto()`) debe seguir funcionando antes de procesar mensajes
10. `notificarAdmin()`, `guardarMemoria()`, reconexión de WhatsApp — todo debe quedar igual

## VALIDACIÓN
Después de hacer los cambios:
1. Verificar que `node -c index.js` pasa sin errores
2. Buscar que no quede ninguna referencia a `gemini-2.5-pro`
3. Verificar que `systemInstruction` incluye instrucciones + menú
4. Verificar que el prompt por mensaje YA NO incluye instrucciones ni menuRaw
5. Verificar que se usa `startChat()` + `sendMessage()` en vez de `generateContent()` para mensajes de clientes
6. Verificar que el historial en disco sigue guardándose en formato texto plano

## ARCHIVOS
- Solo modificar: `index.js` (en el directorio raíz del proyecto)
- NO tocar: `loyverse_integration.js`, `instrucciones.txt`, `menu.csv`, ni nada en `datos/`

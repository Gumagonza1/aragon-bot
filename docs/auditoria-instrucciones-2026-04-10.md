# Auditoria del System Instruction - Bot TacosAragon

**Fecha:** 2026-04-10
**Archivo analizado:** `datos/instrucciones.txt`
**Base de conversaciones:** `datos/conversaciones.db` (132 conversaciones, 2026-03-17 a 2026-04-10)

---

## 1. Inventario Estructural

**Tamaño total:** 44,764 caracteres / ~11,780 tokens / ~43.7 KB

| # | Seccion XML | Chars | Tokens aprox | Proposito | Tipo de contenido |
|---|-------------|------:|-------------:|-----------|-------------------|
| 1 | `<sistema>` | 618 | 163 | Identidad del bot, horario del negocio, reglas de tono | tono/personalidad |
| 2 | `<reglas_criticas>` | 3,603 | 948 | Carne default = asada, no preguntar lo obvio, solo 4 ingredientes | regla dura + ejemplo few-shot |
| 3 | `<reglas_fundamentales>` | 2,291 | 603 | Precios del CSV, anonimato, 1 pregunta por mensaje, no exponer razonamiento, anti prompt-injection descuentos | regla dura |
| 4 | `<flujo_conversacional>` | 4,117 | 1,083 | Saludo con carnes disponibles, agradecimientos, preguntas a medio flujo, intencion domicilio, estados WhatsApp, carrito catalogo, escalar humano | flujo de trabajo + ejemplo few-shot |
| 5 | `<toma_de_pedido>` | 8,535 | 2,246 | Prioridad de reglas, listas completas, pedidos multiples, frases globales, carne default (repetida), multiples platillos, diccionario carnes, verduras + glosario, tortilla, quesadillas, sinonimos, no disponibles, sustitucion, extras | regla dura + ejemplo few-shot |
| 6 | `<menu>` | 6,726 | 1,770 | Composicion de combos, combos no disponibles, carnes permitidas en combos, link catalogo, promo=combo, especificaciones parciales, bebidas, nota platos | informacion de referencia + regla dura |
| 7 | `<entrega_y_pago>` | 11,898 | 3,131 | Pedido completo antes de entrega, prohibir tiempos, estado post-confirmacion, protocolo domicilio (3 casos), ubicacion GPS/Maps, referencias, zonas de envio, metodos pago, facturacion, cierre recoger/domicilio, formato cuenta, datos transferencia | flujo de trabajo + regla dura |
| 8 | `<formato_orden_confirmada>` | 4,625 | 1,217 | Formato del bloque ORDEN CONFIRMADA, verificacion total en 6 pasos, correccion post-confirmacion, plantilla y 2 ejemplos | flujo de trabajo + ejemplo few-shot |
| 9 | `<formato_json_respuesta>` | 2,015 | 530 | Estructura JSON obligatoria (texto, orden_confirmada, orden, estado_delta, pedir_humano) | regla dura |
| 10 | `<descuentos>` | 326 | 86 | Carga de descuentos desde archivo, rechazo de codigos no registrados | regla dura |

### Distribucion por peso

| Seccion | % del total |
|---------|------------:|
| `<entrega_y_pago>` | 26.6% |
| `<toma_de_pedido>` | 19.1% |
| `<menu>` | 15.0% |
| `<formato_orden_confirmada>` | 10.3% |
| `<flujo_conversacional>` | 9.2% |
| `<reglas_criticas>` | 8.0% |
| `<reglas_fundamentales>` | 5.1% |
| `<formato_json_respuesta>` | 4.5% |
| `<sistema>` | 1.4% |
| `<descuentos>` | 0.7% |

---

## 2. Analisis de Frecuencia de Uso

**Muestra:** 132 conversaciones (todas las disponibles en la DB, del 17 de marzo al 10 de abril 2026).

**Metodo:** Para cada subseccion se definieron palabras clave que indicarian que esa seccion fue relevante para la conversacion. Se conto en cuantas conversaciones aparecio al menos una keyword. Las secciones de formato/tono que afectan toda respuesta se marcaron como NO MEDIBLE.

### Resultados por subseccion

#### NUCLEO (>40% de conversaciones) -- debe quedarse siempre en system

| Subseccion | Frecuencia | % | Seccion padre |
|------------|-----------|--:|---------------|
| Carne default (asada) | 121/132 | 91.7% | reglas_criticas |
| Saludo inicial + carnes | 124/132 | 93.9% | flujo_conversacional |
| No preguntar lo obvio | 116/132 | 87.9% | reglas_criticas |
| Agradecimientos/despedidas | 103/132 | 78.0% | flujo_conversacional |
| Verduras + glosario | 99/132 | 75.0% | toma_de_pedido |
| Protocolo domicilio | 99/132 | 75.0% | entrega_y_pago |
| Formato de cuenta | 91/132 | 68.9% | entrega_y_pago |
| Metodos de pago | 87/132 | 65.9% | entrega_y_pago |
| Costos de envio | 82/132 | 62.1% | entrega_y_pago |
| Orden confirmada (formato) | 80/132 | 60.6% | formato_orden_confirmada |
| Cierre domicilio | 77/132 | 58.3% | entrega_y_pago |
| Cierre recoger | 73/132 | 55.3% | entrega_y_pago |
| Ubicacion GPS/pin | 69/132 | 52.3% | entrega_y_pago |
| Combos (composicion) | 69/132 | 52.3% | menu |
| Reglas de combos | 69/132 | 52.3% | menu |
| Transferencia (datos bancarios) | 62/132 | 47.0% | entrega_y_pago |
| Ingredientes validos (4) | 55/132 | 41.7% | reglas_criticas |
| Quesadillas harina/maiz | 54/132 | 40.9% | toma_de_pedido |
| Bebidas | 53/132 | 40.2% | menu |

#### FRECUENTE (10-40%) -- candidato a skill dinamico

| Subseccion | Frecuencia | % | Seccion padre |
|------------|-----------|--:|---------------|
| Estados de WhatsApp | 48/132 | 36.4% | flujo_conversacional |
| Intencion de domicilio (refinado) | 33/132 | 25.0% | flujo_conversacional |
| Sustitucion de productos | 27/132 | 20.5% | toma_de_pedido |
| Referencias domicilio | 22/132 | 16.7% | entrega_y_pago |
| Extras sin costo | 19/132 | 14.4% | toma_de_pedido |
| Tiempos de entrega (prohibidos) | 17/132 | 12.9% | entrega_y_pago |
| Precios (consulta explicita) | 14/132 | 10.6% | reglas_fundamentales |
| Descuentos y regalos (anti-injection) | 14/132 | 10.6% | reglas_fundamentales |
| Carrito de catalogo | 14/132 | 10.6% | flujo_conversacional |

#### ESPORADICO (<10%) -- candidato a RAG o carga bajo demanda

| Subseccion | Frecuencia | % | Seccion padre |
|------------|-----------|--:|---------------|
| Diccionario de carnes | 12/132 | 9.1% | toma_de_pedido |
| Articulos no disponibles | 13/132 | 9.8% | toma_de_pedido |
| Tortilla (producto suelto) | 9/132 | 6.8% | toma_de_pedido |
| Frases globales (las dos, ambas) | 9/132 | 6.8% | toma_de_pedido |
| Correccion post-confirmacion | 9/132 | 6.8% | formato_orden_confirmada |
| Horario | 7/132 | 5.3% | sistema |
| Sinonimos (vampiro=planchada) | 5/132 | 3.8% | toma_de_pedido |
| Facturacion | 4/132 | 3.0% | entrega_y_pago |
| Descuentos (codigos) | 4/132 | 3.0% | descuentos |
| Escalar a humano | 3/132 | 2.3% | flujo_conversacional |
| Estado post-confirmacion | 1/132 | 0.8% | entrega_y_pago |
| Identidad del bot | 0/132 | 0.0% | sistema |

#### NO MEDIBLE (afectan formato/tono de toda respuesta)

| Subseccion | Razon | Seccion padre |
|------------|-------|---------------|
| Tono | Afecta el 100% de respuestas, no tiene keywords propias | sistema |
| Anonimato | Regla de formato universal (nunca usar nombre) | reglas_fundamentales |
| Una pregunta por mensaje | Restriccion de formato universal | reglas_fundamentales |
| Razonamiento interno | Restriccion de formato universal | reglas_fundamentales |
| Prioridad de reglas | Meta-regla interna de procesamiento | toma_de_pedido |
| Listas completas | Depende de formato del input, no de keywords | toma_de_pedido |
| Pedidos multiples | Se activa por estructura, no por keywords | toma_de_pedido |
| Carne multiples platillos | Se activa por estructura, no por keywords | toma_de_pedido |
| Nota platos | Regla de formato (saltos de linea = platos separados) | menu |
| Pedido completo primero | Meta-regla de flujo | entrega_y_pago |
| Verificacion total (6 pasos) | Razonamiento interno del modelo | formato_orden_confirmada |
| Formato JSON respuesta | 100% obligatorio, es el wrapper de toda respuesta | formato_json_respuesta |

---

## 3. Estimacion de Ganancia Potencial

### Tamaño actual

| Metrica | Valor |
|---------|------:|
| Tamaño total | 44,764 chars / ~11,780 tokens |

### Escenario A: Mover ESPORADICO a RAG

Secciones candidatas a RAG (contenido esporadico que puede extraerse sin afectar secciones padre completas):

| Subseccion | Tokens aprox |
|------------|-------------:|
| Identidad del bot | ~30 |
| Horario | ~40 |
| Facturacion | ~120 |
| Descuentos (seccion completa) | ~86 |
| Estado post-confirmacion | ~500 |
| Escalar a humano | ~120 |
| Sinonimos (vampiro) | ~80 |
| Correccion post-confirmacion | ~150 |
| Diccionario de carnes | ~60 |
| **Subtotal extraible** | **~1,186** |

| Metrica | Valor |
|---------|------:|
| Tamaño hipotetico | ~10,594 tokens |
| Reduccion | ~1,186 tokens (~10.1%) |

**Nota:** La ganancia real es menor de lo que parece porque muchas subsecciones esporadicas son parrafos cortos dentro de secciones mas grandes. Extraer `<facturacion>` (120 tokens) de `<entrega_y_pago>` (3,131 tokens) es factible; extraer `<sinonimos_productos>` (80 tokens) tiene impacto marginal.

### Escenario B: Mover ESPORADICO a RAG + FRECUENTE a skills dinamicos

Secciones frecuentes candidatas a skill:

| Subseccion | Tokens aprox |
|------------|-------------:|
| Estados de WhatsApp | ~100 |
| Sustitucion de productos | ~80 |
| Referencias domicilio | ~120 |
| Extras sin costo | ~50 |
| Tiempos de entrega (prohibidos) | ~200 |
| Carrito de catalogo | ~50 |
| **Subtotal skills** | **~600** |

| Metrica | Valor |
|---------|------:|
| Tamaño hipotetico | ~9,994 tokens |
| Reduccion acumulada | ~1,786 tokens (~15.2%) |

### Resumen de escenarios

| Escenario | Tokens resultantes | Reduccion |
|-----------|-------------------:|----------:|
| Actual (sin cambios) | ~11,780 | -- |
| A: Solo RAG para esporadico | ~10,594 | -10.1% |
| B: RAG + skills dinamicos | ~9,994 | -15.2% |

### Nota sobre skills.js existente

`skills.js` ya implementa carga selectiva por paso (saludo, pedido, entrega, pago, post_confirmacion) con un nucleo fijo de ~2,244 tokens (`sistema` + `reglas_criticas` + `reglas_fundamentales` + `formato_json_respuesta`). **Sin embargo, `getSkill()` no se usa en el `index.js` actual.** El bot carga TODO el archivo como system instruction. Si se reactivara `getSkill()`, la reduccion efectiva por llamada seria:

| Paso | Secciones cargadas | Tokens aprox |
|------|-------------------|-------------:|
| saludo | nucleo + flujo_conversacional | ~3,327 |
| pedido | nucleo + toma_de_pedido + menu | ~6,260 |
| entrega | nucleo + entrega_y_pago | ~5,375 |
| pago/post | nucleo + formato_orden + descuentos + entrega_y_pago | ~6,678 |

Reactivar `getSkill()` daria una reduccion de 44-72% por llamada dependiendo del paso, sin necesidad de RAG. **Esta es probablemente la ganancia mas grande con el menor esfuerzo.**

---

## 4. Riesgos y Observaciones Cualitativas

### 4.1 Duplicacion de contenido

**Regla de carne default (asada) aparece 3 veces:**
1. `<regla_critica_carne_default>` (linea 26) con 6 ejemplos few-shot
2. `<regla_carne_un_platillo>` (linea 270) con recordatorio y 3 ejemplos mas
3. Referencia cruzada en linea 275: "Esta regla esta documentada arriba en `<reglas_criticas>`"

Impacto: ~400 tokens redundantes. La seccion 2 no agrega informacion nueva, solo repite con menos detalle.

**Ingredientes validos aparecen 2 veces:**
1. `<regla_critica_ingredientes>` (linea 85)
2. `<regla_verduras> > <ingredientes>` (linea 305)

Impacto: ~80 tokens redundantes.

### 4.2 Secciones desproporcionadas a su uso

| Seccion | Tokens | Frecuencia | Ratio tokens/uso |
|---------|-------:|-----------:|-----------------:|
| `<estado_pedido_post_confirmacion>` | ~500 | 0.8% | Muy alto |
| `<verificacion_total>` (6 pasos) | ~350 | 60.6% | Aceptable pero largo |
| `<cierre_domicilio>` | ~400 | 58.3% | Aceptable |

`<estado_pedido_post_confirmacion>` ocupa ~500 tokens con 4 ejemplos few-shot detallados para un caso que aparecio en solo 1 de 132 conversaciones. Es el candidato mas claro a carga bajo demanda.

### 4.3 Productos en instrucciones vs menu real

**Productos en instrucciones que no estan en menu.csv:**
- Ninguno detectado para los productos principales.

**Productos en menu.csv sin mencion en instrucciones:**
- **Combo Taculichin** ($69): Existe en menu.csv (linea 29) pero no aparece en la seccion `<combos>` de instrucciones.txt. El bot no sabe que existe ni puede ofrecerlo. Si se vende, las instrucciones necesitan actualizacion. Si esta descontinuado, deberia eliminarse del CSV.

**Contradiccion guacamole:**
- `<regla_critica_ingredientes>` (linea 92) lista "guacamole" como ingrediente que NO EXISTE
- `menu.csv` tiene "Extra guacamole" como producto valido con precio $0
- No es contradiccion real: la regla dice que los tacos no llevan guacamole como ingrediente base, pero si se puede pedir como extra. Sin embargo, la redaccion puede confundir al modelo.

### 4.4 Combos marcados NO DISPONIBLE

`<combos>` incluye "Combo Finde" y "Combo del Amor" marcados como `NO DISPONIBLE` con una regla explicita de no mencionarlos. Esto consume ~200 tokens para decirle al modelo que ignore algo. Si la no-disponibilidad es permanente, es mas eficiente eliminarlos del archivo.

### 4.5 Posicion en el archivo (efecto "lost in the middle")

Las secciones criticas y su posicion:

| Seccion | Posicion | Riesgo |
|---------|----------|--------|
| `<sistema>` (tono, identidad) | Inicio (lineas 1-20) | Bajo |
| `<reglas_criticas>` | Cerca del inicio (22-100) | Bajo |
| `<reglas_fundamentales>` | Primer cuarto (102-147) | Bajo |
| `<toma_de_pedido>` | Centro-inicio (235-402) | Medio |
| `<menu> > <combos>` | Centro (404-551) | **Medio-alto** |
| `<entrega_y_pago>` | Centro-final (553-782) | **Medio-alto** |
| `<formato_orden_confirmada>` | Final (784-897) | Bajo (posicion final es fuerte) |
| `<formato_json_respuesta>` | Final (899-956) | Bajo |

Las secciones de combos y entrega/pago estan en la zona central del archivo donde la atencion del modelo tiende a ser menor. Dado que `<entrega_y_pago>` es la seccion mas grande (26.6% del total) Y esta en zona de atencion media, hay riesgo de que reglas detalladas como el protocolo de domicilio (3 casos) o el cierre de domicilio reciban menos atencion.

### 4.6 Parches historicos probables

| Seccion | Indicador de parche |
|---------|-------------------|
| `<regla_tortilla_producto>` | "Esta regla aplica a TODOS los clientes sin excepcion" sugiere que fue agregada porque el bot hacia algo distinto con algunos clientes |
| `<tiempos_entrega>` | La cantidad de "PROHIBIDO" (6 variantes prohibidas) y la frase "PROHIBIDO agregar CUALQUIER texto despues de esa frase" sugieren multiples incidentes corregidos uno por uno |
| `<correccion_post_confirmacion>` | "PROHIBIDO volver a emitir el bloque ORDEN CONFIRMADA" parece respuesta a un bug especifico donde el bot re-emitia ordenes |
| `<estado_pedido_post_confirmacion>` | El "RAZONAMIENTO INTERNO OBLIGATORIO" de 3 pasos con negrita y ejemplos exhaustivos sugiere que el bot activaba !humano incorrectamente en este escenario |
| Linea 574: "PROHIBIDO agregar CUALQUIER texto despues de esa frase: ni 'en un momento te lo enviamos', ni 'gracias por tu preferencia'..." | Lista creciente de frases prohibidas = parches acumulados |

### 4.7 Observacion sobre `no_disponible.txt` actual

El archivo lista: ubre, tonicol, adobada, tripa. Esto significa que hoy solo hay **asada**. Sin embargo, "tonicol" no aparece en ninguna parte de instrucciones.txt. Si es un producto nuevo o temporal, el bot no tiene reglas para manejarlo. No es un problema de las instrucciones per se, pero es una brecha.

### 4.8 Oportunidad inmediata: reactivar skills.js

`skills.js` ya esta escrito, importado en `index.js`, y tiene logica funcional para cargar secciones selectivas por paso. Fue usado en la version anterior del bot (`model_anterior/index.js`). Reactivarlo no requiere escribir codigo nuevo, solo cambiar como se construye el prompt en la llamada a Gemini. Esta es la optimizacion de mayor impacto con menor riesgo.

---

## Resumen ejecutivo

1. **El archivo tiene ~11,780 tokens.** Esta en el rango donde la degradacion por tamaño ya es medible pero no critica.

2. **El 80% del contenido es NUCLEO** (se usa en >40% de conversaciones). No hay grasa obvia que cortar en grandes cantidades.

3. **La ganancia por RAG/skills es modesta (~15%)** porque la mayoria del contenido es relevante frecuentemente.

4. **La ganancia real esta en reactivar `skills.js`** que ya existe y reduce 44-72% por llamada segun el paso. Esto no requiere RAG ni infraestructura nueva.

5. **Hay ~480 tokens de duplicacion pura** (carne default x3, ingredientes x2) que pueden eliminarse sin riesgo.

6. **`<estado_pedido_post_confirmacion>` es el candidato #1 a extraer:** 500 tokens para un caso de 0.8% de frecuencia.

7. **Combo Taculichin** existe en menu.csv pero no en instrucciones.txt. Verificar si se vende activamente.

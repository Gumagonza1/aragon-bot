# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

WhatsApp ordering bot for a taco restaurant (Tacos Aragón). Customers place orders via WhatsApp; the bot uses Google Gemini AI to handle conversation and automatically registers confirmed orders in the Loyverse POS system. A separate quality-monitor process (Claude Sonnet) watches conversations in real time and alerts the admin.

## Running the Bot (Docker)

```bash
# Start bot + monitor containers
cd ~/bot-tacos && docker compose up -d
docker network connect ecosistema-net bot-tacos
docker network connect ecosistema-net bot-tacos-monitor

# Monitor logs
docker logs bot-tacos --tail 20
docker logs bot-tacos-monitor --tail 20

# Restart bot (no PM2 — runs node index.js directo via docker-init)
docker restart bot-tacos

# Rebuild after code changes
cd ~/bot-tacos && docker compose up -d --build

# Clean Chrome locks before restart if crash
docker run --rm -v bot-tacos_session-data:/data alpine sh -c "rm -f /data/SingletonLock /data/SingletonCookie /data/SingletonSocket"
```

## Utility Scripts

```bash
# Map valid modifiers per product
node utilidades/obtener_modificadores_por_producto.js

# Health-check Loyverse API connection
node utilidades/diagnosticar_loyverse.js

# Generate monthly retention report manually
node utilidades/reporte_mensual.js
```

## Architecture

### Core files

- **`index.js`** — WhatsApp client, message pipeline, AI calls, conversation memory
- **`loyverse_integration.js`** — All Loyverse POS API logic (~1,100 lines)
- **`monitor/agente_monitor.js`** — Independent quality-monitor process (Claude Sonnet via Anthropic SDK)

### Message pipeline (index.js)

```
Incoming message
  → skip if admin/status/group
  → business-hours check (Tue–Sun 6 PM–12:30 AM, GMT-7; closed Mon; after midnight it is still the previous night's service — src/bot/horario.js)
  → react 👀
  → extract media / GPS / catalog data (documents: only PDFs and images go through, e.g. a bank sending the transfer receipt as a PDF — src/bot/documento_adjunto.js, ticket 5216 on 12-dic-2026; the PDF counts as the transfer capture like an image)
  → 15-second window from the first message (src/bot/ventana_mensajes.js, Antonio 9-dic-2026): what the customer sends in that time goes in the same turn; follow-ups don't restart it, and the time spent downloading a photo or audio counts inside it. A message still being prepared at 15 s holds the turn until it's ready (at most 30 s from its arrival). A message after the turn was released opens a new window; if the AI hadn't answered yet, `turno_en_curso.js` drops that answer and replies to both together
  → Gemini AI call (model chain principal → fallbacks in a staggered race, skipping paused models; one more try 5 s later if it throws — src/bot/reintento_ia.js; retry on empty response)
  → order review (src/bot/pedido_escrito.js): a product that isn't on the menu or has no price, a meat that isn't the product's, a confirmation without products or with other products than the last bill → one more AI call with a system notice saying what failed
  → the code writes the product lines of the ORDEN CONFIRMADA from `orden.items` (the AI only writes `[PEDIDO]`)
  → if response contains "ORDEN CONFIRMADA":
      notify all admins → register receipt in Loyverse
  → send response (split on `===SEPARAR===` for multi-part messages); if the turn had a voice note, each part that can be said goes as a voice note (src/bot/respuesta_voz.js)
  → react ✅ (on AI failure the customer gets nothing — no ❌, no "tuve un problema"; if no reply went out, timeout or any other error, the chat is paused, logged in intervenciones_humanas.json and the admin is notified — src/bot/falla_ia.js, Antonio 7-dic-2026)
```

### Delivery status after confirming

When a confirmed delivery order is in the session, `servicio_adicional.contexto()` already asks the delivery service how it's going every turn. `src/bot/estado_entrega.js` turns that answer into a `🛵 CÓMO VA SU PEDIDO #N: …` line of the DATO INTERNO (EN COCINA / YA VA EN LA MOTO, ANTES ENTREGA OTRO PEDIDO / EN CAMINO / EL REPARTIDOR YA LLEGÓ / YA SE ENTREGÓ), so "¿ya viene?" gets a real answer (Antonio 7-dic-2026). Without data (pickup, delivery service down, unknown state) nothing goes and the AI uses the fixed phrase. The texts must match `<regla_critica_tiempo_post_confirmacion>` in the instructions.

### Transfer validation with Banxico's CEP (`src/bot/validar_transferencia.js`, Antonio 12-dic-2026)

With a transfer, the order used to go to the kitchen as soon as the AI said «¡Transferencia recibida!» about a customer image. Now, when the capture (image or PDF) arrives:
1. The code swaps the AI's «Transferencia recibida» for «Espera un momento mientras validamos tu transferencia 🙏» and the ticket does NOT go to the kitchen yet.
2. `comprobante_datos.js` asks Gemini (principal, then the first fallback) for the tracking key, sending bank, amount and date of the receipt.
3. `integraciones/cep_banxico.js` looks for it in Banxico's CEP (the public web form, no official API) at 1, 2 and 3 min. Two lookups per round at most (the receipt's bank and STP, which fintechs use behind the scenes). Never two requests to Banxico less than 10 s apart, even across customers. One shared session.
4. If it shows up for at least the order's total, the customer gets «¡Transferencia recibida!» plus the time estimate and the ticket goes to the kitchen.
5. If it doesn't show up by 3 min, the ticket goes to the kitchen anyway, but the bot does NOT say «recibida» (Antonio: "si la transferencia no aparece, no puede decir recibida"). It says «Ya estamos preparando tu pedido 🌮 Tu transferencia todavía no se refleja; en cuanto llegue te confirmamos». The admin is alerted, and the lookup continues at 6, 12, 20 and 30 min. If it shows up later: «¡Transferencia recibida!» plus a notice to the admin.
6. What can't be validated goes like step 5, without waiting:
   - no tracking key;
   - sent from the same bank as the receiving account, which doesn't go through SPEI;
   - a tracking key already used in another order;
   - a smaller amount;
   - Banxico asking for the captcha or answering something unexpected. It is never solved: lookups pause for 1 h.

While a transfer is validating or unconfirmed, the DATO INTERNO tells the AI it may not say «recibida». If the AI still says it, the code swaps the phrase. State lives in the `validaciones_transferencia` table of `datos/conversaciones.db`: on startup, anything still waiting for Banxico goes to the kitchen with an alert. The tracking keys there detect a receipt that was sent twice.

Gotcha: the CEP `fecha` is the day the transfer was made (Mexico City time), not its `FechaOperacion`; a Saturday transfer has Monday's operation date. Test mode (hackathon) and `CEP_VALIDAR=apagado` keep the old flow.

### Conversation memory

Stored in `datos/memoria_chat.json`, keyed by the last 10 digits of the customer's phone number. Max 35,000 characters per conversation (auto-truncated). Writes are throttled to once every 5 seconds; flushed synchronously on process exit.

Individual customer profiles are stored in `datos/clientes/<phone>.txt`.

### Order confirmation format

The AI must produce the following marker for order auto-registration to trigger:
```
✅ --- ORDEN CONFIRMADA --- ✅
```
The full block is parsed by `loyverse_integration.js` to extract items, modifiers, delivery cost, payment method, and customer phone.

### One single order list (`src/bot/pedido_escrito.js`, Antonio 8-dic-2026)

The AI no longer writes the product lines of the ORDEN CONFIRMADA. Under `🌮 PEDIDO:` it writes the mark `[PEDIDO]` and puts the list in `orden.items` (one row per product and per preparation, exact menu name, `mods` comma-separated). `preparar()` swaps the mark for `- qty name (mods)` lines, and that same list is what the bill (`[CUENTA]`) and the Loyverse ticket use, so what the customer reads is what the kitchen gets. If the AI still writes the lines, they are replaced by the code's; if it confirms without a list, the list is built from the order sheet (`estado_pedido`) and the admin is told. A row with two preparations (`2 Planchada (1 natural, 1 con todo)`) is split in two.

Before anything is sent, `revisar()` looks for: a product that isn't on the menu (`no_esta`) or matches several (`ambiguo`), a product with price 0 (`sin_precio`), a meat in the parentheses that isn't the one in the product name (`carne_distinta`), a confirmation without products (`sin_lista`), `orden_confirmada: true` with no ORDEN CONFIRMADA block in the text (`sin_bloque`) and a confirmation whose products differ from the last bill the customer saw (`no_es_la_cuenta`, kept in memory for 3 h; only compared when that bill was written by the code). With any of those the AI is asked once more with a system notice; the second answer is used only if it has fewer problems. What is still wrong goes to the admin.

The rule the AI follows (`<pedido_lo_escribe_el_codigo>`) lives in the code and is appended to the system prompt after `instrucciones.txt`; `docs/parche-prompt-pedido-escrito.patch` updates the examples of the prompt to match. `orden` is a required field of the response schema (it may be null): while it was optional, `gemini-3.1-flash-lite` wrote `[PEDIDO]` and skipped the field in 5 of 60 test confirmations (0 of 63 once required).

### Loyverse integration (`loyverse_integration.js`)

Key exported functions:
- `crearOrdenEnLoyverse(orderText, customerPhone)` — registers a new receipt
- `generarRecibo(resultado, totalPedido, numeroCliente)` — formats the WhatsApp-ready receipt (handles "paga exacto" vs "paga con $X")
- `reembolsarRecibo(receiptNumber)` — refunds a receipt via `POST /receipts/{n}/refund` (searches last 90 days, validates it's not already refunded)

Processing steps:
1. Parse order text → resolve each product name against `datos/menu.csv` (`src/integraciones/producto_menu.js`): same words → the parentheses complete the name ("Taco" + "tripa" = Taco de tripa) → the only product that contains it → the name plus an instruction ("Taco de asada sin cebolla"). It never guesses: an ambiguous name ("Agua de jamaica" without size) or one that isn't on the menu resolves to nothing. Supplies (rows without category) and the delivery items are not sellable products. There is no product or meat list in the code: a new product is a row in `menu.csv` (plus regenerating the modifier map if it has modifiers) and a restart
2. Score and select modifiers from `datos/loyverse_item_modifiers.json` (`src/integraciones/modificadores_ticket.js`, see scoring below). One option per group, except: every meat of a "revuelto" product, and every "sin …" the customer said ("sin frijol, sin picante" → both options). What has no modifier in Loyverse ("sin queso", "sin asiento") goes to the line note. A product that already names its meat ("Taco de asada", "Porción de tripa") gets no meat modifier: in Loyverse only the revueltos, "Planchada de harina", "Orden" and "Papa Rellena" have a meat group (Antonio 10-dic-2026)
   - Combos (`src/integraciones/combo_ticket.js`, Antonio 8-dic-2026): the instructions are read part by part (what goes between commas). What is for the whole combo goes as modifiers: the meat from the combos' meat group (`carne_simple`: asada, adobada or **Mixto** for "mixto asada y adobada" / "revuelto" / "asada y adobada"), every "sin …", the combo type, the drink. A part that splits an instruction among the pieces (it names a piece, a count or "lo demás" next to a meat or a vegetable: "quesadilla con todo, taco natural", "1 taco adobada, resto asada") goes to the note as written and decides no modifier. A modifier that combo doesn't have in Loyverse is not used and its text stays in the note. The piece words come from the menu (first word of the products with a meat in the name), not from a list in the code
3. Detect delivery cost → map to delivery-zone line item
4. Find or create customer by phone via Loyverse API
5. Detect payment method by regex on order text
6. POST receipt to Loyverse → return receipt number and total. A line whose product couldn't be resolved is not charged: it is written in the receipt note (`REVISAR, NO ESTA EN EL MENU: …`), returned in `sin_resolver`, and the admin gets an alert. If no receipt could be created at all, the admin is told to register the sale by hand

**Modifier scoring algorithm** (higher score wins per group):
- 1000 pts — exact match
- 100 + length — text contains full modifier name
- 50 + length — modifier name contains the search text
- 10 + length — all words of a multi-word modifier appear in text

### Monitor agent (`monitor/agente_monitor.js`)

Separate Docker container (`bot-tacos-monitor`). Uses Claude Sonnet (`claude-sonnet-4-6`) via `@anthropic-ai/sdk` with tool use. Polls `datos/memoria_chat.json` and `logs/` for changes; posts alerts/proposals to admins via WhatsApp.

Suggestions emitted by the Monitor must include few-shot examples (✅/❌) and, if the problem involves arithmetic (prices, totals, change, delivery cost), chain-of-thought steps (`PASO 1: ... PASO 2: ...`). No emojis in rule/instruction text.

Inter-process communication via JSON files in `datos/`:
- `agente_queue.json` — commands from admin to monitor
- `agente_responses.json` — monitor responses to admin
- `agente_estado.json` — last-analyzed state per conversation

### Monitor RAG (`monitor/rag.js`)

Semantic memory in **Qdrant** (collection `monitor_casos`, 1536 dim, cosine) using `gemini-embedding-001` embeddings. Every alert is indexed fire-and-forget on `encolarAlerta`; quick analysis queries top-5 similar historical cases and injects them as XML context. Fail-safe: if Qdrant or Gemini fail, the monitor logs and continues without RAG. Config via `QDRANT_URL` (defaults to `http://qdrant:6333`).

**Admin commands (via WhatsApp):**
| Command | Action |
|---------|--------|
| `!m ✅` | Apply last pending alert/proposal |
| `!m ❌` | Reject last pending alert/proposal |
| `!m reporte` | Deep analysis with tool use |
| `!m estado` | Monitor status (no AI call) |
| `!m propuestas` | List pending code proposals |
| `!m [texto]` | Free instruction to the monitor |

### Autonomous behaviors (`utilidades/autonomo.js`)

Loaded by `index.js` on startup. Runs three levels of cron-driven behavior:

- **Level 1 (scheduled):** Night sales summary at 00:35 the day after each service (Wed–Mon, covering Tue–Sun); weekly comparative report Mon 09:00
- **Level 2 (reactive):** Alert if no sales in 90 min (checked every 30 min during hours); alert if few products sold at 23:45; escalation accumulator (3+ in 10 min triggers alert)
- **Level 3 (monthly retention):** 1st of each month at 14:00 → Gemini analyzes inactive/lost customers, designs personalized promotions (≤20%), generates PDF, sends to admin. Admin replies "autorizo las promociones" → `enviarPromocionesAprobadas()` sends messages to customers.

### Optional features

- **Payment links** (`src/integraciones/payment_links.js`): Stripe (default in `docker-compose.yml` since 9-dic-2026, Antonio: "los link de pago que manda el bot cambialos por stripe"), Mercado Pago or none, by the `PASARELA_PAGO` env var (`'stripe'` | `'mercadopago'` | `'none'`). With Stripe the bot keeps no Stripe keys: it asks tacos-api `POST /api/cobros/stripe/liga {recibo: 'TA-<ticket>', monto, descripcion}` (`TACOS_API_TOKEN`), which returns Stripe's hosted payment page for the ticket total, valid 30 min. As with Mercado Pago, the ticket is already in the kitchen when the link goes out: the link decides nothing. If tacos-api gives no link, the admin is told with the reason and the customer gets no link. Back to Mercado Pago: `PASARELA_PAGO=mercadopago` in `.env` and recreate the container.
- **CoDi with pey** (`src/bot/cobro_codi.js`, Antonio 30-nov-2026, Hackatón México): `metodo_pago: 'codi'` → after the Loyverse receipt (payment type `codi` in `loyverse_config.json`) the bot asks tacos-api `POST /api/cobros/codi`, which sends the CoDi charge to the customer's bank app (or a pey link). The ticket does NOT go to the kitchen: tacos-api sends it when pey confirms the payment, tells the customer through `entregas_queue` (ids `codi-…`, also written to the chat memory) and sends the backup link at 6 min. The bot's message about the charge goes after the confirmation. If the charge can't be created, the ticket goes to the kitchen and is paid on delivery.
- **Hackathon test mode** (`src/bot/modo_prueba.js`, Antonio 30-nov-2026): a chat that writes "Hackatón CoDi" gets a fixed welcome and is served at ANY hour for 3 h (it survives a restart: the welcome in the current session of its history keeps it on). The order follows the real flow, but it's for pickup and always paid with CoDi ($1, `origen: 'prueba'` in tacos-api). The Loyverse note starts with `PRUEBA HACKATON - NO COCINAR`, which the sales views exclude. It is never printed (`mandarAImprimir` refuses test receipts), and it doesn't go to the kitchen screen or the driver app. Any phone can get in (Antonio 30-nov-2026, `modoPrueba.entrada`): the keyword also works from an admin number (which otherwise only works as the command console; while in test mode its messages go through the customer flow and `!` commands still go to the console) and from a paused chat (it resumes it). Test mode also skips the global pause, and "Hackathon CoDi" with an h also counts.
- **Voice replies** (`src/bot/respuesta_voz.js`, Antonio 14-dic-2026: "el bot contestará con voz solo cuando le manden voz primero, y es la misma respuesta que ya da, solo que convertida a voz"): when the turn has a customer voice note (`[NOTA DE VOZ]` in the turn text), each part of the reply goes as a WhatsApp voice note read by `gemini-3.8-flash-tts` with the voice **Despina** (the narrator of the hackathon video), Ogg Opus made with `ffmpeg` (installed in the Dockerfile). Still written: the bill, the ORDEN CONFIRMADA ("para la cuenta y confirmación de cuenta ahí sí no le vamos a poner voz"), links, payment data and long numbers, price lists and parts over 500 characters. `$109` is sent to the voice as "109 pesos" (never dollars). The TTS model sometimes adds words (in the hackathon video it said «con una gotita de salsa»), so `gemini-3.8-flash` listens to each note and compares it with the text before it goes out; two tries, 22 s at most (a try takes 6–8 s), then the text. The style prefix stays `[warm, friendly, Mexican Spanish]`: a "read it exactly" instruction was worse (14-dic test: 6/8 matched, twice it changed or read the instruction aloud, against 8/8). Any failure sends the text: the customer always gets the reply. The chat shows «grabando audio…» meanwhile. The history keeps the text. Both calls count in `token_usage.json`. `RESPUESTA_VOZ=apagado` turns it off.
- **Billing/facturación** (`utilidades/facturacion_bot.js`): Disabled by default. Requires `tacos-aragon-api` running separately. See `ACTIVAR_FACTURACION.md` for activation steps.

## Configuration Files

| File | Purpose |
|------|---------|
| `datos/bot_config.json` | Chrome executable path, session directory, headless flag |
| `datos/instrucciones.txt` | Full AI system prompt (~12 KB) — edit here to change bot behavior |
| `datos/menu.csv` | Menu items with Loyverse `ITEM_ID` and `VARIANT_ID` |
| `datos/loyverse_config.json` | Payment type UUIDs, delivery zones, modifier groups |
| `datos/loyverse_item_modifiers.json` | Valid modifiers per product (generated by utility scripts) |
| `datos/no_disponible.txt` | Items the bot must never suggest |
| `.env` | Runtime env vars — `NUMEROS_ADMIN`, `NUMEROS_TEST`, `GEMINI_KEY`, `ANTHROPIC_KEY`, `GEMINI_MODEL`, `QDRANT_URL`, payment gateway, billing URL. Plantilla en `.env.example`. |

## Sensitive Data (stored in `datos/`)

- `llave ia.txt` — Gemini API key (overridden by `GEMINI_KEY` env var)
- `loyverse_token.txt` — Loyverse OAuth token (overridden by `LOYVERSE_TOKEN` env var)
- `loyverse_pos_device_id.txt` — POS device ID
- `anthropic_key.txt` — Anthropic API key for MonitorBot (overridden by `ANTHROPIC_KEY` env var)
- `github_pat.txt` — GitHub PAT (never commit)
- `memoria_chat.json` — all customer chat histories

Prefer env vars in `.env` over plain-text files in production.

## Admin Controls

`NUMEROS_ADMIN` (comma-separated in `ecosystem.config.js`) defines all admin numbers. The first number is `ADMIN_PRINCIPAL` and receives startup notifications. All admins receive sale and escalation alerts.

Customer trigger `!humano` pauses the bot for that conversation and notifies all admins.

A chat is also paused when someone types from the bot's own WhatsApp ("admin respondió manualmente"). Everything this process sends is noted as the bot's own before it goes out (`src/bot/envios_propios.js` wraps `client.sendMessage`): the AI, the `entregas_queue` that tacos-api, the web page and the driver app fill, missed-call notices, promotions, admin alerts. So none of those echoes pause the chat; only a person typing does (11-dic-2026, it had paused 15 customers in one night).

## AI Models

- **Ordering bot (principal):** Gemini from `GEMINI_MODEL` (`gemini-3.8-flash` in production) via `@google/genai` (new SDK, dynamic ESM import). maxOutputTokens 8192, `thinkingLevel: 'low'`, 60s timeout. No `temperature`/`topP`/`topK`/`thinkingBudget`: Google deprecated them (Oct 2026) and new models reject them — see `src/utilidades/config_gemini.js`. System prompt in `datos/instrucciones.txt`, loaded fresh on each startup.
- **Explicit cache of the system prompt (principal only, 9-dic-2026):** `src/bot/cache_explicita.js`. The ~39k tokens of instructions were 97 % of the chat cost because the model stopped using its implicit cache in Nov 2026 (0 % cached). Now they are uploaded once (`ai.caches.create`) and each call of the principal sends `cachedContent` instead of `systemInstruction` (Google rejects both together), so those tokens are billed at a tenth. No schedule: the first call goes out with the full instructions while the cache is created in the background; it lasts 1 h and a call that finds it with less than 30 min left renews it, so it expires by itself an hour after the last customer. Fallback models still get `systemInstruction` (a cache belongs to one model). If creating or renewing fails, calls go without cache and it is retried 5 min later. If a call with the cache throws 400/403/404 (Google answers 403 `CachedContent not found` when it expired), that same call is repeated without it and the cache is dropped only if the retry worked; three dropped in a row turn it off until the next restart and the admin is told. 503s and timeouts are not the cache's: they go up to `cadena_modelos.js` as before. `GEMINI_CACHE_EXPLICITA=no` turns it off. Tested with the 38 real turns of 8-dic-2026: every call hit the cache, same step as production in 38/38, 77 % cheaper per call.
- **Ordering bot (fallbacks):** `src/bot/cadena_modelos.js`. The principal gets 30 s; on a 503 or timeout the bot tries the next model, and the conversation stays on whichever model answered. With `GEMINI_MODELOS_RESPALDO` (comma list, in order) every model gets 30 s and the order doesn't depend on the failure. Since 9-dic-2026 it is `gemini-4-hydrogen,gemini-3.1-flash-lite,gemini-4-carbon` (Antonio; from 7-dic it had been lite first): hydrogen can't use the explicit cache (no Gemini 4 model can; Google answers 400 `Explicit caching is not supported`), but Google bills the repeated prefix at a 95 % discount on its own (implicit cache). Carbon, the most expensive, stays last. With the list the models run a staggered race (Antonio 8-dic-2026): if a model hasn't answered in 12 s, the next one is asked too without dropping the first, and the first answer wins; never more than two calls at once. A 503 or a model's full 30 s passes to the next one right away only if no other call is still running; otherwise the next waits another 12 s, so an expensive model doesn't start while a cheap one can still answer (worst case with all four hung: 84 s instead of 120). A conversation fixed on a fallback starts with it and then follows the list order (principal, hydrogen, lite, carbon). `src/bot/disyuntor_modelos.js` (the circuit breaker) pauses a model for 5 min after two 503s or timeouts within 3 min, so new conversations skip it; when the pause ends a single call tests it. If every model is paused, the bot asks one anyway. Without the list, the old chain of three is used: `GEMINI_MODEL_FALLBACK` on timeout (60 s) or `GEMINI_MODEL_FALLBACK_503` on 503, then the other one (30 s). If the whole chain fails, `reintento_ia.js` runs it once more after 5 s. Never use `gemini-3.5-flash-lite` in the chat: it got large totals wrong (0/6 on 7-dic-2026).
- **Anti-injection / customer profiles:** Gemini `gemini-3.5-flash-lite` (`MODEL_AUXILIAR`) via legacy `@google/generative-ai`, `thinkingLevel: 'low'`, maxOutputTokens 4096.
- **Monitor:** Claude `claude-sonnet-4-6` via `@anthropic-ai/sdk`. Uses tool use (agentic loop) for deep analysis.
- **Monitor embeddings (RAG):** `gemini-embedding-001` (1536 dim) via `@google/genai`.

Models are overridable via `GEMINI_MODEL`, `GEMINI_MODELOS_RESPALDO`, `GEMINI_MODEL_FALLBACK` and `GEMINI_MODEL_FALLBACK_503` env vars (`nivel3_promociones.js` still uses `GEMINI_MODEL_FALLBACK_503`).

## GPS / Delivery Cost

When a customer shares a GPS location, the bot charges delivery by **route km** from the restaurant (coordinates in `datos/coordenadas.txt`), not straight line (Antonio 27-nov-2026): `src/bot/distancia_envio.js` asks Google's Routes API (car, no traffic, `GMAPS_RUTAS_KEY`, 5 s limit, cached a day per pin) and, if Google fails or there's no key, uses the straight line × 1.4. The km go through `src/bot/envio.js` (zones 1–6, $20–$40 plus 5–6 km = $50; past 6 km we don't deliver) and map to the delivery item in `datos/loyverse_config.json` under `"domicilios"`. `tacos-aragon-api/services/distancia_envio.js` and `tarifa_envio.js` are verbatim copies so web and WhatsApp charge the same.

Every pin (native location, Maps link or web) is also saved in the `ubicaciones` table of `datos/conversaciones.db` (`src/datos/ubicaciones_db.js`): one row per place per customer, linked by `mem_key` plus the real phone once resolved. A pin within 150 m of a known place updates it; anything farther is a new place. Citing one of their own location messages ("A esta ubicación") counts as sending that pin again (`cita.pinCitado`). When an order goes to the driver app without a pin in the current session, the bot sends the saved place unless the confirmation writes a different address (`src/bot/ubicacion_guardada.js`); with two or more places it sends the one with the most pins ("la de siempre" is where they order most; ties → most recent, Antonio 25-nov-2026). The driver's manual lookup (`GET /interno/ubicaciones`) still returns GPS only with exactly one place; with several it returns them in `opciones` (most frequent first, max 5) so the driver picks where to go (Antonio 26-nov-2026). The table backfills itself from history and profiles on the first start.

A customer is matched by `mem_key` (usually a WhatsApp LID) **or** by `telefono`, always stored as 10 digits without +52 (that's how the driver types it). LIDs get their phone when they show up in traffic, at order confirmation, and in a one-time background pass after WhatsApp is ready (`resolverLidAPhone`, 2 s between lookups). The delivery service uses an internal API on the bot's port 3003 (`src/bot/api_ubicaciones.js`, `x-api-token` = `TACOS_API_TOKEN`): `GET /interno/ubicaciones/:telefono` returns the GPS only if the customer has one place (plus every place in `opciones` for the driver to pick from), and `POST /interno/ubicaciones {telefono, lat, lon}` saves the driver's pin as a place.

---

## Reglas de trabajo

### Bot — comportamiento
- NUNCA mencionar el nombre del cliente en ninguna respuesta
- Facturación: SOLO si el cliente la solicitó (reactiva). Jamás preguntar proactivamente
- Artículos en `datos/no_disponible.txt`: nunca sugerirlos aunque aparezcan en el historial del cliente
- Formato de descuento en la cuenta: Subtotal → Envío → Descuento → Total (envío ANTES del descuento)

### Git / repositorio
- NO subir a git: `datos/menu_con_ids.csv`, `datos/loyverse_item_modifiers.json`, `datos/memoria_chat.json`, `datos/descuento_gracias10.json`, `datos/github_pat.txt`, `datos/anthropic_key.txt`, archivos de prueba/utilidades con tokens hardcodeados
- Sanitizar `datos/instrucciones.txt` antes de cualquier push: CLABE real → `TU_CLABE_AQUI`, banco → `TU_BANCO`, titular → `Nombre del Titular`
- Sanitizar `datos/loyverse_config.json` y `datos/menu.csv`: UUIDs reales → `XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX`
- No agregar sección "Notas de seguridad" ni alertas de seguridad al README público
- No hardcodear datos reales en el README (teléfonos, tokens, coordenadas exactas del negocio)

### Utilidades — archivos prohibidos en git
- Eliminar cualquier archivo en `utilidades/` que tenga `API_TOKEN = '...'` o `API_KEY = '...'` hardcodeado antes de cualquier push
- El token de Loyverse vive en `datos/loyverse_token.txt` — nunca en código

### Chrome / Docker — secuencia de reinicio cuando Chrome falla
1. `docker stop bot-tacos`
2. Limpiar locks del volumen de sesión:
   ```bash
   docker run --rm -v bot-tacos_session-data:/data alpine \
     sh -c "rm -f /data/SingletonLock /data/SingletonCookie /data/SingletonSocket /data/DevToolsActivePort"
   ```
3. `docker compose up -d` (o `docker start bot-tacos`)
4. Reconectar a la red: `docker network connect ecosistema-net bot-tacos` (si no persiste)

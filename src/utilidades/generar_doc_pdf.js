'use strict';
const PDFDocument = require('pdfkit');
const fs   = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '../..', 'Bot_TacosAragon_Documentacion.pdf');

const C = {
  primary: '#B8450E', secondary: '#2C3E50', accent: '#E67E22',
  text: '#2C3E50', muted: '#7F8C8D', white: '#FFFFFF',
  green: '#27AE60', blue: '#2980B9', gray: '#95A5A6',
};

function pad(str, len) {
  str = String(str);
  return str.length >= len ? str.substring(0, len) : str + ' '.repeat(len - str.length);
}

function crearPDF() {
  const doc = new PDFDocument({
    size: 'LETTER', margins: { top: 50, bottom: 50, left: 50, right: 50 },
    bufferPages: true,
    info: { Title: 'Bot Tacos Aragon — Doc Tecnica', Author: 'Tacos Aragon' }
  });
  const stream = fs.createWriteStream(OUT);
  doc.pipe(stream);

  const W = doc.page.width - 100;
  const PB = doc.page.height - 50;

  function need(h) { if (doc.y + h > PB) doc.addPage(); }

  function titulo(t) {
    need(40);
    doc.moveDown(0.5);
    doc.font('Helvetica-Bold').fontSize(15).fillColor(C.primary).text(t);
    doc.moveTo(50, doc.y).lineTo(50 + W, doc.y).strokeColor(C.accent).lineWidth(1.5).stroke();
    doc.moveDown(0.3);
    doc.font('Helvetica').fillColor(C.text);
  }

  function sub(t) {
    need(25);
    doc.moveDown(0.3);
    doc.font('Helvetica-Bold').fontSize(11).fillColor(C.secondary).text(t);
    doc.moveDown(0.15);
    doc.font('Helvetica').fillColor(C.text);
  }

  function p(t) { need(14); doc.fontSize(9.5).fillColor(C.text).text(t, { lineGap: 2 }); }
  function b(t) { need(13); doc.fontSize(9.5).fillColor(C.text).text('  •  ' + t, { lineGap: 1 }); }
  function sp() { doc.moveDown(0.2); }

  // TABLA como texto monoespaciado con columnas fijas
  function tabla(headers, rows, widths) {
    need(30);
    doc.font('Courier').fontSize(7.5);
    // Header
    let hdr = '';
    headers.forEach((h, i) => hdr += pad(h, widths[i]));
    doc.fillColor(C.primary).text(hdr);
    doc.fillColor(C.gray).text('─'.repeat(Math.min(widths.reduce((a,b)=>a+b,0), 95)));
    // Rows
    doc.fillColor(C.text);
    rows.forEach(row => {
      need(11);
      let line = '';
      row.forEach((cell, i) => line += pad(cell, widths[i]));
      doc.text(line);
    });
    doc.font('Helvetica').fontSize(9.5);
    doc.moveDown(0.3);
  }

  function code(t) {
    need(20);
    doc.font('Courier').fontSize(8).fillColor(C.secondary).text(t, { lineGap: 1 });
    doc.font('Helvetica').fontSize(9.5).fillColor(C.text);
    doc.moveDown(0.2);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PORTADA
  // ═══════════════════════════════════════════════════════════════════════════
  doc.rect(0, 0, doc.page.width, doc.page.height).fill(C.primary);
  doc.y = 200;
  doc.font('Helvetica-Bold').fontSize(42).fillColor(C.white).text('TACOS ARAGON', { align: 'center' });
  doc.moveDown(0.4);
  doc.fontSize(16).fillColor('#FFCC80').text('Bot de Pedidos por WhatsApp', { align: 'center' });
  doc.moveDown(1.5);
  doc.font('Helvetica').fontSize(13).fillColor(C.white).text('Documentacion Tecnica Completa', { align: 'center' });
  doc.moveDown(0.8);
  doc.fontSize(10).fillColor('#FFCC80').text('Arquitectura  |  Flujos  |  Stack  |  Integraciones', { align: 'center' });
  doc.y = 480;
  const fecha = new Date().toLocaleDateString('es-MX', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/Hermosillo' });
  doc.fontSize(9).fillColor(C.white).text(`Generado: ${fecha}`, { align: 'center' });
  doc.text('Culiacan, Sinaloa — GMT-7', { align: 'center' });

  // ═══════════════════════════════════════════════════════════════════════════
  // INDICE
  // ═══════════════════════════════════════════════════════════════════════════
  doc.addPage();
  doc.font('Helvetica-Bold').fontSize(18).fillColor(C.primary).text('Indice de Contenido', { align: 'center' });
  doc.moveDown(1);
  doc.font('Helvetica').fontSize(11).fillColor(C.secondary);
  [
    '1.  Vision General del Sistema',
    '2.  Stack Tecnologico',
    '3.  Arquitectura de Archivos',
    '4.  Pipeline de Mensajes',
    '5.  Inteligencia Artificial (Gemini)',
    '6.  Seguridad y Proteccion',
    '7.  Integracion Loyverse POS',
    '8.  Sistema de Memoria y Perfiles',
    '9.  Monitor de Calidad (MonitorBot)',
    '10. Comportamiento Autonomo',
    '11. Comandos de Administrador',
    '12. Funcionalidades Opcionales',
    '13. PM2 y Health Check',
    '14. Diagrama de Flujo Detallado',
    '15. Variables de Entorno',
    '16. Utilidades y Scripts',
  ].forEach(t => { doc.text(t, 80); doc.moveDown(0.15); });

  // ═══════════════════════════════════════════════════════════════════════════
  // 1. VISION GENERAL
  // ═══════════════════════════════════════════════════════════════════════════
  doc.addPage();
  titulo('1. Vision General del Sistema');
  p('Tacos Aragon Bot es un sistema integral de toma de pedidos por WhatsApp para una taqueria en Culiacan, Sinaloa. Usa Google Gemini para conversaciones naturales, toma pedidos, calcula totales con precios reales y registra ordenes en Loyverse POS automaticamente.');
  sp();
  p('Opera en produccion en Docker con WhatsApp Web.js y Chrome. Horario: de martes a domingo 18:00-00:30 (GMT-7). Cerrado el lunes.');

  sub('Capacidades principales');
  b('Conversacion natural en espanol via WhatsApp');
  b('Validacion de menu, precios y disponibilidad en tiempo real');
  b('Soporte de imagenes y ubicacion GPS (Haversine para costo de envio)');
  b('Registro automatico en Loyverse POS (recibos, clientes, modificadores)');
  b('Perfiles de cliente persistentes — recuerda preferencias entre visitas');
  b('Monitor de calidad independiente (Claude Sonnet via Anthropic SDK)');
  b('Reportes autonomos: cierre nocturno, comparativo semanal, retencion mensual con IA');
  b('Deteccion y bloqueo de prompt injection (doble capa)');
  b('Links de pago opcionales (Mercado Pago / Stripe)');
  b('Difusion masiva y promociones personalizadas con IA');
  b('Health check HTTP para monitoreo externo del orquestador');

  // ═══════════════════════════════════════════════════════════════════════════
  // 2. STACK
  // ═══════════════════════════════════════════════════════════════════════════
  titulo('2. Stack Tecnologico');

  sub('Dependencias principales');
  tabla(
    ['Paquete', 'Version', 'Proposito'],
    [
      ['whatsapp-web.js', 'github:main', 'Cliente WhatsApp (Puppeteer+Chrome)'],
      ['@google/generative-ai', '^0.24.1', 'SDK Google Gemini (IA)'],
      ['@anthropic-ai/sdk', '^0.78.0', 'SDK Anthropic Claude (Monitor)'],
      ['better-sqlite3', '^12.8.0', 'SQLite (memoria, perfiles, msgs)'],
      ['node-cron', '^4.2.1', 'Tareas programadas (crons)'],
      ['pdfkit', '^0.17.2', 'Generacion de PDFs'],
      ['mercadopago', '^2.12.0', 'SDK Mercado Pago (pago)'],
      ['stripe', '^20.4.1', 'SDK Stripe (pago alternativo)'],
    ],
    [28, 15, 50]
  );

  sub('Servicios externos');
  tabla(
    ['Servicio', 'Modelo/API', 'Uso'],
    [
      ['Google Gemini', 'gemini-2.5-flash', 'IA: pedidos, perfiles, reportes'],
      ['Anthropic Claude', 'claude-sonnet-4-6', 'Monitor calidad (tool use)'],
      ['Loyverse POS', 'REST API v1.0', 'Recibos, productos, clientes'],
      ['WhatsApp', 'Web.js + Chrome', 'Canal de comunicacion'],
    ],
    [20, 20, 50]
  );

  sub('Infraestructura');
  b('SO: Windows Server 2022 Datacenter');
  b('Gestor de procesos: PM2 (ecosystem.config.js)');
  b('Navegador: Google Chrome (no headless por defecto)');
  b('Sesion WhatsApp: C:\\SesionBot (persistente)');
  b('Base de datos: SQLite WAL mode (conversaciones.db + mensajes.db)');
  b('Timezone forzada: America/Hermosillo (GMT-7)');

  // ═══════════════════════════════════════════════════════════════════════════
  // 3. ARQUITECTURA
  // ═══════════════════════════════════════════════════════════════════════════
  titulo('3. Arquitectura de Archivos');

  sub('Archivos principales');
  tabla(
    ['Archivo', 'Lineas', 'Responsabilidad'],
    [
      ['index.js', '~1470', 'Bot principal: WA, pipeline, IA, admin'],
      ['loyverse_integration.js', '~1100', 'Loyverse POS (recibos, matching)'],
      ['skills.js', '~90', 'Parser XML instrucciones (skills)'],
      ['estado_pedido.js', '~120', 'Estado JSON por conversacion'],
      ['monitor/agente_monitor.js', '~600', 'Monitor calidad (Claude Sonnet)'],
      ['datos/memoria_db.js', '~100', 'SQLite: conversaciones, perfiles'],
      ['datos/mensajes_db.js', '~150', 'SQLite: cola monitor-bot, CFO'],
      ['utilidades/autonomo.js', '~250', 'Crons: nocturno, alertas, retencion'],
      ['utilidades/payment_links.js', '~90', 'Links de pago (MP/Stripe)'],
    ],
    [30, 7, 55]
  );

  sub('Archivos de configuracion (datos/)');
  tabla(
    ['Archivo', 'Proposito'],
    [
      ['instrucciones.txt', 'System prompt de Gemini (~12 KB, XML tags)'],
      ['menu.csv', 'Menu: Handle, Nombre, Categoria, Precio, IDs'],
      ['loyverse_config.json', 'Payment types, zonas domicilio, modificadores'],
      ['no_disponible.txt', 'Articulos agotados (lectura fresca cada mensaje)'],
      ['coordenadas.txt', 'Lat,Lon del negocio (calculo distancia GPS)'],
    ],
    [28, 62]
  );

  sub('Bases de datos SQLite');
  b('conversaciones.db — tablas: conversaciones, perfiles, estados_pedido');
  b('mensajes.db — tablas: mensajes_queue, mensajes_responses, solicitudes_cfo');
  b('Ambas usan WAL mode para lecturas concurrentes (bot + monitor en paralelo)');

  // ═══════════════════════════════════════════════════════════════════════════
  // 4. PIPELINE
  // ═══════════════════════════════════════════════════════════════════════════
  doc.addPage();
  titulo('4. Pipeline de Mensajes');
  p('Cada mensaje entrante de WhatsApp pasa por esta cadena de decisiones:');
  sp();

  tabla(
    ['Paso', 'Accion'],
    [
      ['1. Recepcion', 'whatsapp-web.js emite evento message_create'],
      ['2. msg.fromMe?', 'SI → detectar admin manual (pausa) o !bot (reactivar)'],
      ['3. esAdmin?', 'SI → procesar comandos (!, !m, !cfo, !o) → FIN'],
      ['4. Pausado?', 'SI (pausado, status, grupo) → ignorar → FIN'],
      ['5. Tipo?', 'SI (audio, video, sticker, doc, vcard) → ignorar → FIN'],
      ['6. Abierto?', 'NO → mensaje "cerrado" (cooldown 30min) → FIN'],
      ['7. Visto', 'React con emoji 👀'],
      ['8. Buffer', 'Acumular texto+GPS+imagen+carrito en buzon (15 seg)'],
      ['9. Clasif.', 'Gemini Flash detecta prompt injection (en paralelo)'],
      ['10. Fin buf', 'Consolidar buzon. React ⏳ procesando'],
      ['11. Inject?', 'SI → bloquear + notificar admin → FIN'],
      ['12. Prompt', 'info + GPS + perfil + estado + historial + skills + menu'],
      ['13. Gemini', 'generateContent() con timeout 60s, retry si vacio'],
      ['14. !humano?', 'SI → pausar + resumen IA + notificar admins → FIN'],
      ['15. ORDEN?', 'SI → Loyverse + link pago + factura + perfil'],
      ['16. Enviar', 'Split por ===SEPARAR=== con 800ms delay entre partes'],
      ['17. Guardar', 'Historial + estado → SQLite (sincrono). React ✅'],
    ],
    [12, 80]
  );

  // ═══════════════════════════════════════════════════════════════════════════
  // 5. IA
  // ═══════════════════════════════════════════════════════════════════════════
  titulo('5. Inteligencia Artificial — Gemini');

  sub('Modelo principal (toma de pedidos)');
  b('Modelo: GEMINI_MODEL del .env | thinkingLevel: low | maxTokens: 8192 (sin temperature, topP ni topK; Google los dio de baja)');
  b('System instruction: instrucciones.txt (~12 KB en XML tags) + menu CSV filtrado (sin UUIDs)');
  b('Se reconstruye cada 2 horas al sincronizar precios desde Loyverse API');

  sub('Modelo auxiliar (Flash)');
  b('Modelo: gemini-3.5-flash-lite | thinkingLevel: low | maxTokens: 4096');
  b('Usos: clasificador de prompt injection, generacion de perfiles, resumenes de emergencia');

  sub('Composicion del prompt (por turno)');
  tabla(
    ['Seccion', 'Contenido'],
    [
      ['Info contextual', 'GPS, carrito, imagen adjunta, estado citado'],
      ['No disponible', 'Lista de articulos agotados (lectura fresca)'],
      ['Dato interno', 'Nombre contacto, caso A (zona), estado descuento'],
      ['Perfil cliente', 'Historial visitas, preferencias, tipo entrega'],
      ['Estado pedido', 'JSON: productos, modalidad, GPS, total, pago'],
      ['Historial', 'Hasta 20,000 caracteres (recortado por lineas)'],
      ['Mensaje', 'Texto sanitizado entre <MENSAJE>...</FIN_MENSAJE>'],
      ['Skills', 'Seccion relevante de instrucciones.txt segun paso'],
      ['Menu precios', 'CSV filtrado: Handle, Nombre, Categoria, Precio'],
    ],
    [18, 72]
  );

  sub('Deteccion de orden confirmada');
  p('Cuando Gemini responde con el marcador "ORDEN CONFIRMADA", se dispara:');
  b('1. Notificar a todos los admins con texto completo');
  b('2. Deduplicar (ventana de 2 minutos por chat)');
  b('3. Extraer JSON estructurado (!!!VENTA_JSON_INICIO!!!)');
  b('4. Registrar recibo en Loyverse POS');
  b('5. Generar link de pago si el metodo fue "link de pago"');
  b('6. Solicitar datos fiscales si el cliente menciono "factura"');
  b('7. Actualizar perfil del cliente (async, no bloquea)');

  // ═══════════════════════════════════════════════════════════════════════════
  // 6. SEGURIDAD
  // ═══════════════════════════════════════════════════════════════════════════
  titulo('6. Seguridad y Proteccion');

  sub('Anti prompt injection (doble capa)');
  b('Capa 1 — Sanitizacion: bloquea separadores internos, prefijos falsos (Bot:, Cliente:)');
  b('  Bloquea keywords de override (SYSTEM, IGNORE, FORGET). Limite 1,000 chars por mensaje');
  b('Capa 2 — Clasificador IA: Gemini Flash analiza en paralelo al buffer de 15s');
  b('  Fail-open: si Flash falla, no bloquea. Si detecta: bloquea + notifica admin');

  sub('Proteccion de proceso');
  b('uncaughtException y unhandledRejection capturados — nunca matan el proceso');
  b('Boot timeout: si WhatsApp no conecta en 3 minutos → PM2 reinicia');
  b('Watchdog interno: cada 20s verifica Chrome/WA vivos');
  b('Reconnexion: client.on("disconnected") → exit(1) → PM2 reinicia automaticamente');
  b('Limpieza de Chrome al arrancar: mata colgados + borra locks de sesion');

  sub('Datos sensibles');
  b('API keys en env vars (ecosystem.config.js) con fallback a archivos en datos/');
  b('Pre-push obligatorio: sanitizar CLABE, banco, titular, UUIDs de Loyverse');

  // ═══════════════════════════════════════════════════════════════════════════
  // 7. LOYVERSE
  // ═══════════════════════════════════════════════════════════════════════════
  titulo('7. Integracion Loyverse POS');
  p('El modulo loyverse_integration.js (~1,100 lineas) registra cada orden confirmada como recibo.');
  sp();

  sub('Flujo de crearOrdenEnLoyverse()');
  b('1. Parsear texto de la orden → productos, cantidades, modificadores');
  b('2. Matchear nombres contra menu.csv (por ITEM_ID y VARIANT_ID)');
  b('3. Seleccionar modificadores con algoritmo de scoring');
  b('4. Detectar domicilio → mapear a zona de envio en loyverse_config.json');
  b('5. Buscar o crear cliente por numero de telefono');
  b('6. Detectar metodo de pago por regex');
  b('7. POST /v1.0/receipts → numero de recibo y total');

  sub('Algoritmo de scoring de modificadores');
  tabla(
    ['Puntuacion', 'Condicion'],
    [
      ['1000 pts', 'Match exacto (nombre identico)'],
      ['100 + len', 'El texto contiene el nombre completo del modificador'],
      ['50 + len', 'El nombre del modificador contiene el texto de busqueda'],
      ['10 + len', 'Todas las palabras del modificador aparecen en el texto'],
    ],
    [14, 76]
  );

  b('Precios sincronizados automaticamente cada 2h desde GET /v1.0/items?limit=250');

  // ═══════════════════════════════════════════════════════════════════════════
  // 8. MEMORIA
  // ═══════════════════════════════════════════════════════════════════════════
  titulo('8. Sistema de Memoria y Perfiles');

  sub('Memoria de conversacion');
  b('Almacenada en SQLite (conversaciones.db, tabla "conversaciones")');
  b('Clave: ultimos 10 digitos del telefono del cliente');
  b('Limite: 20,000 caracteres por conversacion (auto-recortado por lineas completas)');
  b('Separador de sesion: si pasan mas de 3 horas → marca para no retomar pedidos anteriores');

  sub('Perfiles de cliente');
  p('Despues de cada orden confirmada, Gemini Flash genera/actualiza un perfil:');
  sp();
  code('CLIENTE: 6671234567 | ULTIMA_VISITA: 28/03/2026 | PEDIDOS: 5\nFRECUENTES: tacos asada, quesadillas | CARNE: asada\nENTREGA: domicilio | PAGO: transferencia\nOBS: col. Buenos Aires, pide entre 8-9 PM');
  p('Se inyecta en cada prompt para personalizar la atencion sin que el cliente lo note.');

  sub('Estado del pedido (JSON)');
  p('estado_pedido.js mantiene un JSON estructurado: productos, modalidad, GPS, distancia, costo envio, total, metodo de pago. Se actualiza con regex de cada respuesta de Gemini y se inyecta como fuente de verdad ante truncamiento del historial.');

  // ═══════════════════════════════════════════════════════════════════════════
  // 9. MONITOR
  // ═══════════════════════════════════════════════════════════════════════════
  titulo('9. Monitor de Calidad (MonitorBot)');
  p('Proceso PM2 independiente usando Claude Sonnet (claude-sonnet-4-6) via @anthropic-ai/sdk. Monitorea conversaciones en tiempo real, propone cambios a codigo, analisis profundo con tool use (bucle agentico).');
  sp();
  p('Comunicacion inter-proceso via SQLite (mensajes.db): queue de mensajes, responses del admin, solicitudes al CFO.');
  sp();

  sub('Comandos del admin via WhatsApp');
  tabla(
    ['Comando', 'Accion'],
    [
      ['!m [texto]', 'Pregunta o instruccion libre al monitor'],
      ['!m si / !m no', 'Aplicar o rechazar ultima alerta/propuesta'],
      ['!m reporte', 'Analisis profundo inmediato con tool use'],
      ['!m estado', 'Estado del monitor (sin llamada a IA)'],
      ['!m propuestas', 'Lista de propuestas de codigo pendientes'],
      ['!m reiniciar', 'Reinicia TacosAragon via PM2'],
    ],
    [18, 72]
  );

  // ═══════════════════════════════════════════════════════════════════════════
  // 10. AUTONOMO
  // ═══════════════════════════════════════════════════════════════════════════
  titulo('10. Comportamiento Autonomo');

  sub('Nivel 1 — Crons programados');
  b('23:45 mar,jue-dom → Resumen nocturno (total ventas, pedidos, top productos)');
  b('Lunes 09:00 → Reporte comparativo semanal vs semana anterior');

  sub('Nivel 2 — Alertas reactivas');
  b('Cada 30 min en horario → alerta si no hay ventas en 90 minutos');
  b('23:15 mar,jue-dom → alerta si pocos productos distintos vendidos');
  b('Acumulador: 3+ escalaciones (!humano) en 10 minutos → alerta critica');

  sub('Nivel 3 — Retencion mensual con IA');
  b('1ro del mes 14:00 → obtiene recibos de 60 dias en Loyverse');
  b('Clasifica: inactivo (14-29 dias sin pedido) | perdido (30+ dias)');
  b('Gemini disena promocion personalizada (maximo 20% descuento)');
  b('Genera PDF con reporte → envia al admin por WhatsApp');
  b('Admin responde "autorizo las promociones" → envio automatico a clientes');

  // ═══════════════════════════════════════════════════════════════════════════
  // 11. COMANDOS
  // ═══════════════════════════════════════════════════════════════════════════
  titulo('11. Comandos de Administrador');
  p('Los numeros en NUMEROS_ADMIN tienen acceso a comandos via WhatsApp:');
  sp();

  tabla(
    ['Comando', 'Descripcion'],
    [
      ['!ayuda', 'Lista todos los comandos disponibles'],
      ['!estado', 'Conversaciones, perfiles, pausados, uptime, horario'],
      ['!ver [numero]', 'Ver perfil y ultimas lineas del cliente'],
      ['!limpiar [numero]', 'Borrar historial de conversacion'],
      ['!pausa [numero]', 'Pausar bot para ese cliente (atencion humana)'],
      ['!reanudar [numero]', 'Reanudar bot y limpiar historial'],
      ['!difusion [msg]', 'Enviar mensaje masivo (1.2s entre envios)'],
      ['!bot', 'Reactivar bot (se envia AL cliente, no al admin)'],
      ['!cfo [sub]', 'Agente CFO: impuestos / pyl / balance / chat'],
      ['!o aprobar/rechazar N', 'Responder a propuestas del Orquestador'],
    ],
    [24, 66]
  );

  b('Trigger !humano (cliente o IA): pausa bot + resumen IA + notifica a todos los admins');

  // ═══════════════════════════════════════════════════════════════════════════
  // 12. OPCIONALES
  // ═══════════════════════════════════════════════════════════════════════════
  titulo('12. Funcionalidades Opcionales');

  sub('Links de pago (payment_links.js)');
  b('Variable PASARELA_PAGO: "mercadopago" | "stripe" | "none" (default)');
  b('Se genera automaticamente cuando la orden confirmada indica "link de pago"');

  sub('GPS y zonas de domicilio');
  b('Ubicacion nativa de WhatsApp → formula Haversine → zona (10, 15, 20, 25, 30, 35 pesos)');
  b('"Caso A": si el nombre del contacto incluye un numero de zona, se usa directamente');

  sub('Descuentos con codigo');
  b('Uso unico por cliente. Estado inyectado al prompt. Persistido en JSON.');

  sub('Facturacion');
  b('Desactivada por defecto. Requiere tacos-aragon-api corriendo. Ver ACTIVAR_FACTURACION.md');

  // ═══════════════════════════════════════════════════════════════════════════
  // 13. PM2
  // ═══════════════════════════════════════════════════════════════════════════
  titulo('13. PM2 y Health Check');

  tabla(
    ['Proceso', 'Script', 'Max Restarts', 'Delay'],
    [
      ['TacosAragon', 'index.js', '10', '5,000 ms'],
      ['MonitorBot', 'monitor/agente_monitor.js', '10', '8,000 ms'],
    ],
    [16, 32, 15, 12]
  );

  sub('Secuencia de reinicio (cuando Chrome falla)');
  code('1. pm2 stop TacosAragon\n2. taskkill /F /IM chrome.exe\n3. del C:\\SesionBot\\SingletonLock SingletonCookie SingletonSocket\n4. pm2 start TacosAragon');

  sub('Health check HTTP');
  b('Puerto configurable (WA_HEALTH_PORT, default 3003)');
  b('GET /health → 200 {"ok":true,"wa":"connected"} si WhatsApp conectado');
  b('GET /health → 503 {"ok":false,"wa":"disconnected"} si no');

  // ═══════════════════════════════════════════════════════════════════════════
  // 14. DIAGRAMA DE FLUJO
  // ═══════════════════════════════════════════════════════════════════════════
  doc.addPage();
  titulo('14. Diagrama de Flujo — Arbol de Decisiones');
  p('Representacion completa del flujo de un mensaje entrante:');
  sp();

  doc.font('Courier').fontSize(7.5).fillColor(C.text);

  const diagrama = [
    '              ┌─────────────────────────────────┐',
    '              │   MENSAJE ENTRANTE (WhatsApp)    │',
    '              └────────────────┬──────────────────┘',
    '                               │',
    '                       ◆ msg.fromMe? ◆───── SI → admin / !bot / pausar',
    '                               │ NO',
    '                       ◆ esAdmin? ◆──────── SI → comandos !, !m, !cfo',
    '                               │ NO',
    '                       ◆ Pausado/Grupo? ◆── SI → ignorar',
    '                               │ NO',
    '                       ◆ Tipo ignorado? ◆── SI → ignorar',
    '                               │ NO',
    '                       ◆ estaAbierto()? ◆── NO → msg cerrado (30min)',
    '                               │ SI',
    '              ┌─────────────────────────────────┐',
    '              │  React 👀 + Buffer 15s + Extraer │',
    '              │  (texto, GPS, imagen, carrito)   │',
    '              └────────────────┬──────────────────┘',
    '                               │',
    '              ┌─────────────────────────────────┐',
    '              │  Clasificador injection (||elo)  │',
    '              └────────────────┬──────────────────┘',
    '                               │',
    '                       ◆ Injection? ◆────── SI → bloquear + admin',
    '                               │ NO',
    '              ┌─────────────────────────────────┐',
    '              │  Construir prompt completo       │',
    '              │  (perfil+estado+hist+skills+menu)│',
    '              └────────────────┬──────────────────┘',
    '                               │',
    '              ┌─────────────────────────────────┐',
    '              │  Gemini generateContent (60s)    │',
    '              └────────────────┬──────────────────┘',
    '                               │',
    '                       ◆ Vacio? ◆──────── SI → retry 1x → error',
    '                               │ NO',
    '                       ◆ !humano? ◆────── SI → pausar + admins',
    '                               │ NO',
    '                       ◆ ORDEN? ◆──────── SI → Loyverse + pago',
    '                               │               + factura + perfil',
    '              ┌─────────────────────────────────┐',
    '              │  Enviar (split ===SEPARAR===)    │',
    '              └────────────────┬──────────────────┘',
    '                               │',
    '              ┌─────────────────────────────────┐',
    '              │  React ✅ + Guardar SQLite       │',
    '              └─────────────────────────────────┘',
  ];

  diagrama.forEach(line => {
    need(10);
    doc.text(line);
  });

  doc.font('Helvetica').fontSize(9.5).fillColor(C.text);

  // ═══════════════════════════════════════════════════════════════════════════
  // 15. VARIABLES
  // ═══════════════════════════════════════════════════════════════════════════
  doc.addPage();
  titulo('15. Variables de Entorno');
  p('Todas se definen en ecosystem.config.js (no se sube a git). El bot usa env vars con fallback:');
  sp();

  tabla(
    ['Variable', 'Proposito', 'Fallback'],
    [
      ['NUMEROS_ADMIN', 'Telefonos admin (coma)', 'Default hardcoded'],
      ['GEMINI_KEY', 'API key de Gemini', '(solo variable de entorno)'],
      ['GEMINI_MODEL', 'Modelo de Gemini', 'gemini-2.5-flash'],
      ['LOYVERSE_TOKEN', 'OAuth token Loyverse', 'datos/loyverse_token.txt'],
      ['BANCO_CLABE', 'CLABE transferencias', 'Placeholder'],
      ['BANCO_NOMBRE', 'Nombre del banco', 'Placeholder'],
      ['BANCO_TITULAR', 'Titular de cuenta', 'Placeholder'],
      ['NEGOCIO_LAT/LON', 'Coordenadas negocio', 'datos/coordenadas.txt'],
      ['NEGOCIO_DIRECCION', 'Direccion negocio', 'datos/ubicacion.txt'],
      ['CHROME_PATH', 'Ruta Chrome.exe', 'bot_config.json'],
      ['SESSION_DIR', 'Dir sesion WhatsApp', 'bot_config.json'],
      ['WA_HEALTH_PORT', 'Puerto health check', '3003'],
      ['PASARELA_PAGO', 'none|mercadopago|stripe', 'none'],
      ['ANTHROPIC_KEY', 'Key para MonitorBot', 'datos/anthropic_key.txt'],
      ['LOG_LEVEL', 'debug|info|error', 'info'],
    ],
    [20, 28, 25]
  );

  // ═══════════════════════════════════════════════════════════════════════════
  // 16. UTILIDADES
  // ═══════════════════════════════════════════════════════════════════════════
  titulo('16. Utilidades y Scripts');

  tabla(
    ['Script', 'Proposito'],
    [
      ['obtener_modificadores_por_producto.js', 'Genera mapa de modificadores validos por producto'],
      ['diagnosticar_loyverse.js', 'Health-check de conexion a API Loyverse'],
      ['reporte_mensual.js', 'Genera reporte mensual de ventas manualmente'],
      ['obtener_clientes_tipo.js', 'Obtiene IDs de clientes tipo (DOM/REC)'],
      ['obtener_pos_devices.js', 'Lista PDVs disponibles en Loyverse'],
      ['migrar_a_sqlite.js', 'Migra datos de JSON a SQLite'],
    ],
    [40, 52]
  );

  // ═══════════════════════════════════════════════════════════════════════════
  // PIE DE PAGINA
  // ═══════════════════════════════════════════════════════════════════════════
  const pages = doc.bufferedPageRange();
  for (let i = 1; i < pages.count; i++) {
    doc.switchToPage(i);
    doc.fontSize(7).fillColor(C.muted)
       .text(`Tacos Aragon Bot — Documentacion Tecnica  |  Pagina ${i} de ${pages.count - 1}`,
             50, doc.page.height - 35, { width: W, align: 'center' });
  }

  doc.end();
  return new Promise((resolve, reject) => {
    stream.on('finish', () => { console.log(`✅ PDF generado: ${OUT}`); resolve(OUT); });
    stream.on('error', reject);
  });
}

crearPDF().catch(e => { console.error(e); process.exit(1); });

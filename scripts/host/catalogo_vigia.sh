#!/usr/bin/env bash
# Vigila el catálogo de WhatsApp y republica la carta cuando algo cambia.
#
# POR QUÉ NO ES UN WEBHOOK: WhatsApp no manda avisos del catálogo de una cuenta
# de negocio pequeña. La Graph API responde "(#10) This operation can not be
# performed on SMB business type" y no hay suscripción que valga; por eso todo
# esto entra por el Chrome del bot. Lo más cercano a un evento es preguntar
# seguido y publicar solo cuando de verdad cambió algo.
#
# La comparación es contra la carta YA PUBLICADA, no contra un archivo de
# estado: así, si alguien borra la carta o exporta a mano, esto se entera solo.
#
# Qué detecta: foto nueva, precio, nombre, descripción, producto agregado o
# quitado, escondido o de vuelta, y el acomodo de las categorías.
#
# Antes de revisar, iguala los precios del catálogo a los de Loyverse, que son
# los buenos (`catalogo.sh precios`). Si cambia alguno, la revisión de abajo lo
# ve como cualquier otro cambio y republica la carta para la página y Rappi.
#
# Corre CADA MINUTO por cron (antes cada 10): lo que se esconde en WhatsApp
# tiene que dejar de venderse en Rappi pronto, y de aquí sale hacia allá.
# Cada revisión es una consulta al catálogo (~1.5 s); bajar fotos solo pasa
# cuando algo cambió. Los precios, que preguntan a Loyverse, se igualan solo
# en los minutos que terminan en 0.
#
# Las categorías (las colecciones de WhatsApp) también se preguntan solo en
# los minutos que terminan en 0; en los demás se comparan las guardadas en la
# última lectura buena. El 18-nov-2026 WhatsApp empezó a contestar esa
# consulta con error, y preguntar menos es lo más barato de descartar. Lo que
# corre prisa, un producto escondido o agotado, se sigue viendo cada minuto.
#
# Al publicar, copia la carta a tacos-api en ese momento (carta_a_rappi.sh) en
# vez de esperar su cron de 5 minutos; el vigilante de Rappi la lee cada 10 s.
#
# Se instala copiándolo a la carpeta de scripts del servidor (la que llama el
# cron); este archivo del repo es la fuente.
set -uo pipefail

REPO="${REPO_BOT:-$HOME/bot-tacos}"
CONTENEDOR="${CONTENEDOR_BOT:-bot-tacos}"

# Publica directo al sitio en producción.
DESTINO_CARTA="${DESTINO_CARTA:-$HOME/tacos-aragon-web/datos/menu}"

# Aviso por Telegram de lo que se publicó. AVISAR=0 lo apaga.
AVISAR="${AVISAR:-1}"
ENVIAR_TELEGRAM="${ENVIAR_TELEGRAM:-$HOME/.claude/scripts/telegram-send.sh}"

# La copia de la carta a tacos-api, que la lleva a Rappi.
CARTA_A_RAPPI="${CARTA_A_RAPPI:-$HOME/scripts/carta_a_rappi.sh}"

# Cada cuántos minutos se igualan los precios a Loyverse.
PRECIOS_CADA_MIN="${PRECIOS_CADA_MIN:-10}"

# Lo último que el igualador de precios avisó sin cambiar (ver abajo).
AVISOS_PRECIOS="${AVISOS_PRECIOS:-${XDG_STATE_HOME:-$HOME/.local/state}/catalogo-vigia/avisos_precios.txt}"

# Cada cuántos minutos se le preguntan las categorías a WhatsApp.
CATEGORIAS_CADA_MIN="${CATEGORIAS_CADA_MIN:-10}"

# El comando `revisar` sale con esto cuando hay algo que republicar. No es 1:
# ese lo devuelve cualquier error, y confundirlos convertiría un WhatsApp caído
# en "cambió el menú" y dispararía una exportación condenada a fallar.
HAY_CAMBIOS=10

marca() { TZ=America/Hermosillo date '+%Y-%m-%d %H:%M:%S %Z'; }

if ! docker inspect -f '{{.State.Running}}' "$CONTENEDOR" 2>/dev/null | grep -q true; then
    # Sin ruido: el bot se reinicia de vez en cuando y no es noticia.
    exit 0
fi

# Una vuelta a la vez: si la anterior sigue bajando fotos, esta se salta.
exec 9>/var/lock/catalogo-vigia.lock
flock -n 9 || exit 0

# Un Loyverse caído no detiene la revisión: se avisa y se sigue.
codigo_precios=0
corrieron_precios=0
precios=""
if [ $((10#$(date +%M) % PRECIOS_CADA_MIN)) -eq 0 ]; then
    precios="$("$REPO/scripts/catalogo.sh" precios 2>&1)"
    codigo_precios=$?
    corrieron_precios=1
fi
if [ "$codigo_precios" -eq "$HAY_CAMBIOS" ]; then
    echo "───────── $(marca) ─────────"
    echo "Precios igualados a Loyverse:"
    echo "$precios" | sed 's/^/  /'
elif [ "$codigo_precios" -ne 0 ]; then
    echo "───────── $(marca) ─────────"
    echo "⚠️  no se pudieron igualar los precios a Loyverse (código $codigo_precios)"
    echo "$precios"
fi

# Lo que el igualador no se atrevió a cambiar (precio de oferta, salto raro,
# producto visible sin ligar) sale con código 0 y antes se tiraba: del 2 al
# 4-dic-2026 las tortillas se vendieron en WhatsApp al precio viejo y nadie se
# enteró. Se anota y se avisa por Telegram una vez por contenido, no cada
# 10 minutos; cuando deja de haber avisos se olvida, para volver a avisar si
# regresa.
if [ "$corrieron_precios" = 1 ] && { [ "$codigo_precios" -eq 0 ] || [ "$codigo_precios" -eq "$HAY_CAMBIOS" ]; }; then
    avisos="$(printf '%s\n' "$precios" | grep '⚠️' || true)"
    if [ -z "$avisos" ]; then
        rm -f "$AVISOS_PRECIOS"
    elif [ "$avisos" != "$(cat "$AVISOS_PRECIOS" 2>/dev/null)" ]; then
        mkdir -p "$(dirname "$AVISOS_PRECIOS")"
        printf '%s\n' "$avisos" > "$AVISOS_PRECIOS"
        if [ "$codigo_precios" -eq 0 ]; then
            echo "───────── $(marca) ─────────"
            echo "Precios que no se igualaron a Loyverse:"
            printf '%s\n' "$avisos" | sed 's/^/  /'
        fi
        if [ "$AVISAR" = "1" ] && [ -x "$ENVIAR_TELEGRAM" ]; then
            bash "$ENVIAR_TELEGRAM" text "💲 Catálogo de WhatsApp: precios que no igualé a Loyverse
$avisos" >/dev/null 2>&1 || echo "⚠️  el aviso por Telegram no salió"
        fi
    fi
fi

# Sin preguntar las categorías, revisar usa las guardadas (si no hay, pregunta).
# La exportación de abajo siempre las pregunta: si algo cambió, la carta nueva
# sale con lo último de WhatsApp.
revisar=(revisar)
if [ $((10#$(date +%M) % CATEGORIAS_CADA_MIN)) -ne 0 ]; then
    revisar+=(--categorias-guardadas)
fi

cambios="$("$REPO/scripts/catalogo.sh" "${revisar[@]}" 2>&1)"
codigo=$?

if [ "$codigo" -eq 0 ]; then
    exit 0
fi

if [ "$codigo" -ne "$HAY_CAMBIOS" ]; then
    echo "───────── $(marca) ─────────"
    echo "⚠️  no se pudo revisar el catálogo (código $codigo)"
    echo "$cambios"
    exit 1
fi

echo "───────── $(marca) ─────────"
echo "Cambió el catálogo:"
echo "$cambios" | sed 's/^/  /'

if ! "$REPO/scripts/catalogo.sh" exportar --a "$DESTINO_CARTA"; then
    echo "❌ la carta NO se pudo publicar; se reintenta en la próxima vuelta"
    exit 1
fi

echo "✅ carta publicada en $DESTINO_CARTA"

if [ -x "$CARTA_A_RAPPI" ]; then
    "$CARTA_A_RAPPI" || echo "⚠️  no se pudo copiar la carta a tacos-api; la copia de cada 5 minutos lo reintenta"
fi

if [ "$AVISAR" = "1" ] && [ -x "$ENVIAR_TELEGRAM" ]; then
    # Sin el detalle no se sabría qué se publicó, y el aviso sería solo ruido.
    bash "$ENVIAR_TELEGRAM" text "🍽️ Carta actualizada desde WhatsApp:
$cambios" >/dev/null 2>&1 || echo "⚠️  el aviso por Telegram no salió"
fi

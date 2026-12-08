#!/usr/bin/env bash
# Puente al catálogo de WhatsApp desde el anfitrión.
#
# El código vive en el repo (src/utilidades/), pero solo `datos/` y `logs/` están
# montados en el contenedor: `src/` va horneado en la imagen. Para no exigir un
# rebuild ni un reinicio del bot cada vez que se toca la herramienta, se copia al
# vuelo y se ejecuta ahí. Así hay una sola copia del código: la del repo.
#
# Uso:
#   catalogo.sh listar
#   catalogo.sh plan
#   catalogo.sh sincronizar [--simular]
#   catalogo.sh ocultar "taco de ubre"
#   catalogo.sh mostrar 27160842393594970
#   catalogo.sh precios [--simular]     (iguala los precios a los de Loyverse)
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONTENEDOR="${CONTENEDOR_BOT:-bot-tacos}"

# Un solo acceso al Chrome del bot a la vez. Por aquí entran el vigía (cada 10
# minutos), la agenda (diaria) y el disparador de no_disponible.txt; dos
# corridas encimadas se pisarían los archivos que se copian a /tmp/catalogo y
# una podría leer el catálogo a medio esconder un producto.
#
# El candado se toma reejecutando el script sobre sí mismo. La variable evita
# que la segunda vuelta lo intente otra vez y se quede dando vueltas.
CANDADO="${CANDADO_CATALOGO:-/var/lock/catalogo-whatsapp.lock}"
ESPERA_CANDADO="${ESPERA_CANDADO:-300}"
if [ -z "${CATALOGO_CON_CANDADO:-}" ] && command -v flock >/dev/null 2>&1; then
    export CATALOGO_CON_CANDADO=1
    exec flock --wait "$ESPERA_CANDADO" "$CANDADO" "$0" "$@"
fi

if ! docker inspect -f '{{.State.Running}}' "$CONTENEDOR" 2>/dev/null | grep -q true; then
    echo "❌ el contenedor $CONTENEDOR no está corriendo" >&2
    exit 1
fi

docker exec "$CONTENEDOR" mkdir -p /tmp/catalogo
docker cp "$REPO/src/utilidades/catalogo_whatsapp.js" "$CONTENEDOR:/tmp/catalogo/catalogo_whatsapp.js" >/dev/null
docker cp "$REPO/src/utilidades/proteinas.js"         "$CONTENEDOR:/tmp/catalogo/proteinas.js"         >/dev/null
docker cp "$REPO/src/utilidades/agenda.js"            "$CONTENEDOR:/tmp/catalogo/agenda.js"            >/dev/null
docker cp "$REPO/src/utilidades/huella_catalogo.js"  "$CONTENEDOR:/tmp/catalogo/huella_catalogo.js"  >/dev/null
docker cp "$REPO/src/utilidades/catalogo_conexion.js" "$CONTENEDOR:/tmp/catalogo/catalogo_conexion.js" >/dev/null
docker cp "$REPO/src/utilidades/catalogo_pagina.js"   "$CONTENEDOR:/tmp/catalogo/catalogo_pagina.js"   >/dev/null
docker cp "$REPO/src/utilidades/catalogo_precios.js"  "$CONTENEDOR:/tmp/catalogo/catalogo_precios.js"  >/dev/null
docker cp "$REPO/src/utilidades/precios_catalogo.js"  "$CONTENEDOR:/tmp/catalogo/precios_catalogo.js"  >/dev/null
docker cp "$REPO/src/utilidades/categorias_respaldo.js" "$CONTENEDOR:/tmp/catalogo/categorias_respaldo.js" >/dev/null

# El mapa de la página dice qué artículo de Loyverse es cada producto del
# catálogo; `precios` lo necesita. Vive en los datos de la web, que el bot no
# tiene montados.
MAPA_LOYVERSE="${MAPA_LOYVERSE:-$REPO/../tacos-aragon-web/datos/mapa_loyverse.json}"
if [ "${1:-}" = "precios" ]; then
    if [ ! -s "$MAPA_LOYVERSE" ]; then
        echo "❌ no encuentro el mapa de Loyverse: $MAPA_LOYVERSE" >&2
        exit 1
    fi
    docker cp "$MAPA_LOYVERSE" "$CONTENEDOR:/tmp/catalogo/mapa_loyverse.json" >/dev/null
fi

# `exportar --a <ruta>` deja la carta lista para la web: copia el JSON y
# reencoda las fotos (ver optimizar_fotos.py). Sin ese paso son ~6 MB.
DESTINO=""
ARGS=()
esperando_destino=0
for arg in "$@"; do
    if [ "$esperando_destino" = 1 ]; then DESTINO="$arg"; esperando_destino=0; continue; fi
    if [ "$arg" = "--a" ]; then esperando_destino=1; continue; fi
    ARGS+=("$arg")
done

docker exec "$CONTENEDOR" node /tmp/catalogo/catalogo_whatsapp.js "${ARGS[@]}"

if [ -n "$DESTINO" ]; then
    echo
    echo "Publicando en $DESTINO"
    mkdir -p "$DESTINO"
    cp "$REPO/datos/menu/carta.json" "$DESTINO/carta.json"
    python3 "$REPO/scripts/optimizar_fotos.py" "$REPO/datos/menu" "$DESTINO"
fi

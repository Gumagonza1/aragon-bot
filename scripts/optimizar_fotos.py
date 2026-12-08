#!/usr/bin/env python3
"""Reencoda las fotos del catálogo para servirlas en la web.

Las del CDN de WhatsApp vienen entre 1080 y 1600 px y suman ~6 MB. Servidas así,
la carta tarda una eternidad en un celular con datos.

Uso: optimizar_fotos.py <origen> <destino>
"""
import json
import pathlib
import sys

from PIL import Image, ImageOps

# Dos tamaños por foto. El de tarjeta se queda con el nombre a secas
# (<id>.jpg); el grande lleva sufijo y solo lo usa el carrusel del hero, donde
# la imagen va a pantalla completa y 800 px se ven suaves.
TAMANOS = ((800, ""), (1400, "-1400"))
CALIDAD = 82

# Cuánto pueden variar las orillas para considerar que la foto está tomada
# sobre un fondo liso. Las de combo son de estudio sobre el amarillo de la
# marca y dan una diferencia de 2 o 3; las fotos reales de comida se pasan de
# 100 fácil.
TOLERANCIA_FONDO = 16


def _lee_el_fondo(im: Image.Image) -> tuple[str, str] | None:
    """El color de las orillas y cómo encuadrar la foto, o None si no aplica.

    Importa para el carrusel de la portada, donde la foto va a pantalla
    completa. Una foto de estudio sobre fondo liso —los combos— hay que
    enseñarla ENTERA y rellenar los lados con su mismo color, o el recorte deja
    un primer plano donde no se reconoce el producto. Una foto real de comida
    aguanta el recorte y se ve mejor llenando la pantalla.
    """
    ancho, alto = im.size
    muestras = [
        im.getpixel(p) for p in (
            (2, 2), (ancho - 3, 2), (2, alto - 3), (ancho - 3, alto - 3),
            (ancho // 2, 2), (ancho // 2, alto - 3),
        )
    ]
    for canal in range(3):
        valores = [m[canal] for m in muestras]
        if max(valores) - min(valores) > TOLERANCIA_FONDO:
            return None
    promedio = tuple(sum(m[c] for m in muestras) // len(muestras) for c in range(3))
    return "#%02x%02x%02x" % promedio, "contain"


def _anotar_carta(destino: pathlib.Path, fondos: dict) -> None:
    """Guarda color y encuadre de cada foto dentro de carta.json."""
    archivo = destino / "carta.json"
    try:
        datos = json.loads(archivo.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return
    for producto in datos.get("productos", []):
        info = fondos.get(str(producto.get("id")))
        producto["fondo"] = info[0] if info else None
        producto["ajuste"] = info[1] if info else "cover"
    archivo.write_text(json.dumps(datos, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def main() -> int:
    if len(sys.argv) != 3:
        print(__doc__.strip(), file=sys.stderr)
        return 2

    origen, destino = (pathlib.Path(a) for a in sys.argv[1:3])
    destino.mkdir(parents=True, exist_ok=True)

    antes = despues = 0
    cuantas = 0
    fondos: dict[str, tuple[str, str]] = {}
    for foto in sorted(origen.glob("*.jpg")):
        if "-" in foto.stem:
            continue  # ya es una variante generada, no un original
        antes += foto.stat().st_size
        with Image.open(foto) as original:
            # exif_transpose: varias fotos vienen del celular giradas por metadato.
            base = ImageOps.exif_transpose(original).convert("RGB")
            info = _lee_el_fondo(base)
            if info:
                fondos[foto.stem] = info
            for lado, sufijo in TAMANOS:
                salida = destino / f"{foto.stem}{sufijo}.jpg"
                im = base.copy()
                im.thumbnail((lado, lado), Image.LANCZOS)
                im.save(salida, "JPEG", quality=CALIDAD, optimize=True, progressive=True)
                despues += salida.stat().st_size
        cuantas += 1

    if not cuantas:
        print("  no había fotos que optimizar")
        return 0

    _anotar_carta(destino, fondos)
    print(f"  {len(fondos)} sobre fondo liso (se enseñan enteras en la portada)")

    mb = lambda n: f"{n / 1048576:.1f} MB"  # noqa: E731
    print(f"  {cuantas} fotos x {len(TAMANOS)} tamaños: {mb(antes)} -> {mb(despues)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

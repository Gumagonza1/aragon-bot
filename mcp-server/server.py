#!/usr/bin/env python3
"""
MCP Server para el monitor de bot-tacos.

Tools: read_file, edit_file, write_file, search_code, list_files,
run_command, view_logs, restart_bot, run_tests, log_change.

El monitor corre en su propio contenedor y observa al del bot desde fuera:
los logs y el reinicio van por el socket de Docker, no por PM2. El proyecto
migró a Docker y PM2 dejó de existir, pero estas tools siguieron llamándolo
contra un shim (/bin/true) que devolvía éxito sin hacer nada: view_logs decía
"(no logs)" y restart_process reportaba un reinicio que nunca ocurría.

Regla de la casa: una tool que no puede cumplir falla fuerte. Nunca devuelve
un vacío que se lea como "todo bien" — un falso OK es peor que un error.

Los cambios a código y al prompt del bot NO se aplican desde aquí: se emiten
como bloques PROPUESTA_CAMBIO para que el admin los apruebe con "!m si".
"""

import argparse
import http.client
import json
import os
import socket
import subprocess
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from mcp.server.fastmcp import FastMCP

# ── Args ──────────────────────────────────────────────────────────────────────
parser = argparse.ArgumentParser()
parser.add_argument('--root', default='/app')
parser.add_argument('--contenedor', default=os.environ.get('BOT_CONTAINER', 'bot-tacos'))
parser.add_argument('--name', default='tacos-bot')
args, _ = parser.parse_known_args()

ROOT = Path(args.root).resolve()
CONTENEDOR_BOT = args.contenedor
CHANGELOGS = ROOT / 'datos' / 'changelogs'

DOCKER_SOCK = '/var/run/docker.sock'

# Horario del negocio (GMT-7): de martes a domingo, 18:00-23:59. Cerrado el
# lunes (el miercoles reabrio el 28-oct-2026).
TZ_NEGOCIO = ZoneInfo('America/Hermosillo')
APERTURA_MIN = 18 * 60
CIERRE_MIN = 23 * 60 + 59
DIAS_CERRADOS = (0,)  # datetime.weekday(): lunes = 0

# Chrome + WhatsApp Web tardan en levantar; antes de esto /health da 503 aunque
# el arranque vaya bien.
ESPERA_ARRANQUE_S = 90

MAX_SALIDA_CHARS = 8000

mcp = FastMCP(f"project-{args.name}")


# ── Tiempo ────────────────────────────────────────────────────────────────────

def ahora_negocio() -> datetime:
    """Hora del negocio. Único punto que decide qué 'ahora' es — no usar datetime.now()."""
    return datetime.now(TZ_NEGOCIO)


def en_horario_servicio(ahora: datetime = None) -> bool:
    ahora = ahora or ahora_negocio()
    if ahora.weekday() in DIAS_CERRADOS:
        return False
    minutos = ahora.hour * 60 + ahora.minute
    return APERTURA_MIN <= minutos <= CIERRE_MIN


# ── Docker por socket ─────────────────────────────────────────────────────────

class _ConexionUnix(http.client.HTTPConnection):
    """HTTPConnection sobre un socket unix — el socket de Docker no habla TCP."""

    def __init__(self, ruta_socket: str, timeout: int):
        super().__init__('localhost', timeout=timeout)
        self.ruta_socket = ruta_socket

    def connect(self):
        s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        s.settimeout(self.timeout)
        s.connect(self.ruta_socket)
        self.sock = s


def _docker(metodo: str, ruta: str, timeout: int = 15):
    """(status, cuerpo_bytes) de la API de Docker. Lanza si el socket no está."""
    conn = _ConexionUnix(DOCKER_SOCK, timeout)
    try:
        conn.request(metodo, ruta)
        resp = conn.getresponse()
        return resp.status, resp.read()
    finally:
        conn.close()


# Docker multiplexa stdout y stderr cuando el contenedor no es TTY (el del bot no
# lo es): cada frame lleva 8 bytes de cabecera — [tipo][0][0][0][tamaño uint32
# big-endian] — y luego el payload. Sin quitarlos las líneas salen con basura
# binaria pegada al inicio. Espejo de desmultiplexar() en monitor/logs_bot.js.
CABECERA_BYTES = 8
TIPO_STDOUT = 1
TIPO_STDERR = 2


def desmultiplexar(buf: bytes) -> str:
    partes = []
    i = 0
    while i + CABECERA_BYTES <= len(buf):
        tipo = buf[i]
        # Sin un tipo de stream válido el contenedor es TTY: el stream viene crudo.
        if tipo not in (TIPO_STDOUT, TIPO_STDERR):
            break
        tam = int.from_bytes(buf[i + 4:i + CABECERA_BYTES], 'big')
        partes.append(buf[i + CABECERA_BYTES:i + CABECERA_BYTES + tam].decode('utf-8', errors='replace'))
        i += CABECERA_BYTES + tam
    return ''.join(partes) if partes else buf.decode('utf-8', errors='replace')


def _estado_bot():
    """(StartedAt, Running) del contenedor del bot."""
    status, cuerpo = _docker('GET', f'/containers/{CONTENEDOR_BOT}/json')
    if status != 200:
        raise RuntimeError(f"Docker respondió {status} al inspeccionar {CONTENEDOR_BOT}")
    estado = json.loads(cuerpo).get('State', {})
    return estado.get('StartedAt'), estado.get('Running', False)


# ── Rutas: qué escritura persiste de verdad ───────────────────────────────────
#
# Solo lo que está bind-mounted desde el repo sobrevive. Un write fuera de un
# bind cae en la capa efímera del contenedor: se pierde en el próximo rebuild y
# el contenedor del bot (que es otro) nunca lo ve. Se lee de /proc/self/mountinfo
# para que al montar rutas nuevas esto se entere solo, sin tocar código.

# Rutas que solo se tocan por PROPUESTA_CAMBIO + "!m si" del admin.
RUTAS_CON_VALLA = ('src', 'monitor', 'datos/instrucciones.txt')


def safe_path(p: str) -> Path:
    """Resuelve relativo a ROOT y bloquea escapes."""
    resolved = (ROOT / p).resolve()
    if not str(resolved).startswith(str(ROOT)):
        raise ValueError(f"Path outside project: {p}")
    return resolved


def _montajes() -> dict:
    """{punto_de_montaje: escribible}."""
    montajes = {}
    try:
        with open('/proc/self/mountinfo', 'r') as f:
            for linea in f:
                campos = linea.split()
                if len(campos) >= 6:
                    montajes[campos[4]] = 'rw' in campos[5].split(',')
    except OSError:
        pass
    return montajes


def _punto_montaje(fp: Path):
    """(punto más específico que contiene fp, escribible). '/' = capa efímera."""
    mejor, escribible = '/', True
    for punto, rw in _montajes().items():
        if punto == '/':
            continue
        if str(fp) == punto or str(fp).startswith(punto.rstrip('/') + '/'):
            if len(punto) > len(mejor) or mejor == '/':
                mejor, escribible = punto, rw
    return mejor, escribible


def _tiene_valla(fp: Path):
    """Motivo si fp requiere aprobación del admin, o None."""
    try:
        rel = fp.relative_to(ROOT)
    except ValueError:
        return None
    for protegida in RUTAS_CON_VALLA:
        if str(rel) == protegida or str(rel).startswith(protegida + '/'):
            return (
                f"ERROR: {rel} no se edita directo — es código o el prompt del bot.\n"
                f"Emite un bloque PROPUESTA_CAMBIO para que el admin lo apruebe con \"!m si\".\n\n"
                f"PROPUESTA_CAMBIO\n"
                f"archivo: {rel}\n"
                f"descripcion: (qué cambia y por qué)\n"
                f"buscar: (texto exacto a reemplazar)\n"
                f"reemplazar: (texto nuevo)\n"
                f"FIN_PROPUESTA"
            )
    return None


def _verificar_escritura(fp: Path):
    """Motivo si el write no serviría de nada, o None si persiste de verdad."""
    valla = _tiene_valla(fp)
    if valla:
        return valla
    punto, escribible = _punto_montaje(fp)
    if punto == '/':
        return (
            f"ERROR: {fp} no está montada desde el repo — vive en la capa efímera "
            f"del contenedor. El cambio se perdería en el próximo rebuild y el "
            f"contenedor del bot nunca lo vería. No se escribió nada."
        )
    if not escribible:
        return f"ERROR: {punto} está montado de solo lectura. No se escribió nada."
    return None


# ── Tools ─────────────────────────────────────────────────────────────────────

@mcp.tool()
def read_file(path: str, offset: int = 0, limit: int = 8000) -> str:
    """Lee un archivo del proyecto. path es relativo a la raíz del proyecto."""
    fp = safe_path(path)
    if not fp.exists():
        # Atajo común: nombres sueltos que viven en datos/
        fp2 = safe_path(f"datos/{path}")
        if fp2.exists():
            fp = fp2
        else:
            return f"ERROR: File not found: {path}"
    content = fp.read_text(encoding='utf-8', errors='replace')
    chunk = content[offset:offset + limit]
    return f"[{path} — chars {offset}–{offset + len(chunk)} of {len(content)}]\n{chunk}"


@mcp.tool()
def edit_file(path: str, search: str, replace: str) -> str:
    """Edita un archivo de datos: busca `search` y lo reemplaza por `replace`.

    No sirve para código del bot (src/), para el prompt (datos/instrucciones.txt)
    ni para el propio monitor: eso va por PROPUESTA_CAMBIO y lo aprueba el admin.
    """
    fp = safe_path(path)
    if not fp.exists():
        return f"ERROR: File not found: {path}"
    problema = _verificar_escritura(fp)
    if problema:
        return problema
    content = fp.read_text(encoding='utf-8')
    if search not in content:
        return f"ERROR: Search text not found in {path}"
    fp.with_suffix(fp.suffix + '.bak').write_text(content, encoding='utf-8')
    fp.write_text(content.replace(search, replace, 1), encoding='utf-8')
    return f"OK: Replaced in {path} (backup created)"


@mcp.tool()
def write_file(path: str, content: str) -> str:
    """Escribe un archivo de datos (crea o sobrescribe).

    No sirve para código del bot (src/), para el prompt (datos/instrucciones.txt)
    ni para el propio monitor: eso va por PROPUESTA_CAMBIO y lo aprueba el admin.
    """
    fp = safe_path(path)
    problema = _verificar_escritura(fp)
    if problema:
        return problema
    fp.parent.mkdir(parents=True, exist_ok=True)
    if fp.exists():
        fp.with_suffix(fp.suffix + '.bak').write_text(
            fp.read_text(encoding='utf-8'), encoding='utf-8'
        )
    fp.write_text(content, encoding='utf-8')
    return f"OK: Written {len(content)} chars to {path}"


@mcp.tool()
def search_code(pattern: str, glob: str = "**/*") -> str:
    """Busca un patrón regex en los archivos del proyecto. Devuelve las líneas que coinciden."""
    import re
    results = []
    count = 0
    for filepath in ROOT.glob(glob):
        if not filepath.is_file():
            continue
        if 'node_modules' in str(filepath) or '.git' in str(filepath):
            continue
        try:
            text = filepath.read_text(encoding='utf-8', errors='replace')
            for i, line in enumerate(text.splitlines(), 1):
                if re.search(pattern, line, re.IGNORECASE):
                    rel = filepath.relative_to(ROOT)
                    results.append(f"{rel}:{i}: {line.strip()[:200]}")
                    count += 1
                    if count >= 50:
                        results.append("... (truncated at 50 matches)")
                        return "\n".join(results)
        except Exception:
            continue
    return "\n".join(results) if results else f"No matches for '{pattern}' in {glob}"


@mcp.tool()
def list_files(path: str = ".") -> str:
    """Lista los archivos de un directorio relativo a la raíz del proyecto."""
    dp = safe_path(path)
    if not dp.exists() or not dp.is_dir():
        return f"ERROR: Not a directory: {path}"
    entries = []
    for item in sorted(dp.iterdir()):
        if item.name in ('node_modules', '.git'):
            continue
        prefix = 'd' if item.is_dir() else 'f'
        size = item.stat().st_size if item.is_file() else 0
        entries.append(f"[{prefix}] {item.name}  ({size} bytes)" if size else f"[{prefix}] {item.name}/")
    return "\n".join(entries) if entries else "(empty directory)"


@mcp.tool()
def run_command(command: str) -> str:
    """Corre un comando de shell en la raíz del proyecto. Máximo 30s."""
    try:
        result = subprocess.run(
            command, shell=True, cwd=str(ROOT),
            capture_output=True, text=True, timeout=30
        )
        salida = (result.stdout + result.stderr).strip()
        if result.returncode != 0:
            return f"ERROR: el comando salió con código {result.returncode}\n{salida[:5000]}"
        return salida[:5000] if salida else "(sin salida)"
    except subprocess.TimeoutExpired:
        return "ERROR: Command timed out (30s)"
    except Exception as e:
        return f"ERROR: {e}"


@mcp.tool()
def view_logs(lines: int = 100, filtro: str = "") -> str:
    """Logs recientes del contenedor del bot (stdout + stderr).

    El bot escribe a stdout y quien los guarda es Docker, no un archivo:
    esto sale por el socket de Docker. `filtro` deja solo las líneas que lo
    contienen (case-insensitive).
    """
    try:
        status, cuerpo = _docker(
            'GET', f'/containers/{CONTENEDOR_BOT}/logs?stdout=1&stderr=1&tail={int(lines)}'
        )
    except Exception as e:
        return f"ERROR: no se pudo leer los logs de {CONTENEDOR_BOT}: {e}"

    if status != 200:
        return f"ERROR: Docker respondió {status} al pedir los logs de {CONTENEDOR_BOT}"

    texto = desmultiplexar(cuerpo)
    if filtro:
        f = filtro.lower()
        texto = "\n".join(l for l in texto.split("\n") if f in l.lower())
    texto = texto.strip()
    if not texto:
        return f"(sin líneas{' que contengan ' + repr(filtro) if filtro else ''} en las últimas {lines})"
    return texto[-MAX_SALIDA_CHARS:]


@mcp.tool()
def restart_bot(motivo: str, forzar: bool = False) -> str:
    """Reinicia el contenedor del bot y verifica que haya vuelto. `motivo` es obligatorio.

    Cuesta ~90s de arranque de Chrome, durante los cuales el bot no atiende a
    nadie. En horario de servicio (mar y jue-dom 18:00-23:59) se niega salvo
    forzar=True: fuérzalo solo si el bot ya está roto, nunca si está sano.
    Un cambio en src/ NO se activa con esto — la imagen lo trae horneado y
    necesita rebuild.
    """
    if not motivo or not motivo.strip():
        return "ERROR: falta `motivo` — no se reinicia el bot sin decir por qué."

    if en_horario_servicio() and not forzar:
        return (
            f"ERROR: son las {ahora_negocio().strftime('%H:%M')} y el negocio está "
            f"atendiendo (mar y jue-dom 18:00-23:59). Un reinicio deja al bot ~90s sin "
            f"responder y tira las conversaciones en curso.\n"
            f"Si el bot ya está roto, repite con forzar=True. Si está sano, espera al cierre."
        )

    try:
        antes, _ = _estado_bot()
    except Exception as e:
        return f"ERROR: no se pudo inspeccionar {CONTENEDOR_BOT} antes de reiniciar: {e}"

    try:
        status, cuerpo = _docker('POST', f'/containers/{CONTENEDOR_BOT}/restart?t=10', timeout=60)
    except Exception as e:
        return f"ERROR: falló el reinicio de {CONTENEDOR_BOT}: {e}"

    if status != 204:
        return f"ERROR: Docker respondió {status} al reiniciar {CONTENEDOR_BOT}: {cuerpo[:200]!r}"

    try:
        despues, corriendo = _estado_bot()
    except Exception as e:
        return f"⚠️ Reinicio enviado pero no se pudo verificar {CONTENEDOR_BOT}: {e}"

    if despues == antes:
        return f"ERROR: Docker aceptó el reinicio pero StartedAt no cambió ({antes}) — el bot NO reinició."
    if not corriendo:
        return f"🔴 {CONTENEDOR_BOT} reinició pero NO está corriendo. Revisa view_logs de inmediato."

    return (
        f"✅ {CONTENEDOR_BOT} reinició (StartedAt {despues}). Motivo: {motivo}\n"
        f"WhatsApp tarda ~{ESPERA_ARRANQUE_S}s en reconectar; el monitor avisa solo "
        f"si no lo logra. Un cambio en src/ requiere rebuild, no basta este reinicio."
    )


@mcp.tool()
def run_tests() -> str:
    """Corre las pruebas del proyecto (node --test tests/)."""
    test_dir = ROOT / 'tests'
    if not test_dir.is_dir():
        return (
            f"ERROR: no existe {test_dir} en el contenedor del monitor — tests/ no "
            f"está montado. No se corrió nada (no asumas que las pruebas pasan)."
        )
    try:
        result = subprocess.run(
            "node --test tests/", shell=True, cwd=str(ROOT),
            capture_output=True, text=True, timeout=120
        )
    except subprocess.TimeoutExpired:
        return "ERROR: las pruebas no terminaron en 120s."
    except Exception as e:
        return f"ERROR: {e}"

    salida = (result.stdout + result.stderr).strip()[:MAX_SALIDA_CHARS]
    estado = "✅ PASARON" if result.returncode == 0 else f"🔴 FALLARON (exit {result.returncode})"
    return f"{estado}\n\n{salida}"


@mcp.tool()
def log_change(titulo: str, desc: str, archivos: str, tags: str, origen: str = "autofix") -> str:
    """Registra un cambio hecho al proyecto. archivos y tags van separados por comas."""
    CHANGELOGS.mkdir(parents=True, exist_ok=True)
    entry = {
        "titulo": titulo,
        "desc": desc,
        "archivos": [a.strip() for a in archivos.split(",")],
        "tags": [t.strip() for t in tags.split(",")],
        "origen": origen,
        "timestamp": ahora_negocio().isoformat()
    }
    log_file = CHANGELOGS / f"change_{ahora_negocio().strftime('%Y%m%d_%H%M%S')}.json"
    log_file.write_text(json.dumps(entry, ensure_ascii=False, indent=2), encoding='utf-8')
    return f"OK: Change logged to {log_file.name}"


if __name__ == "__main__":
    mcp.run(transport="stdio")

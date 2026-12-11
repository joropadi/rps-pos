#!/usr/bin/env bash
# Lectura de placas con la cámara de la laptop (o una USB / IP) para la caja de la demo.
# Requiere que la demo esté corriendo (./scripts/iniciar-demo.sh) en otra ventana.
#
#   ./scripts/iniciar-camara.sh                 # cámara de la laptop -> caja La Octava, entrada
#   ./scripts/iniciar-camara.sh --camara salida
#   ./scripts/iniciar-camara.sh --caja http://127.0.0.1:8081       # caja Cruz Roja
#   ./scripts/iniciar-camara.sh --fuente 1                          # segunda cámara (USB)
#   ./scripts/iniciar-camara.sh --imagen foto.jpg --anotada salida.jpg   # prueba con una foto
set -euo pipefail
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$RAIZ"
VENV="$RAIZ/.demo/lpr-venv"

echo "== Cámara de placas · Republic Parking =="
PY=""
for c in python3.13 python3.12 python3.11 python3.10 python3; do
  if command -v "$c" >/dev/null 2>&1 && "$c" -c 'import sys; sys.exit(0 if (3,10)<=sys.version_info[:2]<(3,14) else 1)' 2>/dev/null; then PY="$c"; break; fi
done
if [ -z "$PY" ]; then
  echo "Se necesita Python 3.10 a 3.13. Instálelo desde https://www.python.org/downloads/ y vuelva a ejecutar."
  exit 1
fi
if [ ! -x "$VENV/bin/python" ] || [ apps/lpr/requirements.txt -nt "$VENV/.instalado" ]; then
  echo "Preparando Python ($($PY --version)) y la librería de placas (solo la primera vez, 1 a 2 minutos)..."
  "$PY" -m venv "$VENV"
  "$VENV/bin/pip" install -q --upgrade pip
  "$VENV/bin/pip" install -q -r apps/lpr/requirements.txt
  touch "$VENV/.instalado"
fi
if ! curl -s -o /dev/null --max-time 2 http://127.0.0.1:8080; then
  echo "Aviso: la caja no responde en el puerto 8080. Las placas se leen igual, pero no llegarán a la caja hasta que inicie la demo."
fi
echo "La primera vez macOS pide permiso para usar la cámara: acéptelo (Terminal). Si lo negó: Configuración del Sistema > Privacidad y seguridad > Cámara."
( sleep 6; command -v open >/dev/null 2>&1 && open "http://127.0.0.1:${LPR_PUERTO:-8090}" ) &
cd apps/lpr
exec "$VENV/bin/python" -m lpr.servicio "$@"

#!/usr/bin/env bash
# Lectura de placas con la cámara de la laptop para la caja de la demo.
# Abra antes la demo (Iniciar demo RPS.command). La cámara se activa en el navegador (Chrome o Safari).
#
#   ./scripts/iniciar-camara.sh                       # cámara de la laptop en el navegador -> caja La Octava, entrada
#   ./scripts/iniciar-camara.sh --camara salida
#   ./scripts/iniciar-camara.sh --caja http://127.0.0.1:8081            # caja Cruz Roja
#   ./scripts/iniciar-camara.sh --fuente 0                              # cámara leída por Python (USB) en vez del navegador
#   ./scripts/iniciar-camara.sh --fuente rtsp://usuario:clave@ip/stream # cámara IP del parqueo
#   ./scripts/iniciar-camara.sh --imagen foto.jpg --anotada salida.jpg  # prueba con una foto
set -uo pipefail
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$RAIZ"
VENV="$RAIZ/.demo/lpr-venv"
PUERTO="${LPR_PUERTO:-8090}"
mkdir -p "$RAIZ/.demo/logs"
LOG="$RAIZ/.demo/logs/camara.log"
exec > >(tee -a "$LOG") 2>&1

falla() {
  echo
  echo "ERROR: $1"
  echo "Detalle en .demo/logs/camara.log"
  read -r -p "Presione Enter para cerrar esta ventana..." _ || true
  exit 1
}

echo "== Cámara de placas · Republic Parking · $(date '+%d/%m/%Y %H:%M') =="

# 1. uv: instala y administra su propio Python 3.12 (no depende del Python de la Mac)
UV="$(command -v uv || true)"
[ -z "$UV" ] && [ -x "$HOME/.local/bin/uv" ] && UV="$HOME/.local/bin/uv"
if [ -z "$UV" ]; then
  echo "Instalando uv (administrador de Python, una sola vez)..."
  curl -LsSf https://astral.sh/uv/install.sh | sh || falla "No se pudo instalar uv. Revise la conexión a internet."
  UV="$HOME/.local/bin/uv"
  [ -x "$UV" ] || UV="$HOME/.cargo/bin/uv"
  [ -x "$UV" ] || falla "uv no quedó instalado."
fi

# 2. Python 3.12 y la librería de placas (solo la primera vez o si cambian los requisitos)
if [ ! -x "$VENV/bin/python" ] || [ apps/lpr/requirements.txt -nt "$VENV/.instalado" ]; then
  echo "Preparando Python 3.12 y fast-alpr (solo la primera vez, 1 a 3 minutos)..."
  rm -rf "$VENV"
  "$UV" venv --python 3.12 "$VENV" || falla "No se pudo preparar Python 3.12."
  "$UV" pip install --python "$VENV/bin/python" -r apps/lpr/requirements.txt || falla "No se pudo instalar la librería de placas."
  touch "$VENV/.instalado"
fi

# 3. Puerto libre y caja
if lsof -iTCP:"$PUERTO" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "La cámara de placas ya está abierta en otra ventana: se abre su página."
  command -v open >/dev/null 2>&1 && open "http://127.0.0.1:$PUERTO"
  exit 0
fi
if ! curl -s -o /dev/null --max-time 2 http://127.0.0.1:8080; then
  echo "Aviso: la caja no responde en el puerto 8080. Las placas se leen igual, pero no llegarán a la caja hasta que abra la demo."
fi

# 4. Abre la página cuando el servicio esté listo (no en la prueba con foto)
case " $* " in *" --imagen "*) ABRIR=0 ;; *) ABRIR=1 ;; esac
[ "$ABRIR" = 1 ] && (
  for _ in $(seq 1 120); do curl -s -o /dev/null --max-time 1 "http://127.0.0.1:$PUERTO/lecturas" && break; sleep 1; done
  command -v open >/dev/null 2>&1 && open "http://127.0.0.1:$PUERTO"
) &

cd apps/lpr
"$VENV/bin/python" -m lpr.servicio --puerto "$PUERTO" "$@" || falla "El servicio de placas se detuvo."

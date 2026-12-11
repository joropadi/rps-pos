#!/usr/bin/env bash
# Arranca la demo completa en una computadora: API central (base en memoria y DTE simulado),
# cajas de La Octava y Cruz Roja y panel de reportes. Ctrl+C o cerrar la ventana detiene todo.
#
#   ./scripts/iniciar-demo.sh
#
# Caja La Octava: http://127.0.0.1:8080  (alopez, cmendez, jrivas, sgomez o admin; contraseña 1234)
# Caja Cruz Roja: http://127.0.0.1:8081  (mperez, jrivas, sgomez o admin)
# Panel: http://127.0.0.1:3001  (admin, sgomez o lherrera, contraseña 1234)
# Cámara de placas: ./scripts/iniciar-camara.sh en otra ventana (lee la cámara de la laptop y llena la placa en la caja).
# Autorizaciones (anulaciones, cortesías, retiros, cierre con cola): usuario y contraseña de sgomez (supervisora) o admin.
set -euo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$RAIZ"
LOGS="$RAIZ/.demo/logs"
mkdir -p "$LOGS"
export NEXT_TELEMETRY_DISABLED=1

echo "== Sistema POS Republic Parking · demo local =="

# 1. Node.js 22.13 o superior
if ! command -v node >/dev/null 2>&1; then
  echo "No se encontró Node.js. Instálelo desde https://nodejs.org (versión LTS) y vuelva a ejecutar."
  exit 1
fi
if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=13)?0:1)'; then
  echo "Se necesita Node.js 22.13 o superior; tiene $(node -v). Actualícelo desde https://nodejs.org"
  exit 1
fi
echo "Node.js $(node -v)"

# 2. Dependencias (solo la primera vez o si cambiaron)
if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  echo "Instalando dependencias (la primera vez tarda unos minutos)..."
  npm ci --no-audit --no-fund
fi

# 3. Compilación (si falta o si el código cambió desde la última vez)
MARCA="$RAIZ/.demo/compilado"
if [ ! -f "$MARCA" ] || [ ! -f apps/panel/.next/standalone/apps/panel/server.js ] || \
   [ -n "$(find packages/*/src apps/*/src apps/*/public apps/central/migraciones apps/central/scripts -newer "$MARCA" -type f 2>/dev/null | head -1)" ]; then
  echo "Compilando..."
  npm run build
  touch "$MARCA"
fi
STANDALONE="apps/panel/.next/standalone/apps/panel"
rm -rf "$STANDALONE/public" "$STANDALONE/.next/static"
cp -R apps/panel/public "$STANDALONE/public"
mkdir -p "$STANDALONE/.next"
cp -R apps/panel/.next/static "$STANDALONE/.next/static"

# 4. Credenciales de demo (se generan una vez)
if [ ! -f .demo/usuarios ]; then
  echo "admin:$(node apps/panel/scripts/hash-clave.mjs 'Clave-Demo-2026')" > .demo/usuarios
  node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))' > .demo/secreto
fi
if [ ! -f .demo/caja-usuarios ] || ! grep -q sgomez .demo/caja-usuarios; then
  CAJA_US=""
  for u in "alopez|Ana López|Cajero" "cmendez|Carlos Méndez|Cajero" "jrivas|José Rivas|Cajero" "sgomez|Sandra Gómez|Supervisor" "admin|Administrador RPS|Administrador"; do
    CAJA_US="$CAJA_US${CAJA_US:+;}$u|$(node apps/caja/scripts/hash-clave.mjs '1234')"
  done
  printf '%s' "$CAJA_US" > .demo/caja-usuarios
fi

PIDS=()
detener() {
  echo
  echo "Deteniendo..."
  for p in "${PIDS[@]}"; do kill "$p" 2>/dev/null || true; done
  exit 0
}
trap detener INT TERM HUP

for puerto in 3000 3001 8080 8081; do
  if lsof -iTCP:"$puerto" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "El puerto $puerto ya está en uso. Cierre la otra demo o el programa que lo usa."
    exit 1
  fi
done

# 5. Servicios
echo "Cargando 3 meses de datos de demo en la API central (1 a 2 minutos)..."
(cd apps/central && PORT=3000 node scripts/dev-memoria.js) > "$LOGS/central.log" 2>&1 &
PIDS+=($!)
for _ in $(seq 1 180); do curl -fs http://127.0.0.1:3000/api/v1/salud >/dev/null 2>&1 && break; sleep 1; done

(cd apps/caja && PARQUEO=octava CENTRAL_URL=http://127.0.0.1:3000 CAJA_ID=octava-1 CAJA_CLAVE=local-octava \
  SECRETO_QR=demo-secreto TOKEN_CAMARA=demo CAJA_USUARIOS="$(cat "$RAIZ/.demo/caja-usuarios")" \
  MODO_DEMO=true CLAVE_DEMO=1234 DB_RUTA="$RAIZ/.demo/caja.sqlite" \
  IMPRESORA="archivo:$RAIZ/.demo/impresiones.txt" RESPALDOS_DIR="$RAIZ/.demo/respaldos" SYNC_SEGUNDOS=15 PUERTO=8080 \
  node --disable-warning=ExperimentalWarning dist/main.js) > "$LOGS/caja.log" 2>&1 &
PIDS+=($!)
# Segunda caja: Cruz Roja. José Rivas (jrivas) puede entrar a las dos.
(cd apps/caja && PARQUEO=cruzroja CENTRAL_URL=http://127.0.0.1:3000 CAJA_ID=cruzroja-1 CAJA_CLAVE=local-cruz \
  SECRETO_QR=demo-secreto-cruz TOKEN_CAMARA=demo \
  MODO_DEMO=true CLAVE_DEMO=1234 DB_RUTA="$RAIZ/.demo/caja-cruzroja.sqlite" \
  IMPRESORA="archivo:$RAIZ/.demo/impresiones-cruzroja.txt" RESPALDOS_DIR="$RAIZ/.demo/respaldos-cruzroja" SYNC_SEGUNDOS=15 PUERTO=8081 \
  node --disable-warning=ExperimentalWarning dist/main.js) > "$LOGS/caja-cruzroja.log" 2>&1 &
PIDS+=($!)

PORT=3001 HOSTNAME=127.0.0.1 CENTRAL_URL=http://127.0.0.1:3000 CENTRAL_ADMIN_KEY=local-admin \
  SESION_SECRETO="$(cat .demo/secreto)" PANEL_USUARIOS="$(cat .demo/usuarios)" MODO_DEMO=true CLAVE_DEMO=1234 \
  node "$STANDALONE/server.js" > "$LOGS/panel.log" 2>&1 &
PIDS+=($!)

sleep 3
echo
echo "Listo:"
echo "  Caja La Octava: http://127.0.0.1:8080   (alopez, cmendez, jrivas, sgomez o admin; contraseña 1234)"
echo "  Caja Cruz Roja: http://127.0.0.1:8081   (mperez, jrivas, sgomez o admin; contraseña 1234)"
echo "  Panel: http://127.0.0.1:3001   (admin = administración, sgomez = supervisora, lherrera = oficina; contraseña 1234)"
echo "  Autorizaciones en caja: usuario y contraseña de sgomez o admin (ya no hay PIN compartido)."
echo "  Tiquetes impresos: .demo/impresiones.txt   Registros: .demo/logs/"
echo
echo "La API central usa base en memoria con 3 meses de datos ficticios; lo que registre se borra al detener la demo."
echo "Deje esta ventana abierta. Ctrl+C o cerrar la ventana detiene todo."
if command -v open >/dev/null 2>&1; then
  open http://127.0.0.1:8080
  open http://127.0.0.1:3001
fi
wait

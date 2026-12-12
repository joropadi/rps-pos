#!/usr/bin/env bash
# Lectura de placas con la cámara de la laptop (macOS o Linux). En Windows: scripts\Iniciar camara de placas.cmd.
# La lógica está en scripts/iniciar-camara.mjs. Opciones: --camara salida, --caja URL, --fuente 0|rtsp://..., --imagen foto.jpg
cd "$(dirname "${BASH_SOURCE[0]}")/.."
if ! command -v node >/dev/null 2>&1; then
  echo "No se encontró Node.js. Instálelo desde https://nodejs.org (versión LTS) y vuelva a ejecutar."
  read -r -p "Presione Enter para cerrar..." _ || true
  exit 1
fi
node scripts/iniciar-camara.mjs "$@" || { read -r -p "Presione Enter para cerrar..." _ || true; exit 1; }

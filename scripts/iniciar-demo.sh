#!/usr/bin/env bash
# Arranca la demo completa (macOS o Linux). En Windows: doble clic en scripts\Iniciar demo RPS.cmd.
# La lógica está en scripts/iniciar-demo.mjs, igual para los tres sistemas.
cd "$(dirname "${BASH_SOURCE[0]}")/.."
if ! command -v node >/dev/null 2>&1; then
  echo "No se encontró Node.js. Instálelo desde https://nodejs.org (versión LTS) y vuelva a ejecutar."
  exit 1
fi
exec node scripts/iniciar-demo.mjs "$@"

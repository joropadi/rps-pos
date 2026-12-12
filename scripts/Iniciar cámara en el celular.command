#!/usr/bin/env bash
# Doble clic en Mac: lectura de placas con la cámara del celular (misma red Wi-Fi que la Mac).
cd "$(dirname "${BASH_SOURCE[0]}")/.."
exec ./scripts/iniciar-camara.sh --celular

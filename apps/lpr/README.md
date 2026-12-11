# Lectura de placas (LPR)

Servicio en Python que lee una cámara, reconoce la placa y la envía a la caja local.

- **Librería:** [fast-alpr](https://github.com/ankandrew/fast-alpr) 0.4 (licencia MIT): detector de placas YOLOv9-t (open-image-models) + OCR `cct-s-v2-global-model` (fast-plate-ocr). Modelos ONNX de ~12 MB que corren en CPU (Mac, Windows o Linux, sin GPU), unos 30 a 160 ms por cuadro.
- **Placas de El Salvador:** `lpr/placas.py` corrige confusiones del OCR por posición (O/0, I/1, B/8, S/5) y valida prefijo + número (P, A, C, M, N, O, AB, MB, PNC, CD, …).
- **Confirmación:** una placa se envía solo si se lee igual en 3 cuadros con confianza ≥ 60 %, y no se repite mientras el vehículo siga frente a la cámara (30 s sin verlo).
- **Integración:** `POST /api/camara/evento` de la caja con el encabezado `x-camara-token` (`TOKEN_CAMARA`). En "Boleto de entrada" la placa se llena sola; en "Salida y cobro" se usa con "Leer cámara de salida".
- **Vista previa:** http://127.0.0.1:8090 (video con recuadros y últimas lecturas).

## Probar en la laptop

1. Abra la demo (`scripts/Iniciar demo RPS.command`).
2. Doble clic en `scripts/Iniciar cámara de placas.command` (o `./scripts/iniciar-camara.sh`). La primera vez instala Python y los modelos, y macOS pide permiso para la cámara.
3. En la caja (alopez / 1234), abra la caja y vaya a "Boleto de entrada". Muestre a la cámara una placa (impresa o en la pantalla del teléfono): la placa se llena sola con el tipo asignado.

Opciones: `--camara salida`, `--caja http://127.0.0.1:8081` (Cruz Roja), `--fuente 1` (cámara USB), `--fuente rtsp://…` (cámara IP del parqueo), `--imagen foto.jpg --anotada salida.jpg` (prueba con una foto), `--sin-enviar`.

## Producción

Cada carril (entrada y salida) usa una cámara IP con RTSP apuntando a la placa, en el mismo equipo de la caja o en un mini PC. Variables: `LPR_FUENTE`, `LPR_CAMARA`, `CAJA_URL`, `TOKEN_CAMARA` (el mismo de la caja, en el gestor de secretos; nunca en el repositorio). Si la precisión con placas reales no basta, fast-plate-ocr permite reentrenar el OCR con fotos de placas salvadoreñas.

## Pruebas

```
pip install -r requirements.txt pytest && python -m pytest -q tests
```

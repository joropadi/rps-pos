# Lectura de placas (LPR)

Servicio en Python que lee una cámara, reconoce la placa y la envía a la caja local.

- **Librería:** [fast-alpr](https://github.com/ankandrew/fast-alpr) 0.4 (licencia MIT): detector de placas YOLOv9-t (open-image-models) + OCR `cct-s-v2-global-model` (fast-plate-ocr). Modelos ONNX de ~12 MB que corren en CPU (Mac, Windows o Linux, sin GPU), unos 30 a 160 ms por cuadro.
- **Placas de El Salvador:** `lpr/placas.py` corrige confusiones del OCR por posición (O/0, I/1, B/8, S/5) y valida prefijo + número (P, A, C, M, N, O, AB, MB, PNC, CD, …).
- **Confirmación:** una placa se envía solo si se lee igual en 3 cuadros con confianza ≥ 60 %, y no se repite mientras el vehículo siga frente a la cámara (30 s sin verlo).
- **Integración:** `POST /api/camara/evento` de la caja con el encabezado `x-camara-token` (`TOKEN_CAMARA`). En "Boleto de entrada" la placa se llena sola; en "Salida y cobro" se usa con "Leer cámara de salida".
- **Cámara:** por omisión se activa en el navegador (Chrome o Safari en http://127.0.0.1:8090), que pide el permiso de cámara de la forma normal y envía las imágenes al servicio local; con `--fuente` el servicio lee directamente una cámara USB o IP (OpenCV).
- **Python:** el lanzador usa [uv](https://docs.astral.sh/uv/) para instalar su propio Python 3.12; no depende del Python de la Mac.
- **Registro:** `.demo/logs/camara.log`.

## Probar en la laptop

1. Abra la demo (`scripts/Iniciar demo RPS.command`).
2. Windows: doble clic en `scripts\Iniciar camara de placas.cmd`. macOS: `scripts/Iniciar cámara de placas.command`. Desde la terminal en cualquiera: `node scripts/iniciar-camara.mjs`. La primera vez instala uv, Python 3.12 y los modelos (1 a 3 minutos).
3. Se abre http://127.0.0.1:8090: presione **Activar cámara** y permita el acceso. Si la Mac tiene varias cámaras (por ejemplo el iPhone), elija la de la laptop en la lista.
4. En la caja (alopez / 1234), abra la caja y vaya a "Boleto de entrada". Muestre a la cámara una placa (impresa o en la pantalla del teléfono): la placa se llena sola con el tipo asignado.

Opciones (después de `node scripts/iniciar-camara.mjs`): `--camara salida`, `--caja http://127.0.0.1:8081` (Cruz Roja), `--fuente 0` o `--fuente 1` (cámara leída por Python, no por el navegador), `--fuente rtsp://…` (cámara IP del parqueo), `--imagen foto.jpg --anotada salida.jpg` (prueba con una foto), `--sin-enviar`.

## Probar con la cámara del celular

1. Arranque la demo en la computadora como siempre.
2. Abra la cámara en modo celular: en Mac, doble clic en `scripts/Iniciar cámara en el celular.command`; en Windows, `scripts\Iniciar camara en el celular.cmd`; en cualquiera, `node scripts/iniciar-camara.mjs --celular`.
3. Conecte el celular a la misma red Wi-Fi y escanee el código QR que aparece en la ventana (o escriba la dirección `https://<ip-de-la-computadora>:8090`).
4. El navegador avisa que el certificado no es de confianza: es un certificado propio de la demo, necesario porque el celular solo da la cámara a páginas seguras. Elija «Avanzado» y «Continuar» (en iPhone: «Mostrar detalles» y «visitar este sitio web»).
5. Presione «Activar cámara», permita la cámara y apunte a una placa. La placa aparece en «Boleto de entrada» de la caja abierta en la computadora.

El reconocimiento corre en la computadora; el celular solo envía las imágenes. Si no abre, revise que la red no aísle a los dispositivos entre sí (algunas redes de invitados lo hacen) y que el firewall permita el puerto 8090.

## Producción

Cada carril (entrada y salida) usa una cámara IP con RTSP apuntando a la placa, en el mismo equipo de la caja o en un mini PC. Variables: `LPR_FUENTE`, `LPR_CAMARA`, `CAJA_URL`, `TOKEN_CAMARA` (el mismo de la caja, en el gestor de secretos; nunca en el repositorio). Si la precisión con placas reales no basta, fast-plate-ocr permite reentrenar el OCR con fotos de placas salvadoreñas.

## Pruebas

```
pip install -r requirements.txt pytest && python -m pytest -q tests
```

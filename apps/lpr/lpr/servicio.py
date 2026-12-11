"""Servicio de lectura de placas (LPR) de Republic Parking.

Lee una cámara (la de la laptop, una USB o una cámara IP por RTSP), detecta la placa con
fast-alpr (detector YOLOv9 + OCR fast-plate-ocr, modelos ONNX que corren en CPU), la normaliza al
formato salvadoreño y, cuando la lectura se confirma en varios cuadros, la envía a la caja local
(POST /api/camara/evento con el token de cámara). La caja la usa para llenar la placa en
"Boleto de entrada" o para encontrar el boleto en "Salida y cobro".

Vista previa en http://127.0.0.1:8090 con el video, los recuadros y las últimas lecturas.

Ejemplos:
  python -m lpr.servicio                                  # cámara 0 -> caja La Octava, entrada
  python -m lpr.servicio --camara salida
  python -m lpr.servicio --fuente rtsp://usuario:clave@10.0.0.20/stream1 --caja http://127.0.0.1:8081
  python -m lpr.servicio --imagen foto.jpg               # prueba con una foto, sin cámara
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import sys
import threading
import time
import urllib.error
import urllib.request
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import cv2
import numpy as np

from .placas import normalizar
from .votacion import Votacion

DETECTOR = os.environ.get("LPR_DETECTOR", "yolo-v9-t-384-license-plate-end2end")
OCR = os.environ.get("LPR_OCR", "cct-s-v2-global-model")


def cargar_alpr():
    from fast_alpr import ALPR  # import diferido: la primera vez descarga los modelos (unos 10 MB)

    return ALPR(detector_model=DETECTOR, ocr_model=OCR, detector_conf_thresh=0.35)


def confianza(ocr) -> float:
    if ocr is None:
        return 0.0
    c = ocr.confidence
    if isinstance(c, (list, tuple, np.ndarray)):
        return float(np.mean(c)) if len(c) else 0.0
    return float(c)


def analizar(alpr, cuadro):
    """Lecturas de un cuadro: [(caja (x1,y1,x2,y2), texto OCR, placa normalizada o None, confianza)]."""
    salida = []
    for r in alpr.predict(cuadro):
        b = r.detection.bounding_box
        texto = (r.ocr.text if r.ocr else "") or ""
        salida.append(((b.x1, b.y1, b.x2, b.y2), texto, normalizar(texto), confianza(r.ocr)))
    return salida


def dibujar(cuadro, lecturas):
    for (x1, y1, x2, y2), texto, placa, conf in lecturas:
        color = (60, 180, 75) if placa else (0, 140, 255)
        cv2.rectangle(cuadro, (x1, y1), (x2, y2), color, 2)
        etiqueta = f"{placa.visible if placa else texto.replace('_', '') or '?'}  {conf:.0%}"
        (w, h), _ = cv2.getTextSize(etiqueta, cv2.FONT_HERSHEY_SIMPLEX, 0.7, 2)
        y = max(y1 - 8, h + 8)
        cv2.rectangle(cuadro, (x1, y - h - 8), (x1 + w + 10, y + 4), color, -1)
        cv2.putText(cuadro, etiqueta, (x1 + 5, y - 2), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2)
    return cuadro


class Caja:
    """Cliente del endpoint de cámaras de la caja local."""

    def __init__(self, url: str, token: str, camara: str):
        self.url = url.rstrip("/") + "/api/camara/evento"
        self.token, self.camara = token, camara
        self.estado = "sin enviar"

    def enviar(self, placa: str) -> bool:
        datos = json.dumps({"camara": self.camara, "placa": placa}).encode()
        req = urllib.request.Request(self.url, data=datos, method="POST",
                                     headers={"content-type": "application/json", "x-camara-token": self.token})
        try:
            with urllib.request.urlopen(req, timeout=3) as r:
                self.estado = "conectada" if r.status == 200 else f"respuesta {r.status}"
                return r.status == 200
        except urllib.error.HTTPError as e:
            self.estado = "token inválido" if e.code == 401 else f"error {e.code}"
        except (urllib.error.URLError, TimeoutError, OSError):
            self.estado = "sin conexión (¿está abierta la caja?)"
        return False


class Vista:
    """Vista previa web: video anotado (MJPEG) y últimas lecturas."""

    def __init__(self, puerto: int, caja: Caja, fuente: str):
        self.jpeg = b""
        self.lecturas: deque = deque(maxlen=30)
        self.fps = 0.0
        self.caja, self.fuente = caja, fuente
        self.lock = threading.Lock()
        vista = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):  # silencio
                pass

            def do_GET(self):
                if self.path == "/":
                    cuerpo = PAGINA.encode()
                    self.send_response(200)
                    self.send_header("content-type", "text/html; charset=utf-8")
                    self.send_header("content-length", str(len(cuerpo)))
                    self.end_headers()
                    self.wfile.write(cuerpo)
                elif self.path == "/lecturas":
                    with vista.lock:
                        cuerpo = json.dumps({"lecturas": list(vista.lecturas), "fps": round(vista.fps, 1),
                                             "caja": vista.caja.estado, "camara": vista.caja.camara,
                                             "destino": vista.caja.url, "fuente": vista.fuente,
                                             "modelos": f"{DETECTOR} + {OCR}"}).encode()
                    self.send_response(200)
                    self.send_header("content-type", "application/json")
                    self.end_headers()
                    self.wfile.write(cuerpo)
                elif self.path == "/video":
                    self.send_response(200)
                    self.send_header("content-type", "multipart/x-mixed-replace; boundary=f")
                    self.end_headers()
                    try:
                        while True:
                            with vista.lock:
                                j = vista.jpeg
                            if j:
                                self.wfile.write(b"--f\r\ncontent-type: image/jpeg\r\ncontent-length: " + str(len(j)).encode() + b"\r\n\r\n" + j + b"\r\n")
                            time.sleep(0.08)
                    except (BrokenPipeError, ConnectionResetError):
                        pass
                else:
                    self.send_error(404)

        self.srv = ThreadingHTTPServer(("127.0.0.1", puerto), H)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def cuadro(self, img):
        ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 75])
        if ok:
            with self.lock:
                self.jpeg = buf.tobytes()

    def lectura(self, d: dict):
        with self.lock:
            self.lecturas.appendleft(d)


def abrir_fuente(fuente: str):
    if fuente.isdigit():
        backend = cv2.CAP_AVFOUNDATION if platform.system() == "Darwin" else cv2.CAP_ANY
        cap = cv2.VideoCapture(int(fuente), backend)
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)
    else:
        cap = cv2.VideoCapture(fuente)
    return cap


def modo_imagen(alpr, ruta: str, salida: str | None) -> int:
    img = cv2.imread(ruta)
    if img is None:
        print(f"No se pudo abrir la imagen {ruta}")
        return 1
    t = time.perf_counter()
    lecturas = analizar(alpr, img)
    ms = (time.perf_counter() - t) * 1000
    if not lecturas:
        print(f"Sin placas detectadas ({ms:.0f} ms)")
    for _, texto, placa, conf in lecturas:
        print(json.dumps({"ocr": texto, "placa": placa.texto if placa else None, "visible": placa.visible if placa else None,
                          "clase": placa.clase if placa else None, "confianza": round(conf, 3), "ms": round(ms)}, ensure_ascii=False))
    if salida:
        cv2.imwrite(salida, dibujar(img.copy(), lecturas))
        print(f"Imagen anotada: {salida}")
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Lectura de placas para la caja de Republic Parking")
    ap.add_argument("--fuente", default=os.environ.get("LPR_FUENTE", "0"), help="índice de cámara (0 = laptop), archivo de video o URL RTSP")
    ap.add_argument("--camara", choices=["entrada", "salida"], default=os.environ.get("LPR_CAMARA", "entrada"))
    ap.add_argument("--caja", default=os.environ.get("CAJA_URL", "http://127.0.0.1:8080"))
    ap.add_argument("--token", default=os.environ.get("TOKEN_CAMARA", "demo"))
    ap.add_argument("--puerto", type=int, default=int(os.environ.get("LPR_PUERTO", "8090")), help="puerto de la vista previa")
    ap.add_argument("--votos", type=int, default=3, help="lecturas iguales para confirmar una placa")
    ap.add_argument("--confianza", type=float, default=0.6, help="confianza mínima del OCR (0 a 1)")
    ap.add_argument("--imagen", help="analiza una foto y termina (sin cámara)")
    ap.add_argument("--anotada", help="con --imagen, guarda la foto con los recuadros")
    ap.add_argument("--sin-enviar", action="store_true", help="no envía las lecturas a la caja")
    a = ap.parse_args(argv)

    print(f"Cargando modelos {DETECTOR} + {OCR}...")
    alpr = cargar_alpr()
    if a.imagen:
        return modo_imagen(alpr, a.imagen, a.anotada)

    caja = Caja(a.caja, a.token, a.camara)
    vista = Vista(a.puerto, caja, a.fuente)
    votos = Votacion(votos_minimos=a.votos, confianza_minima=a.confianza)
    cap = abrir_fuente(a.fuente)
    if not cap.isOpened():
        print("No se pudo abrir la cámara. En Mac: Configuración del Sistema > Privacidad y seguridad > Cámara,"
              " y permita la app desde la que ejecuta este programa (Terminal).")
        return 2
    print(f"Leyendo placas de la cámara {a.fuente} ({a.camara}). Vista previa: http://127.0.0.1:{a.puerto}  ·  Ctrl+C para salir")

    fallos, t_prev = 0, time.perf_counter()
    try:
        while True:
            ok, cuadro = cap.read()
            if not ok:
                fallos += 1
                if fallos > 50:
                    print("La cámara dejó de enviar imagen.")
                    return 3
                time.sleep(0.1)
                continue
            fallos = 0
            lecturas = analizar(alpr, cuadro)
            mejor = max((x for x in lecturas if x[2]), key=lambda x: x[3], default=None)
            confirmada = votos.agregar(mejor[2].texto if mejor else None, mejor[3] if mejor else 0.0)
            if confirmada:
                p = mejor[2]
                enviada = False if a.sin_enviar else caja.enviar(p.texto)
                vista.lectura({"hora": time.strftime("%H:%M:%S"), "placa": p.texto, "visible": p.visible, "clase": p.clase,
                               "confianza": round(mejor[3], 3), "enviada": enviada})
                print(f"{time.strftime('%H:%M:%S')}  {p.visible:<12} {p.clase:<20} {mejor[3]:.0%}  "
                      f"{'enviada a la caja' if enviada else 'no enviada: ' + caja.estado}")
            ahora = time.perf_counter()
            vista.fps = 0.8 * vista.fps + 0.2 * (1 / max(ahora - t_prev, 1e-3))
            t_prev = ahora
            vista.cuadro(dibujar(cuadro, lecturas))
    except KeyboardInterrupt:
        print("\nDetenido.")
        return 0
    finally:
        cap.release()


PAGINA = """<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Cámara de placas · Republic Parking</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{margin:0;font:15px system-ui,sans-serif;background:#0f1a24;color:#e8eef2}header{padding:14px 20px;background:#14324a;display:flex;gap:18px;align-items:center;flex-wrap:wrap}
h1{font-size:18px;margin:0}.st{font-size:13px;color:#9fb6bf}.st b{color:#fff;font-weight:600}main{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:16px;padding:16px}
@media(max-width:900px){main{grid-template-columns:1fr}}img{width:100%;border-radius:10px;background:#000}table{width:100%;border-collapse:collapse}td,th{padding:8px 6px;border-bottom:1px solid #24394a;text-align:left;font-size:14px}
th{color:#9fb6bf;font-weight:600;font-size:12px;text-transform:uppercase}.pl{font:700 18px ui-monospace,monospace}.ok{color:#5fd38a}.no{color:#ffb35c}p{color:#9fb6bf;font-size:13px}</style></head><body>
<header><h1>Cámara de placas</h1><span class="st">Cámara <b id="cam"></b></span><span class="st">Caja: <b id="caja"></b></span><span class="st"><b id="fps"></b> cuadros/s</span></header>
<main><div><img src="/video" alt="Video de la cámara con las placas detectadas"><p id="mod"></p></div>
<div><table><thead><tr><th>Hora</th><th>Placa</th><th>Conf.</th><th>Caja</th></tr></thead><tbody id="l"><tr><td colspan="4">Muestre una placa a la cámara.</td></tr></tbody></table>
<p>Una placa se confirma al leerse igual en 3 cuadros y se envía a la caja; la misma placa no se repite en 30 segundos. En la caja, la placa aparece en “Boleto de entrada” (o al pulsar “Leer cámara de salida”).</p></div></main>
<script>async function f(){try{const r=await (await fetch('/lecturas')).json();cam.textContent=r.camara+' · fuente '+r.fuente;caja.textContent=r.caja;fps.textContent=r.fps;mod.textContent='Modelos: '+r.modelos+' · destino '+r.destino;
if(r.lecturas.length)l.innerHTML=r.lecturas.map(x=>`<tr><td>${x.hora}</td><td><span class="pl">${x.visible}</span><br><small>${x.clase}</small></td><td>${Math.round(x.confianza*100)} %</td><td class="${x.enviada?'ok':'no'}">${x.enviada?'Enviada':'No enviada'}</td></tr>`).join('')}catch{}}
setInterval(f,1000);f()</script></body></html>"""

if __name__ == "__main__":
    sys.exit(main())

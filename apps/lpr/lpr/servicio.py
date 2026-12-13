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
import ssl
import sys
import threading
import time
import urllib.error
import urllib.request
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import cv2
import numpy as np

from pathlib import Path

from .placas import normalizar
from .votacion import Votacion

DETECTOR = os.environ.get("LPR_DETECTOR", "yolo-v9-t-384-license-plate-end2end")
OCR = os.environ.get("LPR_OCR", "cct-s-v2-global-model")


def cargar_alpr():
    from fast_alpr import ALPR  # import diferido: la primera vez descarga los modelos (unos 10 MB)

    # Solo CPU: en Mac, ONNX Runtime elige CoreML y el detector falla en cada imagen sin placas
    # (forma dinámica vacía no soportada), llenando el registro de errores. En CPU tarda ~150 ms por imagen.
    cpu = ["CPUExecutionProvider"]
    return ALPR(detector_model=DETECTOR, ocr_model=OCR, detector_conf_thresh=0.35, detector_providers=cpu, ocr_providers=cpu, ocr_device="cpu")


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


class Motor:
    """Reconocimiento, confirmación y envío a la caja; lo usan la cámara del navegador y la de OpenCV."""

    def __init__(self, alpr, caja: Caja, votos: Votacion, enviar: bool):
        self.alpr, self.caja, self.votos, self.enviar = alpr, caja, votos, enviar
        self.lecturas: deque = deque(maxlen=30)
        self.fps = 0.0
        self._t = time.perf_counter()
        self.lock = threading.Lock()

    def procesar(self, cuadro):
        with self.lock:
            lecturas = analizar(self.alpr, cuadro)
            mejor = max((x for x in lecturas if x[2]), key=lambda x: x[3], default=None)
            confirmada = self.votos.agregar(mejor[2].texto if mejor else None, mejor[3] if mejor else 0.0)
            ahora = time.perf_counter()
            self.fps = 0.8 * self.fps + 0.2 * (1 / max(ahora - self._t, 1e-3))
            self._t = ahora
        nueva = None
        if confirmada:
            p = mejor[2]
            enviada = self.caja.enviar(p.texto) if self.enviar else False
            nueva = {"hora": time.strftime("%H:%M:%S"), "placa": p.texto, "visible": p.visible, "clase": p.clase,
                     "confianza": round(mejor[3], 3), "enviada": enviada}
            self.lecturas.appendleft(nueva)
            print(f"{nueva['hora']}  {p.visible:<12} {p.clase:<20} {mejor[3]:.0%}  "
                  f"{'enviada a la caja' if enviada else 'no enviada: ' + self.caja.estado}", flush=True)
        return lecturas, nueva


class Vista:
    """Página local: cámara del navegador (o video de OpenCV), recuadros y últimas lecturas."""

    def __init__(self, puerto: int, motor: Motor, fuente: str, certificado: tuple[str, str] | None = None):
        self.jpeg = b""
        self.motor, self.fuente = motor, fuente
        self.lock = threading.Lock()
        vista = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):  # silencio
                pass

            def _json(self, obj, code=200):
                cuerpo = json.dumps(obj, ensure_ascii=False).encode()
                self.send_response(code)
                self.send_header("content-type", "application/json; charset=utf-8")
                self.send_header("content-length", str(len(cuerpo)))
                self.end_headers()
                self.wfile.write(cuerpo)

            def do_POST(self):
                if self.path != "/analizar":
                    return self.send_error(404)
                n = int(self.headers.get("content-length") or 0)
                if not 0 < n <= 8_000_000:
                    return self._json({"error": "imagen vacía o muy grande"}, 400)
                img = cv2.imdecode(np.frombuffer(self.rfile.read(n), np.uint8), cv2.IMREAD_COLOR)
                if img is None:
                    return self._json({"error": "imagen inválida"}, 400)
                lecturas, nueva = vista.motor.procesar(img)
                self._json({"lecturas": [{"caja": list(c), "texto": t.replace("_", ""), "placa": p.texto if p else None,
                                          "visible": p.visible if p else None, "confianza": round(conf, 3)}
                                         for c, t, p, conf in lecturas], "nueva": nueva})

            def do_GET(self):
                if self.path == "/":
                    cuerpo = PAGINA.replace("__MODO__", "navegador" if vista.fuente == "navegador" else "servidor").encode()
                    self.send_response(200)
                    self.send_header("content-type", "text/html; charset=utf-8")
                    self.send_header("content-length", str(len(cuerpo)))
                    self.end_headers()
                    self.wfile.write(cuerpo)
                elif self.path == "/lecturas":
                    m = vista.motor
                    self._json({"lecturas": list(m.lecturas), "fps": round(m.fps, 1), "caja": m.caja.estado,
                                "camara": m.caja.camara, "destino": m.caja.url, "fuente": vista.fuente,
                                "modelos": f"{DETECTOR} + {OCR}"})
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

        # Con --celular escucha en la red local con HTTPS: el navegador del teléfono solo da la cámara a páginas seguras.
        self.srv = ThreadingHTTPServer(("0.0.0.0" if certificado else "127.0.0.1", puerto), H)
        if certificado:
            ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            ctx.load_cert_chain(*certificado)
            self.srv.socket = ctx.wrap_socket(self.srv.socket, server_side=True)

    def iniciar(self, bloquear=False):
        if bloquear:
            self.srv.serve_forever()
        else:
            threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def cuadro(self, img):
        ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 75])
        if ok:
            with self.lock:
                self.jpeg = buf.tobytes()


def abrir_fuente(fuente: str):
    if fuente.isdigit():
        sistema = platform.system()
        backend = cv2.CAP_AVFOUNDATION if sistema == "Darwin" else cv2.CAP_DSHOW if sistema == "Windows" else cv2.CAP_ANY
        cap = cv2.VideoCapture(int(fuente), backend)
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)
    else:
        cap = cv2.VideoCapture(fuente)
    return cap


def abrir_con_espera(fuente: str, segundos: int = 30):
    """En macOS la primera apertura pide permiso y falla mientras el usuario no responde: se reintenta."""
    fin = time.time() + segundos
    while True:
        cap = abrir_fuente(fuente)
        if cap.isOpened() and cap.read()[0]:
            return cap
        cap.release()
        if time.time() > fin:
            return None
        print("Esperando la cámara (si macOS pide permiso, acéptelo)...", flush=True)
        time.sleep(2)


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
    ap.add_argument("--fuente", default=os.environ.get("LPR_FUENTE", "navegador"),
                    help="navegador (cámara de la laptop desde Chrome o Safari), índice de cámara (0, 1), archivo de video o URL RTSP")
    ap.add_argument("--camara", choices=["entrada", "salida"], default=os.environ.get("LPR_CAMARA", "entrada"))
    ap.add_argument("--caja", default=os.environ.get("CAJA_URL", "http://127.0.0.1:8080"))
    ap.add_argument("--token", default=os.environ.get("TOKEN_CAMARA", "demo"))
    ap.add_argument("--puerto", type=int, default=int(os.environ.get("LPR_PUERTO", "8090")), help="puerto de la vista previa")
    ap.add_argument("--votos", type=int, default=3, help="lecturas iguales para confirmar una placa")
    ap.add_argument("--confianza", type=float, default=0.6, help="confianza mínima del OCR (0 a 1)")
    ap.add_argument("--imagen", help="analiza una foto y termina (sin cámara)")
    ap.add_argument("--anotada", help="con --imagen, guarda la foto con los recuadros")
    ap.add_argument("--sin-enviar", action="store_true", help="no envía las lecturas a la caja")
    ap.add_argument("--celular", action="store_true",
                    help="permite abrir la página desde un celular en la misma red Wi-Fi (HTTPS con certificado propio)")
    ap.add_argument("--qr", action="store_true",
                    help="lector del QR del boleto (sin modelos de placas): la caja abre el boleto leído en Salida y cobro")
    a = ap.parse_args(argv)

    if a.qr:
        from .qr import main as main_qr

        return main_qr(a)
    print(f"Cargando modelos {DETECTOR} + {OCR}...")
    alpr = cargar_alpr()
    if a.imagen:
        return modo_imagen(alpr, a.imagen, a.anotada)

    caja = Caja(a.caja, a.token, a.camara)
    votos = Votacion(votos_minimos=a.votos, confianza_minima=a.confianza)
    motor = Motor(alpr, caja, votos, enviar=not a.sin_enviar)
    cert = None
    url = f"http://127.0.0.1:{a.puerto}"
    if a.celular:
        from .red import certificado, ip_local, qr_terminal

        ip = ip_local()
        cert = certificado(Path(os.environ.get("LPR_CERTS", Path(__file__).resolve().parents[1] / ".certs")), ip)
        url = f"https://{ip}:{a.puerto}"
    vista = Vista(a.puerto, motor, a.fuente, cert)

    if a.fuente == "navegador":
        if a.celular:
            print(qr_terminal(url), flush=True)
            print(f"Listo para el celular. Conéctelo a la misma red Wi-Fi que esta computadora y abra {url}\n"
                  "(o escanee el código QR). El navegador avisará que el certificado no es de confianza: es el de esta demo;"
                  " elija «Avanzado» y «Continuar» (Safari: «Mostrar detalles» y «visitar este sitio web»)."
                  " Luego presione «Activar cámara» y permita la cámara. Ctrl+C para salir.", flush=True)
        else:
            print(f"Listo. Abra {url} en Chrome, Edge o Safari y presione «Activar cámara». Ctrl+C para salir.", flush=True)
        try:
            vista.iniciar(bloquear=True)
        except KeyboardInterrupt:
            print("\nDetenido.")
        return 0

    vista.iniciar()
    cap = abrir_con_espera(a.fuente)
    if cap is None:
        print("No se pudo abrir la cámara. Use la cámara del navegador (sin --fuente). En Mac, dé permiso a Terminal en"
              " Configuración del Sistema > Privacidad y seguridad > Cámara; en Windows, en Configuración > Privacidad > Cámara.")
        return 2
    print(f"Leyendo placas de la cámara {a.fuente} ({a.camara}). Vista previa: {url}  ·  Ctrl+C para salir", flush=True)
    fallos = 0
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
            lecturas, _ = motor.procesar(cuadro)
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
@media(max-width:900px){main{grid-template-columns:1fr}}.vid{position:relative;background:#000;border-radius:10px;overflow:hidden;min-height:240px}
.vid video,.vid img{display:block;width:100%}.vid canvas{position:absolute;inset:0;width:100%;height:100%}
.ctl{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:10px}button,select{font:inherit;min-height:44px;border-radius:8px;border:1px solid #3a5568;background:#1c3a52;color:#fff;padding:0 14px}
button.pri{background:#2f7de1;border-color:#2f7de1;font-weight:600}.msg{padding:10px 12px;border-radius:8px;background:#3a2a10;color:#ffd79a;margin-bottom:10px}.msg:empty{display:none}
table{width:100%;border-collapse:collapse}td,th{padding:8px 6px;border-bottom:1px solid #24394a;text-align:left;font-size:14px}
th{color:#9fb6bf;font-weight:600;font-size:12px;text-transform:uppercase}.pl{font:700 18px ui-monospace,monospace}.ok{color:#5fd38a}.no{color:#ffb35c}p{color:#9fb6bf;font-size:13px}</style></head><body>
<header><h1>Cámara de placas</h1><span class="st">Cámara <b id="cam"></b></span><span class="st">Caja: <b id="caja">—</b></span><span class="st"><b id="fps">0</b> lecturas/s</span></header>
<main><div><div class="ctl" id="ctl"><button class="pri" id="act">Activar cámara</button><select id="sel" hidden aria-label="Cámara"></select></div>
<div class="msg" id="msg" role="alert"></div>
<div class="vid" id="vid"><video id="v" playsinline muted hidden></video><canvas id="cv"></canvas></div><p id="mod"></p></div>
<div><table><thead><tr><th>Hora</th><th>Placa</th><th>Conf.</th><th>Caja</th></tr></thead><tbody id="l"><tr><td colspan="4">Active la cámara y muestre una placa.</td></tr></tbody></table>
<p>Una placa se confirma al leerse igual en 3 imágenes y se envía a la caja; no se repite mientras siga frente a la cámara. En la caja aparece sola en “Boleto de entrada”.</p></div></main>
<script>
const MODO='__MODO__',$=s=>document.querySelector(s),v=$('#v'),cv=$('#cv'),g=cv.getContext('2d');
let stream=null,corriendo=false,ultimas=[];
async function estado(){try{const r=await (await fetch('/lecturas')).json();$('#cam').textContent=r.camara+(MODO==='servidor'?' · fuente '+r.fuente:' · navegador');$('#caja').textContent=r.caja;$('#fps').textContent=r.fps;$('#mod').textContent='Modelos: '+r.modelos+' · destino '+r.destino;
 if(r.lecturas.length)$('#l').innerHTML=r.lecturas.map(x=>`<tr><td>${x.hora}</td><td><span class="pl">${x.visible}</span><br><small>${x.clase}</small></td><td>${Math.round(x.confianza*100)} %</td><td class="${x.enviada?'ok':'no'}">${x.enviada?'Enviada':'No enviada'}</td></tr>`).join('')}catch{}}
setInterval(estado,1000);estado();
function dibujar(L,w,h){cv.width=w;cv.height=h;g.clearRect(0,0,w,h);g.lineWidth=Math.max(2,w/400);g.font=`bold ${Math.round(w/40)}px system-ui`;
 for(const x of L){const [x1,y1,x2,y2]=x.caja,c=x.placa?'#3cb44b':'#ff8c00';g.strokeStyle=c;g.strokeRect(x1,y1,x2-x1,y2-y1);const t=`${x.visible||x.texto||'?'}  ${Math.round(x.confianza*100)}%`;const tw=g.measureText(t).width+12,th=Math.round(w/40)+10;g.fillStyle=c;g.fillRect(x1,Math.max(0,y1-th),tw,th);g.fillStyle='#fff';g.fillText(t,x1+6,Math.max(th-8,y1-8))}}
async function camaras(){const d=(await navigator.mediaDevices.enumerateDevices()).filter(x=>x.kind==='videoinput');const s=$('#sel');const cur=stream?.getVideoTracks()[0]?.getSettings().deviceId;
 s.innerHTML=d.map((x,i)=>`<option value="${x.deviceId}"${x.deviceId===cur?' selected':''}>${x.label||'Cámara '+(i+1)}</option>`).join('');s.hidden=d.length<2}
async function activar(id){$('#msg').textContent='';
 if(!navigator.mediaDevices?.getUserMedia){$('#msg').textContent=location.hostname==='127.0.0.1'||location.hostname==='localhost'?'Este navegador no permite usar la cámara aquí. Abra la página en Chrome o Safari.':'El navegador solo da la cámara a páginas seguras. En la computadora, inicie la cámara de placas con la opción --celular y abra la dirección https que muestra.';return}
 try{stream?.getTracks().forEach(t=>t.stop());stream=await navigator.mediaDevices.getUserMedia({video:id?{deviceId:{exact:id},width:{ideal:1280},height:{ideal:720}}:{width:{ideal:1280},height:{ideal:720},facingMode:'environment'},audio:false});
  v.srcObject=stream;v.hidden=false;await v.play();$('#act').textContent='Cámara activa';$('#act').disabled=true;await camaras();if(!corriendo){corriendo=true;ciclo()}}
 catch(e){$('#msg').textContent=e.name==='NotAllowedError'?'El navegador no tiene permiso para la cámara. Haga clic en el ícono de cámara de la barra de direcciones y permita el acceso; en Mac revise también Configuración del Sistema > Privacidad y seguridad > Cámara para Chrome o Safari.':e.name==='NotFoundError'?'No se encontró ninguna cámara.':e.name==='NotReadableError'?'La cámara está en uso por otra aplicación (Zoom, Teams, FaceTime). Ciérrela y vuelva a intentar.':'No se pudo abrir la cámara: '+e.message}}
async function ciclo(){const tmp=document.createElement('canvas');
 while(corriendo){if(!v.videoWidth){await new Promise(r=>setTimeout(r,200));continue}
  const w=v.videoWidth,h=v.videoHeight;tmp.width=w;tmp.height=h;tmp.getContext('2d').drawImage(v,0,0,w,h);
  const b=await new Promise(r=>tmp.toBlob(r,'image/jpeg',.85));
  try{const r=await (await fetch('/analizar',{method:'POST',body:b})).json();dibujar(r.lecturas||[],w,h);if(r.nueva)estado()}catch{await new Promise(r=>setTimeout(r,1000))}}}
if(MODO==='servidor'){$('#ctl').hidden=true;$('#vid').innerHTML='<img src="/video" alt="Video de la cámara con las placas detectadas">'}
else{$('#act').onclick=()=>activar();$('#sel').onchange=e=>activar(e.target.value);
 navigator.permissions?.query({name:'camera'}).then(p=>{if(p.state==='granted')activar()}).catch(()=>{})}
</script></body></html>"""

if __name__ == "__main__":
    sys.exit(main())

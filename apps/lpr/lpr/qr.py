"""Lector del QR del boleto con la cámara del celular (o de la computadora).

El celular abre una página segura (HTTPS con el certificado propio de la demo), toma imágenes de la cámara y las
envía aquí; OpenCV busca el QR y, cuando lee uno nuevo, lo manda a la caja (POST /api/qr/evento). La caja verifica
la firma del QR y abre ese boleto en "Salida y cobro". No necesita los modelos de placas: arranca en segundos.
"""
from __future__ import annotations

import json
import os
import ssl
import threading
import time
import urllib.error
import urllib.request
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import cv2
import numpy as np


def decodificar(detector, img) -> tuple[str, list[list[float]] | None]:
    """Texto del QR de la imagen y sus esquinas; prueba también en gris y más grande si el primero falla."""
    for prueba in (img, cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)):
        texto, puntos, _ = detector.detectAndDecode(prueba)
        if texto:
            return texto, puntos.reshape(-1, 2).tolist() if puntos is not None else None
    h, w = img.shape[:2]
    if max(h, w) < 1000:
        grande = cv2.resize(img, (w * 2, h * 2), interpolation=cv2.INTER_CUBIC)
        texto, puntos, _ = detector.detectAndDecode(grande)
        if texto:
            return texto, (puntos.reshape(-1, 2) / 2).tolist() if puntos is not None else None
    return "", None


class CajaQr:
    """Envía a la caja cada QR leído; la caja responde con el número de boleto o el motivo del rechazo."""

    def __init__(self, url: str, token: str):
        self.url = url.rstrip("/") + "/api/qr/evento"
        self.token = token
        self.estado = "sin enviar"

    def enviar(self, qr: str) -> tuple[bool, str]:
        req = urllib.request.Request(self.url, data=json.dumps({"qr": qr}).encode(), method="POST",
                                     headers={"content-type": "application/json", "x-camara-token": self.token})
        try:
            with urllib.request.urlopen(req, timeout=3) as r:
                d = json.loads(r.read() or b"{}")
                self.estado = "conectada"
                return True, f"Boleto {d.get('numero', '')}"
        except urllib.error.HTTPError as e:
            try:
                d = json.loads(e.read() or b"{}")
            except ValueError:
                d = {}
            self.estado = "token inválido" if e.code == 401 else "conectada"
            return False, d.get("mensaje") or f"La caja respondió {e.code}"
        except (urllib.error.URLError, TimeoutError, OSError):
            self.estado = "sin conexión (¿está abierta la caja?)"
            return False, "La caja no responde"


class LectorQr:
    def __init__(self, caja: CajaQr, repetir_seg: float = 8.0):
        self.caja = caja
        self.detector = cv2.QRCodeDetector()
        self.lecturas: deque = deque(maxlen=20)
        self.repetir_seg = repetir_seg
        self._ultimo = ("", 0.0)
        self.lock = threading.Lock()

    def procesar(self, img):
        with self.lock:
            texto, puntos = decodificar(self.detector, img)
        nueva = None
        if texto:
            ahora = time.monotonic()
            # El mismo QR frente a la cámara no se reenvía durante unos segundos.
            if texto != self._ultimo[0] or ahora - self._ultimo[1] > self.repetir_seg:
                ok, detalle = self.caja.enviar(texto)
                nueva = {"hora": time.strftime("%H:%M:%S"), "ok": ok, "detalle": detalle}
                self.lecturas.appendleft(nueva)
                print(f"{nueva['hora']}  QR {'enviado: ' + detalle if ok else 'rechazado: ' + detalle}", flush=True)
            self._ultimo = (texto, ahora)
        return puntos, nueva


def servir(puerto: int, lector: LectorQr, certificado: tuple[str, str] | None):
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _enviar(self, cuerpo: bytes, tipo: str, code=200):
            self.send_response(code)
            self.send_header("content-type", tipo)
            self.send_header("content-length", str(len(cuerpo)))
            self.end_headers()
            self.wfile.write(cuerpo)

        def _json(self, obj, code=200):
            self._enviar(json.dumps(obj, ensure_ascii=False).encode(), "application/json; charset=utf-8", code)

        def do_POST(self):
            if self.path != "/leer":
                return self.send_error(404)
            n = int(self.headers.get("content-length") or 0)
            if not 0 < n <= 8_000_000:
                return self._json({"error": "imagen vacía o muy grande"}, 400)
            img = cv2.imdecode(np.frombuffer(self.rfile.read(n), np.uint8), cv2.IMREAD_COLOR)
            if img is None:
                return self._json({"error": "imagen inválida"}, 400)
            puntos, nueva = lector.procesar(img)
            self._json({"puntos": puntos, "nueva": nueva})

        def do_GET(self):
            if self.path in ("/", "/qr"):
                self._enviar(PAGINA.encode(), "text/html; charset=utf-8")
            elif self.path == "/lecturas":
                self._json({"lecturas": list(lector.lecturas), "caja": lector.caja.estado, "destino": lector.caja.url})
            else:
                self.send_error(404)

    srv = ThreadingHTTPServer(("0.0.0.0" if certificado else "127.0.0.1", puerto), H)
    if certificado:
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(*certificado)
        srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
    return srv


def main(a) -> int:
    lector = LectorQr(CajaQr(a.caja, a.token))
    cert = None
    url = f"http://127.0.0.1:{a.puerto}"
    if a.celular:
        from .red import certificado, ip_local, qr_terminal

        ip = ip_local()
        cert = certificado(Path(os.environ.get("LPR_CERTS", Path(__file__).resolve().parents[1] / ".certs")), ip)
        url = f"https://{ip}:{a.puerto}"
        print(qr_terminal(url), flush=True)
    srv = servir(a.puerto, lector, cert)
    print(f"Lector de QR de boletos listo. Abra {url} en el celular (misma red Wi-Fi) y apunte al QR del boleto."
          " Si avisa que el certificado no es de confianza, elija «Avanzado» y «Continuar». Ctrl+C para salir.", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\nDetenido.")
    return 0


PAGINA = """<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Lector de QR · Republic Parking</title>
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<style>*{box-sizing:border-box}body{margin:0;font:16px system-ui,sans-serif;background:#0f1a24;color:#e8eef2;min-height:100vh}
header{padding:14px 18px;background:#14324a;display:flex;justify-content:space-between;align-items:center;gap:10px}
h1{font-size:18px;margin:0}.st{font-size:13px;color:#9fb6bf}main{padding:14px;max-width:720px;margin:0 auto}
.vid{position:relative;background:#000;border-radius:14px;overflow:hidden;aspect-ratio:3/4;max-height:62vh;margin:0 auto}
.vid video{width:100%;height:100%;object-fit:cover;display:block}.vid canvas{position:absolute;inset:0;width:100%;height:100%}
.mira{position:absolute;inset:18%;border:3px solid rgba(255,255,255,.55);border-radius:16px;pointer-events:none}
button{font:inherit;min-height:52px;border-radius:10px;border:0;background:#2f7de1;color:#fff;font-weight:700;width:100%;margin:12px 0}
.msg{padding:12px;border-radius:10px;background:#3a2a10;color:#ffd79a;margin:10px 0}.msg:empty{display:none}
.res{padding:14px;border-radius:12px;margin:10px 0;font-size:18px;font-weight:700;text-align:center}.res.ok{background:#1d5c37}.res.no{background:#6b2121}.res:empty{display:none}
ul{list-style:none;padding:0;margin:8px 0}li{padding:8px 0;border-bottom:1px solid #24394a;font-size:14px}li b{font-family:ui-monospace,monospace}p{color:#9fb6bf;font-size:13px}</style></head><body>
<header><h1>Lector de QR del boleto</h1><span class="st">Caja: <b id="caja">—</b></span></header>
<main><div class="vid"><video id="v" playsinline muted></video><canvas id="cv"></canvas><div class="mira"></div></div>
<button id="act">Activar cámara</button><div class="msg" id="msg" role="alert"></div><div class="res" id="res" aria-live="polite"></div>
<ul id="l"></ul><p>Apunte la cámara al QR del boleto (impreso o en la pantalla de la caja). Al leerlo, la caja abre ese boleto en “Salida y cobro”.</p></main>
<script>
const $=s=>document.querySelector(s),v=$('#v'),cv=$('#cv'),g=cv.getContext('2d');let stream=null,corriendo=false;
const vibrar=()=>{try{navigator.vibrate&&navigator.vibrate(120)}catch{}};
async function estado(){try{const r=await (await fetch('/lecturas')).json();$('#caja').textContent=r.caja;
 $('#l').innerHTML=r.lecturas.map(x=>`<li>${x.hora} · <b>${x.ok?'✓':'✗'}</b> ${x.detalle}</li>`).join('')}catch{}}
setInterval(estado,2000);estado();
async function activar(){$('#msg').textContent='';
 if(!navigator.mediaDevices?.getUserMedia){$('#msg').textContent='El navegador solo da la cámara a páginas seguras: abra la dirección https que muestra la caja.';return}
 try{stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment',width:{ideal:1280},height:{ideal:720}},audio:false});
  v.srcObject=stream;await v.play();$('#act').hidden=true;if(!corriendo){corriendo=true;ciclo()}}
 catch(e){$('#msg').textContent=e.name==='NotAllowedError'?'Permita el uso de la cámara para esta página (ícono de la barra de direcciones o Ajustes del navegador).':'No se pudo abrir la cámara: '+e.message}}
function marcar(p,w,h){const r=v.getBoundingClientRect();cv.width=r.width;cv.height=r.height;g.clearRect(0,0,cv.width,cv.height);if(!p)return;
 // El video llena el recuadro (object-fit: cover): se convierten las esquinas a la escala visible.
 const s=Math.max(r.width/w,r.height/h),ox=(r.width-w*s)/2,oy=(r.height-h*s)/2;g.strokeStyle='#3cb44b';g.lineWidth=5;g.beginPath();
 p.forEach(([x,y],i)=>{const X=x*s+ox,Y=y*s+oy;i?g.lineTo(X,Y):g.moveTo(X,Y)});g.closePath();g.stroke()}
async function ciclo(){const tmp=document.createElement('canvas');
 while(corriendo){if(!v.videoWidth){await new Promise(r=>setTimeout(r,200));continue}
  const w=v.videoWidth,h=v.videoHeight,k=Math.min(1,1280/Math.max(w,h));tmp.width=Math.round(w*k);tmp.height=Math.round(h*k);tmp.getContext('2d').drawImage(v,0,0,tmp.width,tmp.height);
  const b=await new Promise(r=>tmp.toBlob(r,'image/jpeg',.85));
  try{const r=await (await fetch('/leer',{method:'POST',body:b})).json();marcar(r.puntos,tmp.width,tmp.height);
   if(r.nueva){const x=r.nueva;$('#res').className='res '+(x.ok?'ok':'no');$('#res').textContent=x.ok?x.detalle+' enviado a la caja':x.detalle;if(x.ok)vibrar();estado()}}
  catch{await new Promise(r=>setTimeout(r,1000))}}}
$('#act').onclick=activar;navigator.permissions?.query({name:'camera'}).then(p=>{if(p.state==='granted')activar()}).catch(()=>{});
</script></body></html>"""

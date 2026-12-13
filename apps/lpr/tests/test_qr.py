import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import cv2
import numpy as np
import qrcode

from lpr.qr import CajaQr, LectorQr, decodificar


def imagen_qr(texto: str, escala: int = 6):
    q = qrcode.QRCode(border=4)
    q.add_data(texto)
    q.make(fit=True)
    m = np.array(q.get_matrix(), dtype=np.uint8)
    gris = np.kron(np.where(m, 0, 255).astype(np.uint8), np.ones((escala, escala), np.uint8))
    arr = cv2.cvtColor(gris, cv2.COLOR_GRAY2BGR)
    # Sobre un fondo más grande, como una foto del boleto
    fondo = np.full((arr.shape[0] + 200, arr.shape[1] + 300, 3), 230, np.uint8)
    fondo[100:100 + arr.shape[0], 150:150 + arr.shape[1]] = arr
    return fondo


def test_decodifica_qr_del_boleto():
    texto = "2027-000123.P123456.Ab3dE9fG"
    leido, puntos = decodificar(cv2.QRCodeDetector(), imagen_qr(texto))
    assert leido == texto
    assert puntos and len(puntos) == 4


def test_envia_una_vez_y_reporta_respuesta_de_la_caja():
    recibidos = []

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def do_POST(self):
            cuerpo = json.loads(self.rfile.read(int(self.headers["content-length"])))
            recibidos.append((self.headers["x-camara-token"], cuerpo["qr"]))
            ok = cuerpo["qr"].startswith("2027")
            datos = json.dumps({"numero": "2027-000123"} if ok else {"mensaje": "El QR no es válido para este parqueo."}).encode()
            self.send_response(200 if ok else 400)
            self.send_header("content-length", str(len(datos)))
            self.end_headers()
            self.wfile.write(datos)

    srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    lector = LectorQr(CajaQr(f"http://127.0.0.1:{srv.server_address[1]}", "tok"))
    img = imagen_qr("2027-000123.P123456.Ab3dE9fG")
    _, nueva = lector.procesar(img)
    assert nueva["ok"] and nueva["detalle"] == "Boleto 2027-000123"
    _, otra = lector.procesar(img)  # mismo QR frente a la cámara: no se reenvía
    assert otra is None
    _, mala = lector.procesar(imagen_qr("otro.parqueo.firma"))
    assert not mala["ok"] and "no es válido" in mala["detalle"]
    assert recibidos == [("tok", "2027-000123.P123456.Ab3dE9fG"), ("tok", "otro.parqueo.firma")]
    srv.shutdown()

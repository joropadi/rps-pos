"""Acceso desde el celular: IP de la computadora en la red local, certificado propio y código QR."""
from __future__ import annotations

import datetime
import ipaddress
import socket
from pathlib import Path


def ip_local() -> str:
    """IP de esta computadora en la red Wi-Fi o cableada (sin enviar datos: solo elige la ruta)."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


def certificado(carpeta: Path, ip: str) -> tuple[str, str]:
    """Certificado autofirmado para la IP local (se regenera si cambia la IP). Devuelve (certificado, llave)."""
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.x509.oid import NameOID

    carpeta.mkdir(parents=True, exist_ok=True)
    crt, key, marca = carpeta / "lpr.crt", carpeta / "lpr.key", carpeta / "lpr.ip"
    if crt.exists() and key.exists() and marca.exists() and marca.read_text() == ip:
        return str(crt), str(key)
    llave = ec.generate_private_key(ec.SECP256R1())
    nombre = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Lector de placas RPS (demo)")])
    ahora = datetime.datetime.now(datetime.timezone.utc)
    alt = [x509.DNSName("localhost"), x509.IPAddress(ipaddress.ip_address("127.0.0.1"))]
    if ip != "127.0.0.1":
        alt.append(x509.IPAddress(ipaddress.ip_address(ip)))
    cert = (
        x509.CertificateBuilder()
        .subject_name(nombre)
        .issuer_name(nombre)
        .public_key(llave.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(ahora - datetime.timedelta(minutes=5))
        .not_valid_after(ahora + datetime.timedelta(days=365))
        .add_extension(x509.SubjectAlternativeName(alt), critical=False)
        .sign(llave, hashes.SHA256())
    )
    crt.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    key.write_bytes(llave.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    marca.write_text(ip)
    return str(crt), str(key)


def qr_terminal(texto: str) -> str:
    """Código QR en texto para escanearlo desde la terminal; vacío si no se puede generar."""
    try:
        import io

        import qrcode

        q = qrcode.QRCode(border=1)
        q.add_data(texto)
        q.make(fit=True)
        f = io.StringIO()
        q.print_ascii(out=f, invert=True)
        return f.getvalue()
    except Exception:
        return ""

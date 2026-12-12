import ssl

from lpr.red import certificado, ip_local, qr_terminal


def test_certificado_para_la_ip_local(tmp_path):
    ip = ip_local()
    crt, key = certificado(tmp_path, ip)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(crt, key)  # el par es válido para servir HTTPS
    # Misma IP: reutiliza el certificado; otra IP: lo regenera.
    antes = (tmp_path / "lpr.crt").read_bytes()
    assert certificado(tmp_path, ip) == (crt, key) and (tmp_path / "lpr.crt").read_bytes() == antes
    certificado(tmp_path, "10.9.8.7")
    assert (tmp_path / "lpr.crt").read_bytes() != antes


def test_qr_en_texto():
    assert len(qr_terminal("https://192.168.1.20:8090").splitlines()) > 10

from lpr.placas import normalizar
from lpr.votacion import Votacion


def t(x):
    p = normalizar(x)
    return p.texto if p else None


def test_formatos_validos():
    assert t("P123456") == "P123456"
    assert t("P 123-456") == "P123456"
    assert t("p123456_") == "P123456"
    assert t("M 456-789") == "M456789"
    assert t("C12345") == "C12345"
    assert t("N1234") == "N1234"
    assert t("V 123-456") == "V123456"
    assert t("P 1A2-B3F") == "P1A2B3F"   # serie hexadecimal
    assert t("CD 1234") == "CD1234"
    assert t("AB 12-345") == "AB12345"


def test_confusiones_del_ocr():
    assert t("PI23O56") == "P123056"   # I->1, O->0 en la parte numérica
    assert t("PS12B3C") == "P512B3C"   # S->5; B y C se conservan (serie hexadecimal)
    assert t("8123456") is None        # B no es una clase de placa
    assert t("5123456") is None
    assert t("0123456") == "O123456"   # 0 al inicio se lee como prefijo O (oficial)


def test_texto_de_la_placa_y_basura():
    assert t("ELSALVADORP123456") == "P123456"
    assert t("") is None
    assert t("XYZ") is None
    assert t("P12") is None
    assert t("PABCDEF") is None         # la serie debe tener al menos un número


def test_visible():
    assert normalizar("P123456").visible == "P 123-456"
    assert normalizar("N1234").visible == "N 1-234"
    assert normalizar("M123456").clase == "Motocicleta"
    assert normalizar("V123456").clase.startswith("Vendedor")


def test_votacion_confirma_y_no_repite():
    v = Votacion(votos_minimos=3, espera_repetir=30)
    assert v.agregar("P123456", 0.9, 0) is None
    assert v.agregar("P123456", 0.9, 0.1) is None
    assert v.agregar("P123456", 0.9, 0.2) == "P123456"
    for i in range(3):
        r = v.agregar("P123456", 0.9, 1 + i)
    assert r is None  # mismo vehículo frente a la cámara
    r = [v.agregar("P123456", 0.9, 20 + i) for i in range(3)]
    assert r == [None, None, None]  # sigue ahí: el plazo se renueva
    r = [v.agregar("P123456", 0.9, 60 + i) for i in range(3)]
    assert "P123456" in r  # volvió después de 30 s sin verla


def test_votacion_ignora_baja_confianza():
    v = Votacion(votos_minimos=2, confianza_minima=0.6)
    assert v.agregar("P1", 0.3, 0) is None
    assert v.agregar("P1", 0.3, 1) is None

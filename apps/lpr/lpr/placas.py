"""Normalización de placas de El Salvador a partir del texto del OCR.

Formato: prefijo de clase (P, A, C, M, N, O, AB, MB, PNC, CD, ...) seguido de hasta 6 dígitos,
por ejemplo "P 123-456" -> "P123456". El OCR confunde letras y números parecidos (O/0, I/1, B/8, S/5),
así que se corrigen según la posición: el prefijo es de letras y el resto de dígitos.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

# Prefijos de placas salvadoreñas, de más largo a más corto para que "PNC" gane sobre "P".
PREFIJOS = ("PNC", "AB", "MB", "CD", "CC", "MI", "RE", "TR", "P", "A", "C", "M", "N", "O", "F", "D", "E", "V", "T")

# Clase de vehículo que la caja asigna por prefijo (la caja confirma o pide el tipo).
CLASE = {
    "P": "Particular", "A": "Alquiler", "C": "Carga", "M": "Motocicleta", "N": "Nacional (oficial)",
    "O": "Oficial", "AB": "Autobús", "MB": "Microbús", "PNC": "Policía", "CD": "Cuerpo diplomático",
    "CC": "Cuerpo consular", "MI": "Misión internacional", "RE": "Remolque", "TR": "Remolque", "F": "Fuerza Armada",
    "D": "Discapacidad", "E": "Exonerado", "V": "Vehículo de prueba", "T": "Transporte",
}

A_DIGITO = str.maketrans({"O": "0", "Q": "0", "D": "0", "U": "0", "I": "1", "L": "1", "J": "1", "Z": "2", "S": "5", "G": "6", "B": "8", "T": "7"})
A_LETRA = str.maketrans({"0": "O", "1": "I", "8": "B", "5": "S", "2": "Z", "6": "G", "4": "A"})

PATRON = re.compile(r"^(" + "|".join(PREFIJOS) + r")(\d{3,6})$")


@dataclass(frozen=True)
class Placa:
    texto: str  # normalizada, sin espacios ni guiones: "P123456"
    prefijo: str
    numero: str
    clase: str

    @property
    def visible(self) -> str:
        """Como se ve en la placa: "P 123-456"."""
        n = self.numero
        return f"{self.prefijo} {n[:-3]}-{n[-3:]}" if len(n) > 3 else f"{self.prefijo} {n}"


def limpiar(texto: str) -> str:
    """Quita relleno del OCR ("_"), espacios, guiones y textos de la placa."""
    t = texto.upper().replace("_", "")
    for ruido in ("ELSALVADOR", "SALVADOR", "CENTROAMERICA", "CENTROAMÉRICA"):
        t = t.replace(ruido, "")
    return re.sub(r"[^A-Z0-9]", "", t)


def normalizar(texto: str) -> Placa | None:
    """Devuelve la placa salvadoreña válida más probable o None si el texto no lo es."""
    t = limpiar(texto)
    if len(t) < 4:
        return None
    m = PATRON.match(t)
    if m:
        return _placa(m.group(1), m.group(2))
    # Corrige confusiones según la posición: primero se prueban prefijos largos.
    for pref in PREFIJOS:
        n = len(pref)
        if len(t) <= n:
            continue
        cabeza = t[:n].translate(A_LETRA)
        if cabeza != pref:
            continue
        cola = t[n:].translate(A_DIGITO)
        if re.fullmatch(r"\d{3,6}", cola):
            return _placa(pref, cola)
    return None


def _placa(pref: str, num: str) -> Placa:
    return Placa(texto=pref + num, prefijo=pref, numero=num, clase=CLASE.get(pref, ""))

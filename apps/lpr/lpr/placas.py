"""Normalización de placas de El Salvador a partir del texto del OCR.

Formato: prefijo de clase (P, A, C, M, N, O, AB, MB, CD, V, ...) seguido de la serie, por ejemplo
"P 123-456" -> "P123456". Las series nuevas son hexadecimales (0-9 y A-F). El OCR confunde letras y
números parecidos (O/0, I/1, S/5), así que se corrigen según la posición: el prefijo es de letras y en la
serie solo se corrigen letras que no pueden estar en ella. La caja decide el tipo de vehículo y marca las
lecturas ambiguas (por ejemplo "MB12345", que también puede ser M + B12345).
"""

from __future__ import annotations

import re
from dataclasses import dataclass

# Clases de placa (mismas que packages/tarifas/src/placas.ts), de dos letras primero para que "AB" gane sobre "A".
PREFIJOS = ("AB", "MB", "RE", "PR", "MI", "CD", "CC", "CR", "P", "A", "C", "M", "R", "N", "O", "D", "V")

CLASE = {
    "P": "Particular", "A": "Alquiler (taxi)", "D": "Personas con discapacidad", "M": "Motocicleta", "C": "Camión",
    "RE": "Remolque", "AB": "Autobús", "MB": "Microbús", "N": "Nacional (gobierno)", "O": "Oficial",
    "CD": "Cuerpo diplomático", "CC": "Cuerpo consular", "MI": "Misión internacional", "CR": "Cruz Roja Salvadoreña",
    "V": "Vendedor (vehículo nuevo)", "PR": "Provisional", "R": "Reparador",
}

# El número de las placas nuevas es una serie hexadecimal (0-9 y A-F): A, B, C, D, E y F se conservan.
# Solo se corrigen letras que no existen en la serie y que el OCR confunde con números.
A_DIGITO = str.maketrans({"O": "0", "Q": "0", "U": "0", "I": "1", "L": "1", "J": "1", "Z": "2", "S": "5", "G": "6", "T": "7"})
A_LETRA = str.maketrans({"0": "O", "1": "I", "8": "B", "4": "A"})

SERIE = r"(?=[0-9A-F]*\d)[0-9A-F]{3,7}"
PATRON = re.compile(r"^(" + "|".join(PREFIJOS) + r")(" + SERIE + r")$")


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
        if re.fullmatch(SERIE, cola):
            return _placa(pref, cola)
    return None


def _placa(pref: str, num: str) -> Placa:
    return Placa(texto=pref + num, prefijo=pref, numero=num, clase=CLASE.get(pref, ""))

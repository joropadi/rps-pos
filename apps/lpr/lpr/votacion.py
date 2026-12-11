"""Confirmación de lecturas: una placa se envía a la caja solo cuando se lee igual en varios cuadros
seguidos, y no se repite mientras el mismo vehículo sigue frente a la cámara."""

from __future__ import annotations

import time
from collections import Counter, deque
from dataclasses import dataclass, field


@dataclass
class Votacion:
    votos_minimos: int = 3          # lecturas iguales necesarias dentro de la ventana
    ventana: int = 8                # cuántos cuadros con placa se consideran
    confianza_minima: float = 0.6   # confianza media del OCR para que una lectura cuente
    espera_repetir: float = 30.0    # segundos sin verla antes de volver a enviar la misma placa
    _ultimas: deque = field(default_factory=deque)
    _enviadas: dict = field(default_factory=dict)

    def agregar(self, placa: str | None, confianza: float, ahora: float | None = None) -> str | None:
        """Registra la lectura de un cuadro. Devuelve la placa cuando queda confirmada."""
        ahora = time.monotonic() if ahora is None else ahora
        if placa is None or confianza < self.confianza_minima:
            return None
        self._ultimas.append(placa)
        while len(self._ultimas) > self.ventana:
            self._ultimas.popleft()
        ganadora, votos = Counter(self._ultimas).most_common(1)[0]
        if votos < self.votos_minimos:
            return None
        previa = self._enviadas.get(ganadora)
        if previa is not None and ahora - previa < self.espera_repetir:
            self._enviadas[ganadora] = ahora  # sigue frente a la cámara: no se repite hasta que se ausente
            return None
        self._enviadas[ganadora] = ahora
        self._ultimas.clear()
        return ganadora

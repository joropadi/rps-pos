const OFFSET_MS = -6 * 3_600_000;

/** Fecha local de El Salvador (AAAA-MM-DD) de un instante. */
export function fechaLocal(iso: string | number | Date): string {
  const ms = typeof iso === 'number' ? iso : new Date(iso).getTime();
  return new Date(ms + OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Fecha de operación de una venta: la jornada en que ocurrió.
 * En La Octava las salidas entre 00:00 y 05:59 pertenecen a la jornada anterior.
 */
export function fechaOperacion(salidaIso: string, horaApertura: number): string {
  const ms = new Date(salidaIso).getTime();
  const hora = new Date(ms + OFFSET_MS).getUTCHours();
  return fechaLocal(hora < horaApertura ? ms - 86_400_000 : ms);
}

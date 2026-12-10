const OFFSET_MS = -6 * 3_600_000;
const p = (n: number) => String(n).padStart(2, '0');

/** Fecha y hora ISO de El Salvador con su zona: 2026-12-10T18:30:00-06:00. */
export function isoLocal(fecha: Date): string {
  const d = new Date(fecha.getTime() + OFFSET_MS);
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}-06:00`;
}

/** "10/12/2026 18:30" para los tiquetes. */
export function fechaHoraCorta(iso: string): string {
  const d = new Date(new Date(iso).getTime() + OFFSET_MS);
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

export function anioLocal(fecha: Date): number {
  return new Date(fecha.getTime() + OFFSET_MS).getUTCFullYear();
}

const OFFSET_MS = -6 * 3_600_000;

/** Fecha local de El Salvador (AAAA-MM-DD). */
export function hoyLocal(ahora = new Date()): string {
  return new Date(ahora.getTime() + OFFSET_MS).toISOString().slice(0, 10);
}

export function sumarDias(fecha: string, dias: number): string {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Rango del reporte a partir de los parámetros de la URL; por defecto, los últimos 30 días. */
export function rangoDesdeParametros(p: { desde?: string; hasta?: string }, ahora = new Date()): { desde: string; hasta: string } {
  const hasta = p.hasta && ISO.test(p.hasta) ? p.hasta : hoyLocal(ahora);
  const desde = p.desde && ISO.test(p.desde) && p.desde <= hasta ? p.desde : sumarDias(hasta, -29);
  return { desde, hasta };
}

export const dinero = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
export const fechaCorta = (iso: string) => `${Number(iso.slice(8, 10))} ${MESES[Number(iso.slice(5, 7)) - 1]}`;

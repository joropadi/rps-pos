export const DOW = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

export const dinero = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Montos grandes sin centavos para que las cifras no se encimen. */
export const dineroKpi = (n: number) => (Math.abs(n) >= 10000 ? `$${Math.round(n).toLocaleString('en-US')}` : dinero(n));
export const entero = (n: number) => n.toLocaleString('en-US');
export const fechaCorta = (iso: string) => `${Number(iso.slice(8, 10))} ${MESES[Number(iso.slice(5, 7)) - 1]}`;
export const fecha = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

const OFFSET_MS = -6 * 3_600_000;
/** "10/12/2026 14:07" en hora de El Salvador. */
export function fechaHora(iso: string): string {
  const d = new Date(new Date(iso).getTime() + OFFSET_MS).toISOString();
  return `${fecha(d)} ${d.slice(11, 16)}`;
}
export const hora = (iso: string) => new Date(new Date(iso).getTime() + OFFSET_MS).toISOString().slice(11, 16);
/** Color de serie de cada parqueo según su posición: s1, s2, s3, s4 y se repite. */
export const colorParqueo = (indice: number) => (['s1', 's2', 's3', 's4'] as const)[indice % 4]!;

/** Valor de un indicador con su unidad (módulo Indicadores). */
export function valorIndicador(valor: number | null, unidad: string): string {
  if (valor === null) return 'Sin dato';
  const num = (d: number) => valor.toLocaleString('en-US', { maximumFractionDigits: d });
  switch (unidad) {
    case '%': return `${num(1)} %`;
    case 'USD': return valor < 0 ? `-${dinero(-valor)}` : dinero(valor);
    case 's': return `${num(0)} s`;
    case 'min': return `${num(1)} min`;
    case 'h': return `${num(1)} h`;
    case 'días': return `${num(1)} días`;
    default: return num(2);
  }
}

export const ESTADOS_INDICADOR = {
  cumple: { texto: 'Cumple', clase: 'ok' },
  atencion: { texto: 'Atención', clase: 'warn' },
  fuera: { texto: 'Fuera de meta', clase: 'bad' },
  referencia: { texto: 'Referencia', clase: '' },
  sin_dato: { texto: 'Sin dato', clase: '' },
} as const;

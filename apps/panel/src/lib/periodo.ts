import { hoyLocal, sumarDias } from './fechas';

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

export interface OpcionPeriodo {
  valor: string;
  etiqueta: string;
}

/** Opciones del filtro de periodo: hoy, últimos días y los últimos cuatro meses. */
export function opcionesPeriodo(ahora = new Date()): OpcionPeriodo[] {
  const hoy = hoyLocal(ahora);
  const [a, m] = hoy.split('-').map(Number) as [number, number];
  const meses: OpcionPeriodo[] = [];
  for (let i = 0; i < 4; i++) {
    const d = new Date(Date.UTC(a, m - 1 - i, 1));
    const etiqueta = `${MESES[d.getUTCMonth()]} ${d.getUTCFullYear()}${i === 0 ? ' (hasta hoy)' : ''}`;
    meses.push({ valor: `m-${d.toISOString().slice(0, 7)}`, etiqueta });
  }
  return [
    { valor: 'hoy', etiqueta: 'Hoy (en vivo)' },
    { valor: '7', etiqueta: 'Últimos 7 días' },
    { valor: '30', etiqueta: 'Últimos 30 días' },
    { valor: '92', etiqueta: 'Últimos 92 días' },
    ...meses,
  ];
}

export const PARQUEOS_FILTRO = [
  { valor: 'ambos', etiqueta: 'Ambos, por separado' },
  { valor: 'octava', etiqueta: 'La Octava' },
  { valor: 'cruzroja', etiqueta: 'Cruz Roja' },
];

export interface Filtro {
  periodo: string;
  parqueo: 'ambos' | 'octava' | 'cruzroja';
  desde: string;
  hasta: string;
  etiqueta: string;
  /** Nombre del cajero; vacío es todos. */
  cajero: string;
}

export function leerFiltro(p: { periodo?: string; parqueo?: string; cajero?: string }, ahora = new Date()): Filtro {
  const hoy = hoyLocal(ahora);
  const opciones = opcionesPeriodo(ahora);
  const periodo = opciones.some((o) => o.valor === p.periodo) ? p.periodo! : '30';
  const parqueo = p.parqueo === 'octava' || p.parqueo === 'cruzroja' ? p.parqueo : 'ambos';
  let desde = hoy;
  let hasta = hoy;
  if (periodo.startsWith('m-')) {
    const [a, m] = periodo.slice(2).split('-').map(Number) as [number, number];
    desde = `${periodo.slice(2)}-01`;
    const fin = new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
    hasta = fin < hoy ? fin : hoy;
  } else if (periodo !== 'hoy') {
    desde = sumarDias(hoy, -(Number(periodo) - 1));
  }
  const cajero = (p.cajero ?? '').trim().slice(0, 120);
  return { periodo, parqueo, desde, hasta, etiqueta: opciones.find((o) => o.valor === periodo)!.etiqueta, cajero };
}

export const consulta = (f: Filtro) =>
  new URLSearchParams({ desde: f.desde, hasta: f.hasta, ...(f.parqueo !== 'ambos' ? { parqueo: f.parqueo } : {}), ...(f.cajero ? { cajero: f.cajero } : {}) });

/** Parámetros de la URL del panel para un filtro (se usan en enlaces de descarga). */
export const parametrosPanel = (f: Filtro) =>
  new URLSearchParams({ periodo: f.periodo, parqueo: f.parqueo, ...(f.cajero ? { cajero: f.cajero } : {}) });

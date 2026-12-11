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

/** Opciones del filtro de parqueo: todos (cada uno por separado) o uno. */
export const opcionesParqueo = (parqueos: { id: string; nombre: string }[]) => [
  { valor: 'ambos', etiqueta: parqueos.length > 2 ? 'Todos, por separado' : 'Ambos, por separado' },
  ...parqueos.map((p) => ({ valor: p.id, etiqueta: p.nombre })),
];

export interface Filtro {
  periodo: string;
  /** 'ambos' es todos los parqueos, cada uno por separado. */
  parqueo: string;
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
  const parqueo = p.parqueo && /^[a-z0-9-]{2,24}$/.test(p.parqueo) ? p.parqueo : 'ambos';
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

/** Últimos meses para los reportes mensuales: el actual primero. */
export function opcionesMes(ahora = new Date(), cantidad = 13): OpcionPeriodo[] {
  const [a, m] = hoyLocal(ahora).split('-').map(Number) as [number, number];
  return Array.from({ length: cantidad }, (_, i) => {
    const d = new Date(Date.UTC(a, m - 1 - i, 1));
    return { valor: d.toISOString().slice(0, 7), etiqueta: `${MESES[d.getUTCMonth()]} ${d.getUTCFullYear()}${i === 0 ? ' (en curso)' : ''}` };
  });
}

/** Mes válido de la URL o, por defecto, el mes anterior (el que se cierra). */
export function leerMes(p: string | undefined, ahora = new Date(), porDefecto: 'actual' | 'anterior' = 'anterior'): string {
  const ops = opcionesMes(ahora);
  return p && ops.some((o) => o.valor === p) ? p : ops[porDefecto === 'actual' ? 0 : 1]!.valor;
}

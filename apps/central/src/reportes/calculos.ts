/**
 * Cálculos de los reportes del panel. Funciones puras sobre las filas de ventas,
 * cada parqueo por separado (nunca consolidados).
 */
import { TIPOS_VEHICULO, type TipoVehiculo } from '@rps/tarifas';
import type { FilaReporte } from '../ventas/ventas.repository';

const OFFSET_MS = -6 * 3_600_000;
const HORA_MS = 3_600_000;
const r2 = (n: number) => Math.round(n * 100) / 100;
const local = (ms: number) => {
  const d = new Date(ms + OFFSET_MS);
  return { dia: d.getUTCDay(), hora: d.getUTCHours() };
};

export function fechasDelRango(desde: string, hasta: string): string[] {
  const out: string[] = [];
  const d = new Date(`${desde}T00:00:00Z`);
  const fin = new Date(`${hasta}T00:00:00Z`);
  while (d <= fin && out.length < 400) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

/** Periodo anterior de la misma duración, para calcular la variación. */
export function periodoAnterior(desde: string, hasta: string): { desde: string; hasta: string } {
  const dias = fechasDelRango(desde, hasta).length;
  const d = new Date(`${desde}T00:00:00Z`);
  const fin = new Date(d.getTime() - 86_400_000);
  const ini = new Date(fin.getTime() - (dias - 1) * 86_400_000);
  return { desde: ini.toISOString().slice(0, 10), hasta: fin.toISOString().slice(0, 10) };
}

export interface ResumenParqueo {
  parqueoId: string;
  kpis: {
    total: number;
    documentos: number;
    ticketPromedio: number;
    estadiaPromedioHoras: number;
    diasOperados: number;
    documentosPorDia: number;
    contingencia: number;
    boletosPerdidos: number;
    observadas: number;
    totalAnterior: number;
    variacion: number | null;
  };
  porDia: { fecha: string; documentos: number; total: number }[];
  porTipo: { tipo: TipoVehiculo; nombre: string; documentos: number; total: number; porcentaje: number }[];
  porCajero: { cajero: string; documentos: number; total: number }[];
}

export function resumen(filas: FilaReporte[], anteriores: FilaReporte[], parqueoId: string, desde: string, hasta: string): ResumenParqueo {
  const f = filas.filter((x) => x.parqueoId === parqueoId);
  const total = r2(f.reduce((a, x) => a + x.total, 0));
  const prev = anteriores.filter((x) => x.parqueoId === parqueoId);
  const totalAnterior = r2(prev.reduce((a, x) => a + x.total, 0));
  const diasAnteriores = new Set(prev.map((x) => x.fecha)).size;
  const porFecha = new Map<string, { documentos: number; total: number }>();
  for (const x of f) {
    const d = porFecha.get(x.fecha) ?? { documentos: 0, total: 0 };
    d.documentos++;
    d.total += x.total;
    porFecha.set(x.fecha, d);
  }
  const diasOperados = porFecha.size;
  const tipos = Object.keys(TIPOS_VEHICULO) as TipoVehiculo[];
  const cajeros = new Map<string, { documentos: number; total: number }>();
  for (const x of f) {
    const c = cajeros.get(x.cajero) ?? { documentos: 0, total: 0 };
    c.documentos++;
    c.total += x.total;
    cajeros.set(x.cajero, c);
  }
  return {
    parqueoId,
    kpis: {
      total,
      documentos: f.length,
      ticketPromedio: f.length ? r2(total / f.length) : 0,
      estadiaPromedioHoras: f.length ? Math.round((f.reduce((a, x) => a + (x.salida - x.entrada), 0) / f.length / HORA_MS) * 10) / 10 : 0,
      diasOperados,
      documentosPorDia: diasOperados ? Math.round(f.length / diasOperados) : 0,
      contingencia: f.filter((x) => x.contingencia).length,
      boletosPerdidos: f.filter((x) => x.boletoPerdido).length,
      observadas: f.filter((x) => x.observada).length,
      totalAnterior,
      // Solo se compara si el periodo anterior tiene datos comparables (al menos 80 % de los días operados).
      variacion: totalAnterior > 0 && diasAnteriores >= diasOperados * 0.8 ? Math.round((total / totalAnterior - 1) * 1000) / 10 : null,
    },
    porDia: fechasDelRango(desde, hasta).map((fecha) => {
      const d = porFecha.get(fecha);
      return { fecha, documentos: d?.documentos ?? 0, total: r2(d?.total ?? 0) };
    }),
    porTipo: tipos.map((tipo) => {
      const t = f.filter((x) => x.tipo === tipo);
      const tt = r2(t.reduce((a, x) => a + x.total, 0));
      return { tipo, nombre: TIPOS_VEHICULO[tipo], documentos: t.length, total: tt, porcentaje: total ? Math.round((tt / total) * 1000) / 10 : 0 };
    }),
    porCajero: [...cajeros.entries()]
      .map(([cajero, v]) => ({ cajero, documentos: v.documentos, total: r2(v.total) }))
      .sort((a, b) => b.total - a.total),
  };
}

export interface OcupacionParqueo {
  parqueoId: string;
  diasOperados: number;
  /** Promedio de entradas por hora del día (0–23), por día operado. */
  entradasPorHora: number[];
  /** Promedio de vehículos dentro por día de la semana (0 = domingo) y hora. */
  ocupacion: number[][];
  pico: { dia: number; hora: number; vehiculos: number } | null;
}

export function ocupacion(filas: FilaReporte[], parqueoId: string): OcupacionParqueo {
  const f = filas.filter((x) => x.parqueoId === parqueoId);
  const fechas = new Set(f.map((x) => x.fecha));
  const diasPorSemana = Array(7).fill(0) as number[];
  for (const fecha of fechas) diasPorSemana[new Date(`${fecha}T12:00:00Z`).getUTCDay()]!++;
  const entradas = Array(24).fill(0) as number[];
  const occ = Array.from({ length: 7 }, () => Array(24).fill(0) as number[]);
  for (const x of f) {
    entradas[local(x.entrada).hora]!++;
    for (let t = x.entrada - (x.entrada % HORA_MS); t < x.salida && t - x.entrada < 72 * HORA_MS; t += HORA_MS) {
      const l = local(t);
      occ[l.dia]![l.hora]!++;
    }
  }
  const prom = occ.map((fila, dia) => fila.map((v) => (diasPorSemana[dia] ? Math.round((v / diasPorSemana[dia]!) * 10) / 10 : 0)));
  let pico: OcupacionParqueo['pico'] = null;
  prom.forEach((fila, dia) =>
    fila.forEach((v, hora) => {
      if (v > (pico?.vehiculos ?? 0)) pico = { dia, hora, vehiculos: v };
    }),
  );
  return {
    parqueoId,
    diasOperados: fechas.size,
    entradasPorHora: entradas.map((v) => (fechas.size ? Math.round((v / fechas.size) * 10) / 10 : 0)),
    ocupacion: prom,
    pico,
  };
}

export interface EventoContingencia {
  parqueoId: string;
  cajaId: string;
  inicio: number;
  fin: number;
  documentos: number;
  pendientes: number;
  transmitidaEn: number | null;
}

/** Agrupa en eventos los DTE emitidos en contingencia con menos de 45 minutos entre uno y otro. */
export function eventosContingencia(filas: FilaReporte[], separacionMin = 45): EventoContingencia[] {
  const c = filas.filter((x) => x.contingencia).sort((a, b) => a.parqueoId.localeCompare(b.parqueoId) || a.cajaId.localeCompare(b.cajaId) || a.salida - b.salida);
  const eventos: EventoContingencia[] = [];
  for (const x of c) {
    const e = eventos.at(-1);
    if (e && e.parqueoId === x.parqueoId && e.cajaId === x.cajaId && x.salida - e.fin <= separacionMin * 60_000) {
      e.fin = x.salida;
      e.documentos++;
      if (x.pendiente) e.pendientes++;
      if (x.transmitidaEn && (!e.transmitidaEn || x.transmitidaEn > e.transmitidaEn)) e.transmitidaEn = x.transmitidaEn;
    } else {
      eventos.push({ parqueoId: x.parqueoId, cajaId: x.cajaId, inicio: x.salida, fin: x.salida, documentos: 1, pendientes: x.pendiente ? 1 : 0, transmitidaEn: x.transmitidaEn });
    }
  }
  return eventos.sort((a, b) => b.inicio - a.inicio);
}

export interface FilaLibro {
  parqueoId: string;
  fecha: string;
  del: string | null;
  al: string | null;
  documentos: number;
  gravada: number;
  iva: number;
  total: number;
}

/** Libro de ventas a consumidor final: un renglón por día y parqueo. */
export function libroVentas(filas: FilaReporte[]): FilaLibro[] {
  const m = new Map<string, FilaLibro>();
  for (const x of filas) {
    const k = `${x.parqueoId}|${x.fecha}`;
    const l = m.get(k) ?? { parqueoId: x.parqueoId, fecha: x.fecha, del: null, al: null, documentos: 0, gravada: 0, iva: 0, total: 0 };
    l.documentos++;
    l.gravada += x.gravada;
    l.iva += x.iva;
    l.total += x.total;
    if (x.numeroControl) {
      if (!l.del || x.numeroControl < l.del) l.del = x.numeroControl;
      if (!l.al || x.numeroControl > l.al) l.al = x.numeroControl;
    }
    m.set(k, l);
  }
  return [...m.values()]
    .map((l) => ({ ...l, gravada: r2(l.gravada), iva: r2(l.iva), total: r2(l.total) }))
    .sort((a, b) => b.fecha.localeCompare(a.fecha) || a.parqueoId.localeCompare(b.parqueoId));
}

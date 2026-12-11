import 'server-only';
import { DOW, fecha, fechaHora } from './formato';
import { reporte, type Parqueo } from './central';
import type { Filtro } from './periodo';

export type TipoColumna = 'texto' | 'entero' | 'decimal' | 'dinero' | 'porcentaje' | 'fecha' | 'fechahora';
export type Celda = string | number | null;

export interface Columna {
  titulo: string;
  tipo: TipoColumna;
  /** Peso relativo del ancho en PDF y ancho aproximado en Excel. */
  ancho?: number;
}

export interface Seccion {
  titulo: string;
  columnas: Columna[];
  filas: Celda[][];
  /** Fila de totales al pie, si aplica. */
  total?: Celda[];
  /** Texto bajo la tabla. */
  nota?: string;
}

/** Un bloque por parqueo: los parqueos nunca se consolidan. */
export interface Bloque {
  parqueo: string;
  secciones: Seccion[];
}

export interface Documento {
  reporte: string;
  titulo: string;
  filtros: string;
  generado: string;
  bloques: Bloque[];
}

export const REPORTES = {
  ventas: 'Panel de ventas',
  ocupacion: 'Ocupación y horas pico',
  cierres: 'Cierres de caja',
  contingencia: 'Contingencia DTE',
  libro: 'Libro de ventas a consumidor final',
} as const;
export type IdReporte = keyof typeof REPORTES;

const PARQUEOS: Parqueo[] = [
  { id: 'octava', nombre: 'La Octava' },
  { id: 'cruzroja', nombre: 'Cruz Roja' },
];
const parqueosDelFiltro = (f: Filtro) => (f.parqueo === 'ambos' ? PARQUEOS : PARQUEOS.filter((p) => p.id === f.parqueo));
const r2 = (n: number) => Math.round(n * 100) / 100;
const suma = (xs: number[]) => r2(xs.reduce((a, b) => a + b, 0));
const p2 = (n: number) => String(n).padStart(2, '0');
const HORAS = Array.from({ length: 20 }, (_, i) => (i + 6) % 24);
const ORDEN_DIAS = [1, 2, 3, 4, 5, 6, 0];

export function describirFiltro(f: Filtro): string {
  const parqueo = f.parqueo === 'ambos' ? 'Ambos parqueos, por separado' : PARQUEOS.find((p) => p.id === f.parqueo)!.nombre;
  const rango = f.desde === f.hasta ? fecha(f.desde) : `${fecha(f.desde)} al ${fecha(f.hasta)}`;
  return `${f.etiqueta} (${rango}) · ${parqueo} · ${f.cajero ? `Cajero: ${f.cajero}` : 'Todos los cajeros'}`;
}

export async function armarDocumento(id: IdReporte, f: Filtro, ahora = new Date()): Promise<Documento> {
  const base = { reporte: id, titulo: REPORTES[id], filtros: describirFiltro(f), generado: fechaHora(ahora.toISOString()) };
  return { ...base, bloques: await bloques(id, f) };
}

async function bloques(id: IdReporte, f: Filtro): Promise<Bloque[]> {
  switch (id) {
    case 'ventas': {
      const d = await reporte.resumen(f);
      return d.parqueos.map(({ parqueo, kpis: k, porDia, porTipo, porCajero }) => ({
        parqueo: parqueo.nombre,
        secciones: [
          {
            titulo: 'Indicadores del período',
            columnas: [{ titulo: 'Indicador', tipo: 'texto', ancho: 3 }, { titulo: 'Valor', tipo: 'texto', ancho: 2 }],
            filas: [
              ['Ventas (IVA incluido)', `$${k.total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`],
              ['Variación vs período anterior', k.variacion === null ? 'Sin base comparable' : `${k.variacion > 0 ? '+' : ''}${k.variacion.toFixed(1)} %`],
              ['Tiquetes facturados', k.documentos.toLocaleString('en-US')],
              ['Días operados', String(k.diasOperados)],
              ['Tiquetes por día operado', String(k.documentosPorDia)],
              ['Tiquete promedio', `$${k.ticketPromedio.toFixed(2)}`],
              ['Estadía promedio', `${k.estadiaPromedioHoras.toFixed(1)} h`],
              ['DTE en contingencia', String(k.contingencia)],
              ['Boletos perdidos', String(k.boletosPerdidos)],
              ['Ventas observadas', String(k.observadas)],
            ],
          },
          {
            titulo: 'Ventas diarias',
            columnas: [{ titulo: 'Fecha', tipo: 'fecha', ancho: 2 }, { titulo: 'Tiquetes', tipo: 'entero' }, { titulo: 'Ventas', tipo: 'dinero', ancho: 1.4 }],
            filas: porDia.filter((x) => x.documentos).map((x) => [x.fecha, x.documentos, x.total]),
            total: ['Total', suma(porDia.map((x) => x.documentos)), suma(porDia.map((x) => x.total))],
          },
          {
            titulo: 'Ventas por tipo de vehículo',
            columnas: [{ titulo: 'Tipo de vehículo', tipo: 'texto', ancho: 3 }, { titulo: 'Tiquetes', tipo: 'entero' }, { titulo: 'Ventas', tipo: 'dinero', ancho: 1.4 }, { titulo: '% del parqueo', tipo: 'porcentaje' }],
            filas: porTipo.map((t) => [t.nombre, t.documentos, t.total, t.porcentaje]),
            total: ['Total', suma(porTipo.map((t) => t.documentos)), suma(porTipo.map((t) => t.total)), null],
          },
          {
            titulo: 'Ventas por cajero',
            columnas: [{ titulo: 'Cajero', tipo: 'texto', ancho: 3 }, { titulo: 'Tiquetes', tipo: 'entero' }, { titulo: 'Ventas', tipo: 'dinero', ancho: 1.4 }],
            filas: porCajero.map((c) => [c.cajero, c.documentos, c.total]),
            total: ['Total', suma(porCajero.map((c) => c.documentos)), suma(porCajero.map((c) => c.total))],
          },
        ],
      }));
    }
    case 'ocupacion': {
      const d = await reporte.ocupacion(f);
      return d.parqueos.map((p) => ({
        parqueo: p.parqueo.nombre,
        secciones: [
          {
            titulo: 'Entradas por hora',
            columnas: [{ titulo: 'Hora', tipo: 'texto' }, { titulo: 'Entradas promedio por día operado', tipo: 'decimal', ancho: 2.5 }],
            filas: HORAS.map((h) => [`${p2(h)}:00`, r2(p.entradasPorHora[h] ?? 0)]),
            nota: `${p.diasOperados} días operados en el período.`,
          },
          {
            titulo: 'Ocupación promedio por día y hora (vehículos dentro)',
            columnas: [{ titulo: 'Hora', tipo: 'texto' }, ...ORDEN_DIAS.map((x) => ({ titulo: DOW[x]!, tipo: 'decimal' as const }))],
            filas: HORAS.map((h) => [`${p2(h)}:00`, ...ORDEN_DIAS.map((x) => r2(p.ocupacion[x]?.[h] ?? 0))]),
            nota: p.pico ? `Hora pico: ${DOW[p.pico.dia]} ${p2(p.pico.hora)}:00 con ${Math.round(p.pico.vehiculos)} vehículos en promedio.` : undefined,
          },
        ],
      }));
    }
    case 'cierres': {
      const d = await reporte.cierres(f);
      return parqueosDelFiltro(f).map((pq) => {
        const ts = d.turnos.filter((t) => t.parqueo.id === pq.id).sort((a, b) => a.abiertoEn.localeCompare(b.abiertoEn));
        return {
          parqueo: pq.nombre,
          secciones: [
            {
              titulo: 'Cortes de caja por turno',
              columnas: [
                { titulo: 'Fecha', tipo: 'fecha', ancho: 1.3 },
                { titulo: 'Cajero', tipo: 'texto', ancho: 2 },
                { titulo: 'Apertura', tipo: 'fechahora', ancho: 1.7 },
                { titulo: 'Cierre', tipo: 'fechahora', ancho: 1.7 },
                { titulo: 'Docs.', tipo: 'entero', ancho: 0.8 },
                { titulo: 'Fondo', tipo: 'dinero' },
                { titulo: 'Sistema', tipo: 'dinero', ancho: 1.2 },
                { titulo: 'Declarado', tipo: 'dinero', ancho: 1.2 },
                { titulo: 'Diferencia', tipo: 'dinero', ancho: 1.1 },
                { titulo: 'En cola', tipo: 'entero', ancho: 0.9 },
                { titulo: 'Autorizado por', tipo: 'texto', ancho: 1.6 },
              ],
              filas: ts.map((t) => [t.fecha, t.cajero, t.abiertoEn, t.cerradoEn, t.documentos, t.fondo, t.totalVentas, t.declarado, t.diferencia, t.contingenciaTraspasada, t.autorizadoPor ?? '']),
              total: ['Total', `${ts.length} cortes`, null, null, suma(ts.map((t) => t.documentos)), null, suma(ts.map((t) => t.totalVentas)), suma(ts.map((t) => t.declarado)), suma(ts.map((t) => t.diferencia)), null, null],
              nota: `${ts.filter((t) => t.diferencia !== 0).length} cortes con diferencia.`,
            },
          ],
        };
      });
    }
    case 'contingencia': {
      const d = await reporte.contingencia(f);
      return parqueosDelFiltro(f).map((pq) => {
        const es = d.eventos.filter((e) => e.parqueo.id === pq.id).sort((a, b) => a.inicio.localeCompare(b.inicio));
        return {
          parqueo: pq.nombre,
          secciones: [
            {
              titulo: 'Eventos de contingencia',
              columnas: [
                { titulo: 'Caja', tipo: 'texto' },
                { titulo: 'Inicio', tipo: 'fechahora', ancho: 1.5 },
                { titulo: 'Fin', tipo: 'fechahora', ancho: 1.5 },
                { titulo: 'DTE emitidos', tipo: 'entero' },
                { titulo: 'Pendientes', tipo: 'entero' },
                { titulo: 'Transmitido', tipo: 'fechahora', ancho: 1.5 },
                { titulo: 'Estado', tipo: 'texto', ancho: 1.2 },
              ],
              filas: es.map((e) => [e.cajaId, e.inicio, e.fin, e.documentos, e.pendientes, e.transmitidaEn, e.pendientes ? 'Pendiente' : 'Transmitido']),
              total: ['Total', `${es.length} eventos`, null, suma(es.map((e) => e.documentos)), suma(es.map((e) => e.pendientes)), null, null],
            },
          ],
        };
      });
    }
    case 'libro': {
      const d = await reporte.libro(f);
      return parqueosDelFiltro(f).map((pq) => {
        const fs = d.filas.filter((x) => x.parqueo.id === pq.id).sort((a, b) => a.fecha.localeCompare(b.fecha));
        return {
          parqueo: pq.nombre,
          secciones: [
            {
              titulo: 'Resumen diario de facturas a consumidor final',
              columnas: [
                { titulo: 'Fecha', tipo: 'fecha', ancho: 1.2 },
                { titulo: 'Del número de control', tipo: 'texto', ancho: 3 },
                { titulo: 'Al número de control', tipo: 'texto', ancho: 3 },
                { titulo: 'Docs.', tipo: 'entero', ancho: 0.8 },
                { titulo: 'Ventas gravadas', tipo: 'dinero', ancho: 1.3 },
                { titulo: 'IVA', tipo: 'dinero', ancho: 1.1 },
                { titulo: 'Total', tipo: 'dinero', ancho: 1.3 },
              ],
              filas: fs.map((x) => [x.fecha, x.del ?? '', x.al ?? '', x.documentos, x.gravada, x.iva, x.total]),
              total: ['Total', null, null, suma(fs.map((x) => x.documentos)), suma(fs.map((x) => x.gravada)), suma(fs.map((x) => x.iva)), suma(fs.map((x) => x.total))],
            },
          ],
        };
      });
    }
  }
}

/** Nombre de archivo sin acentos ni símbolos: RPS_Cierres_de_caja_2026-11-11_a_2026-12-10.pdf */
export function nombreArchivo(doc: Documento, f: Filtro, extension: string): string {
  const limpio = (s: string) =>
    s
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^A-Za-z0-9]+/g, '_')
      .replace(/^_|_$/g, '');
  const partes = ['RPS', limpio(doc.titulo), f.desde === f.hasta ? f.desde : `${f.desde}_a_${f.hasta}`];
  if (f.parqueo !== 'ambos') partes.push(limpio(PARQUEOS.find((p) => p.id === f.parqueo)!.nombre));
  if (f.cajero) partes.push(limpio(f.cajero));
  return `${partes.join('_')}.${extension}`;
}

/** Texto de una celda tal como se muestra en PDF. */
export function textoCelda(v: Celda, tipo: TipoColumna): string {
  if (v === null || v === '') return '';
  if (typeof v === 'string') {
    if (tipo === 'fecha' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return fecha(v);
    if (tipo === 'fechahora' && /^\d{4}-\d{2}-\d{2}T/.test(v)) return fechaHora(v);
    return v;
  }
  switch (tipo) {
    case 'dinero':
      return `${v < 0 ? '-' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    case 'porcentaje':
      return `${v.toFixed(1)} %`;
    case 'decimal':
      return v.toFixed(1);
    default:
      return v.toLocaleString('en-US');
  }
}

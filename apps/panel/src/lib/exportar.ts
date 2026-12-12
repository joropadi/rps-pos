import 'server-only';
import { DOW, ESTADOS_INDICADOR, fecha, fechaHora, valorIndicador } from './formato';
import { reporte, type Parqueo } from './central';
import { admin, oficina, TIPOS_DOCUMENTO, type TipoDocumento } from './admin';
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
  fugas: 'Control de fugas',
  documentos: 'Documentos emitidos',
  bitacora: 'Bitácora',
  indicadores: 'Indicadores (KPIs y controles)',
} as const;
export type IdReporte = keyof typeof REPORTES;

/** Parqueos de la central; se cargan al armar cada documento. */
let PARQUEOS: Parqueo[] = [];
const parqueosDelFiltro = (f: Filtro) => (f.parqueo === 'ambos' ? PARQUEOS : PARQUEOS.filter((p) => p.id === f.parqueo));
const nombreDe = (id: string) => PARQUEOS.find((p) => p.id === id)?.nombre ?? id;
const r2 = (n: number) => Math.round(n * 100) / 100;
const suma = (xs: number[]) => r2(xs.reduce((a, b) => a + b, 0));
const p2 = (n: number) => String(n).padStart(2, '0');
const HORAS = Array.from({ length: 20 }, (_, i) => (i + 6) % 24);
const ORDEN_DIAS = [1, 2, 3, 4, 5, 6, 0];

export function describirFiltro(f: Filtro, parqueos: Parqueo[] = PARQUEOS): string {
  const parqueo = f.parqueo === 'ambos' ? 'Todos los parqueos, por separado' : (parqueos.find((p) => p.id === f.parqueo)?.nombre ?? f.parqueo);
  const rango = f.desde === f.hasta ? fecha(f.desde) : `${fecha(f.desde)} al ${fecha(f.hasta)}`;
  return `${f.etiqueta} (${rango}) · ${parqueo} · ${f.cajero ? `Cajero: ${f.cajero}` : 'Todos los cajeros'}`;
}

/** Filtros propios de algunos reportes. */
export interface Extra {
  tipo?: string;
  usuario?: string;
}

export async function armarDocumento(id: IdReporte, f: Filtro, ahora = new Date(), extra: Extra = {}): Promise<Documento> {
  PARQUEOS = (await reporte.parqueos()).parqueos.map((p) => ({ id: p.id, nombre: p.nombre }));
  let filtros = describirFiltro(f);
  if (id === 'fugas' || id === 'documentos' || id === 'bitacora' || id === 'indicadores') filtros = filtros.replace(/ · (Todos los cajeros|Cajero: .*)$/, '');
  if (extra.tipo && extra.tipo in TIPOS_DOCUMENTO) filtros += ` · ${TIPOS_DOCUMENTO[extra.tipo as TipoDocumento]}`;
  if (extra.usuario) filtros += ` · Usuario: ${extra.usuario}`;
  const base = { reporte: id, titulo: REPORTES[id], filtros, generado: fechaHora(ahora.toISOString()) };
  return { ...base, bloques: await bloques(id, f, extra) };
}

async function bloques(id: IdReporte, f: Filtro, extra: Extra): Promise<Bloque[]> {
  switch (id) {
    case 'indicadores': {
      const d = await reporte.indicadores(f);
      return d.parqueos.map((p) => ({
        parqueo: p.parqueo.nombre,
        secciones: p.indicadores
          ? Object.entries(d.procesos).map(([codigo, nombre]) => ({
              titulo: nombre,
              columnas: [
                { titulo: 'KPI', tipo: 'texto', ancho: 0.8 },
                { titulo: 'Indicador', tipo: 'texto', ancho: 2.6 },
                { titulo: 'Valor', tipo: 'texto', ancho: 1 },
                { titulo: 'Meta', tipo: 'texto', ancho: 2 },
                { titulo: 'Estado', tipo: 'texto', ancho: 1.1 },
                { titulo: 'Base del cálculo', tipo: 'texto', ancho: 2.8 },
              ],
              filas: p.indicadores!.filter((i) => i.proceso === codigo).map((i) => [i.id, i.nombre, valorIndicador(i.valor, i.unidad), i.meta, ESTADOS_INDICADOR[i.estado].texto, i.detalle]),
            }))
          : [{ titulo: 'Módulo no contratado', columnas: [{ titulo: 'Estado', tipo: 'texto' }], filas: [[p.vencida ? `Licencia vencida el ${fecha(p.vence!)}` : 'Módulo adicional no contratado para este parqueo']] }],
      }));
    }
    case 'fugas':
    case 'documentos':
    case 'bitacora':
      return bloquesExtra(id, f, extra);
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
            titulo: 'Ventas por forma de pago',
            columnas: [{ titulo: 'Forma de pago', tipo: 'texto', ancho: 3 }, { titulo: 'Tiquetes', tipo: 'entero' }, { titulo: 'Ventas', tipo: 'dinero', ancho: 1.4 }, { titulo: '% del parqueo', tipo: 'porcentaje' }],
            filas: (d.parqueos.find((x) => x.parqueo.id === parqueo.id)?.porFormaPago ?? []).map((f) => [f.nombre, f.documentos, f.total, f.porcentaje]),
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
            nota: `${p.diasOperados} días operados en el período. Capacidad: ${p.capacidad} vehículos; dentro al generar el reporte: ${p.dentroAhora}.`,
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
                { titulo: 'Efectivo', tipo: 'dinero', ancho: 1.1 },
                { titulo: 'Tarjeta', tipo: 'dinero', ancho: 1.1 },
                { titulo: 'Declarado', tipo: 'dinero', ancho: 1.2 },
                { titulo: 'Diferencia', tipo: 'dinero', ancho: 1.1 },
                { titulo: 'En cola', tipo: 'entero', ancho: 0.9 },
                { titulo: 'Autorizado por', tipo: 'texto', ancho: 1.6 },
              ],
              filas: ts.map((t) => [t.fecha, t.cajero, t.abiertoEn, t.cerradoEn, t.documentos, t.fondo, t.totalVentas, t.totalEfectivo, t.totalTarjeta, t.declarado, t.diferencia, t.contingenciaTraspasada, t.autorizadoPor ?? '']),
              total: ['Total', `${ts.length} cortes`, null, null, suma(ts.map((t) => t.documentos)), null, suma(ts.map((t) => t.totalVentas)), suma(ts.map((t) => t.totalEfectivo)), suma(ts.map((t) => t.totalTarjeta)), suma(ts.map((t) => t.declarado)), suma(ts.map((t) => t.diferencia)), null, null],
              nota: `${ts.filter((t) => t.diferencia !== 0).length} cortes con diferencia.${d.abiertos.filter((a) => a.parqueo.id === pq.id).map((a) => ` Turno abierto: ${a.cajero} desde ${fechaHora(a.abiertoEn)}, ${a.documentos} cobros por $${a.total.toFixed(2)}.`).join('')}`,
            },
          ],
        };
      });
    }
    case 'contingencia': {
      const d = await reporte.contingencia(f);
      return parqueosDelFiltro(f).map((pq) => {
        const es = d.eventos.filter((e) => e.parqueo.id === pq.id).sort((a, b) => a.inicio.localeCompare(b.inicio));
        const cola = d.enColaLocal.filter((c) => c.parqueo.id === pq.id).reduce((a, c) => a + c.documentos, 0);
        return {
          parqueo: pq.nombre,
          secciones: [
            {
              titulo: 'Eventos de contingencia',
              columnas: [
                { titulo: 'Caja', tipo: 'texto' },
                { titulo: 'Inicio', tipo: 'fechahora', ancho: 1.5 },
                { titulo: 'Fin', tipo: 'fechahora', ancho: 1.5 },
                { titulo: 'Motivo', tipo: 'texto', ancho: 1.8 },
                { titulo: 'DTE emitidos', tipo: 'entero' },
                { titulo: 'Pendientes', tipo: 'entero' },
                { titulo: 'Transmitido', tipo: 'fechahora', ancho: 1.5 },
                { titulo: 'Estado', tipo: 'texto', ancho: 1.2 },
              ],
              filas: es.map((e) => [e.cajaId, e.inicio, e.fin, e.motivo, e.documentos, e.pendientes, e.transmitidaEn, e.pendientes ? 'Pendiente' : 'Transmitido']),
              total: ['Total', `${es.length} eventos`, null, null, suma(es.map((e) => e.documentos)), suma(es.map((e) => e.pendientes)), null, null],
              nota: cola ? `${cola} DTE siguen en la cola local de la caja al momento de generar el reporte.` : undefined,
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

async function bloquesExtra(id: 'fugas' | 'documentos' | 'bitacora', f: Filtro, extra: Extra): Promise<Bloque[]> {
  if (id === 'fugas') {
    const d = await reporte.fugas(f);
    return parqueosDelFiltro(f).map((pq) => {
      const cs = d.casos.filter((c) => c.parqueo.id === pq.id).sort((a, b) => a.entrada.localeCompare(b.entrada));
      return {
        parqueo: pq.nombre,
        secciones: [
          {
            titulo: 'Placas que entraron sin boleto cobrado',
            columnas: [
              { titulo: 'Entrada', tipo: 'fechahora', ancho: 1.5 },
              { titulo: 'Placa leída', tipo: 'texto' },
              { titulo: 'Placa del boleto', tipo: 'texto' },
              { titulo: 'Salida (cámara)', tipo: 'fechahora', ancho: 1.5 },
              { titulo: 'Resultado', tipo: 'texto', ancho: 1.8 },
            ],
            filas: cs.map((c) => [c.entrada, c.placa, c.placaBoleto ?? '', c.salida, c.resultado]),
            nota: `${cs.filter((c) => c.resultado === 'Salió sin pagar').length} salieron sin pagar; ${cs.filter((c) => c.resultado === 'Pendiente de revisión').length} pendientes de revisión.`,
          },
        ],
      };
    });
  }
  if (id === 'documentos') {
    const tipo = extra.tipo && extra.tipo in TIPOS_DOCUMENTO ? extra.tipo : undefined;
    const d = await oficina.documentos({ desde: f.desde, hasta: f.hasta, parqueo: f.parqueo === 'ambos' ? undefined : f.parqueo, tipo });
    return parqueosDelFiltro(f).map((pq) => {
      const ds = d.documentos.filter((x) => x.parqueoId === pq.id).sort((a, b) => a.emitidoEn.localeCompare(b.emitidoEn));
      return {
        parqueo: pq.nombre,
        secciones: [
          {
            titulo: 'Documentos de oficina',
            columnas: [
              { titulo: 'Fecha', tipo: 'fechahora', ancho: 1.4 },
              { titulo: 'Tipo', tipo: 'texto', ancho: 0.6 },
              { titulo: 'Número de control', tipo: 'texto', ancho: 2.6 },
              { titulo: 'Cliente', tipo: 'texto', ancho: 2.4 },
              { titulo: 'NIT', tipo: 'texto', ancho: 1.5 },
              { titulo: 'Subtotal', tipo: 'dinero' },
              { titulo: 'IVA', tipo: 'dinero', ancho: 0.9 },
              { titulo: 'Total', tipo: 'dinero' },
              { titulo: 'Estado', tipo: 'texto', ancho: 1.1 },
            ],
            filas: ds.map((x) => [x.emitidoEn, x.tipo, x.numeroControl, x.cliente.nombre, x.cliente.nit, x.subtotal, x.iva, x.tipo === 'NC' ? -x.total : x.total, x.estado === 'sellado' ? 'Sellado' : 'Contingencia']),
            total: ['Total', `${ds.length}`, null, null, null, null, null, suma(ds.map((x) => (x.tipo === 'NC' ? -x.total : x.total))), null],
            nota: 'Las notas de crédito restan del total.',
          },
        ],
      };
    });
  }
  const d = await admin.bitacora({ desde: f.desde, hasta: f.hasta, parqueo: f.parqueo === 'ambos' ? undefined : f.parqueo, usuario: extra.usuario || undefined });
  return [
    {
      parqueo: f.parqueo === 'ambos' ? 'Panel y todas las cajas' : nombreDe(f.parqueo),
      secciones: [
        {
          titulo: 'Acciones registradas',
          columnas: [
            { titulo: 'Fecha y hora', tipo: 'fechahora', ancho: 1.4 },
            { titulo: 'Origen', tipo: 'texto', ancho: 1.1 },
            { titulo: 'Parqueo', tipo: 'texto', ancho: 1.1 },
            { titulo: 'Usuario', tipo: 'texto', ancho: 1.5 },
            { titulo: 'Acción', tipo: 'texto', ancho: 5 },
          ],
          filas: [...d.entradas].reverse().map((e) => [e.momento, e.origen === 'panel' ? 'Panel' : e.origen.replace(/^caja /, 'Caja '), e.parqueoId ? nombreDe(e.parqueoId) : '', e.usuario, e.accion]),
        },
      ],
    },
  ];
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
  if (f.parqueo !== 'ambos') partes.push(limpio(nombreDe(f.parqueo)));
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

import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { AdminGuard } from '../comun/auth';
import { ZodPipe } from '../comun/zod.pipe';
import { PARQUEOS } from '../config';
import { TurnosRepository } from '../ventas/turnos';
import { VentasRepository } from '../ventas/ventas.repository';
import { eventosContingencia, fechasDelRango, libroVentas, ocupacion, periodoAnterior, resumen } from './calculos';

const FiltroSchema = z
  .object({
    desde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    hasta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    parqueo: z.string().refine((p) => p in PARQUEOS, 'Parqueo desconocido').optional(),
    /** Nombre del cajero tal como lo registra la caja; vacío es todos. */
    cajero: z.string().trim().max(120).optional().transform((c) => c || undefined),
  })
  .refine((f) => f.desde <= f.hasta, { message: 'desde debe ser anterior o igual a hasta', path: ['desde'] })
  .refine((f) => fechasDelRango(f.desde, f.hasta).length <= 370, { message: 'El rango máximo es de un año', path: ['hasta'] });

type Filtro = z.infer<typeof FiltroSchema>;
const pipe = new ZodPipe(FiltroSchema);

@Controller('reportes')
@UseGuards(AdminGuard)
export class ReportesController {
  constructor(
    private readonly ventas: VentasRepository,
    private readonly turnos: TurnosRepository,
  ) {}

  private ids(f: Filtro) {
    return f.parqueo ? [f.parqueo] : Object.keys(PARQUEOS);
  }

  private nombre(id: string) {
    return { id, nombre: PARQUEOS[id]!.nombre };
  }

  /** Cajeros con actividad en el periodo, para el filtro de los reportes. */
  @Get('cajeros')
  async cajeros(@Query(pipe) f: Filtro) {
    return { cajeros: await this.ventas.cajeros(f.desde, f.hasta, f.parqueo) };
  }

  /** Ventas por día, con cada parqueo por separado (nunca consolidadas). */
  @Get('ventas-diarias')
  async ventasDiarias(@Query(pipe) f: Filtro) {
    const filas = await this.ventas.ventasDiarias(f.desde, f.hasta, f.parqueo, f.cajero);
    return {
      desde: f.desde,
      hasta: f.hasta,
      parqueos: this.ids(f).map((id) => {
        const dias = filas.filter((x) => x.parqueoId === id);
        const suma = (k: 'total' | 'gravada' | 'iva') => Math.round(dias.reduce((a, d) => a + d[k], 0) * 100) / 100;
        return {
          parqueo: this.nombre(id),
          totales: { documentos: dias.reduce((a, d) => a + d.documentos, 0), total: suma('total'), gravada: suma('gravada'), iva: suma('iva') },
          dias: dias.map(({ parqueoId: _p, ...d }) => d),
        };
      }),
    };
  }

  /** KPIs, ventas diarias, por tipo de vehículo y por cajero; con variación contra el periodo anterior. */
  @Get('resumen')
  async resumen(@Query(pipe) f: Filtro) {
    const anterior = periodoAnterior(f.desde, f.hasta);
    const [filas, previas] = await Promise.all([
      this.ventas.ventasParaReporte(f.desde, f.hasta, f.parqueo, f.cajero),
      this.ventas.ventasParaReporte(anterior.desde, anterior.hasta, f.parqueo, f.cajero),
    ]);
    return {
      desde: f.desde,
      hasta: f.hasta,
      anterior,
      parqueos: this.ids(f).map((id) => ({ parqueo: this.nombre(id), ...resumen(filas, previas, id, f.desde, f.hasta) })),
    };
  }

  /** Entradas por hora y ocupación promedio por día de la semana y hora. */
  @Get('ocupacion')
  async ocupacion(@Query(pipe) f: Filtro) {
    const filas = await this.ventas.ventasParaReporte(f.desde, f.hasta, f.parqueo, f.cajero);
    return { desde: f.desde, hasta: f.hasta, parqueos: this.ids(f).map((id) => ({ parqueo: this.nombre(id), ...ocupacion(filas, id) })) };
  }

  /** Cortes de caja enviados por las cajas al cerrar cada turno. */
  @Get('cierres')
  async cierres(@Query(pipe) f: Filtro) {
    const turnos = await this.turnos.listar(f.desde, f.hasta, f.parqueo, f.cajero);
    return { desde: f.desde, hasta: f.hasta, turnos: turnos.map((t) => ({ ...t, parqueo: this.nombre(t.parqueoId) })) };
  }

  /** Eventos de DTE emitidos sin conexión y su transmisión a Hacienda. */
  @Get('contingencia')
  async contingencia(@Query(pipe) f: Filtro) {
    const filas = await this.ventas.ventasParaReporte(f.desde, f.hasta, f.parqueo, f.cajero);
    return {
      desde: f.desde,
      hasta: f.hasta,
      eventos: eventosContingencia(filas).map((e) => ({
        ...e,
        parqueo: this.nombre(e.parqueoId),
        inicio: new Date(e.inicio).toISOString(),
        fin: new Date(e.fin).toISOString(),
        transmitidaEn: e.transmitidaEn ? new Date(e.transmitidaEn).toISOString() : null,
      })),
    };
  }

  /** Libro de ventas a consumidor final por día y parqueo. */
  @Get('libro-ventas')
  async libro(@Query(pipe) f: Filtro) {
    const filas = await this.ventas.ventasParaReporte(f.desde, f.hasta, f.parqueo, f.cajero);
    return { desde: f.desde, hasta: f.hasta, filas: libroVentas(filas).map((l) => ({ ...l, parqueo: this.nombre(l.parqueoId) })) };
  }
}

import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { AdminGuard } from '../comun/auth';
import { ZodPipe } from '../comun/zod.pipe';
import { PARQUEOS, parqueosActivos } from '../config';
import { CamarasRepository, EstadoCajasRepository } from '../ventas/estado-cajas';
import { fechaLocal } from '../comun/fechas';
import { CasosFugaRepository, claveFuga } from '../alertas/alertas';
import { TurnosRepository } from '../ventas/turnos';
import { VentasRepository } from '../ventas/ventas.repository';
import { eventosContingencia, fechasDelRango, fugas, libroVentas, ocupacion, periodoAnterior, resumen } from './calculos';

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
    private readonly estados: EstadoCajasRepository,
    private readonly camaras: CamarasRepository,
    private readonly casos: CasosFugaRepository,
  ) {}

  private ids(f: Filtro) {
    return f.parqueo ? [f.parqueo] : parqueosActivos().map((p) => p.id);
  }

  /** Parqueos para el filtro del panel. */
  @Get('parqueos')
  parqueos() {
    return { parqueos: Object.values(PARQUEOS).map((p) => ({ id: p.id, nombre: p.nombre, capacidad: p.capacidad, activo: p.activo })) };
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
    const [todas, previas] = await Promise.all([
      this.ventas.ventasParaReporte(f.desde, f.hasta, f.parqueo, f.cajero, true),
      this.ventas.ventasParaReporte(anterior.desde, anterior.hasta, f.parqueo, f.cajero),
    ]);
    const filas = todas.filter((x) => !x.anulada);
    return {
      desde: f.desde,
      hasta: f.hasta,
      anterior,
      parqueos: this.ids(f).map((id) => ({ parqueo: this.nombre(id), ...resumen(filas, previas, id, f.desde, f.hasta, todas) })),
    };
  }

  /** Entradas por hora y ocupación promedio por día de la semana y hora. */
  @Get('ocupacion')
  async ocupacion(@Query(pipe) f: Filtro) {
    const filas = await this.ventas.ventasParaReporte(f.desde, f.hasta, f.parqueo, f.cajero);
    const estados = await this.estados.listar();
    return {
      desde: f.desde,
      hasta: f.hasta,
      parqueos: this.ids(f).map((id) => ({
        parqueo: this.nombre(id),
        capacidad: PARQUEOS[id]!.capacidad,
        dentroAhora: estados.filter((e) => e.parqueoId === id).reduce((a, e) => a + e.datos.vehiculosDentro, 0),
        ...ocupacion(filas, id),
      })),
    };
  }

  /** Cortes de caja enviados por las cajas al cerrar cada turno. */
  @Get('cierres')
  async cierres(@Query(pipe) f: Filtro) {
    const turnos = await this.turnos.listar(f.desde, f.hasta, f.parqueo, f.cajero);
    // Turnos abiertos ahora, según el último estado que reportó cada caja (solo si el rango incluye hoy).
    const hoy = fechaLocal(Date.now());
    const abiertos =
      f.hasta >= hoy
        ? (await this.estados.listar())
            .filter((e) => e.datos.turno && this.ids(f).includes(e.parqueoId) && (!f.cajero || e.datos.turno.cajero === f.cajero))
            .map((e) => ({ cajaId: e.cajaId, parqueo: this.nombre(e.parqueoId), ...e.datos.turno!, reportadoEn: e.momento }))
        : [];
    return { desde: f.desde, hasta: f.hasta, abiertos, turnos: turnos.map((t) => ({ ...t, parqueo: this.nombre(t.parqueoId) })) };
  }

  /** Eventos de DTE emitidos sin conexión y su transmisión a Hacienda. */
  @Get('contingencia')
  async contingencia(@Query(pipe) f: Filtro) {
    const filas = await this.ventas.ventasParaReporte(f.desde, f.hasta, f.parqueo, f.cajero);
    const estados = await this.estados.listar();
    return {
      desde: f.desde,
      hasta: f.hasta,
      /** DTE emitidos en contingencia que siguen en la cola local de cada caja. */
      enColaLocal: estados.filter((e) => this.ids(f).includes(e.parqueoId) && e.datos.colaContingencia > 0).map((e) => ({ cajaId: e.cajaId, parqueo: this.nombre(e.parqueoId), documentos: e.datos.colaContingencia, reportadoEn: e.momento })),
      eventos: eventosContingencia(filas).map((e) => ({
        ...e,
        motivo: 'Sin respuesta de Hacienda',
        parqueo: this.nombre(e.parqueoId),
        inicio: new Date(e.inicio).toISOString(),
        fin: new Date(e.fin).toISOString(),
        transmitidaEn: e.transmitidaEn ? new Date(e.transmitidaEn).toISOString() : null,
      })),
    };
  }

  /** Placas que la cámara vio entrar sin boleto cobrado: posibles fugas. */
  @Get('fugas')
  async fugas(@Query(pipe) f: Filtro) {
    const desde = `${f.desde}T00:00:00-06:00`;
    const hasta = `${f.hasta}T23:59:59.999-06:00`;
    const [lecturas, filas, estados] = await Promise.all([
      this.camaras.listar(desde, new Date(new Date(hasta).getTime() + 86_400_000).toISOString(), f.parqueo),
      this.ventas.ventasParaReporte(f.desde, fechaLocal(new Date(hasta).getTime() + 86_400_000), f.parqueo),
      this.estados.listar(),
    ]);
    const dentro = new Map<string, Set<string>>();
    for (const e of estados) dentro.set(e.parqueoId, new Set([...(dentro.get(e.parqueoId) ?? []), ...e.datos.placasDentro]));
    const lim = new Date(hasta).getTime();
    const casos = fugas(lecturas, filas, dentro).filter((x) => x.entrada <= lim && this.ids(f).includes(x.parqueoId));
    const seguimiento = await this.casos.todos();
    return {
      desde: f.desde,
      hasta: f.hasta,
      lecturasEntrada: lecturas.filter((l) => l.camara === 'entrada' && l.momento <= lim).length,
      casos: casos.map((c) => ({
        ...c,
        clave: claveFuga(c.parqueoId, c.placa, c.entrada),
        caso: seguimiento.get(claveFuga(c.parqueoId, c.placa, c.entrada)) ?? null,
        parqueo: this.nombre(c.parqueoId),
        entrada: new Date(c.entrada).toISOString(),
        salida: c.salida ? new Date(c.salida).toISOString() : null,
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

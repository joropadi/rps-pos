import { BadRequestException, Body, Controller, ConflictException, HttpCode, NotFoundException, Post, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { BitacoraRepository } from '../admin/administracion';
import { z } from 'zod';
import { TarifasRepository } from '../admin/administracion';
import { OficinaRepository } from '../oficina/oficina';
import { ReglasRepository } from '../operacion/reglas';
import { preparar, type ContextoCobro } from '../ventas/preparar';
import { CajaActual, CajaGuard } from '../comun/auth';
import { ZodPipe } from '../comun/zod.pipe';
import { PARQUEOS, type Caja } from '../config';
import { VentaSchema, type Venta } from '../ventas/ventas.schema';
import { VentasRepository } from '../ventas/ventas.repository';
import { PeriodosRepository } from '../cierres/cierres';
import { MotorDte, MotorDteNoDisponible, type RespuestaDte } from './motor-dte';

const LoteContingenciaSchema = z.object({
  ventas: z
    .array(VentaSchema)
    .min(1)
    .max(100)
    .refine((vs) => vs.every((v) => v.dte?.estado === 'contingencia'), 'Todas las ventas deben traer su DTE en contingencia'),
});

@Controller('dte')
@UseGuards(CajaGuard)
export class DteController {
  constructor(
    private readonly motor: MotorDte,
    private readonly ventas: VentasRepository,
    private readonly tarifas: TarifasRepository,
    private readonly reglas: ReglasRepository,
    private readonly oficina: OficinaRepository,
    private readonly bitacora: BitacoraRepository,
    private readonly periodos: PeriodosRepository,
  ) {}

  /** Tarifas, eventos, convenios y clientes con los que la central verifica cada cobro. */
  private async contexto(parqueoId: string): Promise<ContextoCobro> {
    const [versiones, eventos, convenios, clientes] = await Promise.all([this.tarifas.versiones(parqueoId), this.reglas.eventos(), this.reglas.convenios(), this.oficina.clientes()]);
    return { versiones, eventos, convenios, clientes: new Map(clientes.map((c) => [c.id, c])) };
  }

  /**
   * Registra la venta y emite su factura de consumidor final en tiempo real.
   * Si el motor o Hacienda no responden devuelve 503 con `contingencia: true`;
   * la venta queda guardada como pendiente y la caja emite el DTE en contingencia.
   */
  @Post('consumidor-final')
  @HttpCode(200)
  async emitir(@CajaActual() caja: Caja, @Body(new ZodPipe(VentaSchema)) v: Venta): Promise<RespuestaDte & { ventaId: string }> {
    const ctx = await this.contexto(caja.parqueoId);
    if (v.tipoDte === '03' && !(v.clienteId && ctx.clientes.get(v.clienteId)?.nrc)) {
      throw new BadRequestException({ mensaje: 'El crédito fiscal necesita un cliente con NRC.' });
    }
    const { solicitud, registro } = preparar(PARQUEOS[caja.parqueoId]!, caja, { ...v, dte: undefined }, ctx);
    await this.ventas.guardar([registro]);
    try {
      const r = await this.motor.emitir(solicitud);
      await this.ventas.marcarDte(v.id, { ...r, estado: 'sellado' });
      return { ventaId: v.id, ...r };
    } catch (e) {
      if (e instanceof MotorDteNoDisponible) {
        throw new ServiceUnavailableException({ contingencia: true, ventaId: v.id, mensaje: e.message });
      }
      throw e;
    }
  }

  /**
   * Recibe DTE que la caja emitió en contingencia y los transmite a Hacienda.
   * Devuelve el sello de cada uno. Si Hacienda sigue sin responder devuelve 503
   * y la caja reintenta en el siguiente ciclo.
   */
  @Post('contingencia')
  @HttpCode(200)
  async contingencia(@CajaActual() caja: Caja, @Body(new ZodPipe(LoteContingenciaSchema)) lote: z.infer<typeof LoteContingenciaSchema>) {
    const parqueo = PARQUEOS[caja.parqueoId]!;
    const ctx = await this.contexto(caja.parqueoId);
    const preparados = lote.ventas.map((v) => ({ v, ...preparar(parqueo, caja, v, ctx) }));
    await this.ventas.guardar(preparados.map((p) => p.registro));
    let resultados: { codigoGeneracion: string; sello: string }[];
    try {
      resultados = await this.motor.transmitirContingencia(
        preparados.map((p) => ({ numeroControl: p.v.dte!.numeroControl, codigoGeneracion: p.v.dte!.codigoGeneracion, solicitud: p.solicitud })),
      );
    } catch (e) {
      if (e instanceof MotorDteNoDisponible) throw new ServiceUnavailableException({ contingencia: true, mensaje: e.message });
      throw e;
    }
    const transmitidas: { ventaId: string; sello: string }[] = [];
    for (const r of resultados) {
      const p = preparados.find((x) => x.v.dte!.codigoGeneracion === r.codigoGeneracion);
      if (!p) continue;
      await this.ventas.marcarDte(
        p.v.id,
        { numeroControl: p.v.dte!.numeroControl, codigoGeneracion: r.codigoGeneracion, sello: r.sello, estado: 'sellado' },
        true,
      );
      transmitidas.push({ ventaId: p.v.id, sello: r.sello });
    }
    return { transmitidas };
  }

  /**
   * Anula (invalida ante Hacienda) una factura de caja: cobro equivocado o devolución.
   * Solo documentos ya sellados; los que siguen en contingencia se transmiten primero.
   */
  @Post('anular')
  @HttpCode(200)
  async anular(
    @CajaActual() caja: Caja,
    @Body(new ZodPipe(z.object({ ventaId: z.string().uuid(), motivo: z.string().trim().min(5).max(200), autorizadoPor: z.string().min(1).max(120), devolucion: z.boolean().default(false) })))
    b: { ventaId: string; motivo: string; autorizadoPor: string; devolucion: boolean },
  ) {
    const v = await this.ventas.buscar(b.ventaId);
    if (!v || v.cajaId !== caja.id) throw new NotFoundException({ mensaje: 'Venta no encontrada en esta caja.' });
    if (v.anulada) return { ok: true, yaAnulada: true };
    await this.periodos.exigirAbierto(v.fechaOperacion, 'La venta');
    if (v.dteEstado !== 'sellado' && v.dteEstado !== 'sin_dte') {
      throw new ConflictException({ mensaje: 'La factura sigue en contingencia: transmítala a Hacienda antes de anularla.' });
    }
    let sello: string | null = null;
    if (v.dteEstado === 'sellado' && v.codigoGeneracion) {
      try {
        sello = (await this.motor.invalidar(v.codigoGeneracion, b.motivo)).sello;
      } catch (e) {
        if (e instanceof MotorDteNoDisponible) throw new ServiceUnavailableException({ contingencia: true, mensaje: 'Hacienda no responde; la anulación necesita conexión. Intente de nuevo.' });
        throw e;
      }
    }
    await this.ventas.marcarAnulada(v.id, { motivo: b.motivo, autorizadoPor: b.autorizadoPor, sello, devolucion: b.devolucion });
    await this.bitacora.registrar({ origen: `caja ${caja.id}`, parqueoId: caja.parqueoId, usuario: b.autorizadoPor, accion: `Anuló la venta ${v.id} por $${v.total.toFixed(2)}: ${b.motivo}` });
    return { ok: true, sello };
  }
}

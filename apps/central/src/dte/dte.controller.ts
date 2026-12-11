import { Body, Controller, HttpCode, Post, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { calcularCobro, desglosarIva, tarifaVigente, type VersionTarifas } from '@rps/tarifas';
import { TarifasRepository } from '../admin/administracion';
import { CajaActual, CajaGuard } from '../comun/auth';
import { fechaOperacion } from '../comun/fechas';
import { ZodPipe } from '../comun/zod.pipe';
import { PARQUEOS, type Caja, type Parqueo } from '../config';
import { CODIGO_FORMA_PAGO, VentaSchema, type Venta } from '../ventas/ventas.schema';
import { VentasRepository, type VentaRegistro } from '../ventas/ventas.repository';
import { MotorDte, MotorDteNoDisponible, type ItemDte, type RespuestaDte, type SolicitudDte } from './motor-dte';

const LoteContingenciaSchema = z.object({
  ventas: z
    .array(VentaSchema)
    .min(1)
    .max(100)
    .refine((vs) => vs.every((v) => v.dte?.estado === 'contingencia'), 'Todas las ventas deben traer su DTE en contingencia'),
});

/** Arma la solicitud al motor DTE y el registro de la venta a partir de lo que envía la caja. */
function preparar(parqueo: Parqueo, caja: Caja, v: Venta, versiones: VersionTarifas[]): { solicitud: SolicitudDte; registro: VentaRegistro } {
  const cobro = calcularCobro({
    tipo: v.tipo,
    entrada: v.entrada,
    salida: v.salida,
    boletoPerdido: v.boletoPerdido,
    horario: parqueo.horario,
    tabla: tarifaVigente(versiones, v.entrada),
  });
  const { gravada, iva } = desglosarIva(v.total);
  const coincide = Math.round(cobro.total * 100) === Math.round(v.total * 100);
  const items: ItemDte[] = coincide
    ? cobro.lineas.map((l) => ({ descripcion: l.concepto, cantidad: l.cantidad, precioUnitario: l.precioUnitario, total: l.total }))
    : [{ descripcion: 'Servicio de estacionamiento', cantidad: 1, precioUnitario: v.total, total: v.total }];
  const placa = v.placa.toUpperCase();
  return {
    solicitud: {
      tipoDte: '01',
      emisor: { establecimiento: parqueo.establecimiento, puntoVenta: parqueo.puntoVenta },
      fechaEmision: v.salida,
      items,
      total: v.total,
      gravada,
      iva,
      formaPago: v.formaPago,
      codigoFormaPago: CODIGO_FORMA_PAGO[v.formaPago] ?? '01',
      referenciaPago: v.tarjeta?.autorizacion,
      referencia: { ventaId: v.id, boleto: v.boleto, placa },
    },
    registro: {
      id: v.id,
      parqueoId: parqueo.id,
      cajaId: caja.id,
      boleto: v.boleto,
      placa,
      tipo: v.tipo,
      entrada: v.entrada,
      salida: v.salida,
      fechaOperacion: fechaOperacion(v.salida, Number(parqueo.horario.abre.slice(0, 2))),
      boletoPerdido: v.boletoPerdido,
      total: v.total,
      gravada,
      iva,
      totalCalculado: cobro.total,
      observada: !coincide,
      formaPago: v.formaPago,
      tarjeta: v.tarjeta ?? null,
      cajero: v.cajero,
      dteNumeroControl: v.dte?.numeroControl ?? null,
      dteCodigoGeneracion: v.dte?.codigoGeneracion ?? null,
      dteSello: v.dte?.sello ?? null,
      dteEstado: v.dte?.estado ?? 'pendiente',
    },
  };
}

@Controller('dte')
@UseGuards(CajaGuard)
export class DteController {
  constructor(
    private readonly motor: MotorDte,
    private readonly ventas: VentasRepository,
    private readonly tarifas: TarifasRepository,
  ) {}

  /**
   * Registra la venta y emite su factura de consumidor final en tiempo real.
   * Si el motor o Hacienda no responden devuelve 503 con `contingencia: true`;
   * la venta queda guardada como pendiente y la caja emite el DTE en contingencia.
   */
  @Post('consumidor-final')
  @HttpCode(200)
  async emitir(@CajaActual() caja: Caja, @Body(new ZodPipe(VentaSchema)) v: Venta): Promise<RespuestaDte & { ventaId: string }> {
    const { solicitud, registro } = preparar(PARQUEOS[caja.parqueoId]!, caja, { ...v, dte: undefined }, await this.tarifas.versiones(caja.parqueoId));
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
    const versiones = await this.tarifas.versiones(caja.parqueoId);
    const preparados = lote.ventas.map((v) => ({ v, ...preparar(parqueo, caja, v, versiones) }));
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
}

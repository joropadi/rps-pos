import { Body, Controller, HttpCode, Post, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { TARIFAS_RPS_2026, calcularCobro, desglosarIva } from '@rps/tarifas';
import { CajaActual, CajaGuard } from '../comun/auth';
import { fechaOperacion } from '../comun/fechas';
import { ZodPipe } from '../comun/zod.pipe';
import { PARQUEOS, type Caja } from '../config';
import { VentaSchema, type Venta } from '../ventas/ventas.schema';
import { VentasRepository } from '../ventas/ventas.repository';
import { MotorDte, MotorDteNoDisponible, type ItemDte, type RespuestaDte } from './motor-dte';

@Controller('dte')
@UseGuards(CajaGuard)
export class DteController {
  constructor(
    private readonly motor: MotorDte,
    private readonly ventas: VentasRepository,
  ) {}

  /**
   * Registra la venta y emite su factura de consumidor final en tiempo real.
   * Si el motor o Hacienda no responden devuelve 503 con `contingencia: true`;
   * la venta queda guardada como pendiente y la caja emite el DTE en contingencia.
   */
  @Post('consumidor-final')
  @HttpCode(200)
  async emitir(@CajaActual() caja: Caja, @Body(new ZodPipe(VentaSchema)) v: Venta): Promise<RespuestaDte & { ventaId: string }> {
    const parqueo = PARQUEOS[caja.parqueoId]!;
    const cobro = calcularCobro({
      tipo: v.tipo,
      entrada: v.entrada,
      salida: v.salida,
      boletoPerdido: v.boletoPerdido,
      horario: parqueo.horario,
      tabla: TARIFAS_RPS_2026,
    });
    const { gravada, iva } = desglosarIva(v.total);
    const coincide = Math.round(cobro.total * 100) === Math.round(v.total * 100);
    const items: ItemDte[] = coincide
      ? cobro.lineas.map((l) => ({ descripcion: l.concepto, cantidad: l.cantidad, precioUnitario: l.precioUnitario, total: l.total }))
      : [{ descripcion: 'Servicio de estacionamiento', cantidad: 1, precioUnitario: v.total, total: v.total }];

    await this.ventas.guardar([
      {
        id: v.id,
        parqueoId: parqueo.id,
        cajaId: caja.id,
        boleto: v.boleto,
        placa: v.placa.toUpperCase(),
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
        cajero: v.cajero,
        dteNumeroControl: null,
        dteCodigoGeneracion: null,
        dteSello: null,
        dteEstado: 'pendiente',
      },
    ]);

    try {
      const r = await this.motor.emitir({
        tipoDte: '01',
        emisor: { establecimiento: parqueo.establecimiento, puntoVenta: parqueo.puntoVenta },
        fechaEmision: v.salida,
        items,
        total: v.total,
        gravada,
        iva,
        formaPago: v.formaPago,
        referencia: { ventaId: v.id, boleto: v.boleto, placa: v.placa.toUpperCase() },
      });
      await this.ventas.marcarDte(v.id, { ...r, estado: 'sellado' });
      return { ventaId: v.id, ...r };
    } catch (e) {
      if (e instanceof MotorDteNoDisponible) {
        throw new ServiceUnavailableException({ contingencia: true, ventaId: v.id, mensaje: e.message });
      }
      throw e;
    }
  }
}

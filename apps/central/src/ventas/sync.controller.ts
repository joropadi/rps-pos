import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { calcularCobro, desglosarIva, tarifaVigente } from '@rps/tarifas';
import { TarifasRepository } from '../admin/administracion';
import { CajaActual, CajaGuard } from '../comun/auth';
import { fechaOperacion } from '../comun/fechas';
import { ZodPipe } from '../comun/zod.pipe';
import { PARQUEOS, type Caja } from '../config';
import { LoteVentasSchema, type LoteVentas } from './ventas.schema';
import { VentasRepository, type VentaRegistro } from './ventas.repository';

export interface RespuestaSync {
  recibidas: number;
  nuevas: number;
  duplicadas: number;
  /** Ventas cuyo total no coincide con el motor de tarifas: se guardan para auditoría. */
  observadas: { id: string; total: number; totalCalculado: number }[];
}

@Controller('sync')
@UseGuards(CajaGuard)
export class SyncController {
  constructor(
    private readonly ventas: VentasRepository,
    private readonly tarifas: TarifasRepository,
  ) {}

  /**
   * Recibe un lote de ventas de una caja. Es idempotente: la caja puede
   * reenviar el mismo lote tras una caída de conexión sin duplicar ventas.
   */
  @Post('ventas')
  @HttpCode(200)
  async recibir(@CajaActual() caja: Caja, @Body(new ZodPipe(LoteVentasSchema)) lote: LoteVentas): Promise<RespuestaSync> {
    const parqueo = PARQUEOS[caja.parqueoId]!;
    const apertura = Number(parqueo.horario.abre.slice(0, 2));
    const observadas: RespuestaSync['observadas'] = [];
    const versiones = await this.tarifas.versiones(caja.parqueoId);

    const registros: VentaRegistro[] = lote.ventas.map((v) => {
      // Cada boleto se verifica con la tabla vigente a su hora de entrada.
      const calculado = calcularCobro({
        tipo: v.tipo,
        entrada: v.entrada,
        salida: v.salida,
        boletoPerdido: v.boletoPerdido,
        horario: parqueo.horario,
        tabla: tarifaVigente(versiones, v.entrada),
      }).total;
      const observada = Math.round(calculado * 100) !== Math.round(v.total * 100);
      if (observada) observadas.push({ id: v.id, total: v.total, totalCalculado: calculado });
      const { gravada, iva } = desglosarIva(v.total);
      return {
        id: v.id,
        parqueoId: parqueo.id,
        cajaId: caja.id,
        boleto: v.boleto,
        placa: v.placa.toUpperCase(),
        tipo: v.tipo,
        entrada: v.entrada,
        salida: v.salida,
        fechaOperacion: fechaOperacion(v.salida, apertura),
        boletoPerdido: v.boletoPerdido,
        total: v.total,
        gravada,
        iva,
        totalCalculado: calculado,
        observada,
        formaPago: v.formaPago,
        tarjeta: v.tarjeta ?? null,
        cajero: v.cajero,
        dteNumeroControl: v.dte?.numeroControl ?? null,
        dteCodigoGeneracion: v.dte?.codigoGeneracion ?? null,
        dteSello: v.dte?.sello ?? null,
        dteEstado: v.dte?.estado ?? 'pendiente',
      };
    });

    const nuevas = await this.ventas.guardar(registros);
    return {
      recibidas: registros.length,
      nuevas: nuevas.length,
      duplicadas: registros.length - nuevas.length,
      observadas,
    };
  }
}

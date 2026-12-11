import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { TarifasRepository } from '../admin/administracion';
import { OficinaRepository } from '../oficina/oficina';
import { ReglasRepository } from '../operacion/reglas';
import { preparar } from './preparar';
import { CajaActual, CajaGuard } from '../comun/auth';
import { ZodPipe } from '../comun/zod.pipe';
import { PARQUEOS, type Caja } from '../config';
import { LoteVentasSchema, type LoteVentas } from './ventas.schema';
import { VentasRepository } from './ventas.repository';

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
    private readonly reglas: ReglasRepository,
    private readonly oficina: OficinaRepository,
  ) {}

  /**
   * Recibe un lote de ventas de una caja. Es idempotente: la caja puede
   * reenviar el mismo lote tras una caída de conexión sin duplicar ventas.
   */
  @Post('ventas')
  @HttpCode(200)
  async recibir(@CajaActual() caja: Caja, @Body(new ZodPipe(LoteVentasSchema)) lote: LoteVentas): Promise<RespuestaSync> {
    const parqueo = PARQUEOS[caja.parqueoId]!;
    const observadas: RespuestaSync['observadas'] = [];
    const [versiones, eventos, convenios, clientes] = await Promise.all([this.tarifas.versiones(caja.parqueoId), this.reglas.eventos(), this.reglas.convenios(), this.oficina.clientes()]);
    const ctx = { versiones, eventos, convenios, clientes: new Map(clientes.map((c) => [c.id, c])) };
    // Cada cobro se verifica con la tabla vigente a su entrada, el evento del día y el descuento declarado.
    const registros = lote.ventas.map((v) => {
      const { registro } = preparar(parqueo, caja, v, ctx);
      if (registro.observada) observadas.push({ id: v.id, total: v.total, totalCalculado: registro.totalCalculado });
      return registro;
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

import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { AdminGuard } from '../comun/auth';
import { ZodPipe } from '../comun/zod.pipe';
import { PARQUEOS } from '../config';
import { VentasRepository } from '../ventas/ventas.repository';

const FiltroSchema = z
  .object({
    desde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    hasta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    parqueo: z.string().refine((p) => p in PARQUEOS, 'Parqueo desconocido').optional(),
  })
  .refine((f) => f.desde <= f.hasta, { message: 'desde debe ser anterior o igual a hasta', path: ['desde'] });

@Controller('reportes')
@UseGuards(AdminGuard)
export class ReportesController {
  constructor(private readonly ventas: VentasRepository) {}

  /** Ventas por día, con cada parqueo por separado (nunca consolidadas). */
  @Get('ventas-diarias')
  async ventasDiarias(@Query(new ZodPipe(FiltroSchema)) f: z.infer<typeof FiltroSchema>) {
    const filas = await this.ventas.ventasDiarias(f.desde, f.hasta, f.parqueo);
    const ids = f.parqueo ? [f.parqueo] : Object.keys(PARQUEOS);
    return {
      desde: f.desde,
      hasta: f.hasta,
      parqueos: ids.map((id) => {
        const dias = filas.filter((x) => x.parqueoId === id);
        const suma = (k: 'total' | 'gravada' | 'iva') => Math.round(dias.reduce((a, d) => a + d[k], 0) * 100) / 100;
        return {
          parqueo: { id, nombre: PARQUEOS[id]!.nombre },
          totales: {
            documentos: dias.reduce((a, d) => a + d.documentos, 0),
            total: suma('total'),
            gravada: suma('gravada'),
            iva: suma('iva'),
          },
          dias: dias.map(({ parqueoId: _p, ...d }) => d),
        };
      }),
    };
  }
}

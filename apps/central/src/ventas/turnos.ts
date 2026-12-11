import { Body, Controller, HttpCode, Inject, Injectable, Post, UseGuards } from '@nestjs/common';
import type { Pool } from 'pg';
import { z } from 'zod';
import { CajaActual, CajaGuard } from '../comun/auth';
import { fechaOperacion } from '../comun/fechas';
import { ZodPipe } from '../comun/zod.pipe';
import { PARQUEOS, type Caja } from '../config';
import { POOL } from '../db/db';

const isoConZona = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/, 'Fecha ISO con zona horaria');
const dinero = z.number().min(-100000).max(1000000);

export const TurnoSchema = z.object({
  id: z.string().uuid(),
  cajero: z.string().min(1).max(80),
  abiertoEn: isoConZona,
  cerradoEn: isoConZona,
  fondo: dinero,
  documentos: z.number().int().nonnegative(),
  totalVentas: dinero,
  totalEfectivo: dinero.optional(),
  totalTarjeta: dinero.optional(),
  retiros: dinero.default(0),
  ingresos: dinero.default(0),
  egresos: dinero.default(0),
  devoluciones: dinero.default(0),
  fondoQueda: dinero.nullable().default(null),
  arqueo: z.record(z.number().int().min(0)).nullable().default(null),
  justificacion: z.string().max(500).nullable().default(null),
  cerradoPor: z.string().max(120).nullable().default(null),
  declarado: dinero,
  diferencia: dinero,
  contingenciaTraspasada: z.number().int().nonnegative().default(0),
  autorizadoPor: z.string().max(80).nullable().default(null),
});

export const LoteTurnosSchema = z.object({ turnos: z.array(TurnoSchema).min(1).max(100) });
export type Turno = z.infer<typeof TurnoSchema>;

export interface FilaTurno extends Turno {
  revisionEstado: 'no_requiere' | 'pendiente' | 'aprobado' | 'observado';
  revisadoPor: string | null;
  revisadoEn: string | null;
  comentarioRevision: string | null;
  parqueoId: string;
  cajaId: string;
  fecha: string;
}

const num = (v: unknown) => Number(v ?? 0);
const iso = (v: unknown) => new Date(v as string).toISOString();

@Injectable()
export class TurnosRepository {
  constructor(@Inject(POOL) private readonly pool: Pool) {}

  async guardar(parqueoId: string, cajaId: string, apertura: number, turnos: Turno[]): Promise<number> {
    let nuevos = 0;
    for (const t of turnos) {
      const existe = await this.pool.query('SELECT 1 FROM turnos WHERE id = $1', [t.id]);
      if (existe.rows.length) continue;
      await this.pool.query(
        `INSERT INTO turnos (id, parqueo_id, caja_id, cajero, abierto_en, cerrado_en, fecha_operacion, fondo, documentos,
           total_ventas, declarado, diferencia, contingencia_traspasada, autorizado_por, total_efectivo, total_tarjeta,
           retiros, ingresos, egresos, devoluciones, fondo_queda, arqueo, justificacion, cerrado_por, revision_estado)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)`,
        [
          t.id, parqueoId, cajaId, t.cajero, t.abiertoEn, t.cerradoEn, fechaOperacion(t.cerradoEn, apertura), t.fondo,
          t.documentos, t.totalVentas, t.declarado, t.diferencia, t.contingenciaTraspasada, t.autorizadoPor,
          t.totalEfectivo ?? t.totalVentas, t.totalTarjeta ?? 0,
          t.retiros, t.ingresos, t.egresos, t.devoluciones, t.fondoQueda, t.arqueo ? JSON.stringify(t.arqueo) : null, t.justificacion, t.cerradoPor,
          // Un cierre con diferencia, o cerrado desde el panel, queda pendiente de revisión del supervisor.
          t.diferencia !== 0 || t.cerradoPor ? 'pendiente' : 'no_requiere',
        ],
      );
      nuevos++;
    }
    return nuevos;
  }

  async listar(desde: string, hasta: string, parqueoId?: string, cajero?: string): Promise<FilaTurno[]> {
    const params: unknown[] = [desde, hasta];
    let filtro = '';
    if (parqueoId) {
      params.push(parqueoId);
      filtro += ` AND parqueo_id = $${params.length}`;
    }
    if (cajero) {
      params.push(cajero);
      filtro += ` AND cajero = $${params.length}`;
    }
    const r = await this.pool.query(
      `SELECT * FROM turnos WHERE fecha_operacion BETWEEN $1 AND $2 ${filtro} ORDER BY cerrado_en DESC`,
      params,
    );
    return r.rows.map((x) => ({
      id: x.id,
      parqueoId: x.parqueo_id,
      cajaId: x.caja_id,
      fecha: x.fecha_operacion instanceof Date ? x.fecha_operacion.toISOString().slice(0, 10) : String(x.fecha_operacion).slice(0, 10),
      cajero: x.cajero,
      abiertoEn: iso(x.abierto_en),
      cerradoEn: iso(x.cerrado_en),
      fondo: num(x.fondo),
      documentos: num(x.documentos),
      totalVentas: num(x.total_ventas),
      totalEfectivo: x.total_efectivo === null || x.total_efectivo === undefined ? num(x.total_ventas) : num(x.total_efectivo),
      totalTarjeta: num(x.total_tarjeta),
      retiros: num(x.retiros),
      ingresos: num(x.ingresos),
      egresos: num(x.egresos),
      devoluciones: num(x.devoluciones),
      fondoQueda: x.fondo_queda === null || x.fondo_queda === undefined ? null : num(x.fondo_queda),
      arqueo: x.arqueo ? (JSON.parse(String(x.arqueo)) as Record<string, number>) : null,
      justificacion: x.justificacion ?? null,
      cerradoPor: x.cerrado_por ?? null,
      revisionEstado: (x.revision_estado ?? 'no_requiere') as 'no_requiere' | 'pendiente' | 'aprobado' | 'observado',
      revisadoPor: x.revisado_por ?? null,
      revisadoEn: x.revisado_en ? iso(x.revisado_en) : null,
      comentarioRevision: x.comentario_revision ?? null,
      declarado: num(x.declarado),
      diferencia: num(x.diferencia),
      contingenciaTraspasada: num(x.contingencia_traspasada),
      autorizadoPor: x.autorizado_por ?? null,
    }));
  }
}

@Controller('sync')
@UseGuards(CajaGuard)
export class SyncTurnosController {
  constructor(private readonly turnos: TurnosRepository) {}

  /** Recibe los cierres de caja. Reenviar no duplica. */
  @Post('turnos')
  @HttpCode(200)
  async recibir(@CajaActual() caja: Caja, @Body(new ZodPipe(LoteTurnosSchema)) lote: z.infer<typeof LoteTurnosSchema>) {
    const parqueo = PARQUEOS[caja.parqueoId]!;
    const nuevos = await this.turnos.guardar(parqueo.id, caja.id, Number(parqueo.horario.abre.slice(0, 2)), lote.turnos);
    return { recibidos: lote.turnos.length, nuevos, duplicados: lote.turnos.length - nuevos };
  }
}

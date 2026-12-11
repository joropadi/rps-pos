import { Body, Controller, HttpCode, Inject, Injectable, Post, UseGuards } from '@nestjs/common';
import type { Pool } from 'pg';
import { z } from 'zod';
import { BitacoraRepository } from '../admin/administracion';
import { CajaActual, CajaGuard } from '../comun/auth';
import { ZodPipe } from '../comun/zod.pipe';
import type { Caja } from '../config';
import { POOL } from '../db/db';
import { comandosPendientes } from '../operacion/operacion.controller';

export interface DatosEstadoCaja {
  turno: { cajero: string; abiertoEn: string; documentos: number; total: number } | null;
  colaContingencia: number;
  vehiculosDentro: number;
  /** Placas con boleto que aún no salen: el control de fugas no las cuenta. */
  placasDentro: string[];
  /** Momento de emisión del DTE en contingencia más antiguo en cola (plazo de 72 h). */
  contingenciaDesde?: string | null;
}

export interface EstadoCaja {
  cajaId: string;
  parqueoId: string;
  momento: string;
  datos: DatosEstadoCaja;
}

@Injectable()
export class EstadoCajasRepository {
  constructor(@Inject(POOL) private readonly pool: Pool) {}

  async guardar(caja: Caja, datos: DatosEstadoCaja): Promise<void> {
    await this.pool.query('DELETE FROM cajas_estado WHERE caja_id = $1', [caja.id]);
    await this.pool.query('INSERT INTO cajas_estado (caja_id, parqueo_id, momento, datos) VALUES ($1,$2,$3,$4)', [caja.id, caja.parqueoId, new Date().toISOString(), JSON.stringify(datos)]);
  }

  async listar(): Promise<EstadoCaja[]> {
    const r = await this.pool.query('SELECT * FROM cajas_estado ORDER BY caja_id');
    return r.rows.map((x) => ({ cajaId: String(x.caja_id), parqueoId: String(x.parqueo_id), momento: new Date(x.momento).toISOString(), datos: JSON.parse(String(x.datos)) as DatosEstadoCaja }));
  }
}

@Injectable()
export class CamarasRepository {
  constructor(@Inject(POOL) private readonly pool: Pool) {}

  async guardar(caja: Caja, lecturas: { id: string; camara: string; placa: string; momento: string }[]): Promise<number> {
    let nuevas = 0;
    for (const l of lecturas) {
      if ((await this.pool.query('SELECT 1 FROM camaras WHERE id = $1', [l.id])).rows.length) continue;
      await this.pool.query('INSERT INTO camaras (id, parqueo_id, caja_id, camara, placa, momento) VALUES ($1,$2,$3,$4,$5,$6)', [l.id, caja.parqueoId, caja.id, l.camara, l.placa.toUpperCase(), l.momento]);
      nuevas++;
    }
    return nuevas;
  }

  async listar(desdeIso: string, hastaIso: string, parqueoId?: string): Promise<{ parqueoId: string; camara: string; placa: string; momento: number }[]> {
    const params: unknown[] = [desdeIso, hastaIso];
    const filtro = parqueoId ? (params.push(parqueoId), 'AND parqueo_id = $3') : '';
    const r = await this.pool.query(`SELECT parqueo_id, camara, placa, momento FROM camaras WHERE momento BETWEEN $1 AND $2 ${filtro} ORDER BY momento`, params);
    return r.rows.map((x) => ({ parqueoId: String(x.parqueo_id), camara: String(x.camara), placa: String(x.placa), momento: new Date(x.momento).getTime() }));
  }
}

const EstadoSchema = z.object({
  turno: z.object({ cajero: z.string().max(120), abiertoEn: z.string(), documentos: z.number().int().min(0), total: z.number() }).nullable(),
  colaContingencia: z.number().int().min(0),
  vehiculosDentro: z.number().int().min(0),
  placasDentro: z.array(z.string().max(12)).max(5000).default([]),
  contingenciaDesde: z.string().datetime({ offset: true }).nullable().optional(),
});
const BitacoraSchema = z.object({
  entradas: z.array(z.object({ id: z.string().min(1).max(80), momento: z.string().datetime({ offset: true }), usuario: z.string().max(120), accion: z.string().max(500) })).max(500),
});
const CamarasSchema = z.object({
  lecturas: z.array(z.object({ id: z.string().min(1).max(80), camara: z.enum(['entrada', 'salida']), placa: z.string().min(1).max(12), momento: z.string().datetime({ offset: true }) })).max(1000),
});

/** Estado, bitácora y lecturas de cámara que envían las cajas. */
@Controller('sync')
@UseGuards(CajaGuard)
export class SyncCajaController {
  constructor(
    private readonly estados: EstadoCajasRepository,
    private readonly bitacora: BitacoraRepository,
    private readonly camaras: CamarasRepository,
    @Inject(POOL) private readonly pool: Pool,
  ) {}

  @Post('estado')
  @HttpCode(200)
  async estado(@CajaActual() caja: Caja, @Body(new ZodPipe(EstadoSchema)) b: DatosEstadoCaja) {
    await this.estados.guardar(caja, b);
    // La respuesta lleva las órdenes del panel para esta caja (por ejemplo, cerrar un turno olvidado).
    return { ok: true, comandos: await comandosPendientes(this.pool, caja.id) };
  }

  @Post('bitacora')
  @HttpCode(200)
  async recibirBitacora(@CajaActual() caja: Caja, @Body(new ZodPipe(BitacoraSchema)) b: z.infer<typeof BitacoraSchema>) {
    let nuevas = 0;
    for (const e of b.entradas) {
      if (await this.bitacora.registrar({ id: `${caja.id}:${e.id}`, origen: `caja ${caja.id}`, parqueoId: caja.parqueoId, usuario: e.usuario, accion: e.accion, momento: e.momento })) nuevas++;
    }
    return { recibidas: b.entradas.length, nuevas };
  }

  @Post('camaras')
  @HttpCode(200)
  async recibirCamaras(@CajaActual() caja: Caja, @Body(new ZodPipe(CamarasSchema)) b: z.infer<typeof CamarasSchema>) {
    return { recibidas: b.lecturas.length, nuevas: await this.camaras.guardar(caja, b.lecturas) };
  }
}

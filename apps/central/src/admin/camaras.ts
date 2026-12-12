import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import { PARQUEOS } from '../config';
import { POOL } from '../db/db';

/**
 * Cámaras de lectura de placas por caja y carril (entrada o salida).
 * fuente: navegador (la cámara de la computadora o USB, desde la pantalla de la caja),
 *         usb (un número de dispositivo leído por el lector) o ip (video RTSP de una cámara del carril).
 */
export const FUENTES = ['navegador', 'usb', 'ip'] as const;
export const CARRILES = ['entrada', 'salida'] as const;

export const CamaraSchema = z
  .object({
    parqueoId: z.string().refine((p) => p in PARQUEOS, 'Parqueo desconocido'),
    cajaId: z.string().trim().min(1).max(40),
    carril: z.enum(CARRILES),
    nombre: z.string().trim().min(2).max(60),
    fuente: z.enum(FUENTES),
    dispositivo: z.number().int().min(0).max(20).nullable().default(null),
    url: z.string().trim().max(300).nullable().default(null),
    usuario: z.string().trim().max(60).nullable().default(null),
    votos: z.number().int().min(1).max(10).default(3),
    confianza: z.number().min(0.3).max(0.99).default(0.6),
    activa: z.boolean().default(true),
  })
  .superRefine((c, ctx) => {
    if (c.fuente === 'usb' && c.dispositivo === null) ctx.addIssue({ code: 'custom', path: ['dispositivo'], message: 'Indique el número de la cámara USB (0 es la primera).' });
    if (c.fuente === 'ip') {
      if (!c.url || !/^(rtsp|rtsps|http|https):\/\/[^\s]+$/i.test(c.url)) ctx.addIssue({ code: 'custom', path: ['url'], message: 'Escriba la dirección del video, por ejemplo rtsp://192.168.1.50:554/stream1.' });
      else if (/^[a-z]+:\/\/[^/@\s]*:[^/@\s]*@/i.test(c.url))
        ctx.addIssue({ code: 'custom', path: ['url'], message: 'No incluya la contraseña en la dirección. Escriba solo el usuario; la contraseña se configura en la computadora de la caja (CAMARA_CLAVE).' });
    }
  });
export type CamaraDatos = z.infer<typeof CamaraSchema>;

export interface Camara extends CamaraDatos {
  id: string;
  actualizadaEn: string;
  actualizadaPor: string | null;
}

export class ErrorCamara extends Error {}

const fila = (x: Record<string, unknown>): Camara => ({
  id: String(x.id),
  parqueoId: String(x.parqueo_id),
  cajaId: String(x.caja_id),
  carril: x.carril as Camara['carril'],
  nombre: String(x.nombre),
  fuente: x.fuente as Camara['fuente'],
  dispositivo: x.dispositivo === null || x.dispositivo === undefined ? null : Number(x.dispositivo),
  url: (x.url as string | null) ?? null,
  usuario: (x.usuario as string | null) ?? null,
  votos: Number(x.votos),
  confianza: Number(x.confianza),
  activa: Boolean(x.activa),
  actualizadaEn: new Date(x.actualizada_en as string).toISOString(),
  actualizadaPor: (x.actualizada_por as string | null) ?? null,
});

@Injectable()
export class CamarasConfigRepository {
  constructor(@Inject(POOL) private readonly pool: Pool) {}

  async listar(): Promise<Camara[]> {
    const r = await this.pool.query('SELECT * FROM camaras_config ORDER BY parqueo_id, caja_id, carril, nombre');
    return r.rows.map(fila);
  }

  async obtener(id: string): Promise<Camara | null> {
    const r = await this.pool.query('SELECT * FROM camaras_config WHERE id = $1', [id]);
    return r.rows[0] ? fila(r.rows[0]) : null;
  }

  /** Cámaras activas de una caja: lo que la caja descarga con los catálogos. */
  async paraCaja(cajaId: string): Promise<Camara[]> {
    return (await this.listar()).filter((c) => c.cajaId === cajaId && c.activa);
  }

  /** Una caja tiene a lo sumo una cámara activa por carril. */
  private async validar(c: CamaraDatos, cajasDelParqueo: string[], id?: string) {
    if (!cajasDelParqueo.includes(c.cajaId)) throw new ErrorCamara(`La caja ${c.cajaId} no pertenece al parqueo ${PARQUEOS[c.parqueoId]?.nombre ?? c.parqueoId}.`);
    if (!c.activa) return;
    const otra = (await this.listar()).find((x) => x.activa && x.cajaId === c.cajaId && x.carril === c.carril && x.id !== id);
    if (otra) throw new ErrorCamara(`La caja ${c.cajaId} ya tiene activa la cámara de ${c.carril} «${otra.nombre}». Desactívela primero.`);
  }

  async crear(c: CamaraDatos, cajasDelParqueo: string[], quien: string): Promise<Camara> {
    await this.validar(c, cajasDelParqueo);
    const id = randomUUID();
    await this.pool.query(
      `INSERT INTO camaras_config (id, parqueo_id, caja_id, carril, nombre, fuente, dispositivo, url, usuario, votos, confianza, activa, actualizada_por)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [id, c.parqueoId, c.cajaId, c.carril, c.nombre, c.fuente, c.fuente === 'usb' ? c.dispositivo : null, c.fuente === 'ip' ? c.url : null, c.fuente === 'ip' ? c.usuario || null : null, c.votos, c.confianza, c.activa, quien],
    );
    return (await this.obtener(id))!;
  }

  async actualizar(id: string, cambios: Partial<CamaraDatos>, cajasDelParqueo: (parqueoId: string) => Promise<string[]>, quien: string): Promise<Camara> {
    const antes = await this.obtener(id);
    if (!antes) throw new ErrorCamara('Cámara no encontrada.');
    const { id: _i, actualizadaEn: _a, actualizadaPor: _p, ...base } = antes;
    const r = CamaraSchema.safeParse({ ...base, ...cambios });
    if (!r.success) throw new ErrorCamara(r.error.issues.map((i) => i.message).join(' '));
    const c = r.data;
    await this.validar(c, await cajasDelParqueo(c.parqueoId), id);
    await this.pool.query(
      `UPDATE camaras_config SET parqueo_id=$2, caja_id=$3, carril=$4, nombre=$5, fuente=$6, dispositivo=$7, url=$8, usuario=$9, votos=$10, confianza=$11, activa=$12,
       actualizada_en=now(), actualizada_por=$13 WHERE id=$1`,
      [id, c.parqueoId, c.cajaId, c.carril, c.nombre, c.fuente, c.fuente === 'usb' ? c.dispositivo : null, c.fuente === 'ip' ? c.url : null, c.fuente === 'ip' ? c.usuario || null : null, c.votos, c.confianza, c.activa, quien],
    );
    return (await this.obtener(id))!;
  }
}

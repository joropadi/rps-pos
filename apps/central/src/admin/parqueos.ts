import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Pool } from 'pg';
import type { HorarioParqueo } from '@rps/tarifas';
import { POOL } from '../db/db';
import { CONFIG, PARQUEOS, PARQUEOS_INICIALES, type Caja, type Config, type Parqueo } from '../config';

export class ErrorParqueo extends Error {}

export interface CajaRegistrada {
  id: string;
  parqueoId: string;
  activa: boolean;
  origen: 'configuracion' | 'panel';
  creadoEn: string | null;
}

const fila = (x: Record<string, unknown>): Parqueo => ({
  id: String(x.id),
  nombre: String(x.nombre),
  establecimiento: String(x.establecimiento),
  puntoVenta: String(x.punto_venta),
  direccion: String(x.direccion),
  telefono: String(x.telefono ?? ''),
  horario: JSON.parse(String(x.horario)) as HorarioParqueo,
  capacidad: Number(x.capacidad),
  activo: Boolean(x.activo),
});

/** Identificador corto a partir del nombre: "Plaza Mundo Soyapango" → "plazamundosoyapango". */
export function idDesdeNombre(nombre: string): string {
  return (
    nombre
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 24) || 'parqueo'
  );
}

/** Carga los parqueos de la base al registro en memoria; la primera vez guarda los de arranque. */
export async function cargarParqueos(pool: Pool): Promise<void> {
  const r = await pool.query('SELECT * FROM parqueos ORDER BY orden, creado_en');
  if (!r.rows.length) {
    let orden = 0;
    for (const p of Object.values(PARQUEOS_INICIALES)) {
      await pool.query(
        'INSERT INTO parqueos (id, nombre, establecimiento, punto_venta, direccion, telefono, horario, capacidad, activo, orden) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
        [p.id, p.nombre, p.establecimiento, p.puntoVenta, p.direccion, p.telefono, JSON.stringify(p.horario), p.capacidad, p.activo, orden++],
      );
    }
    return cargarParqueos(pool);
  }
  for (const k of Object.keys(PARQUEOS)) delete PARQUEOS[k];
  for (const x of r.rows) PARQUEOS[String(x.id)] = fila(x);
}

@Injectable()
export class ParqueosRepository implements OnModuleInit {
  /** Al arrancar, el registro en memoria toma los parqueos de la base. */
  async onModuleInit() {
    await cargarParqueos(this.pool);
  }

  constructor(
    @Inject(POOL) private readonly pool: Pool,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  async listar(): Promise<Parqueo[]> {
    await cargarParqueos(this.pool);
    return Object.values(PARQUEOS);
  }

  async crear(d: Omit<Parqueo, 'id'> & { id?: string }): Promise<Parqueo> {
    await cargarParqueos(this.pool);
    const id = (d.id?.trim().toLowerCase() || idDesdeNombre(d.nombre)).replace(/[^a-z0-9-]/g, '');
    if (PARQUEOS[id]) throw new ErrorParqueo(`Ya existe un parqueo con el identificador ${id}.`);
    const otro = Object.values(PARQUEOS).find((p) => p.establecimiento === d.establecimiento && p.puntoVenta === d.puntoVenta);
    if (otro) throw new ErrorParqueo(`El establecimiento ${d.establecimiento} y punto de venta ${d.puntoVenta} ya son de ${otro.nombre}.`);
    await this.pool.query(
      'INSERT INTO parqueos (id, nombre, establecimiento, punto_venta, direccion, telefono, horario, capacidad, activo, orden) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [id, d.nombre.trim(), d.establecimiento, d.puntoVenta, d.direccion.trim(), d.telefono.trim(), JSON.stringify(d.horario), d.capacidad, d.activo, Object.keys(PARQUEOS).length],
    );
    await cargarParqueos(this.pool);
    return PARQUEOS[id]!;
  }

  async actualizar(id: string, d: Partial<Omit<Parqueo, 'id'>>): Promise<Parqueo> {
    await cargarParqueos(this.pool);
    const p = PARQUEOS[id];
    if (!p) throw new ErrorParqueo('Parqueo no encontrado.');
    const n = { ...p, ...Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined)) } as Parqueo;
    const otro = Object.values(PARQUEOS).find((x) => x.id !== id && x.establecimiento === n.establecimiento && x.puntoVenta === n.puntoVenta);
    if (otro) throw new ErrorParqueo(`El establecimiento ${n.establecimiento} y punto de venta ${n.puntoVenta} ya son de ${otro.nombre}.`);
    await this.pool.query(
      'UPDATE parqueos SET nombre=$2, establecimiento=$3, punto_venta=$4, direccion=$5, telefono=$6, horario=$7, capacidad=$8, activo=$9 WHERE id=$1',
      [id, n.nombre.trim(), n.establecimiento, n.puntoVenta, n.direccion.trim(), n.telefono.trim(), JSON.stringify(n.horario), n.capacidad, n.activo],
    );
    await cargarParqueos(this.pool);
    return PARQUEOS[id]!;
  }

  // ---------- cajas ----------

  async cajas(): Promise<CajaRegistrada[]> {
    const r = await this.pool.query('SELECT id, parqueo_id, activa, creado_en FROM cajas ORDER BY creado_en');
    return [
      ...this.config.cajas.map((c) => ({ id: c.id, parqueoId: c.parqueoId, activa: true, origen: 'configuracion' as const, creadoEn: null })),
      ...r.rows.map((x) => ({ id: String(x.id), parqueoId: String(x.parqueo_id), activa: Boolean(x.activa), origen: 'panel' as const, creadoEn: new Date(x.creado_en).toISOString() })),
    ];
  }

  /** Crea una caja para un parqueo. La clave se devuelve una sola vez; en la base queda solo su hash. */
  async crearCaja(parqueoId: string): Promise<{ id: string; clave: string }> {
    if (!PARQUEOS[parqueoId]) throw new ErrorParqueo('Parqueo no encontrado.');
    const existentes = new Set((await this.cajas()).map((c) => c.id));
    let n = 1;
    while (existentes.has(`${parqueoId}-${n}`)) n++;
    const id = `${parqueoId}-${n}`;
    const clave = randomBytes(24).toString('base64url');
    const sal = randomBytes(16).toString('hex');
    await this.pool.query('INSERT INTO cajas (id, parqueo_id, sal, hash) VALUES ($1,$2,$3,$4)', [id, parqueoId, sal, scryptSync(clave, sal, 32).toString('hex')]);
    return { id, clave };
  }

  async activarCaja(id: string, activa: boolean): Promise<boolean> {
    const r = await this.pool.query('UPDATE cajas SET activa = $2 WHERE id = $1', [id, activa]);
    return (r.rowCount ?? 0) > 0;
  }

  /** Autentica una caja: primero las de la configuración, luego las creadas en el panel. */
  async autenticar(id: string, clave: string): Promise<Caja | null> {
    const iguales = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);
    const env = this.config.cajas.find((c) => c.id === id);
    if (env) return iguales(Buffer.from(env.clave), Buffer.from(clave)) ? env : null;
    const r = await this.pool.query('SELECT * FROM cajas WHERE id = $1 AND activa = TRUE', [id]);
    const x = r.rows[0];
    if (!x) {
      scryptSync(clave, 'sal-ficticia', 32);
      return null;
    }
    return iguales(Buffer.from(String(x.hash), 'hex'), scryptSync(clave, String(x.sal), 32)) ? { id, parqueoId: String(x.parqueo_id), clave: '' } : null;
  }
}

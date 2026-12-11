import { Inject, Injectable } from '@nestjs/common';
import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Pool } from 'pg';
import { TARIFAS_RPS_2026, type TablaTarifas, type VersionTarifas } from '@rps/tarifas';
import { POOL } from '../db/db';

export const ROLES = ['Administrador', 'Supervisor', 'Cajero', 'Facturación oficina', 'Consulta'] as const;

/** Intentos fallidos antes de bloquear, y minutos de bloqueo. */
export const MAX_INTENTOS = 5;
export const MINUTOS_BLOQUEO = 15;
export type Rol = (typeof ROLES)[number];

export interface Usuario {
  usuario: string;
  nombre: string;
  rol: Rol;
  /** Parqueos donde puede trabajar; null es todos los parqueos. */
  parqueos: string[] | null;
  activo: boolean;
  /** Debe cambiar su contraseña al entrar (usuario nuevo o contraseña restablecida). */
  debeCambiar: boolean;
  bloqueadoHasta: string | null;
  creadoEn: string;
}

/** Usuario con su hash, solo para las cajas (validan sin internet). */
export interface UsuarioConClave extends Usuario {
  sal: string;
  hash: string;
}

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());

export function hashClave(clave: string, sal = randomBytes(16).toString('hex')): { sal: string; hash: string } {
  return { sal, hash: scryptSync(clave, sal, 32).toString('hex') };
}

/** Propone un nombre de usuario: inicial del nombre y primer apellido, sin acentos (Ana López → alopez). */
export function proponerUsuario(nombre: string, existentes: Set<string>): string {
  const partes = nombre
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, '')
    .split(/\s+/)
    .filter(Boolean);
  const base = ((partes[0]?.[0] ?? 'u') + (partes[1] ?? partes[0] ?? '')).slice(0, 12) || 'usuario';
  let u = base;
  for (let i = 2; existentes.has(u); i++) u = `${base}${i}`;
  return u;
}

/** 'todos' o una lista JSON; los usuarios anteriores a esta columna usan su parqueo_id. */
function leerParqueos(valor: string | null, anterior: string | null): string[] | null {
  if (valor === 'todos') return null;
  if (valor) {
    const l = JSON.parse(valor) as string[];
    return l.length ? l : null;
  }
  return anterior ? [anterior] : null;
}

const guardarParqueos = (p: string[] | null) => (p && p.length ? JSON.stringify([...new Set(p)]) : 'todos');

/** ¿Puede este usuario trabajar en el parqueo? */
export const trabajaEn = (u: Pick<Usuario, 'parqueos'>, parqueoId: string) => u.parqueos === null || u.parqueos.includes(parqueoId);

@Injectable()
export class UsuariosRepository {
  constructor(@Inject(POOL) private readonly pool: Pool) {}

  private fila(x: Record<string, unknown>): UsuarioConClave {
    return {
      usuario: String(x.usuario),
      nombre: String(x.nombre),
      rol: x.rol as Rol,
      parqueos: leerParqueos(x.parqueos as string | null, x.parqueo_id as string | null),
      activo: Boolean(x.activo),
      debeCambiar: Boolean(x.debe_cambiar),
      bloqueadoHasta: x.bloqueado_hasta && new Date(x.bloqueado_hasta as string).getTime() > Date.now() ? iso(x.bloqueado_hasta) : null,
      creadoEn: iso(x.creado_en),
      sal: String(x.sal),
      hash: String(x.hash),
    };
  }

  async listarConClave(): Promise<UsuarioConClave[]> {
    const r = await this.pool.query('SELECT * FROM usuarios ORDER BY nombre');
    return r.rows.map((x) => this.fila(x));
  }

  async listar(): Promise<Usuario[]> {
    return (await this.listarConClave()).map(({ sal: _s, hash: _h, ...u }) => u);
  }

  async buscar(usuario: string): Promise<UsuarioConClave | null> {
    const r = await this.pool.query('SELECT * FROM usuarios WHERE usuario = $1', [usuario.trim().toLowerCase()]);
    return r.rows[0] ? this.fila(r.rows[0]) : null;
  }

  /** Verifica usuario y contraseña; un usuario dado de baja no entra. */
  /**
   * Verifica usuario y contraseña. Un usuario dado de baja no entra; tras MAX_INTENTOS fallidos
   * queda bloqueado MINUTOS_BLOQUEO minutos.
   */
  async verificar(usuario: string, clave: string): Promise<{ usuario: Usuario | null; motivo?: 'baja' | 'bloqueado' | 'clave'; bloqueadoHasta?: string }> {
    const u = await this.buscar(usuario);
    const calculado = scryptSync(clave, u?.sal ?? 'sal-ficticia', 32);
    if (!u) return { usuario: null, motivo: 'clave' };
    if (u.bloqueadoHasta) return { usuario: null, motivo: 'bloqueado', bloqueadoHasta: u.bloqueadoHasta };
    const guardado = Buffer.from(u.hash, 'hex');
    if (guardado.length !== calculado.length || !timingSafeEqual(guardado, calculado)) {
      const r = await this.pool.query('UPDATE usuarios SET intentos_fallidos = intentos_fallidos + 1 WHERE usuario = $1 RETURNING intentos_fallidos', [u.usuario]);
      if (Number(r.rows[0]?.intentos_fallidos) >= MAX_INTENTOS) {
        const hasta = new Date(Date.now() + MINUTOS_BLOQUEO * 60_000).toISOString();
        await this.pool.query('UPDATE usuarios SET bloqueado_hasta = $2, intentos_fallidos = 0 WHERE usuario = $1', [u.usuario, hasta]);
        return { usuario: null, motivo: 'bloqueado', bloqueadoHasta: hasta };
      }
      return { usuario: null, motivo: 'clave' };
    }
    if (!u.activo) return { usuario: null, motivo: 'baja' };
    await this.pool.query('UPDATE usuarios SET intentos_fallidos = 0, bloqueado_hasta = NULL WHERE usuario = $1', [u.usuario]);
    const { sal: _s, hash: _h, ...publico } = u;
    return { usuario: publico };
  }

  /** Cambio de contraseña por el propio usuario: valida la actual y quita la obligación de cambiarla. */
  async cambiarClavePropia(usuario: string, actual: string, nueva: string): Promise<{ ok: boolean; motivo?: string }> {
    const v = await this.verificar(usuario, actual);
    if (!v.usuario) return { ok: false, motivo: v.motivo === 'bloqueado' ? 'Usuario bloqueado por intentos fallidos.' : 'La contraseña actual no es correcta.' };
    if (actual === nueva) return { ok: false, motivo: 'La contraseña nueva debe ser distinta de la actual.' };
    const { sal, hash } = hashClave(nueva);
    await this.pool.query('UPDATE usuarios SET sal = $2, hash = $3, debe_cambiar = FALSE, actualizado_en = NOW() WHERE usuario = $1', [v.usuario.usuario, sal, hash]);
    return { ok: true };
  }

  async desbloquear(usuario: string): Promise<void> {
    await this.pool.query('UPDATE usuarios SET intentos_fallidos = 0, bloqueado_hasta = NULL WHERE usuario = $1', [usuario]);
  }

  async crear(d: { usuario?: string; nombre: string; rol: Rol; parqueos: string[] | null; clave: string }): Promise<Usuario> {
    const existentes = new Set((await this.pool.query('SELECT usuario FROM usuarios')).rows.map((x: { usuario: string }) => x.usuario));
    const usuario = d.usuario?.trim().toLowerCase() || proponerUsuario(d.nombre, existentes);
    if (existentes.has(usuario)) throw new Error(`El usuario ${usuario} ya existe`);
    const { sal, hash } = hashClave(d.clave);
    await this.pool.query('INSERT INTO usuarios (usuario, nombre, rol, parqueo_id, parqueos, sal, hash, debe_cambiar) VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE)', [
      usuario,
      d.nombre.trim(),
      d.rol,
      d.parqueos?.[0] ?? null,
      guardarParqueos(d.parqueos),
      sal,
      hash,
    ]);
    const { sal: _s, hash: _h, ...u } = (await this.buscar(usuario))!;
    return u;
  }

  async actualizar(usuario: string, d: { nombre?: string; rol?: Rol; parqueos?: string[] | null; activo?: boolean; clave?: string }): Promise<Usuario | null> {
    const actual = await this.buscar(usuario);
    if (!actual) return null;
    const { sal, hash } = d.clave ? hashClave(d.clave) : actual;
    const parqueos = d.parqueos === undefined ? actual.parqueos : d.parqueos;
    await this.pool.query(
      'UPDATE usuarios SET nombre = $2, rol = $3, parqueo_id = $4, parqueos = $5, activo = $6, sal = $7, hash = $8, debe_cambiar = $9, actualizado_en = NOW() WHERE usuario = $1',
      [actual.usuario, d.nombre?.trim() ?? actual.nombre, d.rol ?? actual.rol, parqueos?.[0] ?? null, guardarParqueos(parqueos), d.activo ?? actual.activo, sal, hash, d.clave ? true : actual.debeCambiar],
    );
    // Restablecer la contraseña o reactivar también quita el bloqueo por intentos.
    if (d.clave || d.activo) await this.desbloquear(actual.usuario);
    const { sal: _s, hash: _h, ...u } = (await this.buscar(actual.usuario))!;
    return u;
  }

  /** Solo para la demo: usuarios con contraseña conocida que no deben pedir cambio. */
  async marcarSinCambio(usuario: string): Promise<void> {
    await this.pool.query('UPDATE usuarios SET debe_cambiar = FALSE WHERE usuario = $1', [usuario]);
  }

  async cuantosAdministradoresActivos(): Promise<number> {
    const r = await this.pool.query("SELECT COUNT(*) AS n FROM usuarios WHERE rol = 'Administrador' AND activo = TRUE");
    return Number(r.rows[0].n);
  }
}

export interface VersionGuardada extends VersionTarifas {
  id: number;
  /** Parqueo al que aplica; null aplica a todos. */
  parqueoId: string | null;
  creadoPor: string;
  creadoEn: string;
}

@Injectable()
export class TarifasRepository {
  constructor(@Inject(POOL) private readonly pool: Pool) {}

  /**
   * Versiones que aplican a un parqueo (las suyas y las generales), de la más reciente a la más antigua.
   * Sin parqueo, todas. Si no hay ninguna, la tabla de la cotización.
   */
  async versiones(parqueoId?: string): Promise<VersionGuardada[]> {
    const r = parqueoId
      ? await this.pool.query('SELECT * FROM tarifas WHERE parqueo_id = $1 OR parqueo_id IS NULL ORDER BY vigente_desde DESC, id DESC', [parqueoId])
      : await this.pool.query('SELECT * FROM tarifas ORDER BY vigente_desde DESC, id DESC');
    if (!r.rows.length) {
      return [{ id: 0, parqueoId: null, desde: '2026-01-01T06:00:00.000Z', tabla: TARIFAS_RPS_2026, creadoPor: 'Sistema', creadoEn: '2026-01-01T06:00:00.000Z' }];
    }
    return r.rows.map((x) => ({
      id: Number(x.id),
      parqueoId: (x.parqueo_id as string | null) ?? null,
      desde: iso(x.vigente_desde),
      tabla: JSON.parse(String(x.tabla)) as TablaTarifas,
      creadoPor: String(x.creado_por),
      creadoEn: iso(x.creado_en),
    }));
  }

  /** Guarda una versión para un parqueo, o para todos con parqueoId null. */
  async guardar(tabla: TablaTarifas, desde: string, por: string, parqueoId: string | null): Promise<VersionGuardada> {
    // La primera vez se guarda también la tabla base (general), para que los boletos anteriores se sigan cobrando con ella.
    if (!(await this.pool.query('SELECT 1 FROM tarifas LIMIT 1')).rows.length) {
      const base = (await this.versiones())[0]!;
      await this.pool.query('INSERT INTO tarifas (vigente_desde, tabla, creado_por, parqueo_id) VALUES ($1, $2, $3, NULL)', [base.desde, JSON.stringify(base.tabla), base.creadoPor]);
    }
    const r = await this.pool.query('INSERT INTO tarifas (vigente_desde, tabla, creado_por, parqueo_id) VALUES ($1, $2, $3, $4) RETURNING id', [desde, JSON.stringify(tabla), por, parqueoId]);
    return (await this.versiones()).find((v) => v.id === Number(r.rows[0].id))!;
  }
}

export interface EntradaBitacora {
  id: string;
  momento: string;
  origen: string;
  parqueoId: string | null;
  usuario: string;
  accion: string;
}

@Injectable()
export class BitacoraRepository {
  constructor(@Inject(POOL) private readonly pool: Pool) {}

  async registrar(e: { origen: string; usuario: string; accion: string; parqueoId?: string | null; momento?: string; id?: string }): Promise<boolean> {
    const id = e.id ?? randomUUID();
    const existe = await this.pool.query('SELECT 1 FROM bitacora WHERE id = $1', [id]);
    if (existe.rows.length) return false;
    await this.pool.query('INSERT INTO bitacora (id, momento, origen, parqueo_id, usuario, accion) VALUES ($1,$2,$3,$4,$5,$6)', [
      id,
      e.momento ?? new Date().toISOString(),
      e.origen,
      e.parqueoId ?? null,
      e.usuario,
      e.accion.slice(0, 500),
    ]);
    return true;
  }

  /** Entradas del rango de fechas locales (inclusive), más recientes primero. */
  async listar(f: { desde: string; hasta: string; parqueo?: string; usuario?: string; limite?: number }): Promise<EntradaBitacora[]> {
    const params: unknown[] = [`${f.desde}T00:00:00-06:00`, `${f.hasta}T23:59:59.999-06:00`];
    let filtro = '';
    if (f.parqueo) {
      params.push(f.parqueo);
      filtro += ` AND parqueo_id = $${params.length}`;
    }
    if (f.usuario) {
      params.push(f.usuario);
      filtro += ` AND usuario = $${params.length}`;
    }
    params.push(f.limite ?? 2000);
    const r = await this.pool.query(`SELECT * FROM bitacora WHERE momento BETWEEN $1 AND $2 ${filtro} ORDER BY momento DESC LIMIT $${params.length}`, params);
    return r.rows.map((x) => ({ id: String(x.id), momento: iso(x.momento), origen: String(x.origen), parqueoId: x.parqueo_id ?? null, usuario: String(x.usuario), accion: String(x.accion) }));
  }
}

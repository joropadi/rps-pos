import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export type RolCaja = 'Cajero' | 'Supervisor' | 'Administrador';

/** Roles que autorizan operaciones sensibles en la caja (anulaciones, cortesías, retiros, cierres con cola...). */
export const ROLES_AUTORIZAN: RolCaja[] = ['Supervisor', 'Administrador'];

export interface UsuarioCaja {
  usuario: string;
  nombre: string;
  rol: RolCaja;
  sal: string;
  hash: string;
  /** Debe cambiar su contraseña antes de operar. */
  debeCambiar?: boolean;
}

/**
 * CAJA_USUARIOS="alopez|Ana López|Cajero|sal|hash;admin|Administrador RPS|Administrador|sal|hash"
 * El hash es scrypt de 32 bytes en hexadecimal (ver scripts/hash-clave.mjs).
 */
export function leerUsuarios(valor: string | undefined): UsuarioCaja[] {
  return (valor ?? '')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [usuario, nombre, rol, sal, hash] = s.split('|');
      if (!usuario || !nombre || !sal || !hash || (rol !== 'Cajero' && rol !== 'Supervisor' && rol !== 'Administrador')) {
        throw new Error(`CAJA_USUARIOS mal formado: ${usuario ?? s}`);
      }
      return { usuario: usuario.toLowerCase(), nombre, rol, sal, hash };
    });
}

export function hashClave(clave: string, sal = randomBytes(16).toString('hex')): { sal: string; hash: string } {
  return { sal, hash: scryptSync(clave, sal, 32).toString('hex') };
}

export function verificarUsuario(usuarios: UsuarioCaja[], usuario: string, clave: string): UsuarioCaja | null {
  const u = usuarios.find((x) => x.usuario === usuario.trim().toLowerCase());
  const calculado = scryptSync(clave, u?.sal ?? 'sal-ficticia', 32);
  if (!u) return null;
  const guardado = Buffer.from(u.hash, 'hex');
  return guardado.length === calculado.length && timingSafeEqual(guardado, calculado) ? u : null;
}

export interface SesionCaja {
  usuario: string;
  exp: number;
}

const firmar = (datos: string, secreto: string) => createHmac('sha256', `sesion|${secreto}`).update(datos).digest('base64url');

export function crearSesion(usuario: string, secreto: string, horas = 12, ahora = Date.now()): string {
  const datos = Buffer.from(JSON.stringify({ usuario, exp: ahora + horas * 3_600_000 } satisfies SesionCaja)).toString('base64url');
  return `${datos}.${firmar(datos, secreto)}`;
}

export function leerSesion(token: string | undefined, secreto: string, ahora = Date.now()): SesionCaja | null {
  if (!token) return null;
  const [datos, f] = token.split('.');
  if (!datos || !f) return null;
  const a = Buffer.from(firmar(datos, secreto));
  const b = Buffer.from(f);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const s = JSON.parse(Buffer.from(datos, 'base64url').toString()) as SesionCaja;
    return s.exp > ahora ? s : null;
  } catch {
    return null;
  }
}

/**
 * Bloqueo por intentos fallidos (en memoria de la caja): tras 5 fallos seguidos el usuario
 * queda bloqueado 15 minutos en esta caja.
 */
export class ControlIntentos {
  private readonly fallos = new Map<string, { n: number; hasta: number }>();

  constructor(
    private readonly maximo = 5,
    private readonly minutos = 15,
    private readonly reloj: () => number = Date.now,
  ) {}

  bloqueadoHasta(clave: string): number | null {
    const f = this.fallos.get(clave.toLowerCase());
    return f && f.hasta > this.reloj() ? f.hasta : null;
  }

  fallo(clave: string): void {
    const k = clave.toLowerCase();
    const f = this.fallos.get(k) ?? { n: 0, hasta: 0 };
    f.n++;
    if (f.n >= this.maximo) {
      f.hasta = this.reloj() + this.minutos * 60_000;
      f.n = 0;
    }
    this.fallos.set(k, f);
  }

  exito(clave: string): void {
    this.fallos.delete(clave.toLowerCase());
  }
}

import { createHmac, scryptSync, timingSafeEqual } from 'node:crypto';

export const COOKIE_SESION = 'rps_sesion';
export const DURACION_SESION_S = 8 * 3600;

export const ROLES_PANEL = ['Administrador', 'Supervisor', 'Facturación oficina', 'Consulta'] as const;
export type RolPanel = (typeof ROLES_PANEL)[number];

export interface DatosSesion {
  usuario: string;
  nombre: string;
  rol: RolPanel;
  parqueoId: string | null;
  /** Debe cambiar su contraseña inicial antes de usar el panel. */
  debeCambiar?: boolean;
}

export interface Sesion extends DatosSesion {
  /** Expiración en segundos desde 1970. */
  exp: number;
}

const b64 = (s: string) => Buffer.from(s).toString('base64url');
const firma = (datos: string, secreto: string) => createHmac('sha256', secreto).update(datos).digest('base64url');

function exigirSecreto(secreto: string | undefined): string {
  if (!secreto || secreto.length < 32) throw new Error('SESION_SECRETO debe tener al menos 32 caracteres');
  return secreto;
}

export function crearToken(quien: string | DatosSesion, secreto: string | undefined, ahoraS = Math.floor(Date.now() / 1000)): string {
  const d: DatosSesion = typeof quien === 'string' ? { usuario: quien, nombre: quien, rol: 'Administrador', parqueoId: null } : quien;
  const datos = b64(JSON.stringify({ ...d, exp: ahoraS + DURACION_SESION_S } satisfies Sesion));
  return `${datos}.${firma(datos, exigirSecreto(secreto))}`;
}

export function verificarToken(token: string | undefined, secreto: string | undefined, ahoraS = Math.floor(Date.now() / 1000)): Sesion | null {
  if (!token) return null;
  const [datos, f] = token.split('.');
  if (!datos || !f) return null;
  const esperada = Buffer.from(firma(datos, exigirSecreto(secreto)));
  const recibida = Buffer.from(f);
  if (esperada.length !== recibida.length || !timingSafeEqual(esperada, recibida)) return null;
  try {
    const s = JSON.parse(Buffer.from(datos, 'base64url').toString()) as Sesion;
    if (typeof s.usuario !== 'string' || !(s.exp > ahoraS) || !ROLES_PANEL.includes(s.rol)) return null;
    return { ...s, nombre: s.nombre || s.usuario, parqueoId: s.parqueoId ?? null };
  } catch {
    return null;
  }
}

/** PANEL_USUARIOS="admin:sal:hash;gerencia:sal:hash" con hash scrypt de 32 bytes en hexadecimal. */
export function verificarCredenciales(usuario: string, clave: string, config: string | undefined): boolean {
  for (const entrada of (config ?? '').split(';')) {
    const [u, sal, hash] = entrada.trim().split(':');
    if (!u || !sal || !hash || u !== usuario) continue;
    const calculado = scryptSync(clave, sal, 32);
    const guardado = Buffer.from(hash, 'hex');
    return guardado.length === calculado.length && timingSafeEqual(calculado, guardado);
  }
  // Compara contra un hash ficticio para no revelar por tiempo si el usuario existe.
  scryptSync(clave, 'sal-ficticia', 32);
  return false;
}

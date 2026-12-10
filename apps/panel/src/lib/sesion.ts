import { createHmac, scryptSync, timingSafeEqual } from 'node:crypto';

export const COOKIE_SESION = 'rps_sesion';
export const DURACION_SESION_S = 8 * 3600;

export interface Sesion {
  usuario: string;
  /** Expiración en segundos desde 1970. */
  exp: number;
}

const b64 = (s: string) => Buffer.from(s).toString('base64url');
const firma = (datos: string, secreto: string) => createHmac('sha256', secreto).update(datos).digest('base64url');

function exigirSecreto(secreto: string | undefined): string {
  if (!secreto || secreto.length < 32) throw new Error('SESION_SECRETO debe tener al menos 32 caracteres');
  return secreto;
}

export function crearToken(usuario: string, secreto: string | undefined, ahoraS = Math.floor(Date.now() / 1000)): string {
  const datos = b64(JSON.stringify({ usuario, exp: ahoraS + DURACION_SESION_S } satisfies Sesion));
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
    return typeof s.usuario === 'string' && s.exp > ahoraS ? s : null;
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

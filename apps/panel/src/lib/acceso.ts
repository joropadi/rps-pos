import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { COOKIE_SESION, verificarToken, type RolPanel, type Sesion } from './sesion';

/** Secciones del panel y qué roles las ven (igual que la demo aprobada). */
export const SECCIONES = {
  factura: ['Administrador', 'Facturación oficina'],
  documentos: ['Administrador', 'Facturación oficina'],
  clientes: ['Administrador', 'Facturación oficina'],
  ventas: ['Administrador', 'Consulta'],
  ocupacion: ['Administrador', 'Consulta'],
  cierres: ['Administrador', 'Consulta'],
  contingencia: ['Administrador', 'Consulta'],
  fugas: ['Administrador', 'Consulta'],
  libro: ['Administrador', 'Consulta', 'Facturación oficina'],
  tarifas: ['Administrador'],
  usuarios: ['Administrador'],
  parqueos: ['Administrador'],
  bitacora: ['Administrador'],
  salud: ['Administrador'],
} as const satisfies Record<string, readonly RolPanel[]>;
export type Seccion = keyof typeof SECCIONES;

export const puedeVer = (rol: RolPanel, s: Seccion) => (SECCIONES[s] as readonly RolPanel[]).includes(rol);

/** Primera pantalla de cada rol. */
export const inicioDe = (rol: RolPanel): Seccion => (rol === 'Facturación oficina' ? 'factura' : 'ventas');

export async function obtenerSesion(): Promise<Sesion | null> {
  return verificarToken((await cookies()).get(COOKIE_SESION)?.value, process.env.SESION_SECRETO);
}

/** Exige sesión y permiso para la sección; si no, redirige al login o a la pantalla de inicio del rol. */
export async function exigir(s: Seccion): Promise<Sesion> {
  const sesion = await obtenerSesion();
  if (!sesion) redirect('/login');
  if (!puedeVer(sesion.rol, s)) redirect(`/${inicioDe(sesion.rol)}`);
  return sesion;
}

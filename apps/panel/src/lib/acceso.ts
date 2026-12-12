import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { COOKIE_SESION, verificarToken, type RolPanel, type Sesion } from './sesion';

/** Secciones del panel y qué roles las ven (igual que la demo aprobada). */
export const SECCIONES = {
  factura: ['Administrador', 'Facturación oficina'],
  documentos: ['Administrador', 'Facturación oficina'],
  clientes: ['Administrador', 'Facturación oficina'],
  abonos: ['Administrador', 'Facturación oficina'],
  cobros: ['Administrador', 'Facturación oficina'],
  'cierre-diario': ['Administrador', 'Supervisor'],
  cierres: ['Administrador', 'Supervisor', 'Consulta'],
  alertas: ['Administrador', 'Supervisor'],
  ventas: ['Administrador', 'Supervisor', 'Consulta'],
  ocupacion: ['Administrador', 'Supervisor', 'Consulta'],
  contingencia: ['Administrador', 'Supervisor', 'Consulta'],
  fugas: ['Administrador', 'Supervisor', 'Consulta'],
  libro: ['Administrador', 'Consulta', 'Facturación oficina'],
  mensual: ['Administrador', 'Facturación oficina'],
  control: ['Administrador', 'Supervisor', 'Consulta'],
  /** Módulo adicional (de pago): los parqueos sin licencia se muestran bloqueados. */
  indicadores: ['Administrador', 'Supervisor', 'Consulta'],
  tendencias: ['Administrador', 'Supervisor', 'Consulta'],
  tarifas: ['Administrador'],
  reglas: ['Administrador'],
  usuarios: ['Administrador'],
  parqueos: ['Administrador'],
  camaras: ['Administrador'],
  bitacora: ['Administrador', 'Supervisor'],
  salud: ['Administrador', 'Supervisor'],
  cuenta: ['Administrador', 'Supervisor', 'Facturación oficina', 'Consulta'],
} as const satisfies Record<string, readonly RolPanel[]>;
export type Seccion = keyof typeof SECCIONES;

export const puedeVer = (rol: RolPanel, s: Seccion) => (SECCIONES[s] as readonly RolPanel[]).includes(rol);

/** Primera pantalla de cada rol. */
export const inicioDe = (rol: RolPanel): Seccion => (rol === 'Facturación oficina' ? 'factura' : rol === 'Supervisor' ? 'cierre-diario' : 'ventas');

export async function obtenerSesion(): Promise<Sesion | null> {
  return verificarToken((await cookies()).get(COOKIE_SESION)?.value, process.env.SESION_SECRETO);
}

/** Exige sesión y permiso para la sección; si no, redirige al login o a la pantalla de inicio del rol. */
export async function exigir(s: Seccion): Promise<Sesion> {
  const sesion = await obtenerSesion();
  if (!sesion) redirect('/login');
  // Con la contraseña inicial solo se entra a Mi cuenta para cambiarla.
  if (sesion.debeCambiar && s !== 'cuenta') redirect('/cuenta');
  if (!puedeVer(sesion.rol, s)) redirect(`/${inicioDe(sesion.rol)}`);
  return sesion;
}

'use server';

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { inicioDe } from '@/lib/acceso';
import { ErrorCentral, llamar } from '@/lib/central';
import { COOKIE_SESION, DURACION_SESION_S, ROLES_PANEL, crearToken, verificarCredenciales, type DatosSesion, type RolPanel } from '@/lib/sesion';

/**
 * Valida usuario y contraseña contra la central (usuarios administrados en el panel).
 * PANEL_USUARIOS queda como acceso de respaldo de administración (por ejemplo, para el primer ingreso).
 */
export async function iniciarSesion(_previo: { error?: string } | undefined, datos: FormData): Promise<{ error?: string }> {
  const usuario = String(datos.get('usuario') ?? '').trim().toLowerCase();
  const clave = String(datos.get('clave') ?? '');
  if (!usuario || !clave) return { error: 'Ingrese usuario y contraseña.' };
  let sesion: DatosSesion | null = null;
  try {
    const u = await llamar<{ usuario: string; nombre: string; rol: string; parqueos: string[] | null }>('/auth/login', { metodo: 'POST', cuerpo: { usuario, clave }, usuario });
    if (u.rol === 'Cajero') return { error: 'Los cajeros entran por la caja de su parqueo, no por el panel.' };
    if (!ROLES_PANEL.includes(u.rol as RolPanel)) return { error: 'Su rol no tiene acceso al panel.' };
    sesion = { usuario: u.usuario, nombre: u.nombre, rol: u.rol as RolPanel, parqueoId: u.parqueos?.length === 1 ? u.parqueos[0]! : null };
  } catch (e) {
    const respaldo = verificarCredenciales(usuario, clave, process.env.PANEL_USUARIOS);
    if (respaldo) sesion = { usuario, nombre: usuario, rol: 'Administrador', parqueoId: null };
    else if (e instanceof ErrorCentral && e.status === 401) return { error: e.message };
    else if (e instanceof ErrorCentral) return { error: e.message };
    else return { error: 'No se pudo validar el usuario.' };
  }
  (await cookies()).set(COOKIE_SESION, crearToken(sesion, process.env.SESION_SECRETO), {
    httpOnly: true,
    // Detrás del balanceador de AWS la conexión del usuario es HTTPS.
    secure: (await headers()).get('x-forwarded-proto') === 'https' || process.env.COOKIE_SEGURA === 'true',
    sameSite: 'lax',
    path: '/',
    maxAge: DURACION_SESION_S,
  });
  redirect(`/${inicioDe(sesion.rol)}`);
}

export async function cerrarSesion(): Promise<void> {
  await llamar('/bitacora', { metodo: 'POST', cuerpo: { accion: 'Cierre de sesión en el panel' } }).catch(() => undefined);
  (await cookies()).delete(COOKIE_SESION);
  redirect('/login');
}

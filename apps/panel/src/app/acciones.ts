'use server';

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { COOKIE_SESION, DURACION_SESION_S, crearToken, verificarCredenciales } from '@/lib/sesion';

export async function iniciarSesion(_previo: { error?: string } | undefined, datos: FormData): Promise<{ error?: string }> {
  const usuario = String(datos.get('usuario') ?? '').trim().toLowerCase();
  const clave = String(datos.get('clave') ?? '');
  if (!usuario || !clave) return { error: 'Ingrese usuario y contraseña.' };
  if (!verificarCredenciales(usuario, clave, process.env.PANEL_USUARIOS)) return { error: 'Usuario o contraseña incorrectos.' };
  (await cookies()).set(COOKIE_SESION, crearToken(usuario, process.env.SESION_SECRETO), {
    httpOnly: true,
    // Detrás del balanceador de AWS la conexión del usuario es HTTPS.
    secure: (await headers()).get('x-forwarded-proto') === 'https' || process.env.COOKIE_SEGURA === 'true',
    sameSite: 'lax',
    path: '/',
    maxAge: DURACION_SESION_S,
  });
  redirect('/ventas');
}

export async function cerrarSesion(): Promise<void> {
  (await cookies()).delete(COOKIE_SESION);
  redirect('/login');
}

import { redirect } from 'next/navigation';
import { inicioDe, obtenerSesion } from '@/lib/acceso';

export default async function Inicio() {
  const s = await obtenerSesion();
  redirect(s ? `/${inicioDe(s.rol)}` : '/login');
}

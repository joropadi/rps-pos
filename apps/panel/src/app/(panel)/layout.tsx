import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { COOKIE_SESION, verificarToken } from '@/lib/sesion';
import { cerrarSesion } from '../acciones';

export const dynamic = 'force-dynamic';

export default async function LayoutPanel({ children }: { children: ReactNode }) {
  const sesion = verificarToken((await cookies()).get(COOKIE_SESION)?.value, process.env.SESION_SECRETO);
  if (!sesion) redirect('/login');
  return (
    <>
      <header className="top">
        <img src="/logo.png" alt="Republic Parking System de Centro América" width={68} height={46} />
        <nav>
          <a href="/ventas">Ventas</a>
          <a href="/salud">Estado del sistema</a>
        </nav>
        <span>{sesion.usuario}</span>
        <form action={cerrarSesion}>
          <button>Salir</button>
        </form>
      </header>
      <main>{children}</main>
    </>
  );
}

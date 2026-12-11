import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { Suspense, type ReactNode } from 'react';
import { COOKIE_SESION, verificarToken } from '@/lib/sesion';
import { cerrarSesion } from '../acciones';
import { BotonTema, Menu } from '../componentes';

export const dynamic = 'force-dynamic';

export default async function LayoutPanel({ children }: { children: ReactNode }) {
  const sesion = verificarToken((await cookies()).get(COOKIE_SESION)?.value, process.env.SESION_SECRETO);
  if (!sesion) redirect('/login');
  return (
    <>
      <header className="top">
        <div className="brand">
          <img className="rlogo" src="/logo.png" alt="Republic Parking System de Centro América" width={77} height={52} />
        </div>
        <div className="who">
          <span className="av">{sesion.usuario.slice(0, 2).toUpperCase()}</span>
          <span>
            <b>{sesion.usuario}</b>
            <small>Panel de reportes</small>
          </span>
        </div>
        <BotonTema />
        <form action={cerrarSesion}>
          <button className="sw" type="submit">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10" />
            </svg>
            Salir
          </button>
        </form>
      </header>
      <div className="app">
        <Suspense fallback={<nav />}>
          <Menu />
        </Suspense>
        <main>{children}</main>
      </div>
    </>
  );
}

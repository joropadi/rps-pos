import { redirect } from 'next/navigation';
import { Suspense, type ReactNode } from 'react';
import { obtenerSesion, puedeVer, SECCIONES, type Seccion } from '@/lib/acceso';
import { cerrarSesion } from '../acciones';
import { BotonTema, Menu } from '../componentes';

export const dynamic = 'force-dynamic';

export default async function LayoutPanel({ children }: { children: ReactNode }) {
  const sesion = await obtenerSesion();
  if (!sesion) redirect('/login');
  const permitidas = (Object.keys(SECCIONES) as Seccion[]).filter((s) => puedeVer(sesion.rol, s));
  return (
    <>
      <header className="top">
        <div className="brand">
          <img className="rlogo" src="/logo.png" alt="Republic Parking System de Centro América" width={77} height={52} />
        </div>
        <div className="who">
          <span className="av">{sesion.nombre.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()}</span>
          <span>
            <b>{sesion.nombre}</b>
            <small>{sesion.rol}</small>
          </span>
        </div>
        <BotonTema />
        <a className="sw" href="/cuenta" style={{ textDecoration: 'none' }}>Mi contraseña</a>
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
          <Menu permitidas={permitidas} />
        </Suspense>
        <main>{children}</main>
      </div>
    </>
  );
}

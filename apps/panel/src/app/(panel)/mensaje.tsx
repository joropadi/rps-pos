'use client';

import type { Resultado } from './acciones-admin';

/** Muestra el resultado de una acción: verde si salió bien, rojo con el motivo si no. */
export function Mensaje({ r }: { r: Resultado<unknown> | null | undefined }) {
  if (!r) return null;
  if (!r.ok) return <div className="alert bad" role="alert">{r.error}</div>;
  return r.mensaje ? <div className="alert ok" role="status">{r.mensaje}</div> : null;
}

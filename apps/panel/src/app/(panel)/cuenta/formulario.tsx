'use client';

import { useActionState } from 'react';
import { cambiarClave } from '../../acciones';

export function FormularioClave({ obligatorio }: { obligatorio: boolean }) {
  const [estado, accion, enviando] = useActionState(cambiarClave, undefined);
  return (
    <form className="card" action={accion} style={{ maxWidth: 460 }}>
      {obligatorio && <div className="alert" style={{ marginTop: 0 }}>Es su primer ingreso o un administrador restableció su contraseña. Elija una contraseña personal para continuar.</div>}
      <label className="fld">Contraseña actual<input name="actual" type="password" autoComplete="current-password" required /></label>
      <label className="fld">Contraseña nueva<input name="nueva" type="password" autoComplete="new-password" required minLength={8} /></label>
      <label className="fld">Repita la contraseña nueva<input name="confirmar" type="password" autoComplete="new-password" required minLength={8} /></label>
      <p className="hint" style={{ color: 'var(--mut)', fontSize: 13 }}>Al menos 8 caracteres, con letras y números. Es la misma contraseña para el panel y para las cajas. Tras 5 intentos fallidos el usuario se bloquea 15 minutos.</p>
      {estado?.error && <div className="alert bad" role="alert">{estado.error}</div>}
      {estado?.ok && <div className="alert ok" role="status">Contraseña actualizada.</div>}
      <button className="btn pri" disabled={enviando}>{enviando ? 'Guardando…' : 'Guardar contraseña'}</button>
    </form>
  );
}

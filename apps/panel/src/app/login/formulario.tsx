'use client';

import { useActionState } from 'react';
import { iniciarSesion } from '../acciones';

export function FormularioLogin() {
  const [estado, accion, enviando] = useActionState(iniciarSesion, undefined);
  return (
    <form action={accion}>
      <img src="/logo.png" alt="Republic Parking System de Centro América" width={94} height={64} />
      <div>
        <h1>Panel de reportes</h1>
        <p className="sub" style={{ margin: 0 }}>Ingrese con su usuario</p>
      </div>
      <label>
        Usuario
        <input name="usuario" autoComplete="username" autoCapitalize="none" required />
      </label>
      <label>
        Contraseña
        <input name="clave" type="password" autoComplete="current-password" required />
      </label>
      {estado?.error && (
        <p role="alert" style={{ color: 'var(--bad)', margin: 0 }}>
          {estado.error}
        </p>
      )}
      <button className="btn" disabled={enviando}>
        {enviando ? 'Entrando…' : 'Entrar'}
      </button>
    </form>
  );
}

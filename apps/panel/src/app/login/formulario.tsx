'use client';

import { useActionState, useState } from 'react';
import { iniciarSesion } from '../acciones';

export function FormularioLogin() {
  const [estado, accion, enviando] = useActionState(iniciarSesion, undefined);
  const [ver, setVer] = useState(false);
  return (
    <form className="lg-box" action={accion}>
      <h1>Iniciar sesión</h1>
      <p className="sub">Ingrese su usuario y contraseña</p>
      <label className="fld">
        Usuario
        <input name="usuario" autoComplete="username" autoCapitalize="none" spellCheck={false} required />
      </label>
      <label className="fld">
        Contraseña
        <span className="pw">
          <input name="clave" type={ver ? 'text' : 'password'} autoComplete="current-password" required />
          <button type="button" onClick={() => setVer(!ver)}>{ver ? 'Ocultar' : 'Mostrar'}</button>
        </span>
      </label>
      <div className="lg-err" role="alert">{estado?.error ?? ''}</div>
      <button className="btn pri lg" disabled={enviando}>{enviando ? 'Entrando…' : 'Entrar'}</button>
    </form>
  );
}

'use client';

import { useActionState, useRef, useState } from 'react';
import { iniciarSesion } from '../acciones';

export function FormularioLogin({ demo, clave }: { demo: { usuario: string; rol: string }[] | null; clave: string }) {
  const [estado, accion, enviando] = useActionState(iniciarSesion, undefined);
  const [ver, setVer] = useState(false);
  const usuario = useRef<HTMLInputElement>(null);
  const pass = useRef<HTMLInputElement>(null);
  return (
    <form className="lg-box" action={accion}>
      <h1>Iniciar sesión</h1>
      <p className="sub">Ingrese su usuario y contraseña</p>
      <label className="fld">
        Usuario
        <input ref={usuario} name="usuario" autoComplete="username" autoCapitalize="none" spellCheck={false} required />
      </label>
      <label className="fld">
        Contraseña
        <span className="pw">
          <input ref={pass} name="clave" type={ver ? 'text' : 'password'} autoComplete="current-password" required />
          <button type="button" onClick={() => setVer(!ver)}>{ver ? 'Ocultar' : 'Mostrar'}</button>
        </span>
      </label>
      <div className="lg-err" role="alert">{estado?.error ?? ''}</div>
      <button className="btn pri lg" disabled={enviando}>{enviando ? 'Entrando…' : 'Entrar'}</button>
      {demo && demo.length > 0 && (
        <div className="demo-users">
          <p>Usuarios de la demo{clave ? <> · contraseña <b>{clave}</b> para todos</> : null}. Los cajeros entran por la caja.</p>
          <div id="lgl">
            {demo.map((u) => (
              <button key={u.usuario} type="button" onClick={() => { if (usuario.current) usuario.current.value = u.usuario; pass.current?.focus(); }}>
                {u.usuario}<small>{u.rol}</small>
              </button>
            ))}
          </div>
        </div>
      )}
    </form>
  );
}

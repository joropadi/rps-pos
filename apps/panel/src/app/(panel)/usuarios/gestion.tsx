'use client';

import { useState, useTransition } from 'react';
import type { Rol, Usuario } from '@/lib/admin';
import { cambiarUsuario, crearUsuario, type Resultado } from '../acciones-admin';
import { Mensaje } from '../mensaje';

type P = { id: string; nombre: string; activo: boolean };

export function GestionUsuarios({ usuarios, parqueos, roles, yo }: { usuarios: Usuario[]; parqueos: P[]; roles: Rol[]; yo: string }) {
  const [r, setR] = useState<Resultado<unknown> | null>(null);
  const [pend, iniciar] = useTransition();
  const [editando, setEditando] = useState<string | null>(null);
  const [nuevo, setNuevo] = useState({ nombre: '', usuario: '', rol: 'Cajero' as Rol, parqueoId: parqueos[0]?.id ?? '', clave: '' });
  const nombreParqueo = (id: string | null) => (id ? (parqueos.find((p) => p.id === id)?.nombre ?? id) : 'Todos');
  const hacer = (fn: () => Promise<Resultado<unknown>>, despues?: () => void) =>
    iniciar(async () => {
      const x = await fn();
      setR(x);
      if (x.ok) despues?.();
    });
  const necesitaParqueo = (rol: Rol) => rol === 'Cajero';
  const filtrados = [...usuarios].sort((a, b) => Number(b.activo) - Number(a.activo) || a.nombre.localeCompare(b.nombre, 'es'));

  return (
    <div className="card scroll">
      <Mensaje r={r} />
      <table>
        <thead>
          <tr><th>Nombre</th><th>Usuario</th><th>Rol</th><th>Parqueo</th><th>Estado</th><th></th></tr>
        </thead>
        <tbody>
          {filtrados.map((u) =>
            editando === u.usuario ? (
              <FilaEdicion key={u.usuario} u={u} roles={roles} parqueos={parqueos} pend={pend} cancelar={() => setEditando(null)}
                guardar={(d) => hacer(() => cambiarUsuario(u.usuario, d), () => setEditando(null))} />
            ) : (
              <tr key={u.usuario} style={u.activo ? undefined : { opacity: 0.6 }}>
                <td>{u.nombre}</td>
                <td style={{ fontFamily: "'Overpass Mono',monospace" }}>{u.usuario}</td>
                <td>{u.rol}</td>
                <td>{nombreParqueo(u.parqueoId)}</td>
                <td>{u.activo ? <span className="tag ok">Activo</span> : <span className="tag bad">Inactivo</span>}</td>
                <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                  <button className="btn" style={{ minHeight: 36, padding: '4px 10px' }} disabled={pend} onClick={() => setEditando(u.usuario)}>Editar</button>{' '}
                  <button
                    className="btn"
                    style={{ minHeight: 36, padding: '4px 10px' }}
                    disabled={pend || u.usuario === yo}
                    title={u.usuario === yo ? 'No puede darse de baja a sí mismo' : undefined}
                    onClick={() => hacer(() => cambiarUsuario(u.usuario, { activo: !u.activo }))}
                  >
                    {u.activo ? 'Dar de baja' : 'Reactivar'}
                  </button>
                </td>
              </tr>
            ),
          )}
        </tbody>
      </table>

      <h3 style={{ margin: '22px 0 8px', fontSize: 15 }}>Agregar usuario</h3>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          hacer(
            () => crearUsuario({ ...nuevo, usuario: nuevo.usuario || undefined, parqueoId: necesitaParqueo(nuevo.rol) ? nuevo.parqueoId : nuevo.parqueoId || null }),
            () => setNuevo({ ...nuevo, nombre: '', usuario: '', clave: '' }),
          );
        }}
      >
        <label className="fld">Nombre completo<input required minLength={3} value={nuevo.nombre} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })} /></label>
        <label className="fld">Usuario<input placeholder="automático" value={nuevo.usuario} onChange={(e) => setNuevo({ ...nuevo, usuario: e.target.value.toLowerCase() })} style={{ width: 140 }} /></label>
        <label className="fld">Rol
          <select value={nuevo.rol} onChange={(e) => setNuevo({ ...nuevo, rol: e.target.value as Rol })}>
            {roles.map((x) => <option key={x}>{x}</option>)}
          </select>
        </label>
        <label className="fld">Parqueo
          <select value={nuevo.parqueoId} onChange={(e) => setNuevo({ ...nuevo, parqueoId: e.target.value })}>
            {!necesitaParqueo(nuevo.rol) && <option value="">Todos</option>}
            {parqueos.filter((p) => p.activo).map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
          </select>
        </label>
        <label className="fld">Contraseña inicial<input required minLength={4} type="password" autoComplete="new-password" value={nuevo.clave} onChange={(e) => setNuevo({ ...nuevo, clave: e.target.value })} style={{ width: 150 }} /></label>
        <button className="btn pri" disabled={pend}>Agregar usuario</button>
      </form>
      <p style={{ fontSize: 13, color: 'var(--mut)', margin: 0 }}>
        Si deja el usuario vacío se forma con la inicial del nombre y el apellido (Ana López → alopez). Los cambios llegan a las cajas en unos dos minutos; una baja impide entrar en la caja y en el panel.
      </p>
    </div>
  );
}

function FilaEdicion({ u, roles, parqueos, pend, cancelar, guardar }: {
  u: Usuario; roles: Rol[]; parqueos: P[]; pend: boolean; cancelar: () => void;
  guardar: (d: { nombre: string; rol: Rol; parqueoId: string | null; clave?: string }) => void;
}) {
  const [d, setD] = useState({ nombre: u.nombre, rol: u.rol, parqueoId: u.parqueoId ?? '', clave: '' });
  return (
    <tr>
      <td><input value={d.nombre} onChange={(e) => setD({ ...d, nombre: e.target.value })} style={{ minHeight: 36 }} /></td>
      <td style={{ fontFamily: "'Overpass Mono',monospace" }}>{u.usuario}</td>
      <td>
        <select value={d.rol} onChange={(e) => setD({ ...d, rol: e.target.value as Rol })} style={{ minHeight: 36 }}>
          {roles.map((x) => <option key={x}>{x}</option>)}
        </select>
      </td>
      <td>
        <select value={d.parqueoId} onChange={(e) => setD({ ...d, parqueoId: e.target.value })} style={{ minHeight: 36 }}>
          {d.rol !== 'Cajero' && <option value="">Todos</option>}
          {parqueos.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
        </select>
      </td>
      <td><input type="password" placeholder="Nueva contraseña (opcional)" autoComplete="new-password" value={d.clave} onChange={(e) => setD({ ...d, clave: e.target.value })} style={{ minHeight: 36, width: 190 }} /></td>
      <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
        <button className="btn pri" style={{ minHeight: 36, padding: '4px 10px' }} disabled={pend}
          onClick={() => guardar({ nombre: d.nombre, rol: d.rol, parqueoId: d.parqueoId || null, clave: d.clave || undefined })}>Guardar</button>{' '}
        <button className="btn" style={{ minHeight: 36, padding: '4px 10px' }} onClick={cancelar}>Cancelar</button>
      </td>
    </tr>
  );
}

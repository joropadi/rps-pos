'use client';

import { useState, useTransition } from 'react';
import type { Rol, Usuario } from '@/lib/admin';
import { cambiarUsuario, crearUsuario, type Resultado } from '../acciones-admin';
import { Mensaje } from '../mensaje';

type P = { id: string; nombre: string; activo: boolean };
const chico = { minHeight: 36, padding: '4px 10px' };

/** Parqueos donde trabaja el usuario: todos, o los que se marquen. */
function SelectorParqueos({ valor, parqueos, cambiar, compacto }: { valor: string[] | null; parqueos: P[]; cambiar: (v: string[] | null) => void; compacto?: boolean }) {
  const todos = valor === null;
  const marcados = valor ?? [];
  return (
    <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'flex', flexDirection: compacto ? 'column' : 'row', flexWrap: 'wrap', gap: compacto ? 2 : 12 }}>
      {!compacto && <legend style={{ fontSize: 13, color: 'var(--mut)', marginBottom: 4 }}>Parqueos donde trabaja</legend>}
      <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14 }}>
        <input type="checkbox" checked={todos} onChange={(e) => cambiar(e.target.checked ? null : [])} style={{ width: 18, height: 18 }} />
        <b>Todos los parqueos</b>
      </label>
      {parqueos.map((p) => (
        <label key={p.id} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14, opacity: todos ? 0.5 : 1 }}>
          <input
            type="checkbox"
            disabled={todos}
            checked={todos || marcados.includes(p.id)}
            onChange={(e) => cambiar(e.target.checked ? [...marcados, p.id] : marcados.filter((x) => x !== p.id))}
            style={{ width: 18, height: 18 }}
          />
          {p.nombre}{!p.activo && ' (inactivo)'}
        </label>
      ))}
    </fieldset>
  );
}

export function GestionUsuarios({ usuarios, parqueos, roles, yo }: { usuarios: Usuario[]; parqueos: P[]; roles: Rol[]; yo: string }) {
  const [r, setR] = useState<Resultado<unknown> | null>(null);
  const [pend, iniciar] = useTransition();
  const [editando, setEditando] = useState<string | null>(null);
  const inicial = { nombre: '', usuario: '', rol: 'Cajero' as Rol, parqueos: parqueos.filter((p) => p.activo).slice(0, 1).map((p) => p.id) as string[] | null, clave: '' };
  const [nuevo, setNuevo] = useState(inicial);
  const nombres = (l: string[] | null) => (l === null ? 'Todos' : l.map((id) => parqueos.find((p) => p.id === id)?.nombre ?? id).join(', '));
  const hacer = (fn: () => Promise<Resultado<unknown>>, despues?: () => void) =>
    iniciar(async () => {
      const x = await fn();
      setR(x);
      if (x.ok) despues?.();
    });
  const lista = [...usuarios].sort((a, b) => Number(b.activo) - Number(a.activo) || a.nombre.localeCompare(b.nombre, 'es'));

  return (
    <div className="card scroll">
      <Mensaje r={r} />
      <table>
        <thead>
          <tr><th>Nombre</th><th>Usuario</th><th>Rol</th><th>Parqueos</th><th>Estado</th><th></th></tr>
        </thead>
        <tbody>
          {lista.map((u) =>
            editando === u.usuario ? (
              <FilaEdicion key={u.usuario} u={u} roles={roles} parqueos={parqueos} pend={pend} cancelar={() => setEditando(null)}
                guardar={(d) => hacer(() => cambiarUsuario(u.usuario, d), () => setEditando(null))} />
            ) : (
              <tr key={u.usuario} style={u.activo ? undefined : { opacity: 0.6 }}>
                <td>{u.nombre}</td>
                <td style={{ fontFamily: "'Overpass Mono',monospace" }}>{u.usuario}</td>
                <td>{u.rol}</td>
                <td>{nombres(u.parqueos)}{u.rol === 'Cajero' && (u.parqueos === null || u.parqueos.length > 1) ? <> <span className="tag ok">Varias cajas</span></> : null}</td>
                <td>
                  {u.activo ? <span className="tag ok">Activo</span> : <span className="tag bad">Inactivo</span>}
                  {u.bloqueadoHasta && new Date(u.bloqueadoHasta).getTime() > Date.now() && <> <span className="tag bad" title={`Hasta ${new Date(u.bloqueadoHasta).toLocaleTimeString('es-SV', { timeZone: 'America/El_Salvador', hour: '2-digit', minute: '2-digit' })}`}>Bloqueado</span></>}
                  {u.debeCambiar && <> <span className="tag warn">Debe cambiar contraseña</span></>}
                </td>
                <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                  <button className="btn" style={chico} disabled={pend} onClick={() => setEditando(u.usuario)}>Editar</button>{' '}
                  {u.bloqueadoHasta && new Date(u.bloqueadoHasta).getTime() > Date.now() && <><button className="btn" style={chico} disabled={pend} onClick={() => hacer(() => cambiarUsuario(u.usuario, { desbloquear: true }))}>Desbloquear</button>{' '}</>}
                  <button className="btn" style={chico} disabled={pend || u.usuario === yo} title={u.usuario === yo ? 'No puede darse de baja a sí mismo' : undefined}
                    onClick={() => hacer(() => cambiarUsuario(u.usuario, { activo: !u.activo }))}>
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
        onSubmit={(e) => {
          e.preventDefault();
          hacer(() => crearUsuario({ ...nuevo, usuario: nuevo.usuario || undefined }), () => setNuevo({ ...inicial, rol: nuevo.rol }));
        }}
      >
        <div className="row">
          <label className="fld">Nombre completo<input required minLength={3} value={nuevo.nombre} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })} /></label>
          <label className="fld">Usuario<input placeholder="automático" value={nuevo.usuario} onChange={(e) => setNuevo({ ...nuevo, usuario: e.target.value.toLowerCase() })} style={{ width: 140 }} /></label>
          <label className="fld">Rol
            <select value={nuevo.rol} onChange={(e) => { const rol = e.target.value as Rol; setNuevo({ ...nuevo, rol, parqueos: rol === 'Cajero' ? nuevo.parqueos : null }); }}>
              {roles.map((x) => <option key={x}>{x}</option>)}
            </select>
          </label>
          <label className="fld">Contraseña inicial<input required minLength={4} type="password" autoComplete="new-password" value={nuevo.clave} onChange={(e) => setNuevo({ ...nuevo, clave: e.target.value })} style={{ width: 150 }} /></label>
        </div>
        <div className="row">
          <SelectorParqueos valor={nuevo.parqueos} parqueos={parqueos} cambiar={(v) => setNuevo({ ...nuevo, parqueos: v })} />
          <button className="btn pri" disabled={pend || (nuevo.parqueos !== null && !nuevo.parqueos.length)} style={{ marginLeft: 'auto' }}>Agregar usuario</button>
        </div>
      </form>
      <p style={{ fontSize: 13, color: 'var(--mut)', margin: 0 }}>
        Un cajero puede entrar a la caja de cada parqueo que tenga marcado; con “Todos los parqueos”, a cualquier caja, incluidas las de parqueos nuevos. El turno y las ventas quedan en el parqueo de la caja donde entró. Si deja el usuario vacío se forma con la inicial del nombre y el apellido (Ana López → alopez). Los cambios llegan a las cajas en unos dos minutos; una baja impide entrar en la caja y en el panel.
      </p>
    </div>
  );
}

function FilaEdicion({ u, roles, parqueos, pend, cancelar, guardar }: {
  u: Usuario; roles: Rol[]; parqueos: P[]; pend: boolean; cancelar: () => void;
  guardar: (d: { nombre: string; rol: Rol; parqueos: string[] | null; clave?: string }) => void;
}) {
  const [d, setD] = useState({ nombre: u.nombre, rol: u.rol, parqueos: u.parqueos, clave: '' });
  return (
    <tr>
      <td><input value={d.nombre} onChange={(e) => setD({ ...d, nombre: e.target.value })} style={{ minHeight: 36 }} /></td>
      <td style={{ fontFamily: "'Overpass Mono',monospace" }}>{u.usuario}</td>
      <td>
        <select value={d.rol} onChange={(e) => setD({ ...d, rol: e.target.value as Rol })} style={{ minHeight: 36 }}>
          {roles.map((x) => <option key={x}>{x}</option>)}
        </select>
      </td>
      <td><SelectorParqueos compacto valor={d.parqueos} parqueos={parqueos} cambiar={(v) => setD({ ...d, parqueos: v })} /></td>
      <td><input type="password" placeholder="Nueva contraseña (opcional)" autoComplete="new-password" value={d.clave} onChange={(e) => setD({ ...d, clave: e.target.value })} style={{ minHeight: 36, width: 190 }} /></td>
      <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
        <button className="btn pri" style={chico} disabled={pend || (d.parqueos !== null && !d.parqueos.length)}
          onClick={() => guardar({ nombre: d.nombre, rol: d.rol, parqueos: d.parqueos, clave: d.clave || undefined })}>Guardar</button>{' '}
        <button className="btn" style={chico} onClick={cancelar}>Cancelar</button>
      </td>
    </tr>
  );
}

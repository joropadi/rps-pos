'use client';

import { useActionState, useState, useTransition } from 'react';
import type { Cliente, TipoCliente } from '@/lib/admin';
import { cambiarCliente, crearCliente, type Resultado } from '../acciones-admin';
import { Mensaje } from '../mensaje';

export function GestionClientes({ clientes, tipos }: { clientes: Cliente[]; tipos: TipoCliente[] }) {
  const [editando, setEditando] = useState<string | null>(null);
  const [r, setR] = useState<Resultado<unknown> | null>(null);
  const [creado, accionCrear, creando] = useActionState(crearCliente, null);
  const [buscar, setBuscar] = useState('');
  const lista = clientes.filter((c) => !buscar || `${c.nombre} ${c.nit} ${c.nrc}`.toLowerCase().includes(buscar.toLowerCase()));
  return (
    <>
      <div className="card scroll">
        <Mensaje r={r} />
        <label className="fld" style={{ maxWidth: 360 }}>Buscar<input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Nombre, NIT o NRC" /></label>
        <table>
          <thead>
            <tr><th>Nombre</th><th>Tipo</th><th>NIT</th><th>NRC</th><th>Correo</th><th>Estado</th><th></th></tr>
          </thead>
          <tbody>
            {lista.map((c) =>
              editando === c.id ? (
                <tr key={c.id}>
                  <td colSpan={7}>
                    <FormCliente c={c} tipos={tipos} accion={cambiarCliente.bind(null, c.id)} alTerminar={(x) => { setR(x); if (x.ok) setEditando(null); }} cancelar={() => setEditando(null)} />
                  </td>
                </tr>
              ) : (
                <tr key={c.id} style={c.activo ? undefined : { opacity: 0.55 }}>
                  <td>{c.nombre}</td>
                  <td>{c.tipo}{c.abonado ? <> <span className="tag ok">Abonado</span></> : null}</td>
                  <td style={{ fontFamily: "'Overpass Mono',monospace", fontSize: 13 }}>{c.nit}</td>
                  <td style={{ fontFamily: "'Overpass Mono',monospace", fontSize: 13 }}>{c.nrc}</td>
                  <td>{c.correo}</td>
                  <td>{c.activo ? <span className="tag ok">Activo</span> : <span className="tag bad">Inactivo</span>}</td>
                  <td style={{ textAlign: 'right' }}><button className="btn" style={{ minHeight: 36, padding: '4px 10px' }} onClick={() => { setEditando(c.id); setR(null); }}>Editar</button></td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
      <div className="card" style={{ marginTop: 16, maxWidth: 980 }}>
        <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>Nuevo cliente</h3>
        <Mensaje r={creado} />
        <FormCliente tipos={tipos} accionDirecta={accionCrear} enviando={creando} key={creado?.ok ? Date.now() : 'nuevo'} />
      </div>
    </>
  );
}

function FormCliente({ c, tipos, accion, accionDirecta, enviando, alTerminar, cancelar }: {
  c?: Cliente; tipos: TipoCliente[]; enviando?: boolean; cancelar?: () => void;
  accion?: (prev: unknown, f: FormData) => Promise<Resultado<unknown>>;
  accionDirecta?: (f: FormData) => void;
  alTerminar?: (r: Resultado<unknown>) => void;
}) {
  const [pend, iniciar] = useTransition();
  return (
    <form action={(f) => (accion && alTerminar ? iniciar(async () => alTerminar(await accion(null, f))) : accionDirecta?.(f))}>
      <div className="row">
        <label className="fld" style={{ flex: '2 1 260px' }}>Nombre o razón social<input name="nombre" required minLength={3} defaultValue={c?.nombre} /></label>
        <label className="fld">Tipo
          <select name="tipo" defaultValue={c?.tipo ?? 'Jurídico'}>{tipos.map((t) => <option key={t}>{t}</option>)}</select>
        </label>
        <label className="fld">NIT o DUI<input name="nit" required defaultValue={c?.nit} placeholder="0614-010190-101-1" style={{ width: 180 }} /></label>
        <label className="fld">NRC<input name="nrc" defaultValue={c?.nrc} placeholder="12345-6" style={{ width: 110 }} /></label>
      </div>
      <div className="row">
        <label className="fld" style={{ flex: '1 1 220px' }}>Correo para enviar los DTE<input name="correo" type="email" defaultValue={c?.correo} /></label>
        <label className="fld" style={{ flex: '2 1 280px' }}>Dirección<input name="direccion" defaultValue={c?.direccion} /></label>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', minHeight: 44, fontSize: 14 }}><input type="checkbox" name="abonado" defaultChecked={c?.abonado} style={{ width: 18, height: 18 }} />Abonado</label>
        {c && <label style={{ display: 'flex', gap: 6, alignItems: 'center', minHeight: 44, fontSize: 14 }}><input type="checkbox" name="activo" defaultChecked={c.activo} style={{ width: 18, height: 18 }} />Activo</label>}
        <button className="btn pri" disabled={pend || enviando}>{c ? 'Guardar' : 'Agregar cliente'}</button>
        {cancelar && <button type="button" className="btn" onClick={cancelar}>Cancelar</button>}
      </div>
      <p style={{ margin: 0, fontSize: 13, color: 'var(--mut)' }}>El crédito fiscal requiere NRC. A los sujetos excluidos se les emite factura de sujeto excluido.</p>
    </form>
  );
}

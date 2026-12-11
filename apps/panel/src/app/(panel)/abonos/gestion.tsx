'use client';

import { useState } from 'react';
import { facturarAbonos, guardarAbono } from '../acciones-admin';
import { Mensaje } from '../mensaje';
import { chico, useAccion } from '../operacion-ui';

type P = { id: string; nombre: string };
type C = { id: string; nombre: string; nrc: string; tipo: string };
export interface AbonoUI { id: string; clienteId: string; cliente?: string; placas: string[]; parqueos: string[] | null; espacios: number; precio: number; tipoDocumento: 'CCF' | 'FCF'; descripcion: string; desde: string; hasta: string; activo: boolean; facturado?: string | null }

export function Abonos({ abonos, clientes, parqueos, periodo, etiquetaMes }: { abonos: AbonoUI[]; clientes: C[]; parqueos: P[]; periodo: string; etiquetaMes: string }) {
  const ini = periodo + '-01';
  const fin = new Date(Date.UTC(Number(periodo.slice(0, 4)), Number(periodo.slice(5, 7)) + 11, 0)).toISOString().slice(0, 10);
  const vacio = { clienteId: '', placas: '', parqueos: parqueos.slice(0, 1).map((p) => p.id) as string[] | null, espacios: 1, precio: 60, tipoDocumento: 'CCF' as 'CCF' | 'FCF', descripcion: 'Servicio de estacionamiento mensual', desde: ini, hasta: fin, activo: true };
  const [d, setD] = useState(vacio);
  const [editando, setEditando] = useState<string | null>(null);
  const { pend, r, hacer } = useAccion();
  const cliente = clientes.find((c) => c.id === d.clienteId);
  const porFacturar = abonos.filter((a) => a.activo && !a.facturado);
  const nombre = (ids: string[] | null) => (ids === null ? 'Todos' : ids.map((i) => parqueos.find((p) => p.id === i)?.nombre ?? i).join(', '));
  const guardar = () => {
    const placas = d.placas.split(/[\s,;]+/).map((x) => x.trim().toUpperCase()).filter(Boolean);
    return guardarAbono({ ...d, placas }, editando ?? undefined);
  };
  return (
    <>
      <div className="card" style={{ marginBottom: 16, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 260 }}>
          <b>Facturación de {etiquetaMes}:</b> {porFacturar.length} abono(s) por facturar por ${porFacturar.reduce((a, x) => a + x.precio, 0).toFixed(2)}; {abonos.filter((a) => a.facturado).length} ya facturado(s).
          <div className="sub" style={{ margin: 0 }}>Emite un documento por abono (crédito fiscal o factura según el abono). Si ya se facturó en el mes, no se repite.</div>
        </div>
        <button type="button" className="btn pri" disabled={pend || !porFacturar.length} onClick={() => hacer(() => facturarAbonos(periodo, null))}>Facturar {porFacturar.length} abono(s)</button>
      </div>
      <div className="card scroll" style={{ marginBottom: 16 }}>
        <table>
          <thead><tr><th>Cliente</th><th>Placas</th><th>Parqueo</th><th className="n">Espacios</th><th className="n">Cuota mensual</th><th>Documento</th><th>Vigencia</th><th>{etiquetaMes}</th><th /></tr></thead>
          <tbody>
            {abonos.map((a) => (
              <tr key={a.id} style={a.activo ? undefined : { opacity: 0.6 }}>
                <td>{a.cliente}</td>
                <td style={{ fontFamily: "'Overpass Mono',monospace", fontSize: 13 }}>{a.placas.join(', ')}</td>
                <td>{nombre(a.parqueos)}</td>
                <td className="n">{a.espacios}</td>
                <td className="n">${a.precio.toFixed(2)}</td>
                <td>{a.tipoDocumento === 'CCF' ? 'Crédito fiscal' : 'Factura'}</td>
                <td>{a.desde} a {a.hasta}</td>
                <td>{a.facturado ? <span className="tag ok" title={a.facturado}>Facturado</span> : a.activo ? <button type="button" className="btn" style={chico} disabled={pend} onClick={() => hacer(() => facturarAbonos(periodo, [a.id]))}>Facturar</button> : '—'}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button type="button" className="btn" style={chico} onClick={() => { setEditando(a.id); setD({ clienteId: a.clienteId, placas: a.placas.join(', '), parqueos: a.parqueos, espacios: a.espacios, precio: a.precio, tipoDocumento: a.tipoDocumento, descripcion: a.descripcion, desde: a.desde, hasta: a.hasta, activo: a.activo }); }}>Editar</button>{' '}
                  <button type="button" className="btn" style={chico} disabled={pend} onClick={() => hacer(() => guardarAbono({ clienteId: a.clienteId, placas: a.placas, parqueos: a.parqueos, espacios: a.espacios, precio: a.precio, tipoDocumento: a.tipoDocumento, descripcion: a.descripcion, desde: a.desde, hasta: a.hasta, activo: !a.activo }, a.id))}>{a.activo ? 'Suspender' : 'Reactivar'}</button>
                </td>
              </tr>
            ))}
            {!abonos.length && <tr><td colSpan={9} className="empty">Sin abonos vigentes en el mes.</td></tr>}
          </tbody>
        </table>
      </div>
      <form className="card" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }} onSubmit={(e) => { e.preventDefault(); hacer(guardar, () => { setD(vacio); setEditando(null); }); }}>
        <h3 style={{ width: '100%', margin: 0, fontSize: 16 }}>{editando ? 'Editar abono' : 'Nuevo abono'}</h3>
        <label className="fld">Cliente<select required value={d.clienteId} onChange={(e) => { const c = clientes.find((x) => x.id === e.target.value); setD({ ...d, clienteId: e.target.value, tipoDocumento: c?.nrc ? 'CCF' : 'FCF' }); }} style={{ minWidth: 240 }}><option value="">Seleccione…</option>{clientes.filter((c) => c.tipo !== 'Sujeto excluido').map((c) => <option key={c.id} value={c.id}>{c.nombre}{c.nrc ? ` · NRC ${c.nrc}` : ''}</option>)}</select></label>
        <label className="fld">Placas autorizadas (separadas por coma)<input required value={d.placas} onChange={(e) => setD({ ...d, placas: e.target.value })} style={{ minWidth: 240, textTransform: 'uppercase' }} /></label>
        <label className="fld">Parqueo<select value={d.parqueos?.[0] ?? ''} onChange={(e) => setD({ ...d, parqueos: e.target.value ? [e.target.value] : null })}>{parqueos.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}<option value="">Todos</option></select></label>
        <label className="fld">Espacios<input type="number" min="1" value={d.espacios} onChange={(e) => setD({ ...d, espacios: Number(e.target.value) })} style={{ width: 80 }} /></label>
        <label className="fld">Cuota mensual ($){d.tipoDocumento === 'CCF' ? ' sin IVA' : ' con IVA'}<input type="number" min="0.01" step="0.01" value={d.precio} onChange={(e) => setD({ ...d, precio: Number(e.target.value) })} style={{ width: 110 }} /></label>
        <label className="fld">Documento<select value={d.tipoDocumento} onChange={(e) => setD({ ...d, tipoDocumento: e.target.value as 'CCF' | 'FCF' })}><option value="CCF" disabled={!cliente?.nrc && Boolean(d.clienteId)}>Crédito fiscal</option><option value="FCF">Factura</option></select></label>
        <label className="fld" style={{ flex: 1, minWidth: 260 }}>Descripción en el documento<input required minLength={3} value={d.descripcion} onChange={(e) => setD({ ...d, descripcion: e.target.value })} /></label>
        <label className="fld">Desde<input type="date" required value={d.desde} onChange={(e) => setD({ ...d, desde: e.target.value })} /></label>
        <label className="fld">Hasta<input type="date" required value={d.hasta} onChange={(e) => setD({ ...d, hasta: e.target.value })} /></label>
        <button className="btn pri" disabled={pend}>{editando ? 'Guardar cambios' : 'Crear abono'}</button>
        {editando && <button type="button" className="btn" onClick={() => { setEditando(null); setD(vacio); }}>Cancelar</button>}
        <p className="sub" style={{ width: '100%', margin: 0 }}>Las placas del abono salen de la caja sin pagar (comprobante sin DTE) mientras el abono esté vigente.</p>
      </form>
      <Mensaje r={r} />
    </>
  );
}

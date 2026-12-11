'use client';

import { Fragment, useState } from 'react';
import { registrarCobro, verCobros } from '../acciones-admin';
import { Mensaje } from '../mensaje';
import { chico, useAccion } from '../operacion-ui';

export interface DocCxc { documentoId: string; tipo: string; numeroControl: string; cliente: string; emitidoEn: string; total: number; notasCredito: number; cobrado: number; saldo: number; dias: number; tramo: string }
const FORMAS = ['Transferencia', 'Cheque', 'Efectivo', 'Tarjeta', 'Compensación'];
const hoy = () => new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 10);
const d$ = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function Documentos({ documentos }: { documentos: DocCxc[] }) {
  const [abierto, setAbierto] = useState<string | null>(null);
  const [pago, setPago] = useState({ fecha: hoy(), monto: '', forma: 'Transferencia', referencia: '' });
  const [historial, setHistorial] = useState<{ id: string; fecha: string; monto: number; forma: string; referencia: string; registradoPor: string }[] | null>(null);
  const { pend, r, hacer } = useAccion();
  const ver = async (id: string) => {
    setHistorial(null);
    const x = await verCobros(id);
    if (x.ok) setHistorial(x.datos ?? []);
  };
  return (
    <>
      <table>
        <thead><tr><th>Cliente</th><th>Documento</th><th>Emitido</th><th className="n">Días</th><th className="n">Total</th><th className="n">Notas de crédito</th><th className="n">Pagado</th><th className="n">Saldo</th><th /></tr></thead>
        <tbody>
          {documentos.map((d) => (
            <Fragment key={d.documentoId}>
              <tr>
                <td>{d.cliente}</td>
                <td><span style={{ fontFamily: "'Overpass Mono',monospace", fontSize: 12.5 }}>{d.tipo} {d.numeroControl.slice(-10)}</span></td>
                <td>{d.emitidoEn.slice(0, 10)}</td>
                <td className="n"><span className={`tag ${d.dias > 60 ? 'bad' : d.dias > 30 ? 'warn' : 'ok'}`}>{d.dias}</span></td>
                <td className="n">{d$(d.total)}</td>
                <td className="n">{d.notasCredito ? d$(d.notasCredito) : '—'}</td>
                <td className="n">{d.cobrado ? d$(d.cobrado) : '—'}</td>
                <td className="n"><b>{d$(d.saldo)}</b></td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button type="button" className="btn" style={chico} onClick={() => { setAbierto(abierto === d.documentoId ? null : d.documentoId); setPago({ fecha: hoy(), monto: d.saldo.toFixed(2), forma: 'Transferencia', referencia: '' }); void ver(d.documentoId); }}>{abierto === d.documentoId ? 'Cerrar' : 'Registrar pago'}</button>
                </td>
              </tr>
              {abierto === d.documentoId && (
                <tr>
                  <td colSpan={9} style={{ background: 'color-mix(in oklab,var(--sea) 40%,transparent)' }}>
                    <form style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }} onSubmit={(e) => { e.preventDefault(); hacer(() => registrarCobro({ documentoId: d.documentoId, fecha: pago.fecha, monto: Number(pago.monto), forma: pago.forma, referencia: pago.referencia }), () => setAbierto(null)); }}>
                      <label className="fld">Fecha<input type="date" required value={pago.fecha} max={hoy()} onChange={(e) => setPago({ ...pago, fecha: e.target.value })} /></label>
                      <label className="fld">Monto<input type="number" step="0.01" min="0.01" max={d.saldo} required value={pago.monto} onChange={(e) => setPago({ ...pago, monto: e.target.value })} style={{ width: 120 }} /></label>
                      <label className="fld">Forma<select value={pago.forma} onChange={(e) => setPago({ ...pago, forma: e.target.value })}>{FORMAS.map((f) => <option key={f}>{f}</option>)}</select></label>
                      <label className="fld">Referencia<input value={pago.referencia} onChange={(e) => setPago({ ...pago, referencia: e.target.value })} maxLength={60} placeholder="N.º de transferencia o cheque" /></label>
                      <button className="btn pri" disabled={pend}>Guardar pago</button>
                    </form>
                    {historial && historial.length > 0 && (
                      <p className="sub" style={{ margin: '8px 0 0' }}>Pagos anteriores: {historial.map((h) => `${h.fecha} ${d$(h.monto)} (${h.forma}${h.referencia ? ' ' + h.referencia : ''})`).join(' · ')}</p>
                    )}
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
          {!documentos.length && <tr><td colSpan={9} className="empty">Sin saldos pendientes.</td></tr>}
        </tbody>
      </table>
      <Mensaje r={r} />
    </>
  );
}

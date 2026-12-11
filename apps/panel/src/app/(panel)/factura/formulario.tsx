'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import type { Cliente, Documento, TipoDocumento } from '@/lib/admin';
import { creditosFiscales, emitirDocumento, type Resultado } from '../acciones-admin';
import { Mensaje } from '../mensaje';

const r2 = (n: number) => Math.round(n * 100) / 100;
const dinero = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const NOMBRES: Record<TipoDocumento, string> = { CCF: 'COMPROBANTE DE CRÉDITO FISCAL', FCF: 'FACTURA', NC: 'NOTA DE CRÉDITO', FSE: 'FACTURA DE SUJETO EXCLUIDO' };

/** Mismas reglas que la central: CCF y NC sin IVA (se agrega 13 %), factura con IVA incluido, sujeto excluido sin IVA. */
export function calcular(tipo: TipoDocumento, cantidad: number, precio: number) {
  const subtotal = r2(cantidad * precio);
  if (tipo === 'CCF' || tipo === 'NC') {
    const iva = r2(subtotal * 0.13);
    return { subtotal, iva, total: r2(subtotal + iva), nota: 'Precio sin IVA; IVA 13 % se agrega' };
  }
  if (tipo === 'FCF') return { subtotal, iva: r2(subtotal - r2(subtotal / 1.13)), total: subtotal, nota: 'Precio con IVA incluido' };
  return { subtotal, iva: 0, total: subtotal, nota: 'Sin IVA (sujeto excluido)' };
}

export function FormFactura({ clientes, parqueos, tipos }: { clientes: Cliente[]; parqueos: { id: string; nombre: string }[]; tipos: Record<TipoDocumento, string> }) {
  const [tipo, setTipo] = useState<TipoDocumento>('CCF');
  const [clienteId, setClienteId] = useState(clientes[0]?.id ?? '');
  const [parqueoId, setParqueoId] = useState(parqueos[0]?.id ?? '');
  const [descripcion, setDescripcion] = useState(`Servicio de estacionamiento mensual, ${parqueos[0]?.nombre ?? ''}`);
  const [cantidad, setCantidad] = useState('1');
  const [precio, setPrecio] = useState('100.00');
  const [creditos, setCreditos] = useState<Documento[]>([]);
  const [relacionado, setRelacionado] = useState('');
  const [r, setR] = useState<Resultado<Documento> | null>(null);
  const [pend, iniciar] = useTransition();
  const cliente = clientes.find((c) => c.id === clienteId);
  const m = useMemo(() => calcular(tipo, Number(cantidad) || 0, Number(precio) || 0), [tipo, cantidad, precio]);

  useEffect(() => {
    if (tipo !== 'NC' || !clienteId) return;
    void creditosFiscales(clienteId).then((x) => {
      const docs = x.ok ? (x.datos ?? []) : [];
      setCreditos(docs);
      setRelacionado(docs[0]?.numeroControl ?? '');
    });
  }, [tipo, clienteId]);

  const elegirCliente = (id: string) => {
    setClienteId(id);
    const c = clientes.find((x) => x.id === id);
    if (!c) return;
    if (c.tipo === 'Sujeto excluido') setTipo('FSE');
    else if (tipo === 'FSE') setTipo(c.nrc ? 'CCF' : 'FCF');
    else if ((tipo === 'CCF' || tipo === 'NC') && !c.nrc) setTipo('FCF');
    if (c.tipo === 'Gobierno') {
      setDescripcion(`Servicio de estacionamiento para vehículos oficiales de la institución durante el período del 1 al 31 del mes, según orden de compra y contrato vigente, incluye espacios asignados en ${parqueos.find((p) => p.id === parqueoId)?.nombre ?? ''}`);
    }
  };
  const aviso =
    (tipo === 'CCF' || tipo === 'NC') && cliente && !cliente.nrc ? 'Este cliente no tiene NRC: el crédito fiscal y la nota de crédito requieren un contribuyente.' :
    tipo === 'FSE' && cliente?.tipo !== 'Sujeto excluido' ? 'La factura de sujeto excluido es solo para clientes de ese tipo.' :
    tipo !== 'FSE' && cliente?.tipo === 'Sujeto excluido' ? 'A un sujeto excluido se le emite factura de sujeto excluido.' :
    tipo === 'NC' && !creditos.length ? 'Este cliente no tiene créditos fiscales que ajustar.' : null;

  const doc = r?.ok ? r.datos : null;
  return (
    <div className="grid2">
      <div className="card">
        <Mensaje r={r} />
        {!clientes.length && <div className="alert">No hay clientes activos. Agréguelos en <a href="/clientes">Clientes</a>.</div>}
        <div className="row">
          <label className="fld">Documento
            <select value={tipo} onChange={(e) => setTipo(e.target.value as TipoDocumento)}>
              {(Object.keys(tipos) as TipoDocumento[]).map((t) => <option key={t} value={t}>{tipos[t]}</option>)}
            </select>
          </label>
          <label className="fld" style={{ flex: 1, minWidth: 240 }}>Cliente
            <select value={clienteId} onChange={(e) => elegirCliente(e.target.value)}>
              {clientes.map((c) => <option key={c.id} value={c.id}>{c.nombre} · {c.tipo}{c.abonado ? ' · abonado' : ''}</option>)}
            </select>
          </label>
        </div>
        {cliente && <p style={{ margin: '-4px 0 12px', fontSize: 13, color: 'var(--mut)' }}>NIT {cliente.nit}{cliente.nrc ? ` · NRC ${cliente.nrc}` : ''}{cliente.correo ? ` · se envía a ${cliente.correo}` : ' · sin correo registrado'}</p>}
        {tipo === 'NC' && (
          <div className="row">
            <label className="fld" style={{ flex: 1 }}>Documento que ajusta
              <select value={relacionado} onChange={(e) => setRelacionado(e.target.value)}>
                {creditos.map((d) => <option key={d.id} value={d.numeroControl}>{d.numeroControl} · {new Date(d.emitidoEn).toLocaleDateString('es-SV', { timeZone: 'America/El_Salvador' })} · {dinero(d.total)}</option>)}
              </select>
            </label>
          </div>
        )}
        <label className="fld" style={{ marginBottom: 12 }}>Descripción
          <textarea rows={3} maxLength={1000} value={descripcion} onChange={(e) => setDescripcion(e.target.value)} />
          <span style={{ fontSize: 12 }}>{descripcion.length} / 1000 caracteres (límite de Hacienda)</span>
        </label>
        <div className="row">
          <label className="fld">Cantidad<input type="number" min="0.01" step="any" value={cantidad} onChange={(e) => setCantidad(e.target.value)} style={{ width: 100 }} /></label>
          <label className="fld">Precio unitario<input type="number" step="0.01" min="0.01" value={precio} onChange={(e) => setPrecio(e.target.value)} style={{ width: 140 }} /></label>
          <label className="fld">Parqueo
            <select value={parqueoId} onChange={(e) => setParqueoId(e.target.value)}>
              {parqueos.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
            </select>
          </label>
        </div>
        <table className="brk">
          <tbody>
            <tr><td>{m.nota}</td><td></td></tr>
            <tr><td>Subtotal</td><td className="n">{dinero(m.subtotal)}</td></tr>
            {tipo !== 'FSE' && <tr><td>IVA 13 %{tipo === 'FCF' ? ' (incluido)' : ''}</td><td className="n">{dinero(m.iva)}</td></tr>}
            <tr><td><b>Total</b></td><td className="n"><b>{dinero(m.total)}</b></td></tr>
          </tbody>
        </table>
        {aviso && <div className="alert">{aviso}</div>}
        <button
          className="btn pri"
          style={{ marginTop: 12 }}
          disabled={pend || !!aviso || !clienteId || !(m.total > 0) || descripcion.trim().length < 3}
          onClick={() =>
            iniciar(async () => {
              const x = await emitirDocumento({ tipo, clienteId, parqueoId, descripcion, cantidad: Number(cantidad), precioUnitario: Number(precio), documentoRelacionado: tipo === 'NC' ? relacionado : undefined });
              setR(x);
            })
          }
        >
          {pend ? 'Emitiendo…' : 'Emitir documento'}
        </button>
      </div>
      <div id="tk">
        {doc ? (
          <>
            <div className="slot" />
            <div className="ticket print">
              <b className="c">{'REPUBLIC PARKING SYSTEM DE\nCENTRO AMERICA, S.A. DE C.V.'}</b>
              <span className="c">{`NRC 184150-7  NIT 0614-161107-105-6\n${parqueos.find((p) => p.id === doc.parqueoId)?.nombre ?? ''}`}</span>
              {'\n\n'}<b>{NOMBRES[doc.tipo]}</b>{`\n${doc.numeroControl}\nCódigo: ${doc.codigoGeneracion}\n`}
              {doc.estado === 'contingencia' ? <span className="leg">EMITIDO EN CONTINGENCIA{'\n'}Pendiente de transmisión a Hacienda</span> : `Sello: ${doc.sello}\n`}
              {`Fecha: ${new Date(doc.emitidoEn).toLocaleString('es-SV', { timeZone: 'America/El_Salvador', dateStyle: 'short', timeStyle: 'short' })}\n\nCliente: ${doc.cliente.nombre}\nNIT: ${doc.cliente.nit}${doc.cliente.nrc ? `  NRC: ${doc.cliente.nrc}` : ''}\n`}
              {doc.documentoRelacionado ? `Ajusta: ${doc.documentoRelacionado}\n` : ''}
              {`\n${doc.descripcion}\n${doc.cantidad} × ${dinero(doc.precioUnitario)}\n\nSubtotal: ${dinero(doc.subtotal)}\n`}
              {doc.tipo !== 'FSE' ? `IVA 13 %: ${dinero(doc.iva)}\n` : ''}
              <b>TOTAL: {dinero(doc.total)}</b>
            </div>
            <p className="tkcap">El documento también se envía al correo del cliente en PDF y JSON</p>
          </>
        ) : (
          <div className="empty">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6" /></svg>
            Vista previa del documento emitido
          </div>
        )}
      </div>
    </div>
  );
}

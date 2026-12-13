'use client';

import { useState } from 'react';
import { guardarConvenio, guardarEvento } from '../acciones-admin';
import { Mensaje } from '../mensaje';
import { chico, useAccion } from '../operacion-ui';

type P = { id: string; nombre: string };
type TipoConvenio = 'horas_gratis' | 'monto_fijo' | 'porcentaje' | 'tarifa_plana';
const TIPOS: Record<TipoConvenio, string> = { horas_gratis: 'Horas gratis', monto_fijo: 'Descuento fijo ($)', porcentaje: 'Descuento (%)', tarifa_plana: 'Tarifa plana ($)' };
const TIPOS_VEH = [['moto', 'Moto'], ['liviano', 'Liviano'], ['camion_pequeno', 'Camión pequeño'], ['camion_grande', 'Camión grande']] as const;
type Montos = Record<(typeof TIPOS_VEH)[number][0], number>;
export interface ConvenioUI { id: string; nombre: string; tipo: TipoConvenio; valor: number; parqueos: string[] | null; activo: boolean; desde?: string | null; hasta?: string | null }
export interface EventoUI { id: string; nombre: string; parqueos: string[] | null; desde: string; hasta: string; montoPorTipo: Montos; activo: boolean; creadoPor?: string }

const local = (iso: string) => new Date(new Date(iso).getTime() - 6 * 3_600_000).toISOString().slice(0, 16);
const aIso = (v: string) => `${v}:00-06:00`;
const hoyLocal = () => new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 10);
const fechaCorta = (f: string) => `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}`;
const vigencia = (c: { desde?: string | null; hasta?: string | null }) =>
  !c.desde && !c.hasta ? 'Sin límite' : c.desde && c.hasta ? `${fechaCorta(c.desde)} al ${fechaCorta(c.hasta)}` : c.desde ? `Desde ${fechaCorta(c.desde)}` : `Hasta ${fechaCorta(c.hasta!)}`;
const estadoConvenio = (c: ConvenioUI) => {
  const hoy = hoyLocal();
  if (!c.activo) return <span className="tag bad">Inactivo</span>;
  if (c.hasta && c.hasta < hoy) return <span className="tag bad">Vencido</span>;
  if (c.desde && c.desde > hoy) return <span className="tag warn">Programado</span>;
  if (c.hasta && c.hasta <= new Date(Date.now() + 7 * 86_400_000 - 6 * 3_600_000).toISOString().slice(0, 10)) return <span className="tag warn">Vence pronto</span>;
  return <span className="tag ok">Vigente</span>;
};
const describir = (c: { tipo: TipoConvenio; valor: number }) =>
  c.tipo === 'horas_gratis' ? `${c.valor} hora(s) gratis` : c.tipo === 'porcentaje' ? `${c.valor} % de descuento` : c.tipo === 'monto_fijo' ? `$${c.valor.toFixed(2)} menos` : `Paga $${c.valor.toFixed(2)} fijo`;

function Parqueos({ valor, parqueos, cambiar }: { valor: string[] | null; parqueos: P[]; cambiar: (v: string[] | null) => void }) {
  return (
    <span style={{ display: 'inline-flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
      <label style={{ display: 'inline-flex', gap: 4 }}><input type="checkbox" checked={valor === null} onChange={(e) => cambiar(e.target.checked ? null : parqueos.slice(0, 1).map((p) => p.id))} />Todos</label>
      {valor !== null && parqueos.map((p) => (
        <label key={p.id} style={{ display: 'inline-flex', gap: 4 }}>
          <input type="checkbox" checked={valor.includes(p.id)} onChange={(e) => cambiar(e.target.checked ? [...valor, p.id] : valor.filter((x) => x !== p.id))} />{p.nombre}
        </label>
      ))}
    </span>
  );
}

export function Convenios({ convenios, parqueos }: { convenios: ConvenioUI[]; parqueos: P[] }) {
  const vacio = { nombre: '', tipo: 'horas_gratis' as TipoConvenio, valor: 1, parqueos: null as string[] | null, activo: true, desde: null as string | null, hasta: null as string | null };
  const [d, setD] = useState(vacio);
  const [editando, setEditando] = useState<string | null>(null);
  const { pend, r, hacer } = useAccion();
  const nombre = (ids: string[] | null) => (ids === null ? 'Todos' : ids.map((i) => parqueos.find((p) => p.id === i)?.nombre ?? i).join(', '));
  return (
    <div className="card scroll" style={{ marginBottom: 16 }}>
      <h3 style={{ margin: '0 0 4px', fontSize: 16 }}>Convenios con comercios</h3>
      <p className="sub" style={{ margin: '0 0 10px' }}>El cajero los elige al cobrar cuando el cliente presenta el sello o la validación del comercio. Con fechas de vigencia, el convenio empieza y termina solo en las cajas; si cambia el beneficio, cree uno nuevo con la fecha de inicio y ponga fecha de fin al anterior para conservar el historial. Las cortesías no se configuran aquí: las autoriza un supervisor en la caja.</p>
      <table>
        <thead><tr><th>Convenio</th><th>Beneficio</th><th>Parqueos</th><th>Vigencia</th><th>Estado</th><th /></tr></thead>
        <tbody>
          {convenios.map((c) => (
            <tr key={c.id} style={c.activo ? undefined : { opacity: 0.6 }}>
              <td>{c.nombre}</td><td>{describir(c)}</td><td>{nombre(c.parqueos)}</td><td style={{ whiteSpace: 'nowrap' }}>{vigencia(c)}</td>
              <td>{estadoConvenio(c)}</td>
              <td style={{ whiteSpace: 'nowrap' }}>
                <button type="button" className="btn" style={chico} onClick={() => { setEditando(c.id); setD({ nombre: c.nombre, tipo: c.tipo, valor: c.valor, parqueos: c.parqueos, activo: c.activo, desde: c.desde ?? null, hasta: c.hasta ?? null }); }}>Editar</button>{' '}
                <button type="button" className="btn" style={chico} disabled={pend} onClick={() => hacer(() => guardarConvenio({ nombre: c.nombre, tipo: c.tipo, valor: c.valor, parqueos: c.parqueos, activo: !c.activo, desde: c.desde ?? null, hasta: c.hasta ?? null }, c.id))}>{c.activo ? 'Desactivar' : 'Activar'}</button>
              </td>
            </tr>
          ))}
          {!convenios.length && <tr><td colSpan={6} className="empty">Sin convenios.</td></tr>}
        </tbody>
      </table>
      <form style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', marginTop: 12 }} onSubmit={(e) => { e.preventDefault(); hacer(() => guardarConvenio(d, editando ?? undefined), () => { setD(vacio); setEditando(null); }); }}>
        <label className="fld">Nombre del comercio<input required minLength={2} value={d.nombre} onChange={(e) => setD({ ...d, nombre: e.target.value })} style={{ minWidth: 220 }} /></label>
        <label className="fld">Beneficio<select value={d.tipo} onChange={(e) => setD({ ...d, tipo: e.target.value as TipoConvenio })}>{Object.entries(TIPOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="fld">Valor<input type="number" step={d.tipo === 'horas_gratis' ? 1 : 0.01} min="0" max={d.tipo === 'porcentaje' ? 100 : 1000} value={d.valor} onChange={(e) => setD({ ...d, valor: Number(e.target.value) })} style={{ width: 100 }} /></label>
        <div className="fld"><span>Parqueos</span><Parqueos valor={d.parqueos} parqueos={parqueos} cambiar={(v) => setD({ ...d, parqueos: v })} /></div>
        <label className="fld">Vigente desde<input type="date" value={d.desde ?? ''} onChange={(e) => setD({ ...d, desde: e.target.value || null })} /></label>
        <label className="fld">Vigente hasta<input type="date" value={d.hasta ?? ''} min={d.desde ?? undefined} onChange={(e) => setD({ ...d, hasta: e.target.value || null })} /></label>
        <button className="btn pri" disabled={pend}>{editando ? 'Guardar cambios' : 'Agregar convenio'}</button>
        {editando && <button type="button" className="btn" onClick={() => { setEditando(null); setD(vacio); }}>Cancelar</button>}
      </form>
      <Mensaje r={r} />
    </div>
  );
}

export function Eventos({ eventos, parqueos }: { eventos: EventoUI[]; parqueos: P[] }) {
  const manana = new Date(Date.now() + 86_400_000 - 6 * 3_600_000).toISOString().slice(0, 10);
  const vacio = { nombre: '', parqueos: parqueos.slice(0, 1).map((p) => p.id) as string[] | null, desde: `${manana}T14:00`, hasta: `${manana}T23:59`, montoPorTipo: { moto: 2, liviano: 5, camion_pequeno: 8, camion_grande: 10 } as Montos, activo: true };
  const [d, setD] = useState(vacio);
  const [editando, setEditando] = useState<string | null>(null);
  const { pend, r, hacer } = useAccion();
  const nombre = (ids: string[] | null) => (ids === null ? 'Todos' : ids.map((i) => parqueos.find((p) => p.id === i)?.nombre ?? i).join(', '));
  const f = (iso: string) => new Date(iso).toLocaleString('es-SV', { timeZone: 'America/El_Salvador', dateStyle: 'short', timeStyle: 'short' });
  return (
    <div className="card scroll">
      <h3 style={{ margin: '0 0 4px', fontSize: 16 }}>Tarifas especiales de eventos y feriados</h3>
      <p className="sub" style={{ margin: '0 0 10px' }}>Monto fijo por vehículo para los que entran dentro del horario del evento, sin importar las horas. Reemplaza la tarifa por hora; el recargo por boleto perdido se suma igual.</p>
      <table>
        <thead><tr><th>Evento</th><th>Parqueos</th><th>Desde</th><th>Hasta</th>{TIPOS_VEH.map(([, n]) => <th key={n} className="n">{n}</th>)}<th>Estado</th><th /></tr></thead>
        <tbody>
          {eventos.map((e) => (
            <tr key={e.id} style={e.activo ? undefined : { opacity: 0.6 }}>
              <td>{e.nombre}</td><td>{nombre(e.parqueos)}</td><td>{f(e.desde)}</td><td>{f(e.hasta)}</td>
              {TIPOS_VEH.map(([k]) => <td key={k} className="n">${e.montoPorTipo[k].toFixed(2)}</td>)}
              <td>{!e.activo ? <span className="tag bad">Inactivo</span> : new Date(e.hasta).getTime() < Date.now() ? <span className="tag">Terminado</span> : <span className="tag ok">Programado</span>}</td>
              <td style={{ whiteSpace: 'nowrap' }}>
                <button type="button" className="btn" style={chico} onClick={() => { setEditando(e.id); setD({ nombre: e.nombre, parqueos: e.parqueos, desde: local(e.desde), hasta: local(e.hasta), montoPorTipo: e.montoPorTipo, activo: e.activo }); }}>Editar</button>{' '}
                <button type="button" className="btn" style={chico} disabled={pend} onClick={() => hacer(() => guardarEvento({ nombre: e.nombre, parqueos: e.parqueos, desde: e.desde, hasta: e.hasta, montoPorTipo: e.montoPorTipo, activo: !e.activo }, e.id))}>{e.activo ? 'Desactivar' : 'Activar'}</button>
              </td>
            </tr>
          ))}
          {!eventos.length && <tr><td colSpan={10} className="empty">Sin tarifas especiales.</td></tr>}
        </tbody>
      </table>
      <form style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', marginTop: 12 }} onSubmit={(e) => { e.preventDefault(); hacer(() => guardarEvento({ ...d, desde: aIso(d.desde), hasta: aIso(d.hasta) }, editando ?? undefined), () => { setD(vacio); setEditando(null); }); }}>
        <label className="fld">Nombre<input required minLength={2} value={d.nombre} onChange={(e) => setD({ ...d, nombre: e.target.value })} placeholder="Concierto, Navidad…" style={{ minWidth: 200 }} /></label>
        <label className="fld">Desde<input type="datetime-local" required value={d.desde} onChange={(e) => setD({ ...d, desde: e.target.value })} /></label>
        <label className="fld">Hasta<input type="datetime-local" required value={d.hasta} onChange={(e) => setD({ ...d, hasta: e.target.value })} /></label>
        {TIPOS_VEH.map(([k, n]) => (
          <label key={k} className="fld">{n} ($)<input type="number" min="0" step="0.01" value={d.montoPorTipo[k]} onChange={(e) => setD({ ...d, montoPorTipo: { ...d.montoPorTipo, [k]: Number(e.target.value) } })} style={{ width: 90 }} /></label>
        ))}
        <div className="fld"><span>Parqueos</span><Parqueos valor={d.parqueos} parqueos={parqueos} cambiar={(v) => setD({ ...d, parqueos: v })} /></div>
        <button className="btn pri" disabled={pend}>{editando ? 'Guardar cambios' : 'Agregar tarifa especial'}</button>
        {editando && <button type="button" className="btn" onClick={() => { setEditando(null); setD(vacio); }}>Cancelar</button>}
      </form>
      <Mensaje r={r} />
    </div>
  );
}

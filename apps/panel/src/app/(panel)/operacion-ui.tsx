'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition, type ReactNode } from 'react';
import {
  aprobarJornada,
  atenderAlerta,
  cerrarTurnoRemoto,
  eliminarRegistro,
  guardarCasoFuga,
  reabrirJornada,
  registrarDeposito,
  registrarLote,
  revisarTurno,
  type Resultado,
} from './acciones-admin';
import { Mensaje } from './mensaje';

export const chico = { minHeight: 34, padding: '2px 10px', fontSize: 13 } as const;
const hoyLocal = () => new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 10);

/** Ejecuta una acción del servidor, muestra el resultado y refresca la página. */
export function useAccion() {
  const [pend, start] = useTransition();
  const [r, setR] = useState<Resultado<unknown> | null>(null);
  const router = useRouter();
  const hacer = (fn: () => Promise<Resultado<unknown>>, despues?: () => void) =>
    start(async () => {
      const x = await fn();
      setR(x);
      if (x.ok) {
        despues?.();
        router.refresh();
      }
    });
  return { pend, r, setR, hacer };
}

/** Botón que pide un texto (motivo o comentario) antes de ejecutar. */
export function BotonConTexto({ etiqueta, pregunta, minimo = 5, opcional = false, accion, clase = 'btn', deshabilitado }: { etiqueta: string; pregunta: string; minimo?: number; opcional?: boolean; accion: (texto: string) => Promise<Resultado<unknown>>; clase?: string; deshabilitado?: boolean }) {
  const [abierto, setAbierto] = useState(false);
  const [t, setT] = useState('');
  const { pend, r, hacer } = useAccion();
  if (!abierto) {
    return (
      <span>
        <button type="button" className={clase} style={chico} disabled={deshabilitado || pend} onClick={() => setAbierto(true)}>{etiqueta}</button>
        <Mensaje r={r} />
      </span>
    );
  }
  const valido = opcional ? true : t.trim().length >= minimo;
  return (
    <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
      <input autoFocus placeholder={pregunta} value={t} onChange={(e) => setT(e.target.value)} maxLength={500} style={{ minHeight: 34, minWidth: 240, padding: '0 8px', border: '1px solid var(--line)', borderRadius: 6, background: 'var(--bg)', color: 'var(--ink)' }} />
      <button type="button" className="btn pri" style={chico} disabled={!valido || pend} onClick={() => hacer(() => accion(t.trim()), () => { setAbierto(false); setT(''); })}>Confirmar</button>
      <button type="button" className="btn" style={chico} disabled={pend} onClick={() => setAbierto(false)}>Cancelar</button>
      <Mensaje r={r} />
    </span>
  );
}

export function RevisionTurno({ id, estado, revisadoPor, comentario, puede }: { id: string; estado: string; revisadoPor: string | null; comentario: string | null; puede: boolean }) {
  const { pend, r, hacer } = useAccion();
  if (estado === 'no_requiere') return <span style={{ color: 'var(--mut)' }}>—</span>;
  if (estado !== 'pendiente') {
    return (
      <span title={comentario ?? undefined}>
        <span className={`tag ${estado === 'aprobado' ? 'ok' : 'bad'}`}>{estado === 'aprobado' ? 'Aprobado' : 'Observado'}</span>
        <small style={{ color: 'var(--mut)' }}> {revisadoPor}</small>
      </span>
    );
  }
  if (!puede) return <span className="tag warn">Por revisar</span>;
  return (
    <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
      <button type="button" className="btn" style={chico} disabled={pend} onClick={() => hacer(() => revisarTurno(id, { estado: 'aprobado' }))}>Aprobar</button>
      <BotonConTexto etiqueta="Observar" pregunta="Observación para el cajero" minimo={3} accion={(t) => revisarTurno(id, { estado: 'observado', comentario: t })} />
      <Mensaje r={r} />
    </span>
  );
}

export function CerrarTurno({ cajaId, cajero }: { cajaId: string; cajero: string }) {
  const { pend, r, hacer } = useAccion();
  const [confirmar, setConfirmar] = useState(false);
  return (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
      {confirmar ? (
        <>
          <small>¿Cerrar el turno de {cajero}? Se cierra con el efectivo esperado y queda pendiente de arqueo.</small>
          <button type="button" className="btn dk" style={chico} disabled={pend} onClick={() => hacer(() => cerrarTurnoRemoto(cajaId), () => setConfirmar(false))}>Sí, cerrar</button>
          <button type="button" className="btn" style={chico} onClick={() => setConfirmar(false)}>No</button>
        </>
      ) : (
        <button type="button" className="btn" style={chico} onClick={() => setConfirmar(true)}>Cerrar turno</button>
      )}
      <Mensaje r={r} />
    </span>
  );
}

export function Depositos({ parqueoId, fecha, bloqueado, depositos, lotes }: { parqueoId: string; fecha: string; bloqueado: boolean; depositos: { id: string; banco: string; cuenta: string; boleta: string; monto: number; fechaDeposito: string; registradoPor: string }[]; lotes: { id: string; terminal: string; lote: string; monto: number; registradoPor: string }[] }) {
  const { pend, r, hacer } = useAccion();
  const [dep, setDep] = useState({ banco: 'Banco Agrícola', cuenta: '', boleta: '', monto: '', fechaDeposito: hoyLocal() });
  const [lt, setLt] = useState({ terminal: 'POS-1', lote: '', monto: '' });
  const d$ = (n: number) => `$${n.toFixed(2)}`;
  const inp = { minHeight: 36 } as const;
  return (
    <div className="grid2" style={{ gap: 16, marginTop: 12 }}>
      <div>
        <h3 style={{ fontSize: 15, margin: '0 0 6px' }}>Depósitos bancarios</h3>
        <table>
          <thead><tr><th>Banco</th><th>Boleta</th><th>Fecha</th><th className="n">Monto</th><th /></tr></thead>
          <tbody>
            {depositos.length ? depositos.map((x) => (
              <tr key={x.id}><td>{x.banco}{x.cuenta && <small style={{ color: 'var(--mut)' }}> {x.cuenta}</small>}</td><td>{x.boleta}</td><td>{x.fechaDeposito}</td><td className="n">{d$(x.monto)}</td>
                <td>{!bloqueado && <button type="button" className="btn" style={chico} disabled={pend} onClick={() => hacer(() => eliminarRegistro('depositos', x.id))}>Quitar</button>}</td></tr>
            )) : <tr><td colSpan={5} className="empty">Sin depósitos registrados.</td></tr>}
          </tbody>
        </table>
        {!bloqueado && (
          <form className="row" style={{ marginTop: 8, alignItems: 'flex-end' }} onSubmit={(e) => { e.preventDefault(); hacer(() => registrarDeposito({ parqueoId, fecha, ...dep, monto: Number(dep.monto) }), () => setDep({ ...dep, boleta: '', monto: '' })); }}>
            <label className="fld">Banco<input style={inp} value={dep.banco} onChange={(e) => setDep({ ...dep, banco: e.target.value })} required /></label>
            <label className="fld">Cuenta<input style={{ ...inp, width: 120 }} value={dep.cuenta} onChange={(e) => setDep({ ...dep, cuenta: e.target.value })} /></label>
            <label className="fld">Boleta<input style={{ ...inp, width: 110 }} value={dep.boleta} onChange={(e) => setDep({ ...dep, boleta: e.target.value })} required minLength={3} /></label>
            <label className="fld">Monto<input style={{ ...inp, width: 100 }} type="number" step="0.01" min="0.01" value={dep.monto} onChange={(e) => setDep({ ...dep, monto: e.target.value })} required /></label>
            <label className="fld">Fecha<input style={inp} type="date" value={dep.fechaDeposito} onChange={(e) => setDep({ ...dep, fechaDeposito: e.target.value })} required /></label>
            <button className="btn" disabled={pend}>Agregar depósito</button>
          </form>
        )}
      </div>
      <div>
        <h3 style={{ fontSize: 15, margin: '0 0 6px' }}>Cierres de lote de tarjetas</h3>
        <table>
          <thead><tr><th>Terminal</th><th>Lote</th><th className="n">Monto</th><th /></tr></thead>
          <tbody>
            {lotes.length ? lotes.map((x) => (
              <tr key={x.id}><td>{x.terminal}</td><td>{x.lote}</td><td className="n">{d$(x.monto)}</td>
                <td>{!bloqueado && <button type="button" className="btn" style={chico} disabled={pend} onClick={() => hacer(() => eliminarRegistro('lotes', x.id))}>Quitar</button>}</td></tr>
            )) : <tr><td colSpan={4} className="empty">Sin cierres de lote registrados.</td></tr>}
          </tbody>
        </table>
        {!bloqueado && (
          <form className="row" style={{ marginTop: 8, alignItems: 'flex-end' }} onSubmit={(e) => { e.preventDefault(); hacer(() => registrarLote({ parqueoId, fecha, ...lt, monto: Number(lt.monto) }), () => setLt({ ...lt, lote: '', monto: '' })); }}>
            <label className="fld">Terminal<input style={{ ...inp, width: 100 }} value={lt.terminal} onChange={(e) => setLt({ ...lt, terminal: e.target.value })} required /></label>
            <label className="fld">Lote<input style={{ ...inp, width: 90 }} value={lt.lote} onChange={(e) => setLt({ ...lt, lote: e.target.value })} required /></label>
            <label className="fld">Monto<input style={{ ...inp, width: 100 }} type="number" step="0.01" min="0" value={lt.monto} onChange={(e) => setLt({ ...lt, monto: e.target.value })} required /></label>
            <button className="btn" disabled={pend}>Agregar lote</button>
          </form>
        )}
      </div>
      <div style={{ gridColumn: '1 / -1' }}><Mensaje r={r} /></div>
    </div>
  );
}

export function AprobarJornada({ parqueoId, fecha, puede, aprobado, descuadre }: { parqueoId: string; fecha: string; puede: boolean; aprobado: boolean; descuadre: boolean }) {
  const { pend, r, hacer } = useAccion();
  const [c, setC] = useState('');
  if (aprobado) {
    return <BotonConTexto etiqueta="Reabrir jornada" pregunta="Motivo de la reapertura" accion={(m) => reabrirJornada({ parqueoId, fecha, motivo: m })} />;
  }
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
      {descuadre && (
        <label className="fld" style={{ flex: 1, minWidth: 260 }}>Comentario (obligatorio: hay diferencia con depósitos o lotes)
          <input value={c} onChange={(e) => setC(e.target.value)} maxLength={500} style={{ minHeight: 38 }} />
        </label>
      )}
      <button type="button" className="btn pri" disabled={!puede || pend || (descuadre && c.trim().length < 5)} onClick={() => hacer(() => aprobarJornada({ parqueoId, fecha, comentario: c.trim() || undefined }))}>
        Aprobar cierre diario
      </button>
      <Mensaje r={r} />
    </div>
  );
}

export function AtenderAlerta({ id }: { id: string }) {
  return <BotonConTexto etiqueta="Marcar atendida" pregunta="Qué se hizo" minimo={3} accion={(t) => atenderAlerta(id, t)} />;
}

const RESULTADOS = ['Salió sin pagar', 'Error de lectura de placa', 'Cobrado después', 'Vehículo autorizado sin boleto', 'Sin determinar'];
const ESTADOS: Record<string, string> = { abierto: 'Abierto', en_revision: 'En revisión', cerrado: 'Cerrado' };

export function CasoFuga({ clave, caso }: { clave: string; caso: { estado: string; resultado: string | null; comentario: string | null; actualizadoPor: string } | null }) {
  const [abierto, setAbierto] = useState(false);
  const [d, setD] = useState({ estado: caso?.estado ?? 'en_revision', resultado: caso?.resultado ?? '', comentario: caso?.comentario ?? '' });
  const { pend, r, hacer } = useAccion();
  if (!abierto) {
    return (
      <span>
        {caso ? <span className={`tag ${caso.estado === 'cerrado' ? 'ok' : 'warn'}`} title={caso.comentario ?? undefined}>{ESTADOS[caso.estado]}{caso.resultado ? `: ${caso.resultado}` : ''}</span> : <span style={{ color: 'var(--mut)' }}>Sin seguimiento</span>}{' '}
        <button type="button" className="btn" style={chico} onClick={() => setAbierto(true)}>{caso ? 'Actualizar' : 'Dar seguimiento'}</button>
      </span>
    );
  }
  return (
    <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
      <select value={d.estado} onChange={(e) => setD({ ...d, estado: e.target.value })} style={{ minHeight: 34 }}>{Object.entries(ESTADOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      <select value={d.resultado} onChange={(e) => setD({ ...d, resultado: e.target.value })} style={{ minHeight: 34 }}><option value="">Resultado…</option>{RESULTADOS.map((x) => <option key={x}>{x}</option>)}</select>
      <input placeholder="Comentario" value={d.comentario} onChange={(e) => setD({ ...d, comentario: e.target.value })} maxLength={500} style={{ minHeight: 34, minWidth: 180 }} />
      <button type="button" className="btn pri" style={chico} disabled={pend} onClick={() => hacer(() => guardarCasoFuga({ clave, estado: d.estado, resultado: d.resultado || null, comentario: d.comentario.trim() || null }), () => setAbierto(false))}>Guardar</button>
      <button type="button" className="btn" style={chico} onClick={() => setAbierto(false)}>Cancelar</button>
      <Mensaje r={r} />
    </span>
  );
}

/** Selector de fecha que navega con ?fecha=. */
export function SelectorFecha({ fecha, max, extra }: { fecha: string; max: string; extra?: ReactNode }) {
  const router = useRouter();
  return (
    <div className="filters" style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: 14 }}>
      <label className="fld">Jornada<input type="date" value={fecha} max={max} onChange={(e) => e.target.value && router.push(`?fecha=${e.target.value}`)} style={{ minHeight: 40 }} /></label>
      {extra}
    </div>
  );
}

/** Selector de mes que navega con ?periodo=AAAA-MM. */
export function SelectorMes({ periodo, opciones, extra }: { periodo: string; opciones: { valor: string; etiqueta: string }[]; extra?: ReactNode }) {
  const router = useRouter();
  return (
    <div className="filters" style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: 14 }}>
      <label className="fld">Mes<select value={periodo} onChange={(e) => router.push(`?periodo=${e.target.value}`)} style={{ minHeight: 40 }}>{opciones.map((o) => <option key={o.valor} value={o.valor}>{o.etiqueta}</option>)}</select></label>
      {extra}
    </div>
  );
}

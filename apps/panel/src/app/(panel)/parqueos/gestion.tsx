'use client';

import { useActionState, useState, useTransition } from 'react';
import type { ParqueoAdmin } from '@/lib/admin';
import { activarCaja, activarParqueo, cambiarParqueo, crearCaja, crearParqueo, type Resultado } from '../acciones-admin';
import { Mensaje } from '../mensaje';

const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const ORDEN = [1, 2, 3, 4, 5, 6, 0];

function textoHorario(h: ParqueoAdmin['horario']): string {
  const dias = h.dias.length === 7 ? 'Todos los días' : [1, 2, 3, 4, 5].every((d) => h.dias.includes(d)) && h.dias.length === 5 ? 'Lun–vie' : ORDEN.filter((d) => h.dias.includes(d)).map((d) => DIAS[d]).join(', ');
  return `${dias} ${h.abre}–${h.cierra}${h.cierra <= h.abre ? ' (del día siguiente)' : ''}`;
}

const haceCuanto = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 2 ? 'en línea' : m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} días`;
};

export function GestionParqueos({ parqueos }: { parqueos: ParqueoAdmin[] }) {
  const [editando, setEditando] = useState<string | null>(null);
  const [r, setR] = useState<Resultado<unknown> | null>(null);
  const [credencial, setCredencial] = useState<{ id: string; clave: string } | null>(null);
  const [pend, iniciar] = useTransition();
  const [creado, accionCrear, creando] = useActionState(crearParqueo, null);

  return (
    <>
      <div className="card scroll">
        <Mensaje r={r} />
        {credencial && (
          <div className="alert ok">
            Caja <b>{credencial.id}</b> creada. Copie estos datos en la configuración de la PC de caja; la clave no se vuelve a mostrar.
            <pre style={{ margin: '8px 0 0', fontFamily: "'Overpass Mono',monospace", fontSize: 13, whiteSpace: 'pre-wrap', userSelect: 'all' }}>
              {`CAJA_ID=${credencial.id}\nCAJA_CLAVE=${credencial.clave}\nPARQUEO=${credencial.id.replace(/-\d+$/, '')}`}
            </pre>
          </div>
        )}
        <table>
          <thead>
            <tr><th>Parqueo</th><th>Establecimiento</th><th>Punto de venta</th><th>Dirección impresa en el DTE</th><th>Horario</th><th className="n">Capacidad</th><th className="n">Dentro ahora</th><th>Cajas</th><th></th></tr>
          </thead>
          <tbody>
            {parqueos.map((p) => {
              const ocupacion = p.capacidad ? p.vehiculosDentro / p.capacidad : 0;
              return editando === p.id ? (
                <tr key={p.id}>
                  <td colSpan={9}>
                    <FormParqueo p={p} accion={cambiarParqueo.bind(null, p.id)} alTerminar={(x) => { setR(x); if (x?.ok) setEditando(null); }} cancelar={() => setEditando(null)} />
                  </td>
                </tr>
              ) : (
                <tr key={p.id} style={p.activo ? undefined : { opacity: 0.55 }}>
                  <td><b>{p.nombre}</b>{!p.activo && <> <span className="tag bad">Inactivo</span></>}<br /><small style={{ color: 'var(--mut)' }}>{p.id}{p.telefono ? ` · Tel. ${p.telefono}` : ''}</small></td>
                  <td>{p.establecimiento}</td>
                  <td>{p.puntoVenta}</td>
                  <td>{p.direccion}</td>
                  <td>{textoHorario(p.horario)}</td>
                  <td className="n"><b>{p.capacidad}</b> vehículos</td>
                  <td className="n">
                    {p.vehiculosDentro}{' '}
                    <span className={`tag ${ocupacion >= 1 ? 'bad' : ocupacion >= 0.85 ? 'warn' : 'ok'}`}>{Math.round(ocupacion * 100)} %</span>
                  </td>
                  <td style={{ minWidth: 170 }}>
                    {p.cajas.length ? p.cajas.map((c) => (
                      <div key={c.id} style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 4 }}>
                        <span style={{ fontFamily: "'Overpass Mono',monospace" }}>{c.id}</span>
                        {!c.activa ? <span className="tag bad">De baja</span> : c.estado ? <span className={`tag ${Date.now() - new Date(c.estado.momento).getTime() < 5 * 60000 ? 'ok' : 'warn'}`}>{haceCuanto(c.estado.momento)}</span> : <span className="tag warn">Sin conexión aún</span>}
                        {c.estado?.datos.turno && <small style={{ color: 'var(--mut)' }}>Turno de {c.estado.datos.turno.cajero}</small>}
                        {c.origen === 'panel' && (
                          <button className="btn" style={{ minHeight: 28, padding: '0 8px', fontSize: 12 }} disabled={pend} onClick={() => iniciar(async () => setR(await activarCaja(c.id, !c.activa)))}>
                            {c.activa ? 'Dar de baja' : 'Reactivar'}
                          </button>
                        )}
                      </div>
                    )) : <span style={{ color: 'var(--mut)', fontSize: 13 }}>Sin cajas</span>}
                  </td>
                  <td>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'stretch' }}>
                    <button className="btn" style={{ minHeight: 36, padding: '4px 10px' }} onClick={() => { setEditando(p.id); setR(null); }}>Editar</button>{' '}
                    <button className="btn" style={{ minHeight: 36, padding: '4px 10px' }} disabled={pend || !p.activo}
                      onClick={() => iniciar(async () => { const x = await crearCaja(p.id); setR(x.ok ? null : x); if (x.ok && x.datos) setCredencial(x.datos); })}>
                      Agregar caja
                    </button>{' '}
                    <button className="btn" style={{ minHeight: 36, padding: '4px 10px' }} disabled={pend} onClick={() => iniciar(async () => setR(await activarParqueo(p.id, !p.activo)))}>
                      {p.activo ? 'Desactivar' : 'Activar'}
                    </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="sub" style={{ marginTop: 10, fontSize: 13 }}>
          Códigos de establecimiento y punto de venta según el registro en Hacienda. La capacidad es el máximo de vehículos dentro a la vez: al llegar a ese número la caja pide autorización del administrador para emitir otro boleto. Los cambios llegan a las cajas en unos dos minutos.
        </p>
      </div>

      <div className="card" style={{ marginTop: 16, maxWidth: 980 }}>
        <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>Nuevo parqueo</h3>
        <Mensaje r={creado} />
        <FormParqueo accion={accionCrear} enviando={creando} key={creado?.ok ? Date.now() : 'nuevo'} />
      </div>
    </>
  );
}

function FormParqueo({ p, accion, enviando, alTerminar, cancelar }: {
  p?: ParqueoAdmin;
  accion: ((f: FormData) => void) | ((prev: unknown, f: FormData) => Promise<Resultado<unknown>>);
  enviando?: boolean;
  alTerminar?: (r: Resultado<unknown>) => void;
  cancelar?: () => void;
}) {
  const [guardando, iniciar] = useTransition();
  const h = p?.horario ?? { abre: '06:00', cierra: '22:00', dias: [0, 1, 2, 3, 4, 5, 6] };
  const enviar = (f: FormData) => {
    if (alTerminar) iniciar(async () => alTerminar(await (accion as (prev: unknown, f: FormData) => Promise<Resultado<unknown>>)(null, f)));
    else (accion as (f: FormData) => void)(f);
  };
  return (
    <form action={enviar}>
      <div className="row">
        <label className="fld" style={{ flex: '1 1 200px' }}>Nombre<input name="nombre" required minLength={2} defaultValue={p?.nombre} placeholder="Plaza Mundo" /></label>
        {!p && <label className="fld">Identificador<input name="id" placeholder="automático" pattern="[a-z0-9-]{2,24}" style={{ width: 150 }} title="Minúsculas, números y guion" /></label>}
        <label className="fld">Establecimiento<input name="establecimiento" required pattern="[A-Za-z0-9]{4}" defaultValue={p?.establecimiento} placeholder="S004" style={{ width: 110 }} /></label>
        <label className="fld">Punto de venta<input name="puntoVenta" required pattern="[A-Za-z0-9]{4}" defaultValue={p?.puntoVenta ?? 'P001'} style={{ width: 110 }} /></label>
        <label className="fld">Capacidad máxima (vehículos)<input name="capacidad" type="number" required min={1} max={10000} defaultValue={p?.capacidad ?? 100} style={{ width: 170 }} /></label>
      </div>
      <div className="row">
        <label className="fld" style={{ flex: '2 1 320px' }}>Dirección impresa en el DTE<input name="direccion" required minLength={5} defaultValue={p?.direccion} /></label>
        <label className="fld">Teléfono<input name="telefono" defaultValue={p?.telefono} placeholder="2222-0000" style={{ width: 130 }} /></label>
        <label className="fld">Abre<input name="abre" type="time" required defaultValue={h.abre} /></label>
        <label className="fld">Cierra<input name="cierra" type="time" required defaultValue={h.cierra} /></label>
      </div>
      <div className="row">
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <legend style={{ fontSize: 13, color: 'var(--mut)', marginBottom: 4 }}>Días que abre</legend>
          {ORDEN.map((d) => (
            <label key={d} style={{ display: 'flex', gap: 4, alignItems: 'center', fontSize: 14 }}>
              <input type="checkbox" name="dias" value={d} defaultChecked={h.dias.includes(d)} style={{ width: 18, height: 18 }} />
              {DIAS[d]}
            </label>
          ))}
        </fieldset>
        <button className="btn pri" disabled={enviando || guardando} style={{ marginLeft: 'auto' }}>{p ? 'Guardar cambios' : 'Crear parqueo'}</button>
        {cancelar && <button type="button" className="btn" onClick={cancelar}>Cancelar</button>}
      </div>
      <p style={{ margin: 0, fontSize: 13, color: 'var(--mut)' }}>
        Un parqueo nuevo empieza con las tarifas generales; puede darle tarifas propias en Tarifas. Si cierra después de medianoche (por ejemplo 01:00), los vehículos que sigan dentro al cierre pagan la nocturnidad. El horario no cambia boletos ya emitidos.
      </p>
    </form>
  );
}

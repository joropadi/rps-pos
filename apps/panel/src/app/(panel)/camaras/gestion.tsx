'use client';

import { useState, useTransition } from 'react';
import type { Camara, CamaraDatos } from '@/lib/admin';
import { activarCamara, guardarCamara, type Resultado } from '../acciones-admin';
import { Mensaje } from '../mensaje';

type Parqueo = { id: string; nombre: string };
type Caja = { id: string; parqueoId: string };

const FUENTES: Record<CamaraDatos['fuente'], { nombre: string; ayuda: string }> = {
  navegador: { nombre: 'Cámara de la computadora de caja', ayuda: 'La cámara integrada o una USB, elegida en la pantalla de la caja. Ideal para pruebas o carriles sin cámara IP.' },
  usb: { nombre: 'Cámara USB fija', ayuda: 'Una cámara conectada a la computadora de caja que el lector abre directamente. 0 es la primera cámara, 1 la segunda.' },
  ip: { nombre: 'Cámara IP del carril (RTSP)', ayuda: 'El video de la cámara instalada en el carril. Escriba la dirección sin contraseña; la contraseña se configura una sola vez en la computadora de caja.' },
};

const vacia = (parqueoId: string, cajaId: string): CamaraDatos => ({
  parqueoId, cajaId, carril: 'entrada', nombre: '', fuente: 'navegador', dispositivo: 0, url: '', usuario: '', votos: 3, confianza: 0.6, activa: true,
});

const detalle = (c: Camara) => (c.fuente === 'usb' ? `USB ${c.dispositivo}` : c.fuente === 'ip' ? `${c.url}${c.usuario ? ` · usuario ${c.usuario}` : ''}` : 'Elegida en la pantalla de la caja');

export function GestionCamaras({ camaras, cajas, parqueos }: { camaras: Camara[]; cajas: Caja[]; parqueos: Parqueo[] }) {
  const [r, setR] = useState<Resultado<unknown> | null>(null);
  const [form, setForm] = useState<{ id?: string; d: CamaraDatos } | null>(null);
  const [pend, iniciar] = useTransition();
  const nombreParqueo = (id: string) => parqueos.find((p) => p.id === id)?.nombre ?? id;
  const primera = parqueos[0];
  const primeraCaja = (pid: string) => cajas.find((c) => c.parqueoId === pid)?.id ?? '';

  return (
    <>
      <Mensaje r={r} />
      {parqueos.map((p) => {
        const lista = camaras.filter((c) => c.parqueoId === p.id);
        const cajasP = cajas.filter((c) => c.parqueoId === p.id);
        return (
          <div className="card scroll" key={p.id} style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <h3 style={{ margin: 0, fontSize: 16 }}>{p.nombre}</h3>
              <button className="btn" disabled={!cajasP.length} onClick={() => { setR(null); setForm({ d: { ...vacia(p.id, cajasP[0]?.id ?? ''), nombre: `Entrada ${p.nombre}` } }); }}>Agregar cámara</button>
            </div>
            {lista.length ? (
              <table style={{ marginTop: 10 }}>
                <thead>
                  <tr><th>Cámara</th><th>Caja</th><th>Carril</th><th>Tipo</th><th>Detalle</th><th className="n">Lecturas para confirmar</th><th className="n">Confianza mínima</th><th>Estado</th><th></th></tr>
                </thead>
                <tbody>
                  {lista.map((c) => (
                    <tr key={c.id} style={c.activa ? undefined : { opacity: 0.55 }}>
                      <td><b>{c.nombre}</b><br /><small style={{ color: 'var(--mut)' }}>Cambiada {new Date(c.actualizadaEn).toLocaleString('es-SV', { timeZone: 'America/El_Salvador', dateStyle: 'short', timeStyle: 'short' })}{c.actualizadaPor ? ` por ${c.actualizadaPor}` : ''}</small></td>
                      <td style={{ fontFamily: "'Overpass Mono',monospace", fontSize: 13, whiteSpace: 'nowrap' }}>{c.cajaId}</td>
                      <td>{c.carril === 'entrada' ? 'Entrada' : 'Salida'}</td>
                      <td>{FUENTES[c.fuente].nombre}</td>
                      <td style={{ fontSize: 13, minWidth: 160, wordBreak: c.fuente === 'ip' ? 'break-all' : undefined }}>{detalle(c)}</td>
                      <td className="n">{c.votos}</td>
                      <td className="n">{Math.round(c.confianza * 100)} %</td>
                      <td><span className={`tag ${c.activa ? 'ok' : 'bad'}`}>{c.activa ? 'Activa' : 'Inactiva'}</span></td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <button className="btn" style={{ minHeight: 32, padding: '2px 10px' }} onClick={() => { setR(null); const { id, actualizadaEn: _a, actualizadaPor: _p, ...d } = c; setForm({ id, d: { ...d, url: d.url ?? '', usuario: d.usuario ?? '', dispositivo: d.dispositivo ?? 0 } }); }}>Editar</button>{' '}
                        <button className="btn" style={{ minHeight: 32, padding: '2px 10px' }} disabled={pend} onClick={() => iniciar(async () => setR(await activarCamara(c.id, !c.activa)))}>{c.activa ? 'Desactivar' : 'Activar'}</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="sub" style={{ margin: '8px 0 0' }}>{cajasP.length ? 'Sin cámaras configuradas: la caja usa la cámara de la computadora en la entrada.' : 'Este parqueo no tiene cajas activas. Agréguelas en Parqueos.'}</p>
            )}
          </div>
        );
      })}

      {form && (
        <div className="card" style={{ maxWidth: 980 }}>
          <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>{form.id ? `Editar ${form.d.nombre}` : 'Nueva cámara'}</h3>
          <FormCamara
            inicial={form.d}
            parqueos={parqueos}
            cajas={cajas}
            pend={pend}
            nombreParqueo={nombreParqueo}
            cancelar={() => setForm(null)}
            guardar={(d) => iniciar(async () => { const x = await guardarCamara(d, form.id); setR(x); if (x.ok) setForm(null); })}
          />
        </div>
      )}
      {!form && primera && (
        <p className="sub" style={{ fontSize: 13 }}>
          Cada caja tiene a lo sumo una cámara activa por carril. La de entrada llena sola la placa en Boleto de entrada; la de salida, en Salida y cobro. Los cambios llegan a la caja en unos dos minutos; si el lector ya estaba encendido, se reinicia cerrando y abriendo la caja.
          {!primeraCaja(primera.id) && ' Primero agregue cajas en Parqueos.'}
        </p>
      )}
    </>
  );
}

function FormCamara({ inicial, parqueos, cajas, pend, guardar, cancelar }: {
  inicial: CamaraDatos;
  parqueos: Parqueo[];
  cajas: Caja[];
  pend: boolean;
  nombreParqueo: (id: string) => string;
  guardar: (d: CamaraDatos) => void;
  cancelar: () => void;
}) {
  const [d, setD] = useState<CamaraDatos>(inicial);
  const cambia = <K extends keyof CamaraDatos>(k: K, v: CamaraDatos[K]) => setD((x) => ({ ...x, [k]: v }));
  const cajasP = cajas.filter((c) => c.parqueoId === d.parqueoId);
  const conClave = d.fuente === 'ip' && /^[a-z]+:\/\/[^/@\s]*:[^/@\s]*@/i.test(d.url ?? '');
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        guardar({
          ...d,
          dispositivo: d.fuente === 'usb' ? Number(d.dispositivo ?? 0) : null,
          url: d.fuente === 'ip' ? (d.url ?? '').trim() : null,
          usuario: d.fuente === 'ip' ? (d.usuario ?? '').trim() || null : null,
        });
      }}
    >
      <div className="row">
        <label className="fld" style={{ flex: '1 1 220px' }}>Nombre<input required minLength={2} value={d.nombre} onChange={(e) => cambia('nombre', e.target.value)} placeholder="Entrada carril 1" /></label>
        <label className="fld">Parqueo
          <select value={d.parqueoId} onChange={(e) => setD((x) => ({ ...x, parqueoId: e.target.value, cajaId: cajas.find((c) => c.parqueoId === e.target.value)?.id ?? '' }))}>
            {parqueos.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
          </select>
        </label>
        <label className="fld">Caja
          <select value={d.cajaId} onChange={(e) => cambia('cajaId', e.target.value)} required>
            {cajasP.map((c) => <option key={c.id} value={c.id}>{c.id}</option>)}
          </select>
        </label>
        <label className="fld">Carril
          <select value={d.carril} onChange={(e) => cambia('carril', e.target.value as CamaraDatos['carril'])}>
            <option value="entrada">Entrada</option>
            <option value="salida">Salida</option>
          </select>
        </label>
      </div>
      <fieldset style={{ border: 0, padding: 0, margin: '6px 0 10px' }}>
        <legend style={{ fontSize: 13, color: 'var(--mut)', marginBottom: 6 }}>Tipo de cámara</legend>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(240px,1fr))', gap: 8 }}>
          {(Object.keys(FUENTES) as CamaraDatos['fuente'][]).map((f) => (
            <label key={f} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', border: `1.5px solid ${d.fuente === f ? 'var(--pri, #1f6feb)' : 'var(--line)'}`, borderRadius: 10, padding: '8px 10px', cursor: 'pointer' }}>
              <input type="radio" name="fuente" checked={d.fuente === f} onChange={() => cambia('fuente', f)} style={{ marginTop: 3 }} />
              <span><b style={{ fontSize: 14 }}>{FUENTES[f].nombre}</b><br /><small style={{ color: 'var(--mut)' }}>{FUENTES[f].ayuda}</small></span>
            </label>
          ))}
        </div>
      </fieldset>
      {d.fuente === 'usb' && (
        <div className="row"><label className="fld">Número de cámara USB<input type="number" min={0} max={20} required value={d.dispositivo ?? 0} onChange={(e) => cambia('dispositivo', Number(e.target.value))} style={{ width: 120 }} /></label></div>
      )}
      {d.fuente === 'ip' && (
        <>
          <div className="row">
            <label className="fld" style={{ flex: '2 1 360px' }}>Dirección del video (RTSP)<input required value={d.url ?? ''} onChange={(e) => cambia('url', e.target.value)} placeholder="rtsp://192.168.1.50:554/Streaming/Channels/101" /></label>
            <label className="fld">Usuario de la cámara<input value={d.usuario ?? ''} onChange={(e) => cambia('usuario', e.target.value)} placeholder="admin" style={{ width: 160 }} /></label>
          </div>
          {conClave ? (
            <div className="alert bad">Quite la contraseña de la dirección. Por seguridad no se guarda en el sistema: se escribe una sola vez en la computadora de caja (CAMARA_CLAVE).</div>
          ) : (
            <p style={{ margin: '0 0 8px', fontSize: 13, color: 'var(--mut)' }}>La contraseña de la cámara no se guarda aquí: soporte la configura una sola vez en la computadora de caja (CAMARA_CLAVE).</p>
          )}
        </>
      )}
      <div className="row">
        <label className="fld">Lecturas iguales para confirmar<input type="number" min={1} max={10} value={d.votos} onChange={(e) => cambia('votos', Number(e.target.value))} style={{ width: 200 }} /></label>
        <label className="fld">Confianza mínima (%)<input type="number" min={30} max={99} value={Math.round(d.confianza * 100)} onChange={(e) => cambia('confianza', Number(e.target.value) / 100)} style={{ width: 170 }} /></label>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14 }}><input type="checkbox" checked={d.activa} onChange={(e) => cambia('activa', e.target.checked)} style={{ width: 18, height: 18 }} />Activa</label>
        <button className="btn pri" disabled={pend || conClave || !d.cajaId} style={{ marginLeft: 'auto' }}>Guardar cámara</button>
        <button type="button" className="btn" onClick={cancelar}>Cancelar</button>
      </div>
      <p style={{ margin: 0, fontSize: 13, color: 'var(--mut)' }}>
        Más lecturas iguales y más confianza evitan placas mal leídas, pero tardan un poco más en confirmar. Recomendado: 3 lecturas y 60 %; con cámaras de noche o placas sucias, 4 lecturas y 70 %.
      </p>
    </form>
  );
}

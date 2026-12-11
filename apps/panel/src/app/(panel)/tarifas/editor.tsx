'use client';

import { useEffect, useState, useTransition } from 'react';
import type { HorarioParqueo, ResultadoCobro, TablaTarifas, TipoVehiculo } from '@rps/tarifas';
import type { VersionTarifa } from '@/lib/admin';
import { guardarTarifas, probarTarifa, type Resultado } from '../acciones-admin';
import { Mensaje } from '../mensaje';

const TIPOS: { k: TipoVehiculo; n: string; prefijo: string }[] = [
  { k: 'moto', n: 'Moto', prefijo: 'M' },
  { k: 'liviano', n: 'V. liviano', prefijo: 'P' },
  { k: 'camion_pequeno', n: 'Camión pequeño hasta 5 ton', prefijo: 'C (elegir tamaño)' },
  { k: 'camion_grande', n: 'Camión grande 6 ton en adelante', prefijo: 'C (elegir tamaño)' },
];
const dinero = (n: number) => `$${n.toFixed(2)}`;
const entrada: React.CSSProperties = { width: 90, minHeight: 40, textAlign: 'right', fontSize: 16, border: '1px solid var(--line)', borderRadius: 6, background: 'var(--bg)', padding: '0 8px' };
const fechaHora = (iso: string) => new Date(iso).toLocaleString('es-SV', { timeZone: 'America/El_Salvador', dateStyle: 'short', timeStyle: 'short' });

/** Hoy en El Salvador a una hora dada, como ISO con zona. */
function hoyA(hora: string, diaSiguiente = false): string {
  const d = new Date(Date.now() - 6 * 3_600_000 + (diaSiguiente ? 86_400_000 : 0)).toISOString().slice(0, 10);
  return `${d}T${hora}:00-06:00`;
}

export function EditorTarifas({ parqueo, vigente, versiones, nombres }: {
  parqueo: { id: string; nombre: string; horario: HorarioParqueo };
  vigente: TablaTarifas;
  versiones: VersionTarifa[];
  nombres: Record<string, string>;
}) {
  const [t, setT] = useState<TablaTarifas>(vigente);
  const [alcance, setAlcance] = useState<'parqueo' | 'todos'>('parqueo');
  const [cuando, setCuando] = useState<'ahora' | 'programar'>('ahora');
  const [desde, setDesde] = useState('');
  const [r, setR] = useState<Resultado<unknown> | null>(null);
  const [pend, iniciar] = useTransition();
  const [prueba, setPrueba] = useState({ tipo: 'liviano' as TipoVehiculo, entrada: '18:30', salida: '20:10', perdido: false });
  const [calc, setCalc] = useState<Resultado<ResultadoCobro> | null>(null);
  const cambio = JSON.stringify([t.porTipo, t.boletoPerdido, t.nocturnidad, t.minutosGracia]) !== JSON.stringify([vigente.porTipo, vigente.boletoPerdido, vigente.nocturnidad, vigente.minutosGracia]);

  useEffect(() => {
    const e = hoyA(prueba.entrada);
    const s = hoyA(prueba.salida, prueba.salida <= prueba.entrada);
    void probarTarifa({ tabla: t, horario: parqueo.horario, tipo: prueba.tipo, entrada: e, salida: s, boletoPerdido: prueba.perdido }).then(setCalc);
  }, [t, prueba, parqueo.horario]);

  const num = (v: string) => Math.max(0, Math.round(Number(v) * 100) / 100);
  const setTipo = (k: TipoVehiculo, campo: 'diurna' | 'nocturna', v: string) => setT({ ...t, porTipo: { ...t.porTipo, [k]: { ...t.porTipo[k], [campo]: num(v) } } });

  return (
    <>
      <div className="card" style={{ maxWidth: 820 }}>
        <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>Tabla de {parqueo.nombre}</h3>
        <Mensaje r={r} />
        <div className="scroll">
          <table>
            <thead>
              <tr><th>Tipo de vehículo</th><th className="n">Diurna (6:00–18:59)</th><th className="n">Nocturna (desde 19:00)</th></tr>
            </thead>
            <tbody>
              {TIPOS.map((x) => (
                <tr key={x.k}>
                  <td>{x.n}<br /><small style={{ color: 'var(--mut)' }}>Prefijo de placa {x.prefijo}</small></td>
                  <td className="n"><input aria-label={`${x.n} diurna`} type="number" step="0.05" min="0" value={t.porTipo[x.k].diurna} onChange={(e) => setTipo(x.k, 'diurna', e.target.value)} style={entrada} /></td>
                  <td className="n"><input aria-label={`${x.n} nocturna`} type="number" step="0.05" min="0" value={t.porTipo[x.k].nocturna} onChange={(e) => setTipo(x.k, 'nocturna', e.target.value)} style={entrada} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="row" style={{ marginTop: 14 }}>
          <label className="fld">Boleto perdido<input type="number" step="0.5" min="0" value={t.boletoPerdido} onChange={(e) => setT({ ...t, boletoPerdido: num(e.target.value) })} /></label>
          <label className="fld">Nocturnidad (19:00 a 6:00)<input type="number" step="0.5" min="0" value={t.nocturnidad} onChange={(e) => setT({ ...t, nocturnidad: num(e.target.value) })} /></label>
          <label className="fld">Tiempo de gracia (min)<input type="number" min="0" max="120" value={t.minutosGracia} onChange={(e) => setT({ ...t, minutosGracia: Math.trunc(num(e.target.value)) })} /></label>
          <label className="fld">Cambio a nocturna<input value={`${t.inicioNocturno}:00`} readOnly /></label>
        </div>
        <div className="row">
          <label className="fld">Aplicar a
            <select value={alcance} onChange={(e) => setAlcance(e.target.value as 'parqueo' | 'todos')}>
              <option value="parqueo">Solo {parqueo.nombre}</option>
              <option value="todos">Todos los parqueos</option>
            </select>
          </label>
          <label className="fld">Desde
            <select value={cuando} onChange={(e) => setCuando(e.target.value as 'ahora' | 'programar')}>
              <option value="ahora">Desde ahora</option>
              <option value="programar">Desde una fecha y hora</option>
            </select>
          </label>
          {cuando === 'programar' && <label className="fld">Fecha y hora<input type="datetime-local" value={desde} onChange={(e) => setDesde(e.target.value)} /></label>}
          <button
            className="btn pri"
            disabled={pend || !cambio || (cuando === 'programar' && !desde)}
            onClick={() =>
              iniciar(async () => {
                const x = await guardarTarifas({
                  porTipo: t.porTipo,
                  boletoPerdido: t.boletoPerdido,
                  nocturnidad: t.nocturnidad,
                  minutosGracia: t.minutosGracia,
                  desde: cuando === 'programar' ? `${desde}:00-06:00` : undefined,
                  parqueoId: alcance === 'todos' ? null : parqueo.id,
                  nombreParqueo: parqueo.nombre,
                });
                setR(x);
              })
            }
          >
            Guardar tarifas
          </button>
          {cambio ? <span style={{ fontSize: 14, color: 'var(--warn)', paddingBottom: 12 }}>Cambios sin guardar</span> : null}
        </div>
        {alcance === 'todos' && <div className="alert">Esta tabla reemplazará, desde la fecha elegida, las tarifas de todos los parqueos, incluidas las propias de cada uno. Después puede volver a ajustar un parqueo en particular.</div>}

        <h3 style={{ margin: '22px 0 6px', fontSize: 15 }}>Probar el cálculo</h3>
        <p style={{ margin: '0 0 10px', fontSize: 13, color: 'var(--mut)' }}>Usa la tabla de arriba aunque no esté guardada, con el horario de {parqueo.nombre}.</p>
        <div className="row">
          <label className="fld">Tipo
            <select value={prueba.tipo} onChange={(e) => setPrueba({ ...prueba, tipo: e.target.value as TipoVehiculo })}>
              {TIPOS.map((x) => <option key={x.k} value={x.k}>{x.n}</option>)}
            </select>
          </label>
          <label className="fld">Entrada<input type="time" value={prueba.entrada} onChange={(e) => setPrueba({ ...prueba, entrada: e.target.value })} /></label>
          <label className="fld">Salida<input type="time" value={prueba.salida} onChange={(e) => setPrueba({ ...prueba, salida: e.target.value })} /></label>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44, fontSize: 14, cursor: 'pointer' }}>
            <input type="checkbox" checked={prueba.perdido} onChange={(e) => setPrueba({ ...prueba, perdido: e.target.checked })} style={{ width: 20, height: 20 }} />
            Boleto perdido
          </label>
        </div>
        {calc && !calc.ok && <div className="alert bad">{calc.error}</div>}
        {calc?.ok && calc.datos && (
          <table className="brk">
            <tbody>
              {calc.datos.lineas.map((l, i) => (
                <tr key={i}><td>{l.concepto}{l.cantidad > 1 ? ` × ${l.cantidad}` : ''}</td><td className="n">{dinero(l.total)}</td></tr>
              ))}
              <tr><td><b>Total</b> <small style={{ color: 'var(--mut)' }}>({calc.datos.horasCobradas} h cobradas, IVA incluido)</small></td><td className="n"><b>{dinero(calc.datos.total)}</b></td></tr>
            </tbody>
          </table>
        )}
      </div>

      <div className="card scroll" style={{ maxWidth: 820, marginTop: 16 }}>
        <h3 style={{ margin: '0 0 8px', fontSize: 15 }}>Historial de {parqueo.nombre}</h3>
        <table>
          <thead>
            <tr><th>Vigente desde</th><th>Aplica a</th><th className="n">Moto</th><th className="n">Liviano</th><th className="n">Camión ≤5 t</th><th className="n">Camión ≥6 t</th><th className="n">Perdido</th><th className="n">Nocturnidad</th><th className="n">Gracia</th><th>Por</th></tr>
          </thead>
          <tbody>
            {versiones.map((v) => {
              const p = v.tabla.porTipo;
              const futuro = new Date(v.desde).getTime() > Date.now();
              return (
                <tr key={v.id}>
                  <td>{fechaHora(v.desde)} {futuro ? <span className="tag warn">Programada</span> : null}</td>
                  <td>{v.parqueoId ? nombres[v.parqueoId] ?? v.parqueoId : 'Todos'}</td>
                  {(['moto', 'liviano', 'camion_pequeno', 'camion_grande'] as const).map((k) => (
                    <td key={k} className="n">{dinero(p[k].diurna)} / {dinero(p[k].nocturna)}</td>
                  ))}
                  <td className="n">{dinero(v.tabla.boletoPerdido)}</td>
                  <td className="n">{dinero(v.tabla.nocturnidad)}</td>
                  <td className="n">{v.tabla.minutosGracia} min</td>
                  <td>{v.creadoPor}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

import { exigir } from '@/lib/acceso';
import { intentar } from '@/lib/central';
import { dinero, fechaHora } from '@/lib/formato';
import { operacion, type EventoCaja } from '@/lib/operacion';
import { leerMes, opcionesMes } from '@/lib/periodo';
import { Aviso } from '../encabezado';
import { SelectorMes } from '../operacion-ui';

function Detalle({ titulo, eventos }: { titulo: string; eventos: EventoCaja[] }) {
  if (!eventos.length) return null;
  return (
    <details style={{ marginTop: 8 }}>
      <summary style={{ cursor: 'pointer' }}>{titulo} ({eventos.length})</summary>
      <table style={{ marginTop: 6 }}>
        <thead><tr><th>Fecha</th><th>Cajero</th><th>Autorizó</th><th>Detalle</th><th className="n">Monto</th></tr></thead>
        <tbody>
          {eventos.slice(0, 200).map((e, i) => (
            <tr key={i}><td>{fechaHora(e.momento)}</td><td>{e.usuario}</td><td>{e.autorizadoPor ?? '—'}</td><td>{String(e.detalle.motivo ?? e.detalle.boleto ?? '')}{e.detalle.placa ? ` · ${String(e.detalle.placa)}` : ''}</td><td className="n">{e.monto === null ? '' : dinero(e.monto)}</td></tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

export default async function Control({ searchParams }: { searchParams: Promise<{ periodo?: string }> }) {
  await exigir('control');
  const periodo = leerMes((await searchParams).periodo, new Date(), 'actual');
  const { datos, error } = await intentar(() => operacion.control(periodo));
  return (
    <>
      <h1>Control de operación</h1>
      <p className="sub">Diferencias por cajero, cortesías, anulaciones, boletos perdidos y depurados, retiros y autorizaciones del mes</p>
      <SelectorMes periodo={periodo} opciones={opcionesMes()} extra={<span><a className="btn" href={`/descargar/control?periodo=${periodo}&formato=xlsx`}>Excel</a> <a className="btn" href={`/descargar/control?periodo=${periodo}&formato=pdf`}>PDF</a></span>} />
      <Aviso error={error} />
      {datos?.parqueos.map((c) => (
        <section key={c.parqueo.id} className="card scroll" style={{ marginBottom: 16 }}>
          <h2 style={{ margin: '0 0 10px', fontSize: 18 }}>{c.parqueo.nombre}</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 10, marginBottom: 12 }}>
            {[
              ['Cortesías', `${c.cortesias.cantidad}`, dinero(c.cortesias.monto)],
              ['Convenios', `${c.convenios.cantidad}`, dinero(c.convenios.monto)],
              ['Anulaciones', `${c.anulaciones.cantidad}`, dinero(c.anulaciones.monto)],
              ['Boletos perdidos', `${c.boletosPerdidos}`, 'cobrados con recargo'],
              ['Boletos anulados', `${c.boletosAnulados.cantidad}`, 'emitidos por error'],
              ['Boletos depurados', `${c.depuraciones.cantidad}`, 'sin vehículo en el parqueo'],
              ['Retiros parciales', `${c.retiros.cantidad}`, dinero(c.retiros.monto)],
              ['Egresos de caja', `${c.egresos.cantidad}`, dinero(c.egresos.monto)],
              ['Reimpresiones', `${c.reimpresiones.cantidad}`, 'boletos y facturas'],
              ['Entradas con sobrecupo', `${c.sobrecupos.cantidad}`, 'autorizadas'],
              ['Fondos distintos', `${c.fondosDiferentes.cantidad}`, 'al abrir turno'],
              ['Cierres forzados', `${c.cierresForzados}`, 'desde el panel'],
            ].map(([t, v, s]) => (
              <div key={t} style={{ border: '1px solid var(--line)', borderRadius: 10, padding: '8px 12px' }}>
                <div style={{ fontSize: 12.5, color: 'var(--mut)' }}>{t}</div>
                <div style={{ fontSize: 20, fontWeight: 800 }}>{v}</div>
                <div style={{ fontSize: 12.5, color: 'var(--mut)' }}>{s}</div>
              </div>
            ))}
          </div>
          <h3 style={{ fontSize: 15, margin: '0 0 6px' }}>Diferencias de caja por cajero</h3>
          <table>
            <thead><tr><th>Cajero</th><th className="n">Turnos</th><th className="n">Con diferencia</th><th className="n">Faltantes</th><th className="n">Sobrantes</th><th className="n">Neto</th></tr></thead>
            <tbody>
              {c.diferenciasPorCajero.map((x) => (
                <tr key={x.cajero}><td>{x.cajero}</td><td className="n">{x.turnos}</td><td className="n">{x.conDiferencia}</td><td className="n" style={{ color: x.faltantes ? 'var(--bad)' : undefined }}>{dinero(x.faltantes)}</td><td className="n">{dinero(x.sobrantes)}</td><td className="n"><b>{dinero(x.neto)}</b></td></tr>
              ))}
              {!c.diferenciasPorCajero.length && <tr><td colSpan={6} className="empty">Sin cierres en el mes.</td></tr>}
            </tbody>
          </table>
          {c.autorizaciones.length > 0 && <p className="sub" style={{ margin: '10px 0 0' }}>Autorizaciones de supervisores: {c.autorizaciones.map((a) => `${a.nombre} (${a.cantidad})`).join(' · ')}</p>}
          <Detalle titulo="Cortesías" eventos={c.cortesias.detalle} />
          <Detalle titulo="Anulaciones" eventos={c.anulaciones.detalle} />
          <Detalle titulo="Boletos anulados" eventos={c.boletosAnulados.detalle} />
          <Detalle titulo="Boletos depurados" eventos={c.depuraciones.detalle} />
        </section>
      ))}
    </>
  );
}

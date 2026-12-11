import { exigir } from '@/lib/acceso';
import { intentar } from '@/lib/central';
import { hoyLocal, sumarDias } from '@/lib/fechas';
import { dinero, fechaHora, hora } from '@/lib/formato';
import { operacion } from '@/lib/operacion';
import { Aviso } from '../encabezado';
import { AprobarJornada, Depositos, RevisionTurno, SelectorFecha } from '../operacion-ui';

const ok = (n: number) => (Math.abs(n) < 0.005 ? 'var(--ok)' : 'var(--bad)');

export default async function CierreDiario({ searchParams }: { searchParams: Promise<{ fecha?: string }> }) {
  await exigir('cierre-diario');
  const hoy = hoyLocal();
  const p = await searchParams;
  const fecha = p.fecha && /^\d{4}-\d{2}-\d{2}$/.test(p.fecha) && p.fecha <= hoy ? p.fecha : sumarDias(hoy, -1);
  const [{ datos, error }, est] = await Promise.all([intentar(() => operacion.jornada(fecha)), intentar(() => operacion.estadoCierres(sumarDias(hoy, -14), sumarDias(hoy, -1)))]);
  const faltan = (est.datos?.parqueos ?? []).map((x) => ({ nombre: x.nombre, dias: x.pendientes })).filter((x) => x.dias.length);
  return (
    <>
      <h1>Cierre diario</h1>
      <p className="sub">Cada parqueo por separado: turnos y cajas de la jornada, efectivo a depositar, tarjetas contra el cierre de lote y aprobación del supervisor</p>
      <SelectorFecha fecha={fecha} max={hoy} />
      {faltan.length > 0 && (
        <div className="alert">
          Jornadas de los últimos 14 días sin aprobar: {faltan.map((x) => `${x.nombre} (${x.dias.length}: ${x.dias.slice(-4).map((d) => d.slice(5)).join(', ')}${x.dias.length > 4 ? '…' : ''})`).join(' · ')}
        </div>
      )}
      <Aviso error={error} />
      {datos?.parqueos.map((j) => {
        const aprobado = j.cierre?.estado === 'aprobado';
        return (
          <section key={j.parqueo.id} className="card" style={{ marginBottom: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <h2 style={{ margin: 0, fontSize: 19 }}>{j.parqueo.nombre}</h2>
              {aprobado ? (
                <span className="tag ok">Aprobado por {j.cierre!.aprobadoPor} · {fechaHora(j.cierre!.aprobadoEn)}</span>
              ) : j.cierre?.estado === 'reabierto' ? (
                <span className="tag warn">Reabierto por {j.cierre.reabiertoPor}: {j.cierre.motivoReapertura}</span>
              ) : (
                <span className="tag warn">Pendiente de aprobación</span>
              )}
            </div>
            {j.cierre?.comentario && <p className="sub" style={{ margin: '6px 0 0' }}>Comentario: {j.cierre.comentario}</p>}
            {j.bloqueos.length > 0 && !aprobado && (
              <div className="alert bad" style={{ marginTop: 10 }}>
                <b>No se puede aprobar todavía:</b>
                <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>{j.bloqueos.map((b) => <li key={b}>{b}</li>)}</ul>
              </div>
            )}
            <div className="kp" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 10, margin: '12px 0' }}>
              {[
                ['Ventas', dinero(j.ventas.total), `${j.ventas.documentos} documentos`],
                ['Efectivo', dinero(j.ventas.efectivo), `Tarjeta ${dinero(j.ventas.tarjeta)}`],
                ['A depositar', dinero(j.efectivo.aDepositar), `Retiros ${dinero(j.efectivo.retiros)} · fondo que queda ${dinero(j.efectivo.fondoQueda)}`],
                ['Depositado', dinero(j.efectivo.depositado), `Diferencia ${dinero(j.efectivo.diferenciaDeposito)}`, ok(j.efectivo.diferenciaDeposito)],
                ['Tarjetas: lotes', dinero(j.tarjetas.lotes), `Diferencia ${dinero(j.tarjetas.diferencia)}`, ok(j.tarjetas.diferencia)],
                ['Diferencias de caja', dinero(j.efectivo.diferencias), `${j.revision.pendientes} por revisar · ${j.revision.observados} observadas`, ok(j.efectivo.diferencias)],
              ].map(([t, v, s, color]) => (
                <div key={t} style={{ border: '1px solid var(--line)', borderRadius: 10, padding: '10px 12px' }}>
                  <div style={{ fontSize: 12.5, color: 'var(--mut)' }}>{t}</div>
                  <div style={{ fontSize: 21, fontWeight: 800 }}>{v}</div>
                  <div style={{ fontSize: 12.5, color: color ?? 'var(--mut)' }}>{s}</div>
                </div>
              ))}
            </div>
            <p className="sub" style={{ margin: '0 0 8px' }}>
              {j.ventas.creditosFiscales} créditos fiscales · {j.ventas.sinDte} salidas sin cobro (abonados y cortesías) · descuentos {dinero(j.ventas.descuentos.total)} en {j.ventas.descuentos.documentos} cobros · {j.ventas.anuladas.documentos} anuladas por {dinero(j.ventas.anuladas.total)}
              {j.contingencia.enCola + j.contingencia.sinTransmitir > 0 && <> · <b style={{ color: 'var(--bad)' }}>{j.contingencia.enCola + j.contingencia.sinTransmitir} DTE en contingencia</b></>}
            </p>
            <div className="scroll">
              <table>
                <thead>
                  <tr><th>Caja</th><th>Cajero</th><th>Turno</th><th className="n">Ventas</th><th className="n">Efectivo</th><th className="n">Tarjeta</th><th className="n">Retiros</th><th className="n">Declarado</th><th className="n">Fondo que queda</th><th className="n">Diferencia</th><th>Revisión</th></tr>
                </thead>
                <tbody>
                  {j.abiertos.map((a) => (
                    <tr key={a.cajaId}><td>{a.cajaId}</td><td>{a.cajero}</td><td colSpan={9}><span className="tag bad">Turno abierto desde {fechaHora(a.abiertoEn)}</span> <small style={{ color: 'var(--mut)' }}>(cierre forzado en Estado del sistema)</small></td></tr>
                  ))}
                  {j.turnos.map((t) => (
                    <tr key={t.id}>
                      <td>{t.cajaId}</td>
                      <td>{t.cajero}{t.cerradoPor && <> <span className="tag warn">Forzado por {t.cerradoPor}</span></>}{t.autorizadoPor && t.contingenciaTraspasada > 0 && <> <span className="tag warn">Cola autorizada</span></>}</td>
                      <td>{hora(t.abiertoEn)}–{hora(t.cerradoEn)}</td>
                      <td className="n">{dinero(t.totalVentas)}</td>
                      <td className="n">{dinero(t.efectivo)}</td>
                      <td className="n">{dinero(t.tarjeta)}</td>
                      <td className="n">{dinero(t.retiros)}</td>
                      <td className="n">{dinero(t.declarado)}</td>
                      <td className="n">{t.fondoQueda === null ? '—' : dinero(t.fondoQueda)}</td>
                      <td className="n" style={{ color: ok(t.diferencia) }} title={t.justificacion ?? undefined}>{dinero(t.diferencia)}{t.justificacion && <div style={{ fontSize: 12, color: 'var(--mut)', maxWidth: 220, whiteSpace: 'normal' }}>{t.justificacion}</div>}</td>
                      <td><RevisionTurno id={t.id} estado={t.revisionEstado} revisadoPor={t.revisadoPor} comentario={t.comentarioRevision} puede={!aprobado && !j.periodoCerrado} /></td>
                    </tr>
                  ))}
                  {!j.turnos.length && !j.abiertos.length && <tr><td colSpan={11} className="empty">Sin turnos en esta jornada.</td></tr>}
                </tbody>
              </table>
            </div>
            <Depositos parqueoId={j.parqueo.id} fecha={fecha} bloqueado={aprobado || j.periodoCerrado} depositos={j.depositos} lotes={j.lotes} />
            <div style={{ marginTop: 14 }}>
              {!j.periodoCerrado && <AprobarJornada parqueoId={j.parqueo.id} fecha={fecha} puede={j.puedeAprobar} aprobado={aprobado} descuadre={j.efectivo.diferenciaDeposito !== 0 || j.tarjetas.diferencia !== 0} />}
              {j.periodoCerrado && <p className="sub">El período {fecha.slice(0, 7)} está cerrado.</p>}
            </div>
          </section>
        );
      })}
    </>
  );
}

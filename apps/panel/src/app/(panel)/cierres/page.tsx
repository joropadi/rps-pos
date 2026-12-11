import { exigir } from '@/lib/acceso';
import { RevisionTurno } from '../operacion-ui';
import { intentar, reporte } from '@/lib/central';
import { dinero, fecha, hora } from '@/lib/formato';
import { leerFiltro } from '@/lib/periodo';
import { Aviso, Encabezado } from '../encabezado';

export default async function Cierres({ searchParams }: { searchParams: Promise<{ periodo?: string; parqueo?: string; cajero?: string }> }) {
  const s = await exigir('cierres');
  const puedeRevisar = s.rol === 'Administrador' || s.rol === 'Supervisor';
  const f = leerFiltro(await searchParams);
  const { datos, error } = await intentar(() => reporte.cierres(f));
  const turnos = datos?.turnos ?? [];
  const conDiferencia = turnos.filter((t) => t.diferencia !== 0).length;
  return (
    <>
      <Encabezado titulo="Cierres de caja" sub="Un corte por turno y cajero; diferencias entre efectivo declarado y sistema" filtro={f} exportar="cierres" />
      <Aviso error={error} />
      {datos && (
        <div className="card scroll">
          {datos.abiertos.length > 0 && (
            <div className="alert" style={{ marginTop: 0 }}>
              {datos.abiertos.map((a) => (
                <div key={a.cajaId}>
                  <b>Turno abierto</b> en {a.parqueo.nombre} ({a.cajaId}): {a.cajero} desde las {hora(a.abiertoEn)}, {a.documentos} cobros por {dinero(a.total)} hasta las {hora(a.reportadoEn)}.
                </div>
              ))}
            </div>
          )}
          {turnos.length ? (
            <>
              <p style={{ margin: '0 0 10px' }}>
                {turnos.length} cortes en el período; {conDiferencia} con diferencia.
              </p>
              <table>
                <thead>
                  <tr><th>Fecha</th><th>Parqueo</th><th>Cajero</th><th>Turno</th><th className="n">Docs.</th><th className="n">Sistema</th><th className="n">Efectivo</th><th className="n">Tarjeta</th><th className="n">Retiros</th><th className="n">Efectivo declarado</th><th className="n">Diferencia</th><th>Revisión</th></tr>
                </thead>
                <tbody>
                  {turnos.slice(0, 300).map((t) => (
                    <tr key={t.id}>
                      <td>{fecha(t.fecha)}</td>
                      <td>{t.parqueo.nombre}</td>
                      <td>
                        {t.cajero}
                        {t.autorizadoPor && t.contingenciaTraspasada > 0 && <> <span className="tag warn">Cola autorizada</span></>}
                        {t.cerradoPor && <> <span className="tag warn">Forzado por {t.cerradoPor}</span></>}
                      </td>
                      <td>{hora(t.abiertoEn)}–{hora(t.cerradoEn)}</td>
                      <td className="n">{t.documentos}</td>
                      <td className="n">{dinero(t.totalVentas)}</td>
                      <td className="n">{dinero(t.totalEfectivo)}</td>
                      <td className="n">{dinero(t.totalTarjeta)}</td>
                      <td className="n">{dinero(t.retiros ?? 0)}</td>
                      <td className="n">{dinero(t.declarado - t.fondo)}</td>
                      <td className="n" style={{ color: t.diferencia ? 'var(--bad)' : 'var(--ok)' }} title={t.justificacion ?? undefined}>{dinero(t.diferencia)}{t.justificacion && <div style={{ fontSize: 12, color: 'var(--mut)', whiteSpace: 'normal', maxWidth: 220 }}>{t.justificacion}</div>}</td>
                      <td><RevisionTurno id={t.id} estado={t.revisionEstado ?? 'no_requiere'} revisadoPor={t.revisadoPor ?? null} comentario={t.comentarioRevision ?? null} puede={puedeRevisar} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {turnos.length > 300 && <p className="sub" style={{ marginTop: 8 }}>Mostrando 300 de {turnos.length} cortes.</p>}
            </>
          ) : (
            <p className="vacio">Sin cierres de caja en el período.</p>
          )}
        </div>
      )}
    </>
  );
}

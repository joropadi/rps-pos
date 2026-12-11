import { exigir } from '@/lib/acceso';
import { intentar, reporte } from '@/lib/central';
import { fechaHora, hora } from '@/lib/formato';
import { leerFiltro } from '@/lib/periodo';
import { Aviso, Encabezado } from '../encabezado';

export default async function Contingencia({ searchParams }: { searchParams: Promise<{ periodo?: string; parqueo?: string; cajero?: string }> }) {
  await exigir('contingencia');
  const f = leerFiltro(await searchParams);
  const { datos, error } = await intentar(() => reporte.contingencia(f));
  const ev = datos?.eventos ?? [];
  const pendientes = ev.reduce((a, e) => a + e.pendientes, 0);
  return (
    <>
      <Encabezado titulo="Contingencia DTE" sub="Eventos en que se emitieron DTE sin respuesta de Hacienda y su transmisión posterior" filtro={f} exportar="contingencia" />
      <Aviso error={error} />
      {datos && (
        <div className="card scroll">
          {datos.enColaLocal.length > 0 && (
            <div className="alert bad">
              {datos.enColaLocal.map((c) => (
                <div key={c.cajaId}>{c.documentos} DTE de {c.parqueo.nombre} siguen en la cola local de la caja {c.cajaId} (reportado a las {hora(c.reportadoEn)}).</div>
              ))}
            </div>
          )}
          {pendientes > 0 && <div className="alert">{pendientes} DTE siguen pendientes de transmitir a Hacienda.</div>}
          <table>
            <thead>
              <tr><th>Parqueo</th><th>Inicio</th><th>Fin</th><th>Motivo</th><th className="n">DTE emitidos</th><th>Transmitido</th><th>Estado</th></tr>
            </thead>
            <tbody>
              {ev.length ? (
                ev.map((e) => (
                  <tr key={e.parqueo.id + e.inicio}>
                    <td>{e.parqueo.nombre}</td>
                    <td>{fechaHora(e.inicio)}</td>
                    <td>{hora(e.fin)}</td>
                    <td>{e.motivo}</td>
                    <td className="n">{e.documentos}</td>
                    <td>{e.transmitidaEn ? fechaHora(e.transmitidaEn) : '—'}</td>
                    <td>{e.pendientes ? <span className="tag warn">{e.pendientes} pendientes</span> : <span className="tag ok">Lote aceptado</span>}</td>
                  </tr>
                ))
              ) : (
                <tr><td colSpan={7} className="empty">Sin eventos en el período.</td></tr>
              )}
            </tbody>
          </table>
          <p className="sub" style={{ marginTop: 10 }}>Regla aplicada: evento de contingencia en 24 h y DTE en 72 h, lotes de hasta 100 documentos.</p>
        </div>
      )}
    </>
  );
}

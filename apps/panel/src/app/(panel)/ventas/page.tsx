import { ErrorCentral, reporteVentas, type ReporteParqueo, type ReporteVentas } from '@/lib/central';
import { dinero, fechaCorta, rangoDesdeParametros } from '@/lib/fechas';

const COLORES: Record<string, string> = { octava: 'var(--s1)', cruzroja: 'var(--s2)' };

function Parqueo({ r }: { r: ReporteParqueo }) {
  const max = Math.max(1, ...r.dias.map((d) => d.total));
  const color = COLORES[r.parqueo.id] ?? 'var(--s1)';
  const operados = r.dias.filter((d) => d.documentos > 0).length;
  const observadas = r.dias.reduce((a, d) => a + d.observadas, 0);
  const contingencia = r.dias.reduce((a, d) => a + d.contingencia, 0);
  return (
    <section className="card parqueo">
      <h2>
        <i style={{ background: color }} />
        {r.parqueo.nombre}
      </h2>
      <div className="kpis">
        <div><b>{dinero(r.totales.total)}</b><span>Ventas con IVA</span></div>
        <div><b>{r.totales.documentos.toLocaleString('en-US')}</b><span>Documentos</span></div>
        <div><b>{dinero(r.totales.documentos ? r.totales.total / r.totales.documentos : 0)}</b><span>Tiquete promedio</span></div>
        <div><b>{operados ? Math.round(r.totales.documentos / operados) : 0}</b><span>Documentos por día operado</span></div>
        <div><b>{observadas}</b><span>Ventas observadas</span></div>
        <div><b>{contingencia}</b><span>DTE en contingencia</span></div>
      </div>
      {r.dias.length > 0 ? (
        <>
          <div className="barras" role="img" aria-label={`Ventas diarias de ${r.parqueo.nombre}`}>
            {r.dias.map((d) => (
              <div key={d.fecha} title={`${fechaCorta(d.fecha)}: ${dinero(d.total)}`} style={{ height: `${(d.total / max) * 100}%`, background: color }} />
            ))}
          </div>
          <div className="eje">
            <span>{fechaCorta(r.dias[0]!.fecha)}</span>
            <span>Máx. {dinero(max)}</span>
            <span>{fechaCorta(r.dias.at(-1)!.fecha)}</span>
          </div>
          <div className="scroll">
            <table>
              <thead>
                <tr><th>Fecha</th><th className="n">Docs.</th><th className="n">Gravadas</th><th className="n">IVA</th><th className="n">Total</th></tr>
              </thead>
              <tbody>
                {[...r.dias].reverse().map((d) => (
                  <tr key={d.fecha}>
                    <td>{d.fecha}</td>
                    <td className="n">{d.documentos}</td>
                    <td className="n">{dinero(d.gravada)}</td>
                    <td className="n">{dinero(d.iva)}</td>
                    <td className="n">{dinero(d.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <p className="sub">Sin ventas en el período.</p>
      )}
    </section>
  );
}

export default async function Ventas({ searchParams }: { searchParams: Promise<{ desde?: string; hasta?: string; parqueo?: string }> }) {
  const p = await searchParams;
  const { desde, hasta } = rangoDesdeParametros(p);
  const parqueo = p.parqueo === 'octava' || p.parqueo === 'cruzroja' ? p.parqueo : undefined;
  let reporte: ReporteVentas | null = null;
  let error: string | null = null;
  try {
    reporte = await reporteVentas(desde, hasta, parqueo);
  } catch (e) {
    error = e instanceof ErrorCentral ? e.message : 'Error al cargar el reporte.';
  }
  return (
    <>
      <h1>Ventas por parqueo</h1>
      <p className="sub">Cada parqueo se muestra por separado. Montos con IVA incluido, por fecha de operación.</p>
      <form className="filtros card">
        <label>Desde<input type="date" name="desde" defaultValue={desde} /></label>
        <label>Hasta<input type="date" name="hasta" defaultValue={hasta} /></label>
        <label>
          Parqueo
          <select name="parqueo" defaultValue={parqueo ?? ''}>
            <option value="">Ambos, por separado</option>
            <option value="octava">La Octava</option>
            <option value="cruzroja">Cruz Roja</option>
          </select>
        </label>
        <button className="btn">Consultar</button>
      </form>
      {error && <div className="aviso">{error}</div>}
      {reporte && (
        <div className="parqueos">
          {reporte.parqueos.map((r) => (
            <Parqueo key={r.parqueo.id} r={r} />
          ))}
        </div>
      )}
    </>
  );
}

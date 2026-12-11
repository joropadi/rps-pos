import { exigir } from '@/lib/acceso';
import { coloresParqueos, intentar, reporte } from '@/lib/central';
import { dinero, dineroKpi, entero, fechaCorta } from '@/lib/formato';
import { leerFiltro } from '@/lib/periodo';
import { Grafico } from '../../componentes';
import { Aviso, Encabezado } from '../encabezado';

const CORTO: Record<string, string> = { moto: 'Moto', liviano: 'V. liviano', camion_pequeno: 'Camión ≤5 ton', camion_grande: 'Camión ≥6 ton' };

export default async function PanelVentas({ searchParams }: { searchParams: Promise<{ periodo?: string; parqueo?: string; cajero?: string }> }) {
  await exigir('ventas');
  const f = leerFiltro(await searchParams);
  const color = await coloresParqueos();
  const { datos, error } = await intentar(() => reporte.resumen(f));
  const ps = datos?.parqueos ?? [];
  return (
    <>
      <Encabezado titulo="Panel de ventas" sub="Ventas facturadas por parqueo; cada parqueo se muestra por separado" filtro={f} exportar="ventas" />
      <Aviso error={error} />
      {datos && (
        <>
          <div className={`kp${ps.length === 1 ? ' one' : ''}`}>
            {ps.map(({ parqueo, kpis: k }) => (
              <div className="card" key={parqueo.id}>
                <h3>
                  <i style={{ background: `var(--${color(parqueo.id)})` }} />
                  {parqueo.nombre}
                </h3>
                <div className="kv">
                  <div>
                    <b>{dineroKpi(k.total)}</b>
                    <span>Ventas</span>
                    <em>{k.variacion === null ? ' ' : `${k.variacion > 0 ? '+' : ''}${k.variacion.toFixed(1)} % vs período anterior`}</em>
                  </div>
                  <div>
                    <b>{entero(k.documentos)}</b>
                    <span>Tiquetes facturados</span>
                    <em>{k.documentosPorDia} por día operado</em>
                  </div>
                  <div>
                    <b>{dinero(k.ticketPromedio)}</b>
                    <span>Tiquete promedio</span>
                  </div>
                  <div>
                    <b>{k.estadiaPromedioHoras.toFixed(1)} h</b>
                    <span>Estadía promedio</span>
                  </div>
                  <div>
                    <b>{entero(k.contingencia)}</b>
                    <span>DTE en contingencia</span>
                    <em>
                      {k.boletosPerdidos} boletos perdidos · {k.observadas} observadas
                    </em>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div className="charts">
            <div className="card ch">
              <h3>Ventas diarias (US$, IVA incluido)</h3>
              <p>Un punto por día de operación</p>
              <Grafico
                tipo="line"
                formato="dinero"
                etiquetas={ps[0]?.porDia.map((d) => fechaCorta(d.fecha)) ?? []}
                series={ps.map((p) => ({ nombre: p.parqueo.nombre, color: color(p.parqueo.id), valores: p.porDia.map((d) => (d.documentos ? d.total : null)) }))}
              />
            </div>
            <div className="card ch">
              <h3>Ventas por tipo de vehículo (US$)</h3>
              <p>Total del período</p>
              <Grafico
                tipo="bar"
                formato="dinero"
                etiquetas={ps[0]?.porTipo.map((t) => CORTO[t.tipo] ?? t.nombre) ?? []}
                series={ps.map((p) => ({ nombre: p.parqueo.nombre, color: color(p.parqueo.id), valores: p.porTipo.map((t) => t.total) }))}
              />
            </div>
          </div>
          <div className="card" style={{ marginTop: 16 }}>
            <h3 style={{ margin: '0 0 8px', fontSize: 15 }}>Detalle por tipo de vehículo, forma de pago y cajero</h3>
            <div className="scroll">
              <table>
                <thead>
                  <tr><th>Parqueo</th><th>Tipo</th><th className="n">Tiquetes</th><th className="n">Ventas</th><th className="n">% del parqueo</th></tr>
                </thead>
                <tbody>
                  {ps.flatMap((p) =>
                    p.porTipo.map((t) => (
                      <tr key={p.parqueo.id + t.tipo}>
                        <td>{p.parqueo.nombre}</td><td>{t.nombre}</td><td className="n">{entero(t.documentos)}</td><td className="n">{dinero(t.total)}</td><td className="n">{t.porcentaje.toFixed(1)} %</td>
                      </tr>
                    )),
                  )}
                </tbody>
              </table>
              <table style={{ marginTop: 14 }}>
                <thead>
                  <tr><th>Parqueo</th><th>Forma de pago</th><th className="n">Tiquetes</th><th className="n">Ventas</th><th className="n">% del parqueo</th></tr>
                </thead>
                <tbody>
                  {ps.flatMap((p) =>
                    (p.porFormaPago ?? []).map((f) => (
                      <tr key={p.parqueo.id + f.forma}>
                        <td>{p.parqueo.nombre}</td><td>{f.nombre}</td><td className="n">{entero(f.documentos)}</td><td className="n">{dinero(f.total)}</td><td className="n">{f.porcentaje.toFixed(1)} %</td>
                      </tr>
                    )),
                  )}
                </tbody>
              </table>
              <table style={{ marginTop: 14 }}>
                <thead>
                  <tr><th>Parqueo</th><th>Cajero</th><th className="n">Tiquetes</th><th className="n">Ventas</th></tr>
                </thead>
                <tbody>
                  {ps.flatMap((p) =>
                    p.porCajero.map((c) => (
                      <tr key={p.parqueo.id + c.cajero}>
                        <td>{p.parqueo.nombre}</td><td>{c.cajero}</td><td className="n">{entero(c.documentos)}</td><td className="n">{dinero(c.total)}</td>
                      </tr>
                    )),
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </>
  );
}

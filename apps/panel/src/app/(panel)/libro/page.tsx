import { exigir } from '@/lib/acceso';
import { intentar, reporte } from '@/lib/central';
import { dinero, fecha } from '@/lib/formato';
import { leerFiltro } from '@/lib/periodo';
import { CopiarCsv } from '../../componentes';
import { Aviso, Encabezado } from '../encabezado';

const mono = { fontFamily: "'Overpass Mono', monospace", fontSize: 12 };

export default async function Libro({ searchParams }: { searchParams: Promise<{ periodo?: string; parqueo?: string; cajero?: string }> }) {
  await exigir('libro');
  const f = leerFiltro(await searchParams);
  const { datos, error } = await intentar(() => reporte.libro(f));
  const filas = datos?.filas ?? [];
  const t = filas.reduce((a, r) => [a[0]! + r.gravada, a[1]! + r.iva, a[2]! + r.total], [0, 0, 0]);
  const csv = ['fecha,parqueo,del,al,documentos,gravadas,iva,total', ...filas.map((r) => [r.fecha, r.parqueo.nombre, r.del ?? '', r.al ?? '', r.documentos, r.gravada, r.iva, r.total].join(','))].join('\n');
  return (
    <>
      <Encabezado titulo="Libro de ventas a consumidor final" sub="Resumen diario por parqueo con rango de números de control" filtro={f} exportar="libro">
        <CopiarCsv csv={csv} filas={filas.length} />
      </Encabezado>
      <Aviso error={error} />
      {datos && (
        <div className="card scroll">
          <table>
            <thead>
              <tr><th>Fecha</th><th>Parqueo</th><th>Del número de control</th><th>Al</th><th className="n">Docs.</th><th className="n">Gravadas</th><th className="n">IVA</th><th className="n">Total</th></tr>
            </thead>
            <tbody>
              {filas.map((r) => (
                <tr key={r.parqueo.id + r.fecha}>
                  <td>{fecha(r.fecha)}</td>
                  <td>{r.parqueo.nombre}</td>
                  <td style={mono}>{r.del ?? '—'}</td>
                  <td style={mono}>{r.al ? `…${r.al.slice(-6)}` : '—'}</td>
                  <td className="n">{r.documentos}</td>
                  <td className="n">{dinero(r.gravada)}</td>
                  <td className="n">{dinero(r.iva)}</td>
                  <td className="n">{dinero(r.total)}</td>
                </tr>
              ))}
              <tr>
                <td colSpan={5}><b>Total del período</b></td>
                <td className="n"><b>{dinero(t[0]!)}</b></td>
                <td className="n"><b>{dinero(t[1]!)}</b></td>
                <td className="n"><b>{dinero(t[2]!)}</b></td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

import { leerFiltro } from '@/lib/periodo';
import { Encabezado } from '../encabezado';

export default async function Fugas({ searchParams }: { searchParams: Promise<{ periodo?: string; parqueo?: string; cajero?: string }> }) {
  const f = leerFiltro(await searchParams);
  return (
    <>
      <Encabezado titulo="Control de fugas" sub="Placas detectadas por cámara en la entrada sin factura de salida" filtro={f} />
      <div className="card">
        <table>
          <thead>
            <tr><th>Entrada</th><th>Parqueo</th><th>Placa</th><th>Tipo</th><th>Resultado</th></tr>
          </thead>
          <tbody>
            <tr>
              <td colSpan={5} className="empty">
                Este reporte se activa al integrar las cámaras con IA: compara cada placa detectada en la entrada con las facturas de salida.
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </>
  );
}

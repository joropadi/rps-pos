import { saludCentral } from '@/lib/central';
import { Encabezado } from '../encabezado';

export default async function Salud() {
  const s = await saludCentral();
  const ok = s.estado === 'ok';
  return (
    <>
      <Encabezado titulo="Estado del sistema" sub="Conexión del panel con la API central y su base de datos" />
      <div className="card" style={{ maxWidth: 560 }}>
        <table>
          <tbody>
            <tr><td>API central</td><td>{ok ? <span className="tag ok">En línea</span> : <span className="tag bad">{s.estado}</span>}</td></tr>
            <tr><td>Base de datos</td><td>{s.baseDeDatos === 'ok' ? <span className="tag ok">En línea</span> : <span className="tag bad">{s.baseDeDatos}</span>}</td></tr>
          </tbody>
        </table>
      </div>
    </>
  );
}

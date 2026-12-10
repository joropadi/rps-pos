import { saludCentral } from '@/lib/central';

export default async function Salud() {
  const s = await saludCentral();
  const ok = s.estado === 'ok';
  return (
    <>
      <h1>Estado del sistema</h1>
      <p className="sub">Conexión del panel con la API central y su base de datos.</p>
      <div className="card" style={{ maxWidth: 520 }}>
        <table>
          <tbody>
            <tr><td>API central</td><td className={ok ? 'ok' : ''}>{ok ? 'En línea' : s.estado}</td></tr>
            <tr><td>Base de datos</td><td className={s.baseDeDatos === 'ok' ? 'ok' : ''}>{s.baseDeDatos === 'ok' ? 'En línea' : s.baseDeDatos}</td></tr>
          </tbody>
        </table>
      </div>
    </>
  );
}

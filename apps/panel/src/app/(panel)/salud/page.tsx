import { exigir } from '@/lib/acceso';
import { admin } from '@/lib/admin';
import { intentar, saludCentral } from '@/lib/central';
import { fechaHora } from '@/lib/formato';
import { Encabezado } from '../encabezado';
import { CerrarTurno } from '../operacion-ui';

export default async function Salud() {
  await exigir('salud');
  const [s, p] = await Promise.all([saludCentral(), intentar(() => admin.parqueos())]);
  const ok = s.estado === 'ok';
  const cajas = (p.datos?.parqueos ?? []).flatMap((x) => x.cajas.map((c) => ({ ...c, parqueo: x.nombre })));
  return (
    <>
      <Encabezado titulo="Estado del sistema" sub="Conexión del panel con la API central, su base de datos y las cajas de cada parqueo" />
      <div className="card" style={{ maxWidth: 560 }}>
        <table>
          <tbody>
            <tr><td>API central</td><td>{ok ? <span className="tag ok">En línea</span> : <span className="tag bad">{s.estado}</span>}</td></tr>
            <tr><td>Base de datos</td><td>{s.baseDeDatos === 'ok' ? <span className="tag ok">En línea</span> : <span className="tag bad">{s.baseDeDatos}</span>}</td></tr>
          </tbody>
        </table>
      </div>
      <div className="card scroll" style={{ marginTop: 16 }}>
        <h3 style={{ margin: '0 0 8px', fontSize: 15 }}>Cajas</h3>
        <table>
          <thead>
            <tr><th>Caja</th><th>Parqueo</th><th>Último contacto</th><th>Turno</th><th className="n">Dentro</th><th className="n">DTE en cola</th></tr>
          </thead>
          <tbody>
            {cajas.map((c) => {
              const min = c.estado ? (Date.now() - new Date(c.estado.momento).getTime()) / 60000 : Infinity;
              return (
                <tr key={c.id}>
                  <td style={{ fontFamily: "'Overpass Mono',monospace" }}>{c.id}{!c.activa && <> <span className="tag bad">De baja</span></>}</td>
                  <td>{c.parqueo}</td>
                  <td>{c.estado ? <>{fechaHora(c.estado.momento)} <span className={`tag ${min < 5 ? 'ok' : 'warn'}`}>{min < 5 ? 'En línea' : 'Sin contacto reciente'}</span></> : <span className="tag warn">Nunca se ha conectado</span>}</td>
                  <td>
                    {c.estado?.datos.turno ? (
                      <>
                        {c.estado.datos.turno.cajero}, {c.estado.datos.turno.documentos} cobros, desde {fechaHora(c.estado.datos.turno.abiertoEn)}{' '}
                        <CerrarTurno cajaId={c.id} cajero={c.estado.datos.turno.cajero} />
                      </>
                    ) : 'Cerrada'}
                  </td>
                  <td className="n">{c.estado?.datos.vehiculosDentro ?? '—'}</td>
                  <td className="n">{c.estado?.datos.colaContingencia ? <span className="tag bad">{c.estado.datos.colaContingencia}</span> : 0}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

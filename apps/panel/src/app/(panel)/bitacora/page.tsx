import { exigir } from '@/lib/acceso';
import { admin } from '@/lib/admin';
import { intentar, reporte } from '@/lib/central';
import { fechaHora } from '@/lib/formato';
import { leerFiltro } from '@/lib/periodo';
import { SelectParametro } from '../../componentes';
import { Aviso, Encabezado } from '../encabezado';

export default async function Bitacora({ searchParams }: { searchParams: Promise<{ periodo?: string; parqueo?: string; usuario?: string }> }) {
  await exigir('bitacora');
  const sp = await searchParams;
  const f = leerFiltro({ periodo: sp.periodo ?? '7', parqueo: sp.parqueo });
  const usuario = (sp.usuario ?? '').slice(0, 120);
  const [b, todos, ps] = await Promise.all([
    intentar(() => admin.bitacora({ desde: f.desde, hasta: f.hasta, parqueo: f.parqueo === 'ambos' ? undefined : f.parqueo, usuario: usuario || undefined })),
    intentar(() => admin.bitacora({ desde: f.desde, hasta: f.hasta })),
    intentar(() => reporte.parqueos()),
  ]);
  const usuarios = [...new Set((todos.datos?.entradas ?? []).map((e) => e.usuario))].sort((a, c) => a.localeCompare(c, 'es'));
  const nombreParqueo = (id: string | null) => (id ? (ps.datos?.parqueos.find((p) => p.id === id)?.nombre ?? id) : '');
  const entradas = b.datos?.entradas ?? [];
  return (
    <>
      <Encabezado titulo="Bitácora" sub="Acciones sensibles del panel y de las cajas: inicios de sesión, aperturas y cierres, cambios de tarifas, usuarios, parqueos y documentos" filtro={{ ...f, cajero: '' }} sinCajero exportar="bitacora">
        <SelectParametro nombre="usuario" etiqueta="Usuario" valor={usuario} todos="Todos los usuarios" opciones={usuarios.map((u) => ({ valor: u, etiqueta: u }))} />
      </Encabezado>
      <Aviso error={b.error} />
      <div className="card scroll">
        {entradas.length ? (
          <>
            <p style={{ margin: '0 0 10px' }}>{entradas.length >= 2000 ? 'Mostrando las 2,000 más recientes.' : `${entradas.length} acciones en el período.`}</p>
            <table>
              <thead>
                <tr><th>Fecha y hora</th><th>Origen</th><th>Parqueo</th><th>Usuario</th><th>Acción</th></tr>
              </thead>
              <tbody>
                {entradas.slice(0, 500).map((e) => (
                  <tr key={e.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{fechaHora(e.momento)}</td>
                    <td>{e.origen === 'panel' ? 'Panel' : e.origen.replace(/^caja /, 'Caja ')}</td>
                    <td>{nombreParqueo(e.parqueoId)}</td>
                    <td>{e.usuario}</td>
                    <td>{e.accion}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {entradas.length > 500 && <p className="sub" style={{ marginTop: 8 }}>En pantalla se muestran 500; la descarga incluye todas.</p>}
          </>
        ) : (
          <p className="empty">Sin acciones en el período.</p>
        )}
      </div>
    </>
  );
}

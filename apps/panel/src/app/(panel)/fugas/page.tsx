import { exigir } from '@/lib/acceso';
import { CasoFuga } from '../operacion-ui';
import { intentar, reporte } from '@/lib/central';
import { fechaHora, hora } from '@/lib/formato';
import { leerFiltro } from '@/lib/periodo';
import { Aviso, Encabezado } from '../encabezado';

const ETIQUETA = { 'Salió sin pagar': 'bad', 'Pendiente de revisión': 'warn', 'Error de lectura de placa': 'ok' } as const;

export default async function Fugas({ searchParams }: { searchParams: Promise<{ periodo?: string; parqueo?: string }> }) {
  await exigir('fugas');
  const f = { ...leerFiltro(await searchParams), cajero: '' };
  const { datos, error } = await intentar(() => reporte.fugas(f));
  const casos = datos?.casos ?? [];
  const n = (r: keyof typeof ETIQUETA) => casos.filter((c) => c.resultado === r).length;
  return (
    <>
      <Encabezado titulo="Control de fugas" sub="Placas detectadas por cámara en la entrada sin factura de salida" filtro={f} sinCajero exportar="fugas" />
      <Aviso error={error} />
      {datos && (
        <div className="card scroll">
          <p style={{ margin: '0 0 10px' }}>
            {casos.length} casos en el período{casos.length ? `: ${n('Salió sin pagar')} salieron sin pagar, ${n('Pendiente de revisión')} pendientes de revisión, ${n('Error de lectura de placa')} errores de lectura de placa.` : '.'}{' '}
            <span style={{ color: 'var(--mut)' }}>{datos.lecturasEntrada.toLocaleString('en-US')} lecturas de la cámara de entrada revisadas.</span>
          </p>
          <table>
            <thead>
              <tr><th>Entrada</th><th>Parqueo</th><th>Placa leída</th><th>Salida (cámara)</th><th>Resultado</th><th>Seguimiento</th></tr>
            </thead>
            <tbody>
              {casos.length ? (
                casos.slice(0, 500).map((c) => (
                  <tr key={c.parqueo.id + c.placa + c.entrada}>
                    <td>{fechaHora(c.entrada)}</td>
                    <td>{c.parqueo.nombre}</td>
                    <td style={{ fontFamily: "'Overpass Mono',monospace" }}>{c.placa}{c.placaBoleto ? <small style={{ color: 'var(--mut)' }}> (boleto con {c.placaBoleto})</small> : null}</td>
                    <td>{c.salida ? hora(c.salida) : '—'}</td>
                    <td><span className={`tag ${ETIQUETA[c.resultado]}`}>{c.resultado}</span></td>
                    <td><CasoFuga clave={c.clave} caso={c.caso} /></td>
                  </tr>
                ))
              ) : (
                <tr><td colSpan={6} className="empty">Sin casos en el período.</td></tr>
              )}
            </tbody>
          </table>
          <p className="sub" style={{ marginTop: 10 }}>
            Cada placa que la cámara de entrada lee debe tener un boleto con esa placa en un margen de 20 minutos, o seguir dentro con boleto. Si la cámara de salida la vio salir sin factura, salió sin pagar; si hay un boleto a la misma hora con una placa casi igual, es error de lectura.
          </p>
        </div>
      )}
    </>
  );
}

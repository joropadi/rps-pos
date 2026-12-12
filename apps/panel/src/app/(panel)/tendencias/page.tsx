import { exigir } from '@/lib/acceso';
import { coloresParqueos, intentar, reporte, type DefTendencia, type SerieTendencia } from '@/lib/central';
import { ESTADOS_INDICADOR, valorIndicador } from '@/lib/formato';
import { leerFiltro } from '@/lib/periodo';
import { Grafico, SelectParametro, type Serie } from '../../componentes';
import { Aviso, Encabezado } from '../encabezado';

const COLORES = ['s1', 's2', 's3', 's4', 's5', 's6'] as const;
const MAX_USUARIOS = 6;
const AGRUPAR = [
  { valor: 'dia', etiqueta: 'Por día' },
  { valor: 'semana', etiqueta: 'Por semana' },
  { valor: 'mes', etiqueta: 'Por mes' },
];

/** Una tarjeta por indicador: valor del período, estado, meta y la tendencia. */
function Tarjeta({ d, etiquetas, series, actual }: { d: DefTendencia; etiquetas: string[]; series: Serie[]; actual?: { valor: number | null; estado: keyof typeof ESTADOS_INDICADOR } }) {
  const e = actual ? ESTADOS_INDICADOR[actual.estado] : null;
  return (
    <div className="card ch">
      <h3>
        <small style={{ color: 'var(--mut)', fontWeight: 600, marginRight: 6 }}>{d.id}</small>
        {d.nombre}
      </h3>
      <div className="kv">
        {actual && <b>{valorIndicador(actual.valor, d.unidad)}</b>}
        {e && <span className={`tag ${e.clase}`}>{e.texto}</span>}
        <small>Meta: {d.meta}</small>
      </div>
      <Grafico tipo="line" formato="numero" unidad={d.unidad} meta={d.metaValor} etiquetas={etiquetas} series={series} alto={190} />
    </div>
  );
}

export default async function Tablero({ searchParams }: { searchParams: Promise<{ periodo?: string; parqueo?: string; agrupar?: string }> }) {
  await exigir('tendencias');
  const sp = await searchParams;
  const f = { ...leerFiltro(sp), cajero: '' };
  const agrupar = AGRUPAR.some((a) => a.valor === sp.agrupar) ? sp.agrupar : undefined;
  const color = await coloresParqueos();
  const { datos, error } = await intentar(() => reporte.tendenciaIndicadores(f, agrupar));
  const etiquetas = datos?.periodos.map((p) => p.etiqueta) ?? [];
  const etiquetasU = datos?.periodosUsuario.map((p) => p.etiqueta) ?? [];
  const cadaPunto = datos ? { dia: 'por día', semana: 'por semana', mes: 'por mes' }[datos.agrupar] : '';
  return (
    <>
      <Encabezado titulo="Tablero de indicadores" sub="Módulo adicional · tendencia de los KPIs por parqueo y por cajero, con su meta" filtro={f} sinCajero>
        <SelectParametro nombre="agrupar" etiqueta="Agrupar" valor={agrupar ?? ''} opciones={AGRUPAR} todos="Automático" />
      </Encabezado>
      <Aviso error={error} />
      {datos?.parqueos.map((p) => {
        if (!p.activa || !p.parqueoTendencia || !p.usuarios) {
          return (
            <section key={p.parqueo.id} className="card" style={{ marginBottom: 16 }}>
              <h2 style={{ margin: '0 0 6px', fontSize: 18 }}>{p.parqueo.nombre}</h2>
              <b>Módulo adicional no contratado para este parqueo.</b>
              <p className="sub" style={{ margin: '6px 0 0' }}>El tablero es parte del módulo Indicadores. Para activarlo en {p.parqueo.nombre}, solicítelo a TDW.</p>
            </section>
          );
        }
        const t: SerieTendencia = p.parqueoTendencia;
        const usuarios = p.usuarios.slice(0, MAX_USUARIOS);
        return (
          <section key={p.parqueo.id} style={{ marginBottom: 28 }}>
            <h2 style={{ margin: '8px 0 4px', fontSize: 20 }}>{p.parqueo.nombre}</h2>
            <p className="sub" style={{ margin: '0 0 12px' }}>Un punto {cadaPunto}; los períodos sin operación quedan en blanco. La línea punteada es la meta propuesta.</p>
            <div className="tb">
              {datos.indicadoresParqueo.map((d) => (
                <Tarjeta key={d.id} d={d} etiquetas={etiquetas} actual={t.actual[d.id]} series={[{ nombre: p.parqueo.nombre, color: color(p.parqueo.id), valores: t.series[d.id] ?? [] }]} />
              ))}
            </div>

            <h2 style={{ margin: '18px 0 4px', fontSize: 18 }}>{p.parqueo.nombre} · por cajero</h2>
            <p className="sub" style={{ margin: '0 0 12px' }}>
              Cobros, caja y anulaciones de cada cajero en este parqueo, un punto {datos.agruparUsuario === 'semana' ? 'por semana' : 'por mes'} (un cajero hace pocos turnos por día). La tabla resume todo el período.
              {p.usuarios.length > MAX_USUARIOS ? ` Las gráficas muestran los ${MAX_USUARIOS} cajeros con más cobros; la tabla los muestra todos.` : ''}
            </p>
            <div className="card scroll" style={{ marginBottom: 14 }}>
              <table>
                <thead>
                  <tr>
                    <th>Cajero</th>
                    <th className="n">Cobros</th>
                    {datos.indicadoresUsuario.map((d) => <th key={d.id} className="n" title={`${d.nombre} · meta: ${d.meta}`}>{d.id}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {p.usuarios.map((u, i) => (
                    <tr key={u.usuario}>
                      <td>
                        {i < MAX_USUARIOS && <i style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 3, background: `var(--${COLORES[i]})`, marginRight: 6 }} />}
                        {u.usuario}
                      </td>
                      <td className="n">{u.documentos.toLocaleString('en-US')}</td>
                      {datos.indicadoresUsuario.map((d) => {
                        const a = u.actual[d.id];
                        const e = a ? ESTADOS_INDICADOR[a.estado] : null;
                        return (
                          <td key={d.id} className="n" style={{ whiteSpace: 'nowrap', color: e?.clase ? `var(--${e.clase})` : undefined, fontWeight: e?.clase === 'bad' ? 700 : undefined }} title={e?.texto}>
                            {valorIndicador(a?.valor ?? null, d.unidad)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="sub" style={{ margin: '8px 0 0' }}>
                {datos.indicadoresUsuario.map((d) => `${d.id} ${d.nombre}`).join(' · ')}. En rojo, fuera de meta; en ámbar, atención.
              </p>
            </div>
            <div className="tb">
              {datos.indicadoresUsuario.map((d) => (
                <Tarjeta
                  key={d.id}
                  d={d}
                  etiquetas={etiquetasU}
                  series={usuarios.map((u, i) => ({ nombre: u.usuario, color: COLORES[i]!, valores: u.series[d.id] ?? [] }))}
                />
              ))}
            </div>
          </section>
        );
      })}
    </>
  );
}

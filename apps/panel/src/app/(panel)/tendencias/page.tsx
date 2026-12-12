import { exigir } from '@/lib/acceso';
import { coloresParqueos, intentar, reporte, type DefTendencia, type SerieTendencia } from '@/lib/central';
import { dinero, DOW, entero, ESTADOS_INDICADOR, valorIndicador } from '@/lib/formato';
import { leerFiltro } from '@/lib/periodo';
import { Grafico, SelectParametro, type Serie } from '../../componentes';
import { Aviso, Encabezado } from '../encabezado';
import { MapaCalor } from '../mapa-calor';

const COLORES = ['s1', 's2', 's3', 's4', 's5', 's6'] as const;
const MAX_USUARIOS = 6;
const AGRUPAR = [
  { valor: 'dia', etiqueta: 'Por día' },
  { valor: 'semana', etiqueta: 'Por semana' },
  { valor: 'mes', etiqueta: 'Por mes' },
];
const CADA = { dia: 'por día', semana: 'por semana', mes: 'por mes' } as const;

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

/** Tarjeta de ventas u ocupación: título, cifra principal, nota y gráfico. */
function Cifra({ titulo, valor, nota, children }: { titulo: string; valor?: string; nota: string; children: React.ReactNode }) {
  return (
    <div className="card ch">
      <h3>{titulo}</h3>
      <div className="kv">
        {valor && <b>{valor}</b>}
        <small>{nota}</small>
      </div>
      {children}
    </div>
  );
}

/** Indicadores agrupados por proceso, en el orden del mapa de procesos. */
function PorProceso({ procesos, defs, tarjeta }: { procesos: Record<string, string>; defs: DefTendencia[]; tarjeta: (d: DefTendencia) => React.ReactNode }) {
  return (
    <>
      {Object.entries(procesos).map(([codigo, nombre]) => {
        const ds = defs.filter((d) => d.proceso === codigo);
        return ds.length ? (
          <div key={codigo}>
            <h3 style={{ margin: '14px 0 8px', fontSize: 15 }}>{nombre}</h3>
            <div className="tb">{ds.map(tarjeta)}</div>
          </div>
        ) : null;
      })}
    </>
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
  return (
    <>
      <Encabezado titulo="Tablero de indicadores" sub="Módulo adicional · ventas, ocupación por hora y la tendencia de los KPIs por proceso, por parqueo y por cajero" filtro={f} sinCajero>
        <SelectParametro nombre="agrupar" etiqueta="Agrupar" valor={agrupar ?? ''} opciones={AGRUPAR} todos="Automático" />
      </Encabezado>
      <Aviso error={error} />
      {datos?.parqueos.map((p) => {
        if (!p.activa || !p.parqueoTendencia || !p.usuarios || !p.ventas || !p.porHora) {
          return (
            <section key={p.parqueo.id} className="card" style={{ marginBottom: 16 }}>
              <h2 style={{ margin: '0 0 6px', fontSize: 18 }}>{p.parqueo.nombre}</h2>
              <b>Módulo adicional no contratado para este parqueo.</b>
              <p className="sub" style={{ margin: '6px 0 0' }}>El tablero es parte del módulo Indicadores. Para activarlo en {p.parqueo.nombre}, solicítelo a TDW.</p>
            </section>
          );
        }
        const t: SerieTendencia = p.parqueoTendencia;
        const c = color(p.parqueo.id);
        const usuarios = p.usuarios.slice(0, MAX_USUARIOS);
        const h = p.porHora;
        // Horas con operación: de la primera a la última con al menos medio vehículo dentro o media entrada por día.
        const activas = h.ocupacion.map((v, i) => v >= 0.5 || h.entradas[i]! >= 0.5);
        const ini = Math.max(0, activas.indexOf(true));
        const fin = Math.max(ini, activas.lastIndexOf(true));
        const horas = Array.from({ length: fin - ini + 1 }, (_, i) => ini + i);
        const hl = horas.map((x) => `${x}:00`);
        // Celda más alta de cada mapa de calor (día de la semana y hora).
        const maxCelda = (m: number[][]) => m.flatMap((fila, d) => fila.map((val, hh) => ({ d, hh, val }))).reduce((a, b) => (b.val > a.val ? b : a), { d: 0, hh: 0, val: 0 });
        const picoOcc = maxCelda(h.ocupacionSemana);
        const picoVen = maxCelda(h.ventasSemana);
        const v = p.ventas;
        return (
          <section key={p.parqueo.id} style={{ marginBottom: 28 }}>
            <h2 style={{ margin: '8px 0 4px', fontSize: 20 }}>{p.parqueo.nombre}</h2>
            <p className="sub" style={{ margin: '0 0 4px' }}>Un punto {CADA[datos.agrupar]}; los períodos sin operación quedan en blanco. La línea punteada es la meta propuesta.</p>

            <h3 style={{ margin: '14px 0 8px', fontSize: 15 }}>Ventas y ocupación</h3>
            <div className="tb">
              <Cifra titulo="Ventas (US$, IVA incluido)" valor={dinero(v.actual.total)} nota={`${dinero(v.actual.diasOperados ? v.actual.total / v.actual.diasOperados : 0)} por día operado`}>
                <Grafico tipo="line" formato="dinero" unidad="USD" etiquetas={etiquetas} series={[{ nombre: 'Ventas', color: c, valores: v.series.total }]} alto={190} />
              </Cifra>
              <Cifra titulo="Cobros (tiquetes facturados)" valor={entero(v.actual.documentos)} nota={`${entero(v.actual.diasOperados ? Math.round(v.actual.documentos / v.actual.diasOperados) : 0)} por día operado`}>
                <Grafico tipo="line" formato="numero" unidad="n" etiquetas={etiquetas} series={[{ nombre: 'Cobros', color: c, valores: v.series.documentos }]} alto={190} />
              </Cifra>
              <Cifra titulo="Entradas por hora del día" valor={entero(Math.round(horas.reduce((a, x) => a + h.entradas[x]!, 0)))} nota="entradas por día operado, en promedio">
                <Grafico tipo="bar" formato="numero" unidad="n" etiquetas={hl} series={[{ nombre: 'Entradas', color: c, valores: horas.map((x) => h.entradas[x]!) }]} alto={190} />
              </Cifra>
            </div>
            <div className="tb" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(420px,1fr))' }}>
              <Cifra
                titulo="Ocupación por día y hora"
                valor={`${Math.round(picoOcc.val)} vehículos`}
                nota={`pico promedio ${DOW[picoOcc.d]} ${picoOcc.hh}:00 (${p.capacidad ? Math.round((picoOcc.val / p.capacidad) * 100) : 0} % de ${p.capacidad} espacios). El color llega al máximo con el parqueo lleno.`}
              >
                <MapaCalor
                  valores={h.ocupacionSemana}
                  horas={horas}
                  color={c}
                  escala={p.capacidad ?? 0}
                  texto={(x) => (x >= 0.5 ? String(Math.round(x)) : '')}
                  titulo={(dd, hh, x) => `${dd} ${hh} · ${Math.round(x)} vehículos${p.capacidad ? ` (${Math.round((x / p.capacidad) * 100)} %)` : ''}`}
                />
              </Cifra>
              <Cifra
                titulo="Ventas por día y hora (US$)"
                valor={dinero(picoVen.val)}
                nota={`hora de más venta en promedio: ${DOW[picoVen.d]} ${picoVen.hh}:00. Por la hora del cobro.`}
              >
                <MapaCalor
                  valores={h.ventasSemana}
                  horas={horas}
                  color={c}
                  escala={picoVen.val}
                  texto={(x) => (x >= 0.5 ? String(Math.round(x)) : '')}
                  titulo={(dd, hh, x) => `${dd} ${hh} · ${dinero(x)} en promedio`}
                />
              </Cifra>
            </div>

            <PorProceso
              procesos={datos.procesos}
              defs={datos.indicadoresParqueo}
              tarjeta={(d) => <Tarjeta key={d.id} d={d} etiquetas={etiquetas} actual={t.actual[d.id]} series={[{ nombre: p.parqueo.nombre, color: c, valores: t.series[d.id] ?? [] }]} />}
            />

            <h2 style={{ margin: '22px 0 4px', fontSize: 18 }}>{p.parqueo.nombre} · por cajero</h2>
            <p className="sub" style={{ margin: '0 0 12px' }}>
              Un punto {CADA[datos.agruparUsuario]} (un cajero hace pocos turnos por día). La tabla resume todo el período.
              {p.usuarios.length > MAX_USUARIOS ? ` Las gráficas muestran los ${MAX_USUARIOS} cajeros con más cobros; la tabla los muestra todos.` : ''}
            </p>
            <div className="card scroll" style={{ marginBottom: 14 }}>
              <table>
                <thead>
                  <tr>
                    <th>Cajero</th>
                    <th className="n">Cobros</th>
                    <th className="n">Ventas</th>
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
                      <td className="n">{entero(u.documentos)}</td>
                      <td className="n">{dinero(u.ventas.actual.total)}</td>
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
            <h3 style={{ margin: '14px 0 8px', fontSize: 15 }}>Ventas</h3>
            <div className="tb">
              <Cifra titulo="Ventas por cajero (US$)" nota={`total ${CADA[datos.agruparUsuario]}`}>
                <Grafico tipo="line" formato="dinero" unidad="USD" etiquetas={etiquetasU} series={usuarios.map((u, i) => ({ nombre: u.usuario, color: COLORES[i]!, valores: u.ventas.series.total }))} alto={190} />
              </Cifra>
              <Cifra titulo="Cobros por cajero" nota={`tiquetes facturados ${CADA[datos.agruparUsuario]}`}>
                <Grafico tipo="line" formato="numero" unidad="n" etiquetas={etiquetasU} series={usuarios.map((u, i) => ({ nombre: u.usuario, color: COLORES[i]!, valores: u.ventas.series.documentos }))} alto={190} />
              </Cifra>
            </div>
            <PorProceso
              procesos={datos.procesos}
              defs={datos.indicadoresUsuario}
              tarjeta={(d) => <Tarjeta key={d.id} d={d} etiquetas={etiquetasU} series={usuarios.map((u, i) => ({ nombre: u.usuario, color: COLORES[i]!, valores: u.series[d.id] ?? [] }))} />}
            />
          </section>
        );
      })}
    </>
  );
}

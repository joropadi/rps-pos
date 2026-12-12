import { exigir } from '@/lib/acceso';
import { intentar, reporte, type EstadoIndicador, type Indicador } from '@/lib/central';
import { ESTADOS_INDICADOR, fecha, valorIndicador } from '@/lib/formato';
import { leerFiltro } from '@/lib/periodo';
import { Aviso, Encabezado } from '../encabezado';

const ORDEN: EstadoIndicador[] = ['fuera', 'atencion', 'cumple', 'referencia', 'sin_dato'];

function Tabla({ indicadores }: { indicadores: Indicador[] }) {
  return (
    <table style={{ tableLayout: 'fixed', minWidth: 900 }}>
      <colgroup><col style={{ width: 72 }} /><col style={{ width: '25%' }} /><col style={{ width: 96 }} /><col style={{ width: '22%' }} /><col style={{ width: 118 }} /><col /></colgroup>
      <thead>
        <tr><th>KPI</th><th>Indicador</th><th className="n">Valor</th><th>Meta</th><th>Estado</th><th>Base del cálculo</th></tr>
      </thead>
      <tbody>
        {indicadores.map((i) => {
          const e = ESTADOS_INDICADOR[i.estado];
          return (
            <tr key={i.id}>
              <td style={{ whiteSpace: 'nowrap', color: 'var(--mut)', fontSize: 12.5 }}>{i.id}</td>
              <td>
                <b title={i.formula}>{i.nombre}</b>
                {i.desglose && i.desglose.length > 0 && (
                  <details style={{ marginTop: 4 }}>
                    <summary style={{ cursor: 'pointer', fontSize: 12.5 }}>Detalle por cajero</summary>
                    <table style={{ marginTop: 4 }}>
                      <tbody>{i.desglose.map((d) => <tr key={d.etiqueta}><td>{d.etiqueta}</td><td className="n">{valorIndicador(d.valor, i.unidad)}</td></tr>)}</tbody>
                    </table>
                  </details>
                )}
              </td>
              <td className="n" style={{ whiteSpace: 'nowrap' }}><b>{valorIndicador(i.valor, i.unidad)}</b></td>
              <td style={{ fontSize: 13 }}>{i.meta} <small style={{ color: 'var(--mut)' }}>({i.tier === 'P' ? 'propuesta' : 'referencia'})</small></td>
              <td><span className={`tag ${e.clase}`}>{e.texto}</span></td>
              <td style={{ fontSize: 13, color: 'var(--mut)' }}>{i.detalle}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export default async function Indicadores({ searchParams }: { searchParams: Promise<{ periodo?: string; parqueo?: string }> }) {
  await exigir('indicadores');
  const f = { ...leerFiltro(await searchParams), cajero: '' };
  const { datos, error } = await intentar(() => reporte.indicadores(f));
  return (
    <>
      <Encabezado
        titulo="Indicadores (KPIs y controles)"
        sub="Módulo adicional · los 35 indicadores del mapa de procesos, cada parqueo por separado"
        filtro={f}
        sinCajero
        exportar="indicadores"
      />
      <Aviso error={error} />
      <p className="sub" style={{ margin: '0 0 12px' }}>
        <a href={`/tendencias?periodo=${f.periodo}&parqueo=${f.parqueo}`}>Ver el tablero gráfico con la tendencia por parqueo y por cajero →</a>
      </p>
      {datos?.parqueos.map((p) => (
        <section key={p.parqueo.id} className="card scroll" style={{ marginBottom: 16 }}>
          <h2 style={{ margin: '0 0 6px', fontSize: 18 }}>{p.parqueo.nombre}</h2>
          {!p.activa || !p.indicadores ? (
            <div style={{ border: '1px dashed var(--line)', borderRadius: 10, padding: '14px 16px' }}>
              <b>{p.vencida ? `La licencia del módulo venció el ${fecha(p.vence!)}.` : 'Módulo adicional no contratado para este parqueo.'}</b>
              <p className="sub" style={{ margin: '6px 0 0' }}>
                Indicadores mide 35 KPIs de apertura, entrada, cobro, DTE, caja, cierre diario, oficina y cierre mensual, con su meta y el estado de cada uno. Para activarlo en {p.parqueo.nombre}, solicítelo a TDW.
              </p>
            </div>
          ) : (
            <>
              <p className="sub" style={{ margin: '0 0 10px' }}>
                {ORDEN.filter((e) => p.resumen?.[e]).map((e) => (
                  <span key={e} className={`tag ${ESTADOS_INDICADOR[e].clase}`} style={{ marginRight: 6 }}>
                    {p.resumen![e]} {ESTADOS_INDICADOR[e].texto.toLowerCase()}
                  </span>
                ))}
                {p.vence ? <span style={{ marginLeft: 4 }}>Licencia vigente hasta el {fecha(p.vence)}.</span> : null}
              </p>
              {Object.entries(datos.procesos).map(([codigo, nombre]) => {
                const filas = p.indicadores!.filter((i) => i.proceso === codigo);
                return filas.length ? (
                  <div key={codigo} style={{ marginBottom: 14 }}>
                    <h3 style={{ fontSize: 15, margin: '6px 0' }}>{nombre}</h3>
                    <Tabla indicadores={filas} />
                  </div>
                ) : null;
              })}
            </>
          )}
        </section>
      ))}
      {datos && (
        <p className="sub">
          Las metas son propuestas de TDW para el arranque y se calibran con la línea base del primer mes. «Sin dato» indica lo que aún no se puede medir: el horario de turnos (pendiente de Republic Parking) y la diferencia contra el sistema contable (se mide al integrarlo).
        </p>
      )}
    </>
  );
}

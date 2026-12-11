import { exigir } from '@/lib/acceso';
import { intentar } from '@/lib/central';
import { dinero, fecha, fechaHora } from '@/lib/formato';
import { operacion } from '@/lib/operacion';
import { leerMes, opcionesMes } from '@/lib/periodo';
import { Aviso } from '../encabezado';
import { SelectorMes } from '../operacion-ui';
import { Anexos, Cuentas, EstadoPeriodo } from './gestion';

export default async function Mensual({ searchParams }: { searchParams: Promise<{ periodo?: string }> }) {
  await exigir('mensual');
  const periodo = leerMes((await searchParams).periodo);
  const [per, f07, libro, partida, cuentas] = await Promise.all([
    intentar(() => operacion.periodos(periodo)),
    intentar(() => operacion.f07(periodo)),
    intentar(() => operacion.libroContribuyentes(periodo)),
    intentar(() => operacion.partida(periodo)),
    intentar(() => operacion.cuentas()),
  ]);
  const estado = per.datos?.periodos.find((p) => p.periodo === periodo);
  const cerrado = estado?.estado === 'cerrado';
  const detalle = cerrado ? `Cerrado por ${estado!.cerradoPor} el ${fechaHora(estado!.cerradoEn!)}` : estado?.reabiertoPor ? `Reabierto por ${estado.reabiertoPor}: ${estado.motivoReapertura}` : 'Aún no se ha cerrado.';
  const q = `periodo=${periodo}`;
  return (
    <>
      <h1>Cierre mensual e IVA</h1>
      <p className="sub">Libros de IVA, resumen para la declaración F-07, anexos, partida contable y cierre del período. Cada parqueo por separado.</p>
      <SelectorMes periodo={periodo} opciones={opcionesMes()} />
      <Aviso error={per.error ?? f07.error} />
      {per.datos && <EstadoPeriodo periodo={periodo} cerrado={cerrado} pendientes={per.datos.pendientes} detalle={detalle} />}

      <div className="alert">Pendiente de validar con el contador de RPS: las casillas del F-07, el orden de columnas de los anexos y el formato de importación de la partida.</div>

      <section className="card scroll" style={{ marginBottom: 16 }}>
        <h2 style={{ margin: '0 0 8px', fontSize: 18 }}>Resumen para la declaración de IVA (F-07)</h2>
        <table>
          <thead><tr><th>Parqueo</th><th className="n">Consumidor final</th><th className="n">Contribuyentes</th><th className="n">Notas de crédito</th><th className="n">Ventas gravadas netas</th><th className="n">Débito fiscal</th><th className="n">Sujetos excluidos</th></tr></thead>
          <tbody>
            {f07.datos?.parqueos.map((p) => (
              <tr key={p.parqueo.id}>
                <td>{p.parqueo.nombre}</td>
                <td className="n">{dinero(p.consumidorFinal.gravada)}<br /><small>{p.consumidorFinal.documentos} doc. · IVA {dinero(p.consumidorFinal.iva)}</small></td>
                <td className="n">{dinero(p.contribuyentes.gravada)}<br /><small>{p.contribuyentes.documentos} doc. · IVA {dinero(p.contribuyentes.iva)}</small></td>
                <td className="n">{p.notasCredito.documentos ? `-${dinero(p.notasCredito.gravada)}` : dinero(0)}<br /><small>{p.notasCredito.documentos} doc. · IVA {p.notasCredito.documentos ? `-${dinero(p.notasCredito.iva)}` : dinero(0)}</small></td>
                <td className="n"><b>{dinero(p.ventasGravadasNetas)}</b></td>
                <td className="n"><b>{dinero(p.debitoFiscal)}</b></td>
                <td className="n">{dinero(p.sujetosExcluidos.total)}<br /><small>{p.sujetosExcluidos.documentos} doc.</small></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ marginTop: 10 }}><Anexos periodo={periodo} /></div>
      </section>

      <section className="card scroll" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <h2 style={{ margin: 0, fontSize: 18 }}>Libro de ventas a contribuyentes</h2>
          <span><a className="btn" href={`/descargar/libro-contribuyentes?${q}&formato=xlsx`}>Excel</a> <a className="btn" href={`/descargar/libro-contribuyentes?${q}&formato=pdf`}>PDF</a></span>
        </div>
        <p className="sub" style={{ margin: '4px 0 8px' }}>Créditos fiscales de caja y de oficina y notas de crédito. El libro a consumidor final está en Reportes → Libro de ventas.</p>
        <table>
          <thead><tr><th>Fecha</th><th>Parqueo</th><th>Origen</th><th>Tipo</th><th>Número de control</th><th>Cliente</th><th>NRC</th><th className="n">Gravado</th><th className="n">IVA</th><th className="n">Total</th></tr></thead>
          <tbody>
            {(libro.datos?.filas ?? []).slice(0, 400).map((x) => (
              <tr key={x.numeroControl + x.tipo}>
                <td>{fecha(x.fecha)}</td><td>{x.parqueo.nombre}</td><td>{x.origen === 'caja' ? 'Caja' : 'Oficina'}</td><td>{x.tipo}</td>
                <td style={{ fontFamily: "'Overpass Mono',monospace", fontSize: 12 }}>{x.numeroControl}</td><td>{x.cliente}</td><td>{x.nrc}</td>
                <td className="n">{dinero(x.gravada)}</td><td className="n">{dinero(x.iva)}</td><td className="n">{dinero(x.total)}</td>
              </tr>
            ))}
            {!libro.datos?.filas.length && <tr><td colSpan={10} className="empty">Sin créditos fiscales en el mes.</td></tr>}
          </tbody>
        </table>
      </section>

      <section className="card scroll" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <h2 style={{ margin: 0, fontSize: 18 }}>Partida contable del mes</h2>
          <span><a className="btn" href={`/descargar/partida?${q}&formato=xlsx`}>Excel</a> <a className="btn" href={`/descargar/partida?${q}&formato=csv`}>CSV</a></span>
        </div>
        {partida.datos?.partidas.map((p) => (
          <div key={p.parqueo.id} style={{ marginTop: 10 }}>
            <h3 style={{ fontSize: 15, margin: '0 0 6px' }}>{p.parqueo.nombre} {Math.abs(p.debe - p.haber) < 0.005 ? <span className="tag ok">Cuadrada</span> : <span className="tag bad">Descuadrada</span>}</h3>
            <table>
              <thead><tr><th>Cuenta</th><th>Nombre</th><th>Detalle</th><th className="n">Debe</th><th className="n">Haber</th></tr></thead>
              <tbody>
                {p.lineas.map((l, i) => (
                  <tr key={i}><td style={{ fontFamily: "'Overpass Mono',monospace" }}>{l.cuenta}</td><td>{l.nombre}</td><td style={{ color: 'var(--mut)', fontSize: 13 }}>{l.detalle}</td><td className="n">{l.debe ? dinero(l.debe) : ''}</td><td className="n">{l.haber ? dinero(l.haber) : ''}</td></tr>
                ))}
                <tr><td colSpan={3}><b>Totales</b></td><td className="n"><b>{dinero(p.debe)}</b></td><td className="n"><b>{dinero(p.haber)}</b></td></tr>
              </tbody>
            </table>
          </div>
        ))}
        {cuentas.datos && (
          <details style={{ marginTop: 14 }}>
            <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Cuentas contables de la partida</summary>
            <div style={{ marginTop: 8 }}><Cuentas cuentas={cuentas.datos.cuentas} /></div>
          </details>
        )}
      </section>
    </>
  );
}

import { exigir } from '@/lib/acceso';
import { oficina, TIPOS_DOCUMENTO, type TipoDocumento } from '@/lib/admin';
import { intentar } from '@/lib/central';
import { dinero, fechaHora } from '@/lib/formato';
import { leerFiltro } from '@/lib/periodo';
import { SelectParametro } from '../../componentes';
import { Aviso, Encabezado } from '../encabezado';
import { BotonTransmitir } from './transmitir';

export default async function Documentos({ searchParams }: { searchParams: Promise<{ periodo?: string; parqueo?: string; tipo?: string }> }) {
  await exigir('documentos');
  const sp = await searchParams;
  const f = { ...leerFiltro({ periodo: sp.periodo ?? '92', parqueo: sp.parqueo }), cajero: '' };
  const tipo = sp.tipo && sp.tipo in TIPOS_DOCUMENTO ? (sp.tipo as TipoDocumento) : '';
  const d = await intentar(() => oficina.documentos({ desde: f.desde, hasta: f.hasta, parqueo: f.parqueo === 'ambos' ? undefined : f.parqueo, tipo: tipo || undefined }));
  const docs = d.datos?.documentos ?? [];
  const pendientes = docs.filter((x) => x.estado === 'contingencia').length;
  const total = (t: TipoDocumento) => docs.filter((x) => x.tipo === t).reduce((a, x) => a + x.total, 0);
  return (
    <>
      <Encabezado titulo="Documentos emitidos" sub="Oficina: contratos, abonados y clientes con crédito fiscal" filtro={f} sinCajero exportar="documentos">
        <SelectParametro nombre="tipo" etiqueta="Tipo" valor={tipo} todos="Todos los tipos" opciones={(Object.keys(TIPOS_DOCUMENTO) as TipoDocumento[]).map((t) => ({ valor: t, etiqueta: TIPOS_DOCUMENTO[t] }))} />
      </Encabezado>
      <Aviso error={d.error} />
      {pendientes > 0 && (
        <div className="alert bad" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <span>{pendientes} documentos emitidos en contingencia esperan transmisión a Hacienda (plazo: 72 horas).</span>
          <BotonTransmitir />
        </div>
      )}
      <div className="card scroll">
        {docs.length ? (
          <>
            <p style={{ margin: '0 0 10px' }}>
              {docs.length} documentos · {(['CCF', 'FCF', 'NC', 'FSE'] as const).filter((t) => docs.some((x) => x.tipo === t)).map((t) => `${t} ${dinero(total(t))}`).join(' · ')}
            </p>
            <table>
              <thead>
                <tr><th>Fecha</th><th>Tipo</th><th>Número de control</th><th>Cliente</th><th>Descripción</th><th className="n">Total</th><th>Estado</th><th>Emitió</th></tr>
              </thead>
              <tbody>
                {docs.map((x) => (
                  <tr key={x.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{fechaHora(x.emitidoEn)}</td>
                    <td title={TIPOS_DOCUMENTO[x.tipo]}>{x.tipo}</td>
                    <td style={{ fontFamily: "'Overpass Mono',monospace", fontSize: 12 }}>{x.numeroControl}{x.documentoRelacionado ? <><br /><small style={{ color: 'var(--mut)' }}>Ajusta {x.documentoRelacionado}</small></> : null}</td>
                    <td>{x.cliente.nombre}</td>
                    <td>{x.descripcion.slice(0, 70)}{x.descripcion.length > 70 ? '…' : ''}</td>
                    <td className="n">{x.tipo === 'NC' ? '-' : ''}{dinero(x.total)}</td>
                    <td>{x.estado === 'contingencia' ? <span className="tag warn">En contingencia</span> : <span className="tag ok">Sellado</span>}</td>
                    <td>{x.emitidoPor}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        ) : (
          <p className="empty">Sin documentos en el período.</p>
        )}
      </div>
    </>
  );
}

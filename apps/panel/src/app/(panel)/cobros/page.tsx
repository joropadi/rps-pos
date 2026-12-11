import { exigir } from '@/lib/acceso';
import { intentar } from '@/lib/central';
import { hoyLocal } from '@/lib/fechas';
import { dinero } from '@/lib/formato';
import { operacion } from '@/lib/operacion';
import { Aviso } from '../encabezado';
import { Documentos } from './gestion';

export default async function Cobros({ searchParams }: { searchParams: Promise<{ corte?: string }> }) {
  await exigir('cobros');
  const c = (await searchParams).corte;
  const corte = c && /^\d{4}-\d{2}-\d{2}$/.test(c) ? c : hoyLocal();
  const { datos, error } = await intentar(() => operacion.cxc(corte));
  return (
    <>
      <h1>Cuentas por cobrar</h1>
      <p className="sub">Saldos de créditos fiscales y facturas de oficina por parqueo, con antigüedad al {corte}. Las notas de crédito rebajan el documento que ajustan.</p>
      <p><a className="btn" href={`/descargar/cxc?corte=${corte}&formato=xlsx`}>Descargar Excel</a> <a className="btn" href={`/descargar/cxc?corte=${corte}&formato=pdf`}>Descargar PDF</a></p>
      <Aviso error={error} />
      {datos?.parqueos.map((p) => (
        <section key={p.parqueo.id} className="card scroll" style={{ marginBottom: 16 }}>
          <h2 style={{ margin: '0 0 8px', fontSize: 18 }}>{p.parqueo.nombre} · saldo {dinero(p.total)}</h2>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
            {p.tramos.map((t) => (
              <div key={t.tramo} style={{ border: '1px solid var(--line)', borderRadius: 10, padding: '8px 12px', minWidth: 130 }}>
                <div style={{ fontSize: 12.5, color: 'var(--mut)' }}>{t.tramo} días</div>
                <div style={{ fontWeight: 800, fontSize: 18, color: t.tramo === '>90' && t.saldo ? 'var(--bad)' : undefined }}>{dinero(t.saldo)}</div>
              </div>
            ))}
          </div>
          <Documentos documentos={p.documentos} />
        </section>
      ))}
    </>
  );
}

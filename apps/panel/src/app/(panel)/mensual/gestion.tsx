'use client';

import { useState } from 'react';
import { anexoCsv, cerrarPeriodo, guardarCuentas, reabrirPeriodo } from '../acciones-admin';
import { Mensaje } from '../mensaje';
import { BotonConTexto, useAccion } from '../operacion-ui';

export function EstadoPeriodo({ periodo, cerrado, pendientes, detalle }: { periodo: string; cerrado: boolean; pendientes: string[]; detalle: string }) {
  const { pend, r, hacer } = useAccion();
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 16 }}>Período {periodo} {cerrado ? <span className="tag ok">Cerrado</span> : <span className="tag warn">Abierto</span>}</h3>
          <p className="sub" style={{ margin: '2px 0 0' }}>{detalle}</p>
        </div>
        {cerrado ? (
          <BotonConTexto etiqueta="Reabrir período" pregunta="Motivo de la reapertura" accion={(m) => reabrirPeriodo(periodo, m)} />
        ) : pendientes.length ? (
          <BotonConTexto etiqueta="Cerrar con pendientes" pregunta="Motivo para cerrar con pendientes" clase="btn dk" accion={(m) => cerrarPeriodo(periodo, { forzar: true, motivo: m })} />
        ) : (
          <button type="button" className="btn pri" disabled={pend} onClick={() => hacer(() => cerrarPeriodo(periodo, {}))}>Cerrar período</button>
        )}
      </div>
      {!cerrado && pendientes.length > 0 && (
        <div className="alert" style={{ marginBottom: 0 }}>
          <b>Antes de cerrar revise:</b>
          <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>{pendientes.map((p) => <li key={p}>{p}</li>)}</ul>
        </div>
      )}
      <p className="sub" style={{ margin: '8px 0 0' }}>Con el período cerrado no se emiten documentos de oficina, no se anulan ventas ni se cambian cierres diarios de ese mes.</p>
      <Mensaje r={r} />
    </div>
  );
}

export function Anexos({ periodo }: { periodo: string }) {
  const { pend, r, hacer } = useAccion();
  const bajar = (tipo: 'consumidor-final' | 'contribuyentes' | 'sujetos-excluidos') =>
    hacer(async () => {
      const x = await anexoCsv(periodo, tipo);
      if (x.ok && x.datos) {
        const url = URL.createObjectURL(new Blob(['﻿' + (x.datos as { csv: string }).csv], { type: 'text/csv;charset=utf-8' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = `anexo-${tipo}-${periodo}.csv`;
        a.click();
        URL.revokeObjectURL(url);
      }
      return x.ok ? { ok: true as const, mensaje: 'Anexo descargado. Valide el formato con el contador antes de subirlo a Hacienda.' } : x;
    });
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      <button type="button" className="btn" disabled={pend} onClick={() => bajar('consumidor-final')}>Anexo consumidor final (CSV)</button>
      <button type="button" className="btn" disabled={pend} onClick={() => bajar('contribuyentes')}>Anexo contribuyentes (CSV)</button>
      <button type="button" className="btn" disabled={pend} onClick={() => bajar('sujetos-excluidos')}>Anexo sujetos excluidos (CSV)</button>
      <Mensaje r={r} />
    </div>
  );
}

const CONCEPTOS: Record<string, string> = {
  efectivo: 'Efectivo de caja', tarjetas: 'Tarjetas por liquidar', clientes: 'Cuentas por cobrar', ingresos: 'Ingresos', iva_debito: 'IVA débito fiscal', devoluciones: 'Rebajas (notas de crédito)',
  faltantes: 'Faltantes de caja', sobrantes: 'Sobrantes de caja', servicios_excluidos: 'Gasto sujetos excluidos', cuentas_por_pagar: 'Cuentas por pagar',
};

export function Cuentas({ cuentas }: { cuentas: Record<string, { cuenta: string; nombre: string }> }) {
  const [c, setC] = useState(cuentas);
  const { pend, r, hacer } = useAccion();
  return (
    <form onSubmit={(e) => { e.preventDefault(); hacer(() => guardarCuentas(c)); }}>
      <table>
        <thead><tr><th>Concepto</th><th>Cuenta</th><th>Nombre en el catálogo</th></tr></thead>
        <tbody>
          {Object.keys(CONCEPTOS).filter((k) => c[k]).map((k) => (
            <tr key={k}>
              <td>{CONCEPTOS[k]}</td>
              <td><input value={c[k]!.cuenta} onChange={(e) => setC({ ...c, [k]: { ...c[k]!, cuenta: e.target.value } })} style={{ minHeight: 34, width: 120, fontFamily: "'Overpass Mono',monospace" }} required /></td>
              <td><input value={c[k]!.nombre} onChange={(e) => setC({ ...c, [k]: { ...c[k]!, nombre: e.target.value } })} style={{ minHeight: 34, width: '100%', minWidth: 260 }} required /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <button className="btn pri" disabled={pend} style={{ marginTop: 8 }}>Guardar cuentas</button>
      <Mensaje r={r} />
    </form>
  );
}

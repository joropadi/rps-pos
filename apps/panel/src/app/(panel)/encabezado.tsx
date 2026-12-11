import type { ReactNode } from 'react';
import { intentar, reporte } from '@/lib/central';
import { opcionesPeriodo, parametrosPanel, PARQUEOS_FILTRO, type Filtro } from '@/lib/periodo';
import { Descargas, Filtros } from '../componentes';

export async function Encabezado({ titulo, sub, filtro, exportar, children }: { titulo: string; sub: string; filtro?: Filtro; exportar?: string; children?: ReactNode }) {
  const cajeros = filtro ? ((await intentar(() => reporte.cajeros(filtro))).datos?.cajeros ?? []) : [];
  return (
    <>
      <h1>{titulo}</h1>
      <p className="sub">{sub}</p>
      {filtro && (
        <Filtros periodos={opcionesPeriodo()} parqueos={PARQUEOS_FILTRO} periodo={filtro.periodo} parqueo={filtro.parqueo} cajeros={cajeros} cajero={filtro.cajero}>
          {children}
          {exportar && <Descargas reporte={exportar} consulta={parametrosPanel(filtro).toString()} />}
        </Filtros>
      )}
    </>
  );
}

export function Aviso({ error }: { error: string | null }) {
  return error ? <div className="aviso">{error}</div> : null;
}

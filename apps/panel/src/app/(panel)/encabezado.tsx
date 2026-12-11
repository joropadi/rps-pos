import type { ReactNode } from 'react';
import { intentar, reporte } from '@/lib/central';
import { opcionesParqueo, opcionesPeriodo, parametrosPanel, type Filtro } from '@/lib/periodo';
import { Descargas, Filtros } from '../componentes';

export async function Encabezado({ titulo, sub, filtro, exportar, sinCajero, children }: { titulo: string; sub: string; filtro?: Filtro; exportar?: string; sinCajero?: boolean; children?: ReactNode }) {
  const [cajeros, parqueos] = filtro
    ? await Promise.all([
        intentar(() => reporte.cajeros(filtro)).then((r) => r.datos?.cajeros ?? []),
        intentar(() => reporte.parqueos()).then((r) => r.datos?.parqueos ?? []),
      ])
    : [[], []];
  return (
    <>
      <h1>{titulo}</h1>
      <p className="sub">{sub}</p>
      {filtro && (
        <Filtros periodos={opcionesPeriodo()} parqueos={opcionesParqueo(parqueos)} periodo={filtro.periodo} parqueo={filtro.parqueo} cajeros={cajeros} cajero={filtro.cajero} sinCajero={sinCajero}>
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

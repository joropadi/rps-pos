import type { ReactNode } from 'react';
import { opcionesPeriodo, PARQUEOS_FILTRO, type Filtro } from '@/lib/periodo';
import { Filtros } from '../componentes';

export function Encabezado({ titulo, sub, filtro, children }: { titulo: string; sub: string; filtro?: Filtro; children?: ReactNode }) {
  return (
    <>
      <h1>{titulo}</h1>
      <p className="sub">{sub}</p>
      {filtro && (
        <Filtros periodos={opcionesPeriodo()} parqueos={PARQUEOS_FILTRO} periodo={filtro.periodo} parqueo={filtro.parqueo}>
          {children}
        </Filtros>
      )}
    </>
  );
}

export function Aviso({ error }: { error: string | null }) {
  return error ? <div className="aviso">{error}</div> : null;
}

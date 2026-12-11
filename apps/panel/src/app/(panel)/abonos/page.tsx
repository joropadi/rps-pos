import { exigir } from '@/lib/acceso';
import { oficina } from '@/lib/admin';
import { intentar, reporte } from '@/lib/central';
import { operacion } from '@/lib/operacion';
import { leerMes, opcionesMes } from '@/lib/periodo';
import { Aviso } from '../encabezado';
import { SelectorMes } from '../operacion-ui';
import { Abonos } from './gestion';

export default async function PaginaAbonos({ searchParams }: { searchParams: Promise<{ periodo?: string }> }) {
  await exigir('abonos');
  const periodo = leerMes((await searchParams).periodo, new Date(), 'actual');
  const ops = opcionesMes();
  const [a, todos, c, p] = await Promise.all([intentar(() => operacion.abonosMes(periodo)), intentar(() => operacion.abonos()), intentar(() => oficina.clientes()), intentar(() => reporte.parqueos())]);
  // Los vigentes en el mes (con su estado de facturación) y además los suspendidos o futuros, para poder editarlos.
  const delMes = a.datos?.abonos ?? [];
  const otros = (todos.datos?.abonos ?? []).filter((x) => !delMes.some((y) => y.id === x.id));
  return (
    <>
      <h1>Abonados</h1>
      <p className="sub">Contratos mensuales de espacios: placas autorizadas en caja y facturación del mes</p>
      <SelectorMes periodo={periodo} opciones={ops} />
      <Aviso error={a.error ?? c.error} />
      {a.datos && c.datos && (
        <Abonos
          abonos={[...delMes, ...otros]}
          clientes={c.datos.clientes.filter((x) => x.activo)}
          parqueos={(p.datos?.parqueos ?? []).filter((x) => x.activo).map((x) => ({ id: x.id, nombre: x.nombre }))}
          periodo={periodo}
          etiquetaMes={ops.find((o) => o.valor === periodo)?.etiqueta.replace(' (en curso)', '') ?? periodo}
        />
      )}
    </>
  );
}

import { exigir } from '@/lib/acceso';
import { admin } from '@/lib/admin';
import { intentar } from '@/lib/central';
import { Aviso, Encabezado } from '../encabezado';
import { GestionParqueos } from './gestion';

export default async function Parqueos() {
  await exigir('parqueos');
  const p = await intentar(() => admin.parqueos());
  return (
    <>
      <Encabezado titulo="Parqueos" sub="Cada parqueo es un establecimiento de Hacienda con su punto de venta, su horario, su capacidad máxima de vehículos y sus cajas." />
      <Aviso error={p.error} />
      {p.datos && <GestionParqueos parqueos={p.datos.parqueos} />}
    </>
  );
}

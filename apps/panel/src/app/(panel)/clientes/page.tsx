import { exigir } from '@/lib/acceso';
import { oficina, TIPOS_CLIENTE } from '@/lib/admin';
import { intentar } from '@/lib/central';
import { Aviso, Encabezado } from '../encabezado';
import { GestionClientes } from './gestion';

export default async function Clientes() {
  await exigir('clientes');
  const c = await intentar(() => oficina.clientes());
  return (
    <>
      <Encabezado titulo="Clientes" sub="Clientes de oficina: jurídicos con crédito fiscal, abonados, gobierno, personas naturales y sujetos excluidos" />
      <Aviso error={c.error} />
      {c.datos && <GestionClientes clientes={c.datos.clientes} tipos={TIPOS_CLIENTE} />}
    </>
  );
}

import { exigir } from '@/lib/acceso';
import { oficina, TIPOS_DOCUMENTO } from '@/lib/admin';
import { intentar, reporte } from '@/lib/central';
import { Aviso, Encabezado } from '../encabezado';
import { FormFactura } from './formulario';

export default async function Factura() {
  await exigir('factura');
  const [c, p] = await Promise.all([intentar(() => oficina.clientes()), intentar(() => reporte.parqueos())]);
  return (
    <>
      <Encabezado titulo="Facturación detallada" sub="Crédito fiscal, factura, nota de crédito y sujeto excluido para clientes jurídicos, naturales y de gobierno" />
      <Aviso error={c.error ?? p.error} />
      {c.datos && p.datos && (
        <FormFactura
          clientes={c.datos.clientes.filter((x) => x.activo)}
          parqueos={p.datos.parqueos.filter((x) => x.activo)}
          tipos={TIPOS_DOCUMENTO}
        />
      )}
    </>
  );
}

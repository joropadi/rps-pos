import { exigir } from '@/lib/acceso';
import { admin } from '@/lib/admin';
import { intentar } from '@/lib/central';
import { Aviso, Encabezado } from '../encabezado';
import { GestionCamaras } from './gestion';

export default async function Camaras() {
  await exigir('camaras');
  const [c, p] = await Promise.all([intentar(() => admin.camaras()), intentar(() => admin.parqueos())]);
  return (
    <>
      <Encabezado titulo="Cámaras de placas" sub="Qué cámara lee las placas en cada caja y carril, y con qué exigencia. La caja la recibe con sus catálogos y la usa al presionar «Iniciar lector de placas»." />
      <Aviso error={c.error ?? p.error} />
      {c.datos && p.datos && (
        <GestionCamaras camaras={c.datos.camaras} cajas={c.datos.cajas} parqueos={p.datos.parqueos.filter((x) => x.activo).map((x) => ({ id: x.id, nombre: x.nombre }))} />
      )}
    </>
  );
}

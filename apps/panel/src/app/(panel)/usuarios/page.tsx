import { exigir } from '@/lib/acceso';
import { admin, ROLES } from '@/lib/admin';
import { intentar, reporte } from '@/lib/central';
import { Aviso, Encabezado } from '../encabezado';
import { GestionUsuarios } from './gestion';

export default async function Usuarios() {
  const sesion = await exigir('usuarios');
  const [u, p] = await Promise.all([intentar(() => admin.usuarios()), intentar(() => reporte.parqueos())]);
  return (
    <>
      <Encabezado
        titulo="Usuarios"
        sub="Alta, modificación y baja lógica: un usuario con transacciones no se elimina. Los cajeros entran a la caja de cualquiera de los parqueos que tengan asignados; oficina, consulta y administración entran a este panel."
      />
      <Aviso error={u.error ?? p.error} />
      {u.datos && p.datos && <GestionUsuarios usuarios={u.datos.usuarios} parqueos={p.datos.parqueos} roles={ROLES} yo={sesion.usuario} />}
    </>
  );
}

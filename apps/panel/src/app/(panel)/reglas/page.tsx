import { exigir } from '@/lib/acceso';
import { intentar, reporte } from '@/lib/central';
import { operacion } from '@/lib/operacion';
import { Aviso } from '../encabezado';
import { Convenios, Eventos } from './gestion';

export default async function Reglas() {
  await exigir('reglas');
  const [c, e, p] = await Promise.all([intentar(() => operacion.convenios()), intentar(() => operacion.eventos()), intentar(() => reporte.parqueos())]);
  const parqueos = (p.datos?.parqueos ?? []).filter((x) => x.activo).map((x) => ({ id: x.id, nombre: x.nombre }));
  return (
    <>
      <h1>Convenios y tarifas especiales</h1>
      <p className="sub">Reglas de cobro que las cajas aplican sin internet; los cambios llegan a las cajas en unos minutos</p>
      <Aviso error={c.error ?? e.error} />
      {c.datos && <Convenios convenios={c.datos.convenios} parqueos={parqueos} />}
      {e.datos && <Eventos eventos={e.datos.eventos} parqueos={parqueos} />}
    </>
  );
}

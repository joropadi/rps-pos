import { exigir } from '@/lib/acceso';
import { admin } from '@/lib/admin';
import { intentar } from '@/lib/central';
import { Aviso, Encabezado } from '../encabezado';
import { EditorTarifas } from './editor';

export default async function Tarifas() {
  await exigir('tarifas');
  const [t, p] = await Promise.all([intentar(() => admin.tarifas()), intentar(() => admin.parqueos())]);
  return (
    <>
      <Encabezado
        titulo="Tarifas"
        sub="Tabla de la solicitud RPS-COT-2026-001: hora o fracción por tipo de vehículo, cambio automático a nocturna a las 19:00. Solo el administrador las modifica; cada cambio aplica a los boletos emitidos desde ese momento."
      />
      <Aviso error={t.error ?? p.error} />
      {t.datos && p.datos && (
        <EditorTarifas
          vigente={t.datos.vigente}
          versiones={t.datos.versiones}
          parqueos={p.datos.parqueos.filter((x) => x.activo).map((x) => ({ id: x.id, nombre: x.nombre, horario: x.horario }))}
        />
      )}
    </>
  );
}

import { exigir } from '@/lib/acceso';
import { admin } from '@/lib/admin';
import { intentar } from '@/lib/central';
import { SelectParametro } from '../../componentes';
import { Aviso, Encabezado } from '../encabezado';
import { EditorTarifas } from './editor';

const dinero = (n: number) => `$${n.toFixed(2)}`;
const TIPOS = [
  ['moto', 'Moto'],
  ['liviano', 'Liviano'],
  ['camion_pequeno', 'Camión ≤5 t'],
  ['camion_grande', 'Camión ≥6 t'],
] as const;

export default async function Tarifas({ searchParams }: { searchParams: Promise<{ parqueo?: string }> }) {
  await exigir('tarifas');
  const pedido = (await searchParams).parqueo;
  const p = await intentar(() => admin.parqueos());
  const parqueos = p.datos?.parqueos ?? [];
  const parqueo = parqueos.find((x) => x.id === pedido) ?? parqueos.find((x) => x.activo) ?? parqueos[0];
  const t = parqueo ? await intentar(() => admin.tarifas(parqueo.id)) : { datos: null, error: p.error };
  return (
    <>
      <Encabezado
        titulo="Tarifas"
        sub="Cada parqueo tiene su propia tabla: hora o fracción por tipo de vehículo, cambio automático a nocturna a las 19:00, boleto perdido, nocturnidad y gracia. Cada cambio aplica a los boletos emitidos desde ese momento."
      />
      <Aviso error={p.error ?? t.error} />
      {t.datos && parqueo && (
        <>
          <div className="card scroll" style={{ marginBottom: 16 }}>
            <h3 style={{ margin: '0 0 8px', fontSize: 15 }}>Tarifas vigentes hoy por parqueo</h3>
            <table>
              <thead>
                <tr>
                  <th>Parqueo</th>
                  {TIPOS.map(([, n]) => <th key={n} className="n">{n} (día / noche)</th>)}
                  <th className="n">Perdido</th><th className="n">Nocturnidad</th><th className="n">Gracia</th><th>Origen</th>
                </tr>
              </thead>
              <tbody>
                {t.datos.porParqueo.map((x) => (
                  <tr key={x.parqueoId} className={x.parqueoId === parqueo.id ? 'sel' : undefined} style={x.activo ? undefined : { opacity: 0.55 }}>
                    <td><a href={`/tarifas?parqueo=${x.parqueoId}`}>{x.nombre}</a></td>
                    {TIPOS.map(([k]) => <td key={k} className="n">{dinero(x.vigente.porTipo[k].diurna)} / {dinero(x.vigente.porTipo[k].nocturna)}</td>)}
                    <td className="n">{dinero(x.vigente.boletoPerdido)}</td>
                    <td className="n">{dinero(x.vigente.nocturnidad)}</td>
                    <td className="n">{x.vigente.minutosGracia} min</td>
                    <td>{x.propia ? <span className="tag ok">Propia del parqueo</span> : <span className="tag">General</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="filters" style={{ marginBottom: 16 }}>
            <SelectParametroParqueo parqueos={parqueos.map((x) => ({ valor: x.id, etiqueta: `${x.nombre}${x.activo ? '' : ' (inactivo)'}` }))} valor={parqueo.id} />
          </div>
          <EditorTarifas
            key={parqueo.id}
            parqueo={{ id: parqueo.id, nombre: parqueo.nombre, horario: parqueo.horario }}
            vigente={t.datos.vigente}
            versiones={t.datos.versiones}
            nombres={Object.fromEntries(parqueos.map((x) => [x.id, x.nombre]))}
          />
        </>
      )}
    </>
  );
}

function SelectParametroParqueo({ parqueos, valor }: { parqueos: { valor: string; etiqueta: string }[]; valor: string }) {
  return <SelectParametro nombre="parqueo" etiqueta="Parqueo que edita" valor={valor} todos="" opciones={parqueos} sinTodos />;
}

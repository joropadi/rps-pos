import { exigir } from '@/lib/acceso';
import { coloresParqueos, intentar, reporte } from '@/lib/central';
import { DOW } from '@/lib/formato';
import { leerFiltro } from '@/lib/periodo';
import { Grafico } from '../../componentes';
import { Aviso, Encabezado } from '../encabezado';

const HORAS = Array.from({ length: 20 }, (_, i) => (i + 6) % 24);
const ORDEN = [1, 2, 3, 4, 5, 6, 0];
const p2 = (n: number) => String(n).padStart(2, '0');

export default async function Ocupacion({ searchParams }: { searchParams: Promise<{ periodo?: string; parqueo?: string; cajero?: string }> }) {
  await exigir('ocupacion');
  const f = leerFiltro(await searchParams);
  const color = await coloresParqueos();
  const { datos, error } = await intentar(() => reporte.ocupacion(f));
  const ps = datos?.parqueos ?? [];
  const mapa = ps[0];
  const max = Math.max(1, ...(mapa?.ocupacion.flat() ?? [1]));
  return (
    <>
      <Encabezado titulo="Ocupación y horas pico" sub="Vehículos dentro del parqueo por hora y entradas por hora, promedio por día operado" filtro={f} exportar="ocupacion" />
      <Aviso error={error} />
      {datos && (
        <div className={`kp${ps.length === 1 ? ' one' : ''}`} style={{ marginBottom: 16 }}>
          {ps.map((p) => {
            const picoMax = Math.max(0, ...p.ocupacion.flat());
            const ahora = p.capacidad ? p.dentroAhora / p.capacidad : 0;
            return (
              <div className="card" key={p.parqueo.id}>
                <h3><i style={{ background: `var(--${color(p.parqueo.id)})` }} />{p.parqueo.nombre}</h3>
                <div className="kv">
                  <div><b>{p.capacidad}</b><span>Capacidad máxima</span></div>
                  <div><b>{p.dentroAhora}</b><span>Dentro ahora</span><em>{Math.round(ahora * 100)} % de ocupación</em></div>
                  <div><b>{Math.round(picoMax)}</b><span>Pico promedio</span><em>{p.capacidad ? `${Math.round((picoMax / p.capacidad) * 100)} % de la capacidad` : ' '}</em></div>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {datos && (
        <div className="charts">
          <div className="card ch">
            <h3>Entradas por hora</h3>
            <p>Promedio de vehículos que entran en cada hora</p>
            <Grafico
              tipo="bar"
              formato="numero"
              etiquetas={HORAS.map((h) => `${p2(h)}:00`)}
              series={ps.map((p) => ({ nombre: p.parqueo.nombre, color: color(p.parqueo.id), valores: HORAS.map((h) => p.entradasPorHora[h] ?? 0) }))}
            />
          </div>
          {mapa && (
            <div className="card ch">
              <h3>Ocupación promedio: {mapa.parqueo.nombre}</h3>
              <p>
                Vehículos dentro por hora y día{ps.length > 1 ? ' · cambie el filtro de parqueo para ver otro parqueo' : ''}{mapa.capacidad ? `; capacidad ${mapa.capacidad}` : ''}.
                {mapa.pico ? ` Pico: ${DOW[mapa.pico.dia]} ${p2(mapa.pico.hora)}:00 con ${Math.round(mapa.pico.vehiculos)} vehículos.` : ''}
              </p>
              <div className="hm">
                <div />
                {ORDEN.map((d) => (
                  <div key={d} className="h" style={{ justifyContent: 'center' }}>{DOW[d]}</div>
                ))}
                {HORAS.map((h) => [
                  <div key={`h${h}`} className="h">{p2(h)}:00</div>,
                  ...ORDEN.map((d) => {
                    const v = mapa.ocupacion[d]?.[h] ?? 0;
                    const t = v / max;
                    return (
                      <div key={`${h}-${d}`} title={`${DOW[d]} ${p2(h)}:00 · ${Math.round(v)} vehículos`} style={{ background: `color-mix(in oklab, var(--s1) ${Math.round(t * 100)}%, var(--panel))`, color: t > 0.55 ? '#fff' : 'var(--ink)' }}>
                        {v >= 0.5 ? Math.round(v) : ''}
                      </div>
                    );
                  }),
                ])}
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}

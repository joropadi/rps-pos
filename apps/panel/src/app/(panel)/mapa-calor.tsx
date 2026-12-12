import { DOW } from '@/lib/formato';

const ORDEN = [1, 2, 3, 4, 5, 6, 0];
const p2 = (n: number) => String(n).padStart(2, '0');

/**
 * Mapa de calor hora × día de la semana. Un solo color (el del parqueo), de claro a oscuro.
 * `escala` es el valor que pinta el color completo (la capacidad, o el máximo del mapa).
 */
export function MapaCalor({ valores, horas, color, escala, texto, titulo }: {
  valores: number[][];
  horas: number[];
  color: string;
  escala: number;
  texto: (v: number) => string;
  titulo: (dia: string, hora: string, v: number) => string;
}) {
  const max = Math.max(1, escala);
  return (
    <div className="hm">
      <div />
      {ORDEN.map((d) => (
        <div key={d} className="h" style={{ justifyContent: 'center' }}>{DOW[d]}</div>
      ))}
      {horas.map((h) => [
        <div key={`h${h}`} className="h">{p2(h)}:00</div>,
        ...ORDEN.map((d) => {
          const v = valores[d]?.[h] ?? 0;
          const t = Math.min(1, v / max);
          return (
            <div key={`${h}-${d}`} title={titulo(DOW[d]!, `${p2(h)}:00`, v)} style={{ background: `color-mix(in oklab, var(--${color}) ${Math.round(t * 100)}%, var(--panel))`, color: t > 0.55 ? '#fff' : 'var(--ink)' }}>
              {texto(v)}
            </div>
          );
        }),
      ])}
    </div>
  );
}

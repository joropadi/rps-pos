import { describe, expect, it } from 'vitest';
import { consulta, leerFiltro, opcionesPeriodo } from '@/lib/periodo';

const ahora = new Date('2026-12-10T20:00:00Z'); // 10 dic 14:00 en El Salvador

describe('filtro de periodo', () => {
  it('ofrece hoy, últimos días y cuatro meses', () => {
    expect(opcionesPeriodo(ahora).map((o) => o.valor)).toEqual(['hoy', '7', '30', '92', 'm-2026-12', 'm-2026-11', 'm-2026-10', 'm-2026-09']);
  });

  it('calcula rangos en hora local', () => {
    expect(leerFiltro({ periodo: 'hoy' }, ahora)).toMatchObject({ desde: '2026-12-10', hasta: '2026-12-10' });
    expect(leerFiltro({ periodo: '7' }, ahora)).toMatchObject({ desde: '2026-12-04', hasta: '2026-12-10' });
    expect(leerFiltro({ periodo: 'm-2026-11' }, ahora)).toMatchObject({ desde: '2026-11-01', hasta: '2026-11-30' });
    expect(leerFiltro({ periodo: 'm-2026-12' }, ahora)).toMatchObject({ desde: '2026-12-01', hasta: '2026-12-10' });
  });

  it('usa 30 días y ambos parqueos por defecto, y separa el parqueo en la consulta', () => {
    const f = leerFiltro({ periodo: 'inventado', parqueo: 'Otro Parqueo!' }, ahora);
    expect(f).toMatchObject({ periodo: '30', parqueo: 'ambos', desde: '2026-11-11' });
    expect(consulta(f).has('parqueo')).toBe(false);
    expect(consulta(leerFiltro({ parqueo: 'octava' }, ahora)).get('parqueo')).toBe('octava');
  });
});

describe('meses para los reportes mensuales', () => {
  it('lista los últimos 13 meses y por defecto propone el anterior', async () => {
    const { leerMes, opcionesMes } = await import('@/lib/periodo');
    expect(opcionesMes(ahora).slice(0, 3).map((o) => o.valor)).toEqual(['2026-12', '2026-11', '2026-10']);
    expect(leerMes(undefined, ahora)).toBe('2026-11');
    expect(leerMes(undefined, ahora, 'actual')).toBe('2026-12');
    expect(leerMes('2026-10', ahora)).toBe('2026-10');
    expect(leerMes('2020-01', ahora)).toBe('2026-11');
  });
});

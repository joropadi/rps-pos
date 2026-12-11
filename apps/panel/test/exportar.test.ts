import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const { aExcel, aPdf } = await import('@/lib/archivos');
const { describirFiltro, nombreArchivo, textoCelda } = await import('@/lib/exportar');
const { leerFiltro, consulta } = await import('@/lib/periodo');
const ExcelJS = (await import('exceljs')).default;

const ahora = new Date('2026-12-10T20:00:00Z');
const doc = {
  reporte: 'cierres',
  titulo: 'Cierres de caja',
  filtros: 'Últimos 30 días',
  generado: '10/12/2026 14:00',
  bloques: [
    {
      parqueo: 'La Octava',
      secciones: [
        {
          titulo: 'Cortes de caja por turno',
          columnas: [
            { titulo: 'Fecha', tipo: 'fecha' as const },
            { titulo: 'Cajero', tipo: 'texto' as const },
            { titulo: 'Cierre', tipo: 'fechahora' as const },
            { titulo: 'Sistema', tipo: 'dinero' as const },
          ],
          filas: [['2026-12-10', 'Ana López', '2026-12-10T20:00:00Z', 9.5]],
          total: ['Total', '1 corte', null, 9.5],
        },
      ],
    },
    { parqueo: 'Cruz Roja', secciones: [{ titulo: 'Cortes de caja por turno', columnas: [{ titulo: 'Fecha', tipo: 'fecha' as const }], filas: [] }] },
  ],
};

describe('exportación de reportes', () => {
  it('filtra por cajero y lo describe', () => {
    const f = leerFiltro({ periodo: '30', parqueo: 'octava', cajero: 'Ana López' }, ahora);
    expect(f.cajero).toBe('Ana López');
    expect(consulta(f).get('cajero')).toBe('Ana López');
    expect(consulta(leerFiltro({}, ahora)).has('cajero')).toBe(false);
    expect(describirFiltro(f)).toContain('Cajero: Ana López');
    expect(nombreArchivo(doc, f, 'pdf')).toBe('RPS_Cierres_de_caja_2026-11-11_a_2026-12-10_La_Octava_Ana_Lopez.pdf');
  });

  it('formatea celdas', () => {
    expect(textoCelda(1234.5, 'dinero')).toBe('$1,234.50');
    expect(textoCelda(-2, 'dinero')).toBe('-$2.00');
    expect(textoCelda('2026-12-10', 'fecha')).toBe('10/12/2026');
    expect(textoCelda('2026-12-10T20:00:00Z', 'fechahora')).toBe('10/12/2026 14:00');
    expect(textoCelda('Total', 'fecha')).toBe('Total');
  });

  it('genera un Excel con una hoja por parqueo', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await aExcel(doc)) as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['La Octava', 'Cruz Roja']);
    const ws = wb.getWorksheet('La Octava')!;
    const valores = ws.getSheetValues().flat().filter((v) => v !== undefined && v !== null);
    expect(valores).toContain('Ana López');
    expect(valores).toContain(9.5);
  });

  it('genera un PDF válido', async () => {
    const pdf = await aPdf(doc);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1000);
  });
});

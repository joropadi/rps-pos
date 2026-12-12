import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ImpresoraDispositivo } from '../src/impresora';

describe('ImpresoraDispositivo', () => {
  it('escribe ESC/POS crudo con corte y apertura de gaveta', async () => {
    const ruta = join(mkdtempSync(join(tmpdir(), 'rps-')), 'lp0');
    await new ImpresoraDispositivo(ruta).imprimir({ texto: 'BOLETO 2027-000001', qr: 'abc' }, { abrirGaveta: true });
    const b = readFileSync(ruta);
    expect(b.subarray(0, 2)).toEqual(Buffer.from([0x1b, 0x40]));
    expect(b.includes(Buffer.from('BOLETO 2027-000001'))).toBe(true);
    expect(b.includes(Buffer.from([0x1d, 0x56, 0x42, 0x00]))).toBe(true);
    expect(b.subarray(-5)).toEqual(Buffer.from([0x1b, 0x70, 0, 25, 250]));
  });
});

import { describe, expect, it } from 'vitest';
import { leerPlaca } from '../src/placas';

describe('leerPlaca', () => {
  it.each([
    ['P123456', 'P', 'liviano', 'ninguna'],
    ['p-123456', 'P', 'liviano', 'ninguna'],
    ['A12345', 'A', 'liviano', 'ninguna'],
    ['D1234', 'D', 'liviano', 'ninguna'],
    ['M123456', 'M', 'moto', 'ninguna'],
    ['M1A2B3', 'M', 'moto', 'ninguna'],
    ['C12345', 'C', null, 'elegir_tamano_camion'],
    ['N12345', 'N', null, 'asignacion_manual'],
    ['O123', 'O', null, 'asignacion_manual'],
    ['MI1234', 'MI', null, 'asignacion_manual'],
    ['CR123', 'CR', null, 'asignacion_manual'],
    ['PR12345', 'PR', null, 'asignacion_manual'],
    ['AB 1234', 'AB', null, 'tarifa_por_definir'],
    ['MB-12345', 'MB', null, 'tarifa_por_definir'],
    ['CD 123', 'CD', null, 'asignacion_manual'],
    ['RE 12345', 'RE', 'camion_grande', 'elegir_tamano_camion'],
  ] as const)('%s → clase %s', (texto, clase, tipo, accion) => {
    const r = leerPlaca(texto);
    expect(r.clase).toBe(clase);
    expect(r.definicion?.tipoSugerido ?? null).toBe(tipo);
    expect(r.accion).toBe(accion);
    expect(r.ambigua).toBe(false);
  });

  it.each([
    ['MB12345', 'MB', 'M'],
    ['AB1234', 'AB', 'A'],
    ['CD123', 'CD', 'C'],
    ['CC123', 'CC', 'C'],
    ['RE12345', 'RE', 'R'],
  ] as const)('%s sin separador es ambigua entre %s y %s + serie hexadecimal', (texto, clase, alt) => {
    const r = leerPlaca(texto);
    expect(r.clase).toBe(clase);
    expect(r.ambigua).toBe(true);
    expect(r.alternativa?.clase).toBe(alt);
    expect(r.accion).toBe('asignacion_manual');
  });

  it('prefijo desconocido pide asignación manual', () => {
    const r = leerPlaca('X999');
    expect(r.clase).toBeNull();
    expect(r.accion).toBe('asignacion_manual');
  });
});

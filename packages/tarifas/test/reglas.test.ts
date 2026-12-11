import { describe, expect, it } from 'vitest';
import { calcularConReglas, eventoPara, HORARIO_LA_OCTAVA, TARIFAS_RPS_2026, type Convenio, type EventoTarifa } from '../src';

const base = { tipo: 'liviano' as const, entrada: '2026-12-11T09:10:00-06:00', salida: '2026-12-11T12:30:00-06:00', horario: HORARIO_LA_OCTAVA, tabla: TARIFAS_RPS_2026 };
const conv = (tipo: Convenio['tipo'], valor: number): Convenio => ({ id: 'c', nombre: 'Farmacia', tipo, valor, parqueos: null, activo: true });

describe('reglas de cobro', () => {
  it('sin reglas es igual al cálculo normal', () => {
    expect(calcularConReglas(base)).toMatchObject({ total: 4, subtotal: 4, montoDescuento: 0 });
  });
  it('convenios: horas gratis, monto fijo, porcentaje y tarifa plana', () => {
    expect(calcularConReglas({ ...base, descuento: { tipo: 'convenio', convenio: conv('horas_gratis', 1) } })).toMatchObject({ total: 3, montoDescuento: 1 });
    expect(calcularConReglas({ ...base, descuento: { tipo: 'convenio', convenio: conv('monto_fijo', 10) } })).toMatchObject({ total: 0, montoDescuento: 4 });
    expect(calcularConReglas({ ...base, descuento: { tipo: 'convenio', convenio: conv('porcentaje', 25) } })).toMatchObject({ total: 3, montoDescuento: 1 });
    expect(calcularConReglas({ ...base, descuento: { tipo: 'convenio', convenio: conv('tarifa_plana', 1.5) } })).toMatchObject({ total: 1.5, montoDescuento: 2.5 });
  });
  it('cortesía y abonado dejan el cobro en cero con su línea', () => {
    const r = calcularConReglas({ ...base, descuento: { tipo: 'cortesia', motivo: 'Cliente frecuente' } });
    expect(r.total).toBe(0);
    expect(r.lineas.at(-1)).toMatchObject({ codigo: 'descuento', concepto: 'Cortesía: Cliente frecuente', total: -4 });
  });
  it('evento: monto fijo por tipo y recargo por boleto perdido', () => {
    const ev: EventoTarifa = { id: 'e', nombre: 'Concierto', parqueos: ['octava'], desde: '2026-12-11T08:00:00-06:00', hasta: '2026-12-11T23:00:00-06:00', montoPorTipo: { moto: 2, liviano: 5, camion_pequeno: 8, camion_grande: 10 }, activo: true };
    expect(eventoPara([ev], 'cruzroja', base.entrada)).toBeNull();
    expect(eventoPara([ev], 'octava', base.entrada)).toBe(ev);
    expect(calcularConReglas({ ...base, evento: ev, boletoPerdido: true })).toMatchObject({ total: 7, subtotal: 7 });
  });
});

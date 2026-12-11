import { describe, expect, it } from 'vitest';
import {
  HORARIO_CRUZ_ROJA,
  HORARIO_LA_OCTAVA,
  TARIFAS_RPS_2026,
  tarifaVigente,
  calcularCobro,
  desglosarIva,
  type SolicitudCobro,
  type TablaTarifas,
  type TipoVehiculo,
} from '../src/tarifas';

// 10 dic 2026 = jueves, 11 dic = viernes, 14 dic = lunes.
const t = (dia: string, hora: string) => `2026-12-${dia}T${hora}:00-06:00`;

function cobro(tipo: TipoVehiculo, entrada: string, salida: string, extra: Partial<SolicitudCobro> = {}) {
  return calcularCobro({ tipo, entrada, salida, horario: HORARIO_LA_OCTAVA, tabla: TARIFAS_RPS_2026, ...extra });
}

describe('hora o fracción, tarifa diurna', () => {
  it.each([
    ['liviano', '10:00', '10:05', 1],
    ['liviano', '10:00', '11:00', 1],
    ['liviano', '10:00', '11:01', 2],
    ['liviano', '06:00', '18:00', 12],
    ['moto', '08:00', '10:30', 3],
    ['camion_pequeno', '09:00', '10:15', 4],
    ['camion_grande', '09:00', '10:15', 5],
    ['camion_grande', '07:00', '07:01', 2.5],
  ] as const)('%s de %s a %s cobra $%s', (tipo, e, s, total) => {
    expect(cobro(tipo, t('10', e), t('10', s)).total).toBe(total);
  });

  it('una estadía de 0 minutos cobra la primera hora', () => {
    expect(cobro('liviano', t('10', '10:00'), t('10', '10:00')).total).toBe(1);
  });
});

describe('cambio a tarifa nocturna a las 19:00', () => {
  it('liviano 18:30 a 20:10 cobra 1 hora diurna y 1 nocturna', () => {
    const r = cobro('liviano', t('10', '18:30'), t('10', '20:10'));
    expect(r.lineas.map((l) => [l.codigo, l.cantidad])).toEqual([
      ['hora_diurna', 1],
      ['hora_nocturna', 1],
    ]);
    expect(r.total).toBe(3);
  });

  it('con la regla hora_de_salida todo se cobra a tarifa nocturna', () => {
    const tabla: TablaTarifas = { ...TARIFAS_RPS_2026, reglaTramos: 'hora_de_salida' };
    expect(cobro('liviano', t('10', '18:30'), t('10', '20:10'), { tabla }).total).toBe(4);
  });

  it('una hora que empieza 18:59 es diurna', () => {
    expect(cobro('liviano', t('10', '18:59'), t('10', '19:30')).total).toBe(1);
  });

  it('una hora que empieza 19:00 es nocturna', () => {
    expect(cobro('liviano', t('10', '19:00'), t('10', '19:30')).total).toBe(2);
  });

  it.each([
    ['moto', 3],
    ['liviano', 5],
    ['camion_pequeno', 6],
    ['camion_grande', 9.5],
  ] as const)('%s de 18:00 a 21:00 cobra $%s', (tipo, total) => {
    expect(cobro(tipo, t('10', '18:00'), t('10', '21:00')).total).toBe(total);
  });

  it('entrada después de medianoche en La Octava es nocturna', () => {
    expect(cobro('liviano', t('11', '00:20'), t('11', '00:50')).total).toBe(2);
  });
});

describe('boleto perdido', () => {
  it('suma $2.00 al tiempo', () => {
    const r = cobro('liviano', t('10', '09:00'), t('10', '09:30'), { boletoPerdido: true });
    expect(r.total).toBe(3);
    expect(r.lineas.at(-1)?.codigo).toBe('boleto_perdido');
  });

  it('de noche suma $2.00 a la hora nocturna', () => {
    expect(cobro('camion_grande', t('10', '20:00'), t('10', '20:30'), { boletoPerdido: true }).total).toBe(5.5);
  });
});

describe('nocturnidad', () => {
  it('La Octava: liviano que queda después de la 1:00 paga nocturnidad y horas del día siguiente', () => {
    const r = cobro('liviano', t('10', '23:30'), t('11', '07:15'));
    expect(r.nocturnidad).toBe(true);
    expect(r.lineas.map((l) => [l.codigo, l.cantidad, l.total])).toEqual([
      ['hora_diurna', 2, 2],
      ['hora_nocturna', 2, 4],
      ['nocturnidad', 1, 10],
    ]);
    expect(r.total).toBe(16);
  });

  it('La Octava: retiro justo a la 1:00 no paga nocturnidad', () => {
    const r = cobro('liviano', t('10', '23:30'), t('11', '01:00'));
    expect(r.nocturnidad).toBe(false);
    expect(r.total).toBe(4);
  });

  it('Cruz Roja: vehículo del viernes retirado el lunes paga una sola nocturnidad', () => {
    const r = cobro('liviano', t('11', '16:00'), t('14', '07:30'), { horario: HORARIO_CRUZ_ROJA });
    expect(r.lineas.map((l) => [l.codigo, l.cantidad])).toEqual([
      ['hora_diurna', 2],
      ['nocturnidad', 1],
    ]);
    expect(r.total).toBe(12);
  });

  it('Cruz Roja: salida antes del cierre no paga nocturnidad', () => {
    expect(cobro('liviano', t('10', '16:30'), t('10', '16:59'), { horario: HORARIO_CRUZ_ROJA }).total).toBe(1);
  });

  it('nocturnidad con boleto perdido suma ambos recargos', () => {
    expect(cobro('moto', t('10', '22:00'), t('11', '06:30'), { boletoPerdido: true }).total).toBe(1 * 3 + 10 + 1 + 2);
  });
});

describe('tiempo de gracia', () => {
  const tabla: TablaTarifas = { ...TARIFAS_RPS_2026, minutosGracia: 10 };

  it('estadía dentro de la gracia no paga tiempo', () => {
    const r = cobro('liviano', t('10', '10:00'), t('10', '10:08'), { tabla });
    expect(r.dentroDeGracia).toBe(true);
    expect(r.total).toBe(0);
  });

  it('estadía que pasa la gracia paga la hora completa', () => {
    expect(cobro('liviano', t('10', '10:00'), t('10', '10:11'), { tabla }).total).toBe(1);
  });

  it('boleto perdido se cobra aunque esté dentro de la gracia', () => {
    expect(cobro('liviano', t('10', '10:00'), t('10', '10:05'), { tabla, boletoPerdido: true }).total).toBe(2);
  });
});

describe('IVA', () => {
  it.each([
    [1, 0.88, 0.12],
    [2, 1.77, 0.23],
    [37, 32.74, 4.26],
    [101.98, 90.25, 11.73],
  ])('total $%s → gravada $%s + IVA $%s', (total, gravada, iva) => {
    expect(desglosarIva(total)).toEqual({ gravada, iva });
  });

  it('gravada + IVA siempre cuadra con el total', () => {
    for (let c = 1; c <= 20000; c += 7) {
      const total = c / 100;
      const { gravada, iva } = desglosarIva(total);
      expect(Math.round((gravada + iva) * 100)).toBe(c);
    }
  });

  it('el cobro incluye el desglose del documento', () => {
    const r = cobro('camion_grande', t('10', '07:40'), t('10', '21:15'));
    expect(r.total).toBe(37);
    expect(r.gravada + r.iva).toBeCloseTo(37, 10);
  });
});

describe('tarifas configurables', () => {
  it('usa los montos de la tabla que recibe', () => {
    const tabla: TablaTarifas = {
      ...TARIFAS_RPS_2026,
      porTipo: { ...TARIFAS_RPS_2026.porTipo, moto: { diurna: 0.75, nocturna: 0.75 } },
    };
    expect(cobro('moto', t('10', '08:00'), t('10', '10:30'), { tabla }).total).toBe(2.25);
  });
});

describe('validaciones', () => {
  it('rechaza salida anterior a la entrada', () => {
    expect(() => cobro('liviano', t('10', '10:00'), t('10', '09:00'))).toThrow(/anterior/);
  });

  it('exige zona horaria en las fechas', () => {
    expect(() => cobro('liviano', '2026-12-10T10:00:00', t('10', '11:00'))).toThrow(/zona horaria/);
  });
});

describe('versiones de tarifas', () => {
  const nueva = { ...TARIFAS_RPS_2026, porTipo: { ...TARIFAS_RPS_2026.porTipo, liviano: { diurna: 1.5, nocturna: 2.5 } } };
  const versiones = [
    { desde: '2026-01-01T06:00:00Z', tabla: TARIFAS_RPS_2026 },
    { desde: '2026-12-10T20:00:00Z', tabla: nueva },
  ];
  it('usa la versión vigente a la hora de entrada', () => {
    expect(tarifaVigente(versiones, '2026-12-10T19:59:00Z')).toBe(TARIFAS_RPS_2026);
    expect(tarifaVigente(versiones, '2026-12-10T20:00:00Z')).toBe(nueva);
    expect(tarifaVigente([...versiones].reverse(), '2026-12-11T00:00:00Z')).toBe(nueva);
  });
  it('antes de la primera versión usa la más antigua y sin versiones usa la tabla base', () => {
    expect(tarifaVigente(versiones, '2025-06-01T00:00:00Z')).toBe(TARIFAS_RPS_2026);
    expect(tarifaVigente([], '2026-12-10T00:00:00Z')).toBe(TARIFAS_RPS_2026);
  });
});

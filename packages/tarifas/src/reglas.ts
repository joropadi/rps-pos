import { calcularCobro, desglosarIva, type LineaCobro, type ResultadoCobro, type SolicitudCobro, type TipoVehiculo } from './tarifas';

/** Tarifa especial de un día o evento: un monto fijo por vehículo según su tipo. */
export interface EventoTarifa {
  id: string;
  nombre: string;
  /** Parqueos donde aplica; null es todos. */
  parqueos: string[] | null;
  /** Instantes ISO: aplica a los vehículos que entran en este rango. */
  desde: string;
  hasta: string;
  montoPorTipo: Record<TipoVehiculo, number>;
  activo: boolean;
}

/** Convenio con un comercio o empresa: lo que descuenta su sello o validación. */
export interface Convenio {
  id: string;
  nombre: string;
  tipo: 'horas_gratis' | 'monto_fijo' | 'porcentaje' | 'tarifa_plana';
  /** Horas, dólares, porcentaje (0-100) o precio final, según el tipo. */
  valor: number;
  parqueos: string[] | null;
  activo: boolean;
  /** Primer día en que rige (AAAA-MM-DD); sin fecha, desde que se crea. */
  desde?: string | null;
  /** Último día en que rige (AAAA-MM-DD); sin fecha, hasta que se desactive. */
  hasta?: string | null;
}

/** Un convenio aplica en una fecha si está activo y la fecha cae dentro de su vigencia. */
export function convenioVigente(c: Pick<Convenio, 'activo' | 'desde' | 'hasta'>, fecha: string): boolean {
  return c.activo && (!c.desde || c.desde <= fecha) && (!c.hasta || c.hasta >= fecha);
}

export type Descuento =
  | { tipo: 'convenio'; convenio: Convenio }
  | { tipo: 'cortesia'; motivo: string }
  | { tipo: 'abonado'; cliente: string };

const r2 = (n: number) => Math.round(n * 100) / 100;

export const aplicaEn = (parqueos: string[] | null, parqueoId: string) => parqueos === null || parqueos.includes(parqueoId);

/** Evento vigente para un vehículo que entró a esta hora en este parqueo. */
export function eventoPara(eventos: EventoTarifa[], parqueoId: string, entrada: string): EventoTarifa | null {
  const t = new Date(entrada).getTime();
  return eventos.find((e) => e.activo && aplicaEn(e.parqueos, parqueoId) && new Date(e.desde).getTime() <= t && t <= new Date(e.hasta).getTime()) ?? null;
}

function rehacer(lineas: LineaCobro[], base: ResultadoCobro): ResultadoCobro {
  const total = Math.max(0, r2(lineas.reduce((a, l) => a + l.total, 0)));
  const { gravada, iva } = desglosarIva(total);
  return { ...base, lineas, total, gravada, iva };
}

/**
 * Cobro con las reglas del día: tarifa de evento (monto fijo por tipo, más el recargo por boleto perdido)
 * y descuento por convenio, cortesía o abonado. El total nunca baja de cero.
 */
export function calcularConReglas(s: SolicitudCobro & { evento?: EventoTarifa | null; descuento?: Descuento | null }): ResultadoCobro & { subtotal: number; montoDescuento: number } {
  let r = calcularCobro(s);
  if (s.evento) {
    const lineas: LineaCobro[] = [{ codigo: 'evento', concepto: `Tarifa ${s.evento.nombre}`, cantidad: 1, precioUnitario: s.evento.montoPorTipo[s.tipo], total: s.evento.montoPorTipo[s.tipo] }];
    const perdido = r.lineas.find((l) => l.codigo === 'boleto_perdido');
    if (perdido) lineas.push(perdido);
    r = rehacer(lineas, r);
  }
  const subtotal = r.total;
  const d = s.descuento;
  if (!d) return { ...r, subtotal, montoDescuento: 0 };
  let monto = 0;
  let concepto = '';
  if (d.tipo === 'cortesia') {
    monto = subtotal;
    concepto = `Cortesía: ${d.motivo}`;
  } else if (d.tipo === 'abonado') {
    monto = subtotal;
    concepto = `Abonado: ${d.cliente}`;
  } else {
    const c = d.convenio;
    concepto = `Convenio ${c.nombre}`;
    if (c.tipo === 'monto_fijo') monto = c.valor;
    else if (c.tipo === 'porcentaje') monto = r2((subtotal * Math.min(100, Math.max(0, c.valor))) / 100);
    else if (c.tipo === 'tarifa_plana') monto = subtotal - c.valor;
    else {
      // Horas gratis: se descuentan las primeras horas cobradas, al precio de cada una.
      let quedan = Math.floor(c.valor);
      for (const l of r.lineas.filter((x) => x.codigo === 'hora_diurna' || x.codigo === 'hora_nocturna' || x.codigo === 'evento')) {
        const n = l.codigo === 'evento' ? (quedan > 0 ? 1 : 0) : Math.min(quedan, l.cantidad);
        monto += l.codigo === 'evento' ? (n ? l.total : 0) : n * l.precioUnitario;
        quedan -= n;
        if (quedan <= 0) break;
      }
    }
  }
  monto = r2(Math.min(subtotal, Math.max(0, monto)));
  if (!monto) return { ...r, subtotal, montoDescuento: 0 };
  const lineas = [...r.lineas, { codigo: 'descuento' as const, concepto, cantidad: 1, precioUnitario: -monto, total: -monto }];
  return { ...rehacer(lineas, r), subtotal, montoDescuento: monto };
}

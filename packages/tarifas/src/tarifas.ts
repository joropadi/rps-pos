/**
 * Motor de tarifas de Republic Parking.
 *
 * Calcula el cobro de una estadía por hora o fracción, con tarifa diurna y
 * nocturna por tipo de vehículo, recargo por boleto perdido y nocturnidad
 * cuando el vehículo queda dentro después del cierre del parqueo.
 *
 * Todo el cálculo se hace en centavos para evitar errores de redondeo.
 * El Salvador usa UTC-6 todo el año (sin horario de verano).
 */

export type TipoVehiculo = 'moto' | 'liviano' | 'camion_pequeno' | 'camion_grande';

export const TIPOS_VEHICULO: Record<TipoVehiculo, string> = {
  moto: 'Moto',
  liviano: 'V. liviano',
  camion_pequeno: 'Camión pequeño hasta 5 ton',
  camion_grande: 'Camión grande 6 ton en adelante',
};

/** Montos en dólares, IVA incluido. */
export interface TarifaVehiculo {
  diurna: number;
  nocturna: number;
}

/**
 * Regla para estadías que cruzan el cambio de tarifa (19:00).
 * - `inicio_de_hora`: cada hora o fracción se cobra a la tarifa vigente al inicio de esa hora (propuesta TDW).
 * - `hora_de_salida`: todas las horas se cobran a la tarifa vigente a la hora de salida.
 * PENDIENTE: confirmar con RPS (ver docs/decisiones-pendientes.md).
 */
export type ReglaTramos = 'inicio_de_hora' | 'hora_de_salida';

export interface TablaTarifas {
  /** Fecha desde la que aplica la tabla (AAAA-MM-DD). */
  vigenteDesde: string;
  porTipo: Record<TipoVehiculo, TarifaVehiculo>;
  boletoPerdido: number;
  nocturnidad: number;
  /** Hora local en que empieza la tarifa diurna (6 = 06:00). */
  inicioDiurno: number;
  /** Hora local en que empieza la tarifa nocturna (19 = 19:00). */
  inicioNocturno: number;
  /** Estadías de hasta estos minutos no pagan tiempo. PENDIENTE: confirmar con RPS. */
  minutosGracia: number;
  reglaTramos: ReglaTramos;
}

export interface HorarioParqueo {
  /** Hora de apertura "HH:MM". */
  abre: string;
  /** Hora de cierre "HH:MM". Si es menor o igual que la apertura, cierra al día siguiente. */
  cierra: string;
  /** Días que abre: 0 = domingo … 6 = sábado. */
  dias: number[];
}

export interface SolicitudCobro {
  tipo: TipoVehiculo;
  /** Fecha y hora ISO 8601 con zona, por ejemplo 2026-12-10T18:30:00-06:00. */
  entrada: string;
  salida: string;
  boletoPerdido?: boolean;
  horario: HorarioParqueo;
  tabla: TablaTarifas;
}

export type CodigoLinea = 'hora_diurna' | 'hora_nocturna' | 'nocturnidad' | 'boleto_perdido' | 'evento' | 'descuento';

export interface LineaCobro {
  codigo: CodigoLinea;
  concepto: string;
  cantidad: number;
  precioUnitario: number;
  total: number;
}

export interface ResultadoCobro {
  lineas: LineaCobro[];
  /** Total con IVA incluido. */
  total: number;
  /** Ventas gravadas (total sin IVA), redondeado una sola vez por documento. */
  gravada: number;
  iva: number;
  horasCobradas: number;
  minutosEstadia: number;
  nocturnidad: boolean;
  dentroDeGracia: boolean;
}

/** Tabla de la solicitud RPS-COT-2026-001. */
export const TARIFAS_RPS_2026: TablaTarifas = {
  vigenteDesde: '2026-12-01',
  porTipo: {
    moto: { diurna: 1.0, nocturna: 1.0 },
    liviano: { diurna: 1.0, nocturna: 2.0 },
    camion_pequeno: { diurna: 2.0, nocturna: 2.0 },
    camion_grande: { diurna: 2.5, nocturna: 3.5 },
  },
  boletoPerdido: 2.0,
  nocturnidad: 10.0,
  inicioDiurno: 6,
  inicioNocturno: 19,
  minutosGracia: 0,
  reglaTramos: 'inicio_de_hora',
};

export const HORARIO_LA_OCTAVA: HorarioParqueo = { abre: '06:00', cierra: '01:00', dias: [0, 1, 2, 3, 4, 5, 6] };
export const HORARIO_CRUZ_ROJA: HorarioParqueo = { abre: '07:00', cierra: '17:00', dias: [1, 2, 3, 4, 5] };

const OFFSET_MS = -6 * 3_600_000;
const HORA_MS = 3_600_000;
const DIA_MS = 86_400_000;
const IVA = 0.13;

const centavos = (usd: number): number => Math.round(usd * 100);
const dolares = (c: number): number => c / 100;

/** Partes de la hora local de El Salvador para un instante. */
function local(ms: number): { dia: number; hora: number; minuto: number; medianoche: number } {
  const d = new Date(ms + OFFSET_MS);
  const medianoche = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - OFFSET_MS;
  return { dia: d.getUTCDay(), hora: d.getUTCHours(), minuto: d.getUTCMinutes(), medianoche };
}

function minutosDe(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) throw new Error(`Hora inválida: ${hhmm}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

function instante(iso: string): number {
  if (!/(Z|[+-]\d{2}:\d{2})$/.test(iso)) {
    throw new Error(`La fecha debe incluir zona horaria: ${iso}`);
  }
  const t = Date.parse(iso);
  if (Number.isNaN(t)) throw new Error(`Fecha inválida: ${iso}`);
  return t;
}

/** Hora de cierre de la jornada a la que pertenece la entrada. */
export function cierreDeJornada(horario: HorarioParqueo, entradaMs: number): number {
  const abre = minutosDe(horario.abre) * 60_000;
  const cierra = minutosDe(horario.cierra) * 60_000;
  const { medianoche } = local(entradaMs);
  let apertura = medianoche + abre;
  if (entradaMs < apertura) apertura -= DIA_MS;
  const cierre = apertura - abre + cierra + (cierra <= abre ? DIA_MS : 0);
  return Math.max(cierre, entradaMs);
}

/** Primera apertura del parqueo después de un instante, respetando los días que abre. */
export function siguienteApertura(horario: HorarioParqueo, desdeMs: number): number {
  const abre = minutosDe(horario.abre) * 60_000;
  let { medianoche } = local(desdeMs);
  for (let i = 0; i < 8; i++) {
    const apertura = medianoche + abre;
    if (apertura >= desdeMs && horario.dias.includes(local(apertura).dia)) return apertura;
    medianoche += DIA_MS;
  }
  throw new Error('El horario no tiene días de apertura');
}

function esNocturna(tabla: TablaTarifas, ms: number): boolean {
  const { hora } = local(ms);
  return hora >= tabla.inicioNocturno || hora < tabla.inicioDiurno;
}

interface Horas {
  diurnas: number;
  nocturnas: number;
}

/** Cuenta horas o fracción entre dos instantes y las clasifica en diurnas y nocturnas. */
function contarHoras(tabla: TablaTarifas, desde: number, hasta: number, salida: number, acc: Horas): void {
  const n = Math.max(1, Math.ceil((hasta - desde) / HORA_MS));
  for (let i = 0; i < n; i++) {
    const ref = tabla.reglaTramos === 'hora_de_salida' ? salida : desde + i * HORA_MS;
    if (esNocturna(tabla, ref)) acc.nocturnas++;
    else acc.diurnas++;
  }
}

/** Separa un total con IVA incluido en gravada e IVA, con un solo redondeo. */
export function desglosarIva(total: number): { gravada: number; iva: number } {
  const totalC = centavos(total);
  const gravadaC = Math.round(totalC / (1 + IVA));
  return { gravada: dolares(gravadaC), iva: dolares(totalC - gravadaC) };
}

export function calcularCobro(s: SolicitudCobro): ResultadoCobro {
  const entrada = instante(s.entrada);
  const salida = instante(s.salida);
  if (salida < entrada) throw new Error('La salida es anterior a la entrada');
  const tarifa = s.tabla.porTipo[s.tipo];
  if (!tarifa) throw new Error(`Tipo de vehículo sin tarifa: ${s.tipo}`);

  const minutosEstadia = Math.round((salida - entrada) / 60_000);
  const cierre = cierreDeJornada(s.horario, entrada);
  const nocturnidad = salida > cierre;
  const dentroDeGracia = !nocturnidad && s.tabla.minutosGracia > 0 && minutosEstadia <= s.tabla.minutosGracia;

  const horas: Horas = { diurnas: 0, nocturnas: 0 };
  if (!dentroDeGracia) {
    contarHoras(s.tabla, entrada, Math.min(salida, cierre), salida, horas);
    if (nocturnidad) {
      const apertura = siguienteApertura(s.horario, cierre);
      if (salida > apertura) contarHoras(s.tabla, apertura, salida, salida, horas);
    }
  }

  const lineas: LineaCobro[] = [];
  const agregar = (codigo: CodigoLinea, concepto: string, cantidad: number, precio: number) => {
    if (cantidad <= 0) return;
    lineas.push({ codigo, concepto, cantidad, precioUnitario: precio, total: dolares(cantidad * centavos(precio)) });
  };
  agregar('hora_diurna', 'Hora o fracción diurna', horas.diurnas, tarifa.diurna);
  agregar('hora_nocturna', 'Hora o fracción nocturna', horas.nocturnas, tarifa.nocturna);
  if (nocturnidad) agregar('nocturnidad', 'Nocturnidad (vehículo no retirado al cierre)', 1, s.tabla.nocturnidad);
  if (s.boletoPerdido) agregar('boleto_perdido', 'Recargo por boleto perdido', 1, s.tabla.boletoPerdido);

  const totalC = lineas.reduce((a, l) => a + centavos(l.total), 0);
  const total = dolares(totalC);
  const { gravada, iva } = desglosarIva(total);

  return {
    lineas,
    total,
    gravada,
    iva,
    horasCobradas: horas.diurnas + horas.nocturnas,
    minutosEstadia,
    nocturnidad,
    dentroDeGracia,
  };
}

/** Una versión de la tabla de tarifas y el instante desde el que aplica. */
export interface VersionTarifas {
  /** Instante ISO 8601 desde el que aplica. */
  desde: string;
  tabla: TablaTarifas;
}

/**
 * Tabla que corresponde a un boleto: la última versión vigente a su hora de entrada.
 * Así, un cambio de tarifas aplica a los boletos emitidos después del cambio.
 */
export function tarifaVigente(versiones: VersionTarifas[], momento: string | number | Date, respaldo: TablaTarifas = TARIFAS_RPS_2026): TablaTarifas {
  const t = new Date(momento).getTime();
  let elegida: VersionTarifas | null = null;
  for (const v of versiones) {
    const d = new Date(v.desde).getTime();
    if (d <= t && (!elegida || d >= new Date(elegida.desde).getTime())) elegida = v;
  }
  if (elegida) return elegida.tabla;
  // Antes de la primera versión registrada aplica la más antigua.
  const primera = [...versiones].sort((a, b) => a.desde.localeCompare(b.desde))[0];
  return primera?.tabla ?? respaldo;
}

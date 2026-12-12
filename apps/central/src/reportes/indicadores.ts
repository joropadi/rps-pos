/**
 * Módulo Indicadores (adicional, con licencia por parqueo).
 *
 * Calcula los 35 KPIs del Mapa BPMN del POS (APE, ENT, SAL, CON, CAJ, DIA, OFI, MES)
 * con funciones puras sobre los datos de UN parqueo. Nunca se consolidan parqueos.
 * Las metas son propuestas de TDW (P) o referencias de seguimiento (R) a calibrar con RPS (tarea T04).
 */
import type { FilaReporte } from '../ventas/ventas.repository';
import { eventosContingencia, fechasDelRango } from './calculos';

export type Proceso = 'APE' | 'ENT' | 'SAL' | 'CON' | 'CAJ' | 'DIA' | 'OFI' | 'MES';
export const PROCESOS: Record<Proceso, string> = {
  APE: '1 · Apertura de turno',
  ENT: '2 · Entrada del vehículo',
  SAL: '3 · Salida, cobro y DTE',
  CON: '4 · Contingencia DTE',
  CAJ: '5 · Efectivo y cierre de caja',
  DIA: '6 · Cierre diario y alertas',
  OFI: '7 · Oficina, abonados y cuentas por cobrar',
  MES: '8 · Cierre mensual',
};

export type Unidad = '%' | 's' | 'min' | 'h' | 'USD' | 'n' | 'días';
export type Estado = 'cumple' | 'atencion' | 'fuera' | 'referencia' | 'sin_dato';

/** Meta numérica: el valor cumple si es menor (o mayor o igual) que `valor`; en atención hasta `tolerancia`. */
interface Meta {
  op: '<' | '<=' | '>=';
  valor: number;
  tolerancia: number;
}

export interface Definicion {
  id: string;
  nombre: string;
  proceso: Proceso;
  tier: 'P' | 'R';
  unidad: Unidad;
  meta: string;
  formula: string;
  regla?: Meta;
}

const d = (id: string, nombre: string, tier: 'P' | 'R', unidad: Unidad, meta: string, formula: string, regla?: Meta): Definicion => ({
  id, nombre, proceso: id.slice(0, 3) as Proceso, tier, unidad, meta, formula, regla,
});

export const DEFINICIONES: Definicion[] = [
  d('APE-01', 'Turnos abiertos a tiempo', 'P', '%', '98 % o más', 'Turnos abiertos a más tardar 5 min después de la hora programada / turnos programados', { op: '>=', valor: 98, tolerancia: 95 }),
  d('APE-02', 'Turnos con fondo distinto al del turno anterior', 'P', '%', 'Menos de 2 %', 'Turnos con evento «fondo distinto» / turnos cerrados', { op: '<', valor: 2, tolerancia: 4 }),
  d('APE-03', 'Bloqueos por intentos fallidos', 'P', 'n', 'Menos de 2 por mes', 'Usuarios bloqueados en la caja por 5 intentos fallidos, por mes', { op: '<', valor: 2, tolerancia: 4 }),
  d('ENT-01', 'Lectura automática de placas', 'P', '%', '90 % o más', 'Entradas cuya placa coincide con la lectura de la cámara / entradas en días con cámara', { op: '>=', valor: 90, tolerancia: 80 }),
  d('ENT-02', 'Tiempo de emisión del boleto', 'P', 's', 'Menos de 10 s', 'Mediana del tiempo entre la lectura de la cámara y la hora del boleto', { op: '<', valor: 10, tolerancia: 20 }),
  d('ENT-03', 'Ocupación máxima', 'R', '%', 'Seguimiento contra la capacidad del parqueo', 'Máximo de vehículos dentro a la vez / capacidad del parqueo'),
  d('ENT-04', 'Entradas autorizadas con el parqueo lleno', 'P', 'n', 'Cero', 'Eventos «sobrecupo» del periodo', { op: '<=', valor: 0, tolerancia: 5 }),
  d('ENT-05', 'Placas corregidas a mano', 'P', '%', 'Menos de 10 %', 'Boletos corregidos / entradas', { op: '<', valor: 10, tolerancia: 15 }),
  d('SAL-01', 'Tiempo de cobro', 'P', 's', 'Menos de 45 s', 'Mediana del tiempo entre la lectura de la cámara de salida y la factura', { op: '<', valor: 45, tolerancia: 90 }),
  d('SAL-02', 'Ticket promedio', 'R', 'USD', 'Línea base del primer mes', 'Ventas / documentos emitidos'),
  d('SAL-03', 'Cobros con tarjeta', 'R', '%', 'Línea base del primer mes', 'Ventas con tarjeta o mixtas / ventas totales'),
  d('SAL-04', 'Descuentos y cortesías sobre ventas', 'P', '%', 'Menos de 3 %', '(Descuentos de convenio + cortesías) / (ventas + descuentos)', { op: '<', valor: 3, tolerancia: 5 }),
  d('SAL-05', 'Boletos perdidos', 'P', '%', 'Menos de 1 %', 'Salidas con boleto perdido / salidas', { op: '<', valor: 1, tolerancia: 2 }),
  d('SAL-06', 'DTE sellados en línea', 'P', '%', '98 % o más', 'DTE sellados al momento del cobro / DTE emitidos', { op: '>=', valor: 98, tolerancia: 95 }),
  d('SAL-07', 'Créditos fiscales emitidos en caja', 'R', 'n', 'Línea base del primer mes', 'Documentos tipo 03 emitidos en caja'),
  d('CON-01', 'Documentos emitidos en contingencia', 'P', '%', 'Menos de 2 %', 'DTE emitidos en contingencia / DTE emitidos', { op: '<', valor: 2, tolerancia: 5 }),
  d('CON-02', 'Tiempo máximo hasta transmitir la contingencia', 'R', 'h', 'Menos de 24 h (Hacienda da 72 h)', 'Horas entre el primer DTE en cola y la transmisión del lote', { op: '<', valor: 24, tolerancia: 72 }),
  d('CON-03', 'DTE sin sello después de 72 h', 'P', 'n', 'Cero', 'Ventas cuyo DTE sigue sin sello de Hacienda 72 h después del cobro', { op: '<=', valor: 0, tolerancia: 0 }),
  d('CAJ-01', 'Turnos con diferencia de arqueo', 'P', '%', '2 % o menos', 'Turnos con diferencia distinta de cero / turnos cerrados', { op: '<=', valor: 2, tolerancia: 5 }),
  d('CAJ-02', 'Diferencia neta de arqueo', 'R', 'USD', 'Tolerancia por confirmar con RPS', 'Suma de diferencias de arqueo (el detalle muestra cada cajero)'),
  d('CAJ-03', 'Anulaciones', 'P', '%', 'Menos de 1 %', 'Ventas anuladas / ventas emitidas', { op: '<', valor: 1, tolerancia: 2 }),
  d('CAJ-04', 'Retiros parciales por turno', 'R', 'n', 'Según el monto máximo en gaveta que defina RPS', 'Retiros registrados / turnos cerrados'),
  d('CAJ-05', 'Duración del turno', 'R', 'h', 'Alerta a partir de 14 h', 'Promedio de horas entre la apertura y el cierre del turno', { op: '<', valor: 12, tolerancia: 14 }),
  d('DIA-01', 'Cierre diario aprobado a tiempo', 'P', '%', 'Antes de las 10:00 del día siguiente', 'Días aprobados antes de las 10:00 del día siguiente / días operados', { op: '>=', valor: 95, tolerancia: 85 }),
  d('DIA-02', 'Depósitos y lotes conciliados', 'P', '%', '100 %', 'Días aprobados sin diferencia de depósito ni de lote / días aprobados', { op: '>=', valor: 100, tolerancia: 95 }),
  d('DIA-03', 'Alertas atendidas el mismo día', 'P', '%', '95 % o más', 'Alertas atendidas o resueltas el mismo día / alertas generadas', { op: '>=', valor: 95, tolerancia: 85 }),
  d('DIA-04', 'Turnos cerrados de forma remota', 'P', 'n', 'Cero en operación normal', 'Turnos cerrados desde el panel', { op: '<=', valor: 0, tolerancia: 2 }),
  d('OFI-01', 'Días de cobro (DSO)', 'R', 'días', 'Según los plazos de crédito de RPS', 'Saldo por cobrar / facturación de oficina del periodo × días del periodo'),
  d('OFI-02', 'Cartera con más de 60 días', 'P', '%', 'Menos de 10 % del saldo', 'Saldo de documentos con más de 60 días / saldo por cobrar', { op: '<', valor: 10, tolerancia: 20 }),
  d('OFI-03', 'Documentos de oficina sin sello', 'P', 'n', 'Cero', 'Documentos de oficina sin sello o rechazados', { op: '<=', valor: 0, tolerancia: 2 }),
  d('OFI-04', 'Abonados al día', 'P', '%', '95 % o más', 'Abonados sin mensualidad vencida (más de 30 días) / abonados activos', { op: '>=', valor: 95, tolerancia: 85 }),
  d('MES-01', 'Período cerrado a tiempo', 'P', 'días', 'Al tercer día hábil del mes', 'Días desde el fin del mes hasta el cierre del período (promedio)', { op: '<=', valor: 5, tolerancia: 10 }),
  d('MES-02', 'Posibles fugas', 'P', 'n', 'Cero', 'Placas vistas por la cámara de entrada sin boleto cobrado ni vehículo dentro', { op: '<=', valor: 0, tolerancia: 5 }),
  d('MES-03', 'Diferencia entre el POS y la contabilidad', 'P', 'USD', 'Cero', 'Ventas del libro de ventas − ventas registradas en la partida del sistema contable'),
  d('MES-04', 'Reaperturas de período', 'P', 'n', 'Cero', 'Períodos y cierres diarios reabiertos', { op: '<=', valor: 0, tolerancia: 1 }),
];

// ---------------- datos de entrada ----------------

export interface TurnoInd {
  cajero: string;
  /** Fecha de operación (AAAA-MM-DD). */
  fecha: string;
  diferencia: number;
  abiertoEn: number;
  cerradoEn: number;
  cerradoPor: string | null;
}
export interface EventoInd {
  tipo: string;
  momento: number;
  usuario: string;
  /** Monto del evento (descuento de la cortesía o convenio, retiro...), si aplica. */
  monto: number | null;
}
export interface LecturaInd {
  camara: string;
  placa: string;
  momento: number;
}
export interface CierreDiarioInd {
  fecha: string;
  estado: string;
  aprobadoEn: number;
  reabierto: boolean;
  resumen: { efectivo?: { aDepositar?: number; depositado?: number }; tarjetas?: { vendido?: number; lotes?: number } };
}
export interface AlertaInd {
  creadaEn: number;
  atendidaEn: number | null;
}
export interface DocumentoInd {
  id: string;
  tipo: string;
  total: number;
  emitidoEn: number;
  estado: string;
  sello: string | null;
  clienteId: string;
  abonoId: string | null;
}
export interface PeriodoInd {
  periodo: string;
  cerradoEn: number | null;
  reabierto: boolean;
}

export interface DatosIndicadores {
  parqueoId: string;
  desde: string;
  hasta: string;
  capacidad: number;
  /** Ventas del periodo, incluidas las anuladas. */
  ventas: FilaReporte[];
  turnos: TurnoInd[];
  eventos: EventoInd[];
  camaras: LecturaInd[];
  cierresDiarios: CierreDiarioInd[];
  alertas: AlertaInd[];
  /** Documentos de oficina del parqueo (todos, para la cartera) y sus cobros. */
  documentos: DocumentoInd[];
  cobros: { documentoId: string; monto: number }[];
  abonosActivos: { id: string }[];
  periodos: PeriodoInd[];
  /** Hora de entrada (ms) de cada posible fuga. */
  fugas: number[];
  /** Momento de corte para la antigüedad de la cartera (fin del periodo). */
  ahora: number;
}

export interface Indicador {
  id: string;
  nombre: string;
  proceso: Proceso;
  tier: 'P' | 'R';
  unidad: Unidad;
  meta: string;
  formula: string;
  valor: number | null;
  estado: Estado;
  /** Numerador y denominador, o la base del cálculo, en palabras. */
  detalle: string;
  /** Desglose opcional (por ejemplo, por cajero). */
  desglose?: { etiqueta: string; valor: number }[];
}

// ---------------- utilidades ----------------

const OFFSET_MS = -6 * 3_600_000;
const DIA_MS = 86_400_000;
const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const pct = (a: number, b: number) => (b ? r1((a / b) * 100) : null);
const fechaDe = (ms: number) => new Date(ms + OFFSET_MS).toISOString().slice(0, 10);
const mediana = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const n = (x: number) => x.toLocaleString('es-SV');

export function evaluar(def: Definicion, valor: number | null): Estado {
  if (valor === null) return 'sin_dato';
  const m = def.regla;
  if (!m) return 'referencia';
  if (m.op === '>=') return valor >= m.valor ? 'cumple' : valor >= m.tolerancia ? 'atencion' : 'fuera';
  const ok = m.op === '<' ? valor < m.valor : valor <= m.valor;
  if (ok) return 'cumple';
  return valor <= m.tolerancia ? 'atencion' : 'fuera';
}

// ---------------- cálculo ----------------

export function calcularIndicadores(x: DatosIndicadores): Indicador[] {
  const v = x.ventas.filter((f) => f.parqueoId === x.parqueoId);
  const validas = v.filter((f) => !f.anulada);
  const ev = (tipo: string) => x.eventos.filter((e) => e.tipo === tipo);
  const dias = fechasDelRango(x.desde, x.hasta).length;
  const meses = Math.max(dias / 30, 1);
  const turnos = x.turnos;
  const R: Record<string, { valor: number | null; detalle: string; desglose?: Indicador['desglose'] }> = {};

  // 1 · Apertura
  R['APE-01'] = { valor: null, detalle: 'Requiere el horario de turnos de cada parqueo (pregunta pendiente a RPS, tarea T04).' };
  const fondos = ev('fondo_diferente').length;
  R['APE-02'] = { valor: turnos.length ? pct(fondos, turnos.length) : null, detalle: `${n(fondos)} de ${n(turnos.length)} turnos` };
  const bloqueos = ev('usuario_bloqueado').length;
  R['APE-03'] = { valor: r1(bloqueos / meses), detalle: `${n(bloqueos)} ${bloqueos === 1 ? 'bloqueo' : 'bloqueos'} en ${dias} días` };

  // 2 · Entrada: se cruzan las entradas con la lectura de la cámara (misma placa, hasta 10 min antes).
  const lecturasE = x.camaras.filter((l) => l.camara === 'entrada');
  const lecturasS = x.camaras.filter((l) => l.camara === 'salida');
  // Días con cámara: los del periodo con lecturas de entrada (las del día siguiente solo sirven para cruzar placas).
  const diasCamara = new Set(lecturasE.map((l) => fechaDe(l.momento)).filter((f) => f >= x.desde && f <= x.hasta));
  const porPlaca = (ls: LecturaInd[]) => {
    const m = new Map<string, number[]>();
    for (const l of ls) m.set(l.placa, [...(m.get(l.placa) ?? []), l.momento]);
    return m;
  };
  const pe = porPlaca(lecturasE);
  const ps = porPlaca(lecturasS);
  const conCamara = validas.filter((f) => diasCamara.has(fechaDe(f.entrada)));
  const demoras: number[] = [];
  let leidas = 0;
  for (const f of conCamara) {
    const t = (pe.get(f.placa) ?? []).filter((m) => m <= f.entrada + 5_000 && m >= f.entrada - 600_000);
    if (t.length) {
      leidas++;
      demoras.push((f.entrada - Math.max(...t)) / 1000);
    }
  }
  R['ENT-01'] = conCamara.length
    ? { valor: pct(leidas, conCamara.length), detalle: `${n(leidas)} de ${n(conCamara.length)} entradas en ${n(diasCamara.size)} días con cámara` }
    : { valor: null, detalle: 'Sin lecturas de la cámara de entrada en el periodo.' };
  const med = mediana(demoras.map((s) => Math.max(0, s)));
  R['ENT-02'] = { valor: med === null ? null : r1(med), detalle: med === null ? 'Sin entradas leídas por la cámara.' : `Mediana de ${n(demoras.length)} entradas leídas` };
  // Ocupación máxima: barrido de entradas y salidas.
  const marcas: [number, number][] = [];
  for (const f of validas) marcas.push([f.entrada, 1], [f.salida, -1]);
  marcas.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let dentro = 0;
  let pico = 0;
  for (const [, s] of marcas) pico = Math.max(pico, (dentro += s));
  R['ENT-03'] = x.capacidad
    ? { valor: pct(pico, x.capacidad), detalle: `Pico de ${n(pico)} vehículos para ${n(x.capacidad)} espacios` }
    : { valor: null, detalle: 'El parqueo no tiene capacidad registrada.' };
  const sobrecupos = ev('sobrecupo').length;
  R['ENT-04'] = { valor: sobrecupos, detalle: `${n(sobrecupos)} entradas con el parqueo lleno` };
  const corregidos = ev('boleto_corregido').length;
  R['ENT-05'] = { valor: v.length ? pct(corregidos, v.length) : null, detalle: `${n(corregidos)} boletos corregidos de ${n(v.length)} salidas` };

  // 3 · Salida, cobro y DTE
  const cobros: number[] = [];
  for (const f of validas) {
    const t = (ps.get(f.placa) ?? []).filter((m) => m <= f.salida + 5_000 && m >= f.salida - 900_000);
    if (t.length) cobros.push(Math.max(0, (f.salida - Math.max(...t)) / 1000));
  }
  const medC = mediana(cobros);
  R['SAL-01'] = { valor: medC === null ? null : Math.round(medC), detalle: medC === null ? 'Sin lecturas de la cámara de salida en el periodo.' : `Mediana de ${n(cobros.length)} salidas leídas por la cámara` };
  const total = r2(validas.reduce((a, f) => a + f.total, 0));
  R['SAL-02'] = { valor: validas.length ? r2(total / validas.length) : null, detalle: `$${n(total)} en ${n(validas.length)} documentos` };
  const tarjeta = validas.filter((f) => f.formaPago !== 'efectivo').length;
  R['SAL-03'] = { valor: pct(tarjeta, validas.length), detalle: `${n(tarjeta)} de ${n(validas.length)} cobros` };
  // Cortesías y convenios: el monto que se dejó de cobrar lo registra la caja en el evento de control.
  const desc = x.eventos.filter((e) => e.tipo === 'cortesia' || e.tipo === 'convenio');
  const baseDesc = r2(desc.reduce((a, e) => a + Math.max(0, e.monto ?? 0), 0));
  R['SAL-04'] = {
    valor: total + baseDesc ? pct(baseDesc, total + baseDesc) : null,
    detalle: `$${n(baseDesc)} en ${n(desc.length)} cortesías y convenios sobre $${n(r2(total + baseDesc))}`,
  };
  const perdidos = validas.filter((f) => f.boletoPerdido).length;
  R['SAL-05'] = { valor: pct(perdidos, validas.length), detalle: `${n(perdidos)} de ${n(validas.length)} salidas` };
  const conDte = validas.filter((f) => f.numeroControl);
  const enLinea = conDte.filter((f) => !f.contingencia && !f.pendiente).length;
  R['SAL-06'] = { valor: pct(enLinea, conDte.length), detalle: `${n(enLinea)} de ${n(conDte.length)} DTE` };
  const ccf = validas.filter((f) => f.tipoDte === '03').length;
  R['SAL-07'] = { valor: ccf, detalle: `${n(ccf)} créditos fiscales en caja` };

  // 4 · Contingencia
  const cont = conDte.filter((f) => f.contingencia).length;
  R['CON-01'] = { valor: pct(cont, conDte.length), detalle: `${n(cont)} de ${n(conDte.length)} DTE` };
  const eventos = eventosContingencia(v);
  const horas = eventos.map((e) => ((e.transmitidaEn ?? x.ahora) - e.inicio) / 3_600_000);
  R['CON-02'] = eventos.length
    ? { valor: r1(Math.max(...horas)), detalle: `${n(eventos.length)} eventos de contingencia${eventos.some((e) => !e.transmitidaEn) ? '; hay uno sin transmitir' : ''}` }
    : { valor: 0, detalle: 'Sin eventos de contingencia en el periodo.' };
  const vencidos72 = v.filter((f) => !f.anulada && f.pendiente && x.ahora - f.salida > 72 * 3_600_000).length;
  R['CON-03'] = { valor: vencidos72, detalle: `${n(vencidos72)} DTE sin sello de Hacienda con más de 72 h` };

  // 5 · Efectivo y cierre de caja
  const conDif = turnos.filter((t) => Math.abs(t.diferencia) >= 0.005);
  R['CAJ-01'] = { valor: pct(conDif.length, turnos.length), detalle: `${n(conDif.length)} de ${n(turnos.length)} turnos` };
  const porCajero = new Map<string, number>();
  for (const t of turnos) porCajero.set(t.cajero, r2((porCajero.get(t.cajero) ?? 0) + t.diferencia));
  R['CAJ-02'] = {
    valor: turnos.length ? r2(turnos.reduce((a, t) => a + t.diferencia, 0)) : null,
    detalle: `${n(porCajero.size)} cajeros; negativo es faltante`,
    desglose: [...porCajero.entries()].sort((a, b) => a[1] - b[1]).map(([etiqueta, valor]) => ({ etiqueta, valor })),
  };
  const anuladas = v.filter((f) => f.anulada).length;
  R['CAJ-03'] = { valor: pct(anuladas, v.length), detalle: `${n(anuladas)} de ${n(v.length)} ventas` };
  const retiros = ev('retiro').length;
  R['CAJ-04'] = { valor: turnos.length ? r2(retiros / turnos.length) : null, detalle: `${n(retiros)} retiros en ${n(turnos.length)} turnos` };
  const dur = turnos.map((t) => (t.cerradoEn - t.abiertoEn) / 3_600_000).filter((h) => h > 0);
  R['CAJ-05'] = {
    valor: dur.length ? r1(dur.reduce((a, b) => a + b, 0) / dur.length) : null,
    detalle: `${n(dur.filter((h) => h > 14).length)} turnos de más de 14 h`,
  };

  // 6 · Cierre diario
  const operados = new Set(validas.map((f) => f.fecha));
  const aprobados = x.cierresDiarios.filter((c) => c.estado === 'aprobado');
  const aTiempo = aprobados.filter((c) => {
    const lim = Date.parse(`${c.fecha}T10:00:00-06:00`) + DIA_MS;
    return c.aprobadoEn <= lim;
  }).length;
  R['DIA-01'] = { valor: pct(aTiempo, operados.size), detalle: `${n(aTiempo)} de ${n(operados.size)} días operados` };
  const cuadra = aprobados.filter((c) => {
    const e = c.resumen.efectivo ?? {};
    const t = c.resumen.tarjetas ?? {};
    return Math.abs((e.aDepositar ?? 0) - (e.depositado ?? 0)) < 0.01 && Math.abs((t.vendido ?? 0) - (t.lotes ?? 0)) < 0.01;
  }).length;
  R['DIA-02'] = { valor: pct(cuadra, aprobados.length), detalle: `${n(cuadra)} de ${n(aprobados.length)} días aprobados` };
  const mismoDia = x.alertas.filter((a) => a.atendidaEn !== null && fechaDe(a.atendidaEn) === fechaDe(a.creadaEn)).length;
  R['DIA-03'] = x.alertas.length
    ? { valor: pct(mismoDia, x.alertas.length), detalle: `${n(mismoDia)} de ${n(x.alertas.length)} alertas` }
    : { valor: 100, detalle: 'Sin alertas en el periodo.' };
  const remotos = turnos.filter((t) => t.cerradoPor).length;
  R['DIA-04'] = { valor: remotos, detalle: `${n(remotos)} turnos cerrados desde el panel` };

  // 7 · Oficina
  const cobrado = new Map<string, number>();
  for (const c of x.cobros) cobrado.set(c.documentoId, (cobrado.get(c.documentoId) ?? 0) + c.monto);
  const credito = x.documentos.filter((doc) => doc.tipo === 'CCF' || doc.tipo === 'FCF');
  const saldos = credito.map((doc) => ({ doc, saldo: r2(doc.total - (cobrado.get(doc.id) ?? 0)) })).filter((s) => s.saldo > 0.005 && s.doc.emitidoEn <= x.ahora);
  const saldo = r2(saldos.reduce((a, s) => a + s.saldo, 0));
  const ini = Date.parse(`${x.desde}T00:00:00-06:00`);
  const facturado = r2(credito.filter((doc) => doc.emitidoEn >= ini && doc.emitidoEn <= x.ahora).reduce((a, doc) => a + doc.total, 0));
  R['OFI-01'] = facturado
    ? { valor: Math.round((saldo / facturado) * dias), detalle: `Saldo $${n(saldo)}; facturado en el periodo $${n(facturado)}` }
    : { valor: null, detalle: 'Sin facturación de oficina en el periodo.' };
  const viejo = r2(saldos.filter((s) => x.ahora - s.doc.emitidoEn > 60 * DIA_MS).reduce((a, s) => a + s.saldo, 0));
  R['OFI-02'] = saldo ? { valor: pct(viejo, saldo), detalle: `$${n(viejo)} de $${n(saldo)} por cobrar` } : { valor: 0, detalle: 'Sin saldo por cobrar.' };
  const delPeriodo = x.documentos.filter((doc) => doc.emitidoEn >= ini && doc.emitidoEn <= x.ahora);
  const sinSello = delPeriodo.filter((doc) => !doc.sello || doc.estado === 'rechazado').length;
  R['OFI-03'] = { valor: sinSello, detalle: `${n(sinSello)} de ${n(delPeriodo.length)} documentos de oficina` };
  if (x.abonosActivos.length) {
    const vencidos = new Set(saldos.filter((s) => s.doc.abonoId && x.ahora - s.doc.emitidoEn > 30 * DIA_MS).map((s) => s.doc.abonoId!));
    const alDia = x.abonosActivos.filter((a) => !vencidos.has(a.id)).length;
    R['OFI-04'] = { valor: pct(alDia, x.abonosActivos.length), detalle: `${n(alDia)} de ${n(x.abonosActivos.length)} abonos activos al día${vencidos.size ? `; ${n(vencidos.size)} con mensualidad de más de 30 días sin pagar` : ''}` };
  } else R['OFI-04'] = { valor: null, detalle: 'Sin abonos activos en el parqueo.' };

  // 8 · Cierre mensual
  const cerrados = x.periodos.filter((p) => p.cerradoEn !== null && p.periodo >= x.desde.slice(0, 7) && p.periodo <= x.hasta.slice(0, 7));
  const demora = cerrados.map((p) => {
    const [a, m] = p.periodo.split('-').map(Number) as [number, number];
    const fin = Date.UTC(a, m, 1) - OFFSET_MS;
    return Math.max(0, (p.cerradoEn! - fin) / DIA_MS);
  });
  R['MES-01'] = demora.length
    ? { valor: r1(demora.reduce((a, b) => a + b, 0) / demora.length), detalle: `${n(demora.length)} períodos cerrados` }
    : { valor: null, detalle: 'Ningún período cerrado dentro del rango.' };
  R['MES-02'] = { valor: x.fugas.length, detalle: `${n(x.fugas.length)} casos en el control de fugas` };
  R['MES-03'] = { valor: null, detalle: 'Se mide al integrar con el sistema contable de TDW (tarea V04).' };
  const reaperturas = x.periodos.filter((p) => p.reabierto && p.periodo >= x.desde.slice(0, 7) && p.periodo <= x.hasta.slice(0, 7)).length + x.cierresDiarios.filter((c) => c.reabierto).length;
  R['MES-04'] = { valor: reaperturas, detalle: `${n(reaperturas)} reaperturas de período o de cierre diario` };

  return DEFINICIONES.map((def) => {
    const r = R[def.id]!;
    return { ...def, regla: undefined, valor: r.valor, estado: evaluar(def, r.valor), detalle: r.detalle, ...(r.desglose ? { desglose: r.desglose } : {}) };
  });
}

// ---------------- tendencia (tablero gráfico) ----------------

/** Indicadores que tiene sentido seguir en el tiempo por parqueo. */
export const TENDENCIA_PARQUEO = ['APE-02', 'ENT-01', 'ENT-02', 'ENT-03', 'SAL-01', 'SAL-02', 'SAL-03', 'SAL-04', 'SAL-05', 'SAL-06', 'CON-01', 'CAJ-01', 'CAJ-03', 'CAJ-04', 'DIA-01', 'MES-02'];
/** Indicadores que dependen de lo que hace cada cajero. */
export const TENDENCIA_USUARIO = ['APE-02', 'SAL-01', 'SAL-02', 'SAL-03', 'SAL-04', 'SAL-05', 'CAJ-01', 'CAJ-02', 'CAJ-03', 'CAJ-04'];

export type Agrupacion = 'dia' | 'semana' | 'mes';
export interface Periodo {
  clave: string;
  desde: string;
  hasta: string;
}

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
export const etiquetaPeriodo = (p: Periodo, a: Agrupacion) => {
  const dm = (f: string) => `${Number(f.slice(8, 10))} ${MESES[Number(f.slice(5, 7)) - 1]}`;
  return a === 'mes' ? `${MESES[Number(p.desde.slice(5, 7)) - 1]} ${p.desde.slice(0, 4)}` : a === 'semana' ? `Sem. ${dm(p.desde)}` : dm(p.desde);
};

/** Agrupación de las series por cajero: un nivel más amplia, porque un cajero hace pocos turnos por día. */
export const agrupacionUsuario = (a: Agrupacion): Agrupacion => (a === 'dia' ? 'semana' : 'mes');

/** Agrupación automática: por día hasta 31 días, por semana hasta 4 meses, por mes después. */
export const agrupacionPara = (desde: string, hasta: string): Agrupacion => {
  const dias = fechasDelRango(desde, hasta).length;
  return dias <= 31 ? 'dia' : dias <= 120 ? 'semana' : 'mes';
};

/** Cortes del rango: días, semanas de lunes a domingo o meses, recortados al rango. */
export function periodos(desde: string, hasta: string, a: Agrupacion): Periodo[] {
  const res: Periodo[] = [];
  for (const f of fechasDelRango(desde, hasta)) {
    const d = new Date(`${f}T00:00:00Z`);
    const clave = a === 'dia' ? f : a === 'mes' ? f.slice(0, 7) : new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * DIA_MS).toISOString().slice(0, 10);
    const ult = res[res.length - 1];
    if (ult && ult.clave === clave) ult.hasta = f;
    else res.push({ clave, desde: f, hasta: f });
  }
  return res;
}

const enRango = (f: string, desde: string, hasta: string) => f >= desde && f <= hasta;

/** Los datos de un parqueo limitados a un periodo más corto. */
export function recortar(x: DatosIndicadores, desde: string, hasta: string): DatosIndicadores {
  const fin = Date.parse(`${hasta}T23:59:59.999-06:00`);
  return {
    ...x,
    desde,
    hasta,
    ventas: x.ventas.filter((v) => enRango(v.fecha, desde, hasta)),
    turnos: x.turnos.filter((t) => enRango(t.fecha, desde, hasta)),
    eventos: x.eventos.filter((e) => enRango(fechaDe(e.momento), desde, hasta)),
    camaras: x.camaras.filter((l) => enRango(fechaDe(l.momento), desde, hasta) || (l.momento > fin && l.momento <= fin + DIA_MS)),
    cierresDiarios: x.cierresDiarios.filter((c) => enRango(c.fecha, desde, hasta)),
    alertas: x.alertas.filter((a) => enRango(fechaDe(a.creadaEn), desde, hasta)),
    fugas: x.fugas.filter((m) => enRango(fechaDe(m), desde, hasta)),
    ahora: Math.min(x.ahora, fin),
  };
}

/** Los datos de un parqueo limitados a lo que hizo un cajero (sus cobros, turnos y eventos). */
export function deUsuario(x: DatosIndicadores, usuario: string): DatosIndicadores {
  return {
    ...x,
    ventas: x.ventas.filter((v) => v.cajero === usuario),
    turnos: x.turnos.filter((t) => t.cajero === usuario),
    eventos: x.eventos.filter((e) => e.usuario === usuario),
    cierresDiarios: [],
    alertas: [],
    fugas: [],
  };
}

export interface Tendencia {
  /** Valor de cada indicador en cada periodo (null = sin dato o sin actividad). */
  series: Record<string, (number | null)[]>;
  /** Valor y estado del rango completo. */
  actual: Record<string, { valor: number | null; estado: Estado }>;
}

export function tendencia(x: DatosIndicadores, ps: Periodo[], ids: string[]): Tendencia {
  const series: Record<string, (number | null)[]> = Object.fromEntries(ids.map((id) => [id, []]));
  for (const p of ps) {
    const r = recortar(x, p.desde, p.hasta);
    const sinActividad = !r.ventas.length && !r.turnos.length;
    const ind = Object.fromEntries(calcularIndicadores(r).map((i) => [i.id, i.valor]));
    for (const id of ids) series[id]!.push(sinActividad ? null : (ind[id] ?? null));
  }
  const actual = Object.fromEntries(calcularIndicadores(x).filter((i) => ids.includes(i.id)).map((i) => [i.id, { valor: i.valor, estado: i.estado }]));
  return { series, actual };
}

/** Meta numérica para dibujar la línea de referencia en el gráfico. */
export const metaNumerica = (id: string): number | null => DEFINICIONES.find((d) => d.id === id)?.regla?.valor ?? null;

/** Ventas (US$, IVA incluido) y cobros de cada periodo, sin anuladas. */
export function ventasPorPeriodo(x: DatosIndicadores, ps: Periodo[]) {
  const v = x.ventas.filter((f) => f.parqueoId === x.parqueoId && !f.anulada);
  const total: (number | null)[] = [];
  const documentos: (number | null)[] = [];
  for (const p of ps) {
    const del = v.filter((f) => enRango(f.fecha, p.desde, p.hasta));
    total.push(del.length ? r2(del.reduce((a, f) => a + f.total, 0)) : null);
    documentos.push(del.length ? del.length : null);
  }
  return {
    series: { total, documentos },
    actual: { total: r2(v.reduce((a, f) => a + f.total, 0)), documentos: v.length, diasOperados: new Set(v.map((f) => f.fecha)).size },
  };
}

/**
 * Promedio por hora del día (0–23) de cada día operado: ventas por la hora del cobro,
 * entradas por la hora de entrada y vehículos dentro en cada hora.
 */
export function porHora(x: DatosIndicadores) {
  const v = x.ventas.filter((f) => f.parqueoId === x.parqueoId && !f.anulada);
  const fechas = new Set(v.map((f) => f.fecha));
  const dias = fechas.size;
  // Días operados de cada día de la semana (0 = domingo), para promediar el mapa de calor.
  const diasSemana = Array(7).fill(0) as number[];
  for (const f of fechas) diasSemana[new Date(`${f}T12:00:00Z`).getUTCDay()]!++;
  const ventas = Array(24).fill(0) as number[];
  const entradas = Array(24).fill(0) as number[];
  const dentro = Array(24).fill(0) as number[];
  const ventasSemana = Array.from({ length: 7 }, () => Array(24).fill(0) as number[]);
  const dentroSemana = Array.from({ length: 7 }, () => Array(24).fill(0) as number[]);
  const local = (ms: number) => {
    const d = new Date(ms + OFFSET_MS);
    return { dia: d.getUTCDay(), hora: d.getUTCHours() };
  };
  for (const f of v) {
    const s = local(f.salida);
    ventas[s.hora]! += f.total;
    ventasSemana[s.dia]![s.hora]! += f.total;
    entradas[local(f.entrada).hora]!++;
    for (let t = f.entrada - (f.entrada % 3_600_000); t < f.salida && t - f.entrada < 72 * 3_600_000; t += 3_600_000) {
      const l = local(t);
      dentro[l.hora]!++;
      dentroSemana[l.dia]![l.hora]!++;
    }
  }
  const prom = (a: number[], d: number, n = dias) => a.map((k) => (n ? Math.round((k / n) * 10 ** d) / 10 ** d : 0));
  return {
    diasOperados: dias,
    ventas: prom(ventas, 2),
    entradas: prom(entradas, 1),
    ocupacion: prom(dentro, 1),
    /** Promedio por día de la semana (0 = domingo) y hora, sobre los días operados de ese día. */
    ventasSemana: ventasSemana.map((fila, d) => prom(fila, 2, diasSemana[d])),
    ocupacionSemana: dentroSemana.map((fila, d) => prom(fila, 1, diasSemana[d])),
  };
}

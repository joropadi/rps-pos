import type { CamaraCaja } from './lector';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  TARIFAS_RPS_2026,
  aplicaEn,
  calcularConReglas,
  eventoPara,
  type Convenio,
  type Descuento,
  type EventoTarifa,
  desglosarIva,
  leerPlaca,
  type HorarioParqueo,
  type LecturaPlaca,
  type LineaCobro,
  type ResultadoCobro,
  type TablaTarifas,
  type TipoVehiculo,
  type VersionTarifas,
  tarifaVigente,
  convenioVigente,
} from '@rps/tarifas';
import type { UsuarioCaja } from './usuarios';
import { RechazoCentral, SinConexion, type ComandoCaja, type ClienteCentral, type DatosTarjeta, type FormaPago, type TurnoParaCentral, type VentaParaCentral } from './central';
import { siguienteCorrelativo, transaccion, type Db } from './db';
import { anioLocal, isoLocal } from './tiempo';
import { DENOMINACIONES, tiqueteAnulacion, tiqueteBoleto, tiqueteComprobante, tiqueteCorte, tiqueteFactura, tiqueteMovimiento, type Corte, type DatosEmisor, type Tiquete } from './tiquetes';

export interface ParqueoLocal {
  id: string;
  nombre: string;
  establecimiento: string;
  puntoVenta: string;
  direccion: string;
  horario: HorarioParqueo;
  telefono?: string;
  /** Máximo de vehículos dentro; sin dato no se limita. */
  capacidad?: number;
}

export interface OpcionesCaja {
  cajaId: string;
  parqueo: ParqueoLocal;
  /** Secreto para firmar el QR del boleto; distinto en cada caja. */
  secretoQr: string;
  central: ClienteCentral;
  reloj?: () => Date;
  urlConsultaDte?: string;
}

/** Error que la caja muestra al cajero tal cual. */
export class ErrorCaja extends Error {
  constructor(
    readonly codigo: string,
    mensaje: string,
    readonly detalle?: unknown,
  ) {
    super(mensaje);
  }
}

export interface Turno {
  id: string;
  cajero: string;
  /** Usuario dueño del turno: solo él o un supervisor/administrador lo opera. */
  usuario: string | null;
  fondoC: number;
  abiertoEn: string;
  cerradoEn: string | null;
}

export interface Boleto {
  numero: string;
  placa: string;
  tipo: TipoVehiculo;
  entrada: string;
  estado: 'dentro' | 'cobrado' | 'anulado' | 'depurado';
}

/** Descuento aplicado a un cobro: convenio de comercio, cortesía autorizada o abonado. */
export interface DescuentoVenta {
  tipo: 'convenio' | 'cortesia' | 'abonado';
  convenioId?: string;
  nombre: string;
  monto: number;
  motivo?: string;
  autorizadoPor?: string;
}

/** Cliente con NRC para crédito fiscal desde la caja. */
export interface ClienteCaja {
  id: string;
  nombre: string;
  nit: string;
  nrc: string;
}

export type TipoMovimiento = 'retiro' | 'ingreso' | 'egreso' | 'devolucion';

export interface Movimiento {
  id: string;
  turnoId: string;
  tipo: TipoMovimiento;
  montoC: number;
  concepto: string;
  usuario: string;
  autorizadoPor: string | null;
  momento: string;
}

export const NOMBRE_MOVIMIENTO: Record<TipoMovimiento, string> = { retiro: 'Retiro parcial', ingreso: 'Ingreso de efectivo', egreso: 'Egreso (gasto)', devolucion: 'Devolución por anulación' };

/** Lo que pide el cajero para un cobro con descuento. */
export type PedidoDescuento = { tipo: 'convenio'; convenioId: string } | { tipo: 'cortesia'; motivo: string };

export interface VentaLocal {
  id: string;
  boleto: string;
  placa: string;
  tipo: TipoVehiculo;
  entrada: string;
  salida: string;
  boletoPerdido: boolean;
  totalC: number;
  gravadaC: number;
  ivaC: number;
  lineas: LineaCobro[];
  turnoId: string;
  cajero: string;
  dteEstado: 'sellado' | 'contingencia' | 'sin_dte';
  numeroControl: string;
  codigoGeneracion: string;
  sello: string | null;
  sincronizada: boolean;
  formaPago: FormaPago;
  tarjeta: DatosTarjeta | null;
  /** Total antes del descuento. */
  subtotalC: number;
  descuento: DescuentoVenta | null;
  tipoDte: '01' | '03';
  cliente: ClienteCaja | null;
  /** Parte cobrada con tarjeta (todo el total con tarjeta; una parte en pago mixto). */
  montoTarjetaC: number;
  anulada: boolean;
  creadaEn?: string;
}

const c = (usd: number) => Math.round(usd * 100);

export const NOMBRE_FORMA_PAGO: Record<FormaPago, string> = { efectivo: 'Efectivo', tarjeta_credito: 'Tarjeta de crédito', tarjeta_debito: 'Tarjeta de débito', mixto: 'Efectivo y tarjeta' };
const MARCAS: DatosTarjeta['marca'][] = ['Visa', 'Mastercard', 'American Express', 'Otra'];

type FilaVenta = {
  id: string; boleto: string; placa: string; tipo: TipoVehiculo; entrada: string; salida: string; boleto_perdido: number;
  total_c: number; gravada_c: number; iva_c: number; lineas: string; turno_id: string; cajero: string;
  dte_estado: 'sellado' | 'contingencia' | 'sin_dte'; numero_control: string; codigo_generacion: string; sello: string | null; sincronizada: number;
  forma_pago: FormaPago | null; tarjeta: string | null; subtotal_c: number | null; descuento: string | null; tipo_dte: '01' | '03' | null;
  cliente: string | null; monto_tarjeta_c: number | null; anulada: number | null; creada_en: string;
};

const aVenta = (f: FilaVenta): VentaLocal => ({
  id: f.id, boleto: f.boleto, placa: f.placa, tipo: f.tipo, entrada: f.entrada, salida: f.salida,
  boletoPerdido: Boolean(f.boleto_perdido), totalC: f.total_c, gravadaC: f.gravada_c, ivaC: f.iva_c,
  lineas: JSON.parse(f.lineas) as LineaCobro[], turnoId: f.turno_id, cajero: f.cajero, dteEstado: f.dte_estado,
  numeroControl: f.numero_control, codigoGeneracion: f.codigo_generacion, sello: f.sello, sincronizada: Boolean(f.sincronizada),
  formaPago: f.forma_pago ?? 'efectivo', tarjeta: f.tarjeta ? (JSON.parse(f.tarjeta) as DatosTarjeta) : null,
  subtotalC: f.subtotal_c ?? f.total_c, descuento: f.descuento ? (JSON.parse(f.descuento) as DescuentoVenta) : null,
  tipoDte: f.tipo_dte ?? '01', cliente: f.cliente ? (JSON.parse(f.cliente) as ClienteCaja) : null,
  montoTarjetaC: f.monto_tarjeta_c ?? ((f.forma_pago ?? 'efectivo') === 'efectivo' ? 0 : f.total_c), anulada: Boolean(f.anulada), creadaEn: f.creada_en,
});

/** Parte del cobro que entró en efectivo a la gaveta. */
const efectivoDe = (v: VentaLocal) => v.totalC - v.montoTarjetaC;

const paraCentral = (v: VentaLocal): VentaParaCentral => ({
  id: v.id, boleto: v.boleto, placa: v.placa, tipo: v.tipo, entrada: v.entrada, salida: v.salida,
  boletoPerdido: v.boletoPerdido, total: v.totalC / 100, formaPago: v.formaPago, ...(v.tarjeta ? { tarjeta: v.tarjeta } : {}), cajero: v.cajero,
  ...(v.formaPago === 'mixto' ? { montoTarjeta: v.montoTarjetaC / 100 } : {}),
  subtotal: v.subtotalC / 100,
  ...(v.descuento ? { descuento: v.descuento } : {}),
  tipoDte: v.tipoDte,
  ...(v.cliente ? { clienteId: v.cliente.id } : {}),
  ...(v.dteEstado === 'sin_dte'
    ? { sinDte: true }
    : { dte: { numeroControl: v.numeroControl, codigoGeneracion: v.codigoGeneracion, sello: v.sello, estado: v.dteEstado } }),
});

const textoMotivo = (m: unknown, que: string) => {
  const t = String(m ?? '').trim();
  if (t.length < 5) throw new ErrorCaja('MOTIVO', `Escriba el motivo ${que} (al menos 5 caracteres).`);
  return t.slice(0, 300);
};

export class Caja {
  private readonly reloj: () => Date;
  /** Resultado de la última comunicación con Hacienda (a través de la central). */
  private hacienda: { enLinea: boolean; momento: string } | null = null;

  constructor(
    private readonly db: Db,
    private readonly o: OpcionesCaja,
  ) {
    this.reloj = o.reloj ?? (() => new Date());
  }

  /** Datos del parqueo: los últimos descargados de la central o los de arranque. */
  get parqueo(): ParqueoLocal {
    const r = this.db.prepare("SELECT valor FROM config WHERE clave = 'parqueo'").get() as { valor: string } | undefined;
    const guardado = r ? (JSON.parse(r.valor) as ParqueoLocal) : null;
    return guardado && guardado.id === this.o.parqueo.id ? guardado : this.o.parqueo;
  }

  private get emisor(): DatosEmisor {
    return { nombreParqueo: this.parqueo.nombre, direccion: this.parqueo.direccion };
  }

  private config<T>(clave: string): T | null {
    const r = this.db.prepare('SELECT valor FROM config WHERE clave = ?').get(clave) as { valor: string } | undefined;
    return r ? (JSON.parse(r.valor) as T) : null;
  }

  private guardarConfig(clave: string, valor: unknown) {
    this.db.prepare('INSERT INTO config (clave, valor) VALUES (?, ?) ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor').run(clave, JSON.stringify(valor));
  }

  /** Cámaras de placas de esta caja, configuradas en el panel (Administración › Cámaras). */
  camaras(): CamaraCaja[] {
    return this.config<CamaraCaja[]>('camaras') ?? [];
  }

  /** Usuarios descargados de la central (cajeros de este parqueo y administradores). */
  usuarios(): UsuarioCaja[] {
    return this.config<UsuarioCaja[]>('usuarios') ?? [];
  }

  /** Tras un cambio de contraseña aceptado por la central, la caja la usa sin esperar el siguiente catálogo. */
  actualizarClaveLocal(usuario: string, sal: string, hash: string): void {
    const lista = this.usuarios();
    const u = lista.find((x) => x.usuario === usuario);
    if (!u) return;
    Object.assign(u, { sal, hash, debeCambiar: false });
    this.guardarConfig('usuarios', lista);
  }

  convenios(): Convenio[] {
    const hoy = this.ahora().slice(0, 10);
    return (this.config<Convenio[]>('convenios') ?? []).filter((c) => convenioVigente(c, hoy) && aplicaEn(c.parqueos, this.parqueo.id));
  }

  eventos(): EventoTarifa[] {
    return this.config<EventoTarifa[]>('eventos') ?? [];
  }

  clientes(): ClienteCaja[] {
    return this.config<ClienteCaja[]>('clientes') ?? [];
  }

  /** Abono vigente hoy para una placa en este parqueo. */
  abonadoDe(placa: string): { placa: string; cliente: string; hasta: string } | null {
    const hoy = this.ahora().slice(0, 10);
    return (this.config<{ placa: string; cliente: string; hasta: string }[]>('abonados') ?? []).find((a) => a.placa.toUpperCase() === placa.toUpperCase() && a.hasta >= hoy) ?? null;
  }

  /** Abono de la placa que venció hace poco (para avisar al cajero y al cliente que ya paga tarifa normal). */
  abonoVencidoDe(placa: string): { cliente: string; hasta: string } | null {
    if (this.abonadoDe(placa)) return null;
    const v = (this.config<{ placa: string; cliente: string; hasta: string }[]>('abonadosVencidos') ?? []).filter((a) => a.placa.toUpperCase() === placa.toUpperCase());
    const hoy = this.ahora().slice(0, 10);
    const vencido = (this.config<{ placa: string; cliente: string; hasta: string }[]>('abonados') ?? []).find((a) => a.placa.toUpperCase() === placa.toUpperCase() && a.hasta < hoy);
    const todos = vencido ? [...v, vencido] : v;
    const ultimo = todos.sort((a, b) => b.hasta.localeCompare(a.hasta))[0];
    return ultimo ? { cliente: ultimo.cliente, hasta: ultimo.hasta } : null;
  }

  /** Tabla con la que se cobra un boleto: la vigente a su hora de entrada. */
  tarifaPara(entrada: string): TablaTarifas {
    const versiones = this.config<VersionTarifas[]>('versionesTarifas');
    return versiones?.length ? tarifaVigente(versiones, entrada, this.tarifas()) : this.tarifas();
  }

  private ahora(): string {
    return isoLocal(this.reloj());
  }

  bitacoraReciente(limite = 100): { momento: string; usuario: string; accion: string }[] {
    return this.db.prepare('SELECT momento, usuario, accion FROM bitacora ORDER BY id DESC LIMIT ?').all(limite) as { momento: string; usuario: string; accion: string }[];
  }

  bitacora(usuario: string, accion: string): void {
    this.db.prepare('INSERT INTO bitacora (momento, usuario, accion) VALUES (?, ?, ?)').run(this.ahora(), usuario, accion);
  }

  /** Tabla de tarifas descargada de la central, o la tabla base si nunca hubo conexión. */
  tarifas(): TablaTarifas {
    const r = this.db.prepare("SELECT valor FROM config WHERE clave = 'tarifas'").get() as { valor: string } | undefined;
    return r ? (JSON.parse(r.valor) as TablaTarifas) : TARIFAS_RPS_2026;
  }

  async actualizarCatalogos(): Promise<boolean> {
    try {
      const cat = (await this.o.central.catalogos()) as {
        tarifas?: TablaTarifas;
        versionesTarifas?: VersionTarifas[];
        usuarios?: UsuarioCaja[];
        parqueo?: ParqueoLocal;
        convenios?: Convenio[];
        eventos?: EventoTarifa[];
        abonados?: { placa: string; cliente: string; hasta: string }[];
        abonadosVencidos?: { placa: string; cliente: string; hasta: string }[];
        clientes?: ClienteCaja[];
        camaras?: CamaraCaja[];
      };
      if (!cat.tarifas) return false;
      transaccion(this.db, () => {
        this.guardarConfig('tarifas', cat.tarifas);
        if (cat.versionesTarifas) this.guardarConfig('versionesTarifas', cat.versionesTarifas);
        if (cat.usuarios) this.guardarConfig('usuarios', cat.usuarios);
        if (cat.parqueo && cat.parqueo.id === this.o.parqueo.id) this.guardarConfig('parqueo', cat.parqueo);
        if (cat.convenios) this.guardarConfig('convenios', cat.convenios);
        if (cat.eventos) this.guardarConfig('eventos', cat.eventos);
        if (cat.abonados) this.guardarConfig('abonados', cat.abonados);
        if (cat.abonadosVencidos) this.guardarConfig('abonadosVencidos', cat.abonadosVencidos);
        if (cat.clientes) this.guardarConfig('clientes', cat.clientes);
        if (cat.camaras) this.guardarConfig('camaras', cat.camaras);
      });
      return true;
    } catch {
      return false;
    }
  }

  // ---------- turnos ----------

  turnoAbierto(): Turno | null {
    const r = this.db.prepare('SELECT id, cajero, usuario, fondo_c, abierto_en, cerrado_en FROM turnos WHERE cerrado_en IS NULL').get() as
      | { id: string; cajero: string; usuario: string | null; fondo_c: number; abierto_en: string; cerrado_en: string | null }
      | undefined;
    return r ? { id: r.id, cajero: r.cajero, usuario: r.usuario, fondoC: r.fondo_c, abiertoEn: r.abierto_en, cerradoEn: r.cerrado_en } : null;
  }

  /** Fondo que dejó el último cierre para el siguiente turno. */
  fondoSugerido(): number | null {
    const r = this.db.prepare('SELECT fondo_queda_c FROM turnos WHERE cerrado_en IS NOT NULL ORDER BY cerrado_en DESC LIMIT 1').get() as { fondo_queda_c: number | null } | undefined;
    return r?.fondo_queda_c ?? null;
  }

  private exigirTurno(): Turno {
    const t = this.turnoAbierto();
    if (!t) throw new ErrorCaja('SIN_TURNO', 'La caja no está abierta. Haga la apertura de caja.');
    return t;
  }

  /**
   * Abre el turno. Si el cierre anterior dejó un fondo para el siguiente turno y el cajero
   * recibe otra cantidad, debe explicar la diferencia.
   */
  abrirTurno(cajero: string, fondo: number, opciones: { usuario?: string; motivoFondo?: string } = {}): Turno {
    if (!cajero.trim()) throw new ErrorCaja('DATOS', 'Indique el cajero.');
    if (!(fondo >= 0) || fondo > 10000) throw new ErrorCaja('DATOS', 'El fondo de caja no es válido.');
    if (this.turnoAbierto()) throw new ErrorCaja('TURNO_ABIERTO', 'Ya hay un turno abierto en esta caja.');
    const sugerido = this.fondoSugerido();
    let motivo: string | null = null;
    if (sugerido !== null && sugerido !== c(fondo)) {
      if (!opciones.motivoFondo?.trim()) {
        throw new ErrorCaja('FONDO_DIFERENTE', `El turno anterior dejó un fondo de $${(sugerido / 100).toFixed(2)}. Si recibe otra cantidad, escriba el motivo.`, { sugeridoC: sugerido });
      }
      motivo = textoMotivo(opciones.motivoFondo, 'de la diferencia en el fondo');
    }
    const t: Turno = { id: randomUUID(), cajero: cajero.trim(), usuario: opciones.usuario ?? null, fondoC: c(fondo), abiertoEn: this.ahora(), cerradoEn: null };
    this.db.prepare('INSERT INTO turnos (id, cajero, usuario, fondo_c, abierto_en) VALUES (?, ?, ?, ?, ?)').run(t.id, t.cajero, t.usuario, t.fondoC, t.abiertoEn);
    this.bitacora(t.cajero, `Apertura de caja con fondo $${(t.fondoC / 100).toFixed(2)}`);
    if (motivo) {
      this.bitacora(t.cajero, `Fondo distinto al que dejó el turno anterior ($${(sugerido! / 100).toFixed(2)}): ${motivo}`);
      this.evento('fondo_diferente', t.cajero, null, t.fondoC - sugerido!, { sugerido: sugerido! / 100, recibido: fondo, motivo });
    }
    return t;
  }

  // ---------- eventos de control ----------

  /** Registra una operación sensible para la central (anulaciones, cortesías, retiros, reimpresiones...). */
  evento(tipo: string, usuario: string, autorizadoPor: string | null, montoC: number | null, detalle: Record<string, unknown>): void {
    this.db
      .prepare('INSERT INTO eventos (id, tipo, momento, usuario, autorizado_por, monto_c, detalle) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(randomUUID(), tipo, this.ahora(), usuario, autorizadoPor, montoC, JSON.stringify(detalle));
  }

  async sincronizarEventos(): Promise<number> {
    if (!this.o.central.sincronizarEventos) return 0;
    const filas = this.db.prepare('SELECT * FROM eventos WHERE sincronizado = 0 ORDER BY momento LIMIT 500').all() as {
      id: string; tipo: string; momento: string; usuario: string; autorizado_por: string | null; monto_c: number | null; detalle: string;
    }[];
    if (!filas.length) return 0;
    try {
      await this.o.central.sincronizarEventos(
        filas.map((f) => ({ id: f.id, tipo: f.tipo, momento: f.momento, usuario: f.usuario, autorizadoPor: f.autorizado_por, monto: f.monto_c === null ? null : f.monto_c / 100, detalle: JSON.parse(f.detalle) as Record<string, unknown> })),
      );
    } catch (e) {
      if (e instanceof SinConexion) return 0;
      throw e;
    }
    transaccion(this.db, () => filas.forEach((f) => this.db.prepare('UPDATE eventos SET sincronizado = 1 WHERE id = ?').run(f.id)));
    return filas.length;
  }

  eventosRecientes(limite = 100) {
    return (this.db.prepare('SELECT tipo, momento, usuario, autorizado_por, monto_c, detalle FROM eventos ORDER BY momento DESC LIMIT ?').all(limite) as {
      tipo: string; momento: string; usuario: string; autorizado_por: string | null; monto_c: number | null; detalle: string;
    }[]).map((e) => ({ tipo: e.tipo, momento: e.momento, usuario: e.usuario, autorizadoPor: e.autorizado_por, montoC: e.monto_c, detalle: JSON.parse(e.detalle) as Record<string, unknown> }));
  }

  // ---------- movimientos de efectivo ----------

  movimientos(turnoId?: string): Movimiento[] {
    const id = turnoId ?? this.turnoAbierto()?.id;
    if (!id) return [];
    return (this.db.prepare('SELECT * FROM movimientos WHERE turno_id = ? ORDER BY momento').all(id) as {
      id: string; turno_id: string; tipo: TipoMovimiento; monto_c: number; concepto: string; usuario: string; autorizado_por: string | null; momento: string;
    }[]).map((m) => ({ id: m.id, turnoId: m.turno_id, tipo: m.tipo, montoC: m.monto_c, concepto: m.concepto, usuario: m.usuario, autorizadoPor: m.autorizado_por, momento: m.momento }));
  }

  /** Efectivo que debe haber en la gaveta: fondo + efectivo cobrado + ingresos − egresos − retiros − devoluciones. */
  efectivoEnCaja(turnoId?: string): number {
    const id = turnoId ?? this.turnoAbierto()?.id;
    if (!id) return 0;
    const t = this.db.prepare('SELECT fondo_c FROM turnos WHERE id = ?').get(id) as { fondo_c: number } | undefined;
    const ventas = (this.db.prepare('SELECT * FROM ventas WHERE turno_id = ?').all(id) as FilaVenta[]).map(aVenta);
    const mov = this.movimientos(id);
    const suma = (tipo: TipoMovimiento) => mov.filter((m) => m.tipo === tipo).reduce((a, m) => a + m.montoC, 0);
    return (t?.fondo_c ?? 0) + ventas.reduce((a, v) => a + efectivoDe(v), 0) + suma('ingreso') - suma('egreso') - suma('retiro') - suma('devolucion');
  }

  /**
   * Retiro parcial (sangría), ingreso o egreso de efectivo con comprobante impreso.
   * Retiros y egresos necesitan autorización de un supervisor o administrador.
   */
  registrarMovimiento(d: { tipo: 'retiro' | 'ingreso' | 'egreso'; monto: number; concepto: string; usuario: string; autorizadoPor?: string }): { movimiento: Movimiento; tiquete: Tiquete } {
    const turno = this.exigirTurno();
    if (!['retiro', 'ingreso', 'egreso'].includes(d.tipo)) throw new ErrorCaja('DATOS', 'Tipo de movimiento no válido.');
    const montoC = c(d.monto);
    if (!(montoC > 0) || montoC > 1_000_000) throw new ErrorCaja('DATOS', 'Ingrese un monto válido.');
    const concepto = textoMotivo(d.concepto, 'o concepto del movimiento');
    if (d.tipo !== 'ingreso' && !d.autorizadoPor) throw new ErrorCaja('AUTORIZACION', 'Los retiros y egresos necesitan autorización de un supervisor o administrador.');
    if (d.tipo !== 'ingreso' && montoC > this.efectivoEnCaja(turno.id)) {
      throw new ErrorCaja('SIN_EFECTIVO', `En la gaveta hay $${(this.efectivoEnCaja(turno.id) / 100).toFixed(2)}; no alcanza para $${(montoC / 100).toFixed(2)}.`);
    }
    const m: Movimiento = { id: randomUUID(), turnoId: turno.id, tipo: d.tipo, montoC, concepto, usuario: d.usuario, autorizadoPor: d.autorizadoPor ?? null, momento: this.ahora() };
    this.guardarMovimiento(m);
    this.bitacora(d.usuario, `${NOMBRE_MOVIMIENTO[d.tipo]} de $${(montoC / 100).toFixed(2)}: ${concepto}${m.autorizadoPor ? `, autorizó ${m.autorizadoPor}` : ''}`);
    this.evento(d.tipo, d.usuario, m.autorizadoPor, montoC, { concepto, turnoId: turno.id });
    return { movimiento: m, tiquete: tiqueteMovimiento(this.emisor, { ...m, nombre: NOMBRE_MOVIMIENTO[m.tipo], cajero: turno.cajero }) };
  }

  private guardarMovimiento(m: Movimiento) {
    this.db
      .prepare('INSERT INTO movimientos (id, turno_id, tipo, monto_c, concepto, usuario, autorizado_por, momento) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(m.id, m.turnoId, m.tipo, m.montoC, m.concepto, m.usuario, m.autorizadoPor, m.momento);
  }

  // ---------- entrada ----------

  private firmar(numero: string, placa: string): string {
    return createHmac('sha256', this.o.secretoQr).update(`${numero}|${placa}`).digest('base64url').slice(0, 16);
  }

  /** Verifica el QR del boleto y devuelve su número. Rechaza QR alterados o de otra caja. */
  verificarQr(qr: string): string {
    const [numero, placa, firma] = qr.split('.');
    if (!numero || !placa || !firma) throw new ErrorCaja('QR_INVALIDO', 'QR no reconocido.');
    const esperada = Buffer.from(this.firmar(numero, placa));
    const recibida = Buffer.from(firma);
    if (esperada.length !== recibida.length || !timingSafeEqual(esperada, recibida)) {
      throw new ErrorCaja('QR_INVALIDO', 'El QR no es válido para este parqueo.');
    }
    return numero;
  }

  leerPlaca(placa: string): LecturaPlaca {
    return leerPlaca(placa);
  }

  emitirBoleto(datos: { placa: string; tipo?: TipoVehiculo; autorizadoPor?: string }): { boleto: Boleto; lectura: LecturaPlaca; qr: string; tiquete: Tiquete; abonado: string | null } {
    const turno = this.exigirTurno();
    const capacidad = this.parqueo.capacidad;
    if (capacidad) {
      const dentroAhora = (this.db.prepare("SELECT COUNT(*) AS n FROM boletos WHERE estado = 'dentro'").get() as { n: number }).n;
      if (dentroAhora >= capacidad && !datos.autorizadoPor) {
        throw new ErrorCaja('PARQUEO_LLENO', `Parqueo lleno: ${dentroAhora} de ${capacidad} espacios ocupados. Se necesita autorización del administrador para emitir otro boleto.`, { dentro: dentroAhora, capacidad });
      }
      if (dentroAhora >= capacidad) {
        this.bitacora(datos.autorizadoPor!, `Entrada autorizada con el parqueo lleno (${dentroAhora} de ${capacidad}), placa ${datos.placa.toUpperCase()}`);
        this.evento('sobrecupo', turno.cajero, datos.autorizadoPor!, null, { placa: datos.placa.toUpperCase(), dentro: dentroAhora, capacidad });
      }
    }
    const lectura = leerPlaca(datos.placa);
    if (!lectura.texto) throw new ErrorCaja('DATOS', 'Ingrese la placa.');
    const tipo = datos.tipo ?? (lectura.accion === 'ninguna' ? lectura.definicion?.tipoSugerido ?? undefined : undefined);
    if (!tipo) {
      throw new ErrorCaja('TIPO_REQUERIDO', 'Seleccione el tipo de vehículo para esta placa.', lectura);
    }
    const dentro = this.db.prepare("SELECT numero FROM boletos WHERE placa = ? AND estado = 'dentro'").get(lectura.texto) as
      | { numero: string }
      | undefined;
    if (dentro) throw new ErrorCaja('YA_DENTRO', `La placa ${lectura.texto} ya tiene el boleto ${dentro.numero} sin cobrar. Si ese vehículo ya no está en el parqueo, búsquelo en Salida y cobro y anúlelo o depúrelo con autorización.`);

    const boleto = transaccion(this.db, () => {
      const ahora = this.reloj();
      const anio = anioLocal(ahora);
      const n = siguienteCorrelativo(this.db, `boleto-${anio}`);
      const b: Boleto = { numero: `${anio}-${String(n).padStart(6, '0')}`, placa: lectura.texto, tipo, entrada: isoLocal(ahora), estado: 'dentro' };
      this.db.prepare('INSERT INTO boletos (numero, placa, tipo, entrada, turno_id) VALUES (?, ?, ?, ?, ?)').run(b.numero, b.placa, b.tipo, b.entrada, turno.id);
      return b;
    });
    const qr = `${boleto.numero}.${boleto.placa}.${this.firmar(boleto.numero, boleto.placa)}`;
    const abono = this.abonadoDe(boleto.placa);
    if (abono) this.bitacora(turno.cajero, `Entrada de abonado ${abono.cliente}, placa ${boleto.placa}`);
    return { boleto, lectura, qr, tiquete: this.tiqueteDeBoleto(boleto), abonado: abono?.cliente ?? null };
  }

  // ---------- salida ----------

  vehiculosDentro(filtro = ''): Boleto[] {
    const f = `%${filtro.trim().toUpperCase()}%`;
    return this.db
      .prepare("SELECT numero, placa, tipo, entrada, estado FROM boletos WHERE estado = 'dentro' AND (numero LIKE ? OR placa LIKE ?) ORDER BY entrada DESC LIMIT 50")
      .all(f, f) as unknown as Boleto[];
  }

  private boletoCualquiera(numero: string): Boleto {
    const b = this.db.prepare('SELECT numero, placa, tipo, entrada, estado FROM boletos WHERE numero = ?').get(numero) as Boleto | undefined;
    if (!b) throw new ErrorCaja('NO_ENCONTRADO', `No existe el boleto ${numero}.`);
    return b;
  }

  private boleto(numero: string): Boleto {
    const b = this.boletoCualquiera(numero);
    if (b.estado === 'cobrado') throw new ErrorCaja('YA_COBRADO', `El boleto ${numero} ya fue cobrado.`);
    if (b.estado !== 'dentro') throw new ErrorCaja('BOLETO_CERRADO', `El boleto ${numero} fue ${b.estado}.`);
    return b;
  }

  private tiqueteDeBoleto(b: Boleto, reimpresion = false): Tiquete {
    const qr = `${b.numero}.${b.placa}.${this.firmar(b.numero, b.placa)}`;
    const tabla = this.tarifaPara(b.entrada);
    return tiqueteBoleto(this.emisor, {
      ...b,
      qr,
      diurna: c(tabla.porTipo[b.tipo].diurna),
      nocturna: c(tabla.porTipo[b.tipo].nocturna),
      perdidoC: c(tabla.boletoPerdido),
      nocturnidadC: c(tabla.nocturnidad),
      reimpresion,
    });
  }

  /**
   * Calcula el cobro con la tarifa vigente a la entrada, la tarifa especial del día si hay evento
   * y el descuento: abonado (automático por placa), convenio de comercio o cortesía.
   */
  cotizar(
    numero: string,
    opciones: { boletoPerdido?: boolean; salida?: string; descuento?: PedidoDescuento | null } = {},
  ): { boleto: Boleto; cobro: ResultadoCobro & { subtotal: number; montoDescuento: number }; salida: string; evento: string | null; abonado: { cliente: string; hasta: string } | null; abonoVencido: { cliente: string; hasta: string } | null; descuento: DescuentoVenta | null } {
    const b = this.boleto(numero);
    const salida = opciones.salida ?? this.ahora();
    const abono = this.abonadoDe(b.placa);
    let regla: Descuento | null = null;
    let descuento: DescuentoVenta | null = null;
    if (abono) {
      regla = { tipo: 'abonado', cliente: abono.cliente };
      descuento = { tipo: 'abonado', nombre: abono.cliente, monto: 0 };
    } else if (opciones.descuento?.tipo === 'convenio') {
      const conv = this.convenios().find((x) => x.id === (opciones.descuento as { convenioId: string }).convenioId);
      if (!conv) throw new ErrorCaja('CONVENIO', 'El convenio no está vigente en este parqueo.');
      regla = { tipo: 'convenio', convenio: conv };
      descuento = { tipo: 'convenio', convenioId: conv.id, nombre: conv.nombre, monto: 0 };
    } else if (opciones.descuento?.tipo === 'cortesia') {
      regla = { tipo: 'cortesia', motivo: opciones.descuento.motivo };
      descuento = { tipo: 'cortesia', nombre: 'Cortesía', motivo: opciones.descuento.motivo, monto: 0 };
    }
    const evento = eventoPara(this.eventos(), this.parqueo.id, b.entrada);
    const cobro = calcularConReglas({
      tipo: b.tipo,
      entrada: b.entrada,
      salida,
      boletoPerdido: opciones.boletoPerdido,
      horario: this.parqueo.horario,
      tabla: this.tarifaPara(b.entrada),
      evento,
      descuento: regla,
    });
    if (descuento) descuento.monto = cobro.montoDescuento;
    return { boleto: b, cobro, salida, evento: evento?.nombre ?? null, abonado: abono ? { cliente: abono.cliente, hasta: abono.hasta } : null, abonoVencido: abono ? null : this.abonoVencidoDe(b.placa), descuento };
  }

  /**
   * Cobra un boleto y emite el DTE (factura o crédito fiscal). Si la central o Hacienda no responden,
   * emite en contingencia y deja el documento en cola. Con tarjeta, el cajero pasa la tarjeta en el terminal
   * del banco y copia del voucher la marca, los últimos 4 dígitos y la autorización. Un cobro en cero
   * (abonado o cortesía total) no lleva DTE.
   */
  async cobrar(
    numero: string,
    datos: {
      recibido?: number;
      boletoPerdido?: boolean;
      salida?: string;
      formaPago?: FormaPago;
      tarjeta?: Partial<DatosTarjeta>;
      /** Pago mixto: lo que se cobra con tarjeta; el resto en efectivo. */
      montoTarjeta?: number;
      descuento?: PedidoDescuento | null;
      /** Supervisor o administrador que autorizó la cortesía. */
      autorizadoPor?: string;
      tipoDte?: '01' | '03';
      clienteId?: string;
    },
  ): Promise<{ venta: VentaLocal; cambioC: number; tiquete: Tiquete }> {
    const turno = this.exigirTurno();
    if (datos.descuento?.tipo === 'cortesia') {
      datos.descuento = { tipo: 'cortesia', motivo: textoMotivo(datos.descuento.motivo, 'de la cortesía') };
      if (!datos.autorizadoPor) throw new ErrorCaja('AUTORIZACION', 'La cortesía necesita autorización de un supervisor o administrador.');
    }
    const { boleto, cobro, salida, descuento, evento } = this.cotizar(numero, datos);
    if (descuento?.tipo === 'cortesia') descuento.autorizadoPor = datos.autorizadoPor;
    const totalC = c(cobro.total);
    const sinDte = totalC === 0;

    // Tipo de documento: crédito fiscal solo para clientes con NRC.
    const tipoDte = datos.tipoDte === '03' && !sinDte ? '03' : '01';
    let cliente: ClienteCaja | null = null;
    if (tipoDte === '03') {
      cliente = this.clientes().find((x) => x.id === datos.clienteId) ?? null;
      if (!cliente) throw new ErrorCaja('CLIENTE', 'Seleccione el cliente con NRC para el crédito fiscal.');
    }

    // Forma de pago.
    const formaPago: FormaPago = sinDte ? 'efectivo' : (datos.formaPago ?? 'efectivo');
    if (!(formaPago in NOMBRE_FORMA_PAGO)) throw new ErrorCaja('FORMA_PAGO', 'Forma de pago desconocida.');
    let tarjeta: DatosTarjeta | null = null;
    if (formaPago !== 'efectivo') {
      const t = datos.tarjeta ?? {};
      const ultimos4 = String(t.ultimos4 ?? '').trim();
      const autorizacion = String(t.autorizacion ?? '').trim().toUpperCase();
      if (!/^\d{4}$/.test(ultimos4)) throw new ErrorCaja('TARJETA_INVALIDA', 'Ingrese los últimos 4 dígitos de la tarjeta, como aparecen en el voucher.');
      if (!/^[A-Z0-9]{4,12}$/.test(autorizacion)) throw new ErrorCaja('TARJETA_INVALIDA', 'Ingrese el número de autorización del voucher (4 a 12 letras o números).');
      tarjeta = { marca: MARCAS.includes(t.marca as DatosTarjeta['marca']) ? (t.marca as DatosTarjeta['marca']) : 'Otra', ultimos4, autorizacion };
    }
    let montoTarjetaC = formaPago === 'efectivo' ? 0 : totalC;
    if (formaPago === 'mixto') {
      montoTarjetaC = c(datos.montoTarjeta ?? 0);
      if (!(montoTarjetaC > 0 && montoTarjetaC < totalC)) throw new ErrorCaja('MIXTO', `En pago mixto, la parte con tarjeta debe ser mayor que $0.00 y menor que $${cobro.total.toFixed(2)}.`);
    }
    const efectivoC = totalC - montoTarjetaC;
    // Con tarjeta se cobra exacto; en efectivo (o la parte en efectivo del mixto) se calcula el cambio.
    const recibidoC = efectivoC > 0 ? c(datos.recibido ?? 0) : 0;
    if (recibidoC < efectivoC) throw new ErrorCaja('MONTO_INSUFICIENTE', `El efectivo recibido no cubre $${(efectivoC / 100).toFixed(2)}.`);
    const { gravada, iva } = desglosarIva(cobro.total);

    const base: VentaParaCentral = {
      id: randomUUID(),
      boleto: boleto.numero,
      placa: boleto.placa,
      tipo: boleto.tipo,
      entrada: boleto.entrada,
      salida,
      boletoPerdido: Boolean(datos.boletoPerdido),
      total: cobro.total,
      formaPago,
      ...(tarjeta ? { tarjeta } : {}),
      ...(formaPago === 'mixto' ? { montoTarjeta: montoTarjetaC / 100 } : {}),
      subtotal: cobro.subtotal,
      ...(descuento ? { descuento } : {}),
      tipoDte,
      ...(cliente ? { clienteId: cliente.id } : {}),
      cajero: turno.cajero,
    };

    let dte: { estado: 'sellado' | 'contingencia' | 'sin_dte'; numeroControl: string; codigoGeneracion: string; sello: string | null };
    if (sinDte) {
      dte = { estado: 'sin_dte', numeroControl: '', codigoGeneracion: '', sello: null };
    } else {
      try {
        const r = await this.o.central.emitirDte(base);
        dte = { estado: 'sellado', ...r };
        this.hacienda = { enLinea: true, momento: this.ahora() };
      } catch (e) {
        if (e instanceof RechazoCentral) throw new ErrorCaja('DTE_RECHAZADO', e.message);
        if (!(e instanceof SinConexion)) throw e;
        this.hacienda = { enLinea: false, momento: this.ahora() };
        // PENDIENTE: acordar con el motor DTE el rango de correlativos reservado para contingencia.
        const n = siguienteCorrelativo(this.db, `dte-contingencia-${tipoDte}`);
        dte = {
          estado: 'contingencia',
          numeroControl: `DTE-${tipoDte}-${this.parqueo.establecimiento}${this.parqueo.puntoVenta}-9${String(n).padStart(14, '0')}`,
          codigoGeneracion: randomUUID().toUpperCase(),
          sello: null,
        };
      }
    }

    const venta: VentaLocal = {
      id: base.id,
      boleto: boleto.numero,
      placa: boleto.placa,
      tipo: boleto.tipo,
      entrada: boleto.entrada,
      salida,
      boletoPerdido: base.boletoPerdido,
      totalC,
      gravadaC: c(gravada),
      ivaC: c(iva),
      lineas: cobro.lineas,
      turnoId: turno.id,
      cajero: turno.cajero,
      dteEstado: dte.estado,
      numeroControl: dte.numeroControl,
      codigoGeneracion: dte.codigoGeneracion,
      sello: dte.sello,
      sincronizada: dte.estado === 'sellado',
      formaPago,
      tarjeta,
      subtotalC: c(cobro.subtotal),
      descuento,
      tipoDte,
      cliente,
      montoTarjetaC,
      anulada: false,
    };

    transaccion(this.db, () => {
      this.db
        .prepare(
          `INSERT INTO ventas (id, boleto, placa, tipo, entrada, salida, boleto_perdido, total_c, gravada_c, iva_c, lineas, turno_id, cajero,
             dte_estado, numero_control, codigo_generacion, sello, sincronizada, creada_en, forma_pago, tarjeta,
             subtotal_c, descuento, tipo_dte, cliente, monto_tarjeta_c)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          venta.id, venta.boleto, venta.placa, venta.tipo, venta.entrada, venta.salida, venta.boletoPerdido ? 1 : 0,
          venta.totalC, venta.gravadaC, venta.ivaC, JSON.stringify(venta.lineas), venta.turnoId, venta.cajero,
          venta.dteEstado, venta.numeroControl, venta.codigoGeneracion, venta.sello, venta.sincronizada ? 1 : 0, this.ahora(),
          formaPago, tarjeta ? JSON.stringify(tarjeta) : null,
          venta.subtotalC, descuento ? JSON.stringify(descuento) : null, tipoDte, cliente ? JSON.stringify(cliente) : null, montoTarjetaC,
        );
      this.db.prepare("UPDATE boletos SET estado = 'cobrado' WHERE numero = ?").run(boleto.numero);
    });
    if (venta.boletoPerdido) this.bitacora(turno.cajero, `Recargo por boleto perdido en ${boleto.numero}`);
    if (tarjeta) this.bitacora(turno.cajero, `Cobro con ${NOMBRE_FORMA_PAGO[formaPago].toLowerCase()} ${tarjeta.marca} ****${tarjeta.ultimos4}, autorización ${tarjeta.autorizacion}, ${boleto.numero}`);
    if (venta.dteEstado === 'contingencia') this.bitacora(turno.cajero, `DTE en contingencia ${venta.numeroControl}`);
    if (evento) this.bitacora(turno.cajero, `Tarifa especial "${evento}" en ${boleto.numero}`);
    if (descuento) {
      const quien = descuento.tipo === 'cortesia' ? `, autorizó ${descuento.autorizadoPor}: ${descuento.motivo}` : '';
      this.bitacora(turno.cajero, `${descuento.tipo === 'abonado' ? 'Abonado' : descuento.tipo === 'convenio' ? 'Convenio' : 'Cortesía'} ${descuento.nombre} en ${boleto.numero}: descuento $${descuento.monto.toFixed(2)}${quien}`);
      this.evento(descuento.tipo, turno.cajero, descuento.autorizadoPor ?? null, c(descuento.monto), { boleto: boleto.numero, placa: boleto.placa, ventaId: venta.id, nombre: descuento.nombre, motivo: descuento.motivo ?? null });
    }
    return { venta, cambioC: recibidoC - efectivoC, tiquete: this.tiqueteDeVenta(venta, recibidoC) };
  }

  private tiqueteDeVenta(venta: VentaLocal, recibidoC: number | null, reimpresion = false): Tiquete {
    if (venta.dteEstado === 'sin_dte') return tiqueteComprobante(this.emisor, { ...venta, reimpresion });
    return tiqueteFactura(this.emisor, {
      ...venta,
      contingencia: venta.dteEstado === 'contingencia',
      recibidoC: recibidoC ?? venta.totalC - venta.montoTarjetaC,
      reimpresion,
      urlConsulta: `${this.o.urlConsultaDte ?? 'https://admin.factura.gob.sv/consultaPublica'}?codGen=${venta.codigoGeneracion}`,
    });
  }

  // ---------- ventas del turno, reimpresión y anulación ----------

  venta(id: string): VentaLocal {
    const f = this.db.prepare('SELECT * FROM ventas WHERE id = ?').get(id) as FilaVenta | undefined;
    if (!f) throw new ErrorCaja('NO_ENCONTRADO', 'No existe esa venta en esta caja.');
    return aVenta(f);
  }

  ventasTurno(turnoId?: string): VentaLocal[] {
    const id = turnoId ?? this.turnoAbierto()?.id;
    if (!id) return [];
    return (this.db.prepare('SELECT * FROM ventas WHERE turno_id = ? ORDER BY creada_en DESC').all(id) as FilaVenta[]).map(aVenta);
  }

  reimprimirVenta(id: string, usuario: string): Tiquete {
    const v = this.venta(id);
    this.bitacora(usuario, `Reimpresión de ${v.dteEstado === 'sin_dte' ? 'comprobante' : 'factura'} del boleto ${v.boleto}`);
    this.evento('reimpresion_factura', usuario, null, v.totalC, { ventaId: v.id, boleto: v.boleto, numeroControl: v.numeroControl });
    return this.tiqueteDeVenta(v, null, true);
  }

  reimprimirBoleto(numero: string, usuario: string): Tiquete {
    const b = this.boletoCualquiera(numero);
    if (b.estado !== 'dentro') throw new ErrorCaja('BOLETO_CERRADO', `El boleto ${numero} ya no está dentro (${b.estado}).`);
    this.bitacora(usuario, `Reimpresión del boleto ${numero}, placa ${b.placa}`);
    this.evento('reimpresion_boleto', usuario, null, null, { boleto: numero, placa: b.placa });
    return this.tiqueteDeBoleto(b, true);
  }

  /**
   * Anula un boleto emitido por error (el vehículo no entró) o lo depura (salió sin pasar por caja o
   * no está en el parqueo al hacer inventario). Queda en la bitácora y en el reporte mensual de control.
   */
  cerrarBoletoSinCobro(numero: string, d: { accion: 'anulado' | 'depurado'; motivo: string; autorizadoPor: string; usuario: string }): Boleto {
    const b = this.boleto(numero);
    const motivo = textoMotivo(d.motivo, d.accion === 'anulado' ? 'de la anulación' : 'de la depuración');
    if (!d.autorizadoPor) throw new ErrorCaja('AUTORIZACION', 'Se necesita autorización de un supervisor o administrador.');
    this.db.prepare('UPDATE boletos SET estado = ?, motivo = ?, autorizado_por = ? WHERE numero = ?').run(d.accion, motivo, d.autorizadoPor, numero);
    this.bitacora(d.usuario, `Boleto ${numero} (${b.placa}) ${d.accion}: ${motivo}. Autorizó ${d.autorizadoPor}`);
    this.evento(d.accion === 'anulado' ? 'boleto_anulado' : 'boleto_depurado', d.usuario, d.autorizadoPor, null, { boleto: numero, placa: b.placa, entrada: b.entrada, motivo });
    return { ...b, estado: d.accion };
  }

  /** Corrige la placa o el tipo de vehículo de un boleto que sigue dentro. */
  corregirBoleto(numero: string, d: { placa?: string; tipo?: TipoVehiculo; motivo: string; autorizadoPor: string; usuario: string }): { boleto: Boleto; tiquete: Tiquete } {
    const b = this.boleto(numero);
    const motivo = textoMotivo(d.motivo, 'de la corrección');
    if (!d.autorizadoPor) throw new ErrorCaja('AUTORIZACION', 'Se necesita autorización de un supervisor o administrador.');
    const placa = d.placa ? leerPlaca(d.placa).texto : b.placa;
    if (!placa) throw new ErrorCaja('DATOS', 'Ingrese la placa.');
    const tipo = d.tipo ?? b.tipo;
    if (placa === b.placa && tipo === b.tipo) throw new ErrorCaja('DATOS', 'No hay cambios que guardar.');
    const otro = this.db.prepare("SELECT numero FROM boletos WHERE placa = ? AND estado = 'dentro' AND numero <> ?").get(placa, numero) as { numero: string } | undefined;
    if (otro) throw new ErrorCaja('YA_DENTRO', `La placa ${placa} ya tiene el boleto ${otro.numero} sin cobrar.`);
    this.db.prepare('UPDATE boletos SET placa = ?, tipo = ?, motivo = ?, autorizado_por = ? WHERE numero = ?').run(placa, tipo, motivo, d.autorizadoPor, numero);
    this.bitacora(d.usuario, `Boleto ${numero} corregido: ${b.placa}/${b.tipo} a ${placa}/${tipo}. ${motivo}. Autorizó ${d.autorizadoPor}`);
    this.evento('boleto_corregido', d.usuario, d.autorizadoPor, null, { boleto: numero, antes: { placa: b.placa, tipo: b.tipo }, despues: { placa, tipo }, motivo });
    const nuevo = { ...b, placa, tipo };
    // La firma del QR incluye la placa: con placa nueva se reimprime el boleto.
    return { boleto: nuevo, tiquete: this.tiqueteDeBoleto(nuevo, true) };
  }

  /**
   * Anula una venta: invalida el DTE ante Hacienda (por medio de la central), reabre el boleto para cobrarlo
   * de nuevo si hace falta y, si se pide, devuelve al cliente la parte pagada en efectivo.
   */
  async anularVenta(id: string, d: { motivo: string; autorizadoPor: string; devolucion: boolean; usuario: string; /** El vehículo ya se fue: el boleto se cierra en vez de volver a quedar dentro. */ vehiculoSalio?: boolean }): Promise<{ venta: VentaLocal; devolucionC: number; tiquete: Tiquete }> {
    let v = this.venta(id);
    if (v.anulada) throw new ErrorCaja('YA_ANULADA', 'Esta venta ya está anulada.');
    const motivo = textoMotivo(d.motivo, 'de la anulación');
    if (!d.autorizadoPor) throw new ErrorCaja('AUTORIZACION', 'La anulación necesita autorización de un supervisor o administrador.');
    if (v.dteEstado === 'contingencia') throw new ErrorCaja('EN_CONTINGENCIA', 'El DTE sigue en contingencia: transmítalo a Hacienda y luego anúlelo.');
    const turno = d.devolucion ? this.exigirTurno() : this.turnoAbierto();
    const devolucionC = d.devolucion ? efectivoDe(v) : 0;
    if (devolucionC > 0 && devolucionC > this.efectivoEnCaja(turno!.id)) throw new ErrorCaja('SIN_EFECTIVO', 'No hay efectivo suficiente en la gaveta para la devolución.');
    if (!v.sincronizada) {
      await this.sincronizar();
      v = this.venta(id);
      if (!v.sincronizada) throw new ErrorCaja('SIN_CONEXION', 'La venta aún no llegó a la central. Revise la conexión e intente de nuevo.');
    }
    if (!this.o.central.anularDte) throw new ErrorCaja('SIN_CONEXION', 'La central no admite anulaciones.');
    try {
      await this.o.central.anularDte({ ventaId: v.id, motivo, autorizadoPor: d.autorizadoPor, devolucion: d.devolucion });
    } catch (e) {
      if (e instanceof SinConexion) throw new ErrorCaja('SIN_CONEXION', 'La anulación necesita conexión con la central y Hacienda. Intente cuando vuelva la conexión.');
      if (e instanceof RechazoCentral) throw new ErrorCaja('ANULACION', e.message);
      throw e;
    }
    const momento = this.ahora();
    transaccion(this.db, () => {
      this.db.prepare('UPDATE ventas SET anulada = 1, anulacion = ? WHERE id = ?').run(JSON.stringify({ motivo, autorizadoPor: d.autorizadoPor, usuario: d.usuario, momento, devolucionC }), v.id);
      // Si el vehículo sigue en el parqueo, el boleto vuelve a quedar dentro para cobrarlo bien; si ya salió, se
      // cierra como anulado (si no, quedaría un vehículo fantasma que bloquea la placa en su siguiente visita).
      if (d.vehiculoSalio) this.db.prepare("UPDATE boletos SET estado = 'anulado', motivo = ?, autorizado_por = ? WHERE numero = ? AND estado = 'cobrado'").run(`Venta anulada con el vehículo ya fuera: ${motivo}`, d.autorizadoPor, v.boleto);
      else this.db.prepare("UPDATE boletos SET estado = 'dentro' WHERE numero = ? AND estado = 'cobrado'").run(v.boleto);
      if (devolucionC > 0) {
        this.guardarMovimiento({ id: randomUUID(), turnoId: turno!.id, tipo: 'devolucion', montoC: devolucionC, concepto: `Anulación ${v.numeroControl || v.boleto}: ${motivo}`, usuario: d.usuario, autorizadoPor: d.autorizadoPor, momento });
      }
    });
    this.bitacora(d.usuario, `Anuló ${v.dteEstado === 'sin_dte' ? 'el cobro' : `el DTE ${v.numeroControl}`} del boleto ${v.boleto} ($${(v.totalC / 100).toFixed(2)}): ${motivo}. Autorizó ${d.autorizadoPor}${devolucionC ? `. Devolución en efectivo $${(devolucionC / 100).toFixed(2)}` : ''}${d.vehiculoSalio ? '. El vehículo ya había salido: boleto cerrado' : ''}`);
    this.evento('anulacion', d.usuario, d.autorizadoPor, v.totalC, { ventaId: v.id, boleto: v.boleto, numeroControl: v.numeroControl, motivo, devolucion: devolucionC / 100 });
    const anulada = this.venta(id);
    return { venta: anulada, devolucionC, tiquete: tiqueteAnulacion(this.emisor, { ...anulada, motivo, autorizadoPor: d.autorizadoPor, devolucionC, momento }) };
  }

  // ---------- contingencia y sincronización ----------

  colaContingencia(): VentaLocal[] {
    return (this.db.prepare("SELECT * FROM ventas WHERE dte_estado = 'contingencia' ORDER BY creada_en").all() as FilaVenta[]).map(aVenta);
  }

  /** Transmite los DTE emitidos en contingencia. Devuelve cuántos quedaron sellados. */
  async transmitirContingencia(): Promise<number> {
    const cola = this.colaContingencia();
    let selladas = 0;
    for (let i = 0; i < cola.length; i += 100) {
      const lote = cola.slice(i, i + 100);
      let r;
      try {
        r = await this.o.central.transmitirContingencia(lote.map(paraCentral));
        this.hacienda = { enLinea: true, momento: this.ahora() };
      } catch (e) {
        if (e instanceof SinConexion) {
          this.hacienda = { enLinea: false, momento: this.ahora() };
          break;
        }
        throw e;
      }
      transaccion(this.db, () => {
        for (const t of r) {
          this.db.prepare("UPDATE ventas SET dte_estado = 'sellado', sello = ?, sincronizada = 1 WHERE id = ?").run(t.sello, t.ventaId);
          selladas++;
        }
      });
    }
    return selladas;
  }

  /** Sube a la central los cortes de caja cerrados que aún no envió. */
  // ---------- cámaras, bitácora y estado ----------

  /** Guarda una lectura de placa de cámara para el control de fugas de la central. */
  registrarCamara(camara: 'entrada' | 'salida', placa: string): void {
    this.db.prepare('INSERT INTO camaras (id, camara, placa, momento) VALUES (?, ?, ?, ?)').run(randomUUID(), camara, placa.toUpperCase(), this.ahora());
  }

  async sincronizarCamaras(): Promise<number> {
    if (!this.o.central.sincronizarCamaras) return 0;
    const filas = this.db.prepare('SELECT id, camara, placa, momento FROM camaras WHERE sincronizada = 0 ORDER BY momento LIMIT 500').all() as {
      id: string; camara: string; placa: string; momento: string;
    }[];
    if (!filas.length) return 0;
    try {
      await this.o.central.sincronizarCamaras(filas);
    } catch (e) {
      if (e instanceof SinConexion) return 0;
      throw e;
    }
    transaccion(this.db, () => filas.forEach((f) => this.db.prepare('UPDATE camaras SET sincronizada = 1 WHERE id = ?').run(f.id)));
    return filas.length;
  }

  async sincronizarBitacora(): Promise<number> {
    if (!this.o.central.sincronizarBitacora) return 0;
    const filas = this.db.prepare('SELECT id, momento, usuario, accion FROM bitacora WHERE sincronizada = 0 ORDER BY id LIMIT 500').all() as {
      id: number; momento: string; usuario: string; accion: string;
    }[];
    if (!filas.length) return 0;
    try {
      await this.o.central.sincronizarBitacora(filas.map((f) => ({ ...f, id: String(f.id) })));
    } catch (e) {
      if (e instanceof SinConexion) return 0;
      throw e;
    }
    transaccion(this.db, () => filas.forEach((f) => this.db.prepare('UPDATE bitacora SET sincronizada = 1 WHERE id = ?').run(f.id)));
    return filas.length;
  }

  /** Informa a la central el turno abierto, la cola y los vehículos dentro (para el panel). */
  async enviarEstado(): Promise<boolean> {
    if (!this.o.central.enviarEstado) return false;
    const e = this.estado();
    const placas = (this.db.prepare("SELECT placa FROM boletos WHERE estado = 'dentro'").all() as { placa: string }[]).map((x) => x.placa);
    try {
      const r = await this.o.central.enviarEstado({
        turno: e.turno ? { cajero: e.turno.cajero, abiertoEn: e.turno.abiertoEn, documentos: e.ventasTurno.documentos, total: e.ventasTurno.totalC / 100 } : null,
        colaContingencia: e.colaContingencia,
        vehiculosDentro: e.vehiculosDentro,
        placasDentro: placas,
        contingenciaDesde: this.contingenciaDesde() ? new Date(this.contingenciaDesde()!).toISOString() : null,
      });
      const comandos = (r as { comandos?: ComandoCaja[] } | undefined)?.comandos;
      if (comandos?.length) await this.ejecutarComandos(comandos);
      return true;
    } catch (e2) {
      if (e2 instanceof SinConexion) return false;
      throw e2;
    }
  }

  async sincronizarTurnos(): Promise<number> {
    const filas = this.db.prepare('SELECT id FROM turnos WHERE cerrado_en IS NOT NULL AND sincronizado = 0 ORDER BY cerrado_en LIMIT 100').all() as { id: string }[];
    if (!filas.length) return 0;
    const turnos: TurnoParaCentral[] = filas.map(({ id }) => {
      const c = this.corte(id);
      const t = this.db.prepare('SELECT autorizado_por FROM turnos WHERE id = ?').get(id) as { autorizado_por: string | null };
      const ventas = this.ventasTurno(id).filter((v) => !v.anulada);
      const efectivo = ventas.reduce((a, v) => a + efectivoDe(v), 0);
      return {
        id,
        cajero: c.cajero,
        abiertoEn: c.abiertoEn,
        cerradoEn: c.cerradoEn!,
        fondo: c.fondoC / 100,
        documentos: c.documentos,
        totalVentas: c.totalC / 100,
        totalEfectivo: efectivo / 100,
        totalTarjeta: (c.totalC - efectivo) / 100,
        retiros: (c.retirosC ?? 0) / 100,
        ingresos: (c.ingresosC ?? 0) / 100,
        egresos: (c.egresosC ?? 0) / 100,
        devoluciones: (c.devolucionesC ?? 0) / 100,
        fondoQueda: c.fondoQuedaC === null || c.fondoQuedaC === undefined ? null : c.fondoQuedaC / 100,
        arqueo: c.arqueo ?? null,
        justificacion: c.justificacion ?? null,
        cerradoPor: c.cerradoPor ?? null,
        declarado: (c.declaradoC ?? 0) / 100,
        diferencia: (c.diferenciaC ?? 0) / 100,
        contingenciaTraspasada: c.contingenciaPendiente,
        autorizadoPor: t.autorizado_por,
      };
    });
    try {
      await this.o.central.sincronizarTurnos(turnos);
    } catch (e) {
      if (e instanceof SinConexion) return 0;
      throw e;
    }
    transaccion(this.db, () => {
      for (const t of turnos) this.db.prepare('UPDATE turnos SET sincronizado = 1 WHERE id = ?').run(t.id);
    });
    return turnos.length;
  }

  /** Sube a la central las ventas aún no sincronizadas. */
  async sincronizar(): Promise<number> {
    const pendientes = (this.db.prepare("SELECT * FROM ventas WHERE sincronizada = 0 AND dte_estado IN ('sellado', 'sin_dte') ORDER BY creada_en LIMIT 500").all() as FilaVenta[]).map(aVenta);
    let enviadas = 0;
    for (let i = 0; i < pendientes.length; i += 100) {
      const lote = pendientes.slice(i, i + 100);
      try {
        await this.o.central.sincronizar(lote.map(paraCentral));
      } catch (e) {
        if (e instanceof SinConexion) break;
        throw e;
      }
      transaccion(this.db, () => {
        for (const v of lote) this.db.prepare('UPDATE ventas SET sincronizada = 1 WHERE id = ?').run(v.id);
      });
      enviadas += lote.length;
    }
    return enviadas;
  }

  // ---------- cierre ----------

  corte(turnoId?: string): Corte {
    const t = turnoId
      ? (this.db.prepare('SELECT * FROM turnos WHERE id = ?').get(turnoId) as Record<string, unknown> | undefined)
      : (this.db.prepare('SELECT * FROM turnos WHERE cerrado_en IS NULL').get() as Record<string, unknown> | undefined);
    if (!t) throw new ErrorCaja('SIN_TURNO', 'No hay turno para el corte.');
    const todas = (this.db.prepare('SELECT * FROM ventas WHERE turno_id = ?').all(t.id as string) as FilaVenta[]).map(aVenta);
    // Las anuladas no suman en ventas; su efectivo sí entró a la gaveta y sale como devolución.
    const ventas = todas.filter((v) => !v.anulada);
    const anuladas = todas.filter((v) => v.anulada);
    const tipos: TipoVehiculo[] = ['moto', 'liviano', 'camion_pequeno', 'camion_grande'];
    const totalC = ventas.reduce((a, v) => a + v.totalC, 0);
    const { gravada, iva } = desglosarIva(totalC / 100);
    const fondoC = t.fondo_c as number;
    const porFormaPago = (['efectivo', 'tarjeta_credito', 'tarjeta_debito', 'mixto'] as const)
      .map((f) => {
        const vs = ventas.filter((v) => v.formaPago === f);
        return { forma: f, cantidad: vs.length, totalC: vs.reduce((a, v) => a + v.totalC, 0) };
      })
      .filter((f) => f.forma !== 'mixto' || f.cantidad);
    const efectivoVentasC = ventas.reduce((a, v) => a + efectivoDe(v), 0);
    const efectivoAnuladasC = anuladas.reduce((a, v) => a + efectivoDe(v), 0);
    const mov = this.movimientos(t.id as string);
    const suma = (tipo: TipoMovimiento) => mov.filter((m) => m.tipo === tipo).reduce((a, m) => a + m.montoC, 0);
    const ingresosC = suma('ingreso');
    const egresosC = suma('egreso');
    const retirosC = suma('retiro');
    const devolucionesC = suma('devolucion');
    const conDescuento = ventas.filter((v) => v.descuento);
    return {
      turnoId: t.id as string,
      cajero: t.cajero as string,
      abiertoEn: t.abierto_en as string,
      cerradoEn: (t.cerrado_en as string | null) ?? null,
      porTipo: tipos.map((tipo) => {
        const vs = ventas.filter((v) => v.tipo === tipo);
        return { tipo, cantidad: vs.length, totalC: vs.reduce((a, v) => a + v.totalC, 0) };
      }),
      boletosPerdidos: ventas.filter((v) => v.boletoPerdido).length,
      documentos: ventas.length,
      totalC,
      gravadaC: c(gravada),
      ivaC: c(iva),
      contingenciaPendiente: todas.filter((v) => v.dteEstado === 'contingencia').length,
      fondoC,
      porFormaPago,
      efectivoC: efectivoVentasC,
      tarjetaC: totalC - efectivoVentasC,
      creditoFiscal: ventas.filter((v) => v.tipoDte === '03').length,
      anuladas: { cantidad: anuladas.length, totalC: anuladas.reduce((a, v) => a + v.totalC, 0) },
      descuentos: { cantidad: conDescuento.length, totalC: conDescuento.reduce((a, v) => a + c(v.descuento!.monto), 0) },
      ingresosC,
      egresosC,
      retirosC,
      devolucionesC,
      movimientos: mov.map((m) => ({ tipo: m.tipo, nombre: NOMBRE_MOVIMIENTO[m.tipo], montoC: m.montoC, concepto: m.concepto, momento: m.momento })),
      // Solo el efectivo queda en la gaveta; lo de tarjeta se concilia con el cierre de lote del terminal.
      esperadoC: fondoC + efectivoVentasC + efectivoAnuladasC + ingresosC - egresosC - retirosC - devolucionesC,
      declaradoC: (t.declarado_c as number | null) ?? null,
      diferenciaC: (t.diferencia_c as number | null) ?? null,
      fondoQuedaC: (t.fondo_queda_c as number | null) ?? null,
      arqueo: t.arqueo ? (JSON.parse(t.arqueo as string) as Record<string, number>) : null,
      justificacion: (t.justificacion as string | null) ?? null,
      cerradoPor: (t.cerrado_por as string | null) ?? null,
    };
  }

  /**
   * Cierra el turno. Con DTE en cola de contingencia solo cierra con autorización de un supervisor
   * o administrador; la cola pasa al siguiente turno. El efectivo se declara con el arqueo por
   * denominación (o un monto), una diferencia exige justificación y se indica el fondo que queda
   * para el siguiente turno; el resto es el efectivo a depositar.
   */
  cerrarTurno(datos: {
    declarado?: number;
    arqueo?: Record<string, number> | null;
    fondoQueda?: number | null;
    justificacion?: string;
    autorizadoPor?: string;
    /** Cierre forzado desde el panel: quién lo ordenó. */
    cerradoPor?: string;
  }): { corte: Corte; tiquete: Tiquete } {
    const turno = this.exigirTurno();
    const cola = this.colaContingencia().length;
    if (cola > 0 && !datos.autorizadoPor?.trim() && !datos.cerradoPor) {
      throw new ErrorCaja('COLA_PENDIENTE', `Hay ${cola} DTE en contingencia sin transmitir. Transmítalos o pida autorización de un supervisor o administrador.`, { cola });
    }
    const previo = this.corte(turno.id);
    let arqueo: Record<string, number> | null = null;
    let declaradoC: number;
    if (datos.arqueo && Object.keys(datos.arqueo).length) {
      arqueo = {};
      declaradoC = 0;
      for (const [k, n] of Object.entries(datos.arqueo)) {
        const d = DENOMINACIONES.find((x) => x.clave === k);
        const cant = Math.floor(Number(n));
        if (!d || !(cant >= 0) || cant > 100000) throw new ErrorCaja('ARQUEO', `Cantidad no válida en el arqueo (${k}).`);
        if (cant) {
          arqueo[k] = cant;
          declaradoC += d.centavos * cant;
        }
      }
    } else {
      if (!Number.isFinite(Number(datos.declarado)) || Number(datos.declarado) < 0) throw new ErrorCaja('DATOS', 'Declare el efectivo contado.');
      declaradoC = c(Number(datos.declarado));
    }
    const diferenciaC = declaradoC - previo.esperadoC;
    const justificacion = diferenciaC !== 0 ? textoMotivo(datos.justificacion, `de la diferencia de $${(diferenciaC / 100).toFixed(2)}`) : datos.justificacion?.trim() || null;
    const fondoQuedaC = datos.fondoQueda === null || datos.fondoQueda === undefined ? null : c(Number(datos.fondoQueda));
    if (fondoQuedaC !== null && (!(fondoQuedaC >= 0) || fondoQuedaC > declaradoC)) throw new ErrorCaja('FONDO', 'El fondo que queda no puede ser mayor que el efectivo contado.');
    this.db
      .prepare('UPDATE turnos SET cerrado_en = ?, declarado_c = ?, diferencia_c = ?, autorizado_por = ?, arqueo = ?, fondo_queda_c = ?, justificacion = ?, cerrado_por = ? WHERE id = ?')
      .run(this.ahora(), declaradoC, diferenciaC, datos.autorizadoPor ?? null, arqueo ? JSON.stringify(arqueo) : null, fondoQuedaC, justificacion, datos.cerradoPor ?? null, turno.id);
    if (datos.autorizadoPor && cola) this.bitacora(datos.autorizadoPor, `Autorizó cierre con ${cola} DTE en cola`);
    this.bitacora(datos.cerradoPor ?? turno.cajero, `${datos.cerradoPor ? 'Cierre forzado desde el panel del turno de ' + turno.cajero : 'Cierre de caja'}, diferencia $${(diferenciaC / 100).toFixed(2)}${justificacion && diferenciaC ? ': ' + justificacion : ''}`);
    if (diferenciaC) this.evento('diferencia_cierre', turno.cajero, null, diferenciaC, { turnoId: turno.id, justificacion });
    const corte = this.corte(turno.id);
    return { corte, tiquete: tiqueteCorte(this.emisor, corte) };
  }

  /** Cierre ordenado desde el panel para un turno que quedó abierto (el cajero se fue sin cerrar). */
  cerrarTurnoForzado(por: string): boolean {
    const t = this.turnoAbierto();
    if (!t) return false;
    const esperado = this.corte(t.id).esperadoC;
    this.cerrarTurno({
      declarado: esperado / 100,
      justificacion: `Cierre forzado desde el panel por ${por}; efectivo pendiente de arqueo.`,
      cerradoPor: por,
      autorizadoPor: por,
    });
    return true;
  }

  /** Ejecuta las órdenes del panel recibidas con el estado. */
  async ejecutarComandos(comandos: ComandoCaja[]): Promise<void> {
    for (const cmd of comandos) {
      if (cmd.tipo === 'cerrar_turno') this.cerrarTurnoForzado(cmd.creadoPor);
      try {
        await this.o.central.comandoEjecutado?.(cmd.id);
      } catch {
        // se reintenta en el siguiente envío de estado
      }
    }
  }

  /** Documento en contingencia más antiguo: Hacienda da 72 horas para transmitirlo. */
  contingenciaDesde(): string | null {
    const r = this.db.prepare("SELECT MIN(creada_en) AS m FROM ventas WHERE dte_estado = 'contingencia'").get() as { m: string | null };
    return r.m;
  }

  estado() {
    const pend = this.db.prepare("SELECT COUNT(*) AS n FROM ventas WHERE sincronizada = 0").get() as { n: number };
    const t = this.turnoAbierto();
    const desde = this.contingenciaDesde();
    const horas = desde ? Math.floor((this.reloj().getTime() - new Date(desde).getTime()) / 3_600_000) : null;
    return {
      cajaId: this.o.cajaId,
      parqueo: this.parqueo,
      capacidad: this.parqueo.capacidad ?? null,
      turno: t,
      fondoSugeridoC: t ? null : this.fondoSugerido(),
      vehiculosDentro: (this.db.prepare("SELECT COUNT(*) AS n FROM boletos WHERE estado = 'dentro'").get() as { n: number }).n,
      colaContingencia: this.colaContingencia().length,
      contingencia: desde ? { desde, horas: horas!, restantes: Math.max(0, 72 - horas!) } : null,
      pendientesSincronizar: pend.n,
      hacienda: this.hacienda,
      ventasTurno: (() => {
        if (!t) return { documentos: 0, totalC: 0, efectivoC: 0, tarjetaC: 0, enCajaC: 0 };
        const vs = this.ventasTurno(t.id).filter((v) => !v.anulada);
        const totalC = vs.reduce((a, v) => a + v.totalC, 0);
        const efectivoC = vs.reduce((a, v) => a + efectivoDe(v), 0);
        return { documentos: vs.length, totalC, efectivoC, tarjetaC: totalC - efectivoC, enCajaC: this.efectivoEnCaja(t.id) };
      })(),
      tarifas: this.tarifas(),
      convenios: this.convenios().map((x) => ({ id: x.id, nombre: x.nombre, tipo: x.tipo, valor: x.valor })),
      clientes: this.clientes(),
      eventoHoy: eventoPara(this.eventos(), this.parqueo.id, this.ahora())?.nombre ?? null,
    };
  }
}

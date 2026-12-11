import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  TARIFAS_RPS_2026,
  calcularCobro,
  desglosarIva,
  leerPlaca,
  type HorarioParqueo,
  type LecturaPlaca,
  type LineaCobro,
  type ResultadoCobro,
  type TablaTarifas,
  type TipoVehiculo,
} from '@rps/tarifas';
import { SinConexion, type ClienteCentral, type TurnoParaCentral, type VentaParaCentral } from './central';
import { siguienteCorrelativo, transaccion, type Db } from './db';
import { anioLocal, isoLocal } from './tiempo';
import { tiqueteBoleto, tiqueteCorte, tiqueteFactura, type Corte, type DatosEmisor, type Tiquete } from './tiquetes';

export interface ParqueoLocal {
  id: string;
  nombre: string;
  establecimiento: string;
  puntoVenta: string;
  direccion: string;
  horario: HorarioParqueo;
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
  fondoC: number;
  abiertoEn: string;
  cerradoEn: string | null;
}

export interface Boleto {
  numero: string;
  placa: string;
  tipo: TipoVehiculo;
  entrada: string;
  estado: 'dentro' | 'cobrado';
}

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
  dteEstado: 'sellado' | 'contingencia';
  numeroControl: string;
  codigoGeneracion: string;
  sello: string | null;
  sincronizada: boolean;
}

const c = (usd: number) => Math.round(usd * 100);

type FilaVenta = {
  id: string; boleto: string; placa: string; tipo: TipoVehiculo; entrada: string; salida: string; boleto_perdido: number;
  total_c: number; gravada_c: number; iva_c: number; lineas: string; turno_id: string; cajero: string;
  dte_estado: 'sellado' | 'contingencia'; numero_control: string; codigo_generacion: string; sello: string | null; sincronizada: number;
};

const aVenta = (f: FilaVenta): VentaLocal => ({
  id: f.id, boleto: f.boleto, placa: f.placa, tipo: f.tipo, entrada: f.entrada, salida: f.salida,
  boletoPerdido: Boolean(f.boleto_perdido), totalC: f.total_c, gravadaC: f.gravada_c, ivaC: f.iva_c,
  lineas: JSON.parse(f.lineas) as LineaCobro[], turnoId: f.turno_id, cajero: f.cajero, dteEstado: f.dte_estado,
  numeroControl: f.numero_control, codigoGeneracion: f.codigo_generacion, sello: f.sello, sincronizada: Boolean(f.sincronizada),
});

const paraCentral = (v: VentaLocal): VentaParaCentral => ({
  id: v.id, boleto: v.boleto, placa: v.placa, tipo: v.tipo, entrada: v.entrada, salida: v.salida,
  boletoPerdido: v.boletoPerdido, total: v.totalC / 100, formaPago: 'efectivo', cajero: v.cajero,
  dte: { numeroControl: v.numeroControl, codigoGeneracion: v.codigoGeneracion, sello: v.sello, estado: v.dteEstado },
});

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

  private get emisor(): DatosEmisor {
    return { nombreParqueo: this.o.parqueo.nombre, direccion: this.o.parqueo.direccion };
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
      const cat = (await this.o.central.catalogos()) as { tarifas?: TablaTarifas };
      if (!cat.tarifas) return false;
      this.db
        .prepare("INSERT INTO config (clave, valor) VALUES ('tarifas', ?) ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor")
        .run(JSON.stringify(cat.tarifas));
      return true;
    } catch {
      return false;
    }
  }

  // ---------- turnos ----------

  turnoAbierto(): Turno | null {
    const r = this.db.prepare('SELECT id, cajero, fondo_c, abierto_en, cerrado_en FROM turnos WHERE cerrado_en IS NULL').get() as
      | { id: string; cajero: string; fondo_c: number; abierto_en: string; cerrado_en: string | null }
      | undefined;
    return r ? { id: r.id, cajero: r.cajero, fondoC: r.fondo_c, abiertoEn: r.abierto_en, cerradoEn: r.cerrado_en } : null;
  }

  private exigirTurno(): Turno {
    const t = this.turnoAbierto();
    if (!t) throw new ErrorCaja('SIN_TURNO', 'La caja no está abierta. Haga la apertura de caja.');
    return t;
  }

  abrirTurno(cajero: string, fondo: number): Turno {
    if (!cajero.trim()) throw new ErrorCaja('DATOS', 'Indique el cajero.');
    if (!(fondo >= 0)) throw new ErrorCaja('DATOS', 'El fondo de caja no es válido.');
    if (this.turnoAbierto()) throw new ErrorCaja('TURNO_ABIERTO', 'Ya hay un turno abierto en esta caja.');
    const t: Turno = { id: randomUUID(), cajero: cajero.trim(), fondoC: c(fondo), abiertoEn: this.ahora(), cerradoEn: null };
    this.db.prepare('INSERT INTO turnos (id, cajero, fondo_c, abierto_en) VALUES (?, ?, ?, ?)').run(t.id, t.cajero, t.fondoC, t.abiertoEn);
    this.bitacora(t.cajero, `Apertura de caja con fondo $${(t.fondoC / 100).toFixed(2)}`);
    return t;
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

  emitirBoleto(datos: { placa: string; tipo?: TipoVehiculo }): { boleto: Boleto; lectura: LecturaPlaca; qr: string; tiquete: Tiquete } {
    const turno = this.exigirTurno();
    const lectura = leerPlaca(datos.placa);
    if (!lectura.texto) throw new ErrorCaja('DATOS', 'Ingrese la placa.');
    const tipo = datos.tipo ?? (lectura.accion === 'ninguna' ? lectura.definicion?.tipoSugerido ?? undefined : undefined);
    if (!tipo) {
      throw new ErrorCaja('TIPO_REQUERIDO', 'Seleccione el tipo de vehículo para esta placa.', lectura);
    }
    const dentro = this.db.prepare("SELECT numero FROM boletos WHERE placa = ? AND estado = 'dentro'").get(lectura.texto) as
      | { numero: string }
      | undefined;
    if (dentro) throw new ErrorCaja('YA_DENTRO', `La placa ${lectura.texto} ya tiene el boleto ${dentro.numero} sin cobrar.`);

    const boleto = transaccion(this.db, () => {
      const ahora = this.reloj();
      const anio = anioLocal(ahora);
      const n = siguienteCorrelativo(this.db, `boleto-${anio}`);
      const b: Boleto = { numero: `${anio}-${String(n).padStart(6, '0')}`, placa: lectura.texto, tipo, entrada: isoLocal(ahora), estado: 'dentro' };
      this.db.prepare('INSERT INTO boletos (numero, placa, tipo, entrada, turno_id) VALUES (?, ?, ?, ?, ?)').run(b.numero, b.placa, b.tipo, b.entrada, turno.id);
      return b;
    });
    const qr = `${boleto.numero}.${boleto.placa}.${this.firmar(boleto.numero, boleto.placa)}`;
    const tabla = this.tarifas();
    const tiquete = tiqueteBoleto(this.emisor, {
      ...boleto,
      qr,
      diurna: c(tabla.porTipo[tipo].diurna),
      nocturna: c(tabla.porTipo[tipo].nocturna),
      perdidoC: c(tabla.boletoPerdido),
      nocturnidadC: c(tabla.nocturnidad),
    });
    return { boleto, lectura, qr, tiquete };
  }

  // ---------- salida ----------

  vehiculosDentro(filtro = ''): Boleto[] {
    const f = `%${filtro.trim().toUpperCase()}%`;
    return this.db
      .prepare("SELECT numero, placa, tipo, entrada, estado FROM boletos WHERE estado = 'dentro' AND (numero LIKE ? OR placa LIKE ?) ORDER BY entrada DESC LIMIT 50")
      .all(f, f) as unknown as Boleto[];
  }

  private boleto(numero: string): Boleto {
    const b = this.db.prepare('SELECT numero, placa, tipo, entrada, estado FROM boletos WHERE numero = ?').get(numero) as Boleto | undefined;
    if (!b) throw new ErrorCaja('NO_ENCONTRADO', `No existe el boleto ${numero}.`);
    if (b.estado !== 'dentro') throw new ErrorCaja('YA_COBRADO', `El boleto ${numero} ya fue cobrado.`);
    return b;
  }

  cotizar(numero: string, opciones: { boletoPerdido?: boolean; salida?: string } = {}): { boleto: Boleto; cobro: ResultadoCobro; salida: string } {
    const b = this.boleto(numero);
    const salida = opciones.salida ?? this.ahora();
    const cobro = calcularCobro({
      tipo: b.tipo,
      entrada: b.entrada,
      salida,
      boletoPerdido: opciones.boletoPerdido,
      horario: this.o.parqueo.horario,
      tabla: this.tarifas(),
    });
    return { boleto: b, cobro, salida };
  }

  /**
   * Cobra el boleto y emite el DTE. Si la central o Hacienda no responden, emite
   * en contingencia y deja el documento en cola para transmitirlo después.
   */
  async cobrar(numero: string, datos: { recibido: number; boletoPerdido?: boolean; salida?: string }): Promise<{ venta: VentaLocal; cambioC: number; tiquete: Tiquete }> {
    const turno = this.exigirTurno();
    const { boleto, cobro, salida } = this.cotizar(numero, datos);
    const totalC = c(cobro.total);
    const recibidoC = c(datos.recibido);
    if (recibidoC < totalC) throw new ErrorCaja('MONTO_INSUFICIENTE', `El efectivo recibido no cubre el total de $${cobro.total.toFixed(2)}.`);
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
      formaPago: 'efectivo',
      cajero: turno.cajero,
    };

    let dte: { estado: 'sellado' | 'contingencia'; numeroControl: string; codigoGeneracion: string; sello: string | null };
    try {
      const r = await this.o.central.emitirDte(base);
      dte = { estado: 'sellado', ...r };
      this.hacienda = { enLinea: true, momento: this.ahora() };
    } catch (e) {
      if (!(e instanceof SinConexion)) throw e;
      this.hacienda = { enLinea: false, momento: this.ahora() };
      // PENDIENTE: acordar con el motor DTE el rango de correlativos reservado para contingencia.
      const n = siguienteCorrelativo(this.db, 'dte-contingencia');
      dte = {
        estado: 'contingencia',
        numeroControl: `DTE-01-${this.o.parqueo.establecimiento}${this.o.parqueo.puntoVenta}-9${String(n).padStart(14, '0')}`,
        codigoGeneracion: randomUUID().toUpperCase(),
        sello: null,
      };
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
    };

    transaccion(this.db, () => {
      this.db
        .prepare(
          `INSERT INTO ventas (id, boleto, placa, tipo, entrada, salida, boleto_perdido, total_c, gravada_c, iva_c, lineas, turno_id, cajero,
             dte_estado, numero_control, codigo_generacion, sello, sincronizada, creada_en)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          venta.id, venta.boleto, venta.placa, venta.tipo, venta.entrada, venta.salida, venta.boletoPerdido ? 1 : 0,
          venta.totalC, venta.gravadaC, venta.ivaC, JSON.stringify(venta.lineas), venta.turnoId, venta.cajero,
          venta.dteEstado, venta.numeroControl, venta.codigoGeneracion, venta.sello, venta.sincronizada ? 1 : 0, this.ahora(),
        );
      this.db.prepare("UPDATE boletos SET estado = 'cobrado' WHERE numero = ?").run(boleto.numero);
    });
    if (venta.boletoPerdido) this.bitacora(turno.cajero, `Recargo por boleto perdido en ${boleto.numero}`);
    if (venta.dteEstado === 'contingencia') this.bitacora(turno.cajero, `DTE en contingencia ${venta.numeroControl}`);

    const tiquete = tiqueteFactura(this.emisor, {
      ...venta,
      contingencia: venta.dteEstado === 'contingencia',
      recibidoC,
      urlConsulta: `${this.o.urlConsultaDte ?? 'https://admin.factura.gob.sv/consultaPublica'}?codGen=${venta.codigoGeneracion}`,
    });
    return { venta, cambioC: recibidoC - totalC, tiquete };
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
  async sincronizarTurnos(): Promise<number> {
    const filas = this.db.prepare('SELECT id FROM turnos WHERE cerrado_en IS NOT NULL AND sincronizado = 0 ORDER BY cerrado_en LIMIT 100').all() as { id: string }[];
    if (!filas.length) return 0;
    const turnos: TurnoParaCentral[] = filas.map(({ id }) => {
      const c = this.corte(id);
      const t = this.db.prepare('SELECT autorizado_por FROM turnos WHERE id = ?').get(id) as { autorizado_por: string | null };
      return {
        id,
        cajero: c.cajero,
        abiertoEn: c.abiertoEn,
        cerradoEn: c.cerradoEn!,
        fondo: c.fondoC / 100,
        documentos: c.documentos,
        totalVentas: c.totalC / 100,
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
    const pendientes = (this.db.prepare("SELECT * FROM ventas WHERE sincronizada = 0 AND dte_estado = 'sellado' ORDER BY creada_en LIMIT 500").all() as FilaVenta[]).map(aVenta);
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
    const ventas = (this.db.prepare('SELECT * FROM ventas WHERE turno_id = ?').all(t.id as string) as FilaVenta[]).map(aVenta);
    const tipos: TipoVehiculo[] = ['moto', 'liviano', 'camion_pequeno', 'camion_grande'];
    const totalC = ventas.reduce((a, v) => a + v.totalC, 0);
    const { gravada, iva } = desglosarIva(totalC / 100);
    const fondoC = t.fondo_c as number;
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
      contingenciaPendiente: ventas.filter((v) => v.dteEstado === 'contingencia').length,
      fondoC,
      esperadoC: fondoC + totalC,
      declaradoC: (t.declarado_c as number | null) ?? null,
      diferenciaC: (t.diferencia_c as number | null) ?? null,
    };
  }

  /**
   * Cierra el turno. Con DTE en cola de contingencia solo cierra con autorización
   * de un administrador; la cola pasa al siguiente turno.
   */
  cerrarTurno(datos: { declarado: number; autorizadoPor?: string }): { corte: Corte; tiquete: Tiquete } {
    const turno = this.exigirTurno();
    const cola = this.colaContingencia().length;
    if (cola > 0 && !datos.autorizadoPor?.trim()) {
      throw new ErrorCaja('COLA_PENDIENTE', `Hay ${cola} DTE en contingencia sin transmitir. Transmítalos o pida autorización del administrador.`, { cola });
    }
    const previo = this.corte(turno.id);
    const declaradoC = c(datos.declarado);
    this.db
      .prepare('UPDATE turnos SET cerrado_en = ?, declarado_c = ?, diferencia_c = ?, autorizado_por = ? WHERE id = ?')
      .run(this.ahora(), declaradoC, declaradoC - previo.esperadoC, datos.autorizadoPor ?? null, turno.id);
    if (datos.autorizadoPor) this.bitacora(datos.autorizadoPor, `Autorizó cierre con ${cola} DTE en cola`);
    this.bitacora(turno.cajero, `Cierre de caja, diferencia $${((declaradoC - previo.esperadoC) / 100).toFixed(2)}`);
    const corte = this.corte(turno.id);
    return { corte, tiquete: tiqueteCorte(this.emisor, corte) };
  }

  estado() {
    const pend = this.db.prepare("SELECT COUNT(*) AS n FROM ventas WHERE sincronizada = 0").get() as { n: number };
    return {
      cajaId: this.o.cajaId,
      parqueo: this.o.parqueo,
      turno: this.turnoAbierto(),
      vehiculosDentro: (this.db.prepare("SELECT COUNT(*) AS n FROM boletos WHERE estado = 'dentro'").get() as { n: number }).n,
      colaContingencia: this.colaContingencia().length,
      pendientesSincronizar: pend.n,
      hacienda: this.hacienda,
      ventasTurno: (() => {
        const t = this.turnoAbierto();
        if (!t) return { documentos: 0, totalC: 0 };
        const r = this.db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(total_c), 0) AS t FROM ventas WHERE turno_id = ?').get(t.id) as { n: number; t: number };
        return { documentos: r.n, totalC: r.t };
      })(),
      tarifas: this.tarifas(),
    };
  }
}

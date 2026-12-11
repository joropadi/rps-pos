/** Cliente de la API central. La caja sigue operando cuando esta no responde. */

export interface VentaParaCentral {
  id: string;
  boleto: string;
  placa: string;
  tipo: string;
  entrada: string;
  salida: string;
  boletoPerdido: boolean;
  total: number;
  formaPago: FormaPago;
  /** Solo pagos con tarjeta: datos del voucher del terminal. */
  tarjeta?: DatosTarjeta;
  /** Pago mixto: parte cobrada con tarjeta. */
  montoTarjeta?: number;
  subtotal?: number;
  descuento?: { tipo: 'convenio' | 'cortesia' | 'abonado'; convenioId?: string; nombre: string; monto: number; motivo?: string; autorizadoPor?: string };
  tipoDte?: '01' | '03';
  clienteId?: string;
  /** Cobro en cero (cortesía o abonado): no lleva DTE. */
  sinDte?: boolean;
  cajero: string;
  dte?: { numeroControl: string; codigoGeneracion: string; sello: string | null; estado: 'sellado' | 'contingencia' };
}

export interface DteEmitido {
  numeroControl: string;
  codigoGeneracion: string;
  sello: string;
}

export interface ContingenciaTransmitida {
  ventaId: string;
  sello: string;
}

/** La central o Hacienda no respondieron: la caja emite en contingencia. */
export class SinConexion extends Error {}

export type FormaPago = 'efectivo' | 'tarjeta_credito' | 'tarjeta_debito' | 'mixto';

/** Datos del voucher del terminal de tarjetas. Nunca el número completo de la tarjeta. */
export interface DatosTarjeta {
  marca: 'Visa' | 'Mastercard' | 'American Express' | 'Otra';
  ultimos4: string;
  autorizacion: string;
}

export interface TurnoParaCentral {
  id: string;
  cajero: string;
  abiertoEn: string;
  cerradoEn: string;
  fondo: number;
  documentos: number;
  totalVentas: number;
  /** Desglose por forma de pago; el efectivo esperado solo cuenta el efectivo. */
  totalEfectivo?: number;
  totalTarjeta?: number;
  retiros?: number;
  ingresos?: number;
  egresos?: number;
  devoluciones?: number;
  fondoQueda?: number | null;
  arqueo?: Record<string, number> | null;
  justificacion?: string | null;
  cerradoPor?: string | null;
  declarado: number;
  diferencia: number;
  contingenciaTraspasada: number;
  autorizadoPor: string | null;
}

export interface EstadoParaCentral {
  turno: { cajero: string; abiertoEn: string; documentos: number; total: number } | null;
  colaContingencia: number;
  vehiculosDentro: number;
  placasDentro: string[];
  contingenciaDesde?: string | null;
}

export interface EventoControl {
  id: string;
  tipo: string;
  momento: string;
  usuario: string;
  autorizadoPor: string | null;
  monto: number | null;
  detalle: Record<string, unknown>;
}

export interface ComandoCaja {
  id: string;
  tipo: string;
  creadoPor: string;
}

/** La central rechazó la solicitud con un motivo que se muestra al cajero. */
export class RechazoCentral extends Error {}

export interface ClienteCentral {
  sincronizarTurnos(turnos: TurnoParaCentral[]): Promise<unknown>;
  /** Opcionales para que versiones anteriores de la central sigan funcionando. */
  enviarEstado?(estado: EstadoParaCentral): Promise<{ comandos?: ComandoCaja[] } | unknown>;
  sincronizarEventos?(eventos: EventoControl[]): Promise<unknown>;
  anularDte?(datos: { ventaId: string; motivo: string; autorizadoPor: string; devolucion: boolean }): Promise<{ ok: boolean; sello?: string | null }>;
  cambiarClave?(datos: { usuario: string; actual: string; nueva: string }): Promise<unknown>;
  comandoEjecutado?(id: string): Promise<unknown>;
  sincronizarBitacora?(entradas: { id: string; momento: string; usuario: string; accion: string }[]): Promise<unknown>;
  sincronizarCamaras?(lecturas: { id: string; camara: string; placa: string; momento: string }[]): Promise<unknown>;
  emitirDte(venta: VentaParaCentral): Promise<DteEmitido>;
  sincronizar(ventas: VentaParaCentral[]): Promise<{ nuevas: number; duplicadas: number }>;
  transmitirContingencia(ventas: VentaParaCentral[]): Promise<ContingenciaTransmitida[]>;
  catalogos(): Promise<unknown>;
}

export class ClienteCentralHttp implements ClienteCentral {
  constructor(
    private readonly url: string,
    private readonly cajaId: string,
    private readonly clave: string,
    private readonly timeoutMs = 6000,
  ) {}

  private async llamar<T>(metodo: 'GET' | 'POST', ruta: string, cuerpo?: unknown): Promise<T> {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const r = await fetch(`${this.url.replace(/\/$/, '')}/api/v1${ruta}`, {
        method: metodo,
        headers: { 'content-type': 'application/json', 'x-caja-id': this.cajaId, 'x-caja-key': this.clave },
        body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
        signal: ctrl.signal,
      });
      if (r.status === 503 || r.status >= 500) throw new SinConexion(`Central respondió ${r.status}`);
      if (!r.ok) {
        const texto = await r.text();
        let mensaje = `La central rechazó la solicitud (${r.status}).`;
        try {
          const j = JSON.parse(texto) as { mensaje?: string; message?: string | string[] };
          mensaje = j.mensaje ?? (typeof j.message === 'string' ? j.message : mensaje);
        } catch {
          // respuesta sin JSON
        }
        throw new RechazoCentral(mensaje);
      }
      return (await r.json()) as T;
    } catch (e) {
      if (e instanceof SinConexion || e instanceof RechazoCentral) throw e;
      throw new SinConexion(e instanceof Error ? e.message : 'Sin conexión con la central');
    } finally {
      clearTimeout(t);
    }
  }

  emitirDte(venta: VentaParaCentral) {
    return this.llamar<DteEmitido>('POST', '/dte/consumidor-final', venta);
  }

  sincronizarTurnos(turnos: TurnoParaCentral[]) {
    return this.llamar<unknown>('POST', '/sync/turnos', { turnos });
  }

  sincronizar(ventas: VentaParaCentral[]) {
    return this.llamar<{ nuevas: number; duplicadas: number }>('POST', '/sync/ventas', { ventas });
  }

  async transmitirContingencia(ventas: VentaParaCentral[]) {
    const r = await this.llamar<{ transmitidas: ContingenciaTransmitida[] }>('POST', '/dte/contingencia', { ventas });
    return r.transmitidas;
  }

  catalogos() {
    return this.llamar<unknown>('GET', '/catalogos');
  }

  enviarEstado(estado: EstadoParaCentral) {
    return this.llamar<unknown>('POST', '/sync/estado', estado);
  }

  sincronizarBitacora(entradas: { id: string; momento: string; usuario: string; accion: string }[]) {
    return this.llamar<unknown>('POST', '/sync/bitacora', { entradas });
  }

  sincronizarCamaras(lecturas: { id: string; camara: string; placa: string; momento: string }[]) {
    return this.llamar<unknown>('POST', '/sync/camaras', { lecturas });
  }

  sincronizarEventos(eventos: EventoControl[]) {
    return this.llamar<unknown>('POST', '/sync/eventos', { eventos });
  }

  anularDte(datos: { ventaId: string; motivo: string; autorizadoPor: string; devolucion: boolean }) {
    return this.llamar<{ ok: boolean; sello?: string | null }>('POST', '/dte/anular', datos);
  }

  cambiarClave(datos: { usuario: string; actual: string; nueva: string }) {
    return this.llamar<unknown>('POST', '/sync/clave', datos);
  }

  comandoEjecutado(id: string) {
    return this.llamar<unknown>('POST', `/sync/comandos/${encodeURIComponent(id)}/ejecutado`, {});
  }
}

/** Envoltura para demos: permite simular que Hacienda o la central no responden. */
export class CentralSimulable implements ClienteCentral {
  caida = false;

  constructor(private readonly real: ClienteCentral) {}

  private revisar() {
    if (this.caida) throw new SinConexion('Simulación: Hacienda sin respuesta');
  }

  async emitirDte(v: VentaParaCentral) {
    this.revisar();
    return this.real.emitirDte(v);
  }

  async transmitirContingencia(vs: VentaParaCentral[]) {
    this.revisar();
    return this.real.transmitirContingencia(vs);
  }

  sincronizar(vs: VentaParaCentral[]) {
    return this.real.sincronizar(vs);
  }

  sincronizarTurnos(ts: TurnoParaCentral[]) {
    return this.real.sincronizarTurnos(ts);
  }

  catalogos() {
    return this.real.catalogos();
  }

  enviarEstado(e: EstadoParaCentral) {
    return this.real.enviarEstado?.(e) ?? Promise.resolve();
  }

  sincronizarBitacora(e: { id: string; momento: string; usuario: string; accion: string }[]) {
    return this.real.sincronizarBitacora?.(e) ?? Promise.resolve();
  }

  sincronizarCamaras(l: { id: string; camara: string; placa: string; momento: string }[]) {
    return this.real.sincronizarCamaras?.(l) ?? Promise.resolve();
  }

  sincronizarEventos(e: EventoControl[]) {
    return this.real.sincronizarEventos?.(e) ?? Promise.resolve();
  }

  async anularDte(d: { ventaId: string; motivo: string; autorizadoPor: string; devolucion: boolean }) {
    this.revisar();
    if (!this.real.anularDte) throw new SinConexion('La central no admite anulaciones');
    return this.real.anularDte(d);
  }

  cambiarClave(d: { usuario: string; actual: string; nueva: string }) {
    if (!this.real.cambiarClave) return Promise.reject(new SinConexion('Sin conexión'));
    return this.real.cambiarClave(d);
  }

  comandoEjecutado(id: string) {
    return this.real.comandoEjecutado?.(id) ?? Promise.resolve();
  }
}

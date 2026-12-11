import { randomBytes, randomUUID } from 'node:crypto';

export interface ItemDte {
  descripcion: string;
  cantidad: number;
  precioUnitario: number;
  total: number;
}

/** Tipos de DTE que emite RPS: factura (01), crédito fiscal (03), nota de crédito (05) y sujeto excluido (14). */
export type TipoDte = '01' | '03' | '05' | '14';

/** Receptor del documento; en la factura de caja a consumidor final no se identifica. */
export interface ReceptorDte {
  nombre: string;
  tipo: string;
  nit: string;
  nrc: string;
  correo: string;
  direccion: string;
}

/** Solicitud al motor DTE v2 del grupo. */
export interface SolicitudDte {
  tipoDte: TipoDte;
  emisor: { establecimiento: string; puntoVenta: string };
  fechaEmision: string;
  items: ItemDte[];
  total: number;
  gravada: number;
  iva: number;
  formaPago: string;
  /** Código de Hacienda: 01 efectivo, 02 tarjeta de débito, 03 tarjeta de crédito, 05 transferencia. */
  codigoFormaPago?: string;
  /** Referencia del pago con tarjeta (número de autorización del voucher). */
  referenciaPago?: string;
  /** Descuento total del documento (convenio). */
  descuento?: number;
  /** Pago mixto: detalle por forma de pago. */
  pagos?: { codigo: string; monto: number; referencia?: string }[];
  /** Venta de caja que origina la factura. */
  referencia?: { ventaId: string; boleto: string; placa: string };
  /** Documentos de oficina. */
  receptor?: ReceptorDte;
  /** Número de control del CCF que ajusta una nota de crédito. */
  documentoRelacionado?: string;
}

export interface RespuestaDte {
  numeroControl: string;
  codigoGeneracion: string;
  sello: string;
}

/** El motor o Hacienda no respondieron: la caja debe emitir en contingencia. */
export class MotorDteNoDisponible extends Error {}

/** DTE emitido por la caja sin conexión, con número de control y código ya asignados. */
export interface DteContingencia {
  numeroControl: string;
  codigoGeneracion: string;
  solicitud: SolicitudDte;
}

export abstract class MotorDte {
  abstract emitir(solicitud: SolicitudDte): Promise<RespuestaDte>;
  /** Transmite a Hacienda un lote de DTE emitidos en contingencia (evento + lote, máximo 100). */
  abstract transmitirContingencia(lote: DteContingencia[]): Promise<{ codigoGeneracion: string; sello: string }[]>;
  /** Invalida (anula) ante Hacienda un DTE ya sellado. */
  abstract invalidar(codigoGeneracion: string, motivo: string): Promise<{ sello: string }>;
}

/** Simulador para desarrollo y pruebas mientras no hay ambiente de pruebas del motor real. */
export class MotorDteSimulado extends MotorDte {
  /** Documentos invalidados (código de generación → motivo), para pruebas. */
  readonly invalidados = new Map<string, string>();

  async invalidar(codigoGeneracion: string, motivo: string): Promise<{ sello: string }> {
    if (this.fallar) throw new MotorDteNoDisponible('Simulador: Hacienda sin respuesta');
    this.invalidados.set(codigoGeneracion, motivo);
    return { sello: `${new Date().getFullYear()}${randomBytes(18).toString('hex').toUpperCase()}` };
  }

  /** Ponerlo en true simula que Hacienda no responde. */
  fallar = false;
  /** Solicitudes recibidas (las últimas 100), para pruebas. */
  readonly emitidos: SolicitudDte[] = [];
  private correlativos = new Map<string, number>();

  /** Continúa la numeración después de números de control ya usados (por ejemplo, datos de demo). */
  continuarDesde(numeros: string[]): void {
    for (const n of numeros) {
      const m = /^DTE-(\d{2})-([A-Z0-9]{8})-(\d{15})$/.exec(n);
      if (!m || m[3]!.startsWith('8') || m[3]!.startsWith('9')) continue;
      const clave = m[1]! + m[2]!;
      this.correlativos.set(clave, Math.max(this.correlativos.get(clave) ?? 0, Number(m[3])));
    }
  }

  async emitir(s: SolicitudDte): Promise<RespuestaDte> {
    if (this.fallar) throw new MotorDteNoDisponible('Simulador: Hacienda sin respuesta');
    this.emitidos.push(s);
    if (this.emitidos.length > 100) this.emitidos.shift();
    const clave = s.emisor.establecimiento + s.emisor.puntoVenta;
    const n = (this.correlativos.get(s.tipoDte + clave) ?? 0) + 1;
    this.correlativos.set(s.tipoDte + clave, n);
    return {
      numeroControl: `DTE-${s.tipoDte}-${clave}-${String(n).padStart(15, '0')}`,
      codigoGeneracion: randomUUID().toUpperCase(),
      sello: `${new Date().getFullYear()}${randomBytes(18).toString('hex').toUpperCase()}`,
    };
  }

  async transmitirContingencia(lote: DteContingencia[]) {
    if (this.fallar) throw new MotorDteNoDisponible('Simulador: Hacienda sin respuesta');
    return lote.map((d) => ({
      codigoGeneracion: d.codigoGeneracion,
      sello: `${new Date().getFullYear()}${randomBytes(18).toString('hex').toUpperCase()}`,
    }));
  }
}

/**
 * Cliente HTTP del motor DTE v2 del grupo.
 * PENDIENTE: ajustar ruta, formato y autenticación cuando TDW entregue la documentación del API.
 */
export class MotorDteHttp extends MotorDte {
  constructor(
    private readonly url: string,
    private readonly token: string | undefined,
    private readonly timeoutMs: number,
  ) {
    super();
  }

  async transmitirContingencia(lote: DteContingencia[]) {
    const r = await this.post<{ resultados: { codigoGeneracion: string; sello: string }[] }>('/dte/contingencia', { lote });
    return r.resultados ?? [];
  }

  // PENDIENTE: confirmar con TDW la ruta y el formato del evento de invalidación del motor DTE.
  async invalidar(codigoGeneracion: string, motivo: string): Promise<{ sello: string }> {
    const body = await this.post<{ sello?: string }>('/dte/invalidar', { codigoGeneracion, motivo });
    if (!body.sello) throw new MotorDteNoDisponible('Respuesta del motor DTE incompleta');
    return { sello: body.sello };
  }

  async emitir(s: SolicitudDte): Promise<RespuestaDte> {
    const body = await this.post<Partial<RespuestaDte>>('/dte/emitir', s);
    if (!body.numeroControl || !body.codigoGeneracion || !body.sello) {
      throw new MotorDteNoDisponible('Respuesta del motor DTE incompleta');
    }
    return body as RespuestaDte;
  }

  private async post<T>(ruta: string, cuerpo: unknown): Promise<T> {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const r = await fetch(`${this.url.replace(/\/$/, '')}${ruta}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(this.token ? { authorization: `Bearer ${this.token}` } : {}) },
        body: JSON.stringify(cuerpo),
        signal: ctrl.signal,
      });
      if (!r.ok) throw new MotorDteNoDisponible(`Motor DTE respondió ${r.status}`);
      return (await r.json()) as T;
    } catch (e) {
      if (e instanceof MotorDteNoDisponible) throw e;
      throw new MotorDteNoDisponible(e instanceof Error ? e.message : 'Error de conexión con el motor DTE');
    } finally {
      clearTimeout(t);
    }
  }
}

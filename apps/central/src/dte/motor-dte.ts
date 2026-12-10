import { randomBytes, randomUUID } from 'node:crypto';

export interface ItemDte {
  descripcion: string;
  cantidad: number;
  precioUnitario: number;
  total: number;
}

/** Solicitud al motor DTE v2 del grupo. Factura de consumidor final simplificada (tipo 01). */
export interface SolicitudDte {
  tipoDte: '01';
  emisor: { establecimiento: string; puntoVenta: string };
  fechaEmision: string;
  items: ItemDte[];
  total: number;
  gravada: number;
  iva: number;
  formaPago: string;
  referencia: { ventaId: string; boleto: string; placa: string };
}

export interface RespuestaDte {
  numeroControl: string;
  codigoGeneracion: string;
  sello: string;
}

/** El motor o Hacienda no respondieron: la caja debe emitir en contingencia. */
export class MotorDteNoDisponible extends Error {}

export abstract class MotorDte {
  abstract emitir(solicitud: SolicitudDte): Promise<RespuestaDte>;
}

/** Simulador para desarrollo y pruebas mientras no hay ambiente de pruebas del motor real. */
export class MotorDteSimulado extends MotorDte {
  /** Ponerlo en true simula que Hacienda no responde. */
  fallar = false;
  private correlativos = new Map<string, number>();

  async emitir(s: SolicitudDte): Promise<RespuestaDte> {
    if (this.fallar) throw new MotorDteNoDisponible('Simulador: Hacienda sin respuesta');
    const clave = s.emisor.establecimiento + s.emisor.puntoVenta;
    const n = (this.correlativos.get(clave) ?? 0) + 1;
    this.correlativos.set(clave, n);
    return {
      numeroControl: `DTE-${s.tipoDte}-${clave}-${String(n).padStart(15, '0')}`,
      codigoGeneracion: randomUUID().toUpperCase(),
      sello: `${new Date().getFullYear()}${randomBytes(18).toString('hex').toUpperCase()}`,
    };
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

  async emitir(s: SolicitudDte): Promise<RespuestaDte> {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const r = await fetch(`${this.url.replace(/\/$/, '')}/dte/emitir`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(this.token ? { authorization: `Bearer ${this.token}` } : {}) },
        body: JSON.stringify(s),
        signal: ctrl.signal,
      });
      if (!r.ok) throw new MotorDteNoDisponible(`Motor DTE respondió ${r.status}`);
      const body = (await r.json()) as Partial<RespuestaDte>;
      if (!body.numeroControl || !body.codigoGeneracion || !body.sello) {
        throw new MotorDteNoDisponible('Respuesta del motor DTE incompleta');
      }
      return body as RespuestaDte;
    } catch (e) {
      if (e instanceof MotorDteNoDisponible) throw e;
      throw new MotorDteNoDisponible(e instanceof Error ? e.message : 'Error de conexión con el motor DTE');
    } finally {
      clearTimeout(t);
    }
  }
}

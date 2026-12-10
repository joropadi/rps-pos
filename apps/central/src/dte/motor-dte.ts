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

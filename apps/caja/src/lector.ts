import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { createConnection } from 'node:net';
import { appendFileSync, existsSync } from 'node:fs';

/** Configuración de una cámara de placas, como llega de la central en los catálogos. */
export interface CamaraCaja {
  id: string;
  carril: 'entrada' | 'salida';
  nombre: string;
  fuente: 'navegador' | 'usb' | 'ip';
  dispositivo: number | null;
  url: string | null;
  usuario: string | null;
  votos: number;
  confianza: number;
}

export interface OpcionesLector {
  /** Ruta a scripts/iniciar-camara.mjs. Sin ella, la caja no puede iniciar el lector. */
  script?: string;
  /** Puerto del lector de entrada; el de salida usa el siguiente. */
  puertoBase: number;
  /** Dirección de esta caja, a donde el lector envía las placas. */
  urlCaja: string;
  tokenCamara: string;
  /** Contraseña de las cámaras IP (solo en esta computadora; nunca viaja a la central). */
  claveCamara?: string;
  /** Archivo donde se guarda la salida del lector. */
  log?: string;
  /** Puerto del lector de QR del boleto con el celular (HTTPS en la red local). */
  puertoQr?: number;
}

export const puertoDe = (base: number, carril: CamaraCaja['carril']) => (carril === 'salida' ? base + 1 : base);

/** Fuente para el lector: navegador, el número de la cámara USB o la dirección RTSP con el usuario y la contraseña locales. */
export function fuenteDe(c: CamaraCaja, clave?: string): string {
  if (c.fuente === 'usb') return String(c.dispositivo ?? 0);
  if (c.fuente === 'ip' && c.url) {
    if (!c.usuario) return c.url;
    const cred = encodeURIComponent(c.usuario) + (clave ? `:${encodeURIComponent(clave)}` : '');
    return c.url.replace(/^([a-z]+:\/\/)/i, `$1${cred}@`);
  }
  return 'navegador';
}

/** Inicia y detiene el lector de placas (apps/lpr) de cada carril configurado en esta caja. */
export class Lector {
  private procesos = new Map<string, ChildProcess>();

  constructor(private readonly o: OpcionesLector) {
    // Al cerrar la caja se cierra también su lector.
    process.once('exit', () => this.detener());
    for (const senal of ['SIGINT', 'SIGTERM'] as const)
      process.once(senal, () => {
        this.detener();
        process.exit(0);
      });
  }

  get disponible(): boolean {
    return Boolean(this.o.script && existsSync(this.o.script));
  }

  iniciando(carril: string): boolean {
    const p = this.procesos.get(carril);
    return Boolean(p && p.exitCode === null && !p.killed);
  }

  /** Inicia el lector de cada cámara (por omisión, la de entrada con la cámara de la computadora). */
  iniciar(camaras: CamaraCaja[]): { carril: string; puerto: number; fuente: string }[] {
    if (!this.disponible) throw new Error('Esta caja no tiene configurado el lector de placas (LPR_LANZADOR).');
    const lista: CamaraCaja[] = camaras.length
      ? camaras
      : [{ id: 'local', carril: 'entrada', nombre: 'Entrada', fuente: 'navegador', dispositivo: null, url: null, usuario: null, votos: 3, confianza: 0.6 }];
    const res = [];
    for (const c of lista) {
      const puerto = puertoDe(this.o.puertoBase, c.carril);
      const fuente = fuenteDe(c, this.o.claveCamara);
      res.push({ carril: c.carril, puerto, fuente: c.fuente });
      if (this.iniciando(c.carril)) continue;
      const hijo = spawn(process.execPath, [this.o.script!, '--sin-abrir', '--votos', String(c.votos), '--confianza', String(c.confianza)], {
        env: { ...process.env, LPR_PUERTO: String(puerto), LPR_CAMARA: c.carril, LPR_FUENTE: fuente, CAJA_URL: this.o.urlCaja, TOKEN_CAMARA: this.o.tokenCamara },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      const escribir = (d: Buffer) => {
        if (this.o.log) appendFileSync(this.o.log, d);
      };
      hijo.stdout?.on('data', escribir);
      hijo.stderr?.on('data', escribir);
      hijo.on('exit', () => this.procesos.delete(c.carril));
      hijo.on('error', () => this.procesos.delete(c.carril));
      this.procesos.set(c.carril, hijo);
    }
    return res;
  }

  get puertoQr(): number {
    return this.o.puertoQr ?? this.o.puertoBase + 4;
  }

  /** Lector del QR del boleto desde el celular: página HTTPS en la red local que envía cada QR leído a esta caja. */
  iniciarQr(): { puerto: number } {
    if (!this.disponible) throw new Error('Esta caja no tiene configurado el lector (LPR_LANZADOR).');
    const puerto = this.puertoQr;
    if (this.iniciando('qr')) return { puerto };
    const hijo = spawn(process.execPath, [this.o.script!, '--sin-abrir', '--qr', '--celular'], {
      env: { ...process.env, LPR_PUERTO: String(puerto), CAJA_URL: this.o.urlCaja, TOKEN_CAMARA: this.o.tokenCamara },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const escribir = (d: Buffer) => {
      if (this.o.log) appendFileSync(this.o.log, d);
    };
    hijo.stdout?.on('data', escribir);
    hijo.stderr?.on('data', escribir);
    hijo.on('exit', () => this.procesos.delete('qr'));
    hijo.on('error', () => this.procesos.delete('qr'));
    this.procesos.set('qr', hijo);
    return { puerto };
  }

  detener(): void {
    for (const p of this.procesos.values()) {
      try {
        // En Windows se cierra el árbol completo (el lanzador y su Python).
        if (process.platform === 'win32' && p.pid) execFileSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
        else p.kill('SIGINT');
      } catch {}
    }
    this.procesos.clear();
  }
}

/** ¿Hay un servicio escuchando en ese puerto de esta computadora? */
export function escucha(puerto: number): Promise<boolean> {
  return new Promise((ok) => {
    const s = createConnection({ host: '127.0.0.1', port: puerto }, () => {
      s.end();
      ok(true);
    });
    s.setTimeout(800, () => {
      s.destroy();
      ok(false);
    });
    s.on('error', () => ok(false));
  });
}

/** IP de esta computadora en la red local (la que usa el celular); no envía datos, solo elige la ruta. */
export function ipLocal(): Promise<string> {
  return new Promise((ok) => {
    const s = createSocket('udp4');
    s.on('error', () => {
      s.close();
      ok('127.0.0.1');
    });
    s.connect(1, '10.255.255.255', () => {
      const ip = s.address().address;
      s.close();
      ok(ip || '127.0.0.1');
    });
  });
}

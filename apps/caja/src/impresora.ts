import { appendFileSync, writeFileSync } from 'node:fs';
import { Socket } from 'node:net';
import type { Tiquete } from './tiquetes';

const ESC = 0x1b;
const GS = 0x1d;

/** Comandos ESC/POS para la Epson TM-T20 (impresión, QR, corte y apertura de gaveta). */
export function aEscPos(t: Tiquete, opciones: { abrirGaveta?: boolean } = {}): Buffer {
  const partes: Buffer[] = [Buffer.from([ESC, 0x40])]; // inicializar
  partes.push(Buffer.from([ESC, 0x74, 16])); // tabla de caracteres WPC1252
  partes.push(Buffer.from(t.texto.normalize('NFD').replace(/[̀-ͯ]/g, '') + '\n', 'latin1'));
  if (t.qr) {
    const datos = Buffer.from(t.qr, 'latin1');
    const largo = datos.length + 3;
    partes.push(
      Buffer.from([ESC, 0x61, 1]), // centrar
      Buffer.from([GS, 0x28, 0x6b, 4, 0, 0x31, 0x41, 0x32, 0x00]), // modelo 2
      Buffer.from([GS, 0x28, 0x6b, 3, 0, 0x31, 0x43, 6]), // tamaño del módulo
      Buffer.from([GS, 0x28, 0x6b, 3, 0, 0x31, 0x45, 0x31]), // corrección de errores M
      Buffer.from([GS, 0x28, 0x6b, largo & 0xff, largo >> 8, 0x31, 0x50, 0x30]),
      datos,
      Buffer.from([GS, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30]), // imprimir QR
      Buffer.from([ESC, 0x61, 0, 0x0a]),
    );
  }
  partes.push(Buffer.from([0x0a, 0x0a, 0x0a, GS, 0x56, 0x42, 0x00])); // avanzar y cortar
  if (opciones.abrirGaveta) partes.push(Buffer.from([ESC, 0x70, 0, 25, 250]));
  return Buffer.concat(partes);
}

export interface Impresora {
  imprimir(t: Tiquete, opciones?: { abrirGaveta?: boolean }): Promise<void>;
}

/** Impresora de red (puerto 9100) o compartida por un servidor de impresión. */
export class ImpresoraTcp implements Impresora {
  constructor(
    private readonly host: string,
    private readonly puerto = 9100,
  ) {}

  imprimir(t: Tiquete, opciones?: { abrirGaveta?: boolean }): Promise<void> {
    return new Promise((ok, falla) => {
      const s = new Socket();
      s.setTimeout(4000, () => s.destroy(new Error('La impresora no respondió')));
      s.once('error', falla);
      s.connect(this.puerto, this.host, () => s.end(aEscPos(t, opciones), () => ok()));
    });
  }
}

/** Para desarrollo: escribe el tiquete en un archivo de texto. */
export class ImpresoraArchivo implements Impresora {
  constructor(private readonly ruta: string) {}

  async imprimir(t: Tiquete): Promise<void> {
    appendFileSync(this.ruta, `${t.texto}\n${t.qr ? `[QR] ${t.qr}\n` : ''}${'='.repeat(48)}\n`);
  }
}

/**
 * Impresora conectada a la PC de la caja, en ESC/POS crudo:
 * - Windows: impresora compartida (`\\localhost\TM-T20`) o puerto COM del driver virtual de Epson (`\\.\COM3`).
 * - Linux: dispositivo USB (`/dev/usb/lp0`).
 */
export class ImpresoraDispositivo implements Impresora {
  constructor(private readonly ruta: string) {}

  async imprimir(t: Tiquete, opciones?: { abrirGaveta?: boolean }): Promise<void> {
    writeFileSync(this.ruta, aEscPos(t, opciones));
  }
}

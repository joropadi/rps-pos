import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fuenteDe, Lector, puertoDe, type CamaraCaja } from '../src/lector';

const cam = (x: Partial<CamaraCaja>): CamaraCaja => ({ id: 'c', carril: 'entrada', nombre: 'Entrada', fuente: 'navegador', dispositivo: null, url: null, usuario: null, votos: 3, confianza: 0.6, ...x });

describe('lector de placas desde la caja', () => {
  it('arma la fuente de cada cámara; la contraseña de la IP sale de esta computadora', () => {
    expect(fuenteDe(cam({}))).toBe('navegador');
    expect(fuenteDe(cam({ fuente: 'usb', dispositivo: 1 }))).toBe('1');
    expect(fuenteDe(cam({ fuente: 'ip', url: 'rtsp://192.168.1.50:554/s1' }))).toBe('rtsp://192.168.1.50:554/s1');
    expect(fuenteDe(cam({ fuente: 'ip', url: 'rtsp://192.168.1.50:554/s1', usuario: 'admin' }), 'p@ss:1')).toBe('rtsp://admin:p%40ss%3A1@192.168.1.50:554/s1');
    expect([puertoDe(8090, 'entrada'), puertoDe(8090, 'salida')]).toEqual([8090, 8091]);
  });

  it('inicia un lector por cámara con su carril, puerto y ajustes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lector-'));
    const script = join(dir, 'falso.mjs');
    // Lanzador falso: guarda sus argumentos y variables y termina.
    writeFileSync(script, `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(dir)} + '/' + process.env.LPR_CAMARA + '.json', JSON.stringify({ args: process.argv.slice(2), puerto: process.env.LPR_PUERTO, fuente: process.env.LPR_FUENTE, caja: process.env.CAJA_URL, token: process.env.TOKEN_CAMARA }));\n`);
    expect(new Lector({ puertoBase: 8090, urlCaja: 'x', tokenCamara: 't' }).disponible).toBe(false);
    const l = new Lector({ script, puertoBase: 8092, urlCaja: 'http://127.0.0.1:8081', tokenCamara: 'tok', claveCamara: 'secreta' });
    const r = l.iniciar([cam({ votos: 4, confianza: 0.7 }), cam({ carril: 'salida', fuente: 'ip', url: 'rtsp://10.0.0.9/s', usuario: 'u' })]);
    expect(r).toEqual([{ carril: 'entrada', puerto: 8092, fuente: 'navegador' }, { carril: 'salida', puerto: 8093, fuente: 'ip' }]);
    for (let i = 0; i < 50 && !(existsSync(join(dir, 'entrada.json')) && existsSync(join(dir, 'salida.json'))); i++) await new Promise((ok) => setTimeout(ok, 100));
    const e = JSON.parse(readFileSync(join(dir, 'entrada.json'), 'utf8'));
    expect(e).toEqual({ args: ['--sin-abrir', '--votos', '4', '--confianza', '0.7'], puerto: '8092', fuente: 'navegador', caja: 'http://127.0.0.1:8081', token: 'tok' });
    expect(JSON.parse(readFileSync(join(dir, 'salida.json'), 'utf8')).fuente).toBe('rtsp://u:secreta@10.0.0.9/s');
    // Sin cámaras configuradas: la de entrada con la cámara de la computadora.
    expect(l.iniciar([]).map((x) => x.carril)).toEqual(['entrada']);
    l.detener();
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { HORARIO_LA_OCTAVA } from '@rps/tarifas';
import { Caja } from '../src/caja';
import { SinConexion, type ClienteCentral } from '../src/central';
import { abrirDb, respaldar } from '../src/db';
import type { Impresora } from '../src/impresora';
import type { Tiquete } from '../src/tiquetes';
import { crearServidor } from '../src/servidor';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const centralCaida: ClienteCentral = {
  emitirDte: async () => {
    throw new SinConexion('sin red');
  },
  sincronizar: async () => {
    throw new SinConexion('sin red');
  },
  transmitirContingencia: async () => {
    throw new SinConexion('sin red');
  },
  catalogos: async () => {
    throw new SinConexion('sin red');
  },
  sincronizarTurnos: async () => {
    throw new SinConexion('sin red');
  },
};

describe('servidor local de caja', () => {
  let app: ReturnType<typeof crearServidor>;
  let impresos: { t: Tiquete; gaveta: boolean }[];
  let cierres: number;

  beforeEach(() => {
    impresos = [];
    cierres = 0;
    const impresora: Impresora = { imprimir: async (t, o) => void impresos.push({ t, gaveta: Boolean(o?.abrirGaveta) }) };
    const caja = new Caja(abrirDb(':memory:'), {
      cajaId: 'octava-1',
      parqueo: { id: 'octava', nombre: 'La Octava', establecimiento: 'S002', puntoVenta: 'P001', direccion: 'San Salvador', horario: HORARIO_LA_OCTAVA },
      secretoQr: 's',
      central: centralCaida,
    });
    app = crearServidor(caja, impresora, { pinAdmin: '4321', tokenCamara: 'tok', alCerrar: () => cierres++ });
  });

  it('sirve la pantalla de caja', async () => {
    const r = await request(app).get('/').expect(200);
    expect(r.text).toContain('Boleto de entrada');
  });

  it('recorre apertura, entrada, cobro en contingencia y cierre autorizado con PIN', async () => {
    await request(app).post('/api/turno/abrir').send({ cajero: 'Ana López', fondo: 25 }).expect(200);
    await request(app).post('/api/turno/abrir').send({ cajero: 'Otro', fondo: 25 }).expect(409);

    const b = await request(app).post('/api/boletos').send({ placa: 'P123456' }).expect(200);
    expect(b.body.impreso).toBe(true);
    const numero = b.body.boleto.numero;

    expect((await request(app).post('/api/qr').send({ qr: b.body.qr }).expect(200)).body.numero).toBe(numero);
    expect((await request(app).get('/api/dentro?q=123').expect(200)).body).toHaveLength(1);

    const cobro = await request(app).post(`/api/cobrar/${numero}`).send({ recibido: 5 }).expect(200);
    expect(cobro.body.venta.dteEstado).toBe('contingencia');
    expect(impresos.at(-1)?.gaveta).toBe(true);

    const sinPin = await request(app).post('/api/turno/cerrar').send({ declarado: 26 }).expect(409);
    expect(sinPin.body.codigo).toBe('COLA_PENDIENTE');
    await request(app).post('/api/turno/cerrar').send({ declarado: 26, pinAdmin: '0000' }).expect(400);
    const cierre = await request(app).post('/api/turno/cerrar').send({ declarado: 26, pinAdmin: '4321' }).expect(200);
    expect(cierre.body.corte.contingenciaPendiente).toBe(1);
    expect(cierres).toBe(1);
  });

  it('pide el tipo de vehículo para placas que no lo definen', async () => {
    await request(app).post('/api/turno/abrir').send({ cajero: 'Ana', fondo: 0 });
    const r = await request(app).post('/api/boletos').send({ placa: 'C12345' }).expect(400);
    expect(r.body.codigo).toBe('TIPO_REQUERIDO');
    await request(app).post('/api/boletos').send({ placa: 'C12345', tipo: 'camion_pequeno' }).expect(200);
  });

  it('recibe eventos de la cámara solo con token', async () => {
    await request(app).post('/api/camara/evento').send({ camara: 'salida', placa: 'p1' }).expect(401);
    await request(app).post('/api/camara/evento').set('x-camara-token', 'tok').send({ camara: 'salida', placa: 'p1' }).expect(200);
    const r = await request(app).get('/api/camara/salida').expect(200);
    expect(r.body.placa).toBe('P1');
  });

  it('respalda la base local y conserva solo los últimos días', () => {
    const db = abrirDb(':memory:');
    const dir = mkdtempSync(join(tmpdir(), 'rps-'));
    respaldar(db, dir, 90, new Date('2026-01-01T00:00:00Z'));
    const ruta = respaldar(db, dir, 90, new Date());
    expect(readdirSync(dir)).toContain(ruta.split('/').at(-1));
  });
});

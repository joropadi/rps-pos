import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { newDb } from 'pg-mem';
import type { Pool } from 'pg';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { leerConfig } from '../src/config';
import { migrar } from '../src/db/db';
import { MotorDteSimulado } from '../src/dte/motor-dte';

const CAJA_OCTAVA = { 'x-caja-id': 'octava-1', 'x-caja-key': 'clave-octava' };
const CAJA_CRUZ = { 'x-caja-id': 'cruzroja-1', 'x-caja-key': 'clave-cruz' };
const ADMIN = { 'x-admin-key': 'clave-admin' };

const venta = (extra: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  boleto: '2026-100',
  placa: 'p123456',
  tipo: 'liviano',
  entrada: '2026-12-10T18:30:00-06:00',
  salida: '2026-12-10T20:10:00-06:00',
  boletoPerdido: false,
  total: 3,
  cajero: 'Ana López',
  ...extra,
});

describe('API central', () => {
  let app: INestApplication;
  let motor: MotorDteSimulado;

  beforeEach(async () => {
    const db = newDb();
    const { Pool: PoolMem } = db.adapters.createPg();
    const pool = new PoolMem() as unknown as Pool;
    await migrar(pool);
    motor = new MotorDteSimulado();
    const config = leerConfig({
      ADMIN_API_KEY: 'clave-admin',
      CAJAS: 'octava-1:octava:clave-octava;cruzroja-1:cruzroja:clave-cruz',
    });
    const mod = await Test.createTestingModule({ imports: [AppModule.con(config, pool, motor)] }).compile();
    app = mod.createNestApplication({ logger: false });
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterEach(() => app.close());

  it('responde salud', async () => {
    await request(app.getHttpServer()).get('/api/v1/salud').expect(200, { estado: 'ok', baseDeDatos: 'ok' });
  });

  describe('sincronización de ventas', () => {
    it('rechaza una caja sin credenciales o con clave incorrecta', async () => {
      await request(app.getHttpServer()).post('/api/v1/sync/ventas').send({ ventas: [venta()] }).expect(401);
      await request(app.getHttpServer())
        .post('/api/v1/sync/ventas')
        .set({ 'x-caja-id': 'octava-1', 'x-caja-key': 'otra' })
        .send({ ventas: [venta()] })
        .expect(401);
    });

    it('guarda ventas nuevas y no duplica al reenviar el mismo lote', async () => {
      const lote = { ventas: [venta(), venta({ boleto: '2026-101' })] };
      const r1 = await request(app.getHttpServer()).post('/api/v1/sync/ventas').set(CAJA_OCTAVA).send(lote).expect(200);
      expect(r1.body).toEqual({ recibidas: 2, nuevas: 2, duplicadas: 0, observadas: [] });
      const r2 = await request(app.getHttpServer()).post('/api/v1/sync/ventas').set(CAJA_OCTAVA).send(lote).expect(200);
      expect(r2.body).toMatchObject({ nuevas: 0, duplicadas: 2 });
    });

    it('marca como observada una venta cuyo total no coincide con el motor de tarifas', async () => {
      const v = venta({ total: 2 });
      const r = await request(app.getHttpServer()).post('/api/v1/sync/ventas').set(CAJA_OCTAVA).send({ ventas: [v] }).expect(200);
      expect(r.body.observadas).toEqual([{ id: v.id, total: 2, totalCalculado: 3 }]);
    });

    it('rechaza datos inválidos con el detalle de cada campo', async () => {
      const r = await request(app.getHttpServer())
        .post('/api/v1/sync/ventas')
        .set(CAJA_OCTAVA)
        .send({ ventas: [venta({ id: 'no-es-uuid', tipo: 'avion', entrada: '2026-12-10 18:30' })] })
        .expect(400);
      const campos = r.body.errores.map((e: { campo: string }) => e.campo);
      expect(campos).toEqual(expect.arrayContaining(['ventas.0.id', 'ventas.0.tipo', 'ventas.0.entrada']));
    });
  });

  describe('DTE en tiempo real', () => {
    it('emite la factura y la marca como sellada', async () => {
      const v = venta();
      const r = await request(app.getHttpServer()).post('/api/v1/dte/consumidor-final').set(CAJA_OCTAVA).send(v).expect(200);
      expect(r.body.ventaId).toBe(v.id);
      expect(r.body.numeroControl).toMatch(/^DTE-01-S002P001-\d{15}$/);
      expect(r.body.sello).toMatch(/^2026[0-9A-F]{36}$/);
    });

    it('devuelve 503 con contingencia cuando Hacienda no responde y conserva la venta', async () => {
      motor.fallar = true;
      const v = venta();
      const r = await request(app.getHttpServer()).post('/api/v1/dte/consumidor-final').set(CAJA_OCTAVA).send(v).expect(503);
      expect(r.body).toMatchObject({ contingencia: true, ventaId: v.id });
      const sync = await request(app.getHttpServer()).post('/api/v1/sync/ventas').set(CAJA_OCTAVA).send({ ventas: [v] }).expect(200);
      expect(sync.body.duplicadas).toBe(1);
    });

    it('usa el establecimiento del parqueo de la caja', async () => {
      const v = venta({ entrada: '2026-12-10T09:00:00-06:00', salida: '2026-12-10T09:40:00-06:00', total: 1 });
      const r = await request(app.getHttpServer()).post('/api/v1/dte/consumidor-final').set(CAJA_CRUZ).send(v).expect(200);
      expect(r.body.numeroControl).toMatch(/^DTE-01-S003P001-/);
    });
  });

  describe('DTE en contingencia', () => {
    const enContingencia = () =>
      venta({ dte: { numeroControl: 'DTE-01-S002P001-900000000000001', codigoGeneracion: randomUUID().toUpperCase(), sello: null, estado: 'contingencia' } });

    it('transmite los DTE emitidos sin conexión y devuelve su sello', async () => {
      const v = enContingencia();
      const r = await request(app.getHttpServer()).post('/api/v1/dte/contingencia').set(CAJA_OCTAVA).send({ ventas: [v] }).expect(200);
      expect(r.body.transmitidas).toEqual([{ ventaId: v.id, sello: expect.stringMatching(/^2026[0-9A-F]{36}$/) }]);
    });

    it('devuelve 503 si Hacienda sigue sin responder', async () => {
      motor.fallar = true;
      await request(app.getHttpServer()).post('/api/v1/dte/contingencia').set(CAJA_OCTAVA).send({ ventas: [enContingencia()] }).expect(503);
    });

    it('rechaza ventas sin DTE de contingencia', async () => {
      await request(app.getHttpServer()).post('/api/v1/dte/contingencia').set(CAJA_OCTAVA).send({ ventas: [venta()] }).expect(400);
    });
  });

  it('entrega a la caja los catálogos de su parqueo', async () => {
    const r = await request(app.getHttpServer()).get('/api/v1/catalogos').set(CAJA_CRUZ).expect(200);
    expect(r.body.parqueo.id).toBe('cruzroja');
    expect(r.body.tarifas.porTipo.camion_grande).toEqual({ diurna: 2.5, nocturna: 3.5 });
    expect(r.body.clasesPlaca.MB.accion).toBe('tarifa_por_definir');
  });

  describe('reportes', () => {
    it('exige clave de administración', async () => {
      await request(app.getHttpServer()).get('/api/v1/reportes/ventas-diarias?desde=2026-12-01&hasta=2026-12-31').expect(401);
    });

    it('separa las ventas por parqueo y asigna la madrugada a la jornada anterior', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/sync/ventas')
        .set(CAJA_OCTAVA)
        .send({
          ventas: [
            venta(),
            venta({ entrada: '2026-12-10T23:30:00-06:00', salida: '2026-12-11T00:45:00-06:00', total: 4 }),
          ],
        })
        .expect(200);
      await request(app.getHttpServer())
        .post('/api/v1/sync/ventas')
        .set(CAJA_CRUZ)
        .send({ ventas: [venta({ entrada: '2026-12-10T09:00:00-06:00', salida: '2026-12-10T09:40:00-06:00', total: 1 })] })
        .expect(200);

      const r = await request(app.getHttpServer())
        .get('/api/v1/reportes/ventas-diarias?desde=2026-12-01&hasta=2026-12-31')
        .set(ADMIN)
        .expect(200);
      const [octava, cruz] = r.body.parqueos;
      expect(octava.parqueo.id).toBe('octava');
      expect(octava.dias).toEqual([
        { fecha: '2026-12-10', documentos: 2, total: 7, gravada: 6.19, iva: 0.81, observadas: 0, contingencia: 0 },
      ]);
      expect(cruz.totales).toEqual({ documentos: 1, total: 1, gravada: 0.88, iva: 0.12 });
    });

    it('valida el rango de fechas', async () => {
      await request(app.getHttpServer()).get('/api/v1/reportes/ventas-diarias?desde=2026-12-31&hasta=2026-12-01').set(ADMIN).expect(400);
    });
  });
});

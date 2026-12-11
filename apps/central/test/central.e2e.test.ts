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

  describe('reportes del panel', () => {
    const q = '?desde=2026-12-10&hasta=2026-12-10';
    beforeEach(async () => {
      await request(app.getHttpServer())
        .post('/api/v1/sync/ventas')
        .set(CAJA_OCTAVA)
        .send({
          ventas: [
            venta(),
            venta({ tipo: 'moto', placa: 'M1', entrada: '2026-12-10T08:00:00-06:00', salida: '2026-12-10T10:30:00-06:00', total: 3, cajero: 'Carlos' }),
            venta({ boletoPerdido: true, entrada: '2026-12-10T09:00:00-06:00', salida: '2026-12-10T09:30:00-06:00', total: 3 }),
          ],
        })
        .expect(200);
      const c = venta({ dte: { numeroControl: 'DTE-01-S002P001-900000000000001', codigoGeneracion: randomUUID().toUpperCase(), sello: null, estado: 'contingencia' } });
      await request(app.getHttpServer()).post('/api/v1/dte/contingencia').set(CAJA_OCTAVA).send({ ventas: [c] }).expect(200);
    });

    it('resume KPIs, tipos y cajeros por parqueo', async () => {
      const r = await request(app.getHttpServer()).get(`/api/v1/reportes/resumen${q}`).set(ADMIN).expect(200);
      const [octava, cruz] = r.body.parqueos;
      expect(octava.kpis).toMatchObject({ total: 12, documentos: 4, ticketPromedio: 3, contingencia: 1, boletosPerdidos: 1, diasOperados: 1 });
      expect(octava.porTipo.find((t: { tipo: string }) => t.tipo === 'moto')).toMatchObject({ documentos: 1, total: 3, porcentaje: 25 });
      expect(octava.porCajero[0]).toEqual({ cajero: 'Ana López', documentos: 3, total: 9 });
      expect(octava.porDia).toEqual([{ fecha: '2026-12-10', documentos: 4, total: 12 }]);
      expect(cruz.kpis.documentos).toBe(0);
      expect(r.body.anterior).toEqual({ desde: '2026-12-09', hasta: '2026-12-09' });
    });

    it('calcula entradas por hora y ocupación', async () => {
      const r = await request(app.getHttpServer()).get(`/api/v1/reportes/ocupacion${q}&parqueo=octava`).set(ADMIN).expect(200);
      const o = r.body.parqueos[0];
      expect(o.entradasPorHora[18]).toBe(2);
      expect(o.ocupacion[4][19]).toBe(2); // jueves 19:00: dos vehículos dentro
      expect(o.pico.vehiculos).toBe(2);
    });

    it('agrupa la contingencia en eventos con su transmisión', async () => {
      const r = await request(app.getHttpServer()).get(`/api/v1/reportes/contingencia${q}`).set(ADMIN).expect(200);
      expect(r.body.eventos).toHaveLength(1);
      expect(r.body.eventos[0]).toMatchObject({ documentos: 1, pendientes: 0, parqueo: { id: 'octava' } });
      expect(r.body.eventos[0].transmitidaEn).toBeTruthy();
    });

    it('arma el libro de ventas con el rango de números de control', async () => {
      const r = await request(app.getHttpServer()).get(`/api/v1/reportes/libro-ventas${q}`).set(ADMIN).expect(200);
      expect(r.body.filas).toEqual([
        expect.objectContaining({ fecha: '2026-12-10', documentos: 4, total: 12, del: 'DTE-01-S002P001-900000000000001', al: 'DTE-01-S002P001-900000000000001' }),
      ]);
      expect(r.body.filas[0].gravada + r.body.filas[0].iva).toBeCloseTo(12, 5);
    });

    it('recibe cierres de caja sin duplicar y los lista', async () => {
      const turno = {
        id: randomUUID(), cajero: 'Ana López', abiertoEn: '2026-12-10T06:00:00-06:00', cerradoEn: '2026-12-10T14:00:00-06:00',
        fondo: 25, documentos: 3, totalVentas: 9, declarado: 33.5, diferencia: -0.5,
      };
      const r1 = await request(app.getHttpServer()).post('/api/v1/sync/turnos').set(CAJA_OCTAVA).send({ turnos: [turno] }).expect(200);
      expect(r1.body).toEqual({ recibidos: 1, nuevos: 1, duplicados: 0 });
      await request(app.getHttpServer()).post('/api/v1/sync/turnos').set(CAJA_OCTAVA).send({ turnos: [turno] }).expect(200);
      const r = await request(app.getHttpServer()).get(`/api/v1/reportes/cierres${q}`).set(ADMIN).expect(200);
      expect(r.body.turnos).toEqual([expect.objectContaining({ cajero: 'Ana López', totalVentas: 9, diferencia: -0.5, parqueo: { id: 'octava', nombre: 'La Octava' } })]);
    });

    it('filtra todos los reportes por cajero y lista los cajeros del periodo', async () => {
      const g = (ruta: string) => request(app.getHttpServer()).get(`/api/v1/reportes/${ruta}`).set(ADMIN).expect(200);
      expect((await g(`cajeros${q}`)).body.cajeros).toEqual(['Ana López', 'Carlos']);
      const carlos = `${q}&cajero=${encodeURIComponent('Carlos')}`;
      const r = await g(`resumen${carlos}`);
      expect(r.body.parqueos[0].kpis).toMatchObject({ total: 3, documentos: 1 });
      expect(r.body.parqueos[0].porCajero).toEqual([{ cajero: 'Carlos', documentos: 1, total: 3 }]);
      expect((await g(`libro-ventas${carlos}`)).body.filas[0]).toMatchObject({ documentos: 1, total: 3 });
      expect((await g(`ventas-diarias${carlos}`)).body.parqueos[0].totales.documentos).toBe(1);
      const turno = {
        id: randomUUID(), cajero: 'Ana López', abiertoEn: '2026-12-10T06:00:00-06:00', cerradoEn: '2026-12-10T14:00:00-06:00',
        fondo: 25, documentos: 3, totalVentas: 9, declarado: 34, diferencia: 0,
      };
      await request(app.getHttpServer()).post('/api/v1/sync/turnos').set(CAJA_OCTAVA).send({ turnos: [turno] }).expect(200);
      expect((await g(`cierres${carlos}`)).body.turnos).toEqual([]);
      expect((await g(`cierres${q}&cajero=${encodeURIComponent('Ana López')}`)).body.turnos).toHaveLength(1);
      expect((await g(`contingencia${carlos}`)).body.eventos).toEqual([]);
      expect((await g(`resumen${q}&cajero=`)).body.parqueos[0].kpis.documentos).toBe(4);
    });
  });
});

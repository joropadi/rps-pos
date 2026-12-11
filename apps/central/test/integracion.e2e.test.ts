import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'node:net';
import { newDb } from 'pg-mem';
import type { Pool } from 'pg';
import request from 'supertest';
import { HORARIO_LA_OCTAVA } from '@rps/tarifas';
import { AppModule } from '../src/app.module';
import { leerConfig } from '../src/config';
import { migrar } from '../src/db/db';
import { MotorDteSimulado } from '../src/dte/motor-dte';
import { Caja } from '../../caja/src/caja';
import { ClienteCentralHttp } from '../../caja/src/central';
import { abrirDb } from '../../caja/src/db';

/** Prueba de punta a punta: la caja real habla por HTTP con la API central real. */
describe('caja ↔ central', () => {
  let app: INestApplication;
  let motor: MotorDteSimulado;
  let caja: Caja;
  let ahora: Date;

  beforeEach(async () => {
    const { Pool: PoolMem } = newDb().adapters.createPg();
    const pool = new PoolMem() as unknown as Pool;
    await migrar(pool);
    motor = new MotorDteSimulado();
    const config = leerConfig({ ADMIN_API_KEY: 'adm', CAJAS: 'octava-1:octava:clave' });
    const mod = await Test.createTestingModule({ imports: [AppModule.con(config, pool, motor)] }).compile();
    app = mod.createNestApplication({ logger: false });
    app.setGlobalPrefix('api/v1');
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    ahora = new Date('2026-12-10T18:30:00-06:00');
    caja = new Caja(abrirDb(':memory:'), {
      cajaId: 'octava-1',
      parqueo: { id: 'octava', nombre: 'La Octava', establecimiento: 'S002', puntoVenta: 'P001', direccion: 'San Salvador', horario: HORARIO_LA_OCTAVA },
      secretoQr: 'q',
      central: new ClienteCentralHttp(`http://127.0.0.1:${port}`, 'octava-1', 'clave'),
      reloj: () => ahora,
    });
  });

  afterEach(() => app.close());

  it('cobra en línea, cae en contingencia, transmite y cuadra el reporte', async () => {
    expect(await caja.actualizarCatalogos()).toBe(true);
    caja.abrirTurno('Ana López', 25);

    const a = caja.emitirBoleto({ placa: 'P123456' });
    ahora = new Date('2026-12-10T20:10:00-06:00');
    const ventaA = await caja.cobrar(a.boleto.numero, { recibido: 3 });
    expect(ventaA.venta.dteEstado).toBe('sellado');
    expect(ventaA.venta.numeroControl).toMatch(/^DTE-01-S002P001-0{14}1$/);

    motor.fallar = true;
    const b = caja.emitirBoleto({ placa: 'M777' });
    ahora = new Date('2026-12-10T21:00:00-06:00');
    const ventaB = await caja.cobrar(b.boleto.numero, { recibido: 1 });
    expect(ventaB.venta.dteEstado).toBe('contingencia');
    expect(await caja.transmitirContingencia()).toBe(0);

    motor.fallar = false;
    expect(await caja.transmitirContingencia()).toBe(1);
    expect(caja.colaContingencia()).toHaveLength(0);
    expect(await caja.sincronizar()).toBe(0);

    caja.cerrarTurno({ declarado: 29 });
    expect(await caja.sincronizarTurnos()).toBe(1);
    const cierres = await request(app.getHttpServer()).get('/api/v1/reportes/cierres?desde=2026-12-10&hasta=2026-12-10').set('x-admin-key', 'adm').expect(200);
    expect(cierres.body.turnos[0]).toMatchObject({ cajero: 'Ana López', totalVentas: 4, declarado: 29, diferencia: 0 });

    const r = await request(app.getHttpServer())
      .get('/api/v1/reportes/ventas-diarias?desde=2026-12-10&hasta=2026-12-10&parqueo=octava')
      .set('x-admin-key', 'adm')
      .expect(200);
    expect(r.body.parqueos[0].dias).toEqual([
      { fecha: '2026-12-10', documentos: 2, total: 4, gravada: 3.53, iva: 0.47, observadas: 0, contingencia: 0 },
    ]);
  });
});

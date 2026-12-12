import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { newDb } from 'pg-mem';
import type { Pool } from 'pg';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { leerConfig } from '../src/config';
import { migrar } from '../src/db/db';
import { MotorDteSimulado } from '../src/dte/motor-dte';

const ADMIN = { 'x-admin-key': 'clave-admin' };

describe('configuración de cámaras de placas', () => {
  let app: INestApplication;
  beforeEach(async () => {
    const { Pool: PoolMem } = newDb().adapters.createPg();
    const pool = new PoolMem() as unknown as Pool;
    await migrar(pool);
    const config = leerConfig({ ADMIN_API_KEY: 'clave-admin', CAJAS: 'octava-1:octava:k1;cruzroja-1:cruzroja:k2' });
    const mod = await Test.createTestingModule({ imports: [AppModule.con(config, pool, new MotorDteSimulado())] }).compile();
    app = mod.createNestApplication({ logger: false });
    app.setGlobalPrefix('api/v1');
    await app.init();
  });
  afterEach(() => app.close());

  const nueva = { parqueoId: 'octava', cajaId: 'octava-1', carril: 'entrada', nombre: 'Entrada carril 1', fuente: 'ip', url: 'rtsp://192.168.1.50:554/stream1', usuario: 'admin' };

  it('crea, valida y modifica cámaras; la caja las recibe en sus catálogos sin contraseñas', async () => {
    const s = app.getHttpServer();
    await request(s).post('/api/v1/admin/camaras').send(nueva).expect(401);
    // Contraseña dentro de la dirección: rechazada.
    const conClave = await request(s).post('/api/v1/admin/camaras').set(ADMIN).send({ ...nueva, url: 'rtsp://admin:secreta@192.168.1.50/stream1' }).expect(400);
    expect(JSON.stringify(conClave.body)).toMatch(/No incluya la contraseña/);
    // USB sin número de dispositivo, y caja de otro parqueo.
    await request(s).post('/api/v1/admin/camaras').set(ADMIN).send({ ...nueva, fuente: 'usb', url: null }).expect(400);
    const otra = await request(s).post('/api/v1/admin/camaras').set(ADMIN).send({ ...nueva, cajaId: 'cruzroja-1' }).expect(400);
    expect(otra.body.mensaje).toMatch(/no pertenece/);

    const c = (await request(s).post('/api/v1/admin/camaras').set(ADMIN).send(nueva).expect(201)).body;
    expect(c).toMatchObject({ fuente: 'ip', votos: 3, confianza: 0.6, activa: true, actualizadaPor: expect.any(String) });
    // Una sola cámara activa por caja y carril.
    const dup = await request(s).post('/api/v1/admin/camaras').set(ADMIN).send({ ...nueva, nombre: 'Otra', fuente: 'navegador', url: null }).expect(400);
    expect(dup.body.mensaje).toMatch(/ya tiene activa/);
    await request(s).post('/api/v1/admin/camaras').set(ADMIN).send({ ...nueva, carril: 'salida', nombre: 'Salida', fuente: 'usb', dispositivo: 1, url: null }).expect(201);

    const cambio = (await request(s).patch(`/api/v1/admin/camaras/${c.id}`).set(ADMIN).send({ votos: 4, confianza: 0.7 }).expect(200)).body;
    expect(cambio).toMatchObject({ votos: 4, confianza: 0.7, url: 'rtsp://192.168.1.50:554/stream1' });

    const lista = (await request(s).get('/api/v1/admin/camaras').set(ADMIN).expect(200)).body;
    expect(lista.camaras).toHaveLength(2);
    expect(lista.cajas.map((x: { id: string }) => x.id)).toEqual(['octava-1', 'cruzroja-1']);

    const cat = (await request(s).get('/api/v1/catalogos').set({ 'x-caja-id': 'octava-1', 'x-caja-key': 'k1' }).expect(200)).body;
    expect(cat.camaras.map((x: { carril: string }) => x.carril).sort()).toEqual(['entrada', 'salida']);
    expect(Object.keys(cat.camaras[0]).sort()).toEqual(['carril', 'confianza', 'dispositivo', 'fuente', 'id', 'nombre', 'url', 'usuario', 'votos'].sort());
    const cr = (await request(s).get('/api/v1/catalogos').set({ 'x-caja-id': 'cruzroja-1', 'x-caja-key': 'k2' }).expect(200)).body;
    expect(cr.camaras).toEqual([]);

    // Baja: deja de bajar a la caja.
    await request(s).patch(`/api/v1/admin/camaras/${c.id}`).set(ADMIN).send({ activa: false }).expect(200);
    const cat2 = (await request(s).get('/api/v1/catalogos').set({ 'x-caja-id': 'octava-1', 'x-caja-key': 'k1' }).expect(200)).body;
    expect(cat2.camaras.map((x: { carril: string }) => x.carril)).toEqual(['salida']);
  });
});

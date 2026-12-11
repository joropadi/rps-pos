import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { newDb } from 'pg-mem';
import type { Pool } from 'pg';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { leerConfig, PARQUEOS } from '../src/config';
import { migrar } from '../src/db/db';
import { MotorDteSimulado } from '../src/dte/motor-dte';
import { distancia, fugas } from '../src/reportes/calculos';

const CAJA_OCTAVA = { 'x-caja-id': 'octava-1', 'x-caja-key': 'clave-octava' };
const ADMIN = { 'x-admin-key': 'clave-admin', 'x-usuario': encodeURIComponent('Administrador RPS') };

describe('administración, oficina y control de fugas', () => {
  let app: INestApplication;
  let motor: MotorDteSimulado;
  const api = () => request(app.getHttpServer());

  beforeEach(async () => {
    const { Pool: PoolMem } = newDb().adapters.createPg();
    const pool = new PoolMem() as unknown as Pool;
    await migrar(pool);
    motor = new MotorDteSimulado();
    const config = leerConfig({ ADMIN_API_KEY: 'clave-admin', CAJAS: 'octava-1:octava:clave-octava' });
    const mod = await Test.createTestingModule({ imports: [AppModule.con(config, pool, motor)] }).compile();
    app = mod.createNestApplication({ logger: false });
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterEach(() => app.close());

  describe('usuarios', () => {
    it('crea, valida contraseña, da de baja y protege al último administrador', async () => {
      await api().get('/api/v1/admin/usuarios').expect(401);
      const admin = await api().post('/api/v1/admin/usuarios').set(ADMIN).send({ nombre: 'Administrador RPS', usuario: 'admin', rol: 'Administrador', parqueos: null, clave: '1234' }).expect(201);
      expect(admin.body).toMatchObject({ usuario: 'admin', activo: true });
      expect(admin.body.hash).toBeUndefined();
      const c = await api().post('/api/v1/admin/usuarios').set(ADMIN).send({ nombre: 'Ana López', rol: 'Cajero', parqueos: ['octava'], clave: '1234' }).expect(201);
      expect(c.body.usuario).toBe('alopez');
      await api().post('/api/v1/admin/usuarios').set(ADMIN).send({ nombre: 'Sin Parqueo', rol: 'Cajero', parqueos: [], clave: '1234' }).expect(400);

      expect((await api().post('/api/v1/auth/login').set(ADMIN).send({ usuario: 'ALOPEZ', clave: '1234' }).expect(200)).body).toMatchObject({ nombre: 'Ana López', rol: 'Cajero' });
      await api().post('/api/v1/auth/login').set(ADMIN).send({ usuario: 'alopez', clave: '0000' }).expect(401);

      await api().patch('/api/v1/admin/usuarios/alopez').set(ADMIN).send({ activo: false }).expect(200);
      const baja = await api().post('/api/v1/auth/login').set(ADMIN).send({ usuario: 'alopez', clave: '1234' }).expect(401);
      expect(baja.body.message).toContain('dado de baja');
      await api().patch('/api/v1/admin/usuarios/alopez').set(ADMIN).send({ activo: true, clave: 'nueva' }).expect(200);
      await api().post('/api/v1/auth/login').set(ADMIN).send({ usuario: 'alopez', clave: 'nueva' }).expect(200);

      await api().patch('/api/v1/admin/usuarios/admin').set(ADMIN).send({ activo: false }).expect(400);

      // Un cajero de Cruz Roja no entra a La Octava hasta que se le asigna también ese parqueo.
      await api().post('/api/v1/admin/usuarios').set(ADMIN).send({ nombre: 'Marta Pérez', rol: 'Cajero', parqueos: ['cruzroja'], clave: '1234' }).expect(201);
      await api().post('/api/v1/admin/usuarios').set(ADMIN).send({ nombre: 'Rotativo Todos', rol: 'Cajero', parqueos: null, clave: '1234' }).expect(201);
      const usuariosOctava = async () => (await api().get('/api/v1/catalogos').set(CAJA_OCTAVA).expect(200)).body.usuarios.map((u: { usuario: string }) => u.usuario).sort();
      expect(await usuariosOctava()).toEqual(['admin', 'alopez', 'rtodos']);
      expect((await api().patch('/api/v1/admin/usuarios/mperez').set(ADMIN).send({ parqueos: ['cruzroja', 'octava'] }).expect(200)).body.parqueos).toEqual(['cruzroja', 'octava']);
      expect(await usuariosOctava()).toEqual(['admin', 'alopez', 'mperez', 'rtodos']);
      await api().patch('/api/v1/admin/usuarios/mperez').set(ADMIN).send({ parqueos: [] }).expect(400);
      const cat = await api().get('/api/v1/catalogos').set(CAJA_OCTAVA).expect(200);
      expect(cat.body.usuarios[0].hash).toMatch(/^[0-9a-f]{64}$/);

      const bit = await api().get('/api/v1/admin/bitacora?desde=2020-01-01&hasta=2099-12-31').set(ADMIN).expect(200);
      expect(bit.body.entradas.map((e: { accion: string }) => e.accion)).toEqual(expect.arrayContaining(['Alta de usuario alopez (Cajero, La Octava)', 'Usuario alopez: baja', 'Intento de ingreso fallido', 'Usuario mperez: parqueos: Cruz Roja, La Octava']));
    });
  });

  describe('tarifas', () => {
    it('guarda una versión nueva que aplica a boletos que entran después', async () => {
      const t0 = (await api().get('/api/v1/admin/tarifas').set(ADMIN).expect(200)).body;
      expect(t0.vigente.porTipo.liviano).toEqual({ diurna: 1, nocturna: 2 });
      const porTipo = { ...t0.vigente.porTipo, liviano: { diurna: 1.5, nocturna: 2.5 } };
      await api().post('/api/v1/admin/tarifas').set(ADMIN).send({ porTipo, boletoPerdido: 3, nocturnidad: 10, minutosGracia: 10, desde: '2099-12-10T12:00:00-06:00', parqueoId: 'octava' }).expect(201);
      await api().post('/api/v1/admin/tarifas').set(ADMIN).send({ porTipo, boletoPerdido: 3, nocturnidad: 10, minutosGracia: 10, desde: '2020-01-01T00:00:00-06:00', parqueoId: 'octava' }).expect(400);
      const t1 = (await api().get('/api/v1/admin/tarifas?parqueo=octava').set(ADMIN).expect(200)).body;
      expect(t1.versiones).toHaveLength(2);
      expect(t1.versiones[0].parqueoId).toBe('octava');
      // Cruz Roja no recibe el cambio de La Octava.
      const cruz = (await api().get('/api/v1/admin/tarifas?parqueo=cruzroja').set(ADMIN).expect(200)).body;
      expect(cruz.versiones).toHaveLength(1);
      expect(cruz.porParqueo.map((p: { parqueoId: string }) => p.parqueoId)).toEqual(['octava', 'cruzroja']);

      const prueba = (entrada: string, parqueo = 'octava') =>
        api().post('/api/v1/admin/tarifas/probar').set(ADMIN).send({ parqueoId: parqueo, tipo: 'liviano', entrada, salida: '2099-12-10T14:30:00-06:00' }).expect(200);
      expect((await prueba('2099-12-10T11:30:00-06:00')).body.total).toBe(3); // tabla anterior: 3 h a $1
      expect((await prueba('2099-12-10T12:30:00-06:00')).body.total).toBe(3); // tabla nueva: 2 h a $1.50
      expect((await prueba('2099-12-10T12:30:00-06:00', 'cruzroja')).body.total).toBe(2); // Cruz Roja sigue a $1

      // Un cambio para todos los parqueos rige también en Cruz Roja.
      const todos = { ...t0.vigente.porTipo, moto: { diurna: 0.75, nocturna: 1 } };
      await api().post('/api/v1/admin/tarifas').set(ADMIN).send({ porTipo: todos, boletoPerdido: 2, nocturnidad: 10, minutosGracia: 0, desde: '2099-12-11T00:00:00-06:00', parqueoId: null }).expect(201);
      expect((await api().get('/api/v1/admin/tarifas?parqueo=cruzroja').set(ADMIN).expect(200)).body.versiones).toHaveLength(2);

      // La central verifica cada venta con la tabla vigente a su entrada.
      const venta = (entrada: string, total: number) => ({
        id: randomUUID(), boleto: '2026-1', placa: 'P1', tipo: 'liviano', entrada, salida: '2099-12-10T14:30:00-06:00', boletoPerdido: false, total, cajero: 'Ana',
      });
      const r = await api().post('/api/v1/sync/ventas').set(CAJA_OCTAVA).send({ ventas: [venta('2099-12-10T11:30:00-06:00', 3), venta('2099-12-10T12:30:00-06:00', 3)] }).expect(200);
      expect(r.body.observadas).toEqual([]);
      const cat = await api().get('/api/v1/catalogos').set(CAJA_OCTAVA).expect(200);
      expect(cat.body.versionesTarifas).toHaveLength(3); // base general, cambio de La Octava y cambio general
    });
  });

  describe('parqueos y cajas', () => {
    it('crea un parqueo con capacidad, le crea una caja y esa caja se autentica', async () => {
      const nuevo = {
        nombre: 'Plaza Mundo', establecimiento: 'S004', puntoVenta: 'P001', direccion: 'Blvd. del Ejército, Soyapango', telefono: '2222-1111',
        horario: { abre: '07:00', cierra: '22:00', dias: [0, 1, 2, 3, 4, 5, 6] }, capacidad: 300,
      };
      const p = await api().post('/api/v1/admin/parqueos').set(ADMIN).send(nuevo).expect(201);
      expect(p.body).toMatchObject({ id: 'plazamundo', capacidad: 300, activo: true });
      await api().post('/api/v1/admin/parqueos').set(ADMIN).send({ ...nuevo, nombre: 'Otro' }).expect(400); // mismo establecimiento
      await api().post('/api/v1/admin/parqueos').set(ADMIN).send({ ...nuevo, nombre: 'X', establecimiento: 'S009', capacidad: 0 }).expect(400);
      await api().patch('/api/v1/admin/parqueos/octava').set(ADMIN).send({ capacidad: 180 }).expect(200);
      expect(PARQUEOS.octava!.capacidad).toBe(180);

      const caja = (await api().post('/api/v1/admin/parqueos/plazamundo/cajas').set(ADMIN).expect(201)).body;
      expect(caja.id).toBe('plazamundo-1');
      const cred = { 'x-caja-id': caja.id, 'x-caja-key': caja.clave };
      const cat = await api().get('/api/v1/catalogos').set(cred).expect(200);
      expect(cat.body.parqueo).toMatchObject({ id: 'plazamundo', capacidad: 300 });
      await api().get('/api/v1/catalogos').set({ ...cred, 'x-caja-key': 'otra' }).expect(401);

      await api().post('/api/v1/sync/estado').set(cred).send({ turno: null, colaContingencia: 0, vehiculosDentro: 12, placasDentro: ['P1'] }).expect(200);
      const lista = (await api().get('/api/v1/admin/parqueos').set(ADMIN).expect(200)).body.parqueos;
      expect(lista.find((x: { id: string }) => x.id === 'plazamundo')).toMatchObject({ vehiculosDentro: 12, cajas: [expect.objectContaining({ id: 'plazamundo-1', origen: 'panel' })] });
      expect((await api().get('/api/v1/reportes/parqueos').set(ADMIN).expect(200)).body.parqueos).toHaveLength(3);

      await api().patch(`/api/v1/admin/cajas/${caja.id}`).set(ADMIN).send({ activa: false }).expect(200);
      await api().get('/api/v1/catalogos').set(cred).expect(401);
    });
  });

  describe('oficina', () => {
    it('emite CCF, nota de crédito y sujeto excluido con sus reglas, y documentos en contingencia', async () => {
      const cli = (b: Record<string, unknown>) => api().post('/api/v1/oficina/clientes').set(ADMIN).send(b);
      await cli({ nombre: 'Sin NRC S.A.', tipo: 'Jurídico', nit: '0614-010190-101-1' }).expect(400);
      const roble = (await cli({ nombre: 'Comercial El Roble, S.A. de C.V.', tipo: 'Jurídico', nit: '0614-010190-101-1', nrc: '12345-6' }).expect(201)).body;
      const excluido = (await cli({ nombre: 'Vigilancia', tipo: 'Sujeto excluido', nit: '0614-300790-104-8' }).expect(201)).body;

      const emitir = (b: Record<string, unknown>) => api().post('/api/v1/oficina/documentos').set(ADMIN).send({ parqueoId: 'octava', cantidad: 1, ...b });
      const ccf = (await emitir({ tipo: 'CCF', clienteId: roble.id, descripcion: 'Mensualidad', precioUnitario: 100 }).expect(201)).body;
      expect(ccf).toMatchObject({ subtotal: 100, iva: 13, total: 113, estado: 'sellado', emitidoPor: 'Administrador RPS' });
      expect(ccf.numeroControl).toBe('DTE-03-S002P002-000000000000001');

      await emitir({ tipo: 'NC', clienteId: roble.id, descripcion: 'Ajuste', precioUnitario: 10 }).expect(400); // sin documento relacionado
      await emitir({ tipo: 'NC', clienteId: roble.id, descripcion: 'Ajuste', precioUnitario: 200, documentoRelacionado: ccf.numeroControl }).expect(400);
      const nc = (await emitir({ tipo: 'NC', clienteId: roble.id, descripcion: 'Ajuste', precioUnitario: 10, documentoRelacionado: ccf.numeroControl }).expect(201)).body;
      expect(nc).toMatchObject({ total: 11.3, documentoRelacionado: ccf.numeroControl });

      await emitir({ tipo: 'FCF', clienteId: excluido.id, descripcion: 'Servicio', precioUnitario: 50 }).expect(400);
      expect((await emitir({ tipo: 'FSE', clienteId: excluido.id, descripcion: 'Servicio', precioUnitario: 50 }).expect(201)).body).toMatchObject({ iva: 0, total: 50 });
      await emitir({ tipo: 'CCF', clienteId: roble.id, descripcion: 'x'.repeat(1001), precioUnitario: 1 }).expect(400);

      motor.fallar = true;
      const cont = (await emitir({ tipo: 'FCF', clienteId: roble.id, descripcion: 'Mensualidad', precioUnitario: 45 }).expect(201)).body;
      expect(cont).toMatchObject({ estado: 'contingencia', sello: null, total: 45, iva: 5.18 });
      expect(cont.numeroControl).toBe('DTE-01-S002P002-800000000000001');
      await api().post('/api/v1/oficina/documentos/transmitir').set(ADMIN).expect(503);
      motor.fallar = false;
      expect((await api().post('/api/v1/oficina/documentos/transmitir').set(ADMIN).expect(200)).body).toEqual({ transmitidos: 1 });

      const docs = (await api().get('/api/v1/oficina/documentos?desde=2020-01-01&hasta=2099-12-31').set(ADMIN).expect(200)).body.documentos;
      expect(docs).toHaveLength(4);
      expect(docs.every((d: { estado: string }) => d.estado === 'sellado')).toBe(true);
    });
  });

  describe('control de fugas', () => {
    it('clasifica lecturas de entrada sin boleto', () => {
      expect(distancia('P123456', 'P123459')).toBe(1);
      const t = Date.parse('2026-12-10T10:00:00-06:00');
      const lect = [
        { parqueoId: 'octava', camara: 'entrada', placa: 'P111111', momento: t }, // con boleto
        { parqueoId: 'octava', camara: 'entrada', placa: 'P222222', momento: t }, // salió sin pagar
        { parqueoId: 'octava', camara: 'salida', placa: 'P222222', momento: t + 3_600_000 },
        { parqueoId: 'octava', camara: 'entrada', placa: 'P333338', momento: t + 60_000 }, // boleto con P333333
        { parqueoId: 'octava', camara: 'entrada', placa: 'P444444', momento: t }, // pendiente
        { parqueoId: 'octava', camara: 'entrada', placa: 'P555555', momento: t }, // sigue dentro con boleto
      ];
      const venta = (placa: string) => ({ parqueoId: 'octava', placa, entrada: t, salida: t + 3_600_000 }) as never;
      const r = fugas(lect, [venta('P111111'), venta('P333333')], new Map([['octava', new Set(['P555555'])]]));
      expect(r.map((x) => [x.placa, x.resultado])).toEqual(
        expect.arrayContaining([
          ['P222222', 'Salió sin pagar'],
          ['P333338', 'Error de lectura de placa'],
          ['P444444', 'Pendiente de revisión'],
        ]),
      );
      expect(r).toHaveLength(3);
    });

    it('recibe lecturas de cámara y bitácora de la caja sin duplicar', async () => {
      const l = { id: 'l1', camara: 'entrada', placa: 'p999999', momento: '2026-12-10T10:00:00-06:00' };
      expect((await api().post('/api/v1/sync/camaras').set(CAJA_OCTAVA).send({ lecturas: [l] }).expect(200)).body).toEqual({ recibidas: 1, nuevas: 1 });
      expect((await api().post('/api/v1/sync/camaras').set(CAJA_OCTAVA).send({ lecturas: [l] }).expect(200)).body.nuevas).toBe(0);
      const f = await api().get('/api/v1/reportes/fugas?desde=2026-12-10&hasta=2026-12-10').set(ADMIN).expect(200);
      expect(f.body.casos).toEqual([expect.objectContaining({ placa: 'P999999', resultado: 'Pendiente de revisión', parqueo: { id: 'octava', nombre: 'La Octava' } })]);
      const b = { entradas: [{ id: '1', momento: '2026-12-10T10:00:00-06:00', usuario: 'Ana López', accion: 'Apertura de turno' }] };
      await api().post('/api/v1/sync/bitacora').set(CAJA_OCTAVA).send(b).expect(200);
      expect((await api().post('/api/v1/sync/bitacora').set(CAJA_OCTAVA).send(b).expect(200)).body.nuevas).toBe(0);
    });
  });
});

describe('pago con tarjeta', () => {
  let app: INestApplication;
  let motor: MotorDteSimulado;
  beforeEach(async () => {
    const { Pool: PoolMem } = newDb().adapters.createPg();
    const pool = new PoolMem() as unknown as Pool;
    await migrar(pool);
    motor = new MotorDteSimulado();
    const config = leerConfig({ ADMIN_API_KEY: 'clave-admin', CAJAS: 'octava-1:octava:clave-octava' });
    const mod = await Test.createTestingModule({ imports: [AppModule.con(config, pool, motor)] }).compile();
    app = mod.createNestApplication({ logger: false });
    app.setGlobalPrefix('api/v1');
    await app.init();
  });
  afterEach(() => app.close());

  it('registra el voucher, envía el código de forma de pago a Hacienda y separa efectivo y tarjeta', async () => {
    const api = () => request(app.getHttpServer());
    const venta = (formaPago: string, tarjeta?: object) => ({
      id: randomUUID(), boleto: '2026-1', placa: 'P1', tipo: 'liviano', entrada: '2026-12-11T09:00:00-06:00', salida: '2026-12-11T10:30:00-06:00',
      boletoPerdido: false, total: 2, formaPago, cajero: 'Ana López', ...(tarjeta ? { tarjeta } : {}),
    });
    await api().post('/api/v1/dte/consumidor-final').set(CAJA_OCTAVA).send(venta('tarjeta_credito')).expect(400); // sin voucher
    await api().post('/api/v1/dte/consumidor-final').set(CAJA_OCTAVA).send(venta('tarjeta_credito', { marca: 'Visa', ultimos4: '4242', autorizacion: 'A1B2C3' })).expect(200);
    expect(motor.emitidos.at(-1)).toMatchObject({ codigoFormaPago: '03', referenciaPago: 'A1B2C3' });
    await api().post('/api/v1/dte/consumidor-final').set(CAJA_OCTAVA).send(venta('tarjeta_debito', { marca: 'Mastercard', ultimos4: '5555', autorizacion: '998877' })).expect(200);
    expect(motor.emitidos.at(-1)).toMatchObject({ codigoFormaPago: '02' });
    await api().post('/api/v1/dte/consumidor-final').set(CAJA_OCTAVA).send(venta('efectivo')).expect(200);
    const r = await api().get('/api/v1/reportes/resumen?desde=2026-12-11&hasta=2026-12-11&parqueo=octava').set(ADMIN).expect(200);
    expect(r.body.parqueos[0].porFormaPago).toEqual([
      { forma: 'efectivo', nombre: 'Efectivo', documentos: 1, total: 2, porcentaje: 33.3 },
      { forma: 'tarjeta_credito', nombre: 'Tarjeta de crédito', documentos: 1, total: 2, porcentaje: 33.3 },
      { forma: 'tarjeta_debito', nombre: 'Tarjeta de débito', documentos: 1, total: 2, porcentaje: 33.3 },
    ]);
    const turno = {
      id: randomUUID(), cajero: 'Ana López', abiertoEn: '2026-12-11T06:00:00-06:00', cerradoEn: '2026-12-11T14:00:00-06:00',
      fondo: 25, documentos: 3, totalVentas: 6, totalEfectivo: 2, totalTarjeta: 4, declarado: 27, diferencia: 0,
    };
    await api().post('/api/v1/sync/turnos').set(CAJA_OCTAVA).send({ turnos: [turno] }).expect(200);
    const c = await api().get('/api/v1/reportes/cierres?desde=2026-12-11&hasta=2026-12-11').set(ADMIN).expect(200);
    expect(c.body.turnos[0]).toMatchObject({ totalVentas: 6, totalEfectivo: 2, totalTarjeta: 4 });
  });
});

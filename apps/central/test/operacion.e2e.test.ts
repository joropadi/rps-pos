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

const CAJA = { 'x-caja-id': 'octava-1', 'x-caja-key': 'clave-octava' };
const ADMIN = { 'x-admin-key': 'clave-admin', 'x-usuario': encodeURIComponent('Sandra Gómez') };

describe('operación diaria en la central', () => {
  let app: INestApplication;
  let motor: MotorDteSimulado;
  let pool: Pool;
  const api = () => request(app.getHttpServer());

  beforeEach(async () => {
    const { Pool: PoolMem } = newDb().adapters.createPg();
    pool = new PoolMem() as unknown as Pool;
    await migrar(pool);
    motor = new MotorDteSimulado();
    const config = leerConfig({ ADMIN_API_KEY: 'clave-admin', CAJAS: 'octava-1:octava:clave-octava' });
    const mod = await Test.createTestingModule({ imports: [AppModule.con(config, pool, motor)] }).compile();
    app = mod.createNestApplication({ logger: false });
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterEach(() => app.close());

  const venta = (extra: Record<string, unknown> = {}) => ({
    id: randomUUID(),
    boleto: `2026-${Math.floor(Math.random() * 1e6)}`,
    placa: 'P123456',
    tipo: 'liviano',
    entrada: '2026-12-11T09:00:00-06:00',
    salida: '2026-12-11T11:30:00-06:00',
    boletoPerdido: false,
    total: 3,
    formaPago: 'efectivo',
    cajero: 'Ana López',
    ...extra,
  });

  it('bloquea usuarios tras 5 intentos, obliga a cambiar la clave inicial y exige claves seguras', async () => {
    await api().post('/api/v1/admin/usuarios').set(ADMIN).send({ nombre: 'Sandra Gómez', usuario: 'sgomez', rol: 'Supervisor', parqueos: null, clave: '1234' }).expect(201);
    const login = await api().post('/api/v1/auth/login').set(ADMIN).send({ usuario: 'sgomez', clave: '1234' }).expect(200);
    expect(login.body).toMatchObject({ rol: 'Supervisor', debeCambiar: true });
    await api().post('/api/v1/auth/clave').set(ADMIN).send({ usuario: 'sgomez', actual: '1234', nueva: 'corta' }).expect(400);
    await api().post('/api/v1/auth/clave').set(ADMIN).send({ usuario: 'sgomez', actual: '1234', nueva: 'Supervisa2026' }).expect(200);
    expect((await api().post('/api/v1/auth/login').set(ADMIN).send({ usuario: 'sgomez', clave: 'Supervisa2026' }).expect(200)).body.debeCambiar).toBe(false);

    for (let i = 0; i < 5; i++) await api().post('/api/v1/auth/login').set(ADMIN).send({ usuario: 'sgomez', clave: 'mala' }).expect(401);
    const b = await api().post('/api/v1/auth/login').set(ADMIN).send({ usuario: 'sgomez', clave: 'Supervisa2026' }).expect(401);
    expect(JSON.stringify(b.body)).toMatch(/bloqueado/i);
    await api().patch('/api/v1/admin/usuarios/sgomez').set(ADMIN).send({ desbloquear: true }).expect(200);
    await api().post('/api/v1/auth/login').set(ADMIN).send({ usuario: 'sgomez', clave: 'Supervisa2026' }).expect(200);

    // La caja descarga a la supervisora con su marca de cambio de clave.
    const cat = await api().get('/api/v1/catalogos').set(CAJA).expect(200);
    expect(cat.body.usuarios.find((u: { usuario: string }) => u.usuario === 'sgomez')).toMatchObject({ rol: 'Supervisor', debeCambiar: false });
  });

  it('administra convenios, eventos y abonos y los envía a la caja', async () => {
    const cli = await api().post('/api/v1/oficina/clientes').set(ADMIN).send({ nombre: 'Transportes Lempa, S.A. de C.V.', tipo: 'Jurídico', nit: '0614-150305-102-3', nrc: '23456-7' }).expect(201);
    await api().post('/api/v1/oficina/clientes').set(ADMIN).send({ nombre: 'Juan Rivas', tipo: 'Persona natural', nit: '0614-120885-103-5' }).expect(201);
    await api().post('/api/v1/admin/convenios').set(ADMIN).send({ nombre: 'Farmacia', tipo: 'porcentaje', valor: 150, parqueos: null }).expect(400);
    const conv = await api().post('/api/v1/admin/convenios').set(ADMIN).send({ nombre: 'Farmacia San Nicolás', tipo: 'horas_gratis', valor: 1, parqueos: null }).expect(201);
    await api().post('/api/v1/admin/convenios').set(ADMIN).send({ nombre: 'Solo Cruz Roja', tipo: 'monto_fijo', valor: 1, parqueos: ['cruzroja'] }).expect(201);
    await api().post('/api/v1/admin/eventos').set(ADMIN).send({ nombre: 'Concierto', parqueos: ['octava'], desde: '2099-12-20T14:00:00-06:00', hasta: '2099-12-20T10:00:00-06:00', montoPorTipo: { moto: 2, liviano: 5, camion_pequeno: 8, camion_grande: 10 } }).expect(400);
    await api().post('/api/v1/admin/eventos').set(ADMIN).send({ nombre: 'Concierto', parqueos: ['octava'], desde: '2099-12-20T14:00:00-06:00', hasta: '2099-12-20T23:00:00-06:00', montoPorTipo: { moto: 2, liviano: 5, camion_pequeno: 8, camion_grande: 10 } }).expect(201);
    await api().post('/api/v1/oficina/abonos').set(ADMIN).send({ clienteId: cli.body.id, placas: ['C123456'], parqueos: ['octava'], espacios: 1, precio: 60, tipoDocumento: 'CCF', descripcion: 'Mensualidad', desde: '2020-01-01', hasta: '2099-12-31' }).expect(201);

    const cat = (await api().get('/api/v1/catalogos').set(CAJA).expect(200)).body;
    expect(cat.convenios.map((c: { nombre: string }) => c.nombre)).toEqual(['Farmacia San Nicolás']);
    expect(cat.eventos).toHaveLength(1);
    expect(cat.abonados).toEqual([expect.objectContaining({ placa: 'C123456', cliente: 'Transportes Lempa, S.A. de C.V.' })]);
    expect(cat.clientes).toEqual([expect.objectContaining({ nombre: 'Transportes Lempa, S.A. de C.V.', nrc: '23456-7' })]);

    await api().patch(`/api/v1/admin/convenios/${conv.body.id}`).set(ADMIN).send({ nombre: 'Farmacia San Nicolás', tipo: 'horas_gratis', valor: 1, parqueos: null, activo: false }).expect(200);
    expect((await api().get('/api/v1/catalogos').set(CAJA).expect(200)).body.convenios).toEqual([]);
  });

  it('convenios con vigencia, alertas de vencimiento y aviso de abono vencido para la caja', async () => {
    const hoy = new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 10);
    const dia = (n: number) => new Date(Date.parse(`${hoy}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
    await api().post('/api/v1/admin/convenios').set(ADMIN).send({ nombre: 'Vencido', tipo: 'horas_gratis', valor: 1, parqueos: null, hasta: dia(-1) }).expect(201);
    await api().post('/api/v1/admin/convenios').set(ADMIN).send({ nombre: 'Por vencer', tipo: 'porcentaje', valor: 10, parqueos: null, desde: dia(-30), hasta: dia(3) }).expect(201);
    await api().post('/api/v1/admin/convenios').set(ADMIN).send({ nombre: 'Futuro', tipo: 'monto_fijo', valor: 1, parqueos: null, desde: dia(5) }).expect(201);
    await api().post('/api/v1/admin/convenios').set(ADMIN).send({ nombre: 'Al revés', tipo: 'monto_fijo', valor: 1, parqueos: null, desde: dia(5), hasta: dia(1) }).expect(400);
    const cl = await api().post('/api/v1/oficina/clientes').set(ADMIN).send({ nombre: 'Empresa Uno', tipo: 'Jurídico', nit: '0614-010101-101-1', nrc: '12345-6' }).expect(201);
    await api().post('/api/v1/oficina/abonos').set(ADMIN).send({ clienteId: cl.body.id, placas: ['P777001'], parqueos: null, espacios: 1, precio: 40, tipoDocumento: 'CCF', descripcion: 'Parqueo mensual', desde: dia(-60), hasta: dia(-2) }).expect(201);
    const cat = await api().get('/api/v1/catalogos').set(CAJA).expect(200);
    // La caja recibe el vigente y el que empieza en unos días (decide por fecha sin internet); no el vencido.
    expect(cat.body.convenios.map((c: { nombre: string }) => c.nombre).sort()).toEqual(['Futuro', 'Por vencer']);
    expect(cat.body.abonadosVencidos).toEqual([{ placa: 'P777001', cliente: 'Empresa Uno', hasta: dia(-2) }]);
    const al = await api().get('/api/v1/alertas?dias=1').set(ADMIN).expect(200);
    const tipos = al.body.alertas.map((a: { tipo: string }) => a.tipo).sort();
    expect(tipos).toEqual(expect.arrayContaining(['abono_vencido', 'convenio_por_vencer']));
  });

  it('verifica descuentos, emite crédito fiscal y anula ventas ante Hacienda', async () => {
    const cli = await api().post('/api/v1/oficina/clientes').set(ADMIN).send({ nombre: 'Comercial El Roble', tipo: 'Jurídico', nit: '0614-010190-101-1', nrc: '12345-6' }).expect(201);
    const conv = await api().post('/api/v1/admin/convenios').set(ADMIN).send({ nombre: 'Farmacia', tipo: 'horas_gratis', valor: 1, parqueos: null }).expect(201);

    // 2.5 h de liviano = $3; con 1 hora gratis = $2.
    const v1 = venta({ total: 2, subtotal: 3, descuento: { tipo: 'convenio', convenioId: conv.body.id, nombre: 'Farmacia', monto: 1 } });
    await api().post('/api/v1/dte/consumidor-final').set(CAJA).send(v1).expect(200);
    expect(motor.emitidos.at(-1)).toMatchObject({ descuento: 1 });

    await api().post('/api/v1/dte/consumidor-final').set(CAJA).send(venta({ tipoDte: '03' })).expect(400);
    await api().post('/api/v1/dte/consumidor-final').set(CAJA).send(venta({ tipoDte: '03', clienteId: cli.body.id })).expect(200);
    expect(motor.emitidos.at(-1)).toMatchObject({ tipoDte: '03', receptor: { nrc: '12345-6' } });

    // Cortesía total: va sin DTE por sincronización.
    const v3 = venta({ total: 0, subtotal: 3, sinDte: true, descuento: { tipo: 'cortesia', nombre: 'Cortesía', monto: 3, motivo: 'Bomberos', autorizadoPor: 'Sandra Gómez' } });
    await api().post('/api/v1/sync/ventas').set(CAJA).send({ ventas: [v3] }).expect(200);

    await api().post('/api/v1/dte/anular').set(CAJA).send({ ventaId: v1.id, motivo: 'no', autorizadoPor: 'Sandra Gómez', devolucion: true }).expect(400);
    const an = await api().post('/api/v1/dte/anular').set(CAJA).send({ ventaId: v1.id, motivo: 'Cobro duplicado', autorizadoPor: 'Sandra Gómez', devolucion: true }).expect(200);
    expect(an.body.ok).toBe(true);
    expect((await api().post('/api/v1/dte/anular').set(CAJA).send({ ventaId: v1.id, motivo: 'Cobro duplicado', autorizadoPor: 'Sandra Gómez', devolucion: true }).expect(200)).body.yaAnulada).toBe(true);

    const r = (await api().get('/api/v1/reportes/resumen?desde=2026-12-11&hasta=2026-12-11&parqueo=octava').set(ADMIN).expect(200)).body.parqueos[0];
    expect(r.kpis ?? r).toMatchObject({ anuladas: 1, montoAnulado: 2, conDescuento: 1, montoDescuentos: 3 });
  });

  it('recibe eventos de control una sola vez, cambia claves desde la caja y entrega órdenes de cierre', async () => {
    const ev = { id: 'e1', tipo: 'retiro', momento: '2026-12-11T10:00:00-06:00', usuario: 'Ana López', autorizadoPor: 'Sandra Gómez', monto: 20, detalle: { concepto: 'Sangría' } };
    expect((await api().post('/api/v1/sync/eventos').set(CAJA).send({ eventos: [ev] }).expect(200)).body.nuevos).toBe(1);
    expect((await api().post('/api/v1/sync/eventos').set(CAJA).send({ eventos: [ev] }).expect(200)).body.nuevos).toBe(0);
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM eventos_control')).rows[0].n).toBe(1);

    await api().post('/api/v1/admin/usuarios').set(ADMIN).send({ nombre: 'Ana López', usuario: 'alopez', rol: 'Cajero', parqueos: ['octava'], clave: '1234' }).expect(201);
    await api().post('/api/v1/sync/clave').set(CAJA).send({ usuario: 'alopez', actual: '0000', nueva: 'Cajera2026' }).expect(400);
    await api().post('/api/v1/sync/clave').set(CAJA).send({ usuario: 'alopez', actual: '1234', nueva: 'Cajera2026' }).expect(200);
    await api().post('/api/v1/auth/login').set(ADMIN).send({ usuario: 'alopez', clave: 'Cajera2026' }).expect(200);

    await api().post('/api/v1/admin/cajas/no-existe/cerrar-turno').set(ADMIN).expect(404);
    await api().post('/api/v1/admin/cajas/octava-1/cerrar-turno').set(ADMIN).expect(201);
    await api().post('/api/v1/admin/cajas/octava-1/cerrar-turno').set(ADMIN).expect(201);
    const estado = { turno: { cajero: 'Ana López', abiertoEn: '2026-12-11T06:00:00-06:00', documentos: 0, total: 0 }, colaContingencia: 0, vehiculosDentro: 0, placasDentro: [] };
    const e1 = await api().post('/api/v1/sync/estado').set(CAJA).send(estado).expect(200);
    expect(e1.body.comandos).toEqual([expect.objectContaining({ tipo: 'cerrar_turno', creadoPor: 'Sandra Gómez' })]);
    await api().post(`/api/v1/sync/comandos/${e1.body.comandos[0].id}/ejecutado`).set(CAJA).expect(200);
    expect((await api().post('/api/v1/sync/estado').set(CAJA).send(estado).expect(200)).body.comandos).toEqual([]);
  });

  it('guarda el cierre con movimientos, arqueo y deja pendiente de revisión si hay diferencia', async () => {
    const turno = {
      id: randomUUID(), cajero: 'Ana López', abiertoEn: '2026-12-11T06:00:00-06:00', cerradoEn: '2026-12-11T14:00:00-06:00', fondo: 25, documentos: 10, totalVentas: 30,
      totalEfectivo: 25, totalTarjeta: 5, declarado: 29, diferencia: -1, contingenciaTraspasada: 0, autorizadoPor: null,
      retiros: 20, ingresos: 0, egresos: 0, devoluciones: 0, fondoQueda: 20, arqueo: { b5: 1, b1: 4 }, justificacion: 'Faltó $1 de cambio', cerradoPor: null,
    };
    await api().post('/api/v1/sync/turnos').set(CAJA).send({ turnos: [turno] }).expect(200);
    const fila = (await pool.query('SELECT retiros, fondo_queda, justificacion, revision_estado FROM turnos WHERE id = $1', [turno.id])).rows[0];
    expect(fila).toMatchObject({ justificacion: 'Faltó $1 de cambio', revision_estado: 'pendiente' });
    expect(Number(fila.retiros)).toBe(20);
  });
});

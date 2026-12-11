import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { newDb } from 'pg-mem';
import type { Pool } from 'pg';
import request from 'supertest';
import { AlertasService } from '../src/alertas/alertas';
import { AppModule } from '../src/app.module';
import { fechaLocal } from '../src/comun/fechas';
import { leerConfig } from '../src/config';
import { migrar } from '../src/db/db';
import { MotorDteSimulado } from '../src/dte/motor-dte';
import { rangoPeriodo, tramo } from '../src/mensual/mensual';

const CAJA = { 'x-caja-id': 'octava-1', 'x-caja-key': 'clave-octava' };
const SUP = { 'x-admin-key': 'clave-admin', 'x-usuario': encodeURIComponent('Sandra Gómez') };
const FECHA = '2026-11-10';

describe('cierre diario, mes y alertas', () => {
  let app: INestApplication;
  let pool: Pool;
  const api = () => request(app.getHttpServer());

  beforeEach(async () => {
    const { Pool: PoolMem } = newDb().adapters.createPg();
    pool = new PoolMem() as unknown as Pool;
    await migrar(pool);
    const config = leerConfig({ ADMIN_API_KEY: 'clave-admin', CAJAS: 'octava-1:octava:clave-octava' });
    const mod = await Test.createTestingModule({ imports: [AppModule.con(config, pool, new MotorDteSimulado())] }).compile();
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
    entrada: `${FECHA}T09:00:00-06:00`,
    salida: `${FECHA}T10:30:00-06:00`,
    boletoPerdido: false,
    total: 2,
    formaPago: 'efectivo',
    cajero: 'Ana López',
    ...extra,
  });
  const turno = (extra: Record<string, unknown> = {}) => ({
    id: randomUUID(), cajero: 'Ana López', abiertoEn: `${FECHA}T06:00:00-06:00`, cerradoEn: `${FECHA}T14:00:00-06:00`, fondo: 25, documentos: 3, totalVentas: 6,
    totalEfectivo: 4, totalTarjeta: 2, declarado: 29, diferencia: 0, contingenciaTraspasada: 0, autorizadoPor: null,
    retiros: 0, ingresos: 0, egresos: 0, devoluciones: 0, fondoQueda: 25, arqueo: null, justificacion: null, cerradoPor: null,
    ...extra,
  });
  const estado = (turnoAbierto: { cajero: string; abiertoEn: string } | null = null, extra: Record<string, unknown> = {}) => ({
    turno: turnoAbierto ? { ...turnoAbierto, documentos: 0, total: 0 } : null, colaContingencia: 0, vehiculosDentro: 0, placasDentro: [], ...extra,
  });

  it('consolida la jornada, bloquea con pendientes y aprueba con depósito y lote conciliados', async () => {
    for (const v of [venta(), venta(), venta({ formaPago: 'tarjeta_credito', tarjeta: { marca: 'Visa', ultimos4: '4242', autorizacion: 'ABC123' } })]) {
      await api().post('/api/v1/sync/ventas').set(CAJA).send({ ventas: [{ ...v, dte: { numeroControl: `DTE-01-S002P001-${String(Math.random()).slice(2, 17).padStart(15, '0')}`, codigoGeneracion: randomUUID(), sello: 'S', estado: 'sellado' } }] }).expect(200);
    }
    const t1 = turno({ declarado: 28, diferencia: -1, justificacion: 'Faltó un dólar de cambio' });
    const t2 = turno({ id: randomUUID(), cajero: 'Carlos Méndez', abiertoEn: `${FECHA}T14:00:00-06:00`, cerradoEn: `${FECHA}T22:00:00-06:00`, declarado: 25, totalVentas: 0, totalEfectivo: 0, totalTarjeta: 0, retiros: 10, fondoQueda: 20 });
    await api().post('/api/v1/sync/turnos').set(CAJA).send({ turnos: [t1, t2] }).expect(200);
    await api().post('/api/v1/sync/estado').set(CAJA).send(estado({ cajero: 'José Rivas', abiertoEn: `${FECHA}T22:00:00-06:00` })).expect(200);

    let d = (await api().get(`/api/v1/cierre-diario?fecha=${FECHA}&parqueo=octava`).set(SUP).expect(200)).body.parqueos[0];
    expect(d.ventas).toMatchObject({ documentos: 3, total: 6, efectivo: 4, tarjeta: 2 });
    // 28 - 25 + 0 (Ana) + 25 - 20 + 10 (Carlos) = 18
    expect(d.efectivo).toMatchObject({ aDepositar: 18, depositado: 0, diferencias: -1 });
    expect(d.bloqueos.join(' ')).toMatch(/turno\(s\) abierto/);
    expect(d.bloqueos.join(' ')).toMatch(/sin revisar/);
    await api().post('/api/v1/cierre-diario/aprobar').set(SUP).send({ parqueoId: 'octava', fecha: FECHA }).expect(409);

    // La caja cierra el turno; el supervisor revisa la diferencia.
    await api().post('/api/v1/sync/estado').set(CAJA).send(estado()).expect(200);
    await api().post(`/api/v1/cierre-diario/turnos/${t1.id}/revision`).set(SUP).send({ estado: 'observado' }).expect(400);
    await api().post(`/api/v1/cierre-diario/turnos/${t1.id}/revision`).set(SUP).send({ estado: 'aprobado', comentario: 'Justificación aceptada' }).expect(200);

    await api().post('/api/v1/cierre-diario/depositos').set(SUP).send({ parqueoId: 'octava', fecha: FECHA, banco: 'Banco Agrícola', boleta: '778899', monto: 17, fechaDeposito: '2026-11-09' }).expect(400);
    const dep = await api().post('/api/v1/cierre-diario/depositos').set(SUP).send({ parqueoId: 'octava', fecha: FECHA, banco: 'Banco Agrícola', boleta: '778899', monto: 17, fechaDeposito: '2026-11-11' }).expect(201);
    await api().post('/api/v1/cierre-diario/lotes').set(SUP).send({ parqueoId: 'octava', fecha: FECHA, terminal: 'POS-1', lote: '0012', monto: 2 }).expect(201);
    d = (await api().get(`/api/v1/cierre-diario?fecha=${FECHA}&parqueo=octava`).set(SUP).expect(200)).body.parqueos[0];
    expect(d.bloqueos).toEqual([]);
    expect(d.efectivo.diferenciaDeposito).toBe(-1);
    expect(d.tarjetas).toEqual({ vendido: 2, lotes: 2, diferencia: 0 });

    // Con diferencia en el depósito, exige comentario.
    await api().post('/api/v1/cierre-diario/aprobar').set(SUP).send({ parqueoId: 'octava', fecha: FECHA }).expect(400);
    const ok = await api().post('/api/v1/cierre-diario/aprobar').set(SUP).send({ parqueoId: 'octava', fecha: FECHA, comentario: 'Faltante de $1 de Ana, ya descontado' }).expect(200);
    expect(ok.body.cierre).toMatchObject({ estado: 'aprobado', aprobadoPor: 'Sandra Gómez' });
    await api().delete(`/api/v1/cierre-diario/depositos/${dep.body.id}`).set(SUP).expect(409);
    await api().post('/api/v1/cierre-diario/reabrir').set(SUP).send({ parqueoId: 'octava', fecha: FECHA, motivo: 'x' }).expect(400);
    const re = await api().post('/api/v1/cierre-diario/reabrir').set(SUP).send({ parqueoId: 'octava', fecha: FECHA, motivo: 'Se encontró otra boleta' }).expect(200);
    expect(re.body.cierre.estado).toBe('reabierto');
    await api().delete(`/api/v1/cierre-diario/depositos/${dep.body.id}`).set(SUP).expect(200);
    const est = await api().get(`/api/v1/cierre-diario/estado?desde=2026-11-01&hasta=2026-11-30`).set(SUP).expect(200);
    expect(est.body.parqueos.find((p: { id: string }) => p.id === 'octava')).toMatchObject({ aprobados: [], pendientes: [FECHA] });
  });

  it('arma libro de contribuyentes, F-07, anexos y partida cuadrada; cierra y reabre el período', async () => {
    const cli = await api().post('/api/v1/oficina/clientes').set(SUP).send({ nombre: 'Comercial El Roble', tipo: 'Jurídico', nit: '0614-010190-101-1', nrc: '12345-6' }).expect(201);
    const se = await api().post('/api/v1/oficina/clientes').set(SUP).send({ nombre: 'Vigilancia (sujeto excluido)', tipo: 'Sujeto excluido', nit: '0614-300790-104-8' }).expect(201);
    const periodo = fechaLocal(Date.now()).slice(0, 7);
    const hoy = fechaLocal(Date.now());
    const enHoy = (h: string) => `${hoy}T${h}:00-06:00`;
    await api().post('/api/v1/dte/consumidor-final').set(CAJA).send(venta({ entrada: enHoy('09:00'), salida: enHoy('10:30') })).expect(200);
    await api().post('/api/v1/dte/consumidor-final').set(CAJA).send(venta({ entrada: enHoy('09:00'), salida: enHoy('10:30'), tipoDte: '03', clienteId: cli.body.id, formaPago: 'mixto', montoTarjeta: 1, tarjeta: { marca: 'Visa', ultimos4: '1111', autorizacion: 'XYZ999' } })).expect(200);
    const ccf = await api().post('/api/v1/oficina/documentos').set(SUP).send({ tipo: 'CCF', parqueoId: 'octava', clienteId: cli.body.id, descripcion: 'Vales de estacionamiento', cantidad: 10, precioUnitario: 1 }).expect(201);
    await api().post('/api/v1/oficina/documentos').set(SUP).send({ tipo: 'NC', parqueoId: 'octava', clienteId: cli.body.id, descripcion: 'Vales no usados', cantidad: 2, precioUnitario: 1, documentoRelacionado: ccf.body.numeroControl }).expect(201);
    await api().post('/api/v1/oficina/documentos').set(SUP).send({ tipo: 'FSE', parqueoId: 'octava', clienteId: se.body.id, descripcion: 'Vigilancia nocturna', cantidad: 1, precioUnitario: 300 }).expect(201);

    const libro = (await api().get(`/api/v1/mensual/libro-contribuyentes?periodo=${periodo}`).set(SUP).expect(200)).body.filas;
    expect(libro.map((f: { origen: string; tipo: string }) => `${f.origen}:${f.tipo}`).sort()).toEqual(['caja:CCF', 'oficina:CCF', 'oficina:NC']);
    expect(libro.find((f: { tipo: string }) => f.tipo === 'NC').total).toBeLessThan(0);

    const f07 = (await api().get(`/api/v1/mensual/f07?periodo=${periodo}&parqueo=octava`).set(SUP).expect(200)).body.parqueos[0];
    expect(f07.consumidorFinal.documentos).toBe(1);
    expect(f07.contribuyentes.documentos).toBe(2);
    expect(f07.sujetosExcluidos).toEqual({ documentos: 1, total: expect.any(Number) });
    expect(f07.aviso).toMatch(/contador/);

    const anexo = (await api().get(`/api/v1/mensual/anexo?periodo=${periodo}&tipo=contribuyentes`).set(SUP).expect(200)).body.csv as string;
    expect(anexo.split('\r\n')).toHaveLength(4);
    expect(anexo).toContain('12345-6');
    const cf = (await api().get(`/api/v1/mensual/anexo?periodo=${periodo}&tipo=consumidor-final`).set(SUP).expect(200)).body.csv as string;
    expect(cf.split('\r\n')[1]).toMatch(/;01;DTE-01-/);

    const partida = (await api().get(`/api/v1/mensual/partida?periodo=${periodo}&parqueo=octava`).set(SUP).expect(200)).body.partidas[0];
    expect(partida.debe).toBeGreaterThan(0);
    expect(partida.debe).toBeCloseTo(partida.haber, 2);
    await api().put('/api/v1/mensual/cuentas').set(SUP).send({ ingresos: { cuenta: '4101', nombre: 'Ingresos de parqueo' } }).expect(200);
    expect((await api().get(`/api/v1/mensual/partida?periodo=${periodo}&parqueo=octava`).set(SUP).expect(200)).body.partidas[0].lineas).toContainEqual(expect.objectContaining({ cuenta: '4101', concepto: 'ingresos' }));

    // El mes en curso tiene pendientes: solo se cierra forzando con motivo, y entonces bloquea documentos.
    const c1 = await api().post(`/api/v1/mensual/periodos/${periodo}/cerrar`).set(SUP).send({}).expect(409);
    expect(c1.body.pendientes.join(' ')).toMatch(/no termina|sin cierre diario/);
    await api().post(`/api/v1/mensual/periodos/${periodo}/cerrar`).set(SUP).send({ forzar: true, motivo: 'Prueba de cierre' }).expect(200);
    await api().post('/api/v1/oficina/documentos').set(SUP).send({ tipo: 'CCF', parqueoId: 'octava', clienteId: cli.body.id, descripcion: 'Otro', cantidad: 1, precioUnitario: 1 }).expect(409);
    await api().post(`/api/v1/mensual/periodos/${periodo}/reabrir`).set(SUP).send({ motivo: 'Faltó un documento' }).expect(200);
    await api().post('/api/v1/oficina/documentos').set(SUP).send({ tipo: 'CCF', parqueoId: 'octava', clienteId: cli.body.id, descripcion: 'Otro', cantidad: 1, precioUnitario: 1 }).expect(201);
    expect((await api().get('/api/v1/mensual/periodos').set(SUP).expect(200)).body.periodos[0]).toMatchObject({ periodo, estado: 'abierto', motivoReapertura: 'Faltó un documento' });
  });

  it('factura abonados una sola vez por mes y lleva cuentas por cobrar con antigüedad', async () => {
    const cli = await api().post('/api/v1/oficina/clientes').set(SUP).send({ nombre: 'Transportes Lempa', tipo: 'Jurídico', nit: '0614-150305-102-3', nrc: '23456-7', abonado: true }).expect(201);
    const periodo = fechaLocal(Date.now()).slice(0, 7);
    const { desde, hasta } = rangoPeriodo(periodo);
    await api().post('/api/v1/oficina/abonos').set(SUP).send({ clienteId: cli.body.id, placas: ['C123456'], parqueos: ['octava'], espacios: 12, precio: 720, tipoDocumento: 'CCF', descripcion: 'Estacionamiento mensual, 12 espacios', desde, hasta }).expect(201);
    const lista = (await api().get(`/api/v1/mensual/abonos?periodo=${periodo}`).set(SUP).expect(200)).body.abonos;
    expect(lista).toEqual([expect.objectContaining({ facturado: null, precio: 720 })]);
    const f1 = await api().post('/api/v1/mensual/abonos/facturar').set(SUP).send({ periodo }).expect(200);
    expect(f1.body.emitidos).toHaveLength(1);
    const f2 = await api().post('/api/v1/mensual/abonos/facturar').set(SUP).send({ periodo }).expect(200);
    expect(f2.body).toMatchObject({ emitidos: [], omitidos: [expect.objectContaining({ motivo: expect.stringMatching(/Ya facturado/) })] });

    const doc = f1.body.emitidos[0];
    let cxc = (await api().get('/api/v1/mensual/cxc?parqueo=octava').set(SUP).expect(200)).body.parqueos[0];
    expect(cxc.total).toBe(doc.total);
    expect(cxc.tramos[0]).toEqual({ tramo: '0-30', saldo: doc.total });
    await api().post('/api/v1/mensual/cobros').set(SUP).send({ documentoId: doc.id, fecha: fechaLocal(Date.now()), monto: doc.total + 1, forma: 'Transferencia' }).expect(400);
    const pago = await api().post('/api/v1/mensual/cobros').set(SUP).send({ documentoId: doc.id, fecha: fechaLocal(Date.now()), monto: 500, forma: 'Transferencia', referencia: 'TRF-1' }).expect(201);
    expect(pago.body.saldo).toBeCloseTo(doc.total - 500, 2);
    cxc = (await api().get('/api/v1/mensual/cxc?parqueo=octava').set(SUP).expect(200)).body.parqueos[0];
    expect(cxc.documentos[0]).toMatchObject({ cobrado: 500, cliente: 'Transportes Lempa' });
    expect((await api().get(`/api/v1/mensual/cxc/${doc.id}/cobros`).set(SUP).expect(200)).body.cobros).toHaveLength(1);
    expect([tramo(0), tramo(31), tramo(61), tramo(91)]).toEqual(['0-30', '31-60', '61-90', '>90']);
  });

  it('arma el reporte de control mensual con eventos de caja', async () => {
    const ev = (tipo: string, monto: number | null, autorizadoPor: string | null = 'Sandra Gómez') => ({ id: randomUUID(), tipo, momento: `${FECHA}T12:00:00-06:00`, usuario: 'Ana López', autorizadoPor, monto, detalle: { motivo: 'prueba' } });
    await api().post('/api/v1/sync/eventos').set(CAJA).send({ eventos: [ev('cortesia', 3), ev('cortesia', 2), ev('boleto_depurado', null), ev('retiro', 20), ev('reimpresion_factura', 2, null)] }).expect(200);
    await api().post('/api/v1/sync/turnos').set(CAJA).send({ turnos: [turno({ declarado: 28, diferencia: -1, justificacion: 'Faltante' }), turno({ id: randomUUID(), declarado: 29.5, diferencia: 0.5, justificacion: 'Sobrante' })] }).expect(200);
    const c = (await api().get('/api/v1/mensual/control?periodo=2026-11&parqueo=octava').set(SUP).expect(200)).body.parqueos[0];
    expect(c.cortesias).toMatchObject({ cantidad: 2, monto: 5 });
    expect(c.depuraciones.cantidad).toBe(1);
    expect(c.retiros).toEqual({ cantidad: 1, monto: 20 });
    expect(c.diferenciasPorCajero).toEqual([{ cajero: 'Ana López', turnos: 2, conDiferencia: 2, faltantes: 1, sobrantes: 0.5, neto: -0.5 }]);
    expect(c.autorizaciones[0]).toEqual({ nombre: 'Sandra Gómez', cantidad: 4 });
  });

  it('crea, notifica y resuelve alertas; registra el seguimiento de fugas', async () => {
    const alertas = app.get(AlertasService);
    const enviadas: string[] = [];
    alertas.usarNotificador({ enviar: async (a) => (enviadas.push(a.tipo), 'correo') });
    await api().post('/api/v1/sync/estado').set(CAJA).send(estado({ cajero: 'Ana López', abiertoEn: new Date(Date.now() - 15 * 3_600_000).toISOString() }, { contingenciaDesde: new Date(Date.now() - 30 * 3_600_000).toISOString(), colaContingencia: 4 })).expect(200);
    await api().post('/api/v1/sync/turnos').set(CAJA).send({ turnos: [turno({ diferencia: -2, declarado: 27, justificacion: 'x', cerradoEn: new Date(Date.now() - 30 * 3_600_000).toISOString(), abiertoEn: new Date(Date.now() - 38 * 3_600_000).toISOString() })] }).expect(200);
    alertas.reloj = () => Date.now() + 11 * 60_000;
    const r = (await api().get('/api/v1/alertas').set(SUP).expect(200)).body;
    expect(r.alertas.map((a: { tipo: string }) => a.tipo).sort()).toEqual(['caja_sin_conexion', 'contingencia', 'diferencias_sin_revisar', 'turno_largo']);
    expect(enviadas.sort()).toEqual(['caja_sin_conexion', 'contingencia', 'diferencias_sin_revisar', 'turno_largo']);
    expect(r.notificacion.whatsapp).toMatch(/Pendiente/);
    // Una segunda evaluación no duplica ni vuelve a notificar.
    await api().get('/api/v1/alertas').set(SUP).expect(200);
    expect(enviadas).toHaveLength(4);
    // La caja vuelve: se resuelve la de conexión.
    alertas.reloj = Date.now;
    await api().post('/api/v1/sync/estado').set(CAJA).send(estado()).expect(200);
    const r2 = (await api().get('/api/v1/alertas').set(SUP).expect(200)).body.alertas;
    expect(r2.filter((a: { resueltaEn: string | null }) => !a.resueltaEn).map((a: { tipo: string }) => a.tipo)).toEqual(['diferencias_sin_revisar']);
    const id = r2.find((a: { resueltaEn: string | null }) => !a.resueltaEn).id;
    await api().post(`/api/v1/alertas/${id}/atender`).set(SUP).send({ comentario: 'Hablé con la cajera' }).expect(200);

    await api().post('/api/v1/fugas/caso').set(SUP).send({ clave: 'octava|P999999|2026-12-10T15:00:00.000Z', estado: 'cerrado' }).expect(400);
    await api().post('/api/v1/fugas/caso').set(SUP).send({ clave: 'octava|P999999|2026-12-10T15:00:00.000Z', estado: 'cerrado', resultado: 'Salió sin pagar', comentario: 'Se notificó a seguridad' }).expect(200);
    const casos = await pool.query('SELECT * FROM casos_fuga');
    expect(casos.rows[0]).toMatchObject({ placa: 'P999999', estado: 'cerrado', resultado: 'Salió sin pagar' });
  });
});

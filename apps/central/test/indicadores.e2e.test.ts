import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { newDb } from 'pg-mem';
import type { Pool } from 'pg';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { estadoLicencia, leerLicencias } from '../src/comun/licencias';
import { leerConfig } from '../src/config';
import { migrar } from '../src/db/db';
import { sembrarDemo } from '../src/demo/semilla';
import { MotorDteSimulado } from '../src/dte/motor-dte';
import { calcularIndicadores, DEFINICIONES, evaluar, type DatosIndicadores } from '../src/reportes/indicadores';
import type { FilaReporte } from '../src/ventas/ventas.repository';

const ADMIN = { 'x-admin-key': 'clave-admin' };
const T = (iso: string) => Date.parse(iso);

describe('licencias de módulos adicionales', () => {
  it('lee parqueos con y sin vencimiento', () => {
    expect(leerLicencias('octava:2027-12-31; cruzroja')).toEqual([
      { parqueoId: 'octava', vence: '2027-12-31' },
      { parqueoId: 'cruzroja', vence: null },
    ]);
    expect(leerLicencias(undefined)).toEqual([]);
    expect(() => leerLicencias('octava:31/12/2027')).toThrow(/AAAA-MM-DD/);
  });

  it('una licencia vencida o ausente no está activa', () => {
    const l = leerLicencias('octava:2026-12-31');
    expect(estadoLicencia(l, 'octava', '2026-12-31')).toEqual({ activa: true, vence: '2026-12-31', vencida: false });
    expect(estadoLicencia(l, 'octava', '2027-01-01')).toEqual({ activa: false, vence: '2026-12-31', vencida: true });
    expect(estadoLicencia(l, 'cruzroja', '2026-12-01').activa).toBe(false);
  });
});

describe('cálculo de indicadores', () => {
  const fila = (extra: Partial<FilaReporte> = {}): FilaReporte => ({
    parqueoId: 'octava', cajaId: 'octava-1', fecha: '2026-12-10', tipo: 'liviano', cajero: 'Ana', placa: 'P100001', formaPago: 'efectivo',
    montoTarjeta: null, descuento: null, subtotal: 3, tipoDte: '01', cliente: null, anulada: false, codigoGeneracion: 'X',
    entrada: T('2026-12-10T08:00:00-06:00'), salida: T('2026-12-10T10:00:00-06:00'), total: 3, gravada: 2.65, iva: 0.35,
    boletoPerdido: false, observada: false, contingencia: false, transmitidaEn: null, pendiente: false, numeroControl: 'DTE-1', ...extra,
  });
  const base = (extra: Partial<DatosIndicadores> = {}): DatosIndicadores => ({
    parqueoId: 'octava', desde: '2026-12-10', hasta: '2026-12-10', capacidad: 4,
    ventas: [
      fila(),
      fila({ placa: 'P100002', formaPago: 'tarjeta_credito', total: 6, boletoPerdido: true }),
      fila({ placa: 'P100003', contingencia: true, transmitidaEn: T('2026-12-10T12:00:00-06:00') }),
      fila({ placa: 'P100004', anulada: true }),
    ],
    turnos: [
      { cajero: 'Ana', diferencia: -1.5, abiertoEn: T('2026-12-10T06:00:00-06:00'), cerradoEn: T('2026-12-10T14:00:00-06:00'), cerradoPor: null },
      { cajero: 'Luis', diferencia: 0, abiertoEn: T('2026-12-10T14:00:00-06:00'), cerradoEn: T('2026-12-10T20:00:00-06:00'), cerradoPor: 'admin' },
    ],
    eventos: [{ tipo: 'retiro', momento: T('2026-12-10T09:00:00-06:00'), usuario: 'Ana', monto: 40 }, { tipo: 'boleto_corregido', momento: T('2026-12-10T09:00:00-06:00'), usuario: 'Ana', monto: null }, { tipo: 'cortesia', momento: T('2026-12-10T09:00:00-06:00'), usuario: 'Ana', monto: 3 }],
    camaras: [
      { camara: 'entrada', placa: 'P100001', momento: T('2026-12-10T07:59:52-06:00') },
      { camara: 'entrada', placa: 'P100002', momento: T('2026-12-10T07:59:56-06:00') },
      { camara: 'salida', placa: 'P100001', momento: T('2026-12-10T09:59:30-06:00') },
    ],
    cierresDiarios: [{ fecha: '2026-12-10', estado: 'aprobado', aprobadoEn: T('2026-12-11T09:00:00-06:00'), reabierto: false, resumen: { efectivo: { aDepositar: 9, depositado: 9 }, tarjetas: { vendido: 6, lotes: 6 } } }],
    alertas: [],
    documentos: [],
    cobros: [],
    abonosActivos: [],
    periodos: [],
    fugas: 1,
    ahora: T('2026-12-10T23:59:59-06:00'),
    ...extra,
  });
  const por = (d: DatosIndicadores) => Object.fromEntries(calcularIndicadores(d).map((i) => [i.id, i]));

  it('devuelve los 35 indicadores del mapa BPMN', () => {
    const r = calcularIndicadores(base());
    expect(r).toHaveLength(35);
    expect(new Set(r.map((i) => i.id)).size).toBe(35);
    expect(DEFINICIONES.map((d) => d.id)).toEqual(r.map((i) => i.id));
  });

  it('calcula entrada, salida, contingencia y caja sobre un parqueo', () => {
    const i = por(base());
    expect(i['ENT-01']).toMatchObject({ valor: 66.7, detalle: '2 de 3 entradas en 1 días con cámara' }); // las anuladas no cuentan
    expect(i['ENT-02']!.valor).toBe(6); // mediana de 8 s y 4 s
    expect(i['ENT-03']!.valor).toBe(75); // 3 vehículos a la vez en 4 espacios
    expect(i['SAL-01']!.valor).toBe(30);
    expect(i['SAL-02']!.valor).toBe(4);
    expect(i['SAL-04']!.valor).toBe(20); // $3 de cortesía sobre $12 cobrados + $3
    expect(i['SAL-05']!.valor).toBe(33.3);
    expect(i['SAL-06']!.valor).toBe(66.7);
    expect(i['CON-01']!.valor).toBe(33.3);
    expect(i['CON-02']!.valor).toBe(2);
    expect(i['CAJ-01']!.valor).toBe(50);
    expect(i['CAJ-02']).toMatchObject({ valor: -1.5, desglose: [{ etiqueta: 'Ana', valor: -1.5 }, { etiqueta: 'Luis', valor: 0 }] });
    expect(i['CAJ-03']!.valor).toBe(25);
    expect(i['DIA-01']).toMatchObject({ valor: 100, estado: 'cumple' });
    expect(i['DIA-02']!.valor).toBe(100);
    expect(i['DIA-04']).toMatchObject({ valor: 1, estado: 'atencion' });
    expect(i['MES-02']).toMatchObject({ valor: 1, estado: 'atencion' });
  });

  it('marca sin dato lo que todavía no se puede medir', () => {
    const i = por(base());
    expect(i['APE-01']!.estado).toBe('sin_dato');
    expect(i['MES-03']!.estado).toBe('sin_dato');
    expect(por(base({ camaras: [] }))['ENT-01']!.estado).toBe('sin_dato');
  });

  it('evalúa la meta con su tolerancia', () => {
    const d = DEFINICIONES.find((x) => x.id === 'ENT-01')!;
    expect([evaluar(d, 95), evaluar(d, 85), evaluar(d, 60), evaluar(d, null)]).toEqual(['cumple', 'atencion', 'fuera', 'sin_dato']);
    expect(evaluar(DEFINICIONES.find((x) => x.id === 'SAL-02')!, 3.4)).toBe('referencia');
  });

  it('nunca mezcla ventas de otro parqueo', () => {
    const d = base();
    d.ventas.push({ ...d.ventas[0]!, parqueoId: 'cruzroja', total: 1000 });
    expect(por(d)['SAL-02']!.valor).toBe(4);
  });
});

describe('API del módulo Indicadores', () => {
  let app: INestApplication;

  const levantar = async (licencia?: string) => {
    const { Pool: PoolMem } = newDb().adapters.createPg();
    const pool = new PoolMem() as unknown as Pool;
    await migrar(pool);
    await sembrarDemo(pool, { dias: 12, hoy: new Date('2026-12-12T12:00:00-06:00') });
    const config = leerConfig({ ADMIN_API_KEY: 'clave-admin', CAJAS: 'octava-1:octava:k1;cruzroja-1:cruzroja:k2', ...(licencia ? { MODULO_INDICADORES: licencia } : {}) });
    const mod = await Test.createTestingModule({ imports: [AppModule.con(config, pool, new MotorDteSimulado())] }).compile();
    app = mod.createNestApplication({ logger: false });
    app.setGlobalPrefix('api/v1');
    await app.init();
  };

  afterEach(() => app?.close());

  it('sin licencia no entrega datos de ningún parqueo', async () => {
    await levantar();
    const lic = await request(app.getHttpServer()).get('/api/v1/reportes/indicadores/licencia').set(ADMIN).expect(200);
    expect(lic.body.parqueos.map((p: { activa: boolean }) => p.activa)).toEqual([false, false]);
    const r = await request(app.getHttpServer()).get('/api/v1/reportes/indicadores?desde=2026-12-01&hasta=2026-12-11').set(ADMIN).expect(200);
    expect(r.body.parqueos.every((p: { indicadores: unknown }) => p.indicadores === null)).toBe(true);
  }, 60_000);

  it('con licencia en un parqueo, calcula solo ese parqueo y por separado', async () => {
    await levantar('octava:2099-12-31');
    await request(app.getHttpServer()).get('/api/v1/reportes/indicadores?desde=2026-12-01&hasta=2026-12-11').expect(401);
    const r = await request(app.getHttpServer()).get('/api/v1/reportes/indicadores?desde=2026-12-01&hasta=2026-12-11').set(ADMIN).expect(200);
    const [octava, cruz] = r.body.parqueos;
    expect(octava).toMatchObject({ parqueo: { id: 'octava' }, activa: true, vence: '2099-12-31' });
    expect(octava.indicadores).toHaveLength(35);
    const v = Object.fromEntries(octava.indicadores.map((i: { id: string; valor: number | null }) => [i.id, i.valor]));
    expect(v['SAL-02']).toBeGreaterThan(0);
    expect(v['ENT-01']).toBeGreaterThan(85);
    expect(v['ENT-02']).toBeGreaterThan(2);
    expect(v['SAL-01']).toBeGreaterThan(15);
    expect(cruz).toMatchObject({ parqueo: { id: 'cruzroja' }, activa: false, indicadores: null });
    const solo = await request(app.getHttpServer()).get('/api/v1/reportes/indicadores?desde=2026-12-01&hasta=2026-12-11&parqueo=cruzroja').set(ADMIN).expect(200);
    expect(solo.body.parqueos).toHaveLength(1);
    const cat = await request(app.getHttpServer()).get('/api/v1/reportes/indicadores/catalogo').set(ADMIN).expect(200);
    expect(cat.body.indicadores).toHaveLength(35);
  }, 60_000);
});

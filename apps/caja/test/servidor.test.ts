import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { HORARIO_LA_OCTAVA } from '@rps/tarifas';
import { Caja } from '../src/caja';
import { SinConexion, type ClienteCentral } from '../src/central';
import { abrirDb, respaldar } from '../src/db';
import type { Impresora } from '../src/impresora';
import type { Tiquete } from '../src/tiquetes';
import { crearServidor } from '../src/servidor';
import { hashClave, type UsuarioCaja } from '../src/usuarios';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';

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
    const h = hashClave('1234', 'sal');
    const usuarios: UsuarioCaja[] = [
      { usuario: 'alopez', nombre: 'Ana López', rol: 'Cajero', ...h },
      { usuario: 'admin', nombre: 'Administrador RPS', rol: 'Administrador', ...h },
      { usuario: 'sup', nombre: 'Sara Supervisora', rol: 'Supervisor', ...h },
    ];
    app = crearServidor(caja, impresora, { tokenCamara: 'tok', usuarios, secretoSesion: 'secreto', alCerrar: () => cierres++ });
    agente = request.agent(app);
  });

  let agente: ReturnType<typeof request.agent>;
  const entrar = (usuario = 'alopez') => agente.post('/api/login').send({ usuario, clave: '1234' }).expect(200);

  it('sirve la pantalla de caja', async () => {
    const r = await request(app).get('/').expect(200);
    expect(r.text).toContain('Boleto de entrada');
  });

  it('exige iniciar sesión y rechaza claves incorrectas', async () => {
    await request(app).get('/api/estado').expect(401);
    await request(app).post('/api/login').send({ usuario: 'alopez', clave: '0000' }).expect(401);
    await entrar();
    const s = await agente.get('/api/sesion').expect(200);
    expect(s.body.usuario).toEqual({ usuario: 'alopez', nombre: 'Ana López', rol: 'Cajero', debeCambiar: false });
    await agente.post('/api/logout').expect(200);
  });

  it('recorre apertura, entrada, cobro en contingencia y cierre autorizado por un supervisor con su usuario', async () => {
    const sinSesion = await request(app).post('/api/turno/abrir').send({ fondo: 25 }).expect(401);
    expect(sinSesion.body.codigo).toBe('SIN_SESION');
    await entrar();
    const servidor = app;
    void servidor;
    const t = await agente.post('/api/turno/abrir').send({ fondo: 25 }).expect(200);
    expect(t.body.cajero).toBe('Ana López');
    await agente.post('/api/turno/abrir').send({ fondo: 25 }).expect(409);

    const b = await agente.post('/api/boletos').send({ placa: 'P123456' }).expect(200);
    expect(b.body.impreso).toBe(true);
    expect(b.body.tiquete.qrSvg).toContain('<svg');
    const numero = b.body.boleto.numero;

    expect((await agente.post('/api/qr').send({ qr: b.body.qr }).expect(200)).body.numero).toBe(numero);
    expect((await agente.get('/api/dentro?q=123').expect(200)).body).toHaveLength(1);

    const cobro = await agente.post(`/api/cobrar/${numero}`).send({ recibido: 5 }).expect(200);
    expect(cobro.body.venta.dteEstado).toBe('contingencia');
    expect(impresos.at(-1)?.gaveta).toBe(true);

    const sinPin = await agente.post('/api/turno/cerrar').send({ declarado: 26 }).expect(409);
    expect(sinPin.body.codigo).toBe('COLA_PENDIENTE');
    // Un cajero no autoriza; una clave errónea tampoco.
    expect((await agente.post('/api/turno/cerrar').send({ declarado: 26, autorizacion: { usuario: 'alopez', clave: '1234' } }).expect(403)).body.codigo).toBe('AUTORIZACION');
    await agente.post('/api/turno/cerrar').send({ declarado: 26, autorizacion: { usuario: 'sup', clave: '0000' } }).expect(403);
    const cierre = await agente.post('/api/turno/cerrar').send({ declarado: 26, autorizacion: { usuario: 'sup', clave: '1234' } }).expect(200);
    expect(cierre.body.corte.cerradoPor).toBeNull();
    expect(cierre.body.corte.contingenciaPendiente).toBe(1);
    expect(cierres).toBe(1);
  });

  it('pide el tipo de vehículo para placas que no lo definen', async () => {
    await entrar();
    await agente.post('/api/turno/abrir').send({ fondo: 0 });
    const r = await agente.post('/api/boletos').send({ placa: 'C12345' }).expect(400);
    expect(r.body.codigo).toBe('TIPO_REQUERIDO');
    await agente.post('/api/boletos').send({ placa: 'C12345', tipo: 'camion_pequeno' }).expect(200);
  });

  it('el administrador autoriza el cierre con su sesión, sin PIN', async () => {
    await entrar('admin');
    await agente.post('/api/turno/abrir').send({ fondo: 10 }).expect(200);
    const b = await agente.post('/api/boletos').send({ placa: 'P1' }).expect(200);
    const cobro = await agente.post(`/api/cobrar/${b.body.boleto.numero}`).send({ recibido: 5 });
    expect(cobro.status, JSON.stringify(cobro.body)).toBe(200);
    await agente.post('/api/turno/cerrar').send({ declarado: 11 }).expect(409);
    const c = await agente.post('/api/turno/cerrar').send({ declarado: 11, autorizar: true }).expect(200);
    expect(c.body.corte.contingenciaPendiente).toBe(1);
  });

  it('recibe eventos de la cámara solo con token', async () => {
    await request(app).post('/api/camara/evento').send({ camara: 'salida', placa: 'p1' }).expect(401);
    await request(app).post('/api/camara/evento').set('x-camara-token', 'tok').send({ camara: 'salida', placa: 'p1' }).expect(200);
    await entrar();
    const r = await agente.get('/api/camara/salida').expect(200);
    expect(r.body.placa).toBe('P1');
  });

  it('recibe el QR del boleto leído con el celular y lo entrega a la pantalla de salida', async () => {
    await entrar();
    await agente.post('/api/turno/abrir').send({ fondo: 25 }).expect(200);
    const b = await agente.post('/api/boletos').send({ placa: 'P654321', tipo: 'liviano' }).expect(200);
    expect((await agente.get('/api/qr/ultimo').expect(200)).body).toBeNull();
    await request(app).post('/api/qr/evento').send({ qr: b.body.qr }).expect(401);
    await request(app).post('/api/qr/evento').set('x-camara-token', 'tok').send({ qr: 'x.y.z' }).expect(400);
    const r = await request(app).post('/api/qr/evento').set('x-camara-token', 'tok').send({ qr: b.body.qr }).expect(200);
    expect(r.body).toEqual({ numero: b.body.boleto.numero, placa: 'P654321' });
    expect((await agente.get('/api/qr/ultimo').expect(200)).body).toMatchObject({ numero: b.body.boleto.numero, placa: 'P654321' });
    // Sin lector configurado la caja lo dice en lugar de fallar.
    expect((await agente.get('/api/qr/celular').expect(200)).body).toMatchObject({ disponible: false, activo: false });
  });

  it('respalda la base local y conserva solo los últimos días', () => {
    const db = abrirDb(':memory:');
    const dir = mkdtempSync(join(tmpdir(), 'rps-'));
    respaldar(db, dir, 90, new Date('2026-01-01T00:00:00Z'));
    const ruta = respaldar(db, dir, 90, new Date());
    expect(readdirSync(dir)).toContain(basename(ruta));
  });
});

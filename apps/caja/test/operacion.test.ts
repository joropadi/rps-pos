import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { HORARIO_LA_OCTAVA, TARIFAS_RPS_2026 } from '@rps/tarifas';
import { Caja } from '../src/caja';
import { RechazoCentral, SinConexion, type ClienteCentral, type ComandoCaja, type EventoControl, type VentaParaCentral } from '../src/central';
import { abrirDb } from '../src/db';
import type { Impresora } from '../src/impresora';
import { crearServidor } from '../src/servidor';
import { hashClave, type UsuarioCaja } from '../src/usuarios';

const PARQUEO = { id: 'octava', nombre: 'La Octava', establecimiento: 'S002', puntoVenta: 'P001', direccion: 'San Salvador', horario: HORARIO_LA_OCTAVA };

class Central implements ClienteCentral {
  enLinea = true;
  emitidas: VentaParaCentral[] = [];
  sincronizadas: VentaParaCentral[] = [];
  anuladas: { ventaId: string; motivo: string; devolucion: boolean }[] = [];
  eventos: EventoControl[] = [];
  turnos: Record<string, unknown>[] = [];
  comandos: ComandoCaja[] = [];
  ejecutados: string[] = [];
  claves: { usuario: string; nueva: string }[] = [];
  private n = 0;
  private revisar() {
    if (!this.enLinea) throw new SinConexion('sin red');
  }
  async emitirDte(v: VentaParaCentral) {
    this.revisar();
    this.emitidas.push(v);
    this.n++;
    return { numeroControl: `DTE-${v.tipoDte ?? '01'}-S002P001-${String(this.n).padStart(15, '0')}`, codigoGeneracion: `0000000${this.n}-AAAA-BBBB-CCCC-DDDDDDDDDDDD`, sello: `SELLO${this.n}` };
  }
  async sincronizar(vs: VentaParaCentral[]) {
    this.revisar();
    this.sincronizadas.push(...vs);
    return { nuevas: vs.length, duplicadas: 0 };
  }
  async transmitirContingencia(vs: VentaParaCentral[]) {
    this.revisar();
    return vs.map((v) => ({ ventaId: v.id, sello: 'S' }));
  }
  async sincronizarTurnos(ts: unknown[]) {
    this.revisar();
    this.turnos.push(...(ts as Record<string, unknown>[]));
    return {};
  }
  async catalogos() {
    this.revisar();
    return {
      tarifas: TARIFAS_RPS_2026,
      convenios: [
        { id: 'c1', nombre: 'Farmacia San Nicolás', tipo: 'horas_gratis', valor: 1, parqueos: null, activo: true },
        { id: 'c2', nombre: 'Banco 50%', tipo: 'porcentaje', valor: 50, parqueos: ['cruzroja'], activo: true },
      ],
      eventos: [{ id: 'e1', nombre: 'Concierto', parqueos: ['octava'], desde: '2026-12-20T00:00:00-06:00', hasta: '2026-12-20T23:59:00-06:00', montoPorTipo: { moto: 2, liviano: 5, camion_pequeno: 8, camion_grande: 10 }, activo: true }],
      abonados: [{ placa: 'P777777', cliente: 'Grupo Altamirano', hasta: '2026-12-31' }],
      clientes: [{ id: '11111111-1111-4111-8111-111111111111', nombre: 'Distribuidora Uno, S.A. de C.V.', nit: '0614-010101-101-1', nrc: '12345-6' }],
    };
  }
  async enviarEstado() {
    this.revisar();
    const c = this.comandos;
    this.comandos = [];
    return { ok: true, comandos: c };
  }
  async sincronizarEventos(e: EventoControl[]) {
    this.revisar();
    this.eventos.push(...e);
    return {};
  }
  async anularDte(d: { ventaId: string; motivo: string; autorizadoPor: string; devolucion: boolean }) {
    this.revisar();
    if (!this.sincronizadas.some((v) => v.id === d.ventaId) && !this.emitidas.some((v) => v.id === d.ventaId)) throw new RechazoCentral('Venta no encontrada');
    this.anuladas.push(d);
    return { ok: true };
  }
  async cambiarClave(d: { usuario: string; actual: string; nueva: string }) {
    this.revisar();
    this.claves.push({ usuario: d.usuario, nueva: d.nueva });
    return {};
  }
  async comandoEjecutado(id: string) {
    this.ejecutados.push(id);
    return {};
  }
}

describe('operación diaria de la caja', () => {
  let central: Central;
  let ahora: Date;
  let caja: Caja;

  beforeEach(async () => {
    central = new Central();
    ahora = new Date('2026-12-11T09:00:00-06:00');
    caja = new Caja(abrirDb(':memory:'), { cajaId: 'octava-1', parqueo: PARQUEO, secretoQr: 's', central, reloj: () => ahora });
    await caja.actualizarCatalogos();
  });

  const entrarYSalir = async (placa: string, horas = 1.5) => {
    const { boleto } = caja.emitirBoleto({ placa, tipo: 'liviano' });
    ahora = new Date(ahora.getTime() + horas * 3_600_000);
    return boleto.numero;
  };

  it('sugiere el fondo que dejó el turno anterior y pide motivo si se recibe otro', () => {
    caja.abrirTurno('Ana López', 25, { usuario: 'alopez' });
    caja.cerrarTurno({ declarado: 25, fondoQueda: 20 });
    expect(caja.fondoSugerido()).toBe(2000);
    expect(() => caja.abrirTurno('Carlos Méndez', 25)).toThrow(/dejó un fondo de \$20.00/);
    const t = caja.abrirTurno('Carlos Méndez', 25, { usuario: 'cmendez', motivoFondo: 'Tesorería completó el fondo' });
    expect(t.usuario).toBe('cmendez');
    expect(caja.eventosRecientes()[0]).toMatchObject({ tipo: 'fondo_diferente', montoC: 500 });
  });

  it('calcula el efectivo esperado con retiros, ingresos, egresos y pagos mixtos', async () => {
    caja.abrirTurno('Ana López', 25);
    const n1 = await entrarYSalir('P100001');
    await caja.cobrar(n1, { recibido: 5 }); // $2 en efectivo
    const n2 = await entrarYSalir('P100002', 3.5);
    // $4: $1.50 con tarjeta y $2.50 en efectivo.
    expect(caja.cotizar(n2).cobro.total).toBe(4);
    await expect(caja.cobrar(n2, { formaPago: 'mixto', montoTarjeta: 4, tarjeta: { marca: 'Visa', ultimos4: '4242', autorizacion: 'ABC123' } })).rejects.toThrow(/menor que/);
    const mixto = await caja.cobrar(n2, { formaPago: 'mixto', montoTarjeta: 1.5, recibido: 3, tarjeta: { marca: 'Visa', ultimos4: '4242', autorizacion: 'ABC123' } });
    expect(mixto.cambioC).toBe(50);
    expect(mixto.tiquete.texto).toMatch(/Tarjeta de credito\s+\$1.50/);
    expect(central.emitidas.at(-1)).toMatchObject({ formaPago: 'mixto', montoTarjeta: 1.5 });

    expect(() => caja.registrarMovimiento({ tipo: 'retiro', monto: 10, concepto: 'Sangría de media mañana', usuario: 'Ana' })).toThrow(/autorización/);
    expect(() => caja.registrarMovimiento({ tipo: 'retiro', monto: 1000, concepto: 'Sangría grande', usuario: 'Ana', autorizadoPor: 'Sara' })).toThrow(/no alcanza/);
    const r = caja.registrarMovimiento({ tipo: 'retiro', monto: 20, concepto: 'Sangría de media mañana', usuario: 'Ana', autorizadoPor: 'Sara' });
    expect(r.tiquete.texto).toContain('RETIRO PARCIAL');
    caja.registrarMovimiento({ tipo: 'ingreso', monto: 5, concepto: 'Monedas para cambio', usuario: 'Ana' });
    caja.registrarMovimiento({ tipo: 'egreso', monto: 1.25, concepto: 'Compra de rollo de papel', usuario: 'Ana', autorizadoPor: 'Sara' });

    const k = caja.corte();
    // 25 fondo + 2 + 2.50 efectivo + 5 ingreso - 1.25 egreso - 20 retiro = 13.25
    expect(k.esperadoC).toBe(1325);
    expect(k.tarjetaC).toBe(150);
    expect(caja.estado().ventasTurno.enCajaC).toBe(1325);
  });

  it('cierra con arqueo por denominación, justificación de diferencias y fondo que queda', async () => {
    caja.abrirTurno('Ana López', 25);
    await caja.cobrar(await entrarYSalir('P1'), { recibido: 2 });
    // Esperado $27.00: 1×$20 + 1×$5 + 2×$1 = $27
    expect(() => caja.cerrarTurno({ arqueo: { b20: 1, b5: 1, m1: 1 } })).toThrow(/motivo de la diferencia de \$-1.00/);
    expect(() => caja.cerrarTurno({ arqueo: { b20: 1, b5: 1, m1: 2 }, fondoQueda: 30 })).toThrow(/fondo que queda/);
    const { corte, tiquete } = caja.cerrarTurno({ arqueo: { b20: 1, b5: 1, m1: 2 }, fondoQueda: 25 });
    expect(corte.declaradoC).toBe(2700);
    expect(corte.diferenciaC).toBe(0);
    expect(tiquete.texto).toMatch(/Efectivo a depositar\s+\$2.00/);
    expect(tiquete.texto).toContain('ARQUEO');
    await caja.sincronizarTurnos();
    expect(central.turnos[0]).toMatchObject({ fondoQueda: 25, arqueo: { b20: 1, b5: 1, m1: 2 }, justificacion: null });
  });

  it('aplica convenio, cortesía con autorización, evento especial y abonados sin DTE', async () => {
    caja.abrirTurno('Ana López', 25);
    const n1 = await entrarYSalir('P200001', 2.5);
    expect(caja.cotizar(n1, { descuento: { tipo: 'convenio', convenioId: 'c1' } }).cobro.total).toBe(2);
    expect(() => caja.cotizar(n1, { descuento: { tipo: 'convenio', convenioId: 'c2' } })).toThrow(/no está vigente/);
    const v1 = await caja.cobrar(n1, { recibido: 2, descuento: { tipo: 'convenio', convenioId: 'c1' } });
    expect(v1.venta.descuento).toMatchObject({ tipo: 'convenio', nombre: 'Farmacia San Nicolás', monto: 1 });
    expect(v1.tiquete.texto).toMatch(/Descuento Farmacia/);

    const n2 = await entrarYSalir('P200002');
    await expect(caja.cobrar(n2, { descuento: { tipo: 'cortesia', motivo: 'Cliente frecuente' } })).rejects.toThrow(/autorización/);
    await expect(caja.cobrar(n2, { descuento: { tipo: 'cortesia', motivo: 'no' }, autorizadoPor: 'Sara' })).rejects.toThrow(/motivo/);
    const v2 = await caja.cobrar(n2, { descuento: { tipo: 'cortesia', motivo: 'Vehículo de bomberos' }, autorizadoPor: 'Sara' });
    expect(v2.venta).toMatchObject({ totalC: 0, dteEstado: 'sin_dte' });
    expect(v2.tiquete.texto).toContain('Sin valor fiscal');

    const n3 = await entrarYSalir('P777777', 5);
    const v3 = await caja.cobrar(n3, {});
    expect(v3.venta).toMatchObject({ totalC: 0, dteEstado: 'sin_dte', descuento: { tipo: 'abonado', nombre: 'Grupo Altamirano' } });

    // Los cobros sin DTE se sincronizan sin datos de DTE.
    await caja.sincronizar();
    expect(central.sincronizadas.filter((v) => v.sinDte)).toHaveLength(2);
    expect(central.emitidas).toHaveLength(1);

    // Tarifa especial: un monto fijo por vehículo a los que entran ese día.
    ahora = new Date('2026-12-20T18:00:00-06:00');
    const n4 = await entrarYSalir('P200004', 4);
    const q = caja.cotizar(n4);
    expect(q.evento).toBe('Concierto');
    expect(q.cobro.total).toBe(5);

    await caja.sincronizarEventos();
    expect(central.eventos.map((e) => e.tipo)).toEqual(expect.arrayContaining(['convenio', 'cortesia', 'abonado']));
  });

  it('emite crédito fiscal solo con cliente con NRC', async () => {
    caja.abrirTurno('Ana López', 25);
    const n = await entrarYSalir('P300001');
    await expect(caja.cobrar(n, { recibido: 2, tipoDte: '03' })).rejects.toThrow(/cliente con NRC/);
    const v = await caja.cobrar(n, { recibido: 2, tipoDte: '03', clienteId: '11111111-1111-4111-8111-111111111111' });
    expect(v.venta.numeroControl).toMatch(/^DTE-03-/);
    expect(v.tiquete.texto).toContain('COMPROBANTE DE CREDITO FISCAL');
    expect(v.tiquete.texto).toContain('NRC 12345-6');
    expect(central.emitidas.at(-1)).toMatchObject({ tipoDte: '03', clienteId: '11111111-1111-4111-8111-111111111111' });
  });

  it('anula una venta ante Hacienda, devuelve el efectivo y reabre el boleto', async () => {
    caja.abrirTurno('Ana López', 25);
    const n = await entrarYSalir('P400001');
    const { venta } = await caja.cobrar(n, { recibido: 2 });
    await expect(caja.anularVenta(venta.id, { motivo: 'Datos del cliente', autorizadoPor: '', devolucion: true, usuario: 'Ana' })).rejects.toThrow(/autorización/);
    central.enLinea = false;
    await expect(caja.anularVenta(venta.id, { motivo: 'Cobro duplicado', autorizadoPor: 'Sara', devolucion: true, usuario: 'Ana' })).rejects.toThrow(/conexión/);
    central.enLinea = true;
    const r = await caja.anularVenta(venta.id, { motivo: 'Cobro duplicado', autorizadoPor: 'Sara', devolucion: true, usuario: 'Ana' });
    expect(r.devolucionC).toBe(200);
    expect(r.tiquete.texto).toContain('ANULACION DE DOCUMENTO');
    expect(central.anuladas[0]).toMatchObject({ ventaId: venta.id, motivo: 'Cobro duplicado', devolucion: true });
    await expect(caja.anularVenta(venta.id, { motivo: 'Otra vez', autorizadoPor: 'Sara', devolucion: false, usuario: 'Ana' })).rejects.toThrow(/ya está anulada/);
    // El boleto vuelve a estar dentro para cobrarlo bien; la venta anulada no suma y el efectivo cuadra.
    expect(caja.vehiculosDentro().map((b) => b.numero)).toContain(n);
    const k = caja.corte();
    expect(k).toMatchObject({ documentos: 0, totalC: 0, anuladas: { cantidad: 1, totalC: 200 }, devolucionesC: 200, esperadoC: 2500 });
  });

  it('al anular con el vehículo ya fuera cierra el boleto y la placa puede volver a entrar', async () => {
    caja.abrirTurno('Ana López', 25);
    const n = await entrarYSalir('P400002');
    const { venta } = await caja.cobrar(n, { recibido: 2 });
    await caja.anularVenta(venta.id, { motivo: 'Cobro duplicado', autorizadoPor: 'Sara', devolucion: true, vehiculoSalio: true, usuario: 'Ana' });
    expect(caja.vehiculosDentro().map((b) => b.numero)).not.toContain(n);
    expect(caja.emitirBoleto({ placa: 'P400002', tipo: 'liviano' }).boleto.placa).toBe('P400002');
  });

  it('no anula un DTE que sigue en contingencia', async () => {
    caja.abrirTurno('Ana López', 25);
    central.enLinea = false;
    const { venta } = await caja.cobrar(await entrarYSalir('P1'), { recibido: 2 });
    central.enLinea = true;
    await expect(caja.anularVenta(venta.id, { motivo: 'Cobro duplicado', autorizadoPor: 'Sara', devolucion: false, usuario: 'Ana' })).rejects.toThrow(/contingencia/);
  });

  it('anula, depura, corrige y reimprime boletos con motivo y autorización', () => {
    caja.abrirTurno('Ana López', 25);
    const a = caja.emitirBoleto({ placa: 'P500001', tipo: 'liviano' }).boleto;
    const b = caja.emitirBoleto({ placa: 'P500002', tipo: 'liviano' }).boleto;
    const c = caja.emitirBoleto({ placa: 'P500003', tipo: 'liviano' }).boleto;
    expect(() => caja.cerrarBoletoSinCobro(a.numero, { accion: 'anulado', motivo: 'x', autorizadoPor: 'Sara', usuario: 'Ana' })).toThrow(/motivo/);
    caja.cerrarBoletoSinCobro(a.numero, { accion: 'anulado', motivo: 'Placa mal digitada, vehículo no entró', autorizadoPor: 'Sara', usuario: 'Ana' });
    caja.cerrarBoletoSinCobro(b.numero, { accion: 'depurado', motivo: 'No está en el parqueo al hacer inventario', autorizadoPor: 'Sara', usuario: 'Ana' });
    expect(() => caja.cotizar(a.numero)).toThrow(/anulado/);
    expect(() => caja.corregirBoleto(c.numero, { placa: 'P500003', motivo: 'Sin cambio real', autorizadoPor: 'Sara', usuario: 'Ana' })).toThrow(/No hay cambios/);
    const corr = caja.corregirBoleto(c.numero, { placa: 'p500033', tipo: 'moto', motivo: 'Cámara leyó mal la placa', autorizadoPor: 'Sara', usuario: 'Ana' });
    expect(corr.boleto).toMatchObject({ placa: 'P500033', tipo: 'moto' });
    expect(corr.tiquete.texto).toContain('REIMPRESION');
    expect(caja.reimprimirBoleto(c.numero, 'Ana').texto).toContain('P500033');
    expect(caja.vehiculosDentro()).toHaveLength(1);
    expect(caja.eventosRecientes().map((e) => e.tipo)).toEqual(expect.arrayContaining(['boleto_anulado', 'boleto_depurado', 'boleto_corregido', 'reimpresion_boleto']));
  });

  it('avisa la antigüedad de la contingencia (plazo de 72 horas)', async () => {
    caja.abrirTurno('Ana López', 25);
    central.enLinea = false;
    await caja.cobrar(await entrarYSalir('P1'), { recibido: 2 });
    ahora = new Date(ahora.getTime() + 50 * 3_600_000);
    expect(caja.estado().contingencia).toMatchObject({ horas: 50, restantes: 22 });
  });

  it('ejecuta el cierre forzado que ordena el panel', async () => {
    caja.abrirTurno('Ana López', 25);
    await caja.cobrar(await entrarYSalir('P1'), { recibido: 2 });
    central.comandos = [{ id: 'cmd1', tipo: 'cerrar_turno', creadoPor: 'Sara Supervisora' }];
    await caja.enviarEstado();
    expect(caja.turnoAbierto()).toBeNull();
    expect(central.ejecutados).toEqual(['cmd1']);
    await caja.sincronizarTurnos();
    expect(central.turnos[0]).toMatchObject({ cerradoPor: 'Sara Supervisora', diferencia: 0 });
  });
});

describe('servidor: seguridad de la caja', () => {
  let central: Central;
  let app: ReturnType<typeof crearServidor>;
  let usuarios: UsuarioCaja[];
  let reloj = 0;
  let caja: Caja;

  beforeEach(async () => {
    central = new Central();
    reloj = Date.parse('2026-12-11T15:00:00Z');
    caja = new Caja(abrirDb(':memory:'), { cajaId: 'octava-1', parqueo: PARQUEO, secretoQr: 's', central });
    await caja.actualizarCatalogos();
    const h = hashClave('1234', 'sal');
    usuarios = [
      { usuario: 'alopez', nombre: 'Ana López', rol: 'Cajero', ...h },
      { usuario: 'cmendez', nombre: 'Carlos Méndez', rol: 'Cajero', ...h },
      { usuario: 'sup', nombre: 'Sara Supervisora', rol: 'Supervisor', ...h },
      { usuario: 'nuevo', nombre: 'Nuevo Cajero', rol: 'Cajero', ...h, debeCambiar: true },
    ];
    const impresora: Impresora = { imprimir: async () => undefined };
    app = crearServidor(caja, impresora, { tokenCamara: 't', usuarios: () => usuarios, secretoSesion: 's', central, reloj: () => reloj });
  });

  const sesion = async (u: string) => {
    const a = request.agent(app);
    await a.post('/api/login').send({ usuario: u, clave: '1234' }).expect(200);
    return a;
  };

  it('bloquea al usuario 15 minutos tras 5 intentos fallidos', async () => {
    for (let i = 0; i < 4; i++) await request(app).post('/api/login').send({ usuario: 'alopez', clave: 'x' }).expect(401);
    const r = await request(app).post('/api/login').send({ usuario: 'alopez', clave: 'x' }).expect(423);
    expect(r.body.mensaje).toMatch(/bloqueado/);
    // El bloqueo se informa a la central (indicador APE-03).
    expect(caja.eventosRecientes().filter((e) => e.tipo === 'usuario_bloqueado')).toHaveLength(1);
    await request(app).post('/api/login').send({ usuario: 'alopez', clave: '1234' }).expect(423);
    reloj += 16 * 60_000;
    await request(app).post('/api/login').send({ usuario: 'alopez', clave: '1234' }).expect(200);
  });

  it('visor de cámara: consulta el lector de placas y le pasa las imágenes', async () => {
    const { createServer } = await import('node:http');
    const recibidas: number[] = [];
    const lpr = createServer((req, res) => {
      if (req.url === '/lecturas') {
        res.setHeader('content-type', 'application/json');
        return res.end(JSON.stringify({ fuente: 'navegador', camara: 'entrada', fps: 12.5, caja: 'conectada', lecturas: [{ placa: 'P512873', visible: 'P 512-873' }] }));
      }
      let n = 0;
      req.on('data', (c: Buffer) => (n += c.length));
      req.on('end', () => {
        recibidas.push(n);
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ lecturas: [{ caja: [1, 2, 3, 4], placa: 'P512873', visible: 'P 512-873', confianza: 0.99 }], nueva: true }));
      });
    });
    await new Promise<void>((ok) => lpr.listen(0, '127.0.0.1', ok));
    const puerto = (lpr.address() as { port: number }).port;
    const impresora: Impresora = { imprimir: async () => undefined };
    const conLpr = crearServidor(caja, impresora, { tokenCamara: 't', usuarios: () => usuarios, secretoSesion: 's', central, lprUrl: `http://127.0.0.1:${puerto}` });
    await request(conLpr).get('/api/visor/estado').expect(401); // requiere sesión
    const a = request.agent(conLpr);
    await a.post('/api/login').send({ usuario: 'alopez', clave: '1234' }).expect(200);
    expect((await a.get('/api/visor/estado').expect(200)).body).toMatchObject({ disponible: true, fuente: 'navegador', fps: 12.5 });
    const r = await a.post('/api/visor/analizar').set('content-type', 'image/jpeg').send(Buffer.alloc(2048, 1)).expect(200);
    expect(r.body.lecturas[0].placa).toBe('P512873');
    expect(recibidas).toEqual([2048]);
    await new Promise<void>((ok) => lpr.close(() => ok()));
    // Sin lector: lo informa sin romper la caja.
    expect((await a.get('/api/visor/estado').expect(200)).body.disponible).toBe(false);
    expect((await a.post('/api/visor/analizar').set('content-type', 'image/jpeg').send(Buffer.alloc(10, 1)).expect(503)).body.mensaje).toMatch(/lector de placas/);
  });

  it('obliga a cambiar la contraseña inicial antes de operar', async () => {
    const a = await sesion('nuevo');
    expect((await a.get('/api/estado').expect(403)).body.codigo).toBe('DEBE_CAMBIAR');
    await a.post('/api/clave').send({ actual: '1234', nueva: 'corta1' }).expect(400);
    await a.post('/api/clave').send({ actual: '0000', nueva: 'Segura2026' }).expect(401);
    await a.post('/api/clave').send({ actual: '1234', nueva: 'Segura2026', confirmar: 'Segura2026' }).expect(200);
    expect(central.claves).toEqual([{ usuario: 'nuevo', nueva: 'Segura2026' }]);
  });

  it('solo el dueño del turno o un supervisor lo opera', async () => {
    const ana = await sesion('alopez');
    await ana.post('/api/turno/abrir').send({ fondo: 25 }).expect(200);
    const carlos = await sesion('cmendez');
    const r = await carlos.post('/api/boletos').send({ placa: 'P1', tipo: 'liviano' }).expect(403);
    expect(r.body.codigo).toBe('TURNO_AJENO');
    const sara = await sesion('sup');
    await sara.post('/api/boletos').send({ placa: 'P1', tipo: 'liviano' }).expect(200);
  });

  it('pide usuario y contraseña de un supervisor para retiros y anulaciones', async () => {
    const ana = await sesion('alopez');
    await ana.post('/api/turno/abrir').send({ fondo: 25 }).expect(200);
    await ana.post('/api/movimientos').send({ tipo: 'ingreso', monto: 5, concepto: 'Monedas para cambio' }).expect(200);
    await ana.post('/api/movimientos').send({ tipo: 'retiro', monto: 10, concepto: 'Sangría del mediodía' }).expect(403);
    const ok = await ana.post('/api/movimientos').send({ tipo: 'retiro', monto: 10, concepto: 'Sangría del mediodía', autorizacion: { usuario: 'sup', clave: '1234' } }).expect(200);
    expect(ok.body.movimiento.autorizadoPor).toBe('Sara Supervisora (supervisor)');
    const b = await ana.post('/api/boletos').send({ placa: 'P9', tipo: 'liviano' }).expect(200);
    await ana.post(`/api/boletos/${b.body.boleto.numero}/anular`).send({ motivo: 'Emitido por error', autorizacion: { usuario: 'cmendez', clave: '1234' } }).expect(403);
    await ana.post(`/api/boletos/${b.body.boleto.numero}/anular`).send({ motivo: 'Emitido por error', autorizacion: { usuario: 'sup', clave: '1234' } }).expect(200);
    const ventas = await ana.get('/api/ventas').expect(200);
    expect(ventas.body).toEqual([]);
  });
});

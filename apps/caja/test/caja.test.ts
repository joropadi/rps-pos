import { beforeEach, describe, expect, it } from 'vitest';
import { HORARIO_LA_OCTAVA } from '@rps/tarifas';
import { Caja, ErrorCaja } from '../src/caja';
import { SinConexion, type ClienteCentral, type VentaParaCentral } from '../src/central';
import { abrirDb } from '../src/db';
import { aEscPos } from '../src/impresora';

class CentralFalsa implements ClienteCentral {
  enLinea = true;
  emitidas: VentaParaCentral[] = [];
  sincronizadas: VentaParaCentral[] = [];
  contingencia: VentaParaCentral[] = [];
  private n = 0;

  async emitirDte(v: VentaParaCentral) {
    if (!this.enLinea) throw new SinConexion('sin red');
    this.emitidas.push(v);
    this.n++;
    return { numeroControl: `DTE-01-S002P001-${String(this.n).padStart(15, '0')}`, codigoGeneracion: `C0DE${this.n}`, sello: `SELLO${this.n}` };
  }
  async sincronizar(vs: VentaParaCentral[]) {
    if (!this.enLinea) throw new SinConexion('sin red');
    this.sincronizadas.push(...vs);
    return { nuevas: vs.length, duplicadas: 0 };
  }
  async transmitirContingencia(vs: VentaParaCentral[]) {
    if (!this.enLinea) throw new SinConexion('sin red');
    this.contingencia.push(...vs);
    return vs.map((v) => ({ ventaId: v.id, sello: `SELLO-C-${v.boleto}` }));
  }
  turnos: unknown[] = [];
  async sincronizarTurnos(ts: unknown[]) {
    if (!this.enLinea) throw new SinConexion('sin red');
    this.turnos.push(...ts);
    return {};
  }
  async catalogos() {
    if (!this.enLinea) throw new SinConexion('sin red');
    return { tarifas: { ...(await import('@rps/tarifas')).TARIFAS_RPS_2026, boletoPerdido: 3 } };
  }
}

const PARQUEO = {
  id: 'octava',
  nombre: 'La Octava',
  establecimiento: 'S002',
  puntoVenta: 'P001',
  direccion: '8a. Calle Poniente No. 225, San Salvador',
  horario: HORARIO_LA_OCTAVA,
};

describe('Caja', () => {
  let central: CentralFalsa;
  let ahora: Date;
  let caja: Caja;

  const crear = (secreto = 'secreto-octava') =>
    new Caja(abrirDb(':memory:'), { cajaId: 'octava-1', parqueo: PARQUEO, secretoQr: secreto, central, reloj: () => ahora });

  beforeEach(() => {
    central = new CentralFalsa();
    ahora = new Date('2026-12-10T18:30:00-06:00');
    caja = crear();
  });

  it('no emite boletos sin turno abierto', () => {
    expect(() => caja.emitirBoleto({ placa: 'P123456' })).toThrow(ErrorCaja);
  });

  it('no permite dos turnos abiertos', () => {
    caja.abrirTurno('Ana López', 25);
    expect(() => caja.abrirTurno('Carlos Méndez', 25)).toThrow(/Ya hay un turno/);
  });

  describe('entrada', () => {
    beforeEach(() => caja.abrirTurno('Ana López', 25));

    it('numera los boletos por año y asigna el tipo por la placa', () => {
      const a = caja.emitirBoleto({ placa: 'p123456' });
      const b = caja.emitirBoleto({ placa: 'M654321' });
      expect(a.boleto).toMatchObject({ numero: '2026-000001', placa: 'P123456', tipo: 'liviano', entrada: '2026-12-10T18:30:00-06:00' });
      expect(b.boleto).toMatchObject({ numero: '2026-000002', tipo: 'moto' });
      expect(a.tiquete.texto).toContain('BOLETO DE PARQUEO 2026-000001');
    });

    it('reinicia el correlativo al cambiar de año', () => {
      caja.emitirBoleto({ placa: 'P1' });
      ahora = new Date('2027-01-01T07:00:00-06:00');
      expect(caja.emitirBoleto({ placa: 'P2' }).boleto.numero).toBe('2027-000001');
    });

    it('pide el tipo para camiones, placas oficiales y lecturas ambiguas', () => {
      for (const placa of ['C12345', 'N12345', 'MB12345']) {
        try {
          caja.emitirBoleto({ placa });
          expect.fail('debió pedir el tipo');
        } catch (e) {
          expect((e as ErrorCaja).codigo).toBe('TIPO_REQUERIDO');
        }
      }
      expect(caja.emitirBoleto({ placa: 'C12345', tipo: 'camion_grande' }).boleto.tipo).toBe('camion_grande');
    });

    it('no deja dos boletos abiertos para la misma placa', () => {
      caja.emitirBoleto({ placa: 'P123456' });
      expect(() => caja.emitirBoleto({ placa: 'P123456' })).toThrow(/ya tiene el boleto/);
    });

    it('firma el QR y rechaza QR alterados o de otra caja', () => {
      const { qr, boleto } = caja.emitirBoleto({ placa: 'P123456' });
      expect(caja.verificarQr(qr)).toBe(boleto.numero);
      expect(() => caja.verificarQr(qr.replace('P123456', 'P999999'))).toThrow(/no es válido/);
      expect(() => crear('otro-secreto').verificarQr(qr)).toThrow(/no es válido/);
    });
  });

  describe('salida y cobro', () => {
    beforeEach(() => caja.abrirTurno('Ana López', 25));

    it('cobra con tarifa por tramos y emite el DTE en línea', async () => {
      const { boleto } = caja.emitirBoleto({ placa: 'P123456' });
      ahora = new Date('2026-12-10T20:10:00-06:00');
      const r = await caja.cobrar(boleto.numero, { recibido: 5 });
      expect(r.venta).toMatchObject({ totalC: 300, gravadaC: 265, ivaC: 35, dteEstado: 'sellado', sello: 'SELLO1', sincronizada: true });
      expect(r.cambioC).toBe(200);
      expect(r.tiquete.texto).toContain('FACTURA ELECTRONICA');
      expect(central.emitidas[0]).toMatchObject({ boleto: boleto.numero, total: 3, salida: '2026-12-10T20:10:00-06:00' });
      expect(caja.vehiculosDentro()).toHaveLength(0);
    });

    it('cobra el recargo por boleto perdido', async () => {
      const { boleto } = caja.emitirBoleto({ placa: 'P123456' });
      ahora = new Date('2026-12-10T18:50:00-06:00');
      const r = await caja.cobrar(boleto.numero, { recibido: 3, boletoPerdido: true });
      expect(r.venta.totalC).toBe(300);
    });

    it('rechaza efectivo insuficiente y cobros repetidos', async () => {
      const { boleto } = caja.emitirBoleto({ placa: 'P123456' });
      await expect(caja.cobrar(boleto.numero, { recibido: 0.5 })).rejects.toThrow(/no cubre/);
      await caja.cobrar(boleto.numero, { recibido: 1 });
      await expect(caja.cobrar(boleto.numero, { recibido: 1 })).rejects.toThrow(/ya fue cobrado/);
    });

    it('emite en contingencia sin conexión y transmite al volver la red', async () => {
      const { boleto } = caja.emitirBoleto({ placa: 'P123456' });
      central.enLinea = false;
      const r = await caja.cobrar(boleto.numero, { recibido: 1 });
      expect(r.venta.dteEstado).toBe('contingencia');
      expect(r.venta.numeroControl).toMatch(/^DTE-01-S002P001-9\d{14}$/);
      expect(r.tiquete.texto).toContain('EMITIDO EN CONTINGENCIA');
      expect(caja.colaContingencia()).toHaveLength(1);

      expect(await caja.transmitirContingencia()).toBe(0);
      central.enLinea = true;
      expect(await caja.transmitirContingencia()).toBe(1);
      expect(caja.colaContingencia()).toHaveLength(0);
      expect(caja.estado().pendientesSincronizar).toBe(0);
    });

    it('busca vehículos dentro por placa o boleto', () => {
      caja.emitirBoleto({ placa: 'P123456' });
      caja.emitirBoleto({ placa: 'M777' });
      expect(caja.vehiculosDentro('777').map((b) => b.placa)).toEqual(['M777']);
      expect(caja.vehiculosDentro()).toHaveLength(2);
    });
  });

  describe('cierre', () => {
    beforeEach(() => caja.abrirTurno('Ana López', 25));

    it('cuadra el corte: gravadas + IVA = total y diferencia contra lo declarado', async () => {
      for (const placa of ['P1', 'P2', 'M3']) {
        const { boleto } = caja.emitirBoleto({ placa });
        await caja.cobrar(boleto.numero, { recibido: 1 });
      }
      expect(() => caja.cerrarTurno({ declarado: 27.5 })).toThrow(/motivo de la diferencia/);
      const { corte, tiquete } = caja.cerrarTurno({ declarado: 27.5, justificacion: 'Faltan 50 centavos de cambio' });
      expect(corte.totalC).toBe(300);
      expect(corte.gravadaC + corte.ivaC).toBe(corte.totalC);
      expect(corte.porTipo.find((t) => t.tipo === 'liviano')).toEqual({ tipo: 'liviano', cantidad: 2, totalC: 200 });
      expect(corte.esperadoC).toBe(2800);
      expect(corte.diferenciaC).toBe(-50);
      expect(tiquete.texto).toContain('CORTE DE CAJA');
      expect(caja.turnoAbierto()).toBeNull();
    });

    it('no cierra con DTE en contingencia salvo autorización del administrador', async () => {
      const { boleto } = caja.emitirBoleto({ placa: 'P1' });
      central.enLinea = false;
      await caja.cobrar(boleto.numero, { recibido: 1 });
      expect(() => caja.cerrarTurno({ declarado: 26 })).toThrow(/contingencia sin transmitir/);
      const { corte } = caja.cerrarTurno({ declarado: 26, autorizadoPor: 'admin' });
      expect(corte.contingenciaPendiente).toBe(1);
      expect(caja.colaContingencia()).toHaveLength(1);
    });
  });

  it('envía los cierres de caja a la central una sola vez', async () => {
    caja.abrirTurno('Ana López', 25);
    const { boleto } = caja.emitirBoleto({ placa: 'P1' });
    await caja.cobrar(boleto.numero, { recibido: 1 });
    expect(await caja.sincronizarTurnos()).toBe(0);
    caja.cerrarTurno({ declarado: 26 });
    central.enLinea = false;
    expect(await caja.sincronizarTurnos()).toBe(0);
    central.enLinea = true;
    expect(await caja.sincronizarTurnos()).toBe(1);
    expect(await caja.sincronizarTurnos()).toBe(0);
    expect(central.turnos[0]).toMatchObject({ cajero: 'Ana López', fondo: 25, documentos: 1, totalVentas: 1, declarado: 26, diferencia: 0 });
  });

  it('sincroniza solo ventas pendientes y tolera la falta de red', async () => {
    caja.abrirTurno('Ana López', 25);
    const { boleto } = caja.emitirBoleto({ placa: 'P1' });
    await caja.cobrar(boleto.numero, { recibido: 1 });
    expect(await caja.sincronizar()).toBe(0);
  });

  it('usa las tarifas descargadas de la central y conserva las últimas sin red', async () => {
    expect(await caja.actualizarCatalogos()).toBe(true);
    expect(caja.tarifas().boletoPerdido).toBe(3);
    central.enLinea = false;
    expect(await caja.actualizarCatalogos()).toBe(false);
    expect(caja.tarifas().boletoPerdido).toBe(3);
  });

  it('genera ESC/POS con corte de papel y apertura de gaveta', () => {
    const buf = aEscPos({ texto: 'Hola cañón', qr: 'X' }, { abrirGaveta: true });
    expect(buf.subarray(0, 2)).toEqual(Buffer.from([0x1b, 0x40]));
    expect(buf.includes(Buffer.from([0x1d, 0x56, 0x42, 0x00]))).toBe(true);
    expect(buf.includes(Buffer.from([0x1b, 0x70, 0x00]))).toBe(true);
    expect(buf.toString('latin1')).toContain('Hola canon');
  });
});

describe('Caja conectada a la administración central', () => {
  let ahora: Date;
  const enviados: Record<string, unknown[]> = { estado: [], bitacora: [], camaras: [] };
  const tarifasBase = async () => (await import('@rps/tarifas')).TARIFAS_RPS_2026;

  const central = (catalogo: () => Promise<unknown>): ClienteCentral => ({
    emitirDte: async () => ({ numeroControl: 'DTE-01-S002P001-000000000000001', codigoGeneracion: 'C', sello: 'S' }),
    sincronizar: async (vs) => ({ nuevas: vs.length, duplicadas: 0 }),
    transmitirContingencia: async () => [],
    sincronizarTurnos: async () => ({}),
    catalogos: catalogo,
    enviarEstado: async (e) => enviados.estado!.push(e),
    sincronizarBitacora: async (e) => enviados.bitacora!.push(...e),
    sincronizarCamaras: async (l) => enviados.camaras!.push(...l),
  });

  beforeEach(() => {
    ahora = new Date('2026-12-10T18:30:00-06:00');
    for (const k of Object.keys(enviados)) enviados[k] = [];
  });

  it('descarga usuarios, datos del parqueo y cobra con la tarifa vigente a la entrada', async () => {
    const base = await tarifasBase();
    const nueva = { ...base, porTipo: { ...base.porTipo, liviano: { diurna: 5, nocturna: 5 } } };
    const caja = new Caja(abrirDb(':memory:'), {
      cajaId: 'octava-1',
      parqueo: PARQUEO,
      secretoQr: 's',
      reloj: () => ahora,
      central: central(async () => ({
        tarifas: nueva,
        versionesTarifas: [
          { desde: '2026-01-01T00:00:00Z', tabla: base },
          { desde: '2026-12-11T00:30:00Z', tabla: nueva }, // 18:30 hora local del 10 dic
        ],
        usuarios: [{ usuario: 'alopez', nombre: 'Ana López', rol: 'Cajero', sal: 'a', hash: 'b' }],
        parqueo: { ...PARQUEO, nombre: 'La Octava Centro', capacidad: 1 },
      })),
    });
    expect(await caja.actualizarCatalogos()).toBe(true);
    expect(caja.usuarios().map((u) => u.usuario)).toEqual(['alopez']);
    expect(caja.parqueo).toMatchObject({ nombre: 'La Octava Centro', capacidad: 1 });
    caja.abrirTurno('Ana López', 0);
    ahora = new Date('2026-12-10T18:00:00-06:00');
    const antes = caja.emitirBoleto({ placa: 'P1' });
    ahora = new Date('2026-12-10T19:10:00-06:00');
    // Boleto que entró antes del cambio: tabla anterior (18:00 diurna $1 + 19:00 nocturna $2).
    expect(caja.cotizar(antes.boleto.numero).cobro.total).toBe(3);

    // Capacidad 1: el segundo vehículo necesita autorización.
    expect(() => caja.emitirBoleto({ placa: 'P2' })).toThrow(/Parqueo lleno: 1 de 1/);
    const autorizado = caja.emitirBoleto({ placa: 'P2', autorizadoPor: 'Administrador RPS' });
    ahora = new Date('2026-12-10T19:50:00-06:00');
    // Boleto que entró después del cambio: tabla nueva ($5 la hora).
    expect(caja.cotizar(autorizado.boleto.numero).cobro.total).toBe(5);
    expect(caja.bitacoraReciente()[0]!.accion).toContain('Entrada autorizada con el parqueo lleno');
  });

  it('sube estado, bitácora y lecturas de cámara una sola vez', async () => {
    const caja = new Caja(abrirDb(':memory:'), { cajaId: 'octava-1', parqueo: PARQUEO, secretoQr: 's', reloj: () => ahora, central: central(async () => ({})) });
    caja.abrirTurno('Ana López', 25);
    caja.emitirBoleto({ placa: 'P123456' });
    caja.registrarCamara('entrada', 'p123456');
    expect(await caja.sincronizarCamaras()).toBe(1);
    expect(await caja.sincronizarCamaras()).toBe(0);
    expect(enviados.camaras).toEqual([expect.objectContaining({ camara: 'entrada', placa: 'P123456' })]);
    expect(await caja.sincronizarBitacora()).toBe(1);
    expect(await caja.sincronizarBitacora()).toBe(0);
    expect(await caja.enviarEstado()).toBe(true);
    expect(enviados.estado![0]).toEqual({ turno: { cajero: 'Ana López', abiertoEn: expect.any(String), documentos: 0, total: 0 }, colaContingencia: 0, vehiculosDentro: 1, placasDentro: ['P123456'], contingenciaDesde: null });
  });
});

describe('pago con tarjeta', () => {
  it('cobra con tarjeta sin cambio, no suma al efectivo esperado y lo imprime', async () => {
    let ahora = new Date('2026-12-11T09:00:00-06:00');
    const enviadas: unknown[] = [];
    const caja = new Caja(abrirDb(':memory:'), {
      cajaId: 'octava-1',
      parqueo: PARQUEO,
      secretoQr: 's',
      reloj: () => ahora,
      central: {
        emitirDte: async (v) => (enviadas.push(v), { numeroControl: 'DTE-01-S002P001-000000000000001', codigoGeneracion: 'C', sello: 'S' }),
        sincronizar: async (vs) => ({ nuevas: vs.length, duplicadas: 0 }),
        transmitirContingencia: async () => [],
        sincronizarTurnos: async () => ({}),
        catalogos: async () => ({}),
      },
    });
    caja.abrirTurno('Ana López', 25);
    const b1 = caja.emitirBoleto({ placa: 'P1' });
    const b2 = caja.emitirBoleto({ placa: 'P2' });
    ahora = new Date('2026-12-11T10:30:00-06:00');
    await expect(caja.cobrar(b1.boleto.numero, { formaPago: 'tarjeta_credito', tarjeta: { marca: 'Visa', ultimos4: '12', autorizacion: '123456' } })).rejects.toThrow(/últimos 4/);
    await expect(caja.cobrar(b1.boleto.numero, { formaPago: 'tarjeta_credito', tarjeta: { marca: 'Visa', ultimos4: '4242', autorizacion: '' } })).rejects.toThrow(/autorización/);
    const t = await caja.cobrar(b1.boleto.numero, { formaPago: 'tarjeta_credito', tarjeta: { marca: 'Visa', ultimos4: '4242', autorizacion: 'a1b2c3' } });
    expect(t.cambioC).toBe(0);
    expect(t.venta).toMatchObject({ formaPago: 'tarjeta_credito', tarjeta: { marca: 'Visa', ultimos4: '4242', autorizacion: 'A1B2C3' } });
    expect(t.tiquete.texto).toContain('Visa ****4242  Aut. A1B2C3');
    expect(t.tiquete.texto).not.toContain('Cambio');
    expect(enviadas[0]).toMatchObject({ formaPago: 'tarjeta_credito', tarjeta: { ultimos4: '4242' } });
    await caja.cobrar(b2.boleto.numero, { recibido: 5 });
    const k = caja.corte();
    expect(k.totalC).toBe(400);
    expect(k.efectivoC).toBe(200);
    expect(k.tarjetaC).toBe(200);
    expect(k.esperadoC).toBe(2500 + 200);
    expect(k.porFormaPago).toEqual([
      { forma: 'efectivo', cantidad: 1, totalC: 200 },
      { forma: 'tarjeta_credito', cantidad: 1, totalC: 200 },
      { forma: 'tarjeta_debito', cantidad: 0, totalC: 0 },
    ]);
  });
});

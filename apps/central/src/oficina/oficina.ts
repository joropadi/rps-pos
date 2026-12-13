import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { desglosarIva } from '@rps/tarifas';
import { POOL } from '../db/db';
import { PARQUEOS } from '../config';
import { MotorDte, MotorDteNoDisponible, type SolicitudDte, type TipoDte } from '../dte/motor-dte';

export const TIPOS_CLIENTE = ['Jurídico', 'Persona natural', 'Gobierno', 'Sujeto excluido'] as const;
export type TipoCliente = (typeof TIPOS_CLIENTE)[number];

export const TIPOS_DOCUMENTO = {
  CCF: { codigo: '03', nombre: 'Comprobante de crédito fiscal' },
  FCF: { codigo: '01', nombre: 'Factura consumidor final' },
  NC: { codigo: '05', nombre: 'Nota de crédito' },
  FSE: { codigo: '14', nombre: 'Factura de sujeto excluido' },
} as const satisfies Record<string, { codigo: TipoDte; nombre: string }>;
export type TipoDocumento = keyof typeof TIPOS_DOCUMENTO;

export interface Cliente {
  id: string;
  nombre: string;
  tipo: TipoCliente;
  nit: string;
  nrc: string;
  correo: string;
  direccion: string;
  abonado: boolean;
  activo: boolean;
}

export interface Documento {
  id: string;
  tipo: TipoDocumento;
  parqueoId: string;
  clienteId: string;
  cliente: { nombre: string; nit: string; nrc: string };
  descripcion: string;
  cantidad: number;
  precioUnitario: number;
  subtotal: number;
  iva: number;
  total: number;
  documentoRelacionado: string | null;
  numeroControl: string;
  codigoGeneracion: string;
  sello: string | null;
  estado: 'sellado' | 'contingencia';
  emitidoPor: string;
  emitidoEn: string;
  transmitidoEn: string | null;
}

export class ErrorOficina extends Error {}

/**
 * Punto de venta de Hacienda para los documentos de oficina, distinto del de las cajas para que
 * las facturas (01) de oficina y de caja no compartan correlativo. PENDIENTE: confirmar el código registrado.
 */
export const PUNTO_VENTA_OFICINA = process.env.PUNTO_VENTA_OFICINA ?? 'P002';

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => Number(v ?? 0);
const iso = (v: unknown) => (v ? (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString()) : null);

/**
 * Montos del documento según su tipo:
 * - CCF y nota de crédito: el precio es sin IVA; el 13 % se agrega.
 * - Factura: el precio incluye IVA; se desglosa.
 * - Sujeto excluido: sin IVA.
 */
export function calcularDocumento(tipo: TipoDocumento, cantidad: number, precioUnitario: number): { subtotal: number; iva: number; total: number } {
  const subtotal = r2(cantidad * precioUnitario);
  if (tipo === 'CCF' || tipo === 'NC') {
    const iva = r2(subtotal * 0.13);
    return { subtotal, iva, total: r2(subtotal + iva) };
  }
  if (tipo === 'FCF') return { subtotal, iva: desglosarIva(subtotal).iva, total: subtotal };
  return { subtotal, iva: 0, total: subtotal };
}

@Injectable()
export class OficinaRepository {
  constructor(
    @Inject(POOL) private readonly pool: Pool,
    private readonly motor: MotorDte,
  ) {}

  // ---------- clientes ----------

  private cliente(x: Record<string, unknown>): Cliente {
    return {
      id: String(x.id),
      nombre: String(x.nombre),
      tipo: x.tipo as TipoCliente,
      nit: String(x.nit),
      nrc: String(x.nrc ?? ''),
      correo: String(x.correo ?? ''),
      direccion: String(x.direccion ?? ''),
      abonado: Boolean(x.abonado),
      activo: Boolean(x.activo),
    };
  }

  async clientes(): Promise<Cliente[]> {
    return (await this.pool.query('SELECT * FROM clientes ORDER BY nombre')).rows.map((x) => this.cliente(x));
  }

  async buscarCliente(id: string): Promise<Cliente | null> {
    const r = await this.pool.query('SELECT * FROM clientes WHERE id = $1', [id]);
    return r.rows[0] ? this.cliente(r.rows[0]) : null;
  }

  async guardarCliente(d: Omit<Cliente, 'id'> & { id?: string }): Promise<Cliente> {
    if (d.tipo === 'Jurídico' && !d.nrc) throw new ErrorOficina('Un cliente jurídico necesita su NRC para recibir crédito fiscal.');
    const id = d.id ?? randomUUID();
    const existe = d.id ? (await this.pool.query('SELECT 1 FROM clientes WHERE id = $1', [d.id])).rows.length > 0 : false;
    const v = [id, d.nombre.trim(), d.tipo, d.nit.trim(), d.nrc.trim(), d.correo.trim(), d.direccion.trim(), d.abonado, d.activo];
    if (existe) {
      await this.pool.query('UPDATE clientes SET nombre=$2, tipo=$3, nit=$4, nrc=$5, correo=$6, direccion=$7, abonado=$8, activo=$9 WHERE id=$1', v);
    } else {
      await this.pool.query('INSERT INTO clientes (id, nombre, tipo, nit, nrc, correo, direccion, abonado, activo) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', v);
    }
    return (await this.buscarCliente(id))!;
  }

  // ---------- documentos ----------

  private documento(x: Record<string, unknown>): Documento {
    return {
      id: String(x.id),
      tipo: x.tipo as TipoDocumento,
      parqueoId: String(x.parqueo_id),
      clienteId: String(x.cliente_id),
      cliente: { nombre: String(x.cliente_nombre), nit: String(x.cliente_nit), nrc: String(x.cliente_nrc ?? '') },
      descripcion: String(x.descripcion),
      cantidad: num(x.cantidad),
      precioUnitario: num(x.precio_unitario),
      subtotal: num(x.subtotal),
      iva: num(x.iva),
      total: num(x.total),
      documentoRelacionado: (x.documento_relacionado as string | null) ?? null,
      numeroControl: String(x.numero_control),
      codigoGeneracion: String(x.codigo_generacion),
      sello: (x.sello as string | null) ?? null,
      estado: x.estado as Documento['estado'],
      emitidoPor: String(x.emitido_por),
      emitidoEn: iso(x.emitido_en)!,
      transmitidoEn: iso(x.transmitido_en),
    };
  }

  async documentos(f: { desde: string; hasta: string; parqueo?: string; tipo?: string; clienteId?: string }): Promise<Documento[]> {
    const params: unknown[] = [`${f.desde}T00:00:00-06:00`, `${f.hasta}T23:59:59.999-06:00`];
    let filtro = '';
    for (const [col, v] of [['parqueo_id', f.parqueo], ['tipo', f.tipo], ['cliente_id', f.clienteId]] as const) {
      if (!v) continue;
      params.push(v);
      filtro += ` AND ${col} = $${params.length}`;
    }
    const r = await this.pool.query(`SELECT * FROM documentos WHERE emitido_en BETWEEN $1 AND $2 ${filtro} ORDER BY emitido_en DESC`, params);
    return r.rows.map((x) => this.documento(x));
  }

  /** Créditos fiscales de un cliente que una nota de crédito puede ajustar. */
  async creditosFiscales(clienteId: string): Promise<Documento[]> {
    const r = await this.pool.query("SELECT * FROM documentos WHERE tipo = 'CCF' AND cliente_id = $1 ORDER BY emitido_en DESC LIMIT 200", [clienteId]);
    return r.rows.map((x) => this.documento(x));
  }

  private solicitud(d: Documento, c: Cliente | { nombre: string; tipo: string; nit: string; nrc: string; correo: string; direccion: string }): SolicitudDte {
    const p = PARQUEOS[d.parqueoId]!;
    return {
      tipoDte: TIPOS_DOCUMENTO[d.tipo].codigo,
      emisor: { establecimiento: p.establecimiento, puntoVenta: PUNTO_VENTA_OFICINA },
      fechaEmision: d.emitidoEn,
      items: [{ descripcion: d.descripcion, cantidad: d.cantidad, precioUnitario: d.precioUnitario, total: d.subtotal }],
      total: d.total,
      gravada: d.tipo === 'FSE' ? 0 : d.total - d.iva,
      iva: d.iva,
      formaPago: 'credito',
      receptor: { nombre: c.nombre, tipo: c.tipo, nit: c.nit, nrc: c.nrc, correo: c.correo, direccion: c.direccion },
      documentoRelacionado: d.documentoRelacionado ?? undefined,
    };
  }

  /** Emite el documento con el motor DTE; si Hacienda no responde queda en contingencia y en cola. */
  async emitir(d: { tipo: TipoDocumento; parqueoId: string; clienteId: string; descripcion: string; cantidad: number; precioUnitario: number; documentoRelacionado?: string }, por: string): Promise<Documento> {
    const c = await this.buscarCliente(d.clienteId);
    if (!c || !c.activo) throw new ErrorOficina('Cliente no encontrado o inactivo.');
    if (!PARQUEOS[d.parqueoId]) throw new ErrorOficina('Parqueo desconocido.');
    if ((d.tipo === 'CCF' || d.tipo === 'NC') && !c.nrc) throw new ErrorOficina('El crédito fiscal y la nota de crédito requieren un cliente con NRC.');
    if (d.tipo === 'FSE' && c.tipo !== 'Sujeto excluido') throw new ErrorOficina('La factura de sujeto excluido es solo para clientes de tipo sujeto excluido.');
    if (d.tipo !== 'FSE' && c.tipo === 'Sujeto excluido') throw new ErrorOficina('A un sujeto excluido se le emite factura de sujeto excluido.');
    const montos = calcularDocumento(d.tipo, d.cantidad, d.precioUnitario);
    let relacionado: string | null = null;
    if (d.tipo === 'NC') {
      const ccf = (await this.creditosFiscales(c.id)).find((x) => x.numeroControl === d.documentoRelacionado);
      if (!ccf) throw new ErrorOficina('Seleccione el crédito fiscal del cliente que ajusta la nota de crédito.');
      if (montos.total > ccf.total) throw new ErrorOficina(`La nota de crédito no puede superar el crédito fiscal (${ccf.total.toFixed(2)}).`);
      relacionado = ccf.numeroControl;
    }
    const base: Documento = {
      id: randomUUID(),
      tipo: d.tipo,
      parqueoId: d.parqueoId,
      clienteId: c.id,
      cliente: { nombre: c.nombre, nit: c.nit, nrc: c.nrc },
      descripcion: d.descripcion.trim(),
      cantidad: d.cantidad,
      precioUnitario: d.precioUnitario,
      ...montos,
      documentoRelacionado: relacionado,
      numeroControl: '',
      codigoGeneracion: '',
      sello: null,
      estado: 'sellado',
      emitidoPor: por,
      emitidoEn: new Date().toISOString(),
      transmitidoEn: null,
    };
    let doc: Documento;
    try {
      const r = await this.motor.emitir(this.solicitud(base, c));
      doc = { ...base, numeroControl: r.numeroControl, codigoGeneracion: r.codigoGeneracion, sello: r.sello, transmitidoEn: base.emitidoEn };
    } catch (e) {
      if (!(e instanceof MotorDteNoDisponible)) throw e;
      doc = { ...base, estado: 'contingencia', numeroControl: await this.numeroContingencia(base), codigoGeneracion: randomUUID().toUpperCase() };
    }
    await this.pool.query(
      `INSERT INTO documentos (id, tipo, parqueo_id, cliente_id, cliente_nombre, cliente_nit, cliente_nrc, descripcion, cantidad, precio_unitario,
         subtotal, iva, total, documento_relacionado, numero_control, codigo_generacion, sello, estado, emitido_por, emitido_en, transmitido_en)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,
      [
        doc.id, doc.tipo, doc.parqueoId, doc.clienteId, doc.cliente.nombre, doc.cliente.nit, doc.cliente.nrc, doc.descripcion, doc.cantidad,
        doc.precioUnitario, doc.subtotal, doc.iva, doc.total, doc.documentoRelacionado, doc.numeroControl, doc.codigoGeneracion, doc.sello,
        doc.estado, doc.emitidoPor, doc.emitidoEn, doc.transmitidoEn,
      ],
    );
    return doc;
  }

  /** Correlativo de contingencia de oficina: serie 8 para no chocar con la del motor ni con la de las cajas (9). */
  private async numeroContingencia(d: Documento): Promise<string> {
    const p = PARQUEOS[d.parqueoId]!;
    const prefijo = `DTE-${TIPOS_DOCUMENTO[d.tipo].codigo}-${p.establecimiento}${PUNTO_VENTA_OFICINA}-8`;
    const r = await this.pool.query('SELECT COUNT(*) AS n FROM documentos WHERE numero_control LIKE $1', [`${prefijo}%`]);
    return `${prefijo}${String(Number(r.rows[0].n) + 1).padStart(14, '0')}`;
  }

  /** Transmite a Hacienda los documentos de oficina en contingencia, en lotes de 100. */
  async transmitirPendientes(): Promise<number> {
    const r = await this.pool.query("SELECT * FROM documentos WHERE estado = 'contingencia' ORDER BY emitido_en LIMIT 100");
    const docs = r.rows.map((x) => this.documento(x));
    if (!docs.length) return 0;
    const clientes = new Map((await this.clientes()).map((c) => [c.id, c]));
    const resultados = await this.motor.transmitirContingencia(
      docs.map((d) => ({ numeroControl: d.numeroControl, codigoGeneracion: d.codigoGeneracion, solicitud: this.solicitud(d, clientes.get(d.clienteId) ?? { ...d.cliente, tipo: '', correo: '', direccion: '' }) })),
    );
    let n = 0;
    for (const s of resultados) {
      const u = await this.pool.query("UPDATE documentos SET estado = 'sellado', sello = $2, transmitido_en = $3 WHERE codigo_generacion = $1 AND estado = 'contingencia'", [s.codigoGeneracion, s.sello, new Date().toISOString()]);
      n += u.rowCount ?? 0;
    }
    return n;
  }
}

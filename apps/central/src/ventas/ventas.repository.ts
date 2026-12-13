import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { POOL } from '../db/db';

export interface VentaRegistro {
  id: string;
  parqueoId: string;
  cajaId: string;
  boleto: string;
  placa: string;
  tipo: string;
  entrada: string;
  salida: string;
  fechaOperacion: string;
  boletoPerdido: boolean;
  total: number;
  gravada: number;
  iva: number;
  totalCalculado: number;
  observada: boolean;
  formaPago: string;
  tarjeta: { marca: string; ultimos4: string; autorizacion: string } | null;
  montoTarjeta: number | null;
  subtotal: number;
  descuento: { tipo: string; nombre: string; monto: number; motivo?: string; autorizadoPor?: string; convenioId?: string } | null;
  tipoDte: '01' | '03';
  cliente: { id: string; nombre: string; nit: string; nrc: string } | null;
  cajero: string;
  dteNumeroControl: string | null;
  dteCodigoGeneracion: string | null;
  dteSello: string | null;
  dteEstado: 'pendiente' | 'sellado' | 'contingencia' | 'sin_dte';
  /** Se emitió sin conexión; se conserva aunque después quede sellada. */
  emitidaEnContingencia?: boolean;
  transmitidaEn?: string | null;
}

export interface FilaVentasDiarias {
  parqueoId: string;
  fecha: string;
  documentos: number;
  total: number;
  gravada: number;
  iva: number;
  observadas: number;
  contingencia: number;
}

const num = (v: unknown) => Number(v ?? 0);
const fecha = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

@Injectable()
export class VentasRepository {
  constructor(@Inject(POOL) private readonly pool: Pool) {}

  /** Inserta las ventas nuevas e ignora las que ya existen (mismo id). Devuelve los ids insertados. */
  async guardar(ventas: VentaRegistro[]): Promise<string[]> {
    const insertados: string[] = [];
    for (const v of ventas) {
      // La consulta previa hace explícita la detección de duplicados; ON CONFLICT cubre envíos simultáneos.
      const existe = await this.pool.query('SELECT 1 FROM ventas WHERE id = $1', [v.id]);
      if (existe.rows.length > 0) continue;
      const r = await this.pool.query(
        `INSERT INTO ventas (id, parqueo_id, caja_id, boleto, placa, tipo_vehiculo, entrada, salida, fecha_operacion,
           boleto_perdido, total, gravada, iva, total_calculado, observada, forma_pago, cajero,
           dte_numero_control, dte_codigo_generacion, dte_sello, dte_estado, emitida_en_contingencia, transmitida_en, tarjeta,
           monto_tarjeta, subtotal, descuento, tipo_dte, cliente)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29)
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        [
          v.id, v.parqueoId, v.cajaId, v.boleto, v.placa, v.tipo, v.entrada, v.salida, v.fechaOperacion,
          v.boletoPerdido, v.total, v.gravada, v.iva, v.totalCalculado, v.observada, v.formaPago, v.cajero,
          v.dteNumeroControl, v.dteCodigoGeneracion, v.dteSello, v.dteEstado,
          v.emitidaEnContingencia ?? v.dteEstado === 'contingencia', v.transmitidaEn ?? null,
          v.tarjeta ? JSON.stringify(v.tarjeta) : null,
          v.montoTarjeta ?? null, v.subtotal ?? v.total, v.descuento ? JSON.stringify(v.descuento) : null, v.tipoDte ?? '01',
          v.cliente ? JSON.stringify(v.cliente) : null,
        ],
      );
      if (r.rows.length > 0) insertados.push(v.id);
    }
    return insertados;
  }

  async marcarDte(
    id: string,
    dte: { numeroControl: string; codigoGeneracion: string; sello: string | null; estado: string },
    emitidaEnContingencia = false,
  ): Promise<boolean> {
    const r = await this.pool.query(
      `UPDATE ventas SET dte_numero_control = $2, dte_codigo_generacion = $3, dte_sello = $4, dte_estado = $5,
         emitida_en_contingencia = (emitida_en_contingencia OR $6),
         transmitida_en = CASE WHEN (emitida_en_contingencia OR $6) AND $5 = 'sellado' THEN $7::timestamptz ELSE transmitida_en END
       WHERE id = $1`,
      [id, dte.numeroControl, dte.codigoGeneracion, dte.sello, dte.estado, emitidaEnContingencia, new Date().toISOString()],
    );
    return Boolean(r.rowCount);
  }

  async ventasDiarias(desde: string, hasta: string, parqueoId?: string, cajero?: string): Promise<FilaVentasDiarias[]> {
    const params: unknown[] = [desde, hasta];
    let filtro = '';
    if (parqueoId) {
      params.push(parqueoId);
      filtro += ` AND parqueo_id = $${params.length}`;
    }
    if (cajero) {
      params.push(cajero);
      filtro += ` AND cajero = $${params.length}`;
    }
    const r = await this.pool.query(
      `SELECT parqueo_id, fecha_operacion, COUNT(*) AS documentos, SUM(total) AS total, SUM(gravada) AS gravada,
              SUM(iva) AS iva,
              SUM(CASE WHEN observada THEN 1 ELSE 0 END) AS observadas,
              SUM(CASE WHEN dte_estado = 'contingencia' THEN 1 ELSE 0 END) AS contingencia
         FROM ventas
        WHERE fecha_operacion BETWEEN $1 AND $2 AND anulada = FALSE ${filtro}
        GROUP BY parqueo_id, fecha_operacion
        ORDER BY parqueo_id, fecha_operacion`,
      params,
    );
    return r.rows.map((x) => ({
      parqueoId: x.parqueo_id,
      fecha: fecha(x.fecha_operacion),
      documentos: num(x.documentos),
      total: Math.round(num(x.total) * 100) / 100,
      gravada: Math.round(num(x.gravada) * 100) / 100,
      iva: Math.round(num(x.iva) * 100) / 100,
      observadas: num(x.observadas),
      contingencia: num(x.contingencia),
    }));
  }

  /** Filas crudas para los reportes del panel (máximo un año por consulta). */
  /** Cajeros con ventas o cierres en el rango, para el filtro de los reportes. */
  async cajeros(desde: string, hasta: string, parqueoId?: string): Promise<string[]> {
    const params: unknown[] = [desde, hasta];
    const filtro = parqueoId ? (params.push(parqueoId), 'AND parqueo_id = $3') : '';
    const r = await this.pool.query(
      `SELECT DISTINCT cajero FROM ventas WHERE fecha_operacion BETWEEN $1 AND $2 ${filtro}
       UNION SELECT DISTINCT cajero FROM turnos WHERE fecha_operacion BETWEEN $1 AND $2 ${filtro}`,
      params,
    );
    return (r.rows as { cajero: string }[]).map((x) => x.cajero).filter(Boolean).sort((a, b) => a.localeCompare(b, 'es'));
  }

  async buscar(id: string): Promise<{ id: string; parqueoId: string; cajaId: string; total: number; dteEstado: string; codigoGeneracion: string | null; anulada: boolean; fechaOperacion: string } | null> {
    const r = await this.pool.query('SELECT id, parqueo_id, caja_id, total, dte_estado, dte_codigo_generacion, anulada, fecha_operacion FROM ventas WHERE id = $1', [id]);
    const x = r.rows[0];
    return x
      ? { id: x.id, parqueoId: x.parqueo_id, cajaId: x.caja_id, total: num(x.total), dteEstado: x.dte_estado, codigoGeneracion: x.dte_codigo_generacion, anulada: Boolean(x.anulada), fechaOperacion: fecha(x.fecha_operacion) }
      : null;
  }

  async marcarAnulada(id: string, anulacion: { motivo: string; autorizadoPor: string; sello: string | null; devolucion: boolean }): Promise<void> {
    await this.pool.query('UPDATE ventas SET anulada = TRUE, anulada_en = NOW(), anulacion = $2 WHERE id = $1', [id, JSON.stringify(anulacion)]);
  }

  /** Filas para los reportes; las ventas anuladas se excluyen salvo que se pidan. */
  async ventasParaReporte(desde: string, hasta: string, parqueoId?: string, cajero?: string, incluirAnuladas = false): Promise<FilaReporte[]> {
    const params: unknown[] = [desde, hasta];
    let filtro = incluirAnuladas ? '' : ' AND anulada = FALSE';
    if (parqueoId) {
      params.push(parqueoId);
      filtro += ` AND parqueo_id = $${params.length}`;
    }
    if (cajero) {
      params.push(cajero);
      filtro += ` AND cajero = $${params.length}`;
    }
    const r = await this.pool.query(
      `SELECT parqueo_id, caja_id, fecha_operacion, tipo_vehiculo, cajero, placa, forma_pago, monto_tarjeta, descuento, subtotal, tipo_dte, cliente, anulada,
              dte_codigo_generacion, entrada, salida, total, gravada, iva,
              boleto_perdido, observada, emitida_en_contingencia, transmitida_en, dte_estado, dte_numero_control
         FROM ventas WHERE fecha_operacion BETWEEN $1 AND $2 ${filtro}`,
      params,
    );
    return r.rows.map((x) => ({
      parqueoId: x.parqueo_id,
      cajaId: x.caja_id,
      fecha: fecha(x.fecha_operacion),
      tipo: x.tipo_vehiculo,
      cajero: x.cajero,
      placa: x.placa,
      formaPago: x.forma_pago ?? 'efectivo',
      montoTarjeta: x.monto_tarjeta === null || x.monto_tarjeta === undefined ? null : num(x.monto_tarjeta),
      descuento: x.descuento ? (JSON.parse(String(x.descuento)) as FilaReporte['descuento']) : null,
      subtotal: x.subtotal === null || x.subtotal === undefined ? num(x.total) : num(x.subtotal),
      tipoDte: x.tipo_dte ?? '01',
      cliente: x.cliente ? (JSON.parse(String(x.cliente)) as FilaReporte['cliente']) : null,
      anulada: Boolean(x.anulada),
      codigoGeneracion: x.dte_codigo_generacion ?? null,
      entrada: new Date(x.entrada).getTime(),
      salida: new Date(x.salida).getTime(),
      total: num(x.total),
      gravada: num(x.gravada),
      iva: num(x.iva),
      boletoPerdido: Boolean(x.boleto_perdido),
      observada: Boolean(x.observada),
      contingencia: Boolean(x.emitida_en_contingencia),
      transmitidaEn: x.transmitida_en ? new Date(x.transmitida_en).getTime() : null,
      // Solo cuenta como pendiente lo que debe ir a Hacienda: un cobro en $0 (abonado, cortesía total) no lleva DTE.
      pendiente: x.dte_estado === 'pendiente' || x.dte_estado === 'contingencia',
      numeroControl: x.dte_numero_control ?? null,
    }));
  }
}

export interface FilaReporte {
  parqueoId: string;
  cajaId: string;
  fecha: string;
  tipo: string;
  cajero: string;
  placa: string;
  formaPago: string;
  montoTarjeta: number | null;
  descuento: { tipo: string; nombre: string; monto: number; motivo?: string; autorizadoPor?: string } | null;
  subtotal: number;
  tipoDte: string;
  cliente: { id: string; nombre: string; nit: string; nrc: string } | null;
  anulada: boolean;
  codigoGeneracion: string | null;
  entrada: number;
  salida: number;
  total: number;
  gravada: number;
  iva: number;
  boletoPerdido: boolean;
  observada: boolean;
  contingencia: boolean;
  transmitidaEn: number | null;
  pendiente: boolean;
  numeroControl: string | null;
}

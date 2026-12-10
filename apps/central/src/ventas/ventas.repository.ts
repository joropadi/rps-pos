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
  cajero: string;
  dteNumeroControl: string | null;
  dteCodigoGeneracion: string | null;
  dteSello: string | null;
  dteEstado: 'pendiente' | 'sellado' | 'contingencia';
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
           dte_numero_control, dte_codigo_generacion, dte_sello, dte_estado)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        [
          v.id, v.parqueoId, v.cajaId, v.boleto, v.placa, v.tipo, v.entrada, v.salida, v.fechaOperacion,
          v.boletoPerdido, v.total, v.gravada, v.iva, v.totalCalculado, v.observada, v.formaPago, v.cajero,
          v.dteNumeroControl, v.dteCodigoGeneracion, v.dteSello, v.dteEstado,
        ],
      );
      if (r.rows.length > 0) insertados.push(v.id);
    }
    return insertados;
  }

  async marcarDte(id: string, dte: { numeroControl: string; codigoGeneracion: string; sello: string | null; estado: string }): Promise<boolean> {
    const r = await this.pool.query(
      'UPDATE ventas SET dte_numero_control = $2, dte_codigo_generacion = $3, dte_sello = $4, dte_estado = $5 WHERE id = $1',
      [id, dte.numeroControl, dte.codigoGeneracion, dte.sello, dte.estado],
    );
    return Boolean(r.rowCount);
  }

  async ventasDiarias(desde: string, hasta: string, parqueoId?: string): Promise<FilaVentasDiarias[]> {
    const params: unknown[] = [desde, hasta];
    let filtro = '';
    if (parqueoId) {
      params.push(parqueoId);
      filtro = 'AND parqueo_id = $3';
    }
    const r = await this.pool.query(
      `SELECT parqueo_id, fecha_operacion, COUNT(*) AS documentos, SUM(total) AS total, SUM(gravada) AS gravada,
              SUM(iva) AS iva,
              SUM(CASE WHEN observada THEN 1 ELSE 0 END) AS observadas,
              SUM(CASE WHEN dte_estado = 'contingencia' THEN 1 ELSE 0 END) AS contingencia
         FROM ventas
        WHERE fecha_operacion BETWEEN $1 AND $2 ${filtro}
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

  async buscar(id: string): Promise<{ id: string; parqueoId: string; total: number; dteEstado: string } | null> {
    const r = await this.pool.query('SELECT id, parqueo_id, total, dte_estado FROM ventas WHERE id = $1', [id]);
    const x = r.rows[0];
    return x ? { id: x.id, parqueoId: x.parqueo_id, total: num(x.total), dteEstado: x.dte_estado } : null;
  }
}

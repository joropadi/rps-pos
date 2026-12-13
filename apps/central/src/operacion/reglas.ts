import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { aplicaEn, type Convenio, type EventoTarifa, type TipoVehiculo } from '@rps/tarifas';
import { POOL } from '../db/db';

const lista = (v: unknown): string[] | null => (v === 'todos' || v === null || v === undefined ? null : (JSON.parse(String(v)) as string[]));
const guardarLista = (l: string[] | null) => (l && l.length ? JSON.stringify([...new Set(l)]) : 'todos');
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());
const fecha = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const hoyLocal = () => new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 10);

export interface Abono {
  id: string;
  clienteId: string;
  cliente?: string;
  placas: string[];
  parqueos: string[] | null;
  espacios: number;
  /** Precio mensual por espacio (sin IVA en crédito fiscal, con IVA en factura). */
  precio: number;
  tipoDocumento: 'CCF' | 'FCF';
  descripcion: string;
  desde: string;
  hasta: string;
  activo: boolean;
}

/** Convenios, tarifas de evento y abonos: lo que cambia el cobro en caja. */
@Injectable()
export class ReglasRepository {
  constructor(@Inject(POOL) private readonly pool: Pool) {}

  // ---------- convenios ----------

  async convenios(): Promise<Convenio[]> {
    const r = await this.pool.query('SELECT * FROM convenios ORDER BY nombre');
    return r.rows.map((x) => ({
      id: String(x.id),
      nombre: String(x.nombre),
      tipo: x.tipo,
      valor: Number(x.valor),
      parqueos: lista(x.parqueos),
      activo: Boolean(x.activo),
      desde: x.vigente_desde ? fecha(x.vigente_desde) : null,
      hasta: x.vigente_hasta ? fecha(x.vigente_hasta) : null,
    }));
  }

  async guardarConvenio(c: Omit<Convenio, 'id'> & { id?: string }): Promise<Convenio> {
    const id = c.id ?? randomUUID();
    const existe = c.id ? (await this.pool.query('SELECT 1 FROM convenios WHERE id = $1', [c.id])).rows.length > 0 : false;
    const v = [id, c.nombre.trim(), c.tipo, c.valor, guardarLista(c.parqueos), c.activo, c.desde ?? null, c.hasta ?? null];
    if (existe) await this.pool.query('UPDATE convenios SET nombre=$2, tipo=$3, valor=$4, parqueos=$5, activo=$6, vigente_desde=$7, vigente_hasta=$8 WHERE id=$1', v);
    else await this.pool.query('INSERT INTO convenios (id, nombre, tipo, valor, parqueos, activo, vigente_desde, vigente_hasta) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', v);
    return (await this.convenios()).find((x) => x.id === id)!;
  }

  // ---------- eventos ----------

  async eventos(): Promise<(EventoTarifa & { creadoPor: string })[]> {
    const r = await this.pool.query('SELECT * FROM eventos_tarifa ORDER BY desde DESC');
    return r.rows.map((x) => ({
      id: String(x.id),
      nombre: String(x.nombre),
      parqueos: lista(x.parqueos),
      desde: iso(x.desde),
      hasta: iso(x.hasta),
      montoPorTipo: JSON.parse(String(x.monto_por_tipo)) as Record<TipoVehiculo, number>,
      activo: Boolean(x.activo),
      creadoPor: String(x.creado_por),
    }));
  }

  async guardarEvento(e: Omit<EventoTarifa, 'id'> & { id?: string }, por: string): Promise<EventoTarifa> {
    const id = e.id ?? randomUUID();
    const existe = e.id ? (await this.pool.query('SELECT 1 FROM eventos_tarifa WHERE id = $1', [e.id])).rows.length > 0 : false;
    const v = [id, e.nombre.trim(), guardarLista(e.parqueos), e.desde, e.hasta, JSON.stringify(e.montoPorTipo), e.activo, por];
    if (existe) await this.pool.query('UPDATE eventos_tarifa SET nombre=$2, parqueos=$3, desde=$4, hasta=$5, monto_por_tipo=$6, activo=$7 WHERE id=$1', v.slice(0, 7));
    else await this.pool.query('INSERT INTO eventos_tarifa (id, nombre, parqueos, desde, hasta, monto_por_tipo, activo, creado_por) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', v);
    return (await this.eventos()).find((x) => x.id === id)!;
  }

  // ---------- abonos ----------

  async abonos(): Promise<Abono[]> {
    const r = await this.pool.query('SELECT a.*, c.nombre AS cliente FROM abonos a LEFT JOIN clientes c ON c.id = a.cliente_id ORDER BY c.nombre');
    return r.rows.map((x) => ({
      id: String(x.id),
      clienteId: String(x.cliente_id),
      cliente: x.cliente ? String(x.cliente) : undefined,
      placas: JSON.parse(String(x.placas)) as string[],
      parqueos: lista(x.parqueos),
      espacios: Number(x.espacios),
      precio: Number(x.precio),
      tipoDocumento: x.tipo_documento,
      descripcion: String(x.descripcion),
      desde: fecha(x.desde),
      hasta: fecha(x.hasta),
      activo: Boolean(x.activo),
    }));
  }

  async guardarAbono(a: Omit<Abono, 'id' | 'cliente'> & { id?: string }): Promise<Abono> {
    const id = a.id ?? randomUUID();
    const existe = a.id ? (await this.pool.query('SELECT 1 FROM abonos WHERE id = $1', [a.id])).rows.length > 0 : false;
    const placas = [...new Set(a.placas.map((p) => p.trim().toUpperCase()).filter(Boolean))];
    const v = [id, a.clienteId, JSON.stringify(placas), guardarLista(a.parqueos), a.espacios, a.precio, a.tipoDocumento, a.descripcion.trim(), a.desde, a.hasta, a.activo];
    if (existe) {
      await this.pool.query('UPDATE abonos SET cliente_id=$2, placas=$3, parqueos=$4, espacios=$5, precio=$6, tipo_documento=$7, descripcion=$8, desde=$9, hasta=$10, activo=$11 WHERE id=$1', v);
    } else {
      await this.pool.query('INSERT INTO abonos (id, cliente_id, placas, parqueos, espacios, precio, tipo_documento, descripcion, desde, hasta, activo) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)', v);
    }
    return (await this.abonos()).find((x) => x.id === id)!;
  }

  /** Placas de abonados vigentes hoy en un parqueo, para la caja. */
  async placasAbonadas(parqueoId: string): Promise<{ placa: string; cliente: string; hasta: string }[]> {
    const hoy = hoyLocal();
    return (await this.abonos())
      .filter((a) => a.activo && a.desde <= hoy && a.hasta >= hoy && aplicaEn(a.parqueos, parqueoId))
      .flatMap((a) => a.placas.map((placa) => ({ placa, cliente: a.cliente ?? '', hasta: a.hasta })));
  }

  /** Placas de abonos que vencieron en los últimos 60 días y no siguen abonadas: la caja avisa al cobrarles. */
  async placasAbonoVencido(parqueoId: string, vigentes: Set<string>): Promise<{ placa: string; cliente: string; hasta: string }[]> {
    const hoy = hoyLocal();
    const desde = new Date(Date.parse(`${hoy}T12:00:00Z`) - 60 * 86_400_000).toISOString().slice(0, 10);
    return (await this.abonos())
      .filter((a) => a.hasta < hoy && a.hasta >= desde && aplicaEn(a.parqueos, parqueoId))
      .flatMap((a) => a.placas.filter((p) => !vigentes.has(p.toUpperCase())).map((placa) => ({ placa, cliente: a.cliente ?? '', hasta: a.hasta })));
  }

  /** Lo que la caja necesita para cobrar sin internet en un parqueo. */
  async paraCaja(parqueoId: string) {
    const limite = Date.now() - 2 * 86_400_000;
    const [convenios, eventos, abonados] = await Promise.all([this.convenios(), this.eventos(), this.placasAbonadas(parqueoId)]);
    return {
      // Van también los que empiezan en los próximos días: la caja decide por fecha aunque esté sin internet.
      convenios: convenios.filter((c) => c.activo && aplicaEn(c.parqueos, parqueoId) && (!c.hasta || c.hasta >= hoyLocal())),
      eventos: eventos.filter((e) => e.activo && aplicaEn(e.parqueos, parqueoId) && new Date(e.hasta).getTime() > limite).map(({ creadoPor: _c, ...e }) => e),
      abonados,
      abonadosVencidos: await this.placasAbonoVencido(parqueoId, new Set(abonados.map((a) => a.placa.toUpperCase()))),
    };
  }
}

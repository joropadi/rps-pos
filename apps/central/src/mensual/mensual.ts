import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Inject, Injectable, NotFoundException, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import { BitacoraRepository } from '../admin/administracion';
import { CierresRepository, PeriodosRepository } from '../cierres/cierres';
import { AdminGuard, UsuarioPanel } from '../comun/auth';
import { fechaLocal } from '../comun/fechas';
import { ZodPipe } from '../comun/zod.pipe';
import { PARQUEOS, parqueosActivos } from '../config';
import { POOL } from '../db/db';
import { OficinaRepository, ErrorOficina, type Documento } from '../oficina/oficina';
import { ReglasRepository } from '../operacion/reglas';
import { fechasDelRango } from '../reportes/calculos';
import { TurnosRepository } from '../ventas/turnos';
import { VentasRepository, type FilaReporte } from '../ventas/ventas.repository';

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const Periodo = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Período AAAA-MM');
const ParqueoId = z.string().refine((p) => p in PARQUEOS, 'Parqueo desconocido');

/** Primer y último día de un período AAAA-MM. */
export function rangoPeriodo(periodo: string): { desde: string; hasta: string } {
  const [a, m] = periodo.split('-').map(Number) as [number, number];
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return { desde: `${periodo}-01`, hasta: `${periodo}-${String(ultimo).padStart(2, '0')}` };
}

const fechaDoc = (iso: string) => fechaLocal(iso);
const ddmmaaaa = (f: string) => `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}`;

export interface FilaContribuyente {
  parqueoId: string;
  fecha: string;
  origen: 'caja' | 'oficina';
  tipo: 'CCF' | 'NC';
  numeroControl: string;
  codigoGeneracion: string;
  cliente: string;
  nit: string;
  nrc: string;
  gravada: number;
  iva: number;
  total: number;
  documentoRelacionado: string | null;
}

export interface LineaPartida {
  concepto: string;
  cuenta: string;
  nombre: string;
  debe: number;
  haber: number;
  detalle: string;
}

/** Saldo pendiente de un documento de oficina y su antigüedad. */
export interface CuentaPorCobrar {
  documentoId: string;
  parqueoId: string;
  tipo: string;
  numeroControl: string;
  clienteId: string;
  cliente: string;
  emitidoEn: string;
  total: number;
  notasCredito: number;
  cobrado: number;
  saldo: number;
  dias: number;
  tramo: '0-30' | '31-60' | '61-90' | '>90';
}

export const tramo = (dias: number): CuentaPorCobrar['tramo'] => (dias <= 30 ? '0-30' : dias <= 60 ? '31-60' : dias <= 90 ? '61-90' : '>90');

@Injectable()
export class MensualService {
  constructor(
    @Inject(POOL) private readonly pool: Pool,
    private readonly ventas: VentasRepository,
    private readonly turnos: TurnosRepository,
    private readonly oficina: OficinaRepository,
    private readonly cierres: CierresRepository,
    private readonly reglas: ReglasRepository,
  ) {}

  private async datos(periodo: string, parqueoId?: string) {
    const { desde, hasta } = rangoPeriodo(periodo);
    const [ventas, docs] = await Promise.all([this.ventas.ventasParaReporte(desde, hasta, parqueoId, undefined, true), this.oficina.documentos({ desde, hasta, parqueo: parqueoId })]);
    return { desde, hasta, ventas, validas: ventas.filter((v) => !v.anulada), docs };
  }

  /** Libro de ventas a contribuyentes: créditos fiscales de caja y oficina, y notas de crédito. */
  async libroContribuyentes(periodo: string, parqueoId?: string): Promise<FilaContribuyente[]> {
    const { validas, docs } = await this.datos(periodo, parqueoId);
    const filas: FilaContribuyente[] = [
      ...validas
        .filter((v) => v.tipoDte === '03' && v.cliente)
        .map((v) => ({
          parqueoId: v.parqueoId, fecha: v.fecha, origen: 'caja' as const, tipo: 'CCF' as const, numeroControl: v.numeroControl ?? '', codigoGeneracion: v.codigoGeneracion ?? '',
          cliente: v.cliente!.nombre, nit: v.cliente!.nit, nrc: v.cliente!.nrc, gravada: v.gravada, iva: v.iva, total: v.total, documentoRelacionado: null,
        })),
      ...docs
        .filter((d) => d.tipo === 'CCF' || d.tipo === 'NC')
        .map((d) => {
          const s = d.tipo === 'NC' ? -1 : 1;
          return {
            parqueoId: d.parqueoId, fecha: fechaDoc(d.emitidoEn), origen: 'oficina' as const, tipo: d.tipo as 'CCF' | 'NC', numeroControl: d.numeroControl, codigoGeneracion: d.codigoGeneracion,
            cliente: d.cliente.nombre, nit: d.cliente.nit, nrc: d.cliente.nrc, gravada: r2(s * (d.total - d.iva)), iva: r2(s * d.iva), total: r2(s * d.total), documentoRelacionado: d.documentoRelacionado,
          };
        }),
    ];
    return filas.sort((a, b) => a.parqueoId.localeCompare(b.parqueoId) || a.fecha.localeCompare(b.fecha) || a.numeroControl.localeCompare(b.numeroControl));
  }

  /**
   * Resumen para la declaración de IVA (F-07) por parqueo.
   * PENDIENTE: validar con el contador de RPS la clasificación de cada casilla.
   */
  async f07(periodo: string, parqueoId?: string) {
    const { validas, docs } = await this.datos(periodo, parqueoId);
    const ids = parqueoId ? [parqueoId] : parqueosActivos().map((p) => p.id);
    return ids.map((id) => {
      const v = validas.filter((x) => x.parqueoId === id && x.total > 0);
      const d = docs.filter((x) => x.parqueoId === id);
      const suma = (xs: { gravada: number; iva: number; total: number }[]) => ({ documentos: xs.length, gravada: r2(xs.reduce((a, x) => a + x.gravada, 0)), iva: r2(xs.reduce((a, x) => a + x.iva, 0)), total: r2(xs.reduce((a, x) => a + x.total, 0)) });
      const comoFila = (x: Documento) => ({ gravada: x.total - x.iva, iva: x.iva, total: x.total });
      const consumidorFinal = suma([...v.filter((x) => x.tipoDte !== '03'), ...d.filter((x) => x.tipo === 'FCF').map(comoFila)]);
      const contribuyentes = suma([...v.filter((x) => x.tipoDte === '03'), ...d.filter((x) => x.tipo === 'CCF').map(comoFila)]);
      const notasCredito = suma(d.filter((x) => x.tipo === 'NC').map(comoFila));
      const sujetosExcluidos = { documentos: d.filter((x) => x.tipo === 'FSE').length, total: r2(d.filter((x) => x.tipo === 'FSE').reduce((a, x) => a + x.total, 0)) };
      return {
        parqueo: { id, nombre: PARQUEOS[id]!.nombre },
        periodo,
        consumidorFinal,
        contribuyentes,
        notasCredito,
        debitoFiscal: r2(consumidorFinal.iva + contribuyentes.iva - notasCredito.iva),
        ventasGravadasNetas: r2(consumidorFinal.gravada + contribuyentes.gravada - notasCredito.gravada),
        sujetosExcluidos,
        aviso: 'Validar formato y casillas con el contador antes de presentar la declaración.',
      };
    });
  }

  /**
   * Anexos en CSV separados por punto y coma, uno por libro.
   * PENDIENTE: confirmar con el contador el orden de columnas del formato vigente de Hacienda.
   */
  async anexo(periodo: string, tipo: 'consumidor-final' | 'contribuyentes' | 'sujetos-excluidos', parqueoId?: string): Promise<string> {
    const { validas, docs } = await this.datos(periodo, parqueoId);
    const f = (n: number) => n.toFixed(2);
    if (tipo === 'contribuyentes') {
      const filas = await this.libroContribuyentes(periodo, parqueoId);
      return [
        'FECHA;CLASE_DOCUMENTO;TIPO_DOCUMENTO;NUMERO_CONTROL;CODIGO_GENERACION;NRC_CLIENTE;NIT_CLIENTE;NOMBRE_CLIENTE;VENTAS_EXENTAS;VENTAS_NO_SUJETAS;VENTAS_GRAVADAS;DEBITO_FISCAL;TOTAL;ESTABLECIMIENTO',
        ...filas.map((x) => [ddmmaaaa(x.fecha), '4', x.tipo === 'CCF' ? '03' : '05', x.numeroControl, x.codigoGeneracion, x.nrc, x.nit, `"${x.cliente.replace(/"/g, "'")}"`, '0.00', '0.00', f(x.gravada), f(x.iva), f(x.total), PARQUEOS[x.parqueoId]!.establecimiento].join(';')),
      ].join('\r\n');
    }
    if (tipo === 'sujetos-excluidos') {
      const filas = docs.filter((d) => d.tipo === 'FSE');
      return [
        'FECHA;TIPO_DOCUMENTO;NUMERO_CONTROL;CODIGO_GENERACION;NIT_SUJETO;NOMBRE_SUJETO;MONTO;ESTABLECIMIENTO',
        ...filas.map((d) => [ddmmaaaa(fechaDoc(d.emitidoEn)), '14', d.numeroControl, d.codigoGeneracion, d.cliente.nit, `"${d.cliente.nombre.replace(/"/g, "'")}"`, f(d.total), PARQUEOS[d.parqueoId]!.establecimiento].join(';')),
      ].join('\r\n');
    }
    // Consumidor final: un resumen diario por parqueo y tipo (caja y oficina), con primer y último número de control.
    const grupos = new Map<string, { fecha: string; parqueoId: string; del: string; al: string; n: number; gravada: number; iva: number; total: number }>();
    const agregar = (fecha: string, parqueoId: string, control: string, gravada: number, iva: number, total: number) => {
      const k = `${parqueoId}|${fecha}`;
      const g = grupos.get(k) ?? { fecha, parqueoId, del: control, al: control, n: 0, gravada: 0, iva: 0, total: 0 };
      g.n++;
      g.gravada += gravada;
      g.iva += iva;
      g.total += total;
      if (control < g.del) g.del = control;
      if (control > g.al) g.al = control;
      grupos.set(k, g);
    };
    for (const v of validas) if (v.tipoDte !== '03' && v.total > 0 && v.numeroControl) agregar(v.fecha, v.parqueoId, v.numeroControl, v.gravada, v.iva, v.total);
    for (const d of docs) if (d.tipo === 'FCF') agregar(fechaDoc(d.emitidoEn), d.parqueoId, d.numeroControl, d.total - d.iva, d.iva, d.total);
    return [
      'FECHA;CLASE_DOCUMENTO;TIPO_DOCUMENTO;DEL_NUMERO_CONTROL;AL_NUMERO_CONTROL;CANTIDAD_DOCUMENTOS;VENTAS_EXENTAS;VENTAS_NO_SUJETAS;VENTAS_GRAVADAS;DEBITO_FISCAL;TOTAL;ESTABLECIMIENTO',
      ...[...grupos.values()]
        .sort((a, b) => a.parqueoId.localeCompare(b.parqueoId) || a.fecha.localeCompare(b.fecha))
        .map((g) => [ddmmaaaa(g.fecha), '4', '01', g.del, g.al, g.n, '0.00', '0.00', f(g.gravada), f(g.iva), f(g.total), PARQUEOS[g.parqueoId]!.establecimiento].join(';')),
    ].join('\r\n');
  }

  /** Revisión previa al cierre del mes: jornadas sin aprobar, documentos sin transmitir y cierres sin revisar. */
  async pendientesCierre(periodo: string) {
    const { desde, hasta } = rangoPeriodo(periodo);
    const hoy = fechaLocal(Date.now());
    const pendientes: string[] = [];
    for (const p of parqueosActivos()) {
      const aprobados = await this.cierres.diasAprobados(p.id, desde, hasta);
      const conVentas = new Set((await this.ventas.ventasParaReporte(desde, hasta, p.id)).map((v) => v.fecha));
      const faltan = fechasDelRango(desde, hasta < hoy ? hasta : hoy).filter((f) => conVentas.has(f) && !aprobados.has(f));
      if (faltan.length) pendientes.push(`${p.nombre}: ${faltan.length} jornada(s) sin cierre diario aprobado (${faltan.slice(0, 5).join(', ')}${faltan.length > 5 ? '…' : ''}).`);
    }
    const contingencia = (await this.ventas.ventasParaReporte(desde, hasta)).filter((v) => v.pendiente).length;
    if (contingencia) pendientes.push(`${contingencia} DTE de caja en contingencia sin transmitir.`);
    const docs = (await this.oficina.documentos({ desde, hasta })).filter((d) => d.estado === 'contingencia').length;
    if (docs) pendientes.push(`${docs} documento(s) de oficina en contingencia sin transmitir.`);
    const sinRevisar = (await this.turnos.listar(desde, hasta)).filter((t) => t.revisionEstado === 'pendiente').length;
    if (sinRevisar) pendientes.push(`${sinRevisar} cierre(s) de caja con diferencia sin revisar.`);
    if (hasta >= hoy) pendientes.push('El mes aún no termina.');
    return pendientes;
  }

  // ---------- abonados ----------

  /** Abonos vigentes en el período y si ya se facturaron. */
  async abonosPorFacturar(periodo: string) {
    const { desde, hasta } = rangoPeriodo(periodo);
    const abonos = (await this.reglas.abonos()).filter((a) => a.activo && a.desde <= hasta && a.hasta >= desde);
    const r = await this.pool.query('SELECT abono_id, numero_control, tipo FROM documentos WHERE periodo_abono = $1 AND abono_id IS NOT NULL', [periodo]);
    const facturados = new Map(r.rows.map((x) => [String(x.abono_id), String(x.numero_control)]));
    return abonos.map((a) => ({ ...a, facturado: facturados.get(a.id) ?? null }));
  }

  async facturarAbonos(periodo: string, ids: string[] | null, por: string): Promise<{ emitidos: Documento[]; omitidos: { abonoId: string; motivo: string }[] }> {
    const lista = (await this.abonosPorFacturar(periodo)).filter((a) => !ids || ids.includes(a.id));
    const emitidos: Documento[] = [];
    const omitidos: { abonoId: string; motivo: string }[] = [];
    const [a, m] = periodo.split('-');
    const mes = new Date(Date.UTC(Number(a), Number(m) - 1, 15)).toLocaleDateString('es-SV', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    for (const ab of lista) {
      if (ab.facturado) {
        omitidos.push({ abonoId: ab.id, motivo: `Ya facturado (${ab.facturado})` });
        continue;
      }
      const parqueoId = ab.parqueos?.[0] ?? parqueosActivos()[0]!.id;
      try {
        const d = await this.oficina.emitir({ tipo: ab.tipoDocumento, parqueoId, clienteId: ab.clienteId, descripcion: `${ab.descripcion} · ${mes}`, cantidad: 1, precioUnitario: ab.precio }, por);
        await this.pool.query('UPDATE documentos SET abono_id = $2, periodo_abono = $3 WHERE id = $1', [d.id, ab.id, periodo]);
        emitidos.push(d);
      } catch (e) {
        if (e instanceof ErrorOficina) omitidos.push({ abonoId: ab.id, motivo: e.message });
        else throw e;
      }
    }
    return { emitidos, omitidos };
  }

  // ---------- cuentas por cobrar ----------

  async cuentasPorCobrar(corte: string, parqueoId?: string): Promise<CuentaPorCobrar[]> {
    const docs = (await this.oficina.documentos({ desde: '2000-01-01', hasta: corte, parqueo: parqueoId })).filter((d) => d.tipo === 'CCF' || d.tipo === 'FCF' || d.tipo === 'NC');
    const cobros = await this.pool.query('SELECT documento_id, SUM(monto) AS s FROM cobros WHERE fecha <= $1 GROUP BY documento_id', [corte]);
    const cobrado = new Map(cobros.rows.map((x) => [String(x.documento_id), num(x.s)]));
    const nc = new Map<string, number>();
    for (const d of docs) if (d.tipo === 'NC' && d.documentoRelacionado) nc.set(d.documentoRelacionado, (nc.get(d.documentoRelacionado) ?? 0) + d.total);
    const corteMs = Date.parse(`${corte}T23:59:59-06:00`);
    return docs
      .filter((d) => d.tipo !== 'NC')
      .map((d) => {
        const notas = r2(nc.get(d.numeroControl) ?? 0);
        const pagado = r2(cobrado.get(d.id) ?? 0);
        const saldo = r2(d.total - notas - pagado);
        const dias = Math.max(0, Math.floor((corteMs - Date.parse(d.emitidoEn)) / 86_400_000));
        return { documentoId: d.id, parqueoId: d.parqueoId, tipo: d.tipo, numeroControl: d.numeroControl, clienteId: d.clienteId, cliente: d.cliente.nombre, emitidoEn: d.emitidoEn, total: d.total, notasCredito: notas, cobrado: pagado, saldo, dias, tramo: tramo(dias) };
      })
      .filter((x) => x.saldo > 0.004)
      .sort((a, b) => a.cliente.localeCompare(b.cliente) || a.emitidoEn.localeCompare(b.emitidoEn));
  }

  async registrarCobro(d: { documentoId: string; fecha: string; monto: number; forma: string; referencia: string }, por: string) {
    const r = await this.pool.query('SELECT id, numero_control, tipo, total, cliente_nombre FROM documentos WHERE id = $1', [d.documentoId]);
    const doc = r.rows[0];
    if (!doc || (doc.tipo !== 'CCF' && doc.tipo !== 'FCF')) throw new NotFoundException({ mensaje: 'Documento no encontrado' });
    const pendiente = (await this.cuentasPorCobrar(fechaLocal(Date.now()))).find((x) => x.documentoId === d.documentoId);
    if (!pendiente) throw new BadRequestException({ mensaje: 'El documento no tiene saldo pendiente.' });
    if (d.monto > pendiente.saldo + 0.004) throw new BadRequestException({ mensaje: `El pago ($${d.monto.toFixed(2)}) supera el saldo pendiente ($${pendiente.saldo.toFixed(2)}).` });
    const id = randomUUID();
    await this.pool.query('INSERT INTO cobros (id, documento_id, fecha, monto, forma, referencia, registrado_por) VALUES ($1,$2,$3,$4,$5,$6,$7)', [id, d.documentoId, d.fecha, d.monto, d.forma, d.referencia, por]);
    return { id, numeroControl: String(doc.numero_control), cliente: String(doc.cliente_nombre), saldo: r2(pendiente.saldo - d.monto) };
  }

  async cobrosDe(documentoId: string) {
    const r = await this.pool.query('SELECT * FROM cobros WHERE documento_id = $1 ORDER BY fecha', [documentoId]);
    return r.rows.map((x) => ({ id: String(x.id), fecha: String(x.fecha instanceof Date ? x.fecha.toISOString() : x.fecha).slice(0, 10), monto: num(x.monto), forma: x.forma, referencia: x.referencia, registradoPor: x.registrado_por }));
  }

  // ---------- partida contable ----------

  async cuentas(): Promise<Record<string, { cuenta: string; nombre: string }>> {
    const r = await this.pool.query('SELECT * FROM cuentas_contables');
    return Object.fromEntries(r.rows.map((x) => [String(x.concepto), { cuenta: String(x.cuenta), nombre: String(x.nombre) }]));
  }

  async guardarCuentas(c: Record<string, { cuenta: string; nombre: string }>) {
    for (const [concepto, v] of Object.entries(c)) {
      await this.pool.query('UPDATE cuentas_contables SET cuenta = $2, nombre = $3 WHERE concepto = $1', [concepto, v.cuenta, v.nombre]);
    }
  }

  /**
   * Partida resumen del mes por parqueo. Cuadra debe y haber.
   * PENDIENTE: confirmar con el contador el formato de importación de su sistema contable.
   */
  async partida(periodo: string, parqueoId: string): Promise<{ parqueo: { id: string; nombre: string }; periodo: string; lineas: LineaPartida[]; debe: number; haber: number }> {
    const { desde, hasta, validas, docs } = await this.datos(periodo, parqueoId);
    const cuentas = await this.cuentas();
    const turnos = await this.turnos.listar(desde, hasta, parqueoId);
    const caja = validas.filter((v: FilaReporte) => v.total > 0);
    const tarjeta = r2(caja.reduce((a, v) => a + (v.formaPago === 'efectivo' ? 0 : (v.montoTarjeta ?? v.total)), 0));
    const totalCaja = r2(caja.reduce((a, v) => a + v.total, 0));
    const efectivo = r2(totalCaja - tarjeta);
    const faltantes = r2(-turnos.filter((t) => t.diferencia < 0).reduce((a, t) => a + t.diferencia, 0));
    const sobrantes = r2(turnos.filter((t) => t.diferencia > 0).reduce((a, t) => a + t.diferencia, 0));
    const of = docs.filter((d) => d.tipo === 'CCF' || d.tipo === 'FCF');
    const nc = docs.filter((d) => d.tipo === 'NC');
    const fse = docs.filter((d) => d.tipo === 'FSE');
    const sum = (xs: { total: number }[]) => r2(xs.reduce((a, x) => a + x.total, 0));
    const ivaDe = (xs: { iva: number }[]) => r2(xs.reduce((a, x) => a + x.iva, 0));
    const ingresos = r2(caja.reduce((a, v) => a + v.gravada, 0) + of.reduce((a, d) => a + d.total - d.iva, 0));
    const iva = r2(ivaDe(caja) + ivaDe(of));
    const L: LineaPartida[] = [];
    const add = (concepto: string, debe: number, haber: number, detalle: string) => {
      if (Math.abs(debe) < 0.005 && Math.abs(haber) < 0.005) return;
      const c = cuentas[concepto] ?? { cuenta: '', nombre: concepto };
      L.push({ concepto, cuenta: c.cuenta, nombre: c.nombre, debe: r2(debe), haber: r2(haber), detalle });
    };
    add('efectivo', r2(efectivo - faltantes + sobrantes), 0, 'Efectivo de ventas de caja, ajustado por diferencias de cierre');
    add('tarjetas', tarjeta, 0, 'Cobros con tarjeta por liquidar del banco');
    add('clientes', sum(of), 0, 'Créditos fiscales y facturas de oficina');
    add('faltantes', faltantes, 0, 'Faltantes en cierres de caja');
    add('devoluciones', r2(nc.reduce((a, d) => a + d.total - d.iva, 0)), 0, 'Notas de crédito emitidas');
    add('iva_debito', ivaDe(nc), 0, 'IVA de notas de crédito');
    add('servicios_excluidos', sum(fse), 0, 'Facturas de sujeto excluido');
    add('ingresos', 0, ingresos, 'Ventas gravadas de caja y oficina');
    add('iva_debito', 0, iva, 'IVA débito fiscal de ventas');
    add('clientes', 0, sum(nc), 'Notas de crédito aplicadas a clientes');
    add('sobrantes', 0, sobrantes, 'Sobrantes en cierres de caja');
    add('cuentas_por_pagar', 0, sum(fse), 'Por pagar a sujetos excluidos');
    const debe = r2(L.reduce((a, l) => a + l.debe, 0));
    const haber = r2(L.reduce((a, l) => a + l.haber, 0));
    return { parqueo: { id: parqueoId, nombre: PARQUEOS[parqueoId]!.nombre }, periodo, lineas: L, debe, haber };
  }

  // ---------- control mensual ----------

  async control(periodo: string, parqueoId: string) {
    const { desde, hasta, ventas } = await this.datos(periodo, parqueoId);
    const turnos = await this.turnos.listar(desde, hasta, parqueoId);
    const ev = await this.pool.query(
      'SELECT tipo, momento, usuario, autorizado_por, monto, detalle FROM eventos_control WHERE parqueo_id = $1 AND momento BETWEEN $2 AND $3 ORDER BY momento',
      [parqueoId, `${desde}T00:00:00-06:00`, `${hasta}T23:59:59.999-06:00`],
    );
    const eventos = ev.rows.map((x) => ({ tipo: String(x.tipo), momento: new Date(x.momento).toISOString(), usuario: String(x.usuario), autorizadoPor: x.autorizado_por ?? null, monto: x.monto === null ? null : num(x.monto), detalle: JSON.parse(String(x.detalle)) as Record<string, unknown> }));
    const porCajero = new Map<string, { cajero: string; turnos: number; conDiferencia: number; faltantes: number; sobrantes: number; neto: number }>();
    for (const t of turnos) {
      const c = porCajero.get(t.cajero) ?? { cajero: t.cajero, turnos: 0, conDiferencia: 0, faltantes: 0, sobrantes: 0, neto: 0 };
      c.turnos++;
      if (t.diferencia !== 0) c.conDiferencia++;
      if (t.diferencia < 0) c.faltantes = r2(c.faltantes - t.diferencia);
      if (t.diferencia > 0) c.sobrantes = r2(c.sobrantes + t.diferencia);
      c.neto = r2(c.neto + t.diferencia);
      porCajero.set(t.cajero, c);
    }
    const de = (...tipos: string[]) => eventos.filter((e) => tipos.includes(e.tipo));
    const agrupar = (xs: typeof eventos) => ({ cantidad: xs.length, monto: r2(xs.reduce((a, e) => a + Math.abs(e.monto ?? 0), 0)) });
    const autorizadores = new Map<string, number>();
    for (const e of eventos) if (e.autorizadoPor) autorizadores.set(e.autorizadoPor, (autorizadores.get(e.autorizadoPor) ?? 0) + 1);
    const anuladas = ventas.filter((v) => v.anulada);
    return {
      parqueo: { id: parqueoId, nombre: PARQUEOS[parqueoId]!.nombre },
      periodo,
      diferenciasPorCajero: [...porCajero.values()].sort((a, b) => a.neto - b.neto),
      cortesias: { ...agrupar(de('cortesia')), detalle: de('cortesia') },
      convenios: agrupar(de('convenio')),
      anulaciones: { cantidad: anuladas.length, monto: r2(anuladas.reduce((a, v) => a + v.total, 0)), detalle: de('anulacion') },
      boletosPerdidos: ventas.filter((v) => v.boletoPerdido && !v.anulada).length,
      boletosAnulados: { ...agrupar(de('boleto_anulado')), detalle: de('boleto_anulado') },
      depuraciones: { ...agrupar(de('boleto_depurado')), detalle: de('boleto_depurado') },
      correcciones: agrupar(de('boleto_corregido')),
      retiros: agrupar(de('retiro')),
      egresos: agrupar(de('egreso')),
      reimpresiones: agrupar(de('reimpresion_boleto', 'reimpresion_factura')),
      sobrecupos: agrupar(de('sobrecupo')),
      fondosDiferentes: agrupar(de('fondo_diferente')),
      cierresForzados: turnos.filter((t) => t.cerradoPor).length,
      autorizaciones: [...autorizadores.entries()].map(([nombre, cantidad]) => ({ nombre, cantidad })).sort((a, b) => b.cantidad - a.cantidad),
    };
  }
}

const CobroSchema = z.object({
  documentoId: z.string().uuid(),
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  monto: z.number().positive().max(10_000_000),
  forma: z.enum(['Transferencia', 'Cheque', 'Efectivo', 'Tarjeta', 'Compensación']),
  referencia: z.string().trim().max(60).default(''),
});
const CuentasSchema = z.record(z.object({ cuenta: z.string().trim().min(1).max(30), nombre: z.string().trim().min(2).max(120) }));

@Controller('mensual')
@UseGuards(AdminGuard)
export class MensualController {
  constructor(
    private readonly mensual: MensualService,
    private readonly periodos: PeriodosRepository,
    private readonly bitacora: BitacoraRepository,
  ) {}

  private log(usuario: string, accion: string) {
    return this.bitacora.registrar({ origen: 'panel', usuario, accion });
  }

  @Get('libro-contribuyentes')
  async libro(@Query(new ZodPipe(z.object({ periodo: Periodo, parqueo: ParqueoId.optional() }))) q: { periodo: string; parqueo?: string }) {
    return { periodo: q.periodo, filas: (await this.mensual.libroContribuyentes(q.periodo, q.parqueo)).map((f) => ({ ...f, parqueo: { id: f.parqueoId, nombre: PARQUEOS[f.parqueoId]!.nombre } })) };
  }

  @Get('f07')
  async f07(@Query(new ZodPipe(z.object({ periodo: Periodo, parqueo: ParqueoId.optional() }))) q: { periodo: string; parqueo?: string }) {
    return { periodo: q.periodo, parqueos: await this.mensual.f07(q.periodo, q.parqueo) };
  }

  @Get('anexo')
  async anexo(@Query(new ZodPipe(z.object({ periodo: Periodo, tipo: z.enum(['consumidor-final', 'contribuyentes', 'sujetos-excluidos']), parqueo: ParqueoId.optional() }))) q: { periodo: string; tipo: 'consumidor-final' | 'contribuyentes' | 'sujetos-excluidos'; parqueo?: string }) {
    return { periodo: q.periodo, tipo: q.tipo, csv: await this.mensual.anexo(q.periodo, q.tipo, q.parqueo), aviso: 'Validar el formato con el contador antes de subirlo a Hacienda.' };
  }

  @Get('periodos')
  async periodosLista(@Query(new ZodPipe(z.object({ periodo: Periodo.optional() }))) q: { periodo?: string }) {
    return { periodos: await this.periodos.listar(), pendientes: q.periodo ? await this.mensual.pendientesCierre(q.periodo) : [] };
  }

  @Post('periodos/:periodo/cerrar')
  @HttpCode(200)
  async cerrar(@UsuarioPanel() quien: string, @Param('periodo') periodo: string, @Body(new ZodPipe(z.object({ forzar: z.boolean().default(false), motivo: z.string().trim().max(500).optional() }))) b: { forzar: boolean; motivo?: string }) {
    if (!Periodo.safeParse(periodo).success) throw new BadRequestException({ mensaje: 'Período AAAA-MM' });
    if (await this.periodos.cerrado(`${periodo}-01`)) throw new ConflictException({ mensaje: 'El período ya está cerrado.' });
    const pendientes = await this.mensual.pendientesCierre(periodo);
    if (pendientes.length && !(b.forzar && b.motivo && b.motivo.length >= 5)) {
      throw new ConflictException({ mensaje: `Hay pendientes antes de cerrar ${periodo}: ${pendientes.join(' ')}`, pendientes });
    }
    await this.periodos.cerrar(periodo, quien);
    await this.log(quien, `Cerró el período ${periodo}${pendientes.length ? ` con pendientes: ${b.motivo}` : ''}`);
    return { ok: true };
  }

  @Post('periodos/:periodo/reabrir')
  @HttpCode(200)
  async reabrir(@UsuarioPanel() quien: string, @Param('periodo') periodo: string, @Body(new ZodPipe(z.object({ motivo: z.string().trim().min(5, 'Escriba el motivo (al menos 5 caracteres)').max(500) }))) b: { motivo: string }) {
    if (!(await this.periodos.cerrado(`${periodo}-01`))) throw new ConflictException({ mensaje: 'El período no está cerrado.' });
    await this.periodos.reabrir(periodo, quien, b.motivo);
    await this.log(quien, `Reabrió el período ${periodo}: ${b.motivo}`);
    return { ok: true };
  }

  @Get('abonos')
  async abonos(@Query(new ZodPipe(z.object({ periodo: Periodo }))) q: { periodo: string }) {
    return { periodo: q.periodo, abonos: await this.mensual.abonosPorFacturar(q.periodo) };
  }

  @Post('abonos/facturar')
  @HttpCode(200)
  async facturar(@UsuarioPanel() quien: string, @Body(new ZodPipe(z.object({ periodo: Periodo, abonos: z.array(z.string().uuid()).max(500).nullable().default(null) }))) b: { periodo: string; abonos: string[] | null }) {
    await this.periodos.exigirAbierto(fechaLocal(Date.now()), 'La facturación');
    const r = await this.mensual.facturarAbonos(b.periodo, b.abonos, quien);
    await this.log(quien, `Facturación de abonados ${b.periodo}: ${r.emitidos.length} documento(s)${r.omitidos.length ? `, ${r.omitidos.length} omitido(s)` : ''}`);
    return r;
  }

  @Get('cxc')
  async cxc(@Query(new ZodPipe(z.object({ corte: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), parqueo: ParqueoId.optional() }))) q: { corte?: string; parqueo?: string }) {
    const corte = q.corte ?? fechaLocal(Date.now());
    const cuentas = await this.mensual.cuentasPorCobrar(corte, q.parqueo);
    const tramos = ['0-30', '31-60', '61-90', '>90'] as const;
    const ids = q.parqueo ? [q.parqueo] : parqueosActivos().map((p) => p.id);
    return {
      corte,
      parqueos: ids.map((id) => {
        const c = cuentas.filter((x) => x.parqueoId === id);
        return { parqueo: { id, nombre: PARQUEOS[id]!.nombre }, total: r2(c.reduce((a, x) => a + x.saldo, 0)), tramos: tramos.map((t) => ({ tramo: t, saldo: r2(c.filter((x) => x.tramo === t).reduce((a, x) => a + x.saldo, 0)) })), documentos: c };
      }),
    };
  }

  @Get('cxc/:documentoId/cobros')
  async cobros(@Param('documentoId') id: string) {
    if (!z.string().uuid().safeParse(id).success) throw new NotFoundException();
    return { cobros: await this.mensual.cobrosDe(id) };
  }

  @Post('cobros')
  async cobro(@UsuarioPanel() quien: string, @Body(new ZodPipe(CobroSchema)) b: z.infer<typeof CobroSchema>) {
    await this.periodos.exigirAbierto(b.fecha, 'El pago');
    const r = await this.mensual.registrarCobro(b, quien);
    await this.log(quien, `Pago de ${r.cliente} al documento ${r.numeroControl}: $${b.monto.toFixed(2)} (${b.forma}${b.referencia ? ' ' + b.referencia : ''}). Saldo $${r.saldo.toFixed(2)}`);
    return r;
  }

  @Get('cuentas')
  async cuentas() {
    return { cuentas: await this.mensual.cuentas() };
  }

  @Put('cuentas')
  async guardarCuentas(@UsuarioPanel() quien: string, @Body(new ZodPipe(CuentasSchema)) b: z.infer<typeof CuentasSchema>) {
    await this.mensual.guardarCuentas(b);
    await this.log(quien, 'Actualizó las cuentas contables de la partida mensual');
    return { cuentas: await this.mensual.cuentas() };
  }

  @Get('partida')
  async partida(@Query(new ZodPipe(z.object({ periodo: Periodo, parqueo: ParqueoId.optional() }))) q: { periodo: string; parqueo?: string }) {
    const ids = q.parqueo ? [q.parqueo] : parqueosActivos().map((p) => p.id);
    return { periodo: q.periodo, partidas: await Promise.all(ids.map((id) => this.mensual.partida(q.periodo, id))), aviso: 'Validar cuentas y formato de importación con el contador.' };
  }

  @Get('control')
  async control(@Query(new ZodPipe(z.object({ periodo: Periodo, parqueo: ParqueoId.optional() }))) q: { periodo: string; parqueo?: string }) {
    const ids = q.parqueo ? [q.parqueo] : parqueosActivos().map((p) => p.id);
    return { periodo: q.periodo, parqueos: await Promise.all(ids.map((id) => this.mensual.control(q.periodo, id))) };
  }
}

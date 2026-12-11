import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Inject, Injectable, NotFoundException, Param, Post, Query, UseGuards } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import { BitacoraRepository } from '../admin/administracion';
import { AdminGuard, UsuarioPanel } from '../comun/auth';
import { fechaLocal } from '../comun/fechas';
import { ZodPipe } from '../comun/zod.pipe';
import { PARQUEOS, parqueosActivos } from '../config';
import { POOL } from '../db/db';
import { EstadoCajasRepository } from '../ventas/estado-cajas';
import { TurnosRepository, type FilaTurno } from '../ventas/turnos';
import { VentasRepository } from '../ventas/ventas.repository';

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const dia = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const Fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha AAAA-MM-DD');
const ParqueoId = z.string().refine((p) => p in PARQUEOS, 'Parqueo desconocido');

export interface Deposito {
  id: string;
  parqueoId: string;
  fecha: string;
  banco: string;
  cuenta: string;
  boleta: string;
  monto: number;
  fechaDeposito: string;
  registradoPor: string;
}

export interface LoteTarjeta {
  id: string;
  parqueoId: string;
  fecha: string;
  terminal: string;
  lote: string;
  monto: number;
  registradoPor: string;
}

/** Períodos mensuales cerrados: nada del mes se modifica hasta reabrirlo con motivo. */
@Injectable()
export class PeriodosRepository {
  constructor(@Inject(POOL) private readonly pool: Pool) {}

  async listar(): Promise<{ periodo: string; estado: string; cerradoPor: string | null; cerradoEn: string | null; reabiertoPor: string | null; reabiertoEn: string | null; motivoReapertura: string | null }[]> {
    const r = await this.pool.query('SELECT * FROM periodos ORDER BY periodo DESC');
    return r.rows.map((x) => ({
      periodo: String(x.periodo),
      estado: String(x.estado),
      cerradoPor: x.cerrado_por ?? null,
      cerradoEn: x.cerrado_en ? new Date(x.cerrado_en).toISOString() : null,
      reabiertoPor: x.reabierto_por ?? null,
      reabiertoEn: x.reabierto_en ? new Date(x.reabierto_en).toISOString() : null,
      motivoReapertura: x.motivo_reapertura ?? null,
    }));
  }

  async cerrado(fecha: string): Promise<boolean> {
    const r = await this.pool.query("SELECT 1 FROM periodos WHERE periodo = $1 AND estado = 'cerrado'", [fecha.slice(0, 7)]);
    return r.rows.length > 0;
  }

  /** Lanza 409 si la fecha cae en un período cerrado. */
  async exigirAbierto(fecha: string, que = 'Este cambio'): Promise<void> {
    if (await this.cerrado(fecha)) throw new ConflictException({ mensaje: `${que} corresponde al período ${fecha.slice(0, 7)}, que ya está cerrado. Un administrador puede reabrirlo con motivo.` });
  }

  async cerrar(periodo: string, por: string): Promise<void> {
    await this.pool.query('DELETE FROM periodos WHERE periodo = $1', [periodo]);
    await this.pool.query("INSERT INTO periodos (periodo, estado, cerrado_por, cerrado_en) VALUES ($1, 'cerrado', $2, NOW())", [periodo, por]);
  }

  async reabrir(periodo: string, por: string, motivo: string): Promise<void> {
    await this.pool.query("UPDATE periodos SET estado = 'abierto', reabierto_por = $2, reabierto_en = NOW(), motivo_reapertura = $3 WHERE periodo = $1", [periodo, por, motivo]);
  }
}

@Injectable()
export class CierresRepository {
  constructor(@Inject(POOL) private readonly pool: Pool) {}

  async depositos(parqueoId: string, desde: string, hasta = desde): Promise<Deposito[]> {
    const r = await this.pool.query('SELECT * FROM depositos WHERE parqueo_id = $1 AND fecha BETWEEN $2 AND $3 ORDER BY creado_en', [parqueoId, desde, hasta]);
    return r.rows.map((x) => ({ id: String(x.id), parqueoId: String(x.parqueo_id), fecha: dia(x.fecha), banco: x.banco, cuenta: x.cuenta, boleta: x.boleta, monto: num(x.monto), fechaDeposito: dia(x.fecha_deposito), registradoPor: x.registrado_por }));
  }

  async lotes(parqueoId: string, desde: string, hasta = desde): Promise<LoteTarjeta[]> {
    const r = await this.pool.query('SELECT * FROM lotes_tarjeta WHERE parqueo_id = $1 AND fecha BETWEEN $2 AND $3 ORDER BY creado_en', [parqueoId, desde, hasta]);
    return r.rows.map((x) => ({ id: String(x.id), parqueoId: String(x.parqueo_id), fecha: dia(x.fecha), terminal: x.terminal, lote: x.lote, monto: num(x.monto), registradoPor: x.registrado_por }));
  }

  async guardarDeposito(d: Omit<Deposito, 'id'>): Promise<Deposito> {
    const id = randomUUID();
    await this.pool.query('INSERT INTO depositos (id, parqueo_id, fecha, banco, cuenta, boleta, monto, fecha_deposito, registrado_por) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [
      id, d.parqueoId, d.fecha, d.banco, d.cuenta, d.boleta, d.monto, d.fechaDeposito, d.registradoPor,
    ]);
    return { id, ...d };
  }

  async guardarLote(d: Omit<LoteTarjeta, 'id'>): Promise<LoteTarjeta> {
    const id = randomUUID();
    await this.pool.query('INSERT INTO lotes_tarjeta (id, parqueo_id, fecha, terminal, lote, monto, registrado_por) VALUES ($1,$2,$3,$4,$5,$6,$7)', [id, d.parqueoId, d.fecha, d.terminal, d.lote, d.monto, d.registradoPor]);
    return { id, ...d };
  }

  async buscarRegistro(tabla: 'depositos' | 'lotes_tarjeta', id: string): Promise<{ parqueoId: string; fecha: string } | null> {
    const r = await this.pool.query(`SELECT parqueo_id, fecha FROM ${tabla} WHERE id = $1`, [id]);
    return r.rows.length ? { parqueoId: String(r.rows[0].parqueo_id), fecha: dia(r.rows[0].fecha) } : null;
  }

  async eliminar(tabla: 'depositos' | 'lotes_tarjeta', id: string): Promise<void> {
    await this.pool.query(`DELETE FROM ${tabla} WHERE id = $1`, [id]);
  }

  async buscarTurno(id: string): Promise<{ parqueoId: string; fecha: string; cajero: string } | null> {
    const r = await this.pool.query('SELECT parqueo_id, fecha_operacion, cajero FROM turnos WHERE id = $1', [id]);
    return r.rows.length ? { parqueoId: String(r.rows[0].parqueo_id), fecha: dia(r.rows[0].fecha_operacion), cajero: String(r.rows[0].cajero) } : null;
  }

  async cierre(parqueoId: string, fecha: string) {
    const r = await this.pool.query('SELECT * FROM cierres_diarios WHERE parqueo_id = $1 AND fecha = $2', [parqueoId, fecha]);
    const x = r.rows[0];
    if (!x) return null;
    return {
      estado: String(x.estado) as 'aprobado' | 'reabierto',
      comentario: x.comentario ?? null,
      aprobadoPor: String(x.aprobado_por),
      aprobadoEn: new Date(x.aprobado_en).toISOString(),
      reabiertoPor: x.reabierto_por ?? null,
      reabiertoEn: x.reabierto_en ? new Date(x.reabierto_en).toISOString() : null,
      motivoReapertura: x.motivo_reapertura ?? null,
      resumen: JSON.parse(String(x.resumen)) as unknown,
    };
  }

  /** Días aprobados de un parqueo en un rango (para el cierre mensual). */
  async diasAprobados(parqueoId: string, desde: string, hasta: string): Promise<Set<string>> {
    const r = await this.pool.query("SELECT fecha FROM cierres_diarios WHERE parqueo_id = $1 AND fecha BETWEEN $2 AND $3 AND estado = 'aprobado'", [parqueoId, desde, hasta]);
    return new Set(r.rows.map((x) => dia(x.fecha)));
  }

  async aprobar(parqueoId: string, fecha: string, resumen: unknown, por: string, comentario: string | null): Promise<void> {
    await this.pool.query('DELETE FROM cierres_diarios WHERE parqueo_id = $1 AND fecha = $2', [parqueoId, fecha]);
    await this.pool.query("INSERT INTO cierres_diarios (parqueo_id, fecha, estado, resumen, comentario, aprobado_por) VALUES ($1,$2,'aprobado',$3,$4,$5)", [parqueoId, fecha, JSON.stringify(resumen), comentario, por]);
  }

  async reabrir(parqueoId: string, fecha: string, por: string, motivo: string): Promise<void> {
    await this.pool.query("UPDATE cierres_diarios SET estado = 'reabierto', reabierto_por = $3, reabierto_en = NOW(), motivo_reapertura = $4 WHERE parqueo_id = $1 AND fecha = $2", [parqueoId, fecha, por, motivo]);
  }

  async revisarTurno(id: string, estado: 'aprobado' | 'observado', por: string, comentario: string | null): Promise<void> {
    await this.pool.query('UPDATE turnos SET revision_estado = $2, revisado_por = $3, revisado_en = NOW(), comentario_revision = $4 WHERE id = $1', [id, estado, por, comentario]);
  }
}

/** Calcula el cierre de una jornada de un parqueo con todas sus cajas y turnos. */
@Injectable()
export class CierreDiarioService {
  constructor(
    private readonly ventas: VentasRepository,
    private readonly turnos: TurnosRepository,
    private readonly estados: EstadoCajasRepository,
    private readonly cierres: CierresRepository,
    private readonly periodos: PeriodosRepository,
  ) {}

  async calcular(parqueoId: string, fecha: string) {
    const [todas, turnos, estados, depositos, lotes, cierre, periodoCerrado] = await Promise.all([
      this.ventas.ventasParaReporte(fecha, fecha, parqueoId, undefined, true),
      this.turnos.listar(fecha, fecha, parqueoId),
      this.estados.listar(),
      this.cierres.depositos(parqueoId, fecha),
      this.cierres.lotes(parqueoId, fecha),
      this.cierres.cierre(parqueoId, fecha),
      this.periodos.cerrado(fecha),
    ]);
    const ventas = todas.filter((v) => !v.anulada);
    const anuladas = todas.filter((v) => v.anulada);
    const tarjeta = r2(ventas.reduce((a, v) => a + (v.formaPago === 'efectivo' ? 0 : (v.montoTarjeta ?? v.total)), 0));
    const total = r2(ventas.reduce((a, v) => a + v.total, 0));
    const hoy = fechaLocal(Date.now());
    // Turnos aún abiertos en las cajas de este parqueo que empezaron en esta jornada o antes.
    const abiertos = estados
      .filter((e) => e.parqueoId === parqueoId && e.datos.turno && fechaLocal(e.datos.turno.abiertoEn) <= fecha && fecha <= hoy)
      .map((e) => ({ cajaId: e.cajaId, cajero: e.datos.turno!.cajero, abiertoEn: e.datos.turno!.abiertoEn, reportadoEn: e.momento }));
    const enCola = estados.filter((e) => e.parqueoId === parqueoId && e.datos.colaContingencia > 0).reduce((a, e) => a + e.datos.colaContingencia, 0);
    const sinTransmitir = ventas.filter((v) => v.pendiente).length;
    const porRevisar = turnos.filter((t) => t.revisionEstado === 'pendiente');
    const observados = turnos.filter((t) => t.revisionEstado === 'observado');
    // Efectivo que sale del parqueo: lo declarado menos el fondo que queda, más las sangrías del día.
    const aDepositar = r2(turnos.reduce((a, t) => a + t.declarado - (t.fondoQueda ?? 0) + t.retiros, 0));
    const depositado = r2(depositos.reduce((a, d) => a + d.monto, 0));
    const lotesTotal = r2(lotes.reduce((a, l) => a + l.monto, 0));
    const bloqueos: string[] = [];
    if (abiertos.length) bloqueos.push(`${abiertos.length} turno(s) abierto(s): ${abiertos.map((a) => `${a.cajero} en ${a.cajaId}`).join(', ')}.`);
    if (enCola || sinTransmitir) bloqueos.push(`${enCola + sinTransmitir} DTE en contingencia sin transmitir a Hacienda.`);
    if (porRevisar.length) bloqueos.push(`${porRevisar.length} cierre(s) de caja con diferencia o forzados sin revisar.`);
    if (periodoCerrado) bloqueos.push(`El período ${fecha.slice(0, 7)} está cerrado.`);
    if (fecha > hoy) bloqueos.push('La jornada aún no ocurre.');
    const resumen = {
      parqueo: { id: parqueoId, nombre: PARQUEOS[parqueoId]!.nombre },
      fecha,
      ventas: {
        documentos: ventas.length,
        total,
        gravada: r2(ventas.reduce((a, v) => a + v.gravada, 0)),
        iva: r2(ventas.reduce((a, v) => a + v.iva, 0)),
        efectivo: r2(total - tarjeta),
        tarjeta,
        creditosFiscales: ventas.filter((v) => v.tipoDte === '03').length,
        sinDte: ventas.filter((v) => v.total === 0).length,
        anuladas: { documentos: anuladas.length, total: r2(anuladas.reduce((a, v) => a + v.total, 0)) },
        descuentos: { documentos: ventas.filter((v) => v.descuento).length, total: r2(ventas.reduce((a, v) => a + (v.descuento?.monto ?? 0), 0)) },
        observadas: ventas.filter((v) => v.observada).length,
      },
      turnos: turnos.map((t) => resumenTurno(t)),
      abiertos,
      contingencia: { enCola, sinTransmitir },
      efectivo: {
        declarado: r2(turnos.reduce((a, t) => a + t.declarado, 0)),
        diferencias: r2(turnos.reduce((a, t) => a + t.diferencia, 0)),
        retiros: r2(turnos.reduce((a, t) => a + t.retiros, 0)),
        fondoQueda: r2(turnos.reduce((a, t) => a + (t.fondoQueda ?? 0), 0)),
        aDepositar,
        depositado,
        diferenciaDeposito: r2(depositado - aDepositar),
      },
      tarjetas: { vendido: tarjeta, lotes: lotesTotal, diferencia: r2(lotesTotal - tarjeta) },
      depositos,
      lotes,
      revision: { pendientes: porRevisar.length, observados: observados.length },
      bloqueos,
    };
    return { ...resumen, cierre, periodoCerrado, puedeAprobar: bloqueos.length === 0 && cierre?.estado !== 'aprobado' };
  }
}

function resumenTurno(t: FilaTurno) {
  return {
    id: t.id,
    cajaId: t.cajaId,
    cajero: t.cajero,
    abiertoEn: t.abiertoEn,
    cerradoEn: t.cerradoEn,
    documentos: t.documentos,
    totalVentas: t.totalVentas,
    efectivo: t.totalEfectivo,
    tarjeta: t.totalTarjeta,
    fondo: t.fondo,
    retiros: t.retiros,
    ingresos: t.ingresos,
    egresos: t.egresos,
    devoluciones: t.devoluciones,
    declarado: t.declarado,
    diferencia: t.diferencia,
    fondoQueda: t.fondoQueda,
    justificacion: t.justificacion,
    cerradoPor: t.cerradoPor,
    autorizadoPor: t.autorizadoPor,
    contingenciaTraspasada: t.contingenciaTraspasada,
    revisionEstado: t.revisionEstado,
    revisadoPor: t.revisadoPor,
    comentarioRevision: t.comentarioRevision,
  };
}

const DepositoSchema = z.object({
  parqueoId: ParqueoId,
  fecha: Fecha,
  banco: z.string().trim().min(2).max(80),
  cuenta: z.string().trim().max(40).default(''),
  boleta: z.string().trim().min(3).max(40),
  monto: z.number().positive().max(1_000_000),
  fechaDeposito: Fecha,
});
const LoteSchema = z.object({
  parqueoId: ParqueoId,
  fecha: Fecha,
  terminal: z.string().trim().min(1).max(40),
  lote: z.string().trim().min(1).max(40),
  monto: z.number().min(0).max(1_000_000),
});
const AprobarSchema = z.object({ parqueoId: ParqueoId, fecha: Fecha, comentario: z.string().trim().max(500).optional() });
const ReabrirSchema = z.object({ parqueoId: ParqueoId, fecha: Fecha, motivo: z.string().trim().min(5, 'Escriba el motivo (al menos 5 caracteres)').max(500) });
const RevisionSchema = z.object({ estado: z.enum(['aprobado', 'observado']), comentario: z.string().trim().max(500).optional() });

/** Cierre diario por parqueo: consolida cajas y turnos, depósitos, tarjetas y revisión de diferencias. */
@Controller('cierre-diario')
@UseGuards(AdminGuard)
export class CierreDiarioController {
  constructor(
    private readonly servicio: CierreDiarioService,
    private readonly cierres: CierresRepository,
    private readonly periodos: PeriodosRepository,
    private readonly bitacora: BitacoraRepository,
    private readonly turnos: TurnosRepository,
  ) {}

  private log(usuario: string, accion: string, parqueoId?: string) {
    return this.bitacora.registrar({ origen: 'panel', usuario, accion, parqueoId });
  }

  /** Jornada de cada parqueo por separado (nunca consolidado entre parqueos). */
  @Get()
  async ver(@Query(new ZodPipe(z.object({ fecha: Fecha, parqueo: ParqueoId.optional() }))) q: { fecha: string; parqueo?: string }) {
    const ids = q.parqueo ? [q.parqueo] : parqueosActivos().map((p) => p.id);
    return { fecha: q.fecha, parqueos: await Promise.all(ids.map((id) => this.servicio.calcular(id, q.fecha))) };
  }

  /** Estado de los cierres de un rango de días (para ver qué días faltan por aprobar). */
  @Get('estado')
  async estado(@Query(new ZodPipe(z.object({ desde: Fecha, hasta: Fecha }))) q: { desde: string; hasta: string }) {
    const parqueos = [];
    const turnos = await this.turnos.listar(q.desde, q.hasta);
    for (const p of parqueosActivos()) {
      const aprobados = await this.cierres.diasAprobados(p.id, q.desde, q.hasta);
      // Solo cuentan como pendientes las jornadas con turnos cerrados.
      const conActividad = new Set(turnos.filter((t) => t.parqueoId === p.id).map((t) => t.fecha));
      parqueos.push({ id: p.id, nombre: p.nombre, aprobados: [...aprobados].sort(), pendientes: [...conActividad].filter((f) => !aprobados.has(f)).sort() });
    }
    return { desde: q.desde, hasta: q.hasta, parqueos };
  }

  private async noAprobado(parqueoId: string, fecha: string) {
    await this.periodos.exigirAbierto(fecha, 'La jornada');
    if ((await this.cierres.cierre(parqueoId, fecha))?.estado === 'aprobado') throw new ConflictException({ mensaje: 'La jornada ya está aprobada. Reábrala con motivo para cambiarla.' });
  }

  @Post('depositos')
  async deposito(@UsuarioPanel() quien: string, @Body(new ZodPipe(DepositoSchema)) b: z.infer<typeof DepositoSchema>) {
    await this.noAprobado(b.parqueoId, b.fecha);
    if (b.fechaDeposito < b.fecha) throw new BadRequestException({ mensaje: 'La fecha del depósito no puede ser anterior a la jornada.' });
    const d = await this.cierres.guardarDeposito({ ...b, registradoPor: quien });
    await this.log(quien, `Depósito de la jornada ${b.fecha}: ${b.banco} boleta ${b.boleta}, $${b.monto.toFixed(2)}`, b.parqueoId);
    return d;
  }

  @Post('lotes')
  async lote(@UsuarioPanel() quien: string, @Body(new ZodPipe(LoteSchema)) b: z.infer<typeof LoteSchema>) {
    await this.noAprobado(b.parqueoId, b.fecha);
    const l = await this.cierres.guardarLote({ ...b, registradoPor: quien });
    await this.log(quien, `Cierre de lote de tarjetas ${b.fecha}: terminal ${b.terminal}, lote ${b.lote}, $${b.monto.toFixed(2)}`, b.parqueoId);
    return l;
  }

  @Delete(':tipo/:id')
  async eliminar(@UsuarioPanel() quien: string, @Param('tipo') tipo: string, @Param('id') id: string) {
    if (tipo !== 'depositos' && tipo !== 'lotes') throw new NotFoundException();
    const tabla = tipo === 'depositos' ? 'depositos' : 'lotes_tarjeta';
    if (!z.string().uuid().safeParse(id).success) throw new NotFoundException({ mensaje: 'Registro no encontrado' });
    const r = await this.cierres.buscarRegistro(tabla, id);
    if (!r) throw new NotFoundException({ mensaje: 'Registro no encontrado' });
    await this.noAprobado(r.parqueoId, r.fecha);
    await this.cierres.eliminar(tabla, id);
    await this.log(quien, `Eliminó un ${tipo === 'depositos' ? 'depósito' : 'cierre de lote'} de la jornada ${r.fecha}`, r.parqueoId);
    return { ok: true };
  }

  @Post('aprobar')
  @HttpCode(200)
  async aprobar(@UsuarioPanel() quien: string, @Body(new ZodPipe(AprobarSchema)) b: z.infer<typeof AprobarSchema>) {
    const r = await this.servicio.calcular(b.parqueoId, b.fecha);
    if (r.cierre?.estado === 'aprobado') throw new ConflictException({ mensaje: 'La jornada ya está aprobada.' });
    if (r.bloqueos.length) throw new ConflictException({ mensaje: `No se puede aprobar: ${r.bloqueos.join(' ')}`, bloqueos: r.bloqueos });
    const descuadre = r.efectivo.diferenciaDeposito !== 0 || r.tarjetas.diferencia !== 0;
    if (descuadre && !b.comentario?.trim()) {
      throw new BadRequestException({ mensaje: 'Hay diferencia entre lo depositado o los lotes de tarjeta y lo vendido. Explique la diferencia en el comentario para aprobar.' });
    }
    const { cierre: _c, periodoCerrado: _p, puedeAprobar: _a, ...resumen } = r;
    await this.cierres.aprobar(b.parqueoId, b.fecha, resumen, quien, b.comentario?.trim() || null);
    await this.log(quien, `Aprobó el cierre diario del ${b.fecha}: ventas $${r.ventas.total.toFixed(2)}, a depositar $${r.efectivo.aDepositar.toFixed(2)}, depositado $${r.efectivo.depositado.toFixed(2)}`, b.parqueoId);
    return this.servicio.calcular(b.parqueoId, b.fecha);
  }

  @Post('reabrir')
  @HttpCode(200)
  async reabrir(@UsuarioPanel() quien: string, @Body(new ZodPipe(ReabrirSchema)) b: z.infer<typeof ReabrirSchema>) {
    await this.periodos.exigirAbierto(b.fecha, 'La jornada');
    if ((await this.cierres.cierre(b.parqueoId, b.fecha))?.estado !== 'aprobado') throw new ConflictException({ mensaje: 'La jornada no está aprobada.' });
    await this.cierres.reabrir(b.parqueoId, b.fecha, quien, b.motivo);
    await this.log(quien, `Reabrió el cierre diario del ${b.fecha}: ${b.motivo}`, b.parqueoId);
    return this.servicio.calcular(b.parqueoId, b.fecha);
  }

  /** El supervisor revisa un cierre de caja con diferencia (o forzado): lo aprueba u observa con comentario. */
  @Post('turnos/:id/revision')
  @HttpCode(200)
  async revisar(@UsuarioPanel() quien: string, @Param('id') id: string, @Body(new ZodPipe(RevisionSchema)) b: z.infer<typeof RevisionSchema>) {
    if (b.estado === 'observado' && !b.comentario) throw new BadRequestException({ mensaje: 'Escriba la observación.' });
    if (!z.string().uuid().safeParse(id).success) throw new NotFoundException({ mensaje: 'Turno no encontrado' });
    const r = await this.cierres.buscarTurno(id);
    if (!r) throw new NotFoundException({ mensaje: 'Turno no encontrado' });
    await this.noAprobado(r.parqueoId, r.fecha);
    await this.cierres.revisarTurno(id, b.estado, quien, b.comentario ?? null);
    await this.log(quien, `Revisión del cierre de ${r.cajero} (${r.fecha}): ${b.estado}${b.comentario ? `. ${b.comentario}` : ''}`, r.parqueoId);
    return { ok: true };
  }
}

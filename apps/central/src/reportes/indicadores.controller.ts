import { Controller, Get, Inject, Query, UseGuards } from '@nestjs/common';
import type { Pool } from 'pg';
import { z } from 'zod';
import { AdminGuard } from '../comun/auth';
import { fechaLocal } from '../comun/fechas';
import { estadoLicencia, MODULOS_ADICIONALES } from '../comun/licencias';
import { ZodPipe } from '../comun/zod.pipe';
import { CONFIG, PARQUEOS, parqueosActivos, type Config } from '../config';
import { POOL } from '../db/db';
import { CamarasRepository, EstadoCajasRepository } from '../ventas/estado-cajas';
import { VentasRepository } from '../ventas/ventas.repository';
import { fechasDelRango, fugas } from './calculos';
import { calcularIndicadores, DEFINICIONES, PROCESOS, type DatosIndicadores, type Estado } from './indicadores';

const FiltroSchema = z
  .object({
    desde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    hasta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    parqueo: z.string().refine((p) => p in PARQUEOS, 'Parqueo desconocido').optional(),
  })
  .refine((f) => f.desde <= f.hasta, { message: 'desde debe ser anterior o igual a hasta', path: ['desde'] })
  .refine((f) => fechasDelRango(f.desde, f.hasta).length <= 370, { message: 'El rango máximo es de un año', path: ['hasta'] });
type Filtro = z.infer<typeof FiltroSchema>;

const ms = (v: unknown) => new Date(v as string).getTime();
const dia = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
const num = (v: unknown) => Number(v ?? 0);

/**
 * Módulo adicional «Indicadores»: los 35 KPIs del Mapa BPMN, por parqueo.
 * Solo devuelve datos de los parqueos con licencia vigente; los demás vienen marcados como bloqueados.
 */
@Controller('reportes/indicadores')
@UseGuards(AdminGuard)
export class IndicadoresController {
  constructor(
    @Inject(CONFIG) private readonly config: Config,
    @Inject(POOL) private readonly pool: Pool,
    private readonly ventas: VentasRepository,
    private readonly camaras: CamarasRepository,
    private readonly estados: EstadoCajasRepository,
  ) {}

  private licencias() {
    const hoy = fechaLocal(Date.now());
    return parqueosActivos().map((p) => ({ parqueo: { id: p.id, nombre: p.nombre }, ...estadoLicencia(this.config.modulos.indicadores, p.id, hoy) }));
  }

  /** Estado de la licencia del módulo en cada parqueo (para mostrar u ocultar el menú del panel). */
  @Get('licencia')
  licencia() {
    return { modulo: 'indicadores', nombre: MODULOS_ADICIONALES.indicadores.nombre, parqueos: this.licencias() };
  }

  /** Catálogo de indicadores: definición, fórmula y meta. */
  @Get('catalogo')
  catalogo() {
    return { procesos: PROCESOS, indicadores: DEFINICIONES.map(({ regla: _r, ...d }) => d) };
  }

  @Get()
  async indicadores(@Query(new ZodPipe(FiltroSchema)) f: Filtro) {
    const lic = this.licencias().filter((l) => !f.parqueo || l.parqueo.id === f.parqueo);
    const parqueos = [];
    for (const l of lic) {
      if (!l.activa) {
        parqueos.push({ ...l, indicadores: null, resumen: null });
        continue;
      }
      const datos = await this.datos(l.parqueo.id, f.desde, f.hasta);
      const indicadores = calcularIndicadores(datos);
      const resumen = indicadores.reduce((a, i) => ((a[i.estado] = (a[i.estado] ?? 0) + 1), a), {} as Partial<Record<Estado, number>>);
      parqueos.push({ ...l, indicadores, resumen });
    }
    return { desde: f.desde, hasta: f.hasta, procesos: PROCESOS, parqueos };
  }

  private async datos(parqueoId: string, desde: string, hasta: string): Promise<DatosIndicadores> {
    const ini = `${desde}T00:00:00-06:00`;
    const fin = `${hasta}T23:59:59.999-06:00`;
    const ahora = Math.min(Date.now(), ms(fin));
    const finMasUno = new Date(ms(fin) + 86_400_000).toISOString();
    const q = (sql: string, params: unknown[]) => this.pool.query(sql, params).then((r) => r.rows as Record<string, unknown>[]);
    const [ventas, turnos, eventos, lecturas, cierres, alertas, documentos, abonos, periodos, estados, ventasFuga] = await Promise.all([
      this.ventas.ventasParaReporte(desde, hasta, parqueoId, undefined, true),
      q('SELECT cajero, diferencia, abierto_en, cerrado_en, cerrado_por FROM turnos WHERE parqueo_id = $1 AND fecha_operacion BETWEEN $2 AND $3', [parqueoId, desde, hasta]),
      q('SELECT tipo, momento, usuario, monto FROM eventos_control WHERE parqueo_id = $1 AND momento BETWEEN $2 AND $3', [parqueoId, ini, fin]),
      this.camaras.listar(ini, finMasUno, parqueoId),
      q('SELECT fecha, estado, resumen, aprobado_en, reabierto_en FROM cierres_diarios WHERE parqueo_id = $1 AND fecha BETWEEN $2 AND $3', [parqueoId, desde, hasta]),
      q('SELECT creada_en, atendida_en, resuelta_en FROM alertas WHERE parqueo_id = $1 AND creada_en BETWEEN $2 AND $3', [parqueoId, ini, fin]),
      q('SELECT id, tipo, total, emitido_en, estado, sello, cliente_id, abono_id FROM documentos WHERE parqueo_id = $1 AND emitido_en <= $2', [parqueoId, fin]),
      q('SELECT id, parqueos FROM abonos WHERE activo = TRUE AND desde <= $1 AND hasta >= $2', [hasta, desde]),
      q('SELECT periodo, estado, cerrado_en, reabierto_en FROM periodos', []),
      this.estados.listar(),
      this.ventas.ventasParaReporte(desde, fechaLocal(ms(fin) + 86_400_000), parqueoId),
    ]);
    const ids = documentos.map((x) => String(x.id));
    const cobros = ids.length
      ? await q(`SELECT documento_id, monto FROM cobros WHERE documento_id IN (${ids.map((_, i) => `$${i + 1}`).join(',')})`, ids)
      : [];
    const dentro = new Map<string, Set<string>>();
    for (const e of estados) dentro.set(e.parqueoId, new Set([...(dentro.get(e.parqueoId) ?? []), ...e.datos.placasDentro]));
    const casos = fugas(lecturas, ventasFuga, dentro).filter((c) => c.entrada <= ms(fin) && c.parqueoId === parqueoId);
    const resumenDe = (v: unknown) => {
      try {
        return JSON.parse(String(v)) as DatosIndicadores['cierresDiarios'][number]['resumen'];
      } catch {
        return {};
      }
    };
    return {
      parqueoId,
      desde,
      hasta,
      capacidad: PARQUEOS[parqueoId]!.capacidad,
      ventas,
      turnos: turnos.map((t) => ({ cajero: String(t.cajero), diferencia: num(t.diferencia), abiertoEn: ms(t.abierto_en), cerradoEn: ms(t.cerrado_en), cerradoPor: (t.cerrado_por as string | null) ?? null })),
      eventos: eventos.map((e) => ({ tipo: String(e.tipo), momento: ms(e.momento), usuario: String(e.usuario), monto: e.monto === null || e.monto === undefined ? null : num(e.monto) })),
      camaras: lecturas.filter((l) => l.momento <= ms(fin)),
      cierresDiarios: cierres.map((c) => ({ fecha: dia(c.fecha), estado: String(c.estado), aprobadoEn: ms(c.aprobado_en), reabierto: Boolean(c.reabierto_en), resumen: resumenDe(c.resumen) })),
      alertas: alertas.map((a) => ({ creadaEn: ms(a.creada_en), atendidaEn: a.atendida_en ? ms(a.atendida_en) : a.resuelta_en ? ms(a.resuelta_en) : null })),
      documentos: documentos.map((x) => ({
        id: String(x.id), tipo: String(x.tipo), total: num(x.total), emitidoEn: ms(x.emitido_en), estado: String(x.estado),
        sello: (x.sello as string | null) ?? null, clienteId: String(x.cliente_id), abonoId: (x.abono_id as string | null) ?? null,
      })),
      cobros: cobros.map((c) => ({ documentoId: String(c.documento_id), monto: num(c.monto) })),
      abonosActivos: abonos.filter((a) => String(a.parqueos) === 'todos' || (JSON.parse(String(a.parqueos)) as string[]).includes(parqueoId)).map((a) => ({ id: String(a.id) })),
      periodos: periodos.map((p) => ({ periodo: String(p.periodo), cerradoEn: p.cerrado_en && p.estado === 'cerrado' ? ms(p.cerrado_en) : null, reabierto: Boolean(p.reabierto_en) })),
      fugas: casos.length,
      ahora,
    };
  }
}

import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Injectable, Logger, NotFoundException, Param, Post, Query, UseGuards, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import { BitacoraRepository } from '../admin/administracion';
import { AdminGuard, UsuarioPanel } from '../comun/auth';
import { ZodPipe } from '../comun/zod.pipe';
import { CONFIG, PARQUEOS, parqueosActivos, type Config } from '../config';
import { POOL } from '../db/db';
import { EstadoCajasRepository } from '../ventas/estado-cajas';

export type NivelAlerta = 'critica' | 'advertencia' | 'info';

export interface Alerta {
  id: string;
  clave: string;
  tipo: string;
  nivel: NivelAlerta;
  parqueoId: string | null;
  parqueo: string | null;
  mensaje: string;
  creadaEn: string;
  actualizadaEn: string;
  resueltaEn: string | null;
  atendidaPor: string | null;
  atendidaEn: string | null;
  comentario: string | null;
  notificada: string | null;
}

/** Condición detectada en una evaluación. */
interface Hallazgo {
  clave: string;
  tipo: string;
  nivel: NivelAlerta;
  parqueoId: string | null;
  mensaje: string;
}

/** Umbrales de las alertas (minutos y horas). */
export const UMBRALES = { cajaSinConexionMin: 10, contingenciaHoras: 24, diferenciaSinRevisarHoras: 24, turnoAbiertoHoras: 14, venceEnDias: 7, abonoVencidoDias: 30 };

/** Envía la notificación de una alerta nueva. SMTP si está configurado; WhatsApp pendiente de proveedor. */
export interface Notificador {
  enviar(a: Hallazgo): Promise<string | null>;
}

class NotificadorCorreo implements Notificador {
  private transporte: { sendMail(o: Record<string, unknown>): Promise<unknown> } | null = null;
  constructor(private readonly c: NonNullable<Config['alertas']>['smtp'] & {}, private readonly para: string[]) {}

  async enviar(a: Hallazgo): Promise<string | null> {
    if (!this.para.length) return null;
    if (!this.transporte) {
      const nodemailer = await import('nodemailer');
      this.transporte = nodemailer.createTransport({ host: this.c.host, port: this.c.puerto, secure: this.c.seguro, auth: this.c.usuario ? { user: this.c.usuario, pass: this.c.clave } : undefined });
    }
    const parqueo = a.parqueoId ? PARQUEOS[a.parqueoId]?.nombre : null;
    await this.transporte.sendMail({
      from: this.c.remitente,
      to: this.para.join(', '),
      subject: `[RPS ${a.nivel === 'critica' ? 'CRÍTICA' : 'Alerta'}] ${parqueo ? parqueo + ': ' : ''}${a.mensaje.slice(0, 80)}`,
      text: `${a.mensaje}\n\nParqueo: ${parqueo ?? 'todos'}\nTipo: ${a.tipo}\n\nRevise el panel de Republic Parking, sección Alertas.`,
    });
    return `correo ${new Date().toISOString()}`;
  }
}

@Injectable()
export class AlertasService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Alertas');
  private timer: NodeJS.Timeout | null = null;
  private notificador: Notificador | null;
  /** Para pruebas: reloj y notificador sustituibles. */
  reloj: () => number = Date.now;

  constructor(
    @Inject(POOL) private readonly pool: Pool,
    @Inject(CONFIG) private readonly config: Config,
    private readonly estados: EstadoCajasRepository,
  ) {
    const a = config.alertas;
    this.notificador = a?.smtp?.host ? new NotificadorCorreo(a.smtp, a.correos) : null;
  }

  usarNotificador(n: Notificador) {
    this.notificador = n;
  }

  onModuleInit() {
    const s = this.config.alertas?.intervaloSeg ?? 0;
    if (s > 0) this.timer = setInterval(() => void this.evaluar().catch((e) => this.log.error(e instanceof Error ? e.message : e)), s * 1000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Revisa las condiciones, crea las alertas nuevas (y las notifica) y resuelve las que ya no se cumplen. */
  async evaluar(): Promise<{ nuevas: number; resueltas: number }> {
    const ahora = this.reloj();
    const hallazgos: Hallazgo[] = [];
    const estados = await this.estados.listar();
    const activos = new Set(parqueosActivos().map((p) => p.id));
    for (const e of estados) {
      if (!activos.has(e.parqueoId)) continue;
      const min = (ahora - Date.parse(e.momento)) / 60_000;
      if (min > UMBRALES.cajaSinConexionMin) {
        hallazgos.push({ clave: `caja_sin_conexion:${e.cajaId}`, tipo: 'caja_sin_conexion', nivel: 'critica', parqueoId: e.parqueoId, mensaje: `La caja ${e.cajaId} no reporta desde hace ${Math.round(min)} minutos (sin internet o apagada). Sigue cobrando en contingencia.` });
      }
      if (e.datos.contingenciaDesde) {
        const h = (ahora - Date.parse(e.datos.contingenciaDesde)) / 3_600_000;
        if (h > UMBRALES.contingenciaHoras) {
          hallazgos.push({ clave: `contingencia:${e.cajaId}`, tipo: 'contingencia', nivel: h > 48 ? 'critica' : 'advertencia', parqueoId: e.parqueoId, mensaje: `La caja ${e.cajaId} tiene ${e.datos.colaContingencia} DTE en contingencia desde hace ${Math.floor(h)} h. Hacienda da 72 h para transmitirlos.` });
        }
      }
      if (e.datos.turno) {
        const h = (ahora - Date.parse(e.datos.turno.abiertoEn)) / 3_600_000;
        if (h > UMBRALES.turnoAbiertoHoras) {
          hallazgos.push({ clave: `turno_largo:${e.cajaId}`, tipo: 'turno_largo', nivel: 'advertencia', parqueoId: e.parqueoId, mensaje: `El turno de ${e.datos.turno.cajero} en la caja ${e.cajaId} lleva ${Math.floor(h)} h abierto. ¿Se olvidó cerrar? Puede cerrarse desde Salud del sistema.` });
        }
      }
    }
    // Parqueo lleno: vehículos dentro de todas sus cajas contra la capacidad.
    for (const id of activos) {
      const cap = PARQUEOS[id]?.capacidad;
      if (!cap) continue;
      const dentro = estados.filter((e) => e.parqueoId === id).reduce((a, e) => a + e.datos.vehiculosDentro, 0);
      if (dentro >= cap) hallazgos.push({ clave: `parqueo_lleno:${id}`, tipo: 'parqueo_lleno', nivel: 'info', parqueoId: id, mensaje: `${PARQUEOS[id]!.nombre} está lleno: ${dentro} de ${cap} espacios.` });
    }
    // Cierres de caja con diferencia sin revisar después de 24 h.
    const limite = new Date(ahora - UMBRALES.diferenciaSinRevisarHoras * 3_600_000).toISOString();
    const r = await this.pool.query("SELECT parqueo_id, COUNT(*)::int AS n, SUM(diferencia) AS s FROM turnos WHERE revision_estado = 'pendiente' AND cerrado_en < $1 GROUP BY parqueo_id", [limite]);
    for (const x of r.rows) {
      if (!activos.has(String(x.parqueo_id))) continue;
      hallazgos.push({ clave: `diferencias:${x.parqueo_id}`, tipo: 'diferencias_sin_revisar', nivel: 'advertencia', parqueoId: String(x.parqueo_id), mensaje: `${x.n} cierre(s) de caja con diferencia (neto $${Number(x.s).toFixed(2)}) sin revisar desde hace más de 24 h.` });
    }

    // Convenios y abonos que vencen en los próximos días o que vencieron sin renovarse.
    const hoy = new Date(ahora - 6 * 3_600_000).toISOString().slice(0, 10);
    const en = (dias: number) => new Date(ahora - 6 * 3_600_000 + dias * 86_400_000).toISOString().slice(0, 10);
    const fc = (f: string) => `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}`;
    const primero = (p: unknown) => (p === 'todos' || !p ? null : ((JSON.parse(String(p)) as string[])[0] ?? null));
    const conv = await this.pool.query("SELECT id, nombre, parqueos, vigente_hasta FROM convenios WHERE activo = TRUE AND vigente_hasta IS NOT NULL AND vigente_hasta BETWEEN $1 AND $2", [hoy, en(UMBRALES.venceEnDias)]);
    for (const x of conv.rows) {
      const f = new Date(x.vigente_hasta).toISOString().slice(0, 10);
      hallazgos.push({ clave: `convenio_vence:${x.id}:${f}`, tipo: 'convenio_por_vencer', nivel: 'info', parqueoId: primero(x.parqueos), mensaje: `El convenio ${x.nombre} vence el ${fc(f)}. Renuévelo o avise al comercio; desde el día siguiente las cajas dejan de aplicarlo.` });
    }
    const abn = await this.pool.query('SELECT a.id, a.cliente_id, a.parqueos, a.hasta, a.placas, c.nombre FROM abonos a JOIN clientes c ON c.id = a.cliente_id WHERE a.activo = TRUE AND a.hasta BETWEEN $1 AND $2', [en(-UMBRALES.abonoVencidoDias), en(UMBRALES.venceEnDias)]);
    for (const x of abn.rows) {
      const f = new Date(x.hasta).toISOString().slice(0, 10);
      // Si el cliente ya tiene otro abono que sigue después, está renovado.
      const ren = await this.pool.query('SELECT 1 FROM abonos WHERE cliente_id = $1 AND activo = TRUE AND id <> $2 AND hasta > $3 LIMIT 1', [x.cliente_id, x.id, f]);
      if (ren.rows.length) continue;
      const vencido = f < hoy;
      hallazgos.push({
        // Clave distinta al vencer: la alerta "por vencer" se resuelve y aparece una nueva (aunque la primera ya se hubiera atendido).
        clave: `${vencido ? 'abono_vencido' : 'abono_vence'}:${x.id}:${f}`,
        tipo: vencido ? 'abono_vencido' : 'abono_por_vencer',
        nivel: vencido ? 'advertencia' : 'info',
        parqueoId: primero(x.parqueos),
        mensaje: vencido
          ? `El abono de ${x.nombre} venció el ${fc(f)} y no se ha renovado: sus placas pagan tarifa normal en caja y no se facturará el mes.`
          : `El abono de ${x.nombre} vence el ${fc(f)}. Renuévelo para que sus placas sigan entrando sin cobro.`,
      });
    }

    const abiertas = await this.pool.query('SELECT id, clave FROM alertas WHERE resuelta_en IS NULL');
    const porClave = new Map(abiertas.rows.map((x) => [String(x.clave), String(x.id)]));
    const vistas = new Set<string>();
    let nuevas = 0;
    for (const h of hallazgos) {
      vistas.add(h.clave);
      const id = porClave.get(h.clave);
      if (id) {
        await this.pool.query('UPDATE alertas SET mensaje = $2, nivel = $3, actualizada_en = $4 WHERE id = $1', [id, h.mensaje, h.nivel, new Date(ahora).toISOString()]);
        continue;
      }
      const nueva = randomUUID();
      // Fechas con el reloj del servicio (el mismo con el que se listan), no el del servidor de base de datos.
      await this.pool.query('INSERT INTO alertas (id, clave, tipo, nivel, parqueo_id, mensaje, creada_en, actualizada_en) VALUES ($1,$2,$3,$4,$5,$6,$7,$7)', [nueva, h.clave, h.tipo, h.nivel, h.parqueoId, h.mensaje, new Date(ahora).toISOString()]);
      nuevas++;
      if (this.notificador && h.nivel !== 'info') {
        try {
          const n = await this.notificador.enviar(h);
          if (n) await this.pool.query('UPDATE alertas SET notificada = $2 WHERE id = $1', [nueva, n]);
        } catch (e) {
          this.log.warn(`No se pudo enviar la alerta: ${e instanceof Error ? e.message : e}`);
        }
      }
    }
    let resueltas = 0;
    for (const [clave, id] of porClave) {
      if (vistas.has(clave)) continue;
      await this.pool.query('UPDATE alertas SET resuelta_en = $2 WHERE id = $1', [id, new Date(ahora).toISOString()]);
      resueltas++;
    }
    return { nuevas, resueltas };
  }

  async listar(dias = 7): Promise<Alerta[]> {
    const desde = new Date(this.reloj() - dias * 86_400_000).toISOString();
    const r = await this.pool.query('SELECT * FROM alertas WHERE resuelta_en IS NULL OR creada_en >= $1 ORDER BY (resuelta_en IS NULL) DESC, creada_en DESC LIMIT 300', [desde]);
    const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
    return r.rows.map((x) => ({
      id: String(x.id),
      clave: String(x.clave),
      tipo: String(x.tipo),
      nivel: x.nivel as NivelAlerta,
      parqueoId: x.parqueo_id ?? null,
      parqueo: x.parqueo_id ? (PARQUEOS[x.parqueo_id]?.nombre ?? x.parqueo_id) : null,
      mensaje: String(x.mensaje),
      creadaEn: iso(x.creada_en)!,
      actualizadaEn: iso(x.actualizada_en)!,
      resueltaEn: iso(x.resuelta_en),
      atendidaPor: x.atendida_por ?? null,
      atendidaEn: iso(x.atendida_en),
      comentario: x.comentario ?? null,
      notificada: x.notificada ?? null,
    }));
  }

  async atender(id: string, por: string, comentario: string): Promise<boolean> {
    const r = await this.pool.query('UPDATE alertas SET atendida_por = $2, atendida_en = $4, comentario = $3 WHERE id = $1 RETURNING id', [id, por, comentario, new Date(this.reloj()).toISOString()]);
    return r.rows.length > 0;
  }
}

@Controller('alertas')
@UseGuards(AdminGuard)
export class AlertasController {
  constructor(
    private readonly alertas: AlertasService,
    private readonly bitacora: BitacoraRepository,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  /** Evalúa en el momento y devuelve las alertas activas y las de los últimos días. */
  @Get()
  async listar(@Query(new ZodPipe(z.object({ dias: z.coerce.number().int().min(1).max(90).default(7) }))) q: { dias: number }) {
    await this.alertas.evaluar();
    const a = this.config.alertas;
    return {
      alertas: await this.alertas.listar(q.dias),
      umbrales: UMBRALES,
      notificacion: { correo: Boolean(a?.smtp?.host && a.correos.length), destinatarios: a?.correos.length ?? 0, whatsapp: 'Pendiente: definir proveedor (WhatsApp Business API) con RPS.' },
    };
  }

  @Post(':id/atender')
  @HttpCode(200)
  async atender(@UsuarioPanel() quien: string, @Param('id') id: string, @Body(new ZodPipe(z.object({ comentario: z.string().trim().min(3, 'Escriba qué se hizo').max(500) }))) b: { comentario: string }) {
    if (!z.string().uuid().safeParse(id).success) throw new NotFoundException();
    if (!(await this.alertas.atender(id, quien, b.comentario))) throw new NotFoundException({ mensaje: 'Alerta no encontrada' });
    await this.bitacora.registrar({ origen: 'panel', usuario: quien, accion: `Atendió una alerta: ${b.comentario}` });
    return { ok: true };
  }
}

export const ESTADOS_FUGA = ['abierto', 'en_revision', 'cerrado'] as const;
export const RESULTADOS_FUGA = ['Salió sin pagar', 'Error de lectura de placa', 'Cobrado después', 'Vehículo autorizado sin boleto', 'Sin determinar'] as const;

@Injectable()
export class CasosFugaRepository {
  constructor(@Inject(POOL) private readonly pool: Pool) {}

  async todos(): Promise<Map<string, { estado: string; resultado: string | null; comentario: string | null; actualizadoPor: string; actualizadoEn: string }>> {
    const r = await this.pool.query('SELECT * FROM casos_fuga');
    return new Map(r.rows.map((x) => [String(x.clave), { estado: String(x.estado), resultado: x.resultado ?? null, comentario: x.comentario ?? null, actualizadoPor: String(x.actualizado_por), actualizadoEn: new Date(x.actualizado_en).toISOString() }]));
  }

  async guardar(c: { clave: string; parqueoId: string; placa: string; estado: string; resultado: string | null; comentario: string | null }, por: string) {
    await this.pool.query('DELETE FROM casos_fuga WHERE clave = $1', [c.clave]);
    await this.pool.query('INSERT INTO casos_fuga (clave, parqueo_id, placa, estado, resultado, comentario, actualizado_por) VALUES ($1,$2,$3,$4,$5,$6,$7)', [c.clave, c.parqueoId, c.placa, c.estado, c.resultado, c.comentario, por]);
  }
}

/** Clave estable de un caso de fuga: parqueo, placa y momento de entrada. */
export const claveFuga = (parqueoId: string, placa: string, entradaMs: number) => `${parqueoId}|${placa}|${new Date(entradaMs).toISOString()}`;

const CasoSchema = z
  .object({
    clave: z.string().min(5).max(120),
    estado: z.enum(ESTADOS_FUGA),
    resultado: z.enum(RESULTADOS_FUGA).nullable().default(null),
    comentario: z.string().trim().max(500).nullable().default(null),
  })
  .refine((c) => c.estado !== 'cerrado' || c.resultado, { message: 'Para cerrar el caso indique el resultado', path: ['resultado'] });

@Controller('fugas')
@UseGuards(AdminGuard)
export class FugasController {
  constructor(
    private readonly casos: CasosFugaRepository,
    private readonly bitacora: BitacoraRepository,
  ) {}

  @Post('caso')
  @HttpCode(200)
  async caso(@UsuarioPanel() quien: string, @Body(new ZodPipe(CasoSchema)) b: z.infer<typeof CasoSchema>) {
    const [parqueoId, placa] = b.clave.split('|');
    if (!parqueoId || !PARQUEOS[parqueoId] || !placa) throw new BadRequestException({ mensaje: 'Caso no válido' });
    await this.casos.guardar({ clave: b.clave, parqueoId, placa, estado: b.estado, resultado: b.resultado, comentario: b.comentario }, quien);
    await this.bitacora.registrar({ origen: 'panel', usuario: quien, parqueoId, accion: `Caso de fuga ${placa}: ${b.estado}${b.resultado ? ` (${b.resultado})` : ''}${b.comentario ? `. ${b.comentario}` : ''}` });
    return { ok: true };
  }
}

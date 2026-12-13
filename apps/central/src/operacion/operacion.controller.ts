import { BadRequestException, Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import { ClaveNueva } from '../comun/claves';
import { BitacoraRepository, UsuariosRepository } from '../admin/administracion';
import { ParqueosRepository } from '../admin/parqueos';
import { AdminGuard, CajaActual, CajaGuard, UsuarioPanel } from '../comun/auth';
import { ZodPipe } from '../comun/zod.pipe';
import { PARQUEOS, type Caja } from '../config';
import { POOL } from '../db/db';
import { OficinaRepository } from '../oficina/oficina';
import { ReglasRepository } from './reglas';

const ParqueoId = z.string().refine((p) => p in PARQUEOS, 'Parqueo desconocido');
const Parqueos = z.array(ParqueoId).min(1).max(100).nullable();
const Monto = z.number().min(0).max(1000);
const Fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha AAAA-MM-DD');

const ConvenioSchema = z
  .object({
    nombre: z.string().trim().min(2).max(80),
    tipo: z.enum(['horas_gratis', 'monto_fijo', 'porcentaje', 'tarifa_plana']),
    valor: z.number().min(0).max(1000),
    parqueos: Parqueos,
    activo: z.boolean().default(true),
    desde: Fecha.nullable().default(null),
    hasta: Fecha.nullable().default(null),
  })
  .refine((c) => !c.desde || !c.hasta || c.hasta >= c.desde, { message: 'La vigencia termina antes de empezar', path: ['hasta'] })
  .refine((c) => c.tipo !== 'porcentaje' || c.valor <= 100, { message: 'El porcentaje va de 0 a 100', path: ['valor'] })
  .refine((c) => c.tipo !== 'horas_gratis' || Number.isInteger(c.valor), { message: 'Las horas gratis son un número entero', path: ['valor'] });

const EventoSchema = z
  .object({
    nombre: z.string().trim().min(2).max(80),
    parqueos: Parqueos,
    desde: z.string().datetime({ offset: true }),
    hasta: z.string().datetime({ offset: true }),
    montoPorTipo: z.object({ moto: Monto, liviano: Monto, camion_pequeno: Monto, camion_grande: Monto }),
    activo: z.boolean().default(true),
  })
  .refine((e) => Date.parse(e.hasta) > Date.parse(e.desde), { message: 'El fin debe ser posterior al inicio', path: ['hasta'] });

const AbonoSchema = z
  .object({
    clienteId: z.string().uuid(),
    placas: z.array(z.string().trim().min(2).max(12)).min(1).max(200),
    parqueos: Parqueos,
    espacios: z.number().int().min(1).max(1000),
    precio: z.number().positive().max(100000),
    tipoDocumento: z.enum(['CCF', 'FCF']),
    descripcion: z.string().trim().min(3).max(500),
    desde: Fecha,
    hasta: Fecha,
    activo: z.boolean().default(true),
  })
  .refine((a) => a.hasta >= a.desde, { message: 'La vigencia termina antes de empezar', path: ['hasta'] });

const vig = (c: { desde?: string | null; hasta?: string | null }) => (c.desde || c.hasta ? `, vigente ${c.desde ? `desde ${c.desde}` : ''}${c.desde && c.hasta ? ' ' : ''}${c.hasta ? `hasta ${c.hasta}` : ''}` : '');
const pid = (p: string[] | null) => (p === null ? 'todos los parqueos' : p.map((x) => PARQUEOS[x]?.nombre ?? x).join(', '));

/** Convenios, eventos y abonos (panel) y las órdenes del panel a las cajas. */
@Controller()
@UseGuards(AdminGuard)
export class OperacionController {
  constructor(
    private readonly reglas: ReglasRepository,
    private readonly bitacora: BitacoraRepository,
    private readonly oficina: OficinaRepository,
    private readonly parqueos: ParqueosRepository,
    @Inject(POOL) private readonly pool: Pool,
  ) {}

  private log(usuario: string, accion: string) {
    return this.bitacora.registrar({ origen: 'panel', usuario, accion });
  }

  @Get('admin/convenios')
  async convenios() {
    return { convenios: await this.reglas.convenios() };
  }

  @Post('admin/convenios')
  async crearConvenio(@UsuarioPanel() quien: string, @Body(new ZodPipe(ConvenioSchema)) b: z.infer<typeof ConvenioSchema>) {
    const c = await this.reglas.guardarConvenio(b);
    await this.log(quien, `Alta de convenio ${c.nombre} (${c.tipo} ${c.valor}, ${pid(c.parqueos)}${vig(c)})`);
    return c;
  }

  @Patch('admin/convenios/:id')
  async cambiarConvenio(@UsuarioPanel() quien: string, @Param('id') id: string, @Body(new ZodPipe(ConvenioSchema)) b: z.infer<typeof ConvenioSchema>) {
    if (!(await this.reglas.convenios()).some((c) => c.id === id)) throw new NotFoundException({ mensaje: 'Convenio no encontrado' });
    const c = await this.reglas.guardarConvenio({ ...b, id });
    await this.log(quien, `Convenio ${c.nombre} modificado: ${c.tipo} ${c.valor}${vig(c)}${c.activo ? '' : ' (inactivo)'}`);
    return c;
  }

  @Get('admin/eventos')
  async eventos() {
    return { eventos: await this.reglas.eventos() };
  }

  @Post('admin/eventos')
  async crearEvento(@UsuarioPanel() quien: string, @Body(new ZodPipe(EventoSchema)) b: z.infer<typeof EventoSchema>) {
    const e = await this.reglas.guardarEvento(b, quien);
    await this.log(quien, `Tarifa especial ${e.nombre} (${pid(e.parqueos)}): liviano $${e.montoPorTipo.liviano.toFixed(2)}`);
    return e;
  }

  @Patch('admin/eventos/:id')
  async cambiarEvento(@UsuarioPanel() quien: string, @Param('id') id: string, @Body(new ZodPipe(EventoSchema)) b: z.infer<typeof EventoSchema>) {
    if (!(await this.reglas.eventos()).some((e) => e.id === id)) throw new NotFoundException({ mensaje: 'Evento no encontrado' });
    const e = await this.reglas.guardarEvento({ ...b, id }, quien);
    await this.log(quien, `Tarifa especial ${e.nombre} modificada${e.activo ? '' : ' (inactiva)'}`);
    return e;
  }

  @Get('oficina/abonos')
  async abonos() {
    return { abonos: await this.reglas.abonos() };
  }

  @Post('oficina/abonos')
  async crearAbono(@UsuarioPanel() quien: string, @Body(new ZodPipe(AbonoSchema)) b: z.infer<typeof AbonoSchema>) {
    const c = await this.oficina.buscarCliente(b.clienteId);
    if (!c) throw new BadRequestException({ mensaje: 'Cliente no encontrado' });
    if (b.tipoDocumento === 'CCF' && !c.nrc) throw new BadRequestException({ mensaje: 'El crédito fiscal necesita un cliente con NRC.' });
    const a = await this.reglas.guardarAbono(b);
    await this.log(quien, `Abono de ${c.nombre}: ${a.espacios} espacios, placas ${a.placas.join(', ')}, vigente ${a.desde} a ${a.hasta}`);
    return a;
  }

  @Patch('oficina/abonos/:id')
  async cambiarAbono(@UsuarioPanel() quien: string, @Param('id') id: string, @Body(new ZodPipe(AbonoSchema)) b: z.infer<typeof AbonoSchema>) {
    if (!(await this.reglas.abonos()).some((a) => a.id === id)) throw new NotFoundException({ mensaje: 'Abono no encontrado' });
    const a = await this.reglas.guardarAbono({ ...b, id });
    await this.log(quien, `Abono de ${a.cliente} modificado${a.activo ? '' : ' (inactivo)'}`);
    return a;
  }

  /** El panel ordena a una caja cerrar el turno que quedó abierto; la caja lo ejecuta en su siguiente sincronización. */
  @Post('admin/cajas/:id/cerrar-turno')
  async cerrarTurnoRemoto(@UsuarioPanel() quien: string, @Param('id') cajaId: string) {
    if (!(await this.parqueos.cajas()).some((c) => c.id === cajaId)) throw new NotFoundException({ mensaje: 'Caja no encontrada' });
    const pendiente = await this.pool.query("SELECT 1 FROM comandos_caja WHERE caja_id = $1 AND tipo = 'cerrar_turno' AND ejecutado_en IS NULL", [cajaId]);
    if (!pendiente.rows.length) {
      await this.pool.query('INSERT INTO comandos_caja (id, caja_id, tipo, creado_por) VALUES ($1,$2,$3,$4)', [randomUUID(), cajaId, 'cerrar_turno', quien]);
      await this.log(quien, `Ordenó cerrar el turno abierto de la caja ${cajaId}`);
    }
    return { ok: true };
  }
}

const EventosSchema = z.object({
  eventos: z
    .array(
      z.object({
        id: z.string().min(1).max(80),
        tipo: z.string().min(2).max(40),
        momento: z.string().datetime({ offset: true }),
        usuario: z.string().max(120),
        autorizadoPor: z.string().max(120).nullable().default(null),
        monto: z.number().nullable().default(null),
        detalle: z.record(z.unknown()),
      }),
    )
    .max(500),
});

/** Lo que envían las cajas: eventos de control, cambio de contraseña y confirmación de órdenes. */
@Controller('sync')
@UseGuards(CajaGuard)
export class SyncOperacionController {
  constructor(
    @Inject(POOL) private readonly pool: Pool,
    private readonly usuarios: UsuariosRepository,
    private readonly bitacora: BitacoraRepository,
  ) {}

  /** Anulaciones, depuraciones, correcciones, cortesías, retiros, reimpresiones... Reenviar no duplica. */
  @Post('eventos')
  @HttpCode(200)
  async eventos(@CajaActual() caja: Caja, @Body(new ZodPipe(EventosSchema)) b: z.infer<typeof EventosSchema>) {
    let nuevos = 0;
    for (const e of b.eventos) {
      const id = `${caja.id}:${e.id}`;
      if ((await this.pool.query('SELECT 1 FROM eventos_control WHERE id = $1', [id])).rows.length) continue;
      await this.pool.query(
        'INSERT INTO eventos_control (id, caja_id, parqueo_id, tipo, momento, usuario, autorizado_por, monto, detalle) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [id, caja.id, caja.parqueoId, e.tipo, e.momento, e.usuario, e.autorizadoPor, e.monto, JSON.stringify(e.detalle)],
      );
      nuevos++;
    }
    return { recibidos: b.eventos.length, nuevos };
  }

  /** Cambio de contraseña hecho en la caja (por ejemplo, el obligatorio del primer ingreso). */
  @Post('clave')
  @HttpCode(200)
  async clave(@CajaActual() caja: Caja, @Body(new ZodPipe(z.object({ usuario: z.string().min(1).max(60), actual: z.string().min(1).max(100), nueva: ClaveNueva }))) b: { usuario: string; actual: string; nueva: string }) {
    const r = await this.usuarios.cambiarClavePropia(b.usuario, b.actual, b.nueva);
    if (!r.ok) throw new BadRequestException({ mensaje: r.motivo });
    await this.bitacora.registrar({ origen: `caja ${caja.id}`, parqueoId: caja.parqueoId, usuario: b.usuario, accion: 'Cambió su contraseña en la caja' });
    return { ok: true };
  }

  @Post('comandos/:id/ejecutado')
  @HttpCode(200)
  async ejecutado(@CajaActual() caja: Caja, @Param('id') id: string) {
    await this.pool.query('UPDATE comandos_caja SET ejecutado_en = NOW() WHERE id = $1 AND caja_id = $2', [id, caja.id]);
    return { ok: true };
  }
}

/** Órdenes pendientes para una caja (se devuelven en la respuesta de /sync/estado). */
export async function comandosPendientes(pool: Pool, cajaId: string): Promise<{ id: string; tipo: string; creadoPor: string }[]> {
  const r = await pool.query('SELECT id, tipo, creado_por FROM comandos_caja WHERE caja_id = $1 AND ejecutado_en IS NULL ORDER BY creado_en', [cajaId]);
  return r.rows.map((x) => ({ id: String(x.id), tipo: String(x.tipo), creadoPor: String(x.creado_por) }));
}

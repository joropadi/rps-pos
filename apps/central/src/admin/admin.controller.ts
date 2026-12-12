import { CamaraSchema, CamarasConfigRepository, ErrorCamara, type CamaraDatos } from './camaras';
import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, Patch, Post, Query, UnauthorizedException, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { calcularCobro, tarifaVigente, type TablaTarifas } from '@rps/tarifas';
import { AdminGuard, UsuarioPanel } from '../comun/auth';
import { fechaLocal } from '../comun/fechas';
import { ClaveNueva } from '../comun/claves';
import { ZodPipe } from '../comun/zod.pipe';
import { PARQUEOS } from '../config';
import { EstadoCajasRepository } from '../ventas/estado-cajas';
import { BitacoraRepository, ROLES, TarifasRepository, UsuariosRepository } from './administracion';
import { ErrorParqueo, ParqueosRepository } from './parqueos';

const Clave = z.string().min(4, 'La contraseña debe tener al menos 4 caracteres').max(100);

const ParqueoId = z.string().refine((p) => p in PARQUEOS, 'Parqueo desconocido');

const LoginSchema = z.object({ usuario: z.string().trim().min(1).max(60), clave: z.string().min(1).max(100) });
const UsuarioNuevoSchema = z.object({
  nombre: z.string().trim().min(3).max(80),
  usuario: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,30}$/, 'Solo letras, números, punto, guion').optional().or(z.literal('').transform(() => undefined)),
  rol: z.enum(ROLES),
  /** Parqueos donde puede trabajar; null es todos. */
  parqueos: z.array(ParqueoId).max(100).nullable(),
  clave: Clave,
});
const UsuarioCambioSchema = z.object({
  nombre: z.string().trim().min(3).max(80).optional(),
  rol: z.enum(ROLES).optional(),
  parqueos: z.array(ParqueoId).max(100).nullable().optional(),
  activo: z.boolean().optional(),
  clave: Clave.optional(),
  desbloquear: z.boolean().optional(),
});

const Monto = z.number().min(0).max(1000);
const Tipo = z.object({ diurna: Monto, nocturna: Monto });
const TarifasSchema = z.object({
  porTipo: z.object({ moto: Tipo, liviano: Tipo, camion_pequeno: Tipo, camion_grande: Tipo }),
  boletoPerdido: Monto,
  nocturnidad: Monto,
  minutosGracia: z.number().int().min(0).max(120),
  /** Desde cuándo aplica; por omisión, de inmediato. Solo a boletos emitidos desde ese momento. */
  desde: z.string().datetime({ offset: true }).optional(),
  /** Parqueo al que aplica; null aplica a todos los parqueos. */
  parqueoId: ParqueoId.nullable(),
});
const PruebaSchema = z.object({
  parqueoId: ParqueoId,
  tipo: z.enum(['moto', 'liviano', 'camion_pequeno', 'camion_grande']),
  entrada: z.string().datetime({ offset: true }),
  salida: z.string().datetime({ offset: true }),
  boletoPerdido: z.boolean().default(false),
  tabla: TarifasSchema.omit({ desde: true, parqueoId: true }).optional(),
});

const Hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Hora HH:MM');
const ParqueoSchema = z.object({
  id: z.string().trim().toLowerCase().regex(/^[a-z0-9-]{2,24}$/).optional().or(z.literal('').transform(() => undefined)),
  nombre: z.string().trim().min(2).max(60),
  establecimiento: z.string().trim().regex(/^[A-Z0-9]{4}$/, 'Código de 4 caracteres, por ejemplo S004'),
  puntoVenta: z.string().trim().regex(/^[A-Z0-9]{4}$/, 'Código de 4 caracteres, por ejemplo P001'),
  direccion: z.string().trim().min(5).max(200),
  telefono: z.string().trim().max(30).default(''),
  horario: z.object({ abre: Hora, cierra: Hora, dias: z.array(z.number().int().min(0).max(6)).min(1).max(7) }),
  capacidad: z.number().int().min(1, 'La capacidad debe ser al menos 1').max(10000),
  activo: z.boolean().default(true),
});

const BitacoraFiltro = z.object({
  desde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  hasta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  parqueo: z.string().optional(),
  usuario: z.string().optional(),
});

@Controller()
@UseGuards(AdminGuard)
export class AdminController {
  constructor(
    private readonly camaras: CamarasConfigRepository,
    private readonly usuarios: UsuariosRepository,
    private readonly tarifas: TarifasRepository,
    private readonly bitacora: BitacoraRepository,
    private readonly parqueos: ParqueosRepository,
    private readonly estados: EstadoCajasRepository,
  ) {}

  /** Texto de los parqueos de un usuario para la bitácora. */
  private textoParqueos(p: string[] | null) {
    return p === null ? 'todos los parqueos' : p.map((id) => PARQUEOS[id]?.nombre ?? id).join(', ');
  }

  private log(usuario: string, accion: string, parqueoId?: string | null) {
    return this.bitacora.registrar({ origen: 'panel', usuario, accion, parqueoId });
  }

  // ---------- sesión del panel ----------

  /** El panel valida aquí el usuario y la contraseña de quien entra. */
  @Post('auth/login')
  @HttpCode(200)
  async login(@Body(new ZodPipe(LoginSchema)) b: z.infer<typeof LoginSchema>) {
    const r = await this.usuarios.verificar(b.usuario, b.clave);
    if (!r.usuario) {
      const accion = r.motivo === 'baja' ? 'Intento de ingreso de usuario dado de baja' : r.motivo === 'bloqueado' ? 'Intento de ingreso de usuario bloqueado' : 'Intento de ingreso fallido';
      await this.log(b.usuario, accion);
      const hora = r.bloqueadoHasta ? new Date(new Date(r.bloqueadoHasta).getTime() - 6 * 3_600_000).toISOString().slice(11, 16) : '';
      throw new UnauthorizedException(
        r.motivo === 'baja'
          ? 'Usuario dado de baja. Consulte al administrador.'
          : r.motivo === 'bloqueado'
            ? `Usuario bloqueado por intentos fallidos hasta las ${hora}. Un administrador lo puede desbloquear.`
            : 'Usuario o contraseña incorrectos.',
      );
    }
    await this.log(r.usuario.nombre, 'Inicio de sesión en el panel');
    return r.usuario;
  }

  /** Cada usuario cambia su propia contraseña (obligatorio la primera vez). */
  @Post('auth/clave')
  @HttpCode(200)
  async cambiarClave(@Body(new ZodPipe(z.object({ usuario: z.string().min(1).max(60), actual: z.string().min(1).max(100), nueva: ClaveNueva }))) b: { usuario: string; actual: string; nueva: string }) {
    const r = await this.usuarios.cambiarClavePropia(b.usuario, b.actual, b.nueva);
    if (!r.ok) throw new BadRequestException({ mensaje: r.motivo });
    await this.log(b.usuario, 'Cambió su contraseña');
    return { ok: true };
  }

  @Post('bitacora')
  @HttpCode(200)
  async registrar(@UsuarioPanel() quien: string, @Body(new ZodPipe(z.object({ accion: z.string().min(1).max(300) }))) b: { accion: string }) {
    await this.log(quien, b.accion);
    return { ok: true };
  }

  @Get('admin/bitacora')
  async verBitacora(@Query(new ZodPipe(BitacoraFiltro)) f: z.infer<typeof BitacoraFiltro>) {
    return { entradas: await this.bitacora.listar(f) };
  }

  // ---------- usuarios ----------

  @Get('admin/usuarios')
  async listarUsuarios() {
    return { usuarios: await this.usuarios.listar() };
  }

  @Post('admin/usuarios')
  async crearUsuario(@UsuarioPanel() quien: string, @Body(new ZodPipe(UsuarioNuevoSchema)) b: z.infer<typeof UsuarioNuevoSchema>) {
    if (b.parqueos && !b.parqueos.length) throw new BadRequestException({ mensaje: 'Elija al menos un parqueo o todos los parqueos.' });
    try {
      const u = await this.usuarios.crear(b);
      await this.log(quien, `Alta de usuario ${u.usuario} (${u.rol}, ${this.textoParqueos(u.parqueos)})`, u.parqueos?.length === 1 ? u.parqueos[0] : null);
      return u;
    } catch (e) {
      throw new BadRequestException({ mensaje: e instanceof Error ? e.message : 'No se pudo crear el usuario' });
    }
  }

  @Patch('admin/usuarios/:usuario')
  async cambiarUsuario(@UsuarioPanel() quien: string, @Param('usuario') usuario: string, @Body(new ZodPipe(UsuarioCambioSchema)) b: z.infer<typeof UsuarioCambioSchema>) {
    const actual = await this.usuarios.buscar(usuario);
    if (!actual) throw new NotFoundException({ mensaje: 'Usuario no encontrado' });
    if (b.parqueos && !b.parqueos.length) throw new BadRequestException({ mensaje: 'Elija al menos un parqueo o todos los parqueos.' });
    const dejaDeSerAdmin = actual.rol === 'Administrador' && actual.activo && ((b.rol ?? actual.rol) !== 'Administrador' || b.activo === false);
    if (dejaDeSerAdmin && (await this.usuarios.cuantosAdministradoresActivos()) <= 1) {
      throw new BadRequestException({ mensaje: 'Debe quedar al menos un administrador activo.' });
    }
    if (b.desbloquear) await this.usuarios.desbloquear(actual.usuario);
    const u = (await this.usuarios.actualizar(usuario, b))!;
    const cambios = [
      b.activo === false && 'baja',
      b.activo === true && !actual.activo && 'reactivación',
      b.rol && b.rol !== actual.rol && `rol ${b.rol}`,
      b.parqueos !== undefined && JSON.stringify(b.parqueos) !== JSON.stringify(actual.parqueos) && `parqueos: ${this.textoParqueos(b.parqueos)}`,
      b.nombre && b.nombre !== actual.nombre && `nombre ${b.nombre}`,
      b.clave && 'contraseña restablecida (debe cambiarla al entrar)',
      b.desbloquear && 'desbloqueo',
    ].filter(Boolean);
    await this.log(quien, `Usuario ${u.usuario}: ${cambios.join(', ') || 'sin cambios'}`, u.parqueos?.length === 1 ? u.parqueos[0] : null);
    return u;
  }

  // ---------- tarifas ----------

  /** Tarifas de un parqueo (las suyas y las generales) y la tabla vigente hoy en cada parqueo. */
  @Get('admin/tarifas')
  async verTarifas(@Query(new ZodPipe(z.object({ parqueo: ParqueoId.optional() }))) q: { parqueo?: string }) {
    const parqueoId = q.parqueo ?? Object.values(PARQUEOS).find((p) => p.activo)?.id ?? Object.keys(PARQUEOS)[0]!;
    const versiones = await this.tarifas.versiones(parqueoId);
    const porParqueo = await Promise.all(
      Object.values(PARQUEOS).map(async (p) => {
        const vs = await this.tarifas.versiones(p.id);
        const ahora = Date.now();
        const vigente = vs.filter((v) => new Date(v.desde).getTime() <= ahora).sort((a, b) => b.desde.localeCompare(a.desde) || b.id - a.id)[0] ?? vs.at(-1)!;
        return { parqueoId: p.id, nombre: p.nombre, activo: p.activo, vigente: vigente.tabla, desde: vigente.desde, propia: vigente.parqueoId === p.id };
      }),
    );
    return { parqueoId, vigente: tarifaVigente(versiones, Date.now()), versiones, porParqueo };
  }

  @Post('admin/tarifas')
  async guardarTarifas(@UsuarioPanel() quien: string, @Body(new ZodPipe(TarifasSchema)) b: z.infer<typeof TarifasSchema>) {
    const actual = tarifaVigente(await this.tarifas.versiones(b.parqueoId ?? undefined), Date.now());
    const ahora = Date.now();
    if (b.desde && new Date(b.desde).getTime() < ahora - 5 * 60_000) {
      throw new BadRequestException({ mensaje: 'Las tarifas no se pueden aplicar hacia atrás: elija ahora o una fecha futura.' });
    }
    const desde = b.desde && new Date(b.desde).getTime() > ahora ? new Date(b.desde).toISOString() : new Date(ahora).toISOString();
    const tabla: TablaTarifas = { ...actual, porTipo: b.porTipo, boletoPerdido: b.boletoPerdido, nocturnidad: b.nocturnidad, minutosGracia: b.minutosGracia, vigenteDesde: fechaLocal(desde) };
    const v = await this.tarifas.guardar(tabla, desde, quien, b.parqueoId);
    const t = b.porTipo;
    await this.log(
      quien,
      `Tarifas de ${b.parqueoId ? PARQUEOS[b.parqueoId]!.nombre : 'todos los parqueos'} actualizadas, vigentes desde ${new Date(new Date(desde).getTime() - 6 * 3_600_000).toISOString().slice(0, 16).replace('T', ' ')}: moto ${t.moto.diurna}/${t.moto.nocturna}, liviano ${t.liviano.diurna}/${t.liviano.nocturna}, camión pequeño ${t.camion_pequeno.diurna}/${t.camion_pequeno.nocturna}, camión grande ${t.camion_grande.diurna}/${t.camion_grande.nocturna}, perdido ${b.boletoPerdido}, nocturnidad ${b.nocturnidad}, gracia ${b.minutosGracia} min`,
      b.parqueoId,
    );
    return v;
  }

  /** Calcula un cobro de prueba con la tabla vigente o con una tabla aún sin guardar. */
  @Post('admin/tarifas/probar')
  @HttpCode(200)
  async probar(@Body(new ZodPipe(PruebaSchema)) b: z.infer<typeof PruebaSchema>) {
    const base = tarifaVigente(await this.tarifas.versiones(b.parqueoId), b.entrada);
    const tabla = b.tabla ? { ...base, ...b.tabla } : base;
    return calcularCobro({ tipo: b.tipo, entrada: b.entrada, salida: b.salida, boletoPerdido: b.boletoPerdido, horario: PARQUEOS[b.parqueoId]!.horario, tabla });
  }

  // ---------- parqueos y cajas ----------

  @Get('admin/parqueos')
  async listarParqueos() {
    const [parqueos, cajas, estados] = await Promise.all([this.parqueos.listar(), this.parqueos.cajas(), this.estados.listar()]);
    return {
      parqueos: parqueos.map((p) => {
        const est = estados.filter((e) => e.parqueoId === p.id);
        return {
          ...p,
          cajas: cajas.filter((c) => c.parqueoId === p.id).map((c) => ({ ...c, estado: est.find((e) => e.cajaId === c.id) ?? null })),
          vehiculosDentro: est.reduce((a, e) => a + (e.datos.vehiculosDentro ?? 0), 0),
        };
      }),
    };
  }

  @Post('admin/parqueos')
  async crearParqueo(@UsuarioPanel() quien: string, @Body(new ZodPipe(ParqueoSchema)) b: z.infer<typeof ParqueoSchema>) {
    try {
      const p = await this.parqueos.crear(b);
      await this.log(quien, `Alta de parqueo ${p.nombre} (${p.establecimiento}${p.puntoVenta}, capacidad ${p.capacidad})`, p.id);
      return p;
    } catch (e) {
      if (e instanceof ErrorParqueo) throw new BadRequestException({ mensaje: e.message });
      throw e;
    }
  }

  @Patch('admin/parqueos/:id')
  async cambiarParqueo(@UsuarioPanel() quien: string, @Param('id') id: string, @Body(new ZodPipe(ParqueoSchema.omit({ id: true }).partial())) b: Partial<z.infer<typeof ParqueoSchema>>) {
    const antes = PARQUEOS[id];
    try {
      const p = await this.parqueos.actualizar(id, b);
      const cambios = Object.keys(b).filter((k) => JSON.stringify((antes as unknown as Record<string, unknown>)?.[k]) !== JSON.stringify((b as Record<string, unknown>)[k]));
      await this.log(quien, `Parqueo ${p.nombre} modificado: ${cambios.join(', ') || 'sin cambios'}${b.capacidad !== undefined ? ` (capacidad ${p.capacidad})` : ''}`, p.id);
      return p;
    } catch (e) {
      if (e instanceof ErrorParqueo) throw new BadRequestException({ mensaje: e.message });
      throw e;
    }
  }

  /** Crea una caja para el parqueo y devuelve su clave una sola vez. */
  @Post('admin/parqueos/:id/cajas')
  async crearCaja(@UsuarioPanel() quien: string, @Param('id') id: string) {
    try {
      const c = await this.parqueos.crearCaja(id);
      await this.log(quien, `Alta de caja ${c.id}`, id);
      return c;
    } catch (e) {
      if (e instanceof ErrorParqueo) throw new BadRequestException({ mensaje: e.message });
      throw e;
    }
  }

  @Patch('admin/cajas/:id')
  async activarCaja(@UsuarioPanel() quien: string, @Param('id') id: string, @Body(new ZodPipe(z.object({ activa: z.boolean() }))) b: { activa: boolean }) {
    if (!(await this.parqueos.activarCaja(id, b.activa))) throw new NotFoundException({ mensaje: 'Caja no encontrada o definida en la configuración del servidor' });
    await this.log(quien, `${b.activa ? 'Reactivación' : 'Baja'} de caja ${id}`);
    return { ok: true };
  }

  // ---------- cámaras de placas ----------

  private async cajasDe(parqueoId: string) {
    return (await this.parqueos.cajas()).filter((c) => c.parqueoId === parqueoId && c.activa).map((c) => c.id);
  }

  private describir(c: CamaraDatos) {
    const fuente = c.fuente === 'navegador' ? 'cámara de la computadora' : c.fuente === 'usb' ? `USB ${c.dispositivo}` : `IP ${c.url}`;
    return `${c.nombre} (${c.cajaId}, ${c.carril}, ${fuente}, ${c.votos} lecturas, confianza ${Math.round(c.confianza * 100)} %)`;
  }

  @Get('admin/camaras')
  async listarCamaras() {
    const cajas = await this.parqueos.cajas();
    return { camaras: await this.camaras.listar(), cajas: cajas.filter((c) => c.activa).map((c) => ({ id: c.id, parqueoId: c.parqueoId })) };
  }

  @Post('admin/camaras')
  async crearCamara(@UsuarioPanel() quien: string, @Body(new ZodPipe(CamaraSchema)) b: CamaraDatos) {
    try {
      const c = await this.camaras.crear(b, await this.cajasDe(b.parqueoId), quien);
      await this.log(quien, `Alta de cámara ${this.describir(c)}`, c.parqueoId);
      return c;
    } catch (e) {
      if (e instanceof ErrorCamara) throw new BadRequestException({ mensaje: e.message });
      throw e;
    }
  }

  @Patch('admin/camaras/:id')
  async cambiarCamara(@UsuarioPanel() quien: string, @Param('id') id: string, @Body() b: Partial<CamaraDatos>) {
    try {
      const c = await this.camaras.actualizar(id, b ?? {}, (p) => this.cajasDe(p), quien);
      await this.log(quien, `${b.activa === false ? 'Baja' : 'Cambio'} de cámara ${this.describir(c)}`, c.parqueoId);
      return c;
    } catch (e) {
      if (e instanceof ErrorCamara) throw new BadRequestException({ mensaje: e.message });
      throw e;
    }
  }
}

import { PeriodosRepository } from '../cierres/cierres';
import { fechaLocal } from '../comun/fechas';
import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, Patch, Post, Query, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BitacoraRepository } from '../admin/administracion';
import { AdminGuard, UsuarioPanel } from '../comun/auth';
import { ZodPipe } from '../comun/zod.pipe';
import { PARQUEOS } from '../config';
import { MotorDteNoDisponible } from '../dte/motor-dte';
import { calcularDocumento, ErrorOficina, OficinaRepository, TIPOS_CLIENTE, TIPOS_DOCUMENTO } from './oficina';

const Nit = z.string().trim().regex(/^(\d{4}-\d{6}-\d{3}-\d|\d{14}|\d{8}-\d|\d{9})$/, 'NIT con formato 0614-010190-101-1 o DUI 01234567-8');
const ClienteSchema = z.object({
  nombre: z.string().trim().min(3).max(200),
  tipo: z.enum(TIPOS_CLIENTE),
  nit: Nit,
  nrc: z.string().trim().regex(/^(\d{1,8}-\d)?$/, 'NRC con formato 12345-6').default(''),
  correo: z.string().trim().email('Correo inválido').or(z.literal('')).default(''),
  direccion: z.string().trim().max(200).default(''),
  abonado: z.boolean().default(false),
  activo: z.boolean().default(true),
});
const DocumentoSchema = z.object({
  tipo: z.enum(Object.keys(TIPOS_DOCUMENTO) as [keyof typeof TIPOS_DOCUMENTO, ...(keyof typeof TIPOS_DOCUMENTO)[]]),
  parqueoId: z.string().refine((p) => p in PARQUEOS, 'Parqueo desconocido'),
  clienteId: z.string().uuid(),
  descripcion: z.string().trim().min(3).max(1000, 'Hacienda admite hasta 1000 caracteres'),
  cantidad: z.number().positive().max(100000),
  precioUnitario: z.number().positive().max(1000000),
  documentoRelacionado: z.string().optional(),
});
const FiltroDocs = z.object({
  desde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  hasta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  parqueo: z.string().optional(),
  tipo: z.string().optional(),
  clienteId: z.string().optional(),
});

/** Facturación de oficina: clientes, crédito fiscal, facturas, notas de crédito y sujeto excluido. */
@Controller('oficina')
@UseGuards(AdminGuard)
export class OficinaController {
  constructor(
    private readonly oficina: OficinaRepository,
    private readonly bitacora: BitacoraRepository,
    private readonly periodos: PeriodosRepository,
  ) {}

  @Get('clientes')
  async clientes() {
    return { clientes: await this.oficina.clientes() };
  }

  @Post('clientes')
  async crearCliente(@UsuarioPanel() quien: string, @Body(new ZodPipe(ClienteSchema)) b: z.infer<typeof ClienteSchema>) {
    try {
      const c = await this.oficina.guardarCliente(b);
      await this.bitacora.registrar({ origen: 'panel', usuario: quien, accion: `Alta de cliente ${c.nombre} (${c.tipo})` });
      return c;
    } catch (e) {
      if (e instanceof ErrorOficina) throw new BadRequestException({ mensaje: e.message });
      throw e;
    }
  }

  @Patch('clientes/:id')
  async cambiarCliente(@UsuarioPanel() quien: string, @Param('id') id: string, @Body(new ZodPipe(ClienteSchema.partial())) b: Partial<z.infer<typeof ClienteSchema>>) {
    const actual = await this.oficina.buscarCliente(id);
    if (!actual) throw new NotFoundException({ mensaje: 'Cliente no encontrado' });
    try {
      const c = await this.oficina.guardarCliente({ ...actual, ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) });
      await this.bitacora.registrar({ origen: 'panel', usuario: quien, accion: `Cliente ${c.nombre} modificado${b.activo === false ? ' (baja)' : ''}` });
      return c;
    } catch (e) {
      if (e instanceof ErrorOficina) throw new BadRequestException({ mensaje: e.message });
      throw e;
    }
  }

  @Get('clientes/:id/creditos-fiscales')
  async creditos(@Param('id') id: string) {
    return { documentos: await this.oficina.creditosFiscales(id) };
  }

  @Get('documentos')
  async documentos(@Query(new ZodPipe(FiltroDocs)) f: z.infer<typeof FiltroDocs>) {
    return { documentos: await this.oficina.documentos(f) };
  }

  /** Calcula subtotal, IVA y total sin emitir. */
  @Post('documentos/calcular')
  @HttpCode(200)
  calcular(@Body(new ZodPipe(DocumentoSchema.pick({ tipo: true, cantidad: true, precioUnitario: true }))) b: { tipo: keyof typeof TIPOS_DOCUMENTO; cantidad: number; precioUnitario: number }) {
    return calcularDocumento(b.tipo, b.cantidad, b.precioUnitario);
  }

  @Post('documentos')
  async emitir(@UsuarioPanel() quien: string, @Body(new ZodPipe(DocumentoSchema)) b: z.infer<typeof DocumentoSchema>) {
    await this.periodos.exigirAbierto(fechaLocal(Date.now()), 'El documento');
    try {
      const d = await this.oficina.emitir(b, quien);
      await this.bitacora.registrar({
        origen: 'panel',
        usuario: quien,
        parqueoId: d.parqueoId,
        accion: `Emitido ${d.tipo} ${d.numeroControl} a ${d.cliente.nombre} por $${d.total.toFixed(2)}${d.estado === 'contingencia' ? ' en contingencia' : ''}`,
      });
      return d;
    } catch (e) {
      if (e instanceof ErrorOficina) throw new BadRequestException({ mensaje: e.message });
      throw e;
    }
  }

  @Post('documentos/transmitir')
  @HttpCode(200)
  async transmitir(@UsuarioPanel() quien: string) {
    try {
      const n = await this.oficina.transmitirPendientes();
      if (n) await this.bitacora.registrar({ origen: 'panel', usuario: quien, accion: `Transmitidos ${n} documentos de oficina en contingencia` });
      return { transmitidos: n };
    } catch (e) {
      if (e instanceof MotorDteNoDisponible) throw new ServiceUnavailableException({ mensaje: 'Hacienda sigue sin responder. Intente más tarde.' });
      throw e;
    }
  }
}

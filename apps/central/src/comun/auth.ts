import { CanActivate, ExecutionContext, Inject, Injectable, UnauthorizedException, createParamDecorator } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { CONFIG, type Caja, type Config } from '../config';
import { ParqueosRepository } from '../admin/parqueos';

const iguales = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

type RequestConCaja = Request & { caja?: Caja };

/** Autentica una caja con los encabezados x-caja-id y x-caja-key (cajas de CAJAS o creadas en el panel). */
@Injectable()
export class CajaGuard implements CanActivate {
  constructor(private readonly parqueos: ParqueosRepository) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<RequestConCaja>();
    const caja = await this.parqueos.autenticar(req.header('x-caja-id') ?? '', req.header('x-caja-key') ?? '');
    if (!caja) throw new UnauthorizedException('Caja no autorizada');
    req.caja = caja;
    return true;
  }
}

/**
 * Autentica al panel web con x-admin-key. El panel valida al usuario y su rol,
 * y envía su nombre en x-usuario para la bitácora.
 */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(@Inject(CONFIG) private readonly config: Config) {}

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (!iguales(this.config.claveAdmin, req.header('x-admin-key') ?? '')) {
      throw new UnauthorizedException('Clave de administración inválida');
    }
    return true;
  }
}

export const CajaActual = createParamDecorator((_: unknown, ctx: ExecutionContext): Caja => {
  const caja = ctx.switchToHttp().getRequest<RequestConCaja>().caja;
  if (!caja) throw new UnauthorizedException();
  return caja;
});

/** Usuario del panel que hace la acción (encabezado x-usuario), para la bitácora. */
export const UsuarioPanel = createParamDecorator((_: unknown, ctx: ExecutionContext): string => {
  const v = ctx.switchToHttp().getRequest<Request>().header('x-usuario');
  return v ? decodeURIComponent(v).slice(0, 120) : 'panel';
});

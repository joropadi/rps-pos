import { CanActivate, ExecutionContext, Inject, Injectable, UnauthorizedException, createParamDecorator } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { CONFIG, type Caja, type Config } from '../config';

const iguales = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

type RequestConCaja = Request & { caja?: Caja };

/** Autentica una caja con los encabezados x-caja-id y x-caja-key. */
@Injectable()
export class CajaGuard implements CanActivate {
  constructor(@Inject(CONFIG) private readonly config: Config) {}

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<RequestConCaja>();
    const id = req.header('x-caja-id') ?? '';
    const clave = req.header('x-caja-key') ?? '';
    const caja = this.config.cajas.find((c) => c.id === id);
    if (!caja || !iguales(caja.clave, clave)) throw new UnauthorizedException('Caja no autorizada');
    req.caja = caja;
    return true;
  }
}

/**
 * Autentica consultas administrativas con x-admin-key.
 * Provisional: el panel web usará usuarios y roles.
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

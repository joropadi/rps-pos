import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import type { Pool } from 'pg';
import { POOL } from '../db/db';

/** Usado por el balanceador de AWS para saber si el servicio está sano. */
@Controller('salud')
export class SaludController {
  constructor(@Inject(POOL) private readonly pool: Pool) {}

  @Get()
  async salud() {
    try {
      await this.pool.query('SELECT 1');
      return { estado: 'ok', baseDeDatos: 'ok' };
    } catch {
      throw new ServiceUnavailableException({ estado: 'degradado', baseDeDatos: 'sin conexión' });
    }
  }
}

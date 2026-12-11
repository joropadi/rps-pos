import { Module, type DynamicModule } from '@nestjs/common';
import type { Pool } from 'pg';
import { CatalogosController } from './catalogos/catalogos.controller';
import { AdminGuard, CajaGuard } from './comun/auth';
import { CONFIG, type Config } from './config';
import { POOL } from './db/db';
import { DteController } from './dte/dte.controller';
import { MotorDte, MotorDteHttp, MotorDteSimulado } from './dte/motor-dte';
import { ReportesController } from './reportes/reportes.controller';
import { SaludController } from './salud/salud.controller';
import { SyncController } from './ventas/sync.controller';
import { SyncTurnosController, TurnosRepository } from './ventas/turnos';
import { VentasRepository } from './ventas/ventas.repository';

export function crearMotorDte(config: Config): MotorDte {
  return config.dte.modo === 'http'
    ? new MotorDteHttp(config.dte.url!, config.dte.token, config.dte.timeoutMs)
    : new MotorDteSimulado();
}

@Module({})
export class AppModule {
  static con(config: Config, pool: Pool, motor: MotorDte = crearMotorDte(config)): DynamicModule {
    return {
      module: AppModule,
      controllers: [SaludController, SyncController, SyncTurnosController, DteController, CatalogosController, ReportesController],
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: POOL, useValue: pool },
        { provide: MotorDte, useValue: motor },
        VentasRepository,
        TurnosRepository,
        CajaGuard,
        AdminGuard,
      ],
    };
  }
}

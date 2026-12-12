import { Module, type DynamicModule } from '@nestjs/common';
import type { Pool } from 'pg';
import { AdminController } from './admin/admin.controller';
import { BitacoraRepository, TarifasRepository, UsuariosRepository } from './admin/administracion';
import { CamarasConfigRepository } from './admin/camaras';
import { ParqueosRepository } from './admin/parqueos';
import { CatalogosController } from './catalogos/catalogos.controller';
import { AlertasController, AlertasService, CasosFugaRepository, FugasController } from './alertas/alertas';
import { CierreDiarioController, CierreDiarioService, CierresRepository, PeriodosRepository } from './cierres/cierres';
import { MensualController, MensualService } from './mensual/mensual';
import { OficinaController } from './oficina/oficina.controller';
import { OperacionController, SyncOperacionController } from './operacion/operacion.controller';
import { ReglasRepository } from './operacion/reglas';
import { OficinaRepository } from './oficina/oficina';
import { CamarasRepository, EstadoCajasRepository, SyncCajaController } from './ventas/estado-cajas';
import { AdminGuard, CajaGuard } from './comun/auth';
import { CONFIG, type Config } from './config';
import { POOL } from './db/db';
import { DteController } from './dte/dte.controller';
import { MotorDte, MotorDteHttp, MotorDteSimulado } from './dte/motor-dte';
import { IndicadoresController } from './reportes/indicadores.controller';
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
      controllers: [SaludController, SyncController, SyncTurnosController, SyncCajaController, DteController, CatalogosController, ReportesController, IndicadoresController, AdminController, OficinaController, OperacionController, SyncOperacionController, CierreDiarioController, MensualController, AlertasController, FugasController],
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: POOL, useValue: pool },
        { provide: MotorDte, useValue: motor },
        VentasRepository,
        TurnosRepository,
        UsuariosRepository,
        TarifasRepository,
        BitacoraRepository,
        ParqueosRepository,
        OficinaRepository,
        EstadoCajasRepository,
        CamarasRepository,
        CamarasConfigRepository,
        ReglasRepository,
        CierresRepository,
        PeriodosRepository,
        CierreDiarioService,
        MensualService,
        AlertasService,
        CasosFugaRepository,
        CajaGuard,
        AdminGuard,
      ],
    };
  }
}

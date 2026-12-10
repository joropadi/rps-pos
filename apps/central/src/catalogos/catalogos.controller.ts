import { Controller, Get, UseGuards } from '@nestjs/common';
import { CLASES_PLACA, TARIFAS_RPS_2026, TIPOS_VEHICULO } from '@rps/tarifas';
import { CajaActual, CajaGuard } from '../comun/auth';
import { PARQUEOS, type Caja } from '../config';

/** Catálogos que cada caja descarga y guarda en su base local para operar sin internet. */
@Controller('catalogos')
@UseGuards(CajaGuard)
export class CatalogosController {
  @Get()
  obtener(@CajaActual() caja: Caja) {
    return {
      parqueo: PARQUEOS[caja.parqueoId],
      tarifas: TARIFAS_RPS_2026,
      tiposVehiculo: TIPOS_VEHICULO,
      clasesPlaca: CLASES_PLACA,
    };
  }
}

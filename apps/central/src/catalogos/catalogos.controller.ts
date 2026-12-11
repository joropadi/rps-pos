import { Controller, Get, UseGuards } from '@nestjs/common';
import { CLASES_PLACA, TIPOS_VEHICULO, tarifaVigente } from '@rps/tarifas';
import { TarifasRepository, trabajaEn, UsuariosRepository } from '../admin/administracion';
import { cargarParqueos } from '../admin/parqueos';
import { CajaActual, CajaGuard } from '../comun/auth';
import { PARQUEOS, type Caja } from '../config';
import { Inject } from '@nestjs/common';
import { POOL } from '../db/db';
import type { Pool } from 'pg';

/** Catálogos que cada caja descarga y guarda en su base local para operar sin internet. */
@Controller('catalogos')
@UseGuards(CajaGuard)
export class CatalogosController {
  constructor(
    private readonly tarifas: TarifasRepository,
    private readonly usuarios: UsuariosRepository,
    @Inject(POOL) private readonly pool: Pool,
  ) {}

  @Get()
  async obtener(@CajaActual() caja: Caja) {
    await cargarParqueos(this.pool);
    const versiones = await this.tarifas.versiones(caja.parqueoId);
    // Usuarios que pueden entrar a esta caja: administradores y cajeros asignados a este parqueo (o a todos), activos.
    const usuarios = (await this.usuarios.listarConClave())
      .filter((u) => u.activo && (u.rol === 'Administrador' || (u.rol === 'Cajero' && trabajaEn(u, caja.parqueoId))))
      .map((u) => ({ usuario: u.usuario, nombre: u.nombre, rol: u.rol, sal: u.sal, hash: u.hash }));
    return {
      parqueo: PARQUEOS[caja.parqueoId],
      tarifas: tarifaVigente(versiones, Date.now()),
      versionesTarifas: versiones.map((v) => ({ desde: v.desde, tabla: v.tabla })),
      usuarios,
      tiposVehiculo: TIPOS_VEHICULO,
      clasesPlaca: CLASES_PLACA,
    };
  }
}

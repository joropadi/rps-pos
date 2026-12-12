import { Controller, Get, UseGuards } from '@nestjs/common';
import { CLASES_PLACA, TIPOS_VEHICULO, tarifaVigente } from '@rps/tarifas';
import { TarifasRepository, trabajaEn, UsuariosRepository } from '../admin/administracion';
import { CamarasConfigRepository } from '../admin/camaras';
import { cargarParqueos } from '../admin/parqueos';
import { CajaActual, CajaGuard } from '../comun/auth';
import { PARQUEOS, type Caja } from '../config';
import { Inject } from '@nestjs/common';
import { POOL } from '../db/db';
import type { Pool } from 'pg';
import { OficinaRepository } from '../oficina/oficina';
import { ReglasRepository } from '../operacion/reglas';

/** Catálogos que cada caja descarga y guarda en su base local para operar sin internet. */
@Controller('catalogos')
@UseGuards(CajaGuard)
export class CatalogosController {
  constructor(
    private readonly tarifas: TarifasRepository,
    private readonly usuarios: UsuariosRepository,
    @Inject(POOL) private readonly pool: Pool,
    private readonly reglas: ReglasRepository,
    private readonly oficina: OficinaRepository,
    private readonly camaras: CamarasConfigRepository,
  ) {}

  @Get()
  async obtener(@CajaActual() caja: Caja) {
    await cargarParqueos(this.pool);
    const versiones = await this.tarifas.versiones(caja.parqueoId);
    // Usuarios que pueden entrar a esta caja: administradores y cajeros asignados a este parqueo (o a todos), activos.
    const usuarios = (await this.usuarios.listarConClave())
      .filter((u) => u.activo && !u.bloqueadoHasta && (u.rol === 'Administrador' || ((u.rol === 'Cajero' || u.rol === 'Supervisor') && trabajaEn(u, caja.parqueoId))))
      .map((u) => ({ usuario: u.usuario, nombre: u.nombre, rol: u.rol, sal: u.sal, hash: u.hash, debeCambiar: u.debeCambiar }));
    const reglas = await this.reglas.paraCaja(caja.parqueoId);
    // Clientes con NRC, para emitir crédito fiscal desde la caja.
    const clientes = (await this.oficina.clientes()).filter((c) => c.activo && c.nrc).map((c) => ({ id: c.id, nombre: c.nombre, nit: c.nit, nrc: c.nrc }));
    return {
      parqueo: PARQUEOS[caja.parqueoId],
      tarifas: tarifaVigente(versiones, Date.now()),
      versionesTarifas: versiones.map((v) => ({ desde: v.desde, tabla: v.tabla })),
      usuarios,
      ...reglas,
      clientes,
      // Cámaras de placas de esta caja (sin contraseñas: la de una cámara IP vive en la caja).
      camaras: (await this.camaras.paraCaja(caja.id)).map(({ id, carril, nombre, fuente, dispositivo, url, usuario, votos, confianza }) => ({ id, carril, nombre, fuente, dispositivo, url, usuario, votos, confianza })),
      tiposVehiculo: TIPOS_VEHICULO,
      clasesPlaca: CLASES_PLACA,
    };
  }
}

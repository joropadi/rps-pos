'use server';

import { revalidatePath } from 'next/cache';
import { calcularCobro, type HorarioParqueo, type ResultadoCobro, type TablaTarifas, type TipoVehiculo } from '@rps/tarifas';
import { obtenerSesion, puedeVer, type Seccion } from '@/lib/acceso';
import { admin, oficina, type Cliente, type Documento, type Rol, type TipoDocumento } from '@/lib/admin';
import { ErrorCentral } from '@/lib/central';

export type Resultado<T = undefined> = { ok: true; datos?: T; mensaje?: string } | { ok: false; error: string };

/** Ejecuta una acción si quien la pide tiene permiso sobre la sección; los errores de la central vuelven como texto. */
async function con<T>(seccion: Seccion, fn: () => Promise<T>, ruta: string, mensaje?: (d: T) => string): Promise<Resultado<T>> {
  const s = await obtenerSesion();
  if (!s || !puedeVer(s.rol, seccion)) return { ok: false, error: 'No tiene permiso para esta acción. Vuelva a iniciar sesión.' };
  try {
    const datos = await fn();
    revalidatePath(ruta);
    return { ok: true, datos, mensaje: mensaje?.(datos) };
  } catch (e) {
    return { ok: false, error: e instanceof ErrorCentral ? e.message : 'No se pudo completar la acción.' };
  }
}

const num = (v: FormDataEntryValue | null) => Number(String(v ?? '').replace(',', '.'));
const txt = (v: FormDataEntryValue | null) => String(v ?? '').trim();

// ---------- usuarios ----------

export async function crearUsuario(d: { nombre: string; usuario?: string; rol: Rol; parqueos: string[] | null; clave: string }) {
  return con('usuarios', () => admin.crearUsuario(d), '/usuarios', (u) => `Usuario ${u.usuario} creado.`);
}

export async function cambiarUsuario(usuario: string, d: { nombre?: string; rol?: Rol; parqueos?: string[] | null; activo?: boolean; clave?: string }) {
  return con('usuarios', () => admin.cambiarUsuario(usuario, d), '/usuarios', (u) =>
    d.activo === false ? `${u.nombre} dado de baja.` : d.activo === true ? `${u.nombre} reactivado.` : d.clave ? `Contraseña de ${u.usuario} restablecida.` : `${u.nombre} actualizado.`,
  );
}

// ---------- tarifas ----------

export async function guardarTarifas(d: { porTipo: TablaTarifas['porTipo']; boletoPerdido: number; nocturnidad: number; minutosGracia: number; desde?: string; parqueoId: string | null; nombreParqueo: string }) {
  const { nombreParqueo, ...datos } = d;
  return con('tarifas', () => admin.guardarTarifas(datos), '/tarifas', (v) => `Tarifas de ${d.parqueoId ? nombreParqueo : 'todos los parqueos'} guardadas. Aplican a los boletos emitidos desde ${new Date(v.desde).toLocaleString('es-SV', { timeZone: 'America/El_Salvador', dateStyle: 'short', timeStyle: 'short' })}; las cajas las reciben en unos minutos.`);
}

/** Prueba de cálculo con la tabla que se está editando (aún sin guardar). */
export async function probarTarifa(d: { tabla: TablaTarifas; horario: HorarioParqueo; tipo: TipoVehiculo; entrada: string; salida: string; boletoPerdido: boolean }): Promise<Resultado<ResultadoCobro>> {
  const s = await obtenerSesion();
  if (!s || !puedeVer(s.rol, 'tarifas')) return { ok: false, error: 'Sin permiso.' };
  try {
    return { ok: true, datos: calcularCobro(d) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'No se pudo calcular.' };
  }
}

// ---------- parqueos y cajas ----------

function leerParqueo(f: FormData) {
  return {
    id: txt(f.get('id')) || undefined,
    nombre: txt(f.get('nombre')),
    establecimiento: txt(f.get('establecimiento')).toUpperCase(),
    puntoVenta: txt(f.get('puntoVenta')).toUpperCase(),
    direccion: txt(f.get('direccion')),
    telefono: txt(f.get('telefono')),
    capacidad: Math.trunc(num(f.get('capacidad'))),
    horario: { abre: txt(f.get('abre')), cierra: txt(f.get('cierra')), dias: f.getAll('dias').map(Number) },
    activo: f.get('activo') !== null ? f.get('activo') === 'on' || f.get('activo') === 'true' : true,
  };
}

export async function crearParqueo(_p: unknown, f: FormData) {
  return con('parqueos', () => admin.crearParqueo(leerParqueo(f)), '/parqueos', (p) => `Parqueo ${p.nombre} creado con capacidad de ${p.capacidad} vehículos. Agréguele una caja para empezar a operar.`);
}

export async function cambiarParqueo(id: string, _p: unknown, f: FormData) {
  const { id: _i, ...d } = leerParqueo(f);
  return con('parqueos', () => admin.cambiarParqueo(id, d), '/parqueos', (p) => `${p.nombre} actualizado.`);
}

export async function activarParqueo(id: string, activo: boolean) {
  return con('parqueos', () => admin.cambiarParqueo(id, { activo }), '/parqueos', (p) => `${p.nombre} ${activo ? 'activado' : 'desactivado'}.`);
}

export async function crearCaja(parqueoId: string) {
  return con('parqueos', () => admin.crearCaja(parqueoId), '/parqueos');
}

export async function activarCaja(id: string, activa: boolean) {
  return con('parqueos', () => admin.activarCaja(id, activa), '/parqueos', () => `Caja ${id} ${activa ? 'reactivada' : 'dada de baja'}.`);
}

// ---------- oficina ----------

function leerCliente(f: FormData): Omit<Cliente, 'id'> {
  return {
    nombre: txt(f.get('nombre')),
    tipo: txt(f.get('tipo')) as Cliente['tipo'],
    nit: txt(f.get('nit')),
    nrc: txt(f.get('nrc')),
    correo: txt(f.get('correo')),
    direccion: txt(f.get('direccion')),
    abonado: f.get('abonado') === 'on',
    activo: f.get('activo') === null ? true : f.get('activo') === 'on',
  };
}

export async function crearCliente(_p: unknown, f: FormData) {
  return con('clientes', () => oficina.crearCliente(leerCliente(f)), '/clientes', (c) => `Cliente ${c.nombre} creado.`);
}

export async function cambiarCliente(id: string, _p: unknown, f: FormData) {
  return con('clientes', () => oficina.cambiarCliente(id, leerCliente(f)), '/clientes', (c) => `Cliente ${c.nombre} actualizado.`);
}

export async function creditosFiscales(clienteId: string): Promise<Resultado<Documento[]>> {
  return con('factura', async () => (await oficina.creditosFiscales(clienteId)).documentos, '/factura');
}

export async function emitirDocumento(d: { tipo: TipoDocumento; parqueoId: string; clienteId: string; descripcion: string; cantidad: number; precioUnitario: number; documentoRelacionado?: string }) {
  return con('factura', () => oficina.emitir(d), '/documentos', (x) =>
    x.estado === 'contingencia' ? `${x.tipo} ${x.numeroControl} emitido en contingencia: Hacienda no respondió, queda en cola para transmitir.` : `${x.tipo} ${x.numeroControl} emitido y sellado.`,
  );
}

export async function transmitirDocumentos() {
  return con('documentos', () => oficina.transmitir(), '/documentos', (r) => (r.transmitidos ? `${r.transmitidos} documentos transmitidos y sellados.` : 'No hay documentos pendientes.'));
}

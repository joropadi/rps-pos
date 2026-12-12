'use server';

import { revalidatePath } from 'next/cache';
import { calcularCobro, type HorarioParqueo, type ResultadoCobro, type TablaTarifas, type TipoVehiculo } from '@rps/tarifas';
import { obtenerSesion, puedeVer, type Seccion } from '@/lib/acceso';
import { admin, oficina, type CamaraDatos, type Cliente, type Documento, type Rol, type TipoDocumento } from '@/lib/admin';
import { ErrorCentral } from '@/lib/central';
import { operacion, type Abono, type Anexo, type Convenio, type EventoTarifa } from '@/lib/operacion';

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

export async function cambiarUsuario(usuario: string, d: { nombre?: string; rol?: Rol; parqueos?: string[] | null; activo?: boolean; clave?: string; desbloquear?: boolean }) {
  return con('usuarios', () => admin.cambiarUsuario(usuario, d), '/usuarios', (u) =>
    d.desbloquear ? `${u.nombre} desbloqueado.` : d.activo === false ? `${u.nombre} dado de baja.` : d.activo === true ? `${u.nombre} reactivado.` : d.clave ? `Contraseña de ${u.usuario} restablecida; deberá cambiarla al entrar.` : `${u.nombre} actualizado.`,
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

// ---------- cámaras de placas ----------

export async function guardarCamara(d: CamaraDatos, id?: string) {
  return con('camaras', () => (id ? admin.cambiarCamara(id, d) : admin.crearCamara(d)), '/camaras', (c) => `Cámara «${c.nombre}» ${id ? 'actualizada' : 'creada'}. La caja ${c.cajaId} la recibe en unos dos minutos; si el lector ya estaba encendido, reinícielo desde la caja.`);
}

export async function activarCamara(id: string, activa: boolean) {
  return con('camaras', () => admin.cambiarCamara(id, { activa }), '/camaras', (c) => `Cámara «${c.nombre}» ${activa ? 'activada' : 'desactivada'}.`);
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

// ---------- convenios, eventos y abonos ----------

export async function guardarConvenio(d: Omit<Convenio, 'id'>, id?: string) {
  return con('reglas', () => operacion.guardarConvenio(d, id), '/reglas', (c) => `Convenio ${c.nombre} ${id ? 'actualizado' : 'creado'}. Las cajas lo reciben en unos minutos.`);
}

export async function guardarEvento(d: Omit<EventoTarifa, 'id' | 'creadoPor'>, id?: string) {
  return con('reglas', () => operacion.guardarEvento(d, id), '/reglas', (e) => `Tarifa especial ${e.nombre} ${id ? 'actualizada' : 'creada'}.`);
}

export async function guardarAbono(d: Omit<Abono, 'id' | 'cliente' | 'facturado'>, id?: string) {
  return con('abonos', () => operacion.guardarAbono(d, id), '/abonos', (a) => `Abono ${id ? 'actualizado' : 'creado'}: ${a.placas.length} placa(s), ${a.espacios} espacio(s).`);
}

export async function facturarAbonos(periodo: string, abonos: string[] | null) {
  return con('abonos', () => operacion.facturarAbonos(periodo, abonos), '/abonos', (r) =>
    `${r.emitidos.length} documento(s) emitido(s)${r.emitidos.length ? ` por $${r.emitidos.reduce((a, d) => a + d.total, 0).toFixed(2)}` : ''}.${r.omitidos.length ? ` Omitidos: ${r.omitidos.map((o) => o.motivo).join('; ')}.` : ''}`,
  );
}

// ---------- cajas ----------

export async function cerrarTurnoRemoto(cajaId: string) {
  return con('salud', () => operacion.cerrarTurnoRemoto(cajaId), '/salud', () => `Orden enviada: la caja ${cajaId} cerrará el turno en su próxima sincronización (menos de un minuto si está en línea). El cierre queda pendiente de revisión y arqueo.`);
}

// ---------- cierre diario ----------

export async function registrarDeposito(d: { parqueoId: string; fecha: string; banco: string; cuenta: string; boleta: string; monto: number; fechaDeposito: string }) {
  return con('cierre-diario', () => operacion.deposito(d), '/cierre-diario', () => `Depósito de $${d.monto.toFixed(2)} registrado.`);
}

export async function registrarLote(d: { parqueoId: string; fecha: string; terminal: string; lote: string; monto: number }) {
  return con('cierre-diario', () => operacion.lote(d), '/cierre-diario', () => `Cierre de lote ${d.lote} registrado.`);
}

export async function eliminarRegistro(tipo: 'depositos' | 'lotes', id: string) {
  return con('cierre-diario', () => operacion.eliminar(tipo, id), '/cierre-diario', () => 'Registro eliminado.');
}

export async function aprobarJornada(d: { parqueoId: string; fecha: string; comentario?: string }) {
  return con('cierre-diario', () => operacion.aprobar(d), '/cierre-diario', (j) => `Cierre diario de ${j.parqueo.nombre} del ${d.fecha} aprobado.`);
}

export async function reabrirJornada(d: { parqueoId: string; fecha: string; motivo: string }) {
  return con('cierre-diario', () => operacion.reabrir(d), '/cierre-diario', (j) => `Cierre diario de ${j.parqueo.nombre} reabierto.`);
}

export async function revisarTurno(id: string, d: { estado: 'aprobado' | 'observado'; comentario?: string }) {
  return con('cierre-diario', () => operacion.revisarTurno(id, d), '/cierre-diario', () => (d.estado === 'aprobado' ? 'Cierre de caja aprobado.' : 'Cierre de caja observado.'));
}

// ---------- mensual ----------

export async function cerrarPeriodo(periodo: string, d: { forzar?: boolean; motivo?: string }) {
  return con('mensual', () => operacion.cerrarPeriodo(periodo, d), '/mensual', () => `Período ${periodo} cerrado. Ya no se pueden emitir ni cambiar documentos ni cierres de ese mes.`);
}

export async function reabrirPeriodo(periodo: string, motivo: string) {
  return con('mensual', () => operacion.reabrirPeriodo(periodo, motivo), '/mensual', () => `Período ${periodo} reabierto.`);
}

export async function guardarCuentas(c: Record<string, { cuenta: string; nombre: string }>) {
  return con('mensual', () => operacion.guardarCuentas(c), '/mensual', () => 'Cuentas contables guardadas.');
}

export async function anexoCsv(periodo: string, tipo: Anexo, parqueo?: string) {
  return con('mensual', () => operacion.anexo(periodo, tipo, parqueo), '/mensual');
}

// ---------- cuentas por cobrar ----------

export async function registrarCobro(d: { documentoId: string; fecha: string; monto: number; forma: string; referencia: string }) {
  return con('cobros', () => operacion.registrarCobro(d), '/cobros', (r) => `Pago registrado al ${r.numeroControl} de ${r.cliente}. Saldo: $${r.saldo.toFixed(2)}.`);
}

export async function verCobros(documentoId: string) {
  return con('cobros', async () => (await operacion.cobros(documentoId)).cobros, '/cobros');
}

// ---------- alertas y fugas ----------

export async function atenderAlerta(id: string, comentario: string) {
  return con('alertas', () => operacion.atenderAlerta(id, comentario), '/alertas', () => 'Alerta marcada como atendida.');
}

export async function guardarCasoFuga(d: { clave: string; estado: string; resultado: string | null; comentario: string | null }) {
  return con('fugas', () => operacion.casoFuga(d), '/fugas', () => 'Seguimiento guardado.');
}

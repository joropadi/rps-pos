import 'server-only';
import { consulta, type Filtro } from './periodo';

export interface Parqueo {
  id: string;
  nombre: string;
}

export interface Resumen {
  anterior: { desde: string; hasta: string };
  parqueos: {
    parqueo: Parqueo;
    kpis: {
      total: number;
      documentos: number;
      ticketPromedio: number;
      estadiaPromedioHoras: number;
      diasOperados: number;
      documentosPorDia: number;
      contingencia: number;
      boletosPerdidos: number;
      observadas: number;
      totalAnterior: number;
      variacion: number | null;
    };
    porDia: { fecha: string; documentos: number; total: number }[];
    porTipo: { tipo: string; nombre: string; documentos: number; total: number; porcentaje: number }[];
    porCajero: { cajero: string; documentos: number; total: number }[];
    porFormaPago: { forma: string; nombre: string; documentos: number; total: number; porcentaje: number }[];
  }[];
}

export interface Fugas {
  lecturasEntrada: number;
  casos: {
    parqueo: Parqueo;
    placa: string;
    entrada: string;
    salida: string | null;
    resultado: 'Salió sin pagar' | 'Error de lectura de placa' | 'Pendiente de revisión';
    placaBoleto: string | null;
    clave: string;
    caso: { estado: string; resultado: string | null; comentario: string | null; actualizadoPor: string; actualizadoEn: string } | null;
  }[];
}

export interface Ocupacion {
  parqueos: {
    parqueo: Parqueo;
    capacidad: number;
    dentroAhora: number;
    diasOperados: number;
    entradasPorHora: number[];
    ocupacion: number[][];
    pico: { dia: number; hora: number; vehiculos: number } | null;
  }[];
}

export interface Cierres {
  abiertos: { cajaId: string; parqueo: Parqueo; cajero: string; abiertoEn: string; documentos: number; total: number; reportadoEn: string }[];
  turnos: {
    id: string;
    parqueo: Parqueo;
    fecha: string;
    cajero: string;
    abiertoEn: string;
    cerradoEn: string;
    fondo: number;
    documentos: number;
    totalVentas: number;
    totalEfectivo: number;
    totalTarjeta: number;
    declarado: number;
    diferencia: number;
    contingenciaTraspasada: number;
    autorizadoPor: string | null;
    retiros?: number;
    fondoQueda?: number | null;
    justificacion?: string | null;
    cerradoPor?: string | null;
    revisionEstado?: 'no_requiere' | 'pendiente' | 'aprobado' | 'observado';
    revisadoPor?: string | null;
    comentarioRevision?: string | null;
  }[];
}

export interface Contingencia {
  enColaLocal: { cajaId: string; parqueo: Parqueo; documentos: number; reportadoEn: string }[];
  eventos: { parqueo: Parqueo; cajaId: string; inicio: string; fin: string; documentos: number; pendientes: number; transmitidaEn: string | null; motivo: string }[];
}

export interface Libro {
  filas: { parqueo: Parqueo; fecha: string; del: string | null; al: string | null; documentos: number; gravada: number; iva: number; total: number }[];
}

export class ErrorCentral extends Error {
  constructor(
    mensaje: string,
    readonly status = 0,
  ) {
    super(mensaje);
  }
}

/** Nombre de quien usa el panel, para la bitácora de la central. */
async function quien(): Promise<string> {
  try {
    const { cookies } = await import('next/headers');
    const { COOKIE_SESION, verificarToken } = await import('./sesion');
    return verificarToken((await cookies()).get(COOKIE_SESION)?.value, process.env.SESION_SECRETO)?.nombre ?? 'panel';
  } catch {
    return 'panel';
  }
}

export async function llamar<T>(ruta: string, opciones: { metodo?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'; cuerpo?: unknown; usuario?: string } = {}): Promise<T> {
  const url = process.env.CENTRAL_URL;
  const clave = process.env.CENTRAL_ADMIN_KEY;
  if (!url || !clave) throw new ErrorCentral('Faltan CENTRAL_URL o CENTRAL_ADMIN_KEY en la configuración del panel.');
  let r: Response;
  try {
    r = await fetch(`${url.replace(/\/$/, '')}/api/v1${ruta}`, {
      method: opciones.metodo ?? 'GET',
      headers: {
        'x-admin-key': clave,
        'x-usuario': encodeURIComponent(opciones.usuario ?? (await quien())),
        ...(opciones.cuerpo !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: opciones.cuerpo !== undefined ? JSON.stringify(opciones.cuerpo) : undefined,
      cache: 'no-store',
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new ErrorCentral('No se pudo conectar con la API central.');
  }
  if (!r.ok) {
    const cuerpo = (await r.json().catch(() => null)) as { mensaje?: string; message?: string | string[]; errores?: { campo: string; detalle: string }[] } | null;
    const detalle = cuerpo?.errores?.map((e) => e.detalle).join(' · ');
    const m = cuerpo?.mensaje && cuerpo.mensaje !== 'Datos inválidos' ? cuerpo.mensaje : detalle || (typeof cuerpo?.message === 'string' ? cuerpo.message : null);
    throw new ErrorCentral(m || `La API central respondió ${r.status}.`, r.status);
  }
  return (await r.json()) as T;
}

export interface ParqueoFiltro {
  id: string;
  nombre: string;
  capacidad: number;
  activo: boolean;
}

export type EstadoIndicador = 'cumple' | 'atencion' | 'fuera' | 'referencia' | 'sin_dato';
export interface Indicador {
  id: string;
  nombre: string;
  proceso: string;
  tier: 'P' | 'R';
  unidad: '%' | 's' | 'min' | 'h' | 'USD' | 'n' | 'días';
  meta: string;
  formula: string;
  valor: number | null;
  estado: EstadoIndicador;
  detalle: string;
  desglose?: { etiqueta: string; valor: number }[];
}
export interface LicenciaParqueo {
  parqueo: Parqueo;
  activa: boolean;
  vence: string | null;
  vencida: boolean;
}
export interface Indicadores {
  desde: string;
  hasta: string;
  procesos: Record<string, string>;
  parqueos: (LicenciaParqueo & { indicadores: Indicador[] | null; resumen: Partial<Record<EstadoIndicador, number>> | null })[];
}

export interface DefTendencia {
  id: string;
  nombre: string;
  unidad: Indicador['unidad'];
  meta: string;
  metaValor: number | null;
  tier: 'P' | 'R';
  proceso: string;
}
export interface SerieTendencia {
  series: Record<string, (number | null)[]>;
  actual: Record<string, { valor: number | null; estado: EstadoIndicador }>;
}
export interface TendenciaIndicadores {
  desde: string;
  hasta: string;
  agrupar: 'dia' | 'semana' | 'mes';
  periodos: { clave: string; desde: string; hasta: string; etiqueta: string }[];
  agruparUsuario: 'semana' | 'mes';
  periodosUsuario: { clave: string; desde: string; hasta: string; etiqueta: string }[];
  indicadoresParqueo: DefTendencia[];
  indicadoresUsuario: DefTendencia[];
  procesos: Record<string, string>;
  parqueos: (LicenciaParqueo & {
    parqueoTendencia: SerieTendencia | null;
    capacidad: number | null;
    ventas: VentasPeriodo | null;
    porHora: { diasOperados: number; ventas: number[]; entradas: number[]; ocupacion: number[]; ventasSemana: number[][]; ocupacionSemana: number[][] } | null;
    usuarios: (SerieTendencia & { usuario: string; documentos: number; ventas: VentasPeriodo })[] | null;
  })[];
}
export interface VentasPeriodo {
  series: { total: (number | null)[]; documentos: (number | null)[] };
  actual: { total: number; documentos: number; diasOperados: number };
}

export const reporte = {
  parqueos: () => llamar<{ parqueos: ParqueoFiltro[] }>('/reportes/parqueos'),
  fugas: (f: Filtro) => llamar<Fugas>(`/reportes/fugas?${consulta(f)}`),
  cajeros: (f: Filtro) => llamar<{ cajeros: string[] }>(`/reportes/cajeros?${consulta({ ...f, cajero: '' })}`),
  resumen: (f: Filtro) => llamar<Resumen>(`/reportes/resumen?${consulta(f)}`),
  ocupacion: (f: Filtro) => llamar<Ocupacion>(`/reportes/ocupacion?${consulta(f)}`),
  cierres: (f: Filtro) => llamar<Cierres>(`/reportes/cierres?${consulta(f)}`),
  contingencia: (f: Filtro) => llamar<Contingencia>(`/reportes/contingencia?${consulta(f)}`),
  libro: (f: Filtro) => llamar<Libro>(`/reportes/libro-ventas?${consulta(f)}`),
  /** Módulo adicional Indicadores (solo parqueos con licencia). */
  indicadores: (f: Filtro) => llamar<Indicadores>(`/reportes/indicadores?${consulta({ ...f, cajero: '' })}`),
  tendenciaIndicadores: (f: Filtro, agrupar?: string) =>
    llamar<TendenciaIndicadores>(`/reportes/indicadores/tendencia?${consulta({ ...f, cajero: '' })}${agrupar ? `&agrupar=${agrupar}` : ''}`),
  licenciaIndicadores: () => llamar<{ modulo: string; nombre: string; parqueos: LicenciaParqueo[] }>('/reportes/indicadores/licencia'),
};

/** Ejecuta una consulta y devuelve el error como texto para mostrarlo en la página. */
export async function intentar<T>(fn: () => Promise<T>): Promise<{ datos: T | null; error: string | null }> {
  try {
    return { datos: await fn(), error: null };
  } catch (e) {
    return { datos: null, error: e instanceof ErrorCentral ? e.message : 'Error al cargar el reporte.' };
  }
}

export async function saludCentral(): Promise<{ estado: string; baseDeDatos: string }> {
  try {
    return await llamar('/salud');
  } catch (e) {
    return { estado: e instanceof Error ? e.message : 'sin conexión', baseDeDatos: 'desconocido' };
  }
}

/** Color de cada parqueo por su posición en la lista completa, para que no cambie al filtrar. */
export async function coloresParqueos(): Promise<(id: string) => 's1' | 's2' | 's3' | 's4'> {
  const { colorParqueo } = await import('./formato');
  const ids = (await reporte.parqueos().catch(() => ({ parqueos: [] as ParqueoFiltro[] }))).parqueos.map((p) => p.id);
  return (id) => colorParqueo(Math.max(0, ids.indexOf(id)));
}

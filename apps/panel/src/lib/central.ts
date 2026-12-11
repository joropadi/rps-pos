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
  }[];
}

export interface Ocupacion {
  parqueos: {
    parqueo: Parqueo;
    diasOperados: number;
    entradasPorHora: number[];
    ocupacion: number[][];
    pico: { dia: number; hora: number; vehiculos: number } | null;
  }[];
}

export interface Cierres {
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
    declarado: number;
    diferencia: number;
    contingenciaTraspasada: number;
    autorizadoPor: string | null;
  }[];
}

export interface Contingencia {
  eventos: { parqueo: Parqueo; cajaId: string; inicio: string; fin: string; documentos: number; pendientes: number; transmitidaEn: string | null }[];
}

export interface Libro {
  filas: { parqueo: Parqueo; fecha: string; del: string | null; al: string | null; documentos: number; gravada: number; iva: number; total: number }[];
}

export class ErrorCentral extends Error {}

async function llamar<T>(ruta: string): Promise<T> {
  const url = process.env.CENTRAL_URL;
  const clave = process.env.CENTRAL_ADMIN_KEY;
  if (!url || !clave) throw new ErrorCentral('Faltan CENTRAL_URL o CENTRAL_ADMIN_KEY en la configuración del panel.');
  let r: Response;
  try {
    r = await fetch(`${url.replace(/\/$/, '')}/api/v1${ruta}`, { headers: { 'x-admin-key': clave }, cache: 'no-store', signal: AbortSignal.timeout(15000) });
  } catch {
    throw new ErrorCentral('No se pudo conectar con la API central.');
  }
  if (!r.ok) throw new ErrorCentral(`La API central respondió ${r.status}.`);
  return (await r.json()) as T;
}

export const reporte = {
  cajeros: (f: Filtro) => llamar<{ cajeros: string[] }>(`/reportes/cajeros?${consulta({ ...f, cajero: '' })}`),
  resumen: (f: Filtro) => llamar<Resumen>(`/reportes/resumen?${consulta(f)}`),
  ocupacion: (f: Filtro) => llamar<Ocupacion>(`/reportes/ocupacion?${consulta(f)}`),
  cierres: (f: Filtro) => llamar<Cierres>(`/reportes/cierres?${consulta(f)}`),
  contingencia: (f: Filtro) => llamar<Contingencia>(`/reportes/contingencia?${consulta(f)}`),
  libro: (f: Filtro) => llamar<Libro>(`/reportes/libro-ventas?${consulta(f)}`),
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

import 'server-only';

export interface DiaVentas {
  fecha: string;
  documentos: number;
  total: number;
  gravada: number;
  iva: number;
  observadas: number;
  contingencia: number;
}

export interface ReporteParqueo {
  parqueo: { id: string; nombre: string };
  totales: { documentos: number; total: number; gravada: number; iva: number };
  dias: DiaVentas[];
}

export interface ReporteVentas {
  desde: string;
  hasta: string;
  parqueos: ReporteParqueo[];
}

export class ErrorCentral extends Error {}

async function llamar<T>(ruta: string): Promise<T> {
  const url = process.env.CENTRAL_URL;
  const clave = process.env.CENTRAL_ADMIN_KEY;
  if (!url || !clave) throw new ErrorCentral('Faltan CENTRAL_URL o CENTRAL_ADMIN_KEY en la configuración del panel.');
  let r: Response;
  try {
    r = await fetch(`${url.replace(/\/$/, '')}/api/v1${ruta}`, {
      headers: { 'x-admin-key': clave },
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new ErrorCentral('No se pudo conectar con la API central.');
  }
  if (!r.ok) throw new ErrorCentral(`La API central respondió ${r.status}.`);
  return (await r.json()) as T;
}

export function reporteVentas(desde: string, hasta: string, parqueo?: string): Promise<ReporteVentas> {
  const q = new URLSearchParams({ desde, hasta, ...(parqueo ? { parqueo } : {}) });
  return llamar<ReporteVentas>(`/reportes/ventas-diarias?${q}`);
}

export async function saludCentral(): Promise<{ estado: string; baseDeDatos: string }> {
  try {
    return await llamar('/salud');
  } catch (e) {
    return { estado: e instanceof Error ? e.message : 'sin conexión', baseDeDatos: 'desconocido' };
  }
}

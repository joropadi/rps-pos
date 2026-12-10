import { HORARIO_CRUZ_ROJA, HORARIO_LA_OCTAVA, type HorarioParqueo } from '@rps/tarifas';

export interface Parqueo {
  id: string;
  nombre: string;
  /** Código de establecimiento en Hacienda. PENDIENTE: confirmar los registrados. */
  establecimiento: string;
  puntoVenta: string;
  direccion: string;
  horario: HorarioParqueo;
}

export const PARQUEOS: Record<string, Parqueo> = {
  octava: {
    id: 'octava',
    nombre: 'La Octava',
    establecimiento: 'S002',
    puntoVenta: 'P001',
    direccion: '8a. Calle Poniente No. 225, San Salvador',
    horario: HORARIO_LA_OCTAVA,
  },
  cruzroja: {
    id: 'cruzroja',
    nombre: 'Cruz Roja',
    establecimiento: 'S003',
    puntoVenta: 'P001',
    direccion: 'Bo. San Miguelito, 7a. Av. Norte y 17 C.P., San Salvador',
    horario: HORARIO_CRUZ_ROJA,
  },
};

export interface Caja {
  id: string;
  parqueoId: string;
  clave: string;
}

export interface Config {
  puerto: number;
  databaseUrl: string | undefined;
  cajas: Caja[];
  claveAdmin: string;
  dte: { modo: 'simulado' | 'http'; url?: string; token?: string; timeoutMs: number };
}

/**
 * CAJAS="octava-1:octava:clave;cruzroja-1:cruzroja:clave"
 * En AWS los valores vienen de Secrets Manager como variables de entorno.
 */
export function leerCajas(valor: string | undefined): Caja[] {
  if (!valor) return [];
  return valor
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [id, parqueoId, clave] = s.split(':');
      if (!id || !parqueoId || !clave) throw new Error(`CAJAS mal formado: ${s}`);
      if (!PARQUEOS[parqueoId]) throw new Error(`Parqueo desconocido en CAJAS: ${parqueoId}`);
      return { id, parqueoId, clave };
    });
}

export function leerConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const modo = env.DTE_MODO === 'http' ? 'http' : 'simulado';
  if (modo === 'http' && !env.DTE_URL) throw new Error('DTE_MODO=http requiere DTE_URL');
  if (!env.ADMIN_API_KEY) throw new Error('Falta ADMIN_API_KEY');
  return {
    puerto: Number(env.PORT ?? 3000),
    databaseUrl: env.DATABASE_URL,
    cajas: leerCajas(env.CAJAS),
    claveAdmin: env.ADMIN_API_KEY,
    dte: { modo, url: env.DTE_URL, token: env.DTE_TOKEN, timeoutMs: Number(env.DTE_TIMEOUT_MS ?? 8000) },
  };
}

export const CONFIG = Symbol('CONFIG');

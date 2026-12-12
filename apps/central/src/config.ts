import { leerLicencias, type LicenciaModulo } from './comun/licencias';
import { HORARIO_CRUZ_ROJA, HORARIO_LA_OCTAVA, type HorarioParqueo } from '@rps/tarifas';

export interface Parqueo {
  id: string;
  nombre: string;
  /** Código de establecimiento en Hacienda. PENDIENTE: confirmar los registrados. */
  establecimiento: string;
  puntoVenta: string;
  direccion: string;
  telefono: string;
  horario: HorarioParqueo;
  /** Máximo de vehículos que caben a la vez; la caja no emite boletos por encima sin autorización. */
  capacidad: number;
  activo: boolean;
}

/** Parqueos de arranque; se guardan en la base la primera vez y desde ahí se administran en el panel. */
export const PARQUEOS_INICIALES: Record<string, Parqueo> = {
  octava: {
    id: 'octava',
    nombre: 'La Octava',
    establecimiento: 'S002',
    puntoVenta: 'P001',
    direccion: '8a. Calle Poniente No. 225, San Salvador',
    telefono: '2222-0000',
    horario: HORARIO_LA_OCTAVA,
    capacidad: 150,
    activo: true,
  },
  cruzroja: {
    id: 'cruzroja',
    nombre: 'Cruz Roja',
    establecimiento: 'S003',
    puntoVenta: 'P001',
    direccion: 'Bo. San Miguelito, 7a. Av. Norte y 17 C.P., San Salvador',
    telefono: '2222-0000',
    horario: HORARIO_CRUZ_ROJA,
    capacidad: 60,
    activo: true,
  },
};

/**
 * Registro en memoria de los parqueos, cargado desde la base al arrancar (ver ParqueosRepository)
 * y actualizado cuando el panel crea o modifica un parqueo.
 */
export const PARQUEOS: Record<string, Parqueo> = structuredClone(PARQUEOS_INICIALES);

/** Parqueos activos, en orden de creación. */
export const parqueosActivos = () => Object.values(PARQUEOS).filter((p) => p.activo);

export interface Caja {
  id: string;
  parqueoId: string;
  /** Clave en texto para las cajas definidas en CAJAS; vacía para las creadas en el panel (se guarda solo su hash). */
  clave: string;
}

export interface Config {
  puerto: number;
  databaseUrl: string | undefined;
  cajas: Caja[];
  claveAdmin: string;
  dte: { modo: 'simulado' | 'http'; url?: string; token?: string; timeoutMs: number };
  /** Módulos adicionales (de pago) con licencia por parqueo. */
  modulos: { indicadores: LicenciaModulo[] };
  /** Alertas: cada cuánto se evalúan (0 = solo al consultarlas) y a quién se envían por correo. */
  alertas?: {
    intervaloSeg: number;
    correos: string[];
    smtp?: { host: string; puerto: number; seguro: boolean; usuario?: string; clave?: string; remitente: string };
  };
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
    modulos: { indicadores: leerLicencias(env.MODULO_INDICADORES) },
    alertas: {
      intervaloSeg: Number(env.ALERTAS_INTERVALO_SEG ?? 0),
      correos: (env.ALERTAS_CORREOS ?? '').split(/[;,]/).map((c) => c.trim()).filter(Boolean),
      smtp: env.SMTP_HOST
        ? { host: env.SMTP_HOST, puerto: Number(env.SMTP_PUERTO ?? 587), seguro: env.SMTP_SEGURO === 'true', usuario: env.SMTP_USUARIO, clave: env.SMTP_CLAVE, remitente: env.SMTP_REMITENTE ?? 'alertas@republicparking.com.sv' }
        : undefined,
    },
  };
}

export const CONFIG = Symbol('CONFIG');

/**
 * Licencias de los módulos adicionales (de pago), por parqueo.
 * TDW las administra en Secrets Manager; el cliente no puede activarlas desde el panel.
 *
 *   MODULO_INDICADORES="octava:2027-12-31;cruzroja"
 *
 * Cada parqueo con licencia, con fecha de vencimiento opcional (inclusive). Vacío o ausente: sin licencia.
 */
export interface LicenciaModulo {
  parqueoId: string;
  /** Último día de vigencia (AAAA-MM-DD), o null si no vence. */
  vence: string | null;
}

export const MODULOS_ADICIONALES = {
  indicadores: { nombre: 'Indicadores (KPIs y controles)', variable: 'MODULO_INDICADORES' },
} as const;

export type ModuloAdicional = keyof typeof MODULOS_ADICIONALES;

export function leerLicencias(valor: string | undefined): LicenciaModulo[] {
  if (!valor) return [];
  return valor
    .split(/[;,]/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const [parqueoId, vence] = p.split(':').map((x) => x.trim());
      if (vence && !/^\d{4}-\d{2}-\d{2}$/.test(vence)) throw new Error(`Fecha de vencimiento inválida en la licencia "${p}" (use AAAA-MM-DD)`);
      return { parqueoId: parqueoId!, vence: vence || null };
    });
}

export function estadoLicencia(licencias: LicenciaModulo[], parqueoId: string, hoy: string): { activa: boolean; vence: string | null; vencida: boolean } {
  const l = licencias.find((x) => x.parqueoId === parqueoId);
  if (!l) return { activa: false, vence: null, vencida: false };
  const vencida = l.vence !== null && hoy > l.vence;
  return { activa: !vencida, vence: l.vence, vencida };
}

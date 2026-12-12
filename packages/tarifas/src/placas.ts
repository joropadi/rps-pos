/**
 * Lectura de placas de El Salvador.
 *
 * Clases según el Art. 13 de la Ley de Derechos Fiscales por la Circulación
 * de Vehículos (D.L. 504) y el padrón vehicular del VMT.
 *
 * Las placas nuevas usan series hexadecimales (0-9 y A-F), así que un prefijo
 * de dos letras como "MB" puede confundirse con "M" seguido de un número que
 * empieza con "B". En ese caso la lectura se marca como ambigua.
 */
import type { TipoVehiculo } from './tarifas';

export type ClasePlaca =
  | 'P' | 'A' | 'C' | 'M' | 'AB' | 'MB' | 'R' | 'RE' | 'N' | 'O'
  | 'D' | 'V' | 'PR' | 'MI' | 'CD' | 'CC' | 'CR';

/**
 * Qué debe hacer la caja con la placa:
 * - `ninguna`: el tipo de vehículo se asigna solo.
 * - `elegir_tamano_camion`: el cajero elige camión pequeño o grande.
 * - `asignacion_manual`: alerta; el cajero asigna el tipo (gobierno, diplomáticos, etc.).
 * - `tarifa_por_definir`: RPS no tiene tarifa para esta clase (autobuses, microbuses).
 */
export type AccionPlaca = 'ninguna' | 'elegir_tamano_camion' | 'asignacion_manual' | 'tarifa_por_definir';

export interface DefinicionClase {
  nombre: string;
  tipoSugerido: TipoVehiculo | null;
  accion: AccionPlaca;
}

export const CLASES_PLACA: Record<ClasePlaca, DefinicionClase> = {
  P: { nombre: 'Particular', tipoSugerido: 'liviano', accion: 'ninguna' },
  A: { nombre: 'Alquiler (taxi)', tipoSugerido: 'liviano', accion: 'ninguna' },
  D: { nombre: 'Personas con discapacidad', tipoSugerido: 'liviano', accion: 'ninguna' },
  M: { nombre: 'Motocicleta', tipoSugerido: 'moto', accion: 'ninguna' },
  C: { nombre: 'Camión', tipoSugerido: null, accion: 'elegir_tamano_camion' },
  RE: { nombre: 'Remolque', tipoSugerido: 'camion_grande', accion: 'elegir_tamano_camion' },
  AB: { nombre: 'Autobús', tipoSugerido: null, accion: 'tarifa_por_definir' },
  MB: { nombre: 'Microbús de transporte público', tipoSugerido: null, accion: 'tarifa_por_definir' },
  N: { nombre: 'Nacional (gobierno)', tipoSugerido: null, accion: 'asignacion_manual' },
  O: { nombre: 'Oficial', tipoSugerido: null, accion: 'asignacion_manual' },
  CD: { nombre: 'Cuerpo diplomático', tipoSugerido: null, accion: 'asignacion_manual' },
  CC: { nombre: 'Cuerpo consular', tipoSugerido: null, accion: 'asignacion_manual' },
  MI: { nombre: 'Misión internacional', tipoSugerido: null, accion: 'asignacion_manual' },
  CR: { nombre: 'Cruz Roja Salvadoreña', tipoSugerido: null, accion: 'asignacion_manual' },
  V: { nombre: 'Vendedor (vehículo nuevo que luego llevará placa P)', tipoSugerido: null, accion: 'asignacion_manual' },
  PR: { nombre: 'Provisional', tipoSugerido: null, accion: 'asignacion_manual' },
  R: { nombre: 'Reparador', tipoSugerido: null, accion: 'asignacion_manual' },
};

const DOS_LETRAS: ClasePlaca[] = ['AB', 'MB', 'RE', 'PR', 'MI', 'CD', 'CC', 'CR'];
const UNA_LETRA: ClasePlaca[] = ['P', 'A', 'C', 'M', 'R', 'N', 'O', 'D', 'V'];

export interface LecturaPlaca {
  /** Placa normalizada, sin espacios ni guiones. */
  texto: string;
  clase: ClasePlaca | null;
  numero: string;
  definicion: DefinicionClase | null;
  /** Acción para la caja; una placa desconocida o ambigua pide asignación manual. */
  accion: AccionPlaca;
  /** Hay otra lectura válida con prefijo de una letra y número hexadecimal. */
  ambigua: boolean;
  alternativa?: { clase: ClasePlaca; numero: string };
}

const esSerie = (s: string) => /^[0-9A-F]+$/.test(s) && /\d/.test(s);

export function leerPlaca(entrada: string): LecturaPlaca {
  const limpia = entrada.trim().toUpperCase();
  const texto = limpia.replace(/[\s-]/g, '');
  const separada = /^([A-Z]{1,2})[\s-]+([0-9A-F]+)$/.exec(limpia);

  const resultado = (clase: ClasePlaca | null, numero: string, alternativa?: LecturaPlaca['alternativa']): LecturaPlaca => {
    const definicion = clase ? CLASES_PLACA[clase] : null;
    const ambigua = Boolean(alternativa);
    return {
      texto,
      clase,
      numero,
      definicion,
      accion: !definicion || ambigua ? 'asignacion_manual' : definicion.accion,
      ambigua,
      ...(alternativa ? { alternativa } : {}),
    };
  };

  if (separada) {
    const pref = separada[1] as ClasePlaca;
    const num = separada[2] ?? '';
    return pref in CLASES_PLACA ? resultado(pref, num) : resultado(null, num);
  }

  const dos = texto.slice(0, 2) as ClasePlaca;
  if (DOS_LETRAS.includes(dos) && esSerie(texto.slice(2))) {
    const una = texto.slice(0, 1) as ClasePlaca;
    const resto = texto.slice(1);
    const alternativa = UNA_LETRA.includes(una) && esSerie(resto) ? { clase: una, numero: resto } : undefined;
    return resultado(dos, texto.slice(2), alternativa);
  }

  const una = texto.slice(0, 1) as ClasePlaca;
  if (UNA_LETRA.includes(una) && esSerie(texto.slice(1))) return resultado(una, texto.slice(1));

  return resultado(null, texto);
}

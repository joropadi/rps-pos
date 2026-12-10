import { TIPOS_VEHICULO, type LineaCobro, type TipoVehiculo } from '@rps/tarifas';
import { fechaHoraCorta } from './tiempo';

/** Ancho de la Epson TM-T20 en papel de 80 mm con la fuente A. */
export const ANCHO = 48;

export interface DatosEmisor {
  nombreParqueo: string;
  direccion: string;
}

const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const centrar = (s: string) => ' '.repeat(Math.max(0, Math.floor((ANCHO - s.length) / 2))) + s;
const linea = (izq: string, der: string) => {
  const espacio = ANCHO - izq.length - der.length;
  return espacio >= 1 ? izq + ' '.repeat(espacio) + der : `${izq}\n${der.padStart(ANCHO)}`;
};
const separador = '-'.repeat(ANCHO);

function envolver(texto: string): string[] {
  const salida: string[] = [];
  let actual = '';
  for (const palabra of texto.split(/\s+/)) {
    if ((actual + ' ' + palabra).trim().length > ANCHO) {
      salida.push(actual);
      actual = palabra;
    } else actual = (actual + ' ' + palabra).trim();
  }
  if (actual) salida.push(actual);
  return salida;
}

function encabezado(e: DatosEmisor): string[] {
  return [
    centrar('REPUBLIC PARKING SYSTEM DE'),
    centrar('CENTRO AMERICA, S.A. DE C.V.'),
    centrar('NRC 184150-7  NIT 0614-161107-105-6'),
    ...envolver(`${e.nombreParqueo.toUpperCase()} · ${e.direccion}`).map(centrar),
    separador,
  ];
}

export interface Tiquete {
  /** Texto para pantalla y para impresoras sin ESC/POS. */
  texto: string;
  /** Dato que se imprime como QR, si lleva. */
  qr?: string;
}

export function tiqueteBoleto(
  e: DatosEmisor,
  b: { numero: string; placa: string; tipo: TipoVehiculo; entrada: string; diurna: number; nocturna: number; qr: string; perdidoC: number; nocturnidadC: number },
): Tiquete {
  const lineas = [
    ...encabezado(e),
    centrar(`BOLETO DE PARQUEO ${b.numero}`),
    `PLACA: ${b.placa}`,
    `ENTRADA: ${fechaHoraCorta(b.entrada)}`,
    `TIPO: ${TIPOS_VEHICULO[b.tipo].toUpperCase()}`,
    `HORA O FRACCION: ${money(b.diurna)} DIURNA / ${money(b.nocturna)} NOCTURNA`,
    separador,
    centrar('Presente este boleto en caja'),
    centrar('antes de retirar su vehiculo'),
    ...envolver(
      `Perdida de boleto: ${money(b.perdidoC)} + hora o fraccion. Vehiculo no retirado despues del cierre: ${money(b.nocturnidadC)} de nocturnidad + hora o fraccion.`,
    ),
  ];
  return { texto: lineas.join('\n'), qr: b.qr };
}

export function tiqueteFactura(
  e: DatosEmisor,
  v: {
    numeroControl: string;
    codigoGeneracion: string;
    sello: string | null;
    contingencia: boolean;
    placa: string;
    tipo: TipoVehiculo;
    entrada: string;
    salida: string;
    lineas: LineaCobro[];
    totalC: number;
    gravadaC: number;
    ivaC: number;
    recibidoC: number;
    cajero: string;
    urlConsulta: string;
  },
): Tiquete {
  const lineas = [
    ...encabezado(e),
    centrar('FACTURA ELECTRONICA'),
    'Numero de control:',
    v.numeroControl,
    'Codigo de generacion:',
    v.codigoGeneracion,
    ...(v.contingencia
      ? [separador, centrar('EMITIDO EN CONTINGENCIA'), centrar('Pendiente de transmision a Hacienda'), separador]
      : ['Sello de recepcion:', v.sello ?? '']),
    `Fecha: ${fechaHoraCorta(v.salida)}`,
    separador,
    `PLACA: ${v.placa}  ${TIPOS_VEHICULO[v.tipo].toUpperCase()}`,
    `ENTRADA: ${fechaHoraCorta(v.entrada)}`,
    `SALIDA:  ${fechaHoraCorta(v.salida)}`,
    separador,
    ...v.lineas.map((l) => linea(`${l.cantidad} x ${l.concepto}`, money(Math.round(l.total * 100)))),
    separador,
    linea('TOTAL (IVA incluido)', money(v.totalC)),
    linea('Ventas gravadas', money(v.gravadaC)),
    linea('IVA', money(v.ivaC)),
    linea('Efectivo', money(v.recibidoC)),
    linea('Cambio', money(v.recibidoC - v.totalC)),
    `Cajero: ${v.cajero}`,
    centrar('Consulte su factura electronica'),
  ];
  return { texto: lineas.join('\n'), qr: v.urlConsulta };
}

export interface Corte {
  turnoId: string;
  cajero: string;
  abiertoEn: string;
  cerradoEn: string | null;
  porTipo: { tipo: TipoVehiculo; cantidad: number; totalC: number }[];
  boletosPerdidos: number;
  documentos: number;
  totalC: number;
  gravadaC: number;
  ivaC: number;
  contingenciaPendiente: number;
  fondoC: number;
  esperadoC: number;
  declaradoC: number | null;
  diferenciaC: number | null;
}

export function tiqueteCorte(e: DatosEmisor, c: Corte): Tiquete {
  const lineas = [
    ...encabezado(e),
    centrar('CORTE DE CAJA - FIN DE TURNO'),
    `Cajero: ${c.cajero}`,
    `Apertura: ${fechaHoraCorta(c.abiertoEn)}`,
    `Cierre:   ${c.cerradoEn ? fechaHoraCorta(c.cerradoEn) : '-'}`,
    separador,
    ...c.porTipo.map((t) => linea(`${t.cantidad} x ${TIPOS_VEHICULO[t.tipo]}`, money(t.totalC))),
    linea('Boletos perdidos (incluidos)', String(c.boletosPerdidos)),
    separador,
    linea(`TOTAL VENTAS (${c.documentos})`, money(c.totalC)),
    linea('Ventas gravadas', money(c.gravadaC)),
    linea('IVA', money(c.ivaC)),
    linea('Ventas exentas', '$0.00'),
    linea('Ventas no sujetas', '$0.00'),
    separador,
    linea('Fondo de caja', money(c.fondoC)),
    linea('Efectivo esperado', money(c.esperadoC)),
    linea('Efectivo declarado', c.declaradoC === null ? '-' : money(c.declaradoC)),
    linea('Diferencia', c.diferenciaC === null ? '-' : money(c.diferenciaC)),
    ...(c.contingenciaPendiente ? [linea('DTE en cola traspasados', String(c.contingenciaPendiente))] : []),
  ];
  return { texto: lineas.join('\n') };
}

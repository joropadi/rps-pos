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

/** Billetes y monedas de dólar para el arqueo del cierre. */
export const DENOMINACIONES: { clave: string; nombre: string; centavos: number }[] = [
  { clave: 'b100', nombre: 'Billete $100', centavos: 10000 },
  { clave: 'b50', nombre: 'Billete $50', centavos: 5000 },
  { clave: 'b20', nombre: 'Billete $20', centavos: 2000 },
  { clave: 'b10', nombre: 'Billete $10', centavos: 1000 },
  { clave: 'b5', nombre: 'Billete $5', centavos: 500 },
  { clave: 'b1', nombre: 'Billete $1', centavos: 100 },
  { clave: 'm1', nombre: 'Moneda $1', centavos: 100 },
  { clave: 'm25', nombre: 'Moneda $0.25', centavos: 25 },
  { clave: 'm10', nombre: 'Moneda $0.10', centavos: 10 },
  { clave: 'm5', nombre: 'Moneda $0.05', centavos: 5 },
  { clave: 'm1c', nombre: 'Moneda $0.01', centavos: 1 },
];

const REIMPRESION = [separador, centrar('*** REIMPRESION ***'), separador];

export interface Tiquete {
  /** Texto para pantalla y para impresoras sin ESC/POS. */
  texto: string;
  /** Dato que se imprime como QR, si lleva. */
  qr?: string;
}

export function tiqueteBoleto(
  e: DatosEmisor,
  b: { numero: string; placa: string; tipo: TipoVehiculo; entrada: string; diurna: number; nocturna: number; qr: string; perdidoC: number; nocturnidadC: number; reimpresion?: boolean },
): Tiquete {
  const lineas = [
    ...encabezado(e),
    ...(b.reimpresion ? REIMPRESION : []),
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
    formaPago?: 'efectivo' | 'tarjeta_credito' | 'tarjeta_debito' | 'mixto';
    tarjeta?: { marca: string; ultimos4: string; autorizacion: string } | null;
    montoTarjetaC?: number;
    tipoDte?: '01' | '03';
    cliente?: { nombre: string; nit: string; nrc: string } | null;
    descuento?: { nombre: string; monto: number } | null;
    subtotalC?: number;
    reimpresion?: boolean;
    cajero: string;
    urlConsulta: string;
  },
): Tiquete {
  const tarjetaC = v.montoTarjetaC ?? (v.formaPago && v.formaPago !== 'efectivo' ? v.totalC : 0);
  const efectivoC = v.totalC - tarjetaC;
  const pago = [
    ...(tarjetaC && v.tarjeta
      ? [
          linea(v.formaPago === 'tarjeta_debito' ? 'Tarjeta de debito' : 'Tarjeta de credito', money(tarjetaC)),
          `${v.tarjeta.marca} ****${v.tarjeta.ultimos4}  Aut. ${v.tarjeta.autorizacion}`,
        ]
      : []),
    ...(efectivoC > 0 ? [linea('Efectivo', money(v.recibidoC)), linea('Cambio', money(Math.max(0, v.recibidoC - efectivoC)))] : []),
  ];
  const ccf = v.tipoDte === '03';
  const lineas = [
    ...encabezado(e),
    ...(v.reimpresion ? REIMPRESION : []),
    centrar(ccf ? 'COMPROBANTE DE CREDITO FISCAL' : 'FACTURA ELECTRONICA'),
    'Numero de control:',
    v.numeroControl,
    'Codigo de generacion:',
    v.codigoGeneracion,
    ...(v.contingencia
      ? [separador, centrar('EMITIDO EN CONTINGENCIA'), centrar('Pendiente de transmision a Hacienda'), separador]
      : ['Sello de recepcion:', v.sello ?? '']),
    `Fecha: ${fechaHoraCorta(v.salida)}`,
    separador,
    ...(ccf && v.cliente ? [`CLIENTE: ${v.cliente.nombre}`, `NIT ${v.cliente.nit}  NRC ${v.cliente.nrc}`, separador] : []),
    `PLACA: ${v.placa}  ${TIPOS_VEHICULO[v.tipo].toUpperCase()}`,
    `ENTRADA: ${fechaHoraCorta(v.entrada)}`,
    `SALIDA:  ${fechaHoraCorta(v.salida)}`,
    separador,
    ...v.lineas.map((l) => linea(`${l.cantidad} x ${l.concepto}`, (l.total < 0 ? '-' : '') + money(Math.round(Math.abs(l.total) * 100)))),
    separador,
    ...(v.descuento && v.subtotalC ? [linea('Subtotal', money(v.subtotalC)), linea(`Descuento ${v.descuento.nombre}`.slice(0, 34), '-' + money(Math.round(v.descuento.monto * 100)))] : []),
    linea('TOTAL (IVA incluido)', money(v.totalC)),
    linea('Ventas gravadas', money(v.gravadaC)),
    linea('IVA', money(v.ivaC)),
    ...pago,
    `Cajero: ${v.cajero}`,
    centrar('Consulte su factura electronica'),
  ];
  return { texto: lineas.join('\n'), qr: v.urlConsulta };
}

/** Cobro en cero (abonado o cortesía total): comprobante interno sin DTE. */
export function tiqueteComprobante(
  e: DatosEmisor,
  v: { boleto: string; placa: string; tipo: TipoVehiculo; entrada: string; salida: string; subtotalC: number; descuento: { tipo: string; nombre: string; motivo?: string } | null; cajero: string; reimpresion?: boolean },
): Tiquete {
  const lineas = [
    ...encabezado(e),
    ...(v.reimpresion ? REIMPRESION : []),
    centrar('COMPROBANTE DE SALIDA'),
    centrar('Sin valor fiscal - no se emite DTE'),
    separador,
    `BOLETO: ${v.boleto}`,
    `PLACA: ${v.placa}  ${TIPOS_VEHICULO[v.tipo].toUpperCase()}`,
    `ENTRADA: ${fechaHoraCorta(v.entrada)}`,
    `SALIDA:  ${fechaHoraCorta(v.salida)}`,
    separador,
    linea('Tarifa', money(v.subtotalC)),
    linea(v.descuento?.tipo === 'abonado' ? `Abonado ${v.descuento.nombre}`.slice(0, 38) : (v.descuento?.nombre ?? 'Descuento'), '-' + money(v.subtotalC)),
    linea('TOTAL', '$0.00'),
    ...(v.descuento?.motivo ? envolver(`Motivo: ${v.descuento.motivo}`) : []),
    `Cajero: ${v.cajero}`,
  ];
  return { texto: lineas.join('\n') };
}

/** Comprobante de retiro, ingreso, egreso o devolución de efectivo, con espacio para firmas. */
export function tiqueteMovimiento(
  e: DatosEmisor,
  m: { nombre: string; montoC: number; concepto: string; usuario: string; autorizadoPor: string | null; momento: string; cajero: string },
): Tiquete {
  const lineas = [
    ...encabezado(e),
    centrar(m.nombre.toUpperCase()),
    `Fecha: ${fechaHoraCorta(m.momento)}`,
    `Cajero: ${m.cajero}`,
    separador,
    linea('MONTO', money(m.montoC)),
    ...envolver(`Concepto: ${m.concepto}`),
    ...(m.autorizadoPor ? [`Autorizo: ${m.autorizadoPor}`] : []),
    '',
    '',
    linea('________________', '________________'),
    linea('Entrega', 'Recibe'),
  ];
  return { texto: lineas.join('\n') };
}

export function tiqueteAnulacion(
  e: DatosEmisor,
  v: { numeroControl: string; boleto: string; placa: string; totalC: number; motivo: string; autorizadoPor: string; devolucionC: number; momento: string; dteEstado: string; montoTarjetaC: number },
): Tiquete {
  const lineas = [
    ...encabezado(e),
    centrar('ANULACION DE DOCUMENTO'),
    `Fecha: ${fechaHoraCorta(v.momento)}`,
    ...(v.dteEstado === 'sin_dte' ? ['Comprobante sin DTE'] : ['DTE invalidado ante Hacienda:', v.numeroControl]),
    `Boleto ${v.boleto} · placa ${v.placa}`,
    linea('Monto anulado', money(v.totalC)),
    ...envolver(`Motivo: ${v.motivo}`),
    `Autorizo: ${v.autorizadoPor}`,
    separador,
    linea('Devuelto en efectivo', money(v.devolucionC)),
    ...(v.montoTarjetaC ? envolver(`Parte con tarjeta (${money(v.montoTarjetaC)}): anule o revierta el voucher en el terminal del banco.`) : []),
    '',
    linea('________________', '________________'),
    linea('Cajero', 'Cliente'),
  ];
  return { texto: lineas.join('\n') };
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
  porFormaPago?: { forma: 'efectivo' | 'tarjeta_credito' | 'tarjeta_debito' | 'mixto'; cantidad: number; totalC: number }[];
  efectivoC?: number;
  tarjetaC?: number;
  creditoFiscal?: number;
  anuladas?: { cantidad: number; totalC: number };
  descuentos?: { cantidad: number; totalC: number };
  ingresosC?: number;
  egresosC?: number;
  retirosC?: number;
  devolucionesC?: number;
  movimientos?: { tipo: string; nombre: string; montoC: number; concepto: string; momento: string }[];
  esperadoC: number;
  declaradoC: number | null;
  diferenciaC: number | null;
  fondoQuedaC?: number | null;
  arqueo?: Record<string, number> | null;
  justificacion?: string | null;
  cerradoPor?: string | null;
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
    ...(c.porFormaPago ?? []).map((f) => linea(`${f.cantidad} x ${{ efectivo: 'Efectivo', tarjeta_credito: 'Tarjeta credito', tarjeta_debito: 'Tarjeta debito', mixto: 'Efectivo y tarjeta' }[f.forma]}`, money(f.totalC))),
    ...(c.tarjetaC ? [linea('Total cobrado con tarjeta', money(c.tarjetaC)), centrar('Concilie tarjetas con el cierre de lote del terminal')] : []),
    ...(c.creditoFiscal ? [linea('Creditos fiscales emitidos', String(c.creditoFiscal))] : []),
    ...(c.descuentos?.cantidad ? [linea(`Descuentos y cortesias (${c.descuentos.cantidad})`, money(c.descuentos.totalC))] : []),
    ...(c.anuladas?.cantidad ? [linea(`Ventas anuladas (${c.anuladas.cantidad})`, money(c.anuladas.totalC))] : []),
    separador,
    linea('Fondo de caja', money(c.fondoC)),
    linea('+ Efectivo de ventas', money(c.efectivoC ?? 0)),
    ...((() => {
      const anuladasC = c.esperadoC - c.fondoC - (c.efectivoC ?? 0) - (c.ingresosC ?? 0) + (c.egresosC ?? 0) + (c.retirosC ?? 0) + (c.devolucionesC ?? 0);
      return anuladasC ? [linea('+ Efectivo de ventas anuladas', money(anuladasC))] : [];
    })()),
    ...(c.ingresosC ? [linea('+ Ingresos', money(c.ingresosC))] : []),
    ...(c.egresosC ? [linea('- Egresos', money(c.egresosC))] : []),
    ...(c.retirosC ? [linea('- Retiros parciales', money(c.retirosC))] : []),
    ...(c.devolucionesC ? [linea('- Devoluciones', money(c.devolucionesC))] : []),
    linea('Efectivo esperado', money(c.esperadoC)),
    linea('Efectivo declarado', c.declaradoC === null ? '-' : money(c.declaradoC)),
    linea('Diferencia', c.diferenciaC === null ? '-' : money(c.diferenciaC)),
    ...(c.justificacion && c.diferenciaC ? envolver(`Justificacion: ${c.justificacion}`) : []),
    ...(c.arqueo
      ? [separador, centrar('ARQUEO'), ...DENOMINACIONES.filter((d) => c.arqueo![d.clave]).map((d) => linea(`${c.arqueo![d.clave]} x ${d.nombre}`, money(d.centavos * c.arqueo![d.clave]!)))]
      : []),
    ...(c.fondoQuedaC !== null && c.fondoQuedaC !== undefined && c.declaradoC !== null
      ? [separador, linea('Fondo para el siguiente turno', money(c.fondoQuedaC)), linea('Efectivo a depositar', money(c.declaradoC - c.fondoQuedaC))]
      : []),
    ...(c.contingenciaPendiente ? [linea('DTE en cola traspasados', String(c.contingenciaPendiente))] : []),
    ...(c.cerradoPor ? [separador, ...envolver(`Cierre forzado desde el panel por ${c.cerradoPor}`)] : []),
    '',
    linea('________________', '________________'),
    linea('Cajero', 'Supervisor'),
  ];
  return { texto: lineas.join('\n') };
}

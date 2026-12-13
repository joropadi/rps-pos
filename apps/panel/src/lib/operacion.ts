import 'server-only';
import { llamar, type Parqueo } from './central';

const q = (o: Record<string, string | undefined>) => new URLSearchParams(Object.entries(o).filter((e): e is [string, string] => Boolean(e[1])));

export type TipoConvenio = 'horas_gratis' | 'monto_fijo' | 'porcentaje' | 'tarifa_plana';
export const TIPOS_CONVENIO: Record<TipoConvenio, string> = {
  horas_gratis: 'Horas gratis',
  monto_fijo: 'Descuento fijo ($)',
  porcentaje: 'Descuento (%)',
  tarifa_plana: 'Tarifa plana ($)',
};

export interface Convenio {
  id: string;
  nombre: string;
  tipo: TipoConvenio;
  valor: number;
  parqueos: string[] | null;
  activo: boolean;
  /** Vigencia AAAA-MM-DD; null sin límite. */
  desde?: string | null;
  hasta?: string | null;
}

export interface EventoTarifa {
  id: string;
  nombre: string;
  parqueos: string[] | null;
  desde: string;
  hasta: string;
  montoPorTipo: Record<'moto' | 'liviano' | 'camion_pequeno' | 'camion_grande', number>;
  activo: boolean;
  creadoPor?: string;
}

export interface Abono {
  id: string;
  clienteId: string;
  cliente?: string;
  placas: string[];
  parqueos: string[] | null;
  espacios: number;
  precio: number;
  tipoDocumento: 'CCF' | 'FCF';
  descripcion: string;
  desde: string;
  hasta: string;
  activo: boolean;
  facturado?: string | null;
}

export interface TurnoDia {
  id: string;
  cajaId: string;
  cajero: string;
  abiertoEn: string;
  cerradoEn: string;
  documentos: number;
  totalVentas: number;
  efectivo: number;
  tarjeta: number;
  fondo: number;
  retiros: number;
  ingresos: number;
  egresos: number;
  devoluciones: number;
  declarado: number;
  diferencia: number;
  fondoQueda: number | null;
  justificacion: string | null;
  cerradoPor: string | null;
  autorizadoPor: string | null;
  contingenciaTraspasada: number;
  revisionEstado: 'no_requiere' | 'pendiente' | 'aprobado' | 'observado';
  revisadoPor: string | null;
  comentarioRevision: string | null;
}

export interface Jornada {
  parqueo: Parqueo;
  fecha: string;
  ventas: {
    documentos: number;
    total: number;
    gravada: number;
    iva: number;
    efectivo: number;
    tarjeta: number;
    creditosFiscales: number;
    sinDte: number;
    anuladas: { documentos: number; total: number };
    descuentos: { documentos: number; total: number };
    observadas: number;
  };
  turnos: TurnoDia[];
  abiertos: { cajaId: string; cajero: string; abiertoEn: string; reportadoEn: string }[];
  contingencia: { enCola: number; sinTransmitir: number };
  efectivo: { declarado: number; diferencias: number; retiros: number; fondoQueda: number; aDepositar: number; depositado: number; diferenciaDeposito: number };
  tarjetas: { vendido: number; lotes: number; diferencia: number };
  depositos: { id: string; banco: string; cuenta: string; boleta: string; monto: number; fechaDeposito: string; registradoPor: string }[];
  lotes: { id: string; terminal: string; lote: string; monto: number; registradoPor: string }[];
  revision: { pendientes: number; observados: number };
  bloqueos: string[];
  cierre: { estado: 'aprobado' | 'reabierto'; comentario: string | null; aprobadoPor: string; aprobadoEn: string; reabiertoPor: string | null; reabiertoEn: string | null; motivoReapertura: string | null } | null;
  periodoCerrado: boolean;
  puedeAprobar: boolean;
}

export interface FilaContribuyente {
  parqueo: Parqueo;
  fecha: string;
  origen: 'caja' | 'oficina';
  tipo: 'CCF' | 'NC';
  numeroControl: string;
  codigoGeneracion: string;
  cliente: string;
  nit: string;
  nrc: string;
  gravada: number;
  iva: number;
  total: number;
  documentoRelacionado: string | null;
}

interface Suma {
  documentos: number;
  gravada: number;
  iva: number;
  total: number;
}

export interface F07 {
  parqueo: Parqueo;
  periodo: string;
  consumidorFinal: Suma;
  contribuyentes: Suma;
  notasCredito: Suma;
  debitoFiscal: number;
  ventasGravadasNetas: number;
  sujetosExcluidos: { documentos: number; total: number };
  aviso: string;
}

export interface Periodo {
  periodo: string;
  estado: 'cerrado' | 'abierto';
  cerradoPor: string | null;
  cerradoEn: string | null;
  reabiertoPor: string | null;
  reabiertoEn: string | null;
  motivoReapertura: string | null;
}

export interface LineaPartida {
  concepto: string;
  cuenta: string;
  nombre: string;
  debe: number;
  haber: number;
  detalle: string;
}

export interface Partida {
  parqueo: Parqueo;
  periodo: string;
  lineas: LineaPartida[];
  debe: number;
  haber: number;
}

export interface CuentaPorCobrar {
  documentoId: string;
  parqueoId: string;
  tipo: string;
  numeroControl: string;
  clienteId: string;
  cliente: string;
  emitidoEn: string;
  total: number;
  notasCredito: number;
  cobrado: number;
  saldo: number;
  dias: number;
  tramo: '0-30' | '31-60' | '61-90' | '>90';
}

export interface EventoCaja {
  tipo: string;
  momento: string;
  usuario: string;
  autorizadoPor: string | null;
  monto: number | null;
  detalle: Record<string, unknown>;
}

interface Agrupado {
  cantidad: number;
  monto: number;
}

export interface Control {
  parqueo: Parqueo;
  periodo: string;
  diferenciasPorCajero: { cajero: string; turnos: number; conDiferencia: number; faltantes: number; sobrantes: number; neto: number }[];
  cortesias: Agrupado & { detalle: EventoCaja[] };
  convenios: Agrupado;
  anulaciones: Agrupado & { detalle: EventoCaja[] };
  boletosPerdidos: number;
  boletosAnulados: Agrupado & { detalle: EventoCaja[] };
  depuraciones: Agrupado & { detalle: EventoCaja[] };
  correcciones: Agrupado;
  retiros: Agrupado;
  egresos: Agrupado;
  reimpresiones: Agrupado;
  sobrecupos: Agrupado;
  fondosDiferentes: Agrupado;
  cierresForzados: number;
  autorizaciones: { nombre: string; cantidad: number }[];
}

export interface Alerta {
  id: string;
  tipo: string;
  nivel: 'critica' | 'advertencia' | 'info';
  parqueoId: string | null;
  parqueo: string | null;
  mensaje: string;
  creadaEn: string;
  actualizadaEn: string;
  resueltaEn: string | null;
  atendidaPor: string | null;
  atendidaEn: string | null;
  comentario: string | null;
  notificada: string | null;
}

export type Anexo = 'consumidor-final' | 'contribuyentes' | 'sujetos-excluidos';

export const operacion = {
  convenios: () => llamar<{ convenios: Convenio[] }>('/admin/convenios'),
  guardarConvenio: (d: Omit<Convenio, 'id'>, id?: string) => llamar<Convenio>(id ? `/admin/convenios/${id}` : '/admin/convenios', { metodo: id ? 'PATCH' : 'POST', cuerpo: d }),
  eventos: () => llamar<{ eventos: EventoTarifa[] }>('/admin/eventos'),
  guardarEvento: (d: Omit<EventoTarifa, 'id' | 'creadoPor'>, id?: string) => llamar<EventoTarifa>(id ? `/admin/eventos/${id}` : '/admin/eventos', { metodo: id ? 'PATCH' : 'POST', cuerpo: d }),
  abonos: () => llamar<{ abonos: Abono[] }>('/oficina/abonos'),
  guardarAbono: (d: Omit<Abono, 'id' | 'cliente' | 'facturado'>, id?: string) => llamar<Abono>(id ? `/oficina/abonos/${id}` : '/oficina/abonos', { metodo: id ? 'PATCH' : 'POST', cuerpo: d }),
  cerrarTurnoRemoto: (cajaId: string) => llamar<{ ok: true }>(`/admin/cajas/${encodeURIComponent(cajaId)}/cerrar-turno`, { metodo: 'POST' }),

  jornada: (fecha: string, parqueo?: string) => llamar<{ fecha: string; parqueos: Jornada[] }>(`/cierre-diario?${q({ fecha, parqueo })}`),
  estadoCierres: (desde: string, hasta: string) => llamar<{ parqueos: { id: string; nombre: string; aprobados: string[]; pendientes: string[] }[] }>(`/cierre-diario/estado?${q({ desde, hasta })}`),
  deposito: (d: { parqueoId: string; fecha: string; banco: string; cuenta: string; boleta: string; monto: number; fechaDeposito: string }) => llamar('/cierre-diario/depositos', { metodo: 'POST', cuerpo: d }),
  lote: (d: { parqueoId: string; fecha: string; terminal: string; lote: string; monto: number }) => llamar('/cierre-diario/lotes', { metodo: 'POST', cuerpo: d }),
  eliminar: (tipo: 'depositos' | 'lotes', id: string) => llamar(`/cierre-diario/${tipo}/${id}`, { metodo: 'DELETE' }),
  aprobar: (d: { parqueoId: string; fecha: string; comentario?: string }) => llamar<Jornada>('/cierre-diario/aprobar', { metodo: 'POST', cuerpo: d }),
  reabrir: (d: { parqueoId: string; fecha: string; motivo: string }) => llamar<Jornada>('/cierre-diario/reabrir', { metodo: 'POST', cuerpo: d }),
  revisarTurno: (id: string, d: { estado: 'aprobado' | 'observado'; comentario?: string }) => llamar(`/cierre-diario/turnos/${id}/revision`, { metodo: 'POST', cuerpo: d }),

  libroContribuyentes: (periodo: string, parqueo?: string) => llamar<{ filas: FilaContribuyente[] }>(`/mensual/libro-contribuyentes?${q({ periodo, parqueo })}`),
  f07: (periodo: string, parqueo?: string) => llamar<{ parqueos: F07[] }>(`/mensual/f07?${q({ periodo, parqueo })}`),
  anexo: (periodo: string, tipo: Anexo, parqueo?: string) => llamar<{ csv: string; aviso: string }>(`/mensual/anexo?${q({ periodo, tipo, parqueo })}`),
  periodos: (periodo?: string) => llamar<{ periodos: Periodo[]; pendientes: string[] }>(`/mensual/periodos?${q({ periodo })}`),
  cerrarPeriodo: (periodo: string, d: { forzar?: boolean; motivo?: string }) => llamar(`/mensual/periodos/${periodo}/cerrar`, { metodo: 'POST', cuerpo: d }),
  reabrirPeriodo: (periodo: string, motivo: string) => llamar(`/mensual/periodos/${periodo}/reabrir`, { metodo: 'POST', cuerpo: { motivo } }),
  abonosMes: (periodo: string) => llamar<{ abonos: Abono[] }>(`/mensual/abonos?${q({ periodo })}`),
  facturarAbonos: (periodo: string, abonos: string[] | null) => llamar<{ emitidos: { numeroControl: string; cliente: { nombre: string }; total: number }[]; omitidos: { abonoId: string; motivo: string }[] }>('/mensual/abonos/facturar', { metodo: 'POST', cuerpo: { periodo, abonos } }),
  cxc: (corte?: string, parqueo?: string) =>
    llamar<{ corte: string; parqueos: { parqueo: Parqueo; total: number; tramos: { tramo: string; saldo: number }[]; documentos: CuentaPorCobrar[] }[] }>(`/mensual/cxc?${q({ corte, parqueo })}`),
  cobros: (documentoId: string) => llamar<{ cobros: { id: string; fecha: string; monto: number; forma: string; referencia: string; registradoPor: string }[] }>(`/mensual/cxc/${documentoId}/cobros`),
  registrarCobro: (d: { documentoId: string; fecha: string; monto: number; forma: string; referencia: string }) => llamar<{ saldo: number; numeroControl: string; cliente: string }>('/mensual/cobros', { metodo: 'POST', cuerpo: d }),
  cuentas: () => llamar<{ cuentas: Record<string, { cuenta: string; nombre: string }> }>('/mensual/cuentas'),
  guardarCuentas: (c: Record<string, { cuenta: string; nombre: string }>) => llamar('/mensual/cuentas', { metodo: 'PUT', cuerpo: c }),
  partida: (periodo: string, parqueo?: string) => llamar<{ partidas: Partida[]; aviso: string }>(`/mensual/partida?${q({ periodo, parqueo })}`),
  control: (periodo: string, parqueo?: string) => llamar<{ parqueos: Control[] }>(`/mensual/control?${q({ periodo, parqueo })}`),

  alertas: (dias = 7) => llamar<{ alertas: Alerta[]; umbrales: Record<string, number>; notificacion: { correo: boolean; destinatarios: number; whatsapp: string } }>(`/alertas?dias=${dias}`),
  atenderAlerta: (id: string, comentario: string) => llamar(`/alertas/${id}/atender`, { metodo: 'POST', cuerpo: { comentario } }),
  casoFuga: (d: { clave: string; estado: string; resultado: string | null; comentario: string | null }) => llamar('/fugas/caso', { metodo: 'POST', cuerpo: d }),
};

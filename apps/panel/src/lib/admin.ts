import 'server-only';
import type { HorarioParqueo, TablaTarifas } from '@rps/tarifas';
import { llamar } from './central';

export type Rol = 'Administrador' | 'Supervisor' | 'Cajero' | 'Facturación oficina' | 'Consulta';
export const ROLES: Rol[] = ['Cajero', 'Supervisor', 'Facturación oficina', 'Consulta', 'Administrador'];

export interface Usuario {
  usuario: string;
  nombre: string;
  rol: Rol;
  /** Parqueos donde puede trabajar; null es todos. */
  parqueos: string[] | null;
  activo: boolean;
  creadoEn: string;
  /** Debe cambiar la contraseña en su próximo ingreso. */
  debeCambiar?: boolean;
  /** Bloqueado por intentos fallidos hasta esta hora. */
  bloqueadoHasta?: string | null;
}

export interface VersionTarifa {
  id: number;
  /** Parqueo al que aplica; null es para todos. */
  parqueoId: string | null;
  desde: string;
  tabla: TablaTarifas;
  creadoPor: string;
  creadoEn: string;
}

export interface EstadoCaja {
  cajaId: string;
  momento: string;
  datos: { turno: { cajero: string; abiertoEn: string; documentos: number; total: number } | null; colaContingencia: number; vehiculosDentro: number };
}

export interface ParqueoAdmin {
  id: string;
  nombre: string;
  establecimiento: string;
  puntoVenta: string;
  direccion: string;
  telefono: string;
  horario: HorarioParqueo;
  capacidad: number;
  activo: boolean;
  vehiculosDentro: number;
  cajas: { id: string; parqueoId: string; activa: boolean; origen: 'configuracion' | 'panel'; creadoEn: string | null; estado: EstadoCaja | null }[];
}

export interface EntradaBitacora {
  id: string;
  momento: string;
  origen: string;
  parqueoId: string | null;
  usuario: string;
  accion: string;
}

export type TipoCliente = 'Jurídico' | 'Persona natural' | 'Gobierno' | 'Sujeto excluido';
export const TIPOS_CLIENTE: TipoCliente[] = ['Jurídico', 'Persona natural', 'Gobierno', 'Sujeto excluido'];

export interface Cliente {
  id: string;
  nombre: string;
  tipo: TipoCliente;
  nit: string;
  nrc: string;
  correo: string;
  direccion: string;
  abonado: boolean;
  activo: boolean;
}

export type TipoDocumento = 'CCF' | 'FCF' | 'NC' | 'FSE';
export const TIPOS_DOCUMENTO: Record<TipoDocumento, string> = {
  CCF: 'Comprobante de crédito fiscal',
  FCF: 'Factura consumidor final',
  NC: 'Nota de crédito',
  FSE: 'Factura de sujeto excluido',
};

export interface Documento {
  id: string;
  tipo: TipoDocumento;
  parqueoId: string;
  clienteId: string;
  cliente: { nombre: string; nit: string; nrc: string };
  descripcion: string;
  cantidad: number;
  precioUnitario: number;
  subtotal: number;
  iva: number;
  total: number;
  documentoRelacionado: string | null;
  numeroControl: string;
  codigoGeneracion: string;
  sello: string | null;
  estado: 'sellado' | 'contingencia';
  emitidoPor: string;
  emitidoEn: string;
  transmitidoEn: string | null;
}

const q = (o: Record<string, string | undefined>) => new URLSearchParams(Object.entries(o).filter((e): e is [string, string] => Boolean(e[1])));

export const admin = {
  usuarios: () => llamar<{ usuarios: Usuario[] }>('/admin/usuarios'),
  crearUsuario: (d: { nombre: string; usuario?: string; rol: Rol; parqueos: string[] | null; clave: string }) => llamar<Usuario>('/admin/usuarios', { metodo: 'POST', cuerpo: d }),
  cambiarUsuario: (usuario: string, d: Partial<Pick<Usuario, 'nombre' | 'rol' | 'parqueos' | 'activo'>> & { clave?: string; desbloquear?: boolean }) =>
    llamar<Usuario>(`/admin/usuarios/${encodeURIComponent(usuario)}`, { metodo: 'PATCH', cuerpo: d }),
  tarifas: (parqueo?: string) =>
    llamar<{
      parqueoId: string;
      vigente: TablaTarifas;
      versiones: VersionTarifa[];
      porParqueo: { parqueoId: string; nombre: string; activo: boolean; vigente: TablaTarifas; desde: string; propia: boolean }[];
    }>(`/admin/tarifas${parqueo ? `?parqueo=${encodeURIComponent(parqueo)}` : ''}`),
  guardarTarifas: (d: { porTipo: TablaTarifas['porTipo']; boletoPerdido: number; nocturnidad: number; minutosGracia: number; desde?: string; parqueoId: string | null }) =>
    llamar<VersionTarifa>('/admin/tarifas', { metodo: 'POST', cuerpo: d }),
  parqueos: () => llamar<{ parqueos: ParqueoAdmin[] }>('/admin/parqueos'),
  camaras: () => llamar<{ camaras: Camara[]; cajas: { id: string; parqueoId: string }[] }>('/admin/camaras'),
  crearCamara: (d: CamaraDatos) => llamar<Camara>('/admin/camaras', { metodo: 'POST', cuerpo: d }),
  cambiarCamara: (id: string, d: Partial<CamaraDatos>) => llamar<Camara>(`/admin/camaras/${encodeURIComponent(id)}`, { metodo: 'PATCH', cuerpo: d }),
  crearParqueo: (d: Omit<ParqueoAdmin, 'vehiculosDentro' | 'cajas' | 'id'> & { id?: string }) => llamar<ParqueoAdmin>('/admin/parqueos', { metodo: 'POST', cuerpo: d }),
  cambiarParqueo: (id: string, d: Partial<Omit<ParqueoAdmin, 'vehiculosDentro' | 'cajas' | 'id'>>) => llamar<ParqueoAdmin>(`/admin/parqueos/${encodeURIComponent(id)}`, { metodo: 'PATCH', cuerpo: d }),
  crearCaja: (parqueoId: string) => llamar<{ id: string; clave: string }>(`/admin/parqueos/${encodeURIComponent(parqueoId)}/cajas`, { metodo: 'POST' }),
  activarCaja: (id: string, activa: boolean) => llamar<{ ok: true }>(`/admin/cajas/${encodeURIComponent(id)}`, { metodo: 'PATCH', cuerpo: { activa } }),
  bitacora: (f: { desde: string; hasta: string; parqueo?: string; usuario?: string }) => llamar<{ entradas: EntradaBitacora[] }>(`/admin/bitacora?${q(f)}`),
};

export const oficina = {
  clientes: () => llamar<{ clientes: Cliente[] }>('/oficina/clientes'),
  crearCliente: (d: Omit<Cliente, 'id'>) => llamar<Cliente>('/oficina/clientes', { metodo: 'POST', cuerpo: d }),
  cambiarCliente: (id: string, d: Partial<Omit<Cliente, 'id'>>) => llamar<Cliente>(`/oficina/clientes/${encodeURIComponent(id)}`, { metodo: 'PATCH', cuerpo: d }),
  creditosFiscales: (clienteId: string) => llamar<{ documentos: Documento[] }>(`/oficina/clientes/${encodeURIComponent(clienteId)}/creditos-fiscales`),
  documentos: (f: { desde: string; hasta: string; parqueo?: string; tipo?: string; clienteId?: string }) => llamar<{ documentos: Documento[] }>(`/oficina/documentos?${q(f)}`),
  emitir: (d: { tipo: TipoDocumento; parqueoId: string; clienteId: string; descripcion: string; cantidad: number; precioUnitario: number; documentoRelacionado?: string }) =>
    llamar<Documento>('/oficina/documentos', { metodo: 'POST', cuerpo: d }),
  transmitir: () => llamar<{ transmitidos: number }>('/oficina/documentos/transmitir', { metodo: 'POST' }),
};

/** Cámara de lectura de placas de una caja (Administración › Cámaras). */
export interface CamaraDatos {
  parqueoId: string;
  cajaId: string;
  carril: 'entrada' | 'salida';
  nombre: string;
  fuente: 'navegador' | 'usb' | 'ip';
  dispositivo: number | null;
  url: string | null;
  usuario: string | null;
  votos: number;
  confianza: number;
  activa: boolean;
}
export interface Camara extends CamaraDatos {
  id: string;
  actualizadaEn: string;
  actualizadaPor: string | null;
}

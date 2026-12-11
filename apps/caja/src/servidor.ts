import express, { type NextFunction, type Request, type Response } from 'express';
import { join } from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import QRCode from 'qrcode';
import type { TipoVehiculo } from '@rps/tarifas';
import { Caja, ErrorCaja } from './caja';
import type { CentralSimulable } from './central';
import type { Impresora } from './impresora';
import type { Tiquete } from './tiquetes';
import { crearSesion, leerSesion, verificarUsuario, type UsuarioCaja } from './usuarios';

export interface OpcionesServidor {
  /** PIN del administrador para autorizar cierres con DTE en cola. */
  pinAdmin: string;
  /** Token que usa el servicio de lectura de placas para reportar eventos. */
  tokenCamara: string;
  /** Usuarios vigentes (de la central o, sin catálogo aún, los de CAJA_USUARIOS). */
  usuarios: UsuarioCaja[] | (() => UsuarioCaja[]);
  /** Secreto para firmar la sesión del cajero. */
  secretoSesion: string;
  /** Se llama después de cada cierre de caja (por ejemplo, para respaldar la base). */
  alCerrar?: () => void;
  /** Solo en demos: permite simular la caída de Hacienda y muestra los usuarios de prueba. */
  demo?: { central: CentralSimulable; claveUsuarios: string };
}

const TIPOS: TipoVehiculo[] = ['moto', 'liviano', 'camion_pequeno', 'camion_grande'];
const COOKIE = 'rps_caja';
const iguales = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

type Evento = { placa: string; momento: number };
type ReqSesion = Request & { usuario?: UsuarioCaja };

function leerCookie(req: Request, nombre: string): string | undefined {
  for (const parte of (req.header('cookie') ?? '').split(';')) {
    const [k, ...v] = parte.trim().split('=');
    if (k === nombre) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

/** Agrega el QR como SVG para mostrarlo en pantalla igual que sale impreso. */
async function conQr(t: Tiquete): Promise<Tiquete & { qrSvg?: string }> {
  if (!t.qr) return t;
  return { ...t, qrSvg: await QRCode.toString(t.qr, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) };
}

export function crearServidor(caja: Caja, impresora: Impresora, o: OpcionesServidor) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));
  app.use(express.static(join(__dirname, '..', 'public')));

  const imprimir = (t: Tiquete, gaveta = false) =>
    impresora.imprimir(t, { abrirGaveta: gaveta }).then(
      () => true,
      () => false,
    );

  const camaras: Record<'entrada' | 'salida', Evento | null> = { entrada: null, salida: null };
  const usuarios = () => (typeof o.usuarios === 'function' ? o.usuarios() : o.usuarios);
  const r = express.Router();

  // ---------- sesión ----------
  r.get('/sesion', (req, res) => {
    const s = leerSesion(leerCookie(req, COOKIE), o.secretoSesion);
    const u = s && usuarios().find((x) => x.usuario === s.usuario);
    res.json({
      usuario: u ? { usuario: u.usuario, nombre: u.nombre, rol: u.rol } : null,
      demo: o.demo ? { usuarios: usuarios().map((x) => ({ usuario: x.usuario, rol: x.rol })), clave: o.demo.claveUsuarios } : null,
    });
  });

  r.post('/login', (req, res) => {
    const u = verificarUsuario(usuarios(), String(req.body.usuario ?? ''), String(req.body.clave ?? ''));
    if (!u) throw new ErrorCaja('CREDENCIALES', 'Usuario o contraseña incorrectos.');
    caja.bitacora(u.nombre, 'Inicio de sesión');
    res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(crearSesion(u.usuario, o.secretoSesion))}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200`);
    res.json({ usuario: u.usuario, nombre: u.nombre, rol: u.rol });
  });

  r.post('/logout', (_req, res) => {
    res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
    res.json({ ok: true });
  });

  /** Eventos del servicio de lectura de placas (cámaras con IA); usan su propio token. */
  r.post('/camara/evento', (req, res) => {
    if (!iguales(String(req.header('x-camara-token') ?? ''), o.tokenCamara)) return res.status(401).json({ mensaje: 'Token inválido' });
    const camara = req.body.camara === 'salida' ? 'salida' : 'entrada';
    const placa = String(req.body.placa ?? '').trim().toUpperCase();
    if (!placa) return res.status(400).json({ mensaje: 'Falta la placa' });
    camaras[camara] = { placa, momento: Date.now() };
    caja.registrarCamara(camara, placa);
    return res.json({ ok: true });
  });

  // Todo lo demás requiere sesión.
  r.use((req: ReqSesion, res, next) => {
    const s = leerSesion(leerCookie(req, COOKIE), o.secretoSesion);
    const u = s && usuarios().find((x) => x.usuario === s.usuario);
    if (!u) return res.status(401).json({ codigo: 'SIN_SESION', mensaje: 'Inicie sesión.' });
    req.usuario = u;
    return next();
  });

  r.get('/estado', (_req, res) => res.json({ ...caja.estado(), simulacionCaida: o.demo?.central.caida ?? null }));

  r.post('/turno/abrir', (req: ReqSesion, res) => {
    res.json(caja.abrirTurno(req.usuario!.nombre, Number(req.body.fondo)));
  });

  r.post('/placa/leer', (req, res) => res.json(caja.leerPlaca(String(req.body.placa ?? ''))));

  r.post('/boletos', async (req: ReqSesion, res) => {
    const tipo = TIPOS.includes(req.body.tipo) ? (req.body.tipo as TipoVehiculo) : undefined;
    // Con el parqueo lleno, entra solo con autorización: sesión de administrador o PIN.
    let autorizadoPor: string | undefined;
    if (req.body.autorizar) {
      const pin = String(req.body.pinAdmin ?? '');
      if (req.usuario!.rol === 'Administrador') autorizadoPor = req.usuario!.nombre;
      else if (pin && iguales(pin, o.pinAdmin)) autorizadoPor = `Administrador (PIN), cajero ${req.usuario!.nombre}`;
      else throw new ErrorCaja('PIN_INVALIDO', 'PIN de administrador incorrecto.');
    }
    const b = caja.emitirBoleto({ placa: String(req.body.placa ?? ''), tipo, autorizadoPor });
    res.json({ ...b, tiquete: await conQr(b.tiquete), impreso: await imprimir(b.tiquete) });
  });

  r.get('/dentro', (req, res) => res.json(caja.vehiculosDentro(String(req.query.q ?? ''))));

  r.post('/qr', (req, res) => res.json({ numero: caja.verificarQr(String(req.body.qr ?? '')) }));

  r.get('/cotizar/:numero', (req, res) => {
    const salida = o.demo && req.query.salida ? new Date(String(req.query.salida)).toISOString() : undefined;
    res.json(caja.cotizar(req.params.numero!, { boletoPerdido: req.query.perdido === '1', salida }));
  });

  r.post('/cobrar/:numero', async (req, res) => {
    const salida = o.demo && req.body.salida ? new Date(String(req.body.salida)).toISOString() : undefined;
    const formaPago = ['efectivo', 'tarjeta_credito', 'tarjeta_debito'].includes(req.body.formaPago) ? req.body.formaPago : 'efectivo';
    const v = await caja.cobrar(req.params.numero!, {
      recibido: Number(req.body.recibido),
      boletoPerdido: Boolean(req.body.boletoPerdido),
      salida,
      formaPago,
      tarjeta: req.body.tarjeta && typeof req.body.tarjeta === 'object' ? req.body.tarjeta : undefined,
    });
    // La gaveta solo se abre con efectivo.
    res.json({ ...v, tiquete: await conQr(v.tiquete), impreso: await imprimir(v.tiquete, formaPago === 'efectivo') });
  });

  r.post('/contingencia/transmitir', async (_req, res) => res.json({ selladas: await caja.transmitirContingencia() }));

  r.get('/corte', (_req, res) => res.json(caja.corte()));

  r.post('/turno/cerrar', async (req: ReqSesion, res) => {
    const pin = String(req.body.pinAdmin ?? '');
    if (pin && !iguales(pin, o.pinAdmin)) throw new ErrorCaja('PIN_INVALIDO', 'PIN de administrador incorrecto.');
    const autorizadoPor = req.usuario!.rol === 'Administrador' && req.body.autorizar ? req.usuario!.nombre : pin ? 'Administrador (PIN)' : undefined;
    const r2 = caja.cerrarTurno({ declarado: Number(req.body.declarado), autorizadoPor });
    o.alCerrar?.();
    res.json({ ...r2, impreso: await imprimir(r2.tiquete, true) });
  });

  r.get('/camara/:camara', (req, res) => {
    const e = camaras[req.params.camara === 'salida' ? 'salida' : 'entrada'];
    res.json(e && Date.now() - e.momento < 60_000 ? { ...e, lectura: caja.leerPlaca(e.placa) } : null);
  });

  r.get('/bitacora', (_req, res) => res.json(caja.bitacoraReciente()));

  /** Solo en demos: simula que Hacienda no responde para probar la contingencia. */
  r.post('/demo/hacienda', (req, res) => {
    if (!o.demo) return res.status(404).json({ mensaje: 'No disponible' });
    o.demo.central.caida = Boolean(req.body.caida);
    caja.bitacora('Demo', o.demo.central.caida ? 'Simulación: Hacienda sin respuesta' : 'Simulación: Hacienda en línea');
    return res.json({ caida: o.demo.central.caida });
  });

  app.use('/api', r);

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ErrorCaja) {
      const status = err.codigo === 'CREDENCIALES' ? 401 : ['TURNO_ABIERTO', 'YA_DENTRO', 'YA_COBRADO', 'COLA_PENDIENTE', 'PARQUEO_LLENO'].includes(err.codigo) ? 409 : 400;
      return res.status(status).json({ codigo: err.codigo, mensaje: err.message, detalle: err.detalle });
    }
    console.error(err);
    return res.status(500).json({ codigo: 'ERROR', mensaje: 'Error inesperado en la caja.' });
  });

  return app;
}

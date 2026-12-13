import { escucha, ipLocal, type Lector } from './lector';
import express, { type NextFunction, type Request, type Response } from 'express';
import { join } from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import QRCode from 'qrcode';
import type { TipoVehiculo } from '@rps/tarifas';
import { Caja, ErrorCaja, type PedidoDescuento } from './caja';
import { RechazoCentral, SinConexion, type CentralSimulable, type ClienteCentral } from './central';
import type { Impresora } from './impresora';
import { DENOMINACIONES, type Tiquete } from './tiquetes';
import { ControlIntentos, ROLES_AUTORIZAN, crearSesion, hashClave, leerSesion, verificarUsuario, type UsuarioCaja } from './usuarios';

export interface OpcionesServidor {
  /** Token que usa el servicio de lectura de placas para reportar eventos. */
  tokenCamara: string;
  /** Usuarios vigentes (de la central o, sin catálogo aún, los de CAJA_USUARIOS). */
  usuarios: UsuarioCaja[] | (() => UsuarioCaja[]);
  /** Secreto para firmar la sesión del cajero. */
  secretoSesion: string;
  /** Para cambiar la contraseña en la central (la caja no guarda contraseñas por su cuenta). */
  central?: Pick<ClienteCentral, 'cambiarClave'>;
  /** Se llama después de cada cierre de caja (por ejemplo, para respaldar la base). */
  alCerrar?: () => void;
  /** Solo en demos: permite simular la caída de Hacienda y muestra los usuarios de prueba. */
  demo?: { central: CentralSimulable; claveUsuarios: string };
  /** Servicio local de lectura de placas (apps/lpr) para el visor de cámara de la caja. */
  lprUrl?: string;
  /** Inicia el lector de placas desde el botón de la caja. */
  lector?: Lector;
  /** Para pruebas: reloj del bloqueo por intentos. */
  reloj?: () => number;
}

const TIPOS: TipoVehiculo[] = ['moto', 'liviano', 'camion_pequeno', 'camion_grande'];
const FORMAS = ['efectivo', 'tarjeta_credito', 'tarjeta_debito', 'mixto'];
const COOKIE = 'rps_caja';
const iguales = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
const hora = (ms: number) => new Date(ms).toLocaleTimeString('es-SV', { hour: '2-digit', minute: '2-digit', timeZone: 'America/El_Salvador' });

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
  // Tras 5 intentos fallidos seguidos, el usuario queda bloqueado 15 minutos en esta caja (inicio de sesión y autorizaciones).
  const intentos = new ControlIntentos(5, 15, o.reloj);
  const r = express.Router();

  /** Verifica usuario y contraseña con bloqueo por intentos. */
  const comprobar = (usuario: string, clave: string, prefijo = ''): UsuarioCaja => {
    const clave2 = prefijo + usuario.trim().toLowerCase();
    const hasta = intentos.bloqueadoHasta(clave2);
    if (hasta) throw new ErrorCaja('BLOQUEADO', `Usuario bloqueado por intentos fallidos hasta las ${hora(hasta)}. Un administrador puede desbloquearlo en el panel.`);
    const u = verificarUsuario(usuarios(), usuario, clave);
    if (!u) {
      intentos.fallo(clave2);
      const b = intentos.bloqueadoHasta(clave2);
      if (b) {
        // Se informa a la central para el indicador de bloqueos (APE-03).
        caja.evento('usuario_bloqueado', usuario.trim().toLowerCase(), null, null, { hasta: new Date(b).toISOString(), en: prefijo ? 'autorizacion' : 'inicio_sesion' });
        throw new ErrorCaja('BLOQUEADO', `Demasiados intentos fallidos: usuario bloqueado hasta las ${hora(b)}.`);
      }
      throw new ErrorCaja('CREDENCIALES', 'Usuario o contraseña incorrectos.');
    }
    intentos.exito(clave2);
    return u;
  };

  /**
   * Autorización de un supervisor o administrador con su propio usuario y contraseña
   * (no hay PIN compartido). Si quien está en la caja ya es supervisor o administrador, autoriza con su sesión.
   */
  const autorizacion = (req: ReqSesion): string => {
    const a = req.body?.autorizacion as { usuario?: unknown; clave?: unknown } | undefined;
    if (a && a.usuario) {
      let u: UsuarioCaja;
      try {
        u = comprobar(String(a.usuario), String(a.clave ?? ''), 'aut:');
      } catch (e) {
        if (e instanceof ErrorCaja && e.codigo === 'CREDENCIALES') throw new ErrorCaja('AUTORIZACION', 'Usuario o contraseña del autorizador incorrectos.');
        throw e;
      }
      if (!ROLES_AUTORIZAN.includes(u.rol)) throw new ErrorCaja('AUTORIZACION', `${u.nombre} no puede autorizar: se necesita un supervisor o administrador.`);
      return u.usuario === req.usuario!.usuario ? u.nombre : `${u.nombre} (${u.rol.toLowerCase()})`;
    }
    if (ROLES_AUTORIZAN.includes(req.usuario!.rol)) return req.usuario!.nombre;
    throw new ErrorCaja('AUTORIZACION', 'Se necesita autorización de un supervisor o administrador.');
  };

  /** El turno abierto solo lo opera su dueño, o un supervisor/administrador. */
  const exigirDueno = (req: ReqSesion) => {
    const t = caja.turnoAbierto();
    const u = req.usuario!;
    if (t && t.usuario && t.usuario !== u.usuario && !ROLES_AUTORIZAN.includes(u.rol)) {
      throw new ErrorCaja('TURNO_AJENO', `El turno abierto es de ${t.cajero}. Solo ${t.cajero} o un supervisor puede operarlo; si ${t.cajero} ya se fue, pida a un supervisor que cierre ese turno.`);
    }
  };

  // ---------- sesión ----------
  // Las sesiones valen solo mientras corre esta caja: al reiniciarla todos vuelven a iniciar sesión.
  const secretoSesion = `${o.secretoSesion}:${randomBytes(16).toString('hex')}`;
  const sesionDe = (req: Request) => {
    const s = leerSesion(leerCookie(req, COOKIE), secretoSesion);
    return (s && usuarios().find((x) => x.usuario === s.usuario)) || null;
  };

  r.get('/sesion', (req, res) => {
    const u = sesionDe(req);
    res.json({
      usuario: u ? { usuario: u.usuario, nombre: u.nombre, rol: u.rol, debeCambiar: Boolean(u.debeCambiar) } : null,
      // Quién tiene el turno abierto, para avisarlo en la pantalla de inicio de sesión.
      turnoDe: (() => { const t = caja.turnoAbierto(); return t ? { cajero: t.cajero, usuario: t.usuario } : null; })(),
      demo: o.demo ? { usuarios: usuarios().map((x) => ({ usuario: x.usuario, rol: x.rol })), clave: o.demo.claveUsuarios } : null,
    });
  });

  r.post('/login', (req, res) => {
    const u = comprobar(String(req.body.usuario ?? ''), String(req.body.clave ?? ''));
    caja.bitacora(u.nombre, 'Inicio de sesión');
    res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(crearSesion(u.usuario, secretoSesion))}; HttpOnly; SameSite=Strict; Path=/`);
    res.json({ usuario: u.usuario, nombre: u.nombre, rol: u.rol, debeCambiar: Boolean(u.debeCambiar) });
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

  let ultimoQr: { numero: string; placa: string; momento: number } | null = null;
  /** El lector de QR (apps/lpr --qr) envía cada QR leído; se verifica la firma y que el boleto siga dentro. */
  r.post('/qr/evento', (req, res) => {
    if (!iguales(String(req.header('x-camara-token') ?? ''), o.tokenCamara)) return res.status(401).json({ mensaje: 'Token inválido' });
    const numero = caja.verificarQr(String(req.body.qr ?? ''));
    const b = caja.vehiculosDentro(numero).find((x) => x.numero === numero);
    if (!b) throw new ErrorCaja('BOLETO_CERRADO', `El boleto ${numero} ya no está dentro (cobrado, anulado o depurado).`);
    ultimoQr = { numero, placa: b.placa, momento: Date.now() };
    return res.json({ numero, placa: b.placa });
  });
  // Todo lo demás requiere sesión.
  r.use((req: ReqSesion, res, next) => {
    const u = sesionDe(req);
    if (!u) return res.status(401).json({ codigo: 'SIN_SESION', mensaje: 'Inicie sesión.' });
    req.usuario = u;
    return next();
  });

  /** Cambio de contraseña propio (obligatorio en el primer ingreso). Se hace en la central para que valga en todas las cajas y el panel. */
  r.post('/clave', async (req: ReqSesion, res) => {
    const actual = String(req.body.actual ?? '');
    const nueva = String(req.body.nueva ?? '');
    if (nueva.length < 8) throw new ErrorCaja('CLAVE', 'La contraseña nueva debe tener al menos 8 caracteres.');
    if (!/[A-Za-z]/.test(nueva) || !/\d/.test(nueva)) throw new ErrorCaja('CLAVE', 'Use letras y números en la contraseña nueva.');
    if (nueva !== String(req.body.confirmar ?? nueva)) throw new ErrorCaja('CLAVE', 'La confirmación no coincide.');
    comprobar(req.usuario!.usuario, actual);
    if (!o.central?.cambiarClave) throw new ErrorCaja('SIN_CONEXION', 'Esta caja no puede cambiar contraseñas.');
    try {
      await o.central.cambiarClave({ usuario: req.usuario!.usuario, actual, nueva });
    } catch (e) {
      if (e instanceof SinConexion) throw new ErrorCaja('SIN_CONEXION', 'Se necesita conexión con la central para cambiar la contraseña. Intente de nuevo en unos minutos.');
      if (e instanceof RechazoCentral) throw new ErrorCaja('CLAVE', e.message);
      throw e;
    }
    const { sal, hash } = hashClave(nueva);
    caja.actualizarClaveLocal(req.usuario!.usuario, sal, hash);
    caja.bitacora(req.usuario!.nombre, 'Cambió su contraseña');
    res.json({ ok: true });
  });

  // Con la contraseña inicial no se opera: primero se cambia.
  r.use((req: ReqSesion, res, next) => {
    if (req.usuario!.debeCambiar) return res.status(403).json({ codigo: 'DEBE_CAMBIAR', mensaje: 'Cambie su contraseña inicial para continuar.' });
    return next();
  });

  r.get('/estado', (_req, res) => res.json({ ...caja.estado(), simulacionCaida: o.demo?.central.caida ?? null, denominaciones: DENOMINACIONES }));

  r.post('/turno/abrir', (req: ReqSesion, res) => {
    res.json(caja.abrirTurno(req.usuario!.nombre, Number(req.body.fondo), { usuario: req.usuario!.usuario, motivoFondo: req.body.motivoFondo ? String(req.body.motivoFondo) : undefined }));
  });

  r.post('/placa/leer', (req, res) => res.json(caja.leerPlaca(String(req.body.placa ?? ''))));

  r.post('/boletos', async (req: ReqSesion, res) => {
    exigirDueno(req);
    const tipo = TIPOS.includes(req.body.tipo) ? (req.body.tipo as TipoVehiculo) : undefined;
    // Con el parqueo lleno, entra solo con autorización de un supervisor o administrador.
    const autorizadoPor = req.body.autorizar || req.body.autorizacion ? autorizacion(req) : undefined;
    const b = caja.emitirBoleto({ placa: String(req.body.placa ?? ''), tipo, autorizadoPor });
    res.json({ ...b, tiquete: await conQr(b.tiquete), impreso: await imprimir(b.tiquete) });
  });

  r.get('/dentro', (req, res) => res.json(caja.vehiculosDentro(String(req.query.q ?? ''))));

  r.post('/boletos/:numero/reimprimir', async (req: ReqSesion, res) => {
    exigirDueno(req);
    const t = caja.reimprimirBoleto(String(req.params.numero), req.usuario!.nombre);
    res.json({ tiquete: await conQr(t), impreso: await imprimir(t) });
  });

  for (const [ruta, accion] of [['anular', 'anulado'], ['depurar', 'depurado']] as const) {
    r.post(`/boletos/:numero/${ruta}`, (req: ReqSesion, res) => {
      exigirDueno(req);
      const autorizadoPor = autorizacion(req);
      res.json(caja.cerrarBoletoSinCobro(String(req.params.numero), { accion, motivo: String(req.body.motivo ?? ''), autorizadoPor, usuario: req.usuario!.nombre }));
    });
  }

  r.post('/boletos/:numero/corregir', async (req: ReqSesion, res) => {
    exigirDueno(req);
    const autorizadoPor = autorizacion(req);
    const tipo = TIPOS.includes(req.body.tipo) ? (req.body.tipo as TipoVehiculo) : undefined;
    const r2 = caja.corregirBoleto(String(req.params.numero), { placa: req.body.placa ? String(req.body.placa) : undefined, tipo, motivo: String(req.body.motivo ?? ''), autorizadoPor, usuario: req.usuario!.nombre });
    res.json({ ...r2, tiquete: await conQr(r2.tiquete), impreso: await imprimir(r2.tiquete) });
  });

  r.post('/qr', (req, res) => res.json({ numero: caja.verificarQr(String(req.body.qr ?? '')) }));

  const pedidoDescuento = (convenio: unknown, cortesia: unknown, motivo: unknown): PedidoDescuento | null =>
    convenio ? { tipo: 'convenio', convenioId: String(convenio) } : cortesia ? { tipo: 'cortesia', motivo: String(motivo ?? '') } : null;

  r.get('/cotizar/:numero', (req, res) => {
    const salida = o.demo && req.query.salida ? new Date(String(req.query.salida)).toISOString() : undefined;
    res.json(caja.cotizar(String(req.params.numero), { boletoPerdido: req.query.perdido === '1', salida, descuento: pedidoDescuento(req.query.convenio, req.query.cortesia === '1', 'Cortesía') }));
  });

  r.post('/cobrar/:numero', async (req: ReqSesion, res) => {
    exigirDueno(req);
    const salida = o.demo && req.body.salida ? new Date(String(req.body.salida)).toISOString() : undefined;
    const formaPago = FORMAS.includes(req.body.formaPago) ? req.body.formaPago : 'efectivo';
    const descuento = pedidoDescuento(req.body.convenioId, req.body.cortesia, req.body.motivoCortesia);
    const v = await caja.cobrar(String(req.params.numero), {
      recibido: Number(req.body.recibido),
      boletoPerdido: Boolean(req.body.boletoPerdido),
      salida,
      formaPago,
      tarjeta: req.body.tarjeta && typeof req.body.tarjeta === 'object' ? req.body.tarjeta : undefined,
      montoTarjeta: req.body.montoTarjeta === undefined ? undefined : Number(req.body.montoTarjeta),
      descuento,
      autorizadoPor: descuento?.tipo === 'cortesia' ? autorizacion(req) : undefined,
      tipoDte: req.body.tipoDte === '03' ? '03' : '01',
      clienteId: req.body.clienteId ? String(req.body.clienteId) : undefined,
    });
    // La gaveta se abre si entró efectivo.
    res.json({ ...v, tiquete: await conQr(v.tiquete), impreso: await imprimir(v.tiquete, v.venta.totalC - v.venta.montoTarjetaC > 0) });
  });

  r.get('/ventas', (_req, res) => res.json(caja.ventasTurno()));

  r.post('/ventas/:id/reimprimir', async (req: ReqSesion, res) => {
    const t = caja.reimprimirVenta(String(req.params.id), req.usuario!.nombre);
    res.json({ tiquete: await conQr(t), impreso: await imprimir(t) });
  });

  r.post('/ventas/:id/anular', async (req: ReqSesion, res) => {
    exigirDueno(req);
    const autorizadoPor = autorizacion(req);
    const r2 = await caja.anularVenta(String(req.params.id), { motivo: String(req.body.motivo ?? ''), autorizadoPor, devolucion: Boolean(req.body.devolucion), vehiculoSalio: Boolean(req.body.vehiculoSalio), usuario: req.usuario!.nombre });
    res.json({ ...r2, impreso: await imprimir(r2.tiquete, r2.devolucionC > 0) });
  });

  r.get('/movimientos', (_req, res) => res.json(caja.movimientos()));

  r.post('/movimientos', async (req: ReqSesion, res) => {
    exigirDueno(req);
    const tipo = String(req.body.tipo);
    if (!['retiro', 'ingreso', 'egreso'].includes(tipo)) throw new ErrorCaja('DATOS', 'Tipo de movimiento no válido.');
    const autorizadoPor = tipo === 'ingreso' ? undefined : autorizacion(req);
    const m = caja.registrarMovimiento({ tipo: tipo as 'retiro' | 'ingreso' | 'egreso', monto: Number(req.body.monto), concepto: String(req.body.concepto ?? ''), usuario: req.usuario!.nombre, autorizadoPor });
    res.json({ ...m, impreso: await imprimir(m.tiquete, true) });
  });

  r.post('/contingencia/transmitir', async (_req, res) => res.json({ selladas: await caja.transmitirContingencia() }));

  r.get('/corte', (_req, res) => res.json(caja.corte()));

  r.post('/turno/cerrar', async (req: ReqSesion, res) => {
    exigirDueno(req);
    const conCola = caja.colaContingencia().length > 0;
    const autorizadoPor = conCola && (req.body.autorizacion || req.body.autorizar) ? autorizacion(req) : undefined;
    const r2 = caja.cerrarTurno({
      declarado: req.body.declarado === undefined ? undefined : Number(req.body.declarado),
      arqueo: req.body.arqueo && typeof req.body.arqueo === 'object' ? (req.body.arqueo as Record<string, number>) : null,
      fondoQueda: req.body.fondoQueda === undefined || req.body.fondoQueda === null || req.body.fondoQueda === '' ? null : Number(req.body.fondoQueda),
      justificacion: req.body.justificacion ? String(req.body.justificacion) : undefined,
      autorizadoPor,
    });
    o.alCerrar?.();
    res.json({ ...r2, impreso: await imprimir(r2.tiquete, true) });
  });

  // Visor de cámara dentro de la caja: la página toma la cámara del navegador y la caja pasa las
  // imágenes al servicio de placas local; si el servicio lee de una cámara IP, la página muestra su video.
  const lpr = (o.lprUrl ?? 'http://127.0.0.1:8090').replace(/\/$/, '');
  r.get('/visor/estado', async (_req, res) => {
    const conf = caja.camaras().find((c) => c.carril === 'entrada') ?? null;
    const base = {
      url: lpr,
      configurada: conf ? { nombre: conf.nombre, fuente: conf.fuente } : null,
      puedeIniciar: Boolean(o.lector?.disponible),
      iniciando: Boolean(o.lector?.iniciando('entrada')),
    };
    try {
      const x = (await (await fetch(`${lpr}/lecturas`, { signal: AbortSignal.timeout(1500) })).json()) as Record<string, unknown>;
      res.json({ ...base, disponible: true, fuente: x.fuente, camara: x.camara, fps: x.fps, caja: x.caja, lecturas: x.lecturas });
    } catch {
      res.json({ ...base, disponible: false });
    }
  });
  /** Botón «Iniciar lector de placas»: arranca el lector de cada cámara configurada para esta caja. */
  r.post('/visor/iniciar', (req: ReqSesion, res) => {
    if (!o.lector?.disponible) throw new ErrorCaja('LECTOR', 'Esta computadora no tiene instalado el lector de placas. Pida a soporte que lo instale.');
    const iniciados = o.lector.iniciar(caja.camaras());
    caja.bitacora(req.usuario!.usuario, `Inicio del lector de placas: ${iniciados.map((x) => `${x.carril} (${x.fuente}, puerto ${x.puerto})`).join(', ')}`);
    res.json({ iniciados });
  });
  r.post('/visor/analizar', express.raw({ type: ['image/jpeg', 'application/octet-stream'], limit: '8mb' }), async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new ErrorCaja('DATOS', 'Imagen vacía.');
    try {
      const r2 = await fetch(`${lpr}/analizar`, { method: 'POST', body: req.body, headers: { 'content-type': 'image/jpeg' }, signal: AbortSignal.timeout(5000) });
      res.status(r2.status).json(await r2.json());
    } catch {
      res.status(503).json({ mensaje: 'El lector de placas no responde. Abra «Iniciar cámara de placas» en esta computadora.' });
    }
  });

  // ---------- QR del boleto leído con el celular ----------
  // ---------- QR del boleto: estado del lector del celular y último QR leído ----------
  r.get('/qr/ultimo', (_req, res) => res.json(ultimoQr && Date.now() - ultimoQr.momento < 60_000 ? ultimoQr : null));
  const estadoQr = async () => {
    const puerto = o.lector?.puertoQr ?? null;
    const activo = puerto ? await escucha(puerto) : false;
    const url = puerto ? `https://${await ipLocal()}:${puerto}` : null;
    return {
      disponible: Boolean(o.lector?.disponible),
      activo,
      iniciando: Boolean(o.lector?.iniciando('qr')) && !activo,
      url,
      qrSvg: url && activo ? await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) : null,
    };
  };
  r.get('/qr/celular', async (_req, res) => res.json(await estadoQr()));
  r.post('/qr/celular', async (req: ReqSesion, res) => {
    if (!o.lector?.disponible) throw new ErrorCaja('LECTOR', 'Esta caja no tiene configurado el lector (LPR_LANZADOR).');
    if (!(await escucha(o.lector.puertoQr))) {
      o.lector.iniciarQr();
      caja.bitacora(req.usuario!.nombre, 'Inicio del lector de QR con el celular');
    }
    res.json(await estadoQr());
  });

  r.get('/camara/:camara', (req, res) => {
    const e = camaras[req.params.camara === 'salida' ? 'salida' : 'entrada'];
    res.json(e && Date.now() - e.momento < 60_000 ? { ...e, lectura: caja.leerPlaca(e.placa) } : null);
  });

  r.get('/bitacora', (req: ReqSesion, res) => {
    if (!ROLES_AUTORIZAN.includes(req.usuario!.rol)) throw new ErrorCaja('AUTORIZACION', 'Solo supervisores y administradores ven la bitácora.');
    res.json(caja.bitacoraReciente());
  });

  /** Solo en demos: simula que Hacienda no responde para probar la contingencia. */
  r.post('/demo/hacienda', (req, res) => {
    if (!o.demo) return res.status(404).json({ mensaje: 'No disponible' });
    o.demo.central.caida = Boolean(req.body.caida);
    caja.bitacora('Demo', o.demo.central.caida ? 'Simulación: Hacienda sin respuesta' : 'Simulación: Hacienda en línea');
    return res.json({ caida: o.demo.central.caida });
  });

  app.use('/api', r);

  const CONFLICTO = ['TURNO_ABIERTO', 'YA_DENTRO', 'YA_COBRADO', 'COLA_PENDIENTE', 'PARQUEO_LLENO', 'FONDO_DIFERENTE', 'YA_ANULADA', 'EN_CONTINGENCIA', 'BOLETO_CERRADO'];
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ErrorCaja) {
      const status =
        err.codigo === 'CREDENCIALES' ? 401
        : err.codigo === 'BLOQUEADO' ? 423
        : ['AUTORIZACION', 'TURNO_AJENO', 'DEBE_CAMBIAR'].includes(err.codigo) ? 403
        : err.codigo === 'SIN_CONEXION' ? 503
        : CONFLICTO.includes(err.codigo) ? 409
        : 400;
      return res.status(status).json({ codigo: err.codigo, mensaje: err.message, detalle: err.detalle });
    }
    console.error(err);
    return res.status(500).json({ codigo: 'ERROR', mensaje: 'Error inesperado en la caja.' });
  });

  return app;
}

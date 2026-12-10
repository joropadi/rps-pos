import express, { type NextFunction, type Request, type Response } from 'express';
import { join } from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import type { TipoVehiculo } from '@rps/tarifas';
import { Caja, ErrorCaja } from './caja';
import type { Impresora } from './impresora';

export interface OpcionesServidor {
  /** PIN del administrador para autorizar cierres con DTE en cola. */
  pinAdmin: string;
  /** Token que usa el servicio de lectura de placas para reportar eventos. */
  tokenCamara: string;
  /** Se llama después de cada cierre de caja (por ejemplo, para respaldar la base). */
  alCerrar?: () => void;
}

const TIPOS: TipoVehiculo[] = ['moto', 'liviano', 'camion_pequeno', 'camion_grande'];
const iguales = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

type Evento = { placa: string; momento: number };

export function crearServidor(caja: Caja, impresora: Impresora, o: OpcionesServidor) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));
  app.use(express.static(join(__dirname, '..', 'public')));

  const imprimir = (t: Parameters<Impresora['imprimir']>[0], gaveta = false) =>
    impresora.imprimir(t, { abrirGaveta: gaveta }).then(
      () => true,
      () => false,
    );

  const camaras: Record<'entrada' | 'salida', Evento | null> = { entrada: null, salida: null };

  const r = express.Router();

  r.get('/estado', (_req, res) => res.json(caja.estado()));

  r.post('/turno/abrir', (req, res) => {
    res.json(caja.abrirTurno(String(req.body.cajero ?? ''), Number(req.body.fondo)));
  });

  r.post('/placa/leer', (req, res) => res.json(caja.leerPlaca(String(req.body.placa ?? ''))));

  r.post('/boletos', async (req, res) => {
    const tipo = TIPOS.includes(req.body.tipo) ? (req.body.tipo as TipoVehiculo) : undefined;
    const b = caja.emitirBoleto({ placa: String(req.body.placa ?? ''), tipo });
    res.json({ ...b, impreso: await imprimir(b.tiquete) });
  });

  r.get('/dentro', (req, res) => res.json(caja.vehiculosDentro(String(req.query.q ?? ''))));

  r.post('/qr', (req, res) => res.json({ numero: caja.verificarQr(String(req.body.qr ?? '')) }));

  r.get('/cotizar/:numero', (req, res) => {
    res.json(caja.cotizar(req.params.numero!, { boletoPerdido: req.query.perdido === '1' }));
  });

  r.post('/cobrar/:numero', async (req, res) => {
    const v = await caja.cobrar(req.params.numero!, { recibido: Number(req.body.recibido), boletoPerdido: Boolean(req.body.boletoPerdido) });
    res.json({ ...v, impreso: await imprimir(v.tiquete, true) });
  });

  r.post('/contingencia/transmitir', async (_req, res) => res.json({ selladas: await caja.transmitirContingencia() }));

  r.get('/corte', (_req, res) => res.json(caja.corte()));

  r.post('/turno/cerrar', async (req, res) => {
    const pin = String(req.body.pinAdmin ?? '');
    if (pin && !iguales(pin, o.pinAdmin)) throw new ErrorCaja('PIN_INVALIDO', 'PIN de administrador incorrecto.');
    const r2 = caja.cerrarTurno({ declarado: Number(req.body.declarado), autorizadoPor: pin ? 'Administrador (PIN)' : undefined });
    o.alCerrar?.();
    res.json({ ...r2, impreso: await imprimir(r2.tiquete, true) });
  });

  /** Eventos del servicio de lectura de placas (cámaras con IA). */
  r.post('/camara/evento', (req, res) => {
    if (!iguales(String(req.header('x-camara-token') ?? ''), o.tokenCamara)) return res.status(401).json({ mensaje: 'Token inválido' });
    const camara = req.body.camara === 'salida' ? 'salida' : 'entrada';
    const placa = String(req.body.placa ?? '').trim().toUpperCase();
    if (!placa) return res.status(400).json({ mensaje: 'Falta la placa' });
    camaras[camara] = { placa, momento: Date.now() };
    return res.json({ ok: true });
  });

  r.get('/camara/:camara', (req, res) => {
    const e = camaras[req.params.camara === 'salida' ? 'salida' : 'entrada'];
    res.json(e && Date.now() - e.momento < 60_000 ? { ...e, lectura: caja.leerPlaca(e.placa) } : null);
  });

  app.use('/api', r);

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ErrorCaja) {
      const conflicto = ['TURNO_ABIERTO', 'YA_DENTRO', 'YA_COBRADO', 'COLA_PENDIENTE'].includes(err.codigo);
      return res.status(conflicto ? 409 : 400).json({ codigo: err.codigo, mensaje: err.message, detalle: err.detalle });
    }
    console.error(err);
    return res.status(500).json({ codigo: 'ERROR', mensaje: 'Error inesperado en la caja.' });
  });

  return app;
}

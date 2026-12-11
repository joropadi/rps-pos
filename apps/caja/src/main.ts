import { HORARIO_CRUZ_ROJA, HORARIO_LA_OCTAVA } from '@rps/tarifas';
import { Caja, type ParqueoLocal } from './caja';
import { CentralSimulable, ClienteCentralHttp, type ClienteCentral } from './central';
import { abrirDb, respaldar } from './db';
import { ImpresoraArchivo, ImpresoraTcp, type Impresora } from './impresora';
import { crearServidor } from './servidor';
import { leerUsuarios } from './usuarios';

/** Datos base de cada parqueo para que la caja arranque aunque nunca haya tenido internet. */
const PARQUEOS: Record<string, ParqueoLocal> = {
  octava: {
    id: 'octava',
    nombre: 'La Octava',
    establecimiento: 'S002',
    puntoVenta: 'P001',
    direccion: '8a. Calle Poniente No. 225, San Salvador',
    horario: HORARIO_LA_OCTAVA,
  },
  cruzroja: {
    id: 'cruzroja',
    nombre: 'Cruz Roja',
    establecimiento: 'S003',
    puntoVenta: 'P001',
    direccion: 'Bo. San Miguelito, 7a. Av. Norte y 17 C.P., San Salvador',
    horario: HORARIO_CRUZ_ROJA,
  },
};

function requerida(nombre: string): string {
  const v = process.env[nombre];
  if (!v) throw new Error(`Falta la variable ${nombre}`);
  return v;
}

function crearImpresora(destino: string): Impresora {
  if (destino.startsWith('tcp://')) {
    const [host, puerto] = destino.slice(6).split(':');
    return new ImpresoraTcp(host!, Number(puerto ?? 9100));
  }
  return new ImpresoraArchivo(destino.replace(/^archivo:/, ''));
}

async function iniciar() {
  const parqueo = PARQUEOS[requerida('PARQUEO')];
  if (!parqueo) throw new Error('PARQUEO debe ser octava o cruzroja');

  const db = abrirDb(process.env.DB_RUTA ?? './caja.sqlite');
  const http = new ClienteCentralHttp(requerida('CENTRAL_URL'), requerida('CAJA_ID'), requerida('CAJA_CLAVE'));
  const demo = process.env.MODO_DEMO === 'true' ? new CentralSimulable(http) : null;
  const central: ClienteCentral = demo ?? http;
  const usuarios = leerUsuarios(requerida('CAJA_USUARIOS'));
  if (!usuarios.length) throw new Error('CAJA_USUARIOS no tiene usuarios');
  const caja = new Caja(db, { cajaId: requerida('CAJA_ID'), parqueo, secretoQr: requerida('SECRETO_QR'), central });
  const carpetaRespaldos = process.env.RESPALDOS_DIR ?? './respaldos';

  const app = crearServidor(caja, crearImpresora(process.env.IMPRESORA ?? 'archivo:./impresiones.txt'), {
    pinAdmin: requerida('PIN_ADMIN'),
    tokenCamara: requerida('TOKEN_CAMARA'),
    usuarios,
    secretoSesion: requerida('SECRETO_QR'),
    alCerrar: () => respaldar(db, carpetaRespaldos),
    demo: demo ? { central: demo, claveUsuarios: process.env.CLAVE_DEMO ?? '' } : undefined,
  });

  const puerto = Number(process.env.PUERTO ?? 8080);
  const host = process.env.HOST ?? '127.0.0.1';
  app.listen(puerto, host, () => console.log(`Caja ${parqueo.nombre} en http://${host}:${puerto}`));

  // Sincronización en segundo plano: no bloquea el cobro.
  const ciclo = async () => {
    try {
      const selladas = await caja.transmitirContingencia();
      const enviadas = await caja.sincronizar();
      const turnos = await caja.sincronizarTurnos();
      if (selladas || enviadas || turnos) console.log(`Sincronización: ${selladas} DTE de contingencia, ${enviadas} ventas, ${turnos} cierres`);
    } catch (e) {
      console.error('Sincronización:', e instanceof Error ? e.message : e);
    }
  };
  setInterval(ciclo, Number(process.env.SYNC_SEGUNDOS ?? 60) * 1000);
  setInterval(() => void caja.actualizarCatalogos(), 30 * 60_000);
  void caja.actualizarCatalogos();

  // Respaldo diario a las 02:00 hora local además del respaldo en cada cierre.
  setInterval(() => {
    const h = new Date(Date.now() - 6 * 3_600_000);
    if (h.getUTCHours() === 2 && h.getUTCMinutes() === 0) respaldar(db, carpetaRespaldos);
  }, 60_000);
}

iniciar().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

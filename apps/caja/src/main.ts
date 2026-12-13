import { Lector } from './lector';
import { HORARIO_CRUZ_ROJA, HORARIO_LA_OCTAVA } from '@rps/tarifas';
import { Caja, type ParqueoLocal } from './caja';
import { CentralSimulable, ClienteCentralHttp, type ClienteCentral } from './central';
import { abrirDb, respaldar } from './db';
import { ImpresoraArchivo, ImpresoraDispositivo, ImpresoraTcp, type Impresora } from './impresora';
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
    telefono: '2222-0000',
    horario: HORARIO_LA_OCTAVA,
    capacidad: 150,
  },
  cruzroja: {
    id: 'cruzroja',
    nombre: 'Cruz Roja',
    establecimiento: 'S003',
    puntoVenta: 'P001',
    direccion: 'Bo. San Miguelito, 7a. Av. Norte y 17 C.P., San Salvador',
    telefono: '2222-0000',
    horario: HORARIO_CRUZ_ROJA,
    capacidad: 60,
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
  if (destino.startsWith('dispositivo:')) return new ImpresoraDispositivo(destino.slice('dispositivo:'.length));
  return new ImpresoraArchivo(destino.replace(/^archivo:/, ''));
}

async function iniciar() {
  const idParqueo = requerida('PARQUEO');
  const db = abrirDb(process.env.DB_RUTA ?? './caja.sqlite');
  const http = new ClienteCentralHttp(requerida('CENTRAL_URL'), requerida('CAJA_ID'), requerida('CAJA_CLAVE'));
  const demo = process.env.MODO_DEMO === 'true' ? new CentralSimulable(http) : null;
  const central: ClienteCentral = demo ?? http;

  // Un parqueo nuevo (creado en el panel) se conoce por el catálogo de la central: se necesita conexión la primera vez.
  const guardado = db.prepare("SELECT valor FROM config WHERE clave = 'parqueo'").get() as { valor: string } | undefined;
  let parqueo: ParqueoLocal | undefined = guardado ? (JSON.parse(guardado.valor) as ParqueoLocal) : PARQUEOS[idParqueo];
  if (parqueo?.id !== idParqueo) parqueo = PARQUEOS[idParqueo];
  if (!parqueo) {
    const cat = (await central.catalogos().catch(() => null)) as { parqueo?: ParqueoLocal } | null;
    if (!cat?.parqueo || cat.parqueo.id !== idParqueo) throw new Error(`No se conoce el parqueo ${idParqueo}: la caja necesita conexión con la central la primera vez.`);
    parqueo = cat.parqueo;
  }
  // CAJA_USUARIOS solo se usa mientras la caja no haya descargado los usuarios de la central.
  const usuariosArranque = leerUsuarios(process.env.CAJA_USUARIOS);
  const caja = new Caja(db, { cajaId: requerida('CAJA_ID'), parqueo, secretoQr: requerida('SECRETO_QR'), central });
  await caja.actualizarCatalogos();
  const usuarios = () => {
    const delCatalogo = caja.usuarios();
    return delCatalogo.length ? delCatalogo : usuariosArranque;
  };
  if (!usuarios().length) throw new Error('Sin usuarios: conecte la caja a la central o defina CAJA_USUARIOS.');
  const carpetaRespaldos = process.env.RESPALDOS_DIR ?? './respaldos';

  const puerto = Number(process.env.PUERTO ?? 8080);
  // Lector de placas de esta caja: entrada en LPR_PUERTO y salida en el siguiente; LPR_LANZADOR permite iniciarlo desde la caja.
  const puertoLector = Number(process.env.LPR_PUERTO ?? 8090);
  const tokenCamara = requerida('TOKEN_CAMARA');
  const lector = new Lector({
    script: process.env.LPR_LANZADOR,
    puertoBase: puertoLector,
    urlCaja: `http://127.0.0.1:${puerto}`,
    tokenCamara,
    claveCamara: process.env.CAMARA_CLAVE,
    log: process.env.LPR_LOG,
    // Lector del QR del boleto con el celular; por omisión el puerto del lector de entrada + 4.
    puertoQr: process.env.LPR_QR_PUERTO ? Number(process.env.LPR_QR_PUERTO) : undefined,
  });
  const app = crearServidor(caja, crearImpresora(process.env.IMPRESORA ?? 'archivo:./impresiones.txt'), {
    tokenCamara,
    lprUrl: process.env.LPR_URL ?? `http://127.0.0.1:${puertoLector}`,
    lector,
    usuarios,
    secretoSesion: requerida('SECRETO_QR'),
    central,
    alCerrar: () => respaldar(db, carpetaRespaldos),
    demo: demo ? { central: demo, claveUsuarios: process.env.CLAVE_DEMO ?? '' } : undefined,
  });

  const host = process.env.HOST ?? '127.0.0.1';
  app.listen(puerto, host, () => console.log(`Caja ${caja.parqueo.nombre} en http://${host}:${puerto}`));

  // Sincronización en segundo plano: no bloquea el cobro.
  const ciclo = async () => {
    try {
      const selladas = await caja.transmitirContingencia();
      const enviadas = await caja.sincronizar();
      const turnos = await caja.sincronizarTurnos();
      const bitacora = await caja.sincronizarBitacora();
      const lecturas = await caja.sincronizarCamaras();
      await caja.sincronizarEventos();
      await caja.enviarEstado();
      if (selladas || enviadas || turnos) console.log(`Sincronización: ${selladas} DTE de contingencia, ${enviadas} ventas, ${turnos} cierres, ${bitacora} bitácora, ${lecturas} cámara`);
    } catch (e) {
      console.error('Sincronización:', e instanceof Error ? e.message : e);
    }
  };
  setInterval(ciclo, Number(process.env.SYNC_SEGUNDOS ?? 60) * 1000);
  // Tarifas, usuarios y datos del parqueo: cada 2 minutos, para que una baja o un cambio de tarifa llegue pronto.
  setInterval(() => void caja.actualizarCatalogos(), 2 * 60_000);
  void ciclo();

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

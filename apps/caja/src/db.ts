import type { DatabaseSync } from 'node:sqlite';

export type Db = DatabaseSync;

// Se carga en tiempo de ejecución para que las herramientas de prueba no intenten empaquetarlo.
const sqlite = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite');

const ESQUEMA = `
CREATE TABLE IF NOT EXISTS config (clave TEXT PRIMARY KEY, valor TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS correlativos (clave TEXT PRIMARY KEY, valor INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS turnos (
  id TEXT PRIMARY KEY,
  cajero TEXT NOT NULL,
  fondo_c INTEGER NOT NULL,
  abierto_en TEXT NOT NULL,
  cerrado_en TEXT,
  declarado_c INTEGER,
  diferencia_c INTEGER,
  autorizado_por TEXT
);
CREATE TABLE IF NOT EXISTS boletos (
  numero TEXT PRIMARY KEY,
  placa TEXT NOT NULL,
  tipo TEXT NOT NULL,
  entrada TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'dentro',
  turno_id TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS boletos_estado ON boletos (estado, placa);
CREATE TABLE IF NOT EXISTS ventas (
  id TEXT PRIMARY KEY,
  boleto TEXT NOT NULL,
  placa TEXT NOT NULL,
  tipo TEXT NOT NULL,
  entrada TEXT NOT NULL,
  salida TEXT NOT NULL,
  boleto_perdido INTEGER NOT NULL,
  total_c INTEGER NOT NULL,
  gravada_c INTEGER NOT NULL,
  iva_c INTEGER NOT NULL,
  lineas TEXT NOT NULL,
  turno_id TEXT NOT NULL,
  cajero TEXT NOT NULL,
  dte_estado TEXT NOT NULL,
  numero_control TEXT NOT NULL,
  codigo_generacion TEXT NOT NULL,
  sello TEXT,
  sincronizada INTEGER NOT NULL DEFAULT 0,
  creada_en TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ventas_turno ON ventas (turno_id);
CREATE INDEX IF NOT EXISTS ventas_pendientes ON ventas (sincronizada, dte_estado);
-- La cola de contingencia se consulta en cada refresco de la caja: sin este índice recorre todas las ventas del año.
CREATE INDEX IF NOT EXISTS ventas_estado_dte ON ventas (dte_estado, creada_en);
CREATE TABLE IF NOT EXISTS bitacora (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  momento TEXT NOT NULL,
  usuario TEXT NOT NULL,
  accion TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS movimientos (
  id TEXT PRIMARY KEY,
  turno_id TEXT NOT NULL,
  tipo TEXT NOT NULL,
  monto_c INTEGER NOT NULL,
  concepto TEXT NOT NULL,
  usuario TEXT NOT NULL,
  autorizado_por TEXT,
  momento TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS movimientos_turno ON movimientos (turno_id);
CREATE TABLE IF NOT EXISTS eventos (
  id TEXT PRIMARY KEY,
  tipo TEXT NOT NULL,
  momento TEXT NOT NULL,
  usuario TEXT NOT NULL,
  autorizado_por TEXT,
  monto_c INTEGER,
  detalle TEXT NOT NULL,
  sincronizado INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS camaras (
  id TEXT PRIMARY KEY,
  camara TEXT NOT NULL,
  placa TEXT NOT NULL,
  momento TEXT NOT NULL,
  sincronizada INTEGER NOT NULL DEFAULT 0
);
`;

/** Abre (o crea) la base local de la caja. Usa ":memory:" en pruebas. */
export function abrirDb(ruta: string): Db {
  const db = new sqlite.DatabaseSync(ruta);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
  db.exec(ESQUEMA);
  // Columnas agregadas después de la primera versión.
  for (const alter of [
    'ALTER TABLE turnos ADD COLUMN sincronizado INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE bitacora ADD COLUMN sincronizada INTEGER NOT NULL DEFAULT 0',
    // Pago con tarjeta: forma de pago y datos del voucher (nunca el número completo de la tarjeta).
    "ALTER TABLE ventas ADD COLUMN forma_pago TEXT NOT NULL DEFAULT 'efectivo'",
    'ALTER TABLE ventas ADD COLUMN tarjeta TEXT',
    // Operación diaria: dueño del turno, arqueo, fondo que queda, justificación y cierre remoto.
    'ALTER TABLE turnos ADD COLUMN usuario TEXT',
    'ALTER TABLE turnos ADD COLUMN fondo_queda_c INTEGER',
    'ALTER TABLE turnos ADD COLUMN arqueo TEXT',
    'ALTER TABLE turnos ADD COLUMN justificacion TEXT',
    'ALTER TABLE turnos ADD COLUMN cerrado_por TEXT',
    // Boletos anulados, depurados o corregidos; abonados.
    'ALTER TABLE boletos ADD COLUMN motivo TEXT',
    'ALTER TABLE boletos ADD COLUMN autorizado_por TEXT',
    'ALTER TABLE boletos ADD COLUMN abonado TEXT',
    // Ventas: descuento, crédito fiscal, pago mixto y anulación.
    'ALTER TABLE ventas ADD COLUMN subtotal_c INTEGER',
    'ALTER TABLE ventas ADD COLUMN descuento TEXT',
    "ALTER TABLE ventas ADD COLUMN tipo_dte TEXT NOT NULL DEFAULT '01'",
    'ALTER TABLE ventas ADD COLUMN cliente TEXT',
    'ALTER TABLE ventas ADD COLUMN monto_tarjeta_c INTEGER',
    'ALTER TABLE ventas ADD COLUMN anulada INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE ventas ADD COLUMN anulacion TEXT',
  ]) {
    try {
      db.exec(alter);
    } catch {
      // ya existe
    }
  }
  return db;
}

/** Ejecuta una función dentro de una transacción. */
export function transaccion<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function siguienteCorrelativo(db: Db, clave: string): number {
  db.prepare('INSERT INTO correlativos (clave, valor) VALUES (?, 0) ON CONFLICT (clave) DO NOTHING').run(clave);
  db.prepare('UPDATE correlativos SET valor = valor + 1 WHERE clave = ?').run(clave);
  const r = db.prepare('SELECT valor FROM correlativos WHERE clave = ?').get(clave) as { valor: number };
  return r.valor;
}

/**
 * Copia consistente de la base local (VACUUM INTO) y borra copias de más de `diasRetencion` días.
 * Devuelve la ruta del respaldo.
 */
export function respaldar(db: Db, carpeta: string, diasRetencion = 90, ahora = new Date()): string {
  const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs');
  const path = process.getBuiltinModule('node:path') as typeof import('node:path');
  fs.mkdirSync(carpeta, { recursive: true });
  const sello = ahora.toISOString().replace(/[:.]/g, '-');
  const destino = path.join(carpeta, `caja-${sello}.sqlite`);
  db.prepare('VACUUM INTO ?').run(destino);
  const limite = ahora.getTime() - diasRetencion * 86_400_000;
  for (const f of fs.readdirSync(carpeta)) {
    const ruta = path.join(carpeta, f);
    if (f.startsWith('caja-') && f.endsWith('.sqlite') && fs.statSync(ruta).mtimeMs < limite) fs.rmSync(ruta);
  }
  return destino;
}

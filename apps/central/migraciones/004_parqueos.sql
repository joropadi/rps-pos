-- Parqueos administrados desde el panel. Cada uno es un establecimiento de Hacienda con su punto de venta.
CREATE TABLE parqueos (
  id TEXT PRIMARY KEY,
  nombre TEXT NOT NULL,
  establecimiento TEXT NOT NULL,
  punto_venta TEXT NOT NULL,
  direccion TEXT NOT NULL,
  telefono TEXT NOT NULL DEFAULT '',
  horario TEXT NOT NULL,
  capacidad INTEGER NOT NULL,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  orden INTEGER NOT NULL DEFAULT 0,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Cajas creadas en el panel. Solo se guarda el hash de su clave; la clave se muestra una vez al crearla.
CREATE TABLE cajas (
  id TEXT PRIMARY KEY,
  parqueo_id TEXT NOT NULL,
  sal TEXT NOT NULL,
  hash TEXT NOT NULL,
  activa BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

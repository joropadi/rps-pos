-- Usuarios del panel y de las cajas. La baja es lógica: un usuario con transacciones no se elimina.
CREATE TABLE usuarios (
  usuario TEXT PRIMARY KEY,
  nombre TEXT NOT NULL,
  rol TEXT NOT NULL,
  parqueo_id TEXT,
  sal TEXT NOT NULL,
  hash TEXT NOT NULL,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Versiones de la tabla de tarifas. Cada boleto se cobra con la versión vigente a su hora de entrada.
CREATE TABLE tarifas (
  id SERIAL PRIMARY KEY,
  vigente_desde TIMESTAMPTZ NOT NULL,
  tabla TEXT NOT NULL,
  creado_por TEXT NOT NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Clientes de oficina: crédito fiscal, abonados, gobierno, personas naturales y sujetos excluidos.
CREATE TABLE clientes (
  id UUID PRIMARY KEY,
  nombre TEXT NOT NULL,
  tipo TEXT NOT NULL,
  nit TEXT NOT NULL,
  nrc TEXT NOT NULL DEFAULT '',
  correo TEXT NOT NULL DEFAULT '',
  direccion TEXT NOT NULL DEFAULT '',
  abonado BOOLEAN NOT NULL DEFAULT FALSE,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Documentos emitidos en oficina: CCF (03), factura (01), nota de crédito (05) y sujeto excluido (14).
CREATE TABLE documentos (
  id UUID PRIMARY KEY,
  tipo TEXT NOT NULL,
  parqueo_id TEXT NOT NULL,
  cliente_id UUID NOT NULL,
  cliente_nombre TEXT NOT NULL,
  cliente_nit TEXT NOT NULL,
  cliente_nrc TEXT NOT NULL DEFAULT '',
  descripcion TEXT NOT NULL,
  cantidad NUMERIC(10, 2) NOT NULL,
  precio_unitario NUMERIC(12, 2) NOT NULL,
  subtotal NUMERIC(12, 2) NOT NULL,
  iva NUMERIC(12, 2) NOT NULL,
  total NUMERIC(12, 2) NOT NULL,
  documento_relacionado TEXT,
  numero_control TEXT NOT NULL,
  codigo_generacion TEXT NOT NULL,
  sello TEXT,
  estado TEXT NOT NULL,
  emitido_por TEXT NOT NULL,
  emitido_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  transmitido_en TIMESTAMPTZ
);
CREATE INDEX documentos_emitido ON documentos (emitido_en);

-- Bitácora de acciones sensibles del panel y de las cajas.
CREATE TABLE bitacora (
  id TEXT PRIMARY KEY,
  momento TIMESTAMPTZ NOT NULL,
  origen TEXT NOT NULL,
  parqueo_id TEXT,
  usuario TEXT NOT NULL,
  accion TEXT NOT NULL
);
CREATE INDEX bitacora_momento ON bitacora (momento);

-- Lecturas de placa de las cámaras de entrada y salida, para el control de fugas.
CREATE TABLE camaras (
  id TEXT PRIMARY KEY,
  parqueo_id TEXT NOT NULL,
  caja_id TEXT NOT NULL,
  camara TEXT NOT NULL,
  placa TEXT NOT NULL,
  momento TIMESTAMPTZ NOT NULL
);
CREATE INDEX camaras_parqueo_momento ON camaras (parqueo_id, momento);

-- Último estado reportado por cada caja: turno abierto, cola de contingencia, conexión.
CREATE TABLE cajas_estado (
  caja_id TEXT PRIMARY KEY,
  parqueo_id TEXT NOT NULL,
  momento TIMESTAMPTZ NOT NULL,
  datos TEXT NOT NULL
);

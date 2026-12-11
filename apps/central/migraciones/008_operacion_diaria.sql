-- Seguridad de usuarios: cambio de contraseña obligatorio y bloqueo por intentos fallidos.
ALTER TABLE usuarios ADD COLUMN debe_cambiar BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE usuarios ADD COLUMN intentos_fallidos INTEGER NOT NULL DEFAULT 0;
ALTER TABLE usuarios ADD COLUMN bloqueado_hasta TIMESTAMPTZ;

-- Convenios con comercios y empresas (sellos o validaciones que descuentan el cobro).
CREATE TABLE convenios (
  id UUID PRIMARY KEY,
  nombre TEXT NOT NULL,
  tipo TEXT NOT NULL,
  valor NUMERIC(10, 2) NOT NULL,
  parqueos TEXT NOT NULL DEFAULT 'todos',
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Tarifas especiales por evento o feriado: monto fijo por tipo de vehículo.
CREATE TABLE eventos_tarifa (
  id UUID PRIMARY KEY,
  nombre TEXT NOT NULL,
  parqueos TEXT NOT NULL DEFAULT 'todos',
  desde TIMESTAMPTZ NOT NULL,
  hasta TIMESTAMPTZ NOT NULL,
  monto_por_tipo TEXT NOT NULL,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_por TEXT NOT NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Abonos (contratos de abonados): placas autorizadas, vigencia y cuota mensual.
CREATE TABLE abonos (
  id UUID PRIMARY KEY,
  cliente_id UUID NOT NULL,
  placas TEXT NOT NULL,
  parqueos TEXT NOT NULL DEFAULT 'todos',
  espacios INTEGER NOT NULL,
  precio NUMERIC(12, 2) NOT NULL,
  tipo_documento TEXT NOT NULL,
  descripcion TEXT NOT NULL,
  desde DATE NOT NULL,
  hasta DATE NOT NULL,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Ventas: descuentos, crédito fiscal en caja, pago mixto y anulación.
ALTER TABLE ventas ADD COLUMN subtotal NUMERIC(12, 2);
ALTER TABLE ventas ADD COLUMN descuento TEXT;
ALTER TABLE ventas ADD COLUMN tipo_dte TEXT NOT NULL DEFAULT '01';
ALTER TABLE ventas ADD COLUMN cliente TEXT;
ALTER TABLE ventas ADD COLUMN monto_tarjeta NUMERIC(12, 2);
ALTER TABLE ventas ADD COLUMN anulada BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE ventas ADD COLUMN anulada_en TIMESTAMPTZ;
ALTER TABLE ventas ADD COLUMN anulacion TEXT;

-- Turnos: movimientos de efectivo, arqueo, fondo que queda, justificación y revisión.
ALTER TABLE turnos ADD COLUMN retiros NUMERIC(12, 2) NOT NULL DEFAULT 0;
ALTER TABLE turnos ADD COLUMN ingresos NUMERIC(12, 2) NOT NULL DEFAULT 0;
ALTER TABLE turnos ADD COLUMN egresos NUMERIC(12, 2) NOT NULL DEFAULT 0;
ALTER TABLE turnos ADD COLUMN devoluciones NUMERIC(12, 2) NOT NULL DEFAULT 0;
ALTER TABLE turnos ADD COLUMN fondo_queda NUMERIC(12, 2);
ALTER TABLE turnos ADD COLUMN arqueo TEXT;
ALTER TABLE turnos ADD COLUMN justificacion TEXT;
ALTER TABLE turnos ADD COLUMN cerrado_por TEXT;
ALTER TABLE turnos ADD COLUMN revision_estado TEXT NOT NULL DEFAULT 'no_requiere';
ALTER TABLE turnos ADD COLUMN revisado_por TEXT;
ALTER TABLE turnos ADD COLUMN revisado_en TIMESTAMPTZ;
ALTER TABLE turnos ADD COLUMN comentario_revision TEXT;

-- Eventos de control que envían las cajas: anulaciones, depuraciones, cortesías, retiros, reimpresiones...
CREATE TABLE eventos_control (
  id TEXT PRIMARY KEY,
  caja_id TEXT NOT NULL,
  parqueo_id TEXT NOT NULL,
  tipo TEXT NOT NULL,
  momento TIMESTAMPTZ NOT NULL,
  usuario TEXT NOT NULL,
  autorizado_por TEXT,
  monto NUMERIC(12, 2),
  detalle TEXT NOT NULL
);
CREATE INDEX eventos_control_momento ON eventos_control (parqueo_id, momento);

-- Órdenes del panel para una caja (por ejemplo, cerrar un turno olvidado).
CREATE TABLE comandos_caja (
  id UUID PRIMARY KEY,
  caja_id TEXT NOT NULL,
  tipo TEXT NOT NULL,
  creado_por TEXT NOT NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ejecutado_en TIMESTAMPTZ
);

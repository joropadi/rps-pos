-- Cierre diario de cada parqueo: lo aprueba un supervisor o administrador cuando todos los turnos del día cuadran.
CREATE TABLE cierres_diarios (
  parqueo_id TEXT NOT NULL,
  fecha DATE NOT NULL,
  estado TEXT NOT NULL,
  resumen TEXT NOT NULL,
  comentario TEXT,
  aprobado_por TEXT NOT NULL,
  aprobado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reabierto_por TEXT,
  reabierto_en TIMESTAMPTZ,
  motivo_reapertura TEXT,
  PRIMARY KEY (parqueo_id, fecha)
);

-- Depósitos bancarios del efectivo de cada jornada.
CREATE TABLE depositos (
  id UUID PRIMARY KEY,
  parqueo_id TEXT NOT NULL,
  fecha DATE NOT NULL,
  banco TEXT NOT NULL,
  cuenta TEXT NOT NULL DEFAULT '',
  boleta TEXT NOT NULL,
  monto NUMERIC(12, 2) NOT NULL,
  fecha_deposito DATE NOT NULL,
  registrado_por TEXT NOT NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX depositos_dia ON depositos (parqueo_id, fecha);

-- Cierre de lote del terminal de tarjetas, para conciliar contra lo cobrado con tarjeta.
CREATE TABLE lotes_tarjeta (
  id UUID PRIMARY KEY,
  parqueo_id TEXT NOT NULL,
  fecha DATE NOT NULL,
  terminal TEXT NOT NULL,
  lote TEXT NOT NULL,
  monto NUMERIC(12, 2) NOT NULL,
  registrado_por TEXT NOT NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX lotes_dia ON lotes_tarjeta (parqueo_id, fecha);

-- Cierre de período mensual (AAAA-MM): bloquea cambios en documentos y cierres del mes.
CREATE TABLE periodos (
  periodo TEXT PRIMARY KEY,
  estado TEXT NOT NULL,
  cerrado_por TEXT,
  cerrado_en TIMESTAMPTZ,
  reabierto_por TEXT,
  reabierto_en TIMESTAMPTZ,
  motivo_reapertura TEXT
);

-- Abono que originó un documento de oficina (facturación mensual de abonados).
ALTER TABLE documentos ADD COLUMN abono_id UUID;
ALTER TABLE documentos ADD COLUMN periodo_abono TEXT;

-- Pagos recibidos de documentos de oficina (cuentas por cobrar).
CREATE TABLE cobros (
  id UUID PRIMARY KEY,
  documento_id UUID NOT NULL,
  fecha DATE NOT NULL,
  monto NUMERIC(12, 2) NOT NULL,
  forma TEXT NOT NULL,
  referencia TEXT NOT NULL DEFAULT '',
  registrado_por TEXT NOT NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX cobros_documento ON cobros (documento_id);

-- Cuentas contables de la partida mensual (el contador las ajusta en el panel).
CREATE TABLE cuentas_contables (
  concepto TEXT PRIMARY KEY,
  cuenta TEXT NOT NULL,
  nombre TEXT NOT NULL
);
INSERT INTO cuentas_contables (concepto, cuenta, nombre) VALUES
  ('efectivo', '110101', 'Caja general'),
  ('tarjetas', '110301', 'Tarjetas de crédito y débito por liquidar'),
  ('clientes', '110401', 'Cuentas por cobrar clientes'),
  ('ingresos', '510101', 'Ingresos por servicio de estacionamiento'),
  ('iva_debito', '210601', 'IVA débito fiscal'),
  ('devoluciones', '510102', 'Rebajas y devoluciones sobre ventas'),
  ('faltantes', '610901', 'Faltantes de caja'),
  ('sobrantes', '520901', 'Sobrantes de caja'),
  ('servicios_excluidos', '610501', 'Servicios de sujetos excluidos'),
  ('cuentas_por_pagar', '210101', 'Cuentas por pagar');

-- Alertas operativas (caja sin conexión, contingencia, diferencias, parqueo lleno, turno largo).
CREATE TABLE alertas (
  id UUID PRIMARY KEY,
  clave TEXT NOT NULL,
  tipo TEXT NOT NULL,
  nivel TEXT NOT NULL,
  parqueo_id TEXT,
  mensaje TEXT NOT NULL,
  creada_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actualizada_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resuelta_en TIMESTAMPTZ,
  atendida_por TEXT,
  atendida_en TIMESTAMPTZ,
  comentario TEXT,
  notificada TEXT
);
CREATE INDEX alertas_clave ON alertas (clave);

-- Seguimiento de posibles fugas detectadas por cámara.
CREATE TABLE casos_fuga (
  clave TEXT PRIMARY KEY,
  parqueo_id TEXT NOT NULL,
  placa TEXT NOT NULL,
  estado TEXT NOT NULL,
  resultado TEXT,
  comentario TEXT,
  actualizado_por TEXT NOT NULL,
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

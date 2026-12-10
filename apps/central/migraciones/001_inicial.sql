-- Ventas sincronizadas desde las cajas. El id lo genera la caja (UUID) para que
-- reenviar un lote no duplique ventas.
CREATE TABLE ventas (
  id UUID PRIMARY KEY,
  parqueo_id TEXT NOT NULL,
  caja_id TEXT NOT NULL,
  boleto TEXT NOT NULL,
  placa TEXT NOT NULL,
  tipo_vehiculo TEXT NOT NULL,
  entrada TIMESTAMPTZ NOT NULL,
  salida TIMESTAMPTZ NOT NULL,
  fecha_operacion DATE NOT NULL,
  boleto_perdido BOOLEAN NOT NULL DEFAULT FALSE,
  total NUMERIC(10, 2) NOT NULL,
  gravada NUMERIC(10, 2) NOT NULL,
  iva NUMERIC(10, 2) NOT NULL,
  total_calculado NUMERIC(10, 2) NOT NULL,
  observada BOOLEAN NOT NULL DEFAULT FALSE,
  forma_pago TEXT NOT NULL DEFAULT 'efectivo',
  cajero TEXT NOT NULL,
  dte_numero_control TEXT,
  dte_codigo_generacion TEXT,
  dte_sello TEXT,
  dte_estado TEXT NOT NULL DEFAULT 'pendiente',
  recibida_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX ventas_parqueo_fecha ON ventas (parqueo_id, fecha_operacion);
CREATE INDEX ventas_dte_estado ON ventas (dte_estado);

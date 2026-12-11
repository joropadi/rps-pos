-- Marca permanente de las ventas emitidas en contingencia y cuándo se transmitieron.
ALTER TABLE ventas ADD COLUMN emitida_en_contingencia BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE ventas ADD COLUMN transmitida_en TIMESTAMPTZ;

-- Cierres de caja enviados por cada caja al terminar el turno.
CREATE TABLE turnos (
  id UUID PRIMARY KEY,
  parqueo_id TEXT NOT NULL,
  caja_id TEXT NOT NULL,
  cajero TEXT NOT NULL,
  abierto_en TIMESTAMPTZ NOT NULL,
  cerrado_en TIMESTAMPTZ NOT NULL,
  fecha_operacion DATE NOT NULL,
  fondo NUMERIC(10, 2) NOT NULL,
  documentos INTEGER NOT NULL,
  total_ventas NUMERIC(10, 2) NOT NULL,
  declarado NUMERIC(10, 2) NOT NULL,
  diferencia NUMERIC(10, 2) NOT NULL,
  contingencia_traspasada INTEGER NOT NULL DEFAULT 0,
  autorizado_por TEXT,
  recibido_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX turnos_parqueo_fecha ON turnos (parqueo_id, fecha_operacion);

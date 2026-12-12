-- Cámaras de lectura de placas: una por caja y carril. La caja descarga su configuración con los catálogos
-- y la usa al iniciar el lector de placas. La contraseña de una cámara IP no se guarda aquí: vive en la caja (CAMARA_CLAVE).
CREATE TABLE camaras_config (
  id TEXT PRIMARY KEY,
  parqueo_id TEXT NOT NULL,
  caja_id TEXT NOT NULL,
  carril TEXT NOT NULL,
  nombre TEXT NOT NULL,
  fuente TEXT NOT NULL,
  dispositivo INTEGER,
  url TEXT,
  usuario TEXT,
  votos INTEGER NOT NULL DEFAULT 3,
  confianza NUMERIC(4, 2) NOT NULL DEFAULT 0.60,
  activa BOOLEAN NOT NULL DEFAULT TRUE,
  actualizada_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actualizada_por TEXT
);
CREATE INDEX camaras_config_caja ON camaras_config (caja_id);

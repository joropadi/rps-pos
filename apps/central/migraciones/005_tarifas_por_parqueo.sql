-- Tarifas por parqueo. Una versión con parqueo_id NULL aplica a todos los parqueos;
-- para cada boleto rige la versión más reciente (general o de su parqueo) vigente a su hora de entrada.
ALTER TABLE tarifas ADD COLUMN parqueo_id TEXT;

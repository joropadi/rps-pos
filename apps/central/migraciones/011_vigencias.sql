-- Convenios con vigencia: empiezan y terminan solos en la fecha pactada (sin fechas, rigen mientras estén activos).
ALTER TABLE convenios ADD COLUMN vigente_desde DATE;
ALTER TABLE convenios ADD COLUMN vigente_hasta DATE;

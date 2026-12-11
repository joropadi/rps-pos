-- Pago con tarjeta de crédito o débito en caja: datos del voucher (marca, últimos 4 dígitos y autorización).
-- Nunca se guarda el número completo de la tarjeta.
ALTER TABLE ventas ADD COLUMN tarjeta TEXT;
ALTER TABLE turnos ADD COLUMN total_efectivo NUMERIC(12, 2);
ALTER TABLE turnos ADD COLUMN total_tarjeta NUMERIC(12, 2);

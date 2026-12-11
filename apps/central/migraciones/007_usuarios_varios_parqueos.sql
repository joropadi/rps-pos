-- Un usuario puede tener varios parqueos (por ejemplo, un cajero que rota entre La Octava y Cruz Roja).
-- 'todos' = todos los parqueos; si no, una lista JSON de identificadores. Reemplaza a parqueo_id, que queda solo por compatibilidad.
ALTER TABLE usuarios ADD COLUMN parqueos TEXT;

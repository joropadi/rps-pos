import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Pool } from 'pg';

export const POOL = Symbol('POOL');

export const CARPETA_MIGRACIONES = join(__dirname, '..', '..', 'migraciones');

/** Aplica en orden los archivos .sql de migraciones que aún no se han aplicado. */
export async function migrar(pool: Pool, carpeta = CARPETA_MIGRACIONES): Promise<string[]> {
  await pool.query(
    'CREATE TABLE IF NOT EXISTS schema_migraciones (nombre TEXT PRIMARY KEY, aplicada_en TIMESTAMPTZ NOT NULL DEFAULT NOW())',
  );
  const hechas = new Set((await pool.query<{ nombre: string }>('SELECT nombre FROM schema_migraciones')).rows.map((r) => r.nombre));
  const aplicadas: string[] = [];
  for (const nombre of readdirSync(carpeta).filter((f) => f.endsWith('.sql')).sort()) {
    if (hechas.has(nombre)) continue;
    await pool.query(readFileSync(join(carpeta, nombre), 'utf8'));
    await pool.query('INSERT INTO schema_migraciones (nombre) VALUES ($1)', [nombre]);
    aplicadas.push(nombre);
  }
  return aplicadas;
}

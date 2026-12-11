// Genera "sal|hash" de una clave para CAJA_USUARIOS.
// Uso: node scripts/hash-clave.mjs "<clave>"
import { randomBytes, scryptSync } from 'node:crypto';

const clave = process.argv[2];
if (!clave) {
  console.error('Indique la clave.');
  process.exit(1);
}
const sal = randomBytes(16).toString('hex');
console.log(`${sal}|${scryptSync(clave, sal, 32).toString('hex')}`);

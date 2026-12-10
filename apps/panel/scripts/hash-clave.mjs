// Genera la entrada sal:hash de una clave para PANEL_USUARIOS.
// Uso: npm run hash-clave -w @rps/panel -- "<clave>"
import { randomBytes, scryptSync } from 'node:crypto';

const clave = process.argv[2];
if (!clave || clave.length < 8) {
  console.error('Indique una clave de al menos 8 caracteres.');
  process.exit(1);
}
const sal = randomBytes(16).toString('hex');
console.log(`${sal}:${scryptSync(clave, sal, 32).toString('hex')}`);

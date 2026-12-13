#!/usr/bin/env node
// Arranca la demo completa en una computadora con Windows, macOS o Linux: API central (base en memoria
// y DTE simulado), cajas de La Octava y Cruz Roja y panel de reportes. Ctrl+C o cerrar la ventana detiene todo.
//
//   node scripts/iniciar-demo.mjs            (Windows: doble clic en scripts\Iniciar demo RPS.cmd)
//   node scripts/iniciar-demo.mjs --prueba   arranca, verifica que todo responde y se detiene
//
// Caja La Octava: http://127.0.0.1:8080  (alopez, cmendez, jrivas, sgomez o admin; contraseña 1234)
// Caja Cruz Roja: http://127.0.0.1:8081  (mperez, jrivas, sgomez o admin)
// Panel: http://127.0.0.1:3001  (admin, sgomez o lherrera, contraseña 1234)
// Cámara de placas: scripts/iniciar-camara.mjs en otra ventana.
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEMO = join(RAIZ, '.demo');
const LOGS = join(DEMO, 'logs');
const PRUEBA = process.argv.includes('--prueba');
const WIN = process.platform === 'win32';
mkdirSync(LOGS, { recursive: true });
process.chdir(RAIZ);

const salir = (msg) => {
  console.error(`\nERROR: ${msg}`);
  process.exit(1);
};

console.log('== Sistema POS Republic Parking · demo local ==');

// 1. Node.js 22.13 o superior (la caja usa el SQLite integrado de Node)
const [ma, mi] = process.versions.node.split('.').map(Number);
if (!(ma > 22 || (ma === 22 && mi >= 13))) salir(`Se necesita Node.js 22.13 o superior; tiene ${process.version}. Actualícelo desde https://nodejs.org`);
console.log(`Node.js ${process.version} · ${process.platform}`);

const npm = (args) => execFileSync(WIN ? 'npm.cmd' : 'npm', args, { stdio: 'inherit', shell: WIN });

// 2. Dependencias (solo la primera vez o si cambiaron)
const mtime = (p) => (existsSync(p) ? statSync(p).mtimeMs : 0);
if (!existsSync('node_modules') || mtime('package-lock.json') > mtime(join('node_modules', '.package-lock.json'))) {
  console.log('Instalando dependencias (la primera vez tarda unos minutos)...');
  npm(['ci', '--no-audit', '--no-fund']);
}

// 3. Compilación (si falta o si el código cambió desde la última vez)
const MARCA = join(DEMO, 'compilado');
const STANDALONE = join('apps', 'panel', '.next', 'standalone', 'apps', 'panel');
const masNuevo = (dir, t) => {
  if (!existsSync(dir)) return false;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory() ? masNuevo(p, t) : statSync(p).mtimeMs > t) return true;
  }
  return false;
};
const fuentes = ['packages/tarifas/src', 'apps/caja/src', 'apps/caja/public', 'apps/central/src', 'apps/central/migraciones', 'apps/central/scripts', 'apps/panel/src', 'apps/panel/public'];
const tMarca = mtime(MARCA);
if (!tMarca || !existsSync(join(STANDALONE, 'server.js')) || fuentes.some((d) => masNuevo(d, tMarca))) {
  console.log('Compilando...');
  process.env.NEXT_TELEMETRY_DISABLED = '1';
  npm(['run', 'build']);
  writeFileSync(MARCA, new Date().toISOString());
}
rmSync(join(STANDALONE, 'public'), { recursive: true, force: true });
rmSync(join(STANDALONE, '.next', 'static'), { recursive: true, force: true });
cpSync(join('apps', 'panel', 'public'), join(STANDALONE, 'public'), { recursive: true });
cpSync(join('apps', 'panel', '.next', 'static'), join(STANDALONE, '.next', 'static'), { recursive: true });

// 4. Credenciales de demo (se generan una vez)
const hash = (script, clave) => execFileSync(process.execPath, [script, clave], { encoding: 'utf8' }).trim();
if (!existsSync(join(DEMO, 'usuarios'))) {
  writeFileSync(join(DEMO, 'usuarios'), `admin:${hash('apps/panel/scripts/hash-clave.mjs', 'Clave-Demo-2026')}\n`);
  writeFileSync(join(DEMO, 'secreto'), execFileSync(process.execPath, ['-e', 'console.log(require("crypto").randomBytes(32).toString("hex"))'], { encoding: 'utf8' }));
}
const cajaUs = join(DEMO, 'caja-usuarios');
if (!existsSync(cajaUs) || !readFileSync(cajaUs, 'utf8').includes('sgomez')) {
  const L = ['alopez|Ana López|Cajero', 'cmendez|Carlos Méndez|Cajero', 'jrivas|José Rivas|Cajero', 'sgomez|Sandra Gómez|Supervisor', 'admin|Administrador RPS|Administrador'];
  writeFileSync(cajaUs, L.map((u) => `${u}|${hash('apps/caja/scripts/hash-clave.mjs', '1234')}`).join(';'));
}

// 5. Puertos libres
const libre = (puerto) =>
  new Promise((ok) => {
    const s = createServer();
    s.once('error', () => ok(false));
    s.listen(puerto, '127.0.0.1', () => s.close(() => ok(true)));
  });
for (const p of [3000, 3001, 8080, 8081]) {
  if (!(await libre(p))) salir(`El puerto ${p} ya está en uso. Cierre la otra demo o el programa que lo usa.`);
}

// 6. Servicios
const hijos = [];
const detener = () => {
  for (const h of hijos) {
    try {
      if (WIN) execFileSync('taskkill', ['/pid', String(h.pid), '/T', '/F'], { stdio: 'ignore' });
      else h.kill();
    } catch {}
  }
};
process.on('SIGINT', () => {
  console.log('\nDeteniendo...');
  detener();
  process.exit(0);
});
process.on('SIGTERM', () => {
  detener();
  process.exit(0);
});
process.on('exit', detener);

const iniciar = (nombre, args, cwd, env) => {
  const log = createWriteStream(join(LOGS, `${nombre}.log`));
  const h = spawn(process.execPath, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  h.stdout.pipe(log);
  h.stderr.pipe(log);
  h.on('exit', (c) => {
    if (c && !PRUEBA) console.error(`\n${nombre} se detuvo (código ${c}). Revise .demo/logs/${nombre}.log`);
  });
  hijos.push(h);
  return h;
};
const responde = async (url) => {
  try {
    return (await fetch(url)).status < 500;
  } catch {
    return false;
  }
};
const esperar = async (url, seg) => {
  for (let i = 0; i < seg; i++) {
    if (await responde(url)) return true;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
};

console.log('Cargando 3 meses de datos de demo en la API central (1 a 2 minutos)...');
iniciar('central', ['scripts/dev-memoria.js'], join(RAIZ, 'apps', 'central'), { PORT: '3000' });
if (!(await esperar('http://127.0.0.1:3000/api/v1/salud', 240))) salir('La API central no arrancó. Revise .demo/logs/central.log');

const caja = (nombre, puerto, extra) =>
  iniciar(nombre, ['--disable-warning=ExperimentalWarning', 'dist/main.js'], join(RAIZ, 'apps', 'caja'), {
    CENTRAL_URL: 'http://127.0.0.1:3000',
    TOKEN_CAMARA: 'demo',
    MODO_DEMO: 'true',
    CLAVE_DEMO: '1234',
    SYNC_SEGUNDOS: '15',
    PUERTO: String(puerto),
    // Botón «Iniciar lector de placas» de la caja.
    LPR_LANZADOR: join(RAIZ, 'scripts', 'iniciar-camara.mjs'),
    ...extra,
  });
caja('caja', 8080, {
  PARQUEO: 'octava', CAJA_ID: 'octava-1', CAJA_CLAVE: 'local-octava', SECRETO_QR: 'demo-secreto',
  CAJA_USUARIOS: readFileSync(cajaUs, 'utf8'),
  DB_RUTA: join(DEMO, 'caja.sqlite'), IMPRESORA: `archivo:${join(DEMO, 'impresiones.txt')}`, RESPALDOS_DIR: join(DEMO, 'respaldos'),
  LPR_PUERTO: '8090', LPR_QR_PUERTO: '8094', LPR_LOG: join(DEMO, 'logs', 'camara.log'),
});
// Segunda caja: Cruz Roja. José Rivas (jrivas) puede entrar a las dos.
caja('caja-cruzroja', 8081, {
  PARQUEO: 'cruzroja', CAJA_ID: 'cruzroja-1', CAJA_CLAVE: 'local-cruz', SECRETO_QR: 'demo-secreto-cruz',
  DB_RUTA: join(DEMO, 'caja-cruzroja.sqlite'), IMPRESORA: `archivo:${join(DEMO, 'impresiones-cruzroja.txt')}`, RESPALDOS_DIR: join(DEMO, 'respaldos-cruzroja'),
  LPR_PUERTO: '8092', LPR_QR_PUERTO: '8095', LPR_LOG: join(DEMO, 'logs', 'camara-cruzroja.log'),
});
iniciar('panel', [join(RAIZ, STANDALONE, 'server.js')], RAIZ, {
  PORT: '3001', HOSTNAME: '127.0.0.1', CENTRAL_URL: 'http://127.0.0.1:3000', CENTRAL_ADMIN_KEY: 'local-admin',
  // Secreto nuevo en cada arranque: al reiniciar la demo el panel vuelve a pedir inicio de sesión.
  SESION_SECRETO: randomBytes(32).toString('hex'), PANEL_USUARIOS: readFileSync(join(DEMO, 'usuarios'), 'utf8').trim(),
  MODO_DEMO: 'true', CLAVE_DEMO: '1234',
});

const urls = { 'Caja La Octava': 'http://127.0.0.1:8080', 'Caja Cruz Roja': 'http://127.0.0.1:8081', Panel: 'http://127.0.0.1:3001' };
for (const [n, u] of Object.entries(urls)) {
  if (!(await esperar(u, 90))) salir(`${n} no respondió en ${u}. Revise .demo/logs/`);
}

if (PRUEBA) {
  console.log('Prueba correcta: la central, las dos cajas y el panel responden.');
  detener();
  process.exit(0);
}

console.log(`
Listo:
  Caja La Octava: http://127.0.0.1:8080   (alopez, cmendez, jrivas, sgomez o admin; contraseña 1234)
  Caja Cruz Roja: http://127.0.0.1:8081   (mperez, jrivas, sgomez o admin; contraseña 1234)
  Panel: http://127.0.0.1:3001   (admin = administración, sgomez = supervisora, lherrera = oficina; contraseña 1234)
  Autorizaciones en caja: usuario y contraseña de sgomez o admin.
  Cámara de placas: en otra ventana, ${WIN ? 'doble clic en scripts\\Iniciar camara de placas.cmd' : './scripts/iniciar-camara.sh'}
  Tiquetes impresos: .demo/impresiones.txt   Registros: .demo/logs/

La API central usa base en memoria con 3 meses de datos ficticios; lo que registre se borra al detener la demo.
Deje esta ventana abierta. Ctrl+C o cerrar la ventana detiene todo.`);

const abrir = (url) => {
  const [cmd, args] = WIN ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch {}
};
abrir('http://127.0.0.1:8080');
abrir('http://127.0.0.1:3001');
await new Promise(() => {});

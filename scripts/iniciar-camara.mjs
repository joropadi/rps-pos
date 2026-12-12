#!/usr/bin/env node
// Lectura de placas con la cámara de la laptop para la caja de la demo (Windows, macOS o Linux).
// Abra antes la demo. La cámara se activa en el navegador (Chrome, Edge o Safari).
//
//   node scripts/iniciar-camara.mjs                        cámara de la laptop -> caja La Octava, entrada
//   node scripts/iniciar-camara.mjs --camara salida
//   node scripts/iniciar-camara.mjs --caja http://127.0.0.1:8081           caja Cruz Roja
//   node scripts/iniciar-camara.mjs --fuente 0                             cámara leída por Python (USB)
//   node scripts/iniciar-camara.mjs --fuente rtsp://usuario:clave@ip/stream   cámara IP del parqueo
//   node scripts/iniciar-camara.mjs --imagen foto.jpg --anotada salida.jpg     prueba con una foto
//   node scripts/iniciar-camara.mjs --celular                              usar la cámara del celular (misma red Wi-Fi)
//
// Windows: doble clic en scripts\Iniciar camara de placas.cmd. macOS: Iniciar cámara de placas.command.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createConnection, createServer } from 'node:net';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';
const VENV = join(RAIZ, '.demo', 'lpr-venv');
const PY = WIN ? join(VENV, 'Scripts', 'python.exe') : join(VENV, 'bin', 'python');
const REQ = join(RAIZ, 'apps', 'lpr', 'requirements.txt');
const PUERTO = process.env.LPR_PUERTO || '8090';
// --sin-abrir: no abre la página del lector (la usa la caja cuando lo inicia desde su botón).
const sinAbrir = process.argv.includes('--sin-abrir');
const args = process.argv.slice(2).filter((a) => a !== '--sin-abrir');
mkdirSync(join(RAIZ, '.demo', 'logs'), { recursive: true });
const LOG = join(RAIZ, '.demo', 'logs', 'camara.log');
const log = (m) => {
  console.log(m);
  appendFileSync(LOG, m + '\n');
};
const falla = (m) => {
  log(`\nERROR: ${m}\nDetalle en .demo/logs/camara.log`);
  process.exit(1);
};

log(`== Cámara de placas · Republic Parking · ${new Date().toLocaleString('es-SV')} ==`);

// 1. uv: instala y administra su propio Python 3.12 (no depende del Python de la computadora)
const ejecutable = (cmd) => spawnSync(cmd, ['--version'], { stdio: 'ignore', shell: false }).status === 0;
const candidatos = () => [
  'uv',
  join(homedir(), '.local', 'bin', WIN ? 'uv.exe' : 'uv'),
  join(homedir(), '.cargo', 'bin', WIN ? 'uv.exe' : 'uv'),
];
let UV = candidatos().find(ejecutable);
if (!UV) {
  log('Instalando uv (administrador de Python, una sola vez)...');
  const r = WIN
    ? spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'ByPass', '-Command', 'irm https://astral.sh/uv/install.ps1 | iex'], { stdio: 'inherit' })
    : spawnSync('sh', ['-c', 'curl -LsSf https://astral.sh/uv/install.sh | sh'], { stdio: 'inherit' });
  if (r.status !== 0) falla('No se pudo instalar uv. Revise la conexión a internet.');
  UV = candidatos().find(ejecutable);
  if (!UV) falla('uv no quedó instalado.');
}

// 2. Python 3.12 y la librería de placas (solo la primera vez o si cambian los requisitos)
const MARCA = join(VENV, '.instalado');
if (!existsSync(PY) || !existsSync(MARCA) || statSync(REQ).mtimeMs > statSync(MARCA).mtimeMs) {
  log('Preparando Python 3.12 y fast-alpr (solo la primera vez, 1 a 3 minutos)...');
  rmSync(VENV, { recursive: true, force: true });
  if (spawnSync(UV, ['venv', '--python', '3.12', VENV], { stdio: 'inherit' }).status !== 0) falla('No se pudo preparar Python 3.12.');
  if (spawnSync(UV, ['pip', 'install', '--python', PY, '-r', REQ], { stdio: 'inherit' }).status !== 0) falla('No se pudo instalar la librería de placas.');
  writeFileSync(MARCA, new Date().toISOString());
}

const abrir = (url) => {
  const [cmd, a] = WIN ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    spawn(cmd, a, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch {}
};
const responde = async (url) => {
  try {
    await fetch(url);
    return true;
  } catch {
    return false;
  }
};
const conImagen = args.includes('--imagen');

// 3. Puerto libre y caja
if (!conImagen) {
  const libre = await new Promise((ok) => {
    const s = createServer();
    s.once('error', () => ok(false));
    s.listen(Number(PUERTO), '127.0.0.1', () => s.close(() => ok(true)));
  });
  if (!libre) {
    log('La cámara de placas ya está abierta en otra ventana' + (sinAbrir ? '.' : ': se abre su página.'));
    if (!sinAbrir) abrir(`http://127.0.0.1:${PUERTO}`);
    process.exit(0);
  }
  const iCaja = args.indexOf('--caja');
  const caja = iCaja >= 0 ? args[iCaja + 1] : process.env.CAJA_URL || 'http://127.0.0.1:8080';
  if (!(await responde(caja))) log(`Aviso: la caja no responde en ${caja}. Las placas se leen igual, pero no llegarán a la caja hasta que abra la demo.`);
}

// 4. Servicio; la página se abre cuando responde (no en la prueba con foto)
const hijo = spawn(PY, ['-m', 'lpr.servicio', '--puerto', PUERTO, ...args], { cwd: join(RAIZ, 'apps', 'lpr'), stdio: ['inherit', 'pipe', 'pipe'] });
for (const s of [hijo.stdout, hijo.stderr]) {
  s.on('data', (d) => {
    process.stdout.write(d);
    appendFileSync(LOG, d);
  });
}
// Con --celular la página usa HTTPS con certificado propio: se revisa que el puerto acepte conexiones.
const celular = args.includes('--celular');
const escucha = (puerto) =>
  new Promise((ok) => {
    const s = createConnection({ host: '127.0.0.1', port: Number(puerto) }, () => {
      s.end();
      ok(true);
    });
    s.on('error', () => ok(false));
  });
if (!conImagen && !sinAbrir) {
  (async () => {
    for (let i = 0; i < 120; i++) {
      if (celular ? await escucha(PUERTO) : await responde(`http://127.0.0.1:${PUERTO}/lecturas`)) return celular ? undefined : abrir(`http://127.0.0.1:${PUERTO}`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  })();
}
const detener = () => {
  try {
    if (WIN) execFileSync('taskkill', ['/pid', String(hijo.pid), '/T', '/F'], { stdio: 'ignore' });
    else hijo.kill('SIGINT');
  } catch {}
};
process.on('SIGINT', detener);
process.on('SIGTERM', detener);
hijo.on('exit', (c) => {
  if (c && c !== 130) falla('El servicio de placas se detuvo.');
  process.exit(0);
});

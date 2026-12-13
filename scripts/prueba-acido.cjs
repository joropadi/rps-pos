#!/usr/bin/env node
/*
 * Prueba de ácido: un año completo de operación de RPS, desde una base vacía.
 *
 * Levanta la API central real (con PostgreSQL), las dos cajas reales (La Octava y Cruz Roja) y simula,
 * con un reloj acelerado, todo lo que pasa en un año: turnos, entradas, cobros (efectivo, tarjeta,
 * crédito fiscal), convenios, cortesías, abonados, boletos perdidos, nocturnidad, sangrías, anulaciones,
 * caídas de Hacienda y de internet, altas y bajas de personal, cambios de tarifa, convenios que nacen,
 * cambian y vencen, tarifas de evento, cierre diario con depósitos y lotes, facturación mensual de abonos,
 * cobranza, cierre de períodos y reportes. Al final compara lo que el sistema reporta contra lo que la
 * simulación sabe que pasó y escribe los hallazgos en JSON.
 *
 * Uso: DATABASE_URL=postgres://... node scripts/prueba-acido.cjs [--desde 2027-01-01] [--dias 368] [--escala 1] [--salida archivo.json]
 * Requiere haber compilado central y caja (npm run build -w @rps/central -w @rps/caja).
 */
'use strict';
process.env.TZ = 'UTC';

// ---------- Reloj simulado (todo el proceso: central y cajas) ----------
const RealDate = Date;
let AHORA = RealDate.parse('2027-01-01T05:00:00-06:00');
// Jornada en curso: un cobro después de medianoche en La Octava (cierra a la 01:00) pertenece a la jornada anterior.
let JORNADA = null;
class FakeDate extends RealDate {
  constructor(...a) {
    if (a.length === 0) super(AHORA);
    else super(...a);
  }
  static now() {
    return AHORA;
  }
}
globalThis.Date = FakeDate;
const real = () => RealDate.now();

const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const RAIZ = path.join(__dirname, '..');
require(require.resolve('reflect-metadata', { paths: [path.join(RAIZ, 'apps/central')] }));
const req = (p, desde = 'apps/central') => require(require.resolve(p, { paths: [path.join(RAIZ, desde)] }));
const { NestFactory } = req('@nestjs/core');
const { Pool } = req('pg');
const { AppModule } = require(path.join(RAIZ, 'apps/central/dist/app.module'));
const { leerConfig } = require(path.join(RAIZ, 'apps/central/dist/config'));
const { migrar } = require(path.join(RAIZ, 'apps/central/dist/db/db'));
const { MotorDteSimulado } = require(path.join(RAIZ, 'apps/central/dist/dte/motor-dte'));
const { Caja } = require(path.join(RAIZ, 'apps/caja/dist/caja'));
const { ClienteCentralHttp, SinConexion } = require(path.join(RAIZ, 'apps/caja/dist/central'));
const { abrirDb } = require(path.join(RAIZ, 'apps/caja/dist/db'));
const { crearServidor } = require(path.join(RAIZ, 'apps/caja/dist/servidor'));
const { HORARIO_LA_OCTAVA, HORARIO_CRUZ_ROJA } = req('@rps/tarifas', 'apps/caja');

// ---------- Parámetros ----------
const arg = (n, d) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const DESDE = arg('desde', '2027-01-01');
const DIAS = Number(arg('dias', 368));
const ESCALA = Number(arg('escala', 1));
const SALIDA = arg('salida', path.join(os.tmpdir(), 'prueba-acido.json'));
const SEMILLA = Number(arg('semilla', 20270101));
const DB = process.env.DATABASE_URL;
if (!DB) throw new Error('Falta DATABASE_URL');

// Aleatorio reproducible
let s = SEMILLA >>> 0;
const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const prob = (p) => rnd() < p;
const entre = (a, b) => a + rnd() * (b - a);
const normal = () => Math.sqrt(-2 * Math.log(rnd() || 1e-9)) * Math.cos(2 * Math.PI * rnd());

const OFF = 6 * 3600_000;
const iso = (ms) => new RealDate(ms).toISOString();
const local = (ms) => new RealDate(ms - OFF).toISOString().slice(0, 16).replace('T', ' ');
const fechaLocal = (ms) => new RealDate(ms - OFF).toISOString().slice(0, 10);
const enLocal = (fecha, hhmm) => RealDate.parse(`${fecha}T${hhmm}:00-06:00`);
const sumarDias = (fecha, n) => new RealDate(RealDate.parse(`${fecha}T12:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const diaSemana = (fecha) => new RealDate(`${fecha}T12:00:00Z`).getUTCDay();
const r2 = (x) => Math.round(x * 100) / 100;

// ---------- Registro de hallazgos ----------
const H = {
  errores: new Map(), // clave -> { veces, ejemplo, primera }
  notas: [],
  metricas: {},
  latencias: {},
};
function error(area, mensaje, detalle) {
  const clave = `${area}: ${String(mensaje).replace(/\d{4}-\d{6}|[0-9a-f]{8}-[0-9a-f-]{27}|\$\d+(\.\d+)?|\b\d+(\.\d+)?\b/g, '#')}`;
  const e = H.errores.get(clave) ?? { area, veces: 0, ejemplo: mensaje, detalle, primera: local(AHORA) };
  e.veces++;
  H.errores.set(clave, e);
}
function nota(area, texto, datos) {
  H.notas.push({ momento: local(AHORA), area, texto, ...(datos ? { datos } : {}) });
  console.log(`  · [${area}] ${texto}`);
}
function lat(nombre, ms) {
  const l = (H.latencias[nombre] ??= { n: 0, total: 0, max: 0, porMes: {} });
  l.n++;
  l.total += ms;
  l.max = Math.max(l.max, ms);
  const mes = fechaLocal(AHORA).slice(0, 7);
  const m = (l.porMes[mes] ??= { n: 0, total: 0 });
  m.n++;
  m.total += ms;
}

// ---------- HTTP ----------
async function http(base, metodo, ruta, cuerpo, cabeceras = {}) {
  const t0 = real();
  const r = await fetch(base + ruta, {
    method: metodo,
    headers: { 'content-type': 'application/json', ...cabeceras },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const texto = await r.text();
  let j;
  try {
    j = texto ? JSON.parse(texto) : {};
  } catch {
    j = { texto };
  }
  return { status: r.status, ok: r.ok, j, ms: real() - t0, cookie: r.headers.get('set-cookie') };
}

let CENTRAL = '';
const ADMIN = { 'x-admin-key': 'adm-sim', 'x-usuario': 'Gerencia (simulación)' };
async function central(metodo, ruta, cuerpo, { area = 'Central', silencioso = false } = {}) {
  const r = await http(CENTRAL, metodo, `/api/v1${ruta}`, cuerpo, ADMIN);
  lat(`central ${metodo} ${ruta.split('?')[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id').replace(/\d{4}-\d{2}(-\d{2})?/g, ':f')}`, r.ms);
  if (!r.ok && !silencioso) error(area, `${metodo} ${ruta.split('?')[0]} → ${r.status} ${r.j.mensaje ?? r.j.message ?? JSON.stringify(r.j).slice(0, 200)}`);
  return r;
}

// ---------- Personal ----------
const CLAVE_INICIAL = 'Inicio-2027!';
const CLAVE = 'Rps-Clave-2027';
const PERSONAL = [
  { usuario: 'sgomez', nombre: 'Sofía Gómez', rol: 'Supervisor', parqueos: null },
  { usuario: 'alopez', nombre: 'Ana López', rol: 'Cajero', parqueos: ['octava'] },
  { usuario: 'cmendez', nombre: 'Carlos Méndez', rol: 'Cajero', parqueos: ['octava'] },
  { usuario: 'jrivas', nombre: 'José Rivas', rol: 'Cajero', parqueos: ['cruzroja'] },
  { usuario: 'lherrera', nombre: 'Laura Herrera', rol: 'Cajero', parqueos: ['octava', 'cruzroja'] },
];

// ---------- Cajas ----------
class CentralConCortes {
  constructor(base) {
    this.base = base;
    this.caida = false;
    return new Proxy(this, {
      get: (t, k) => {
        if (k in t) return t[k];
        const v = t.base[k];
        if (typeof v !== 'function') return v;
        return (...a) => {
          if (t.caida) return Promise.reject(new SinConexion('Simulación: sin internet'));
          return v.apply(t.base, a);
        };
      },
    });
  }
}

const impresora = { impresos: 0, async imprimir() { this.impresos++; } };

async function crearCaja(id, parqueo, carpeta) {
  const ruta = path.join(carpeta, `${id}.sqlite`);
  const db = abrirDb(ruta);
  const red = new CentralConCortes(new ClienteCentralHttp(CENTRAL, id, `clave-${id}`, 20000));
  const caja = new Caja(db, { cajaId: id, parqueo, secretoQr: `qr-${id}`, central: red });
  await caja.actualizarCatalogos();
  const app = crearServidor(caja, impresora, {
    tokenCamara: 'tok',
    usuarios: () => caja.usuarios(),
    secretoSesion: `ses-${id}`,
    central: red,
  });
  const srv = await new Promise((ok) => {
    const s2 = app.listen(0, '127.0.0.1', () => ok(s2));
  });
  return { id, parqueo, caja, red, ruta, base: `http://127.0.0.1:${srv.address().port}`, srv, cookie: null, quien: null };
}

async function api(c, metodo, ruta, cuerpo, { area, silencioso = false } = {}) {
  const r = await http(c.base, metodo, `/api${ruta}`, cuerpo, c.cookie ? { cookie: c.cookie } : {});
  lat(`caja ${metodo} ${ruta.split('?')[0].replace(/\d{4}-\d{6}|[0-9a-f]{8}-[0-9a-f-]{27}/g, ':n')}`, r.ms);
  if (r.status === 401 && ruta !== '/login') {
    H.metricas.sesionesVencidas = (H.metricas.sesionesVencidas ?? 0) + 1;
    if (c.quien) {
      // La sesión venció (12 h) o la caja se reinició: el cajero vuelve a entrar y repite.
      await login(c, c.quien);
      return api(c, metodo, ruta, cuerpo, { area, silencioso });
    }
  }
  if (!r.ok && !silencioso) error(area ?? `Caja ${c.parqueo.nombre}`, `${metodo} ${ruta.split('?')[0].replace(/\d{4}-\d{6}/, 'N')} → ${r.j.codigo ?? r.status}: ${r.j.mensaje ?? JSON.stringify(r.j).slice(0, 160)}`);
  return r;
}

async function login(c, usuario) {
  let r = await http(c.base, 'POST', '/api/login', { usuario, clave: CLAVE });
  let primera = false;
  if (!r.ok && r.j.codigo === 'CREDENCIALES') {
    r = await http(c.base, 'POST', '/api/login', { usuario, clave: CLAVE_INICIAL });
    primera = r.ok;
  }
  if (!r.ok) {
    error(`Caja ${c.parqueo.nombre}`, `login ${usuario} → ${r.j.codigo ?? r.status}: ${r.j.mensaje}`);
    return false;
  }
  c.cookie = r.cookie.split(';')[0];
  c.quien = usuario;
  if (r.j.debeCambiar) {
    const k = await api(c, 'POST', '/clave', { actual: primera ? CLAVE_INICIAL : CLAVE, nueva: CLAVE });
    if (!k.ok) nota('Usuarios', `${usuario} debía cambiar la contraseña al entrar y no pudo: ${k.j.mensaje}`);
  }
  return true;
}

async function sincronizar(c) {
  const k = c.caja;
  try {
    await k.transmitirContingencia();
    await k.sincronizar();
    await k.sincronizarTurnos();
    await k.sincronizarBitacora();
    await k.sincronizarCamaras();
    await k.sincronizarEventos();
    await k.enviarEstado();
  } catch (e) {
    if (!c.red.caida) error('Sincronización', e.message);
  }
}

// ---------- Simulación ----------
async function principal() {
  const t0 = real();
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'rps-acido-'));
  const pool = new Pool({ connectionString: DB, max: 10 });
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrar(pool);
  const motor = new MotorDteSimulado();
  const config = leerConfig({
    ADMIN_API_KEY: 'adm-sim',
    CAJAS: 'octava-1:octava:clave-octava-1;cruzroja-1:cruzroja:clave-cruzroja-1',
    MODULO_INDICADORES: 'octava;cruzroja',
  });
  const app = await NestFactory.create(AppModule.con(config, pool, motor), { logger: ['error'] });
  app.setGlobalPrefix('api/v1');
  await app.listen(0, '127.0.0.1');
  CENTRAL = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  console.log(`Central en ${CENTRAL} · base ${DB.replace(/:[^:@/]+@/, ':***@')} · cajas en ${carpeta}`);

  // ===== Día 0: alta de personal, clientes, convenios y abonos =====
  AHORA = enLocal(sumarDias(DESDE, -3), '09:00');
  for (const p of PERSONAL) {
    const r = await central('POST', '/admin/usuarios', { nombre: p.nombre, usuario: p.usuario, rol: p.rol, parqueos: p.parqueos, clave: CLAVE_INICIAL });
    if (!r.ok) throw new Error(`No se pudo crear ${p.usuario}: ${JSON.stringify(r.j)}`);
  }
  // La supervisora cambia su contraseña inicial en el panel el primer día.
  await central('POST', '/auth/clave', { usuario: 'sgomez', actual: CLAVE_INICIAL, nueva: CLAVE });
  const clientes = {};
  for (const [k, c] of Object.entries({
    distribuidora: { nombre: 'Distribuidora Centroamericana, S.A. de C.V.', tipo: 'Jurídico', nit: '0614-150390-101-3', nrc: '12345-6', correo: 'pagos@distcentro.com.sv', direccion: 'San Salvador', abonado: true },
    perez: { nombre: 'Dr. Mario Pérez', tipo: 'Persona natural', nit: '01234567-8', nrc: '', correo: '', direccion: '', abonado: true },
    clinica: { nombre: 'Clínica Médica del Centro, S.A. de C.V.', tipo: 'Jurídico', nit: '0614-010101-102-1', nrc: '23456-7', correo: 'conta@clinicacentro.com.sv', direccion: 'San Salvador', abonado: false },
    banco: { nombre: 'Banco Cuscatlán (empleados)', tipo: 'Jurídico', nit: '0614-020202-103-2', nrc: '34567-8', correo: 'compras@banco.com.sv', direccion: 'San Salvador', abonado: true },
  })) {
    const r = await central('POST', '/oficina/clientes', c);
    if (!r.ok) {
      nota('Clientes', `No se pudo crear el cliente ${c.nombre}: ${r.j.mensaje ?? JSON.stringify(r.j)}`);
      continue;
    }
    clientes[k] = r.j.id ?? r.j.cliente?.id;
  }
  const convenios = {};
  const crearConvenio = async (k, c) => {
    const r = await central('POST', '/admin/convenios', c);
    if (r.ok) convenios[k] = { ...c, id: r.j.id };
    return r;
  };
  await crearConvenio('farmacia', { nombre: 'Farmacia San Nicolás', tipo: 'horas_gratis', valor: 1, parqueos: ['octava'], activo: true });
  await crearConvenio('banco', { nombre: 'Banco Cuscatlán clientes', tipo: 'porcentaje', valor: 50, parqueos: null, activo: true, desde: DESDE, hasta: `${DESDE.slice(0, 4)}-03-31` });
  await crearConvenio('banco2', { nombre: 'Banco Cuscatlán clientes (2.º trimestre en adelante)', tipo: 'porcentaje', valor: 30, parqueos: null, activo: true, desde: `${DESDE.slice(0, 4)}-04-01`, hasta: null });
  await crearConvenio('clinica', { nombre: 'Clínica Médica del Centro', tipo: 'monto_fijo', valor: 1, parqueos: ['cruzroja'], activo: true, desde: null, hasta: `${DESDE.slice(0, 4)}-06-30` });
  await crearConvenio('hotel', { nombre: 'Hotel Centro Histórico', tipo: 'tarifa_plana', valor: 3, parqueos: ['octava'], activo: true });

  const abonos = {};
  const crearAbono = async (k, a) => {
    const r = await central('POST', '/oficina/abonos', a);
    if (r.ok) abonos[k] = { ...a, id: r.j.id };
    else nota('Abonos', `No se pudo crear el abono ${k}: ${r.j.mensaje ?? JSON.stringify(r.j).slice(0, 200)}`);
  };
  const PLACAS_DIST = ['P101001', 'P101002', 'P101003', 'P101004', 'P101005'];
  const PLACAS_BANCO = ['P202001', 'P202002', 'P202003', 'P202004', 'P202005', 'P202006', 'P202007', 'P202008'];
  const PLACA_PEREZ = 'P303001';
  if (clientes.distribuidora) await crearAbono('distribuidora', { clienteId: clientes.distribuidora, placas: PLACAS_DIST, parqueos: ['octava'], espacios: 3, precio: 45, tipoDocumento: 'CCF', descripcion: 'Arrendamiento de 3 espacios de parqueo mensual', desde: DESDE, hasta: sumarDias(DESDE, 364), activo: true });
  if (clientes.perez) await crearAbono('perez', { clienteId: clientes.perez, placas: [PLACA_PEREZ], parqueos: ['cruzroja'], espacios: 1, precio: 40, tipoDocumento: 'FCF', descripcion: 'Parqueo mensual 1 espacio', desde: DESDE, hasta: sumarDias(DESDE, 180), activo: true });
  if (clientes.banco) await crearAbono('banco', { clienteId: clientes.banco, placas: PLACAS_BANCO, parqueos: null, espacios: 6, precio: 42, tipoDocumento: 'CCF', descripcion: 'Parqueo mensual empleados 6 espacios', desde: DESDE, hasta: sumarDias(DESDE, 89), activo: true });

  // Facturación del primer mes de los abonos (el resto se factura al inicio de cada mes)
  AHORA = enLocal(DESDE, '09:00');
  {
    const f = await central('POST', '/mensual/abonos/facturar', { periodo: DESDE.slice(0, 7), abonos: null });
    if (f.ok) H.metricas.facturasAbonos = (f.j.emitidos ?? []).length;
  }

  // Cajas
  const PQ = {
    octava: { id: 'octava', nombre: 'La Octava', establecimiento: 'S002', puntoVenta: 'P001', direccion: '8a. Calle Poniente No. 225, San Salvador', telefono: '2222-0000', horario: HORARIO_LA_OCTAVA, capacidad: 150 },
    cruzroja: { id: 'cruzroja', nombre: 'Cruz Roja', establecimiento: 'S003', puntoVenta: 'P001', direccion: 'Bo. San Miguelito, San Salvador', telefono: '2222-0000', horario: HORARIO_CRUZ_ROJA, capacidad: 60 },
  };
  const cajas = { octava: await crearCaja('octava-1', PQ.octava, carpeta), cruzroja: await crearCaja('cruzroja-1', PQ.cruzroja, carpeta) };

  // Verdad de la simulación
  const verdad = { ventas: [], porDia: {}, porMes: {}, boletos: 0, dentro: { octava: new Map(), cruzroja: new Map() } };
  const sumar = (pid, fecha, total, forma, extra = {}) => {
    const d = ((verdad.porDia[pid] ??= {})[fecha] ??= { documentos: 0, total: 0, efectivo: 0, tarjeta: 0, ccf: 0, descuento: 0, sinDte: 0 });
    if (total === 0) d.sinDte++;
    d.documentos++;
    d.total = r2(d.total + total);
    if (forma === 'efectivo') d.efectivo = r2(d.efectivo + total);
    else d.tarjeta = r2(d.tarjeta + total);
    if (extra.ccf) d.ccf++;
    d.descuento = r2(d.descuento + (extra.descuento ?? 0));
  };

  // Turnos por parqueo
  const turnos = {
    octava: [
      { de: '05:45', a: '14:00', titular: 'alopez' },
      { de: '14:00', a: '01:15', titular: 'cmendez' },
    ],
    cruzroja: [{ de: '06:45', a: '17:20', titular: 'jrivas' }],
  };
  const SUP = { usuario: 'sgomez', clave: CLAVE };

  // Placas frecuentes (para fugas, reincidencia y abonados)
  const frecuentes = Array.from({ length: 400 }, (_, i) => (i % 9 === 0 ? 'M' : i % 23 === 0 ? 'C' : 'P') + String(400000 + i * 7));
  const placaNueva = () => (prob(0.55) ? pick(frecuentes) : (prob(0.12) ? 'M' : prob(0.05) ? 'C' : 'P') + String(100000 + Math.floor(rnd() * 899999)));
  const tipoDe = (placa) => (placa.startsWith('M') ? 'moto' : placa.startsWith('C') ? (prob(0.8) ? 'camion_pequeno' : 'camion_grande') : 'liviano');

  // Calendario de incidentes
  const fechasCaidaHacienda = new Set();
  const fechasSinInternet = new Map(); // fecha -> parqueo
  for (let m = 0; m < 12; m++) {
    fechasCaidaHacienda.add(sumarDias(DESDE, m * 30 + 3 + Math.floor(rnd() * 25)));
    if (m % 3 === 1) fechasSinInternet.set(sumarDias(DESDE, m * 30 + Math.floor(rnd() * 28)), pick(['octava', 'cruzroja']));
  }

  const efectivoCaja = { octava: 0, cruzroja: 0 }; // efectivo en gaveta (para sangrías)
  const pendientesRevision = [];
  let diaN = 0;
  const finDeMes = new Set();

  // ===== Bucle diario =====
  for (let d = 0; d < DIAS; d++) {
    const fecha = sumarDias(DESDE, d);
    JORNADA = fecha;
    const dow = diaSemana(fecha);
    const mes = fecha.slice(0, 7);
    diaN++;
    const tDia = real();

    // ----- Administración (oficina) que ocurre ese día a las 08:00 -----
    AHORA = enLocal(fecha, '08:00');
    await eventosDeAdministracion({ fecha, convenios, crearConvenio, abonos, crearAbono, clientes, cajas });

    // ----- Generar la jornada -----
    const eventos = [];
    for (const pid of ['octava', 'cruzroja']) {
      const pq = PQ[pid];
      if (!pq.horario.dias.includes(dow)) continue;
      // Volumen: La Octava 120 entre semana, 80 sábado, 45 domingo; Cruz Roja 50.
      let n = pid === 'octava' ? (dow === 0 ? 45 : dow === 6 ? 80 : 120) : 50;
      if (pid === 'octava' && fecha >= `${fecha.slice(0, 4)}-08-01` && fecha <= `${fecha.slice(0, 4)}-08-06`) n = 210; // fiestas agostinas
      if (fecha.slice(5) === '12-24' || fecha.slice(5) === '12-31') n = Math.round(n * 1.3);
      n = Math.max(1, Math.round(n * ESCALA * entre(0.85, 1.15)));
      const abre = enLocal(fecha, pq.horario.abre);
      const cierra = pid === 'octava' ? enLocal(sumarDias(fecha, 1), pq.horario.cierra) : enLocal(fecha, pq.horario.cierra);
      for (const t of turnos[pid]) {
        const de = enLocal(fecha, t.de);
        let a = enLocal(fecha, t.a);
        if (a <= de) a += 86400_000;
        eventos.push({ t: de, pid, tipo: 'abrir', turno: t });
        eventos.push({ t: a, pid, tipo: 'cerrar', turno: t });
      }
      for (let i = 0; i < n; i++) {
        // Llegadas con dos picos (mañana y tarde)
        const frac = prob(0.5) ? Math.min(0.98, Math.max(0, 0.18 + 0.1 * normal())) : Math.min(0.98, Math.max(0, 0.55 + 0.18 * normal()));
        const llega = abre + 60_000 + frac * (cierra - abre - 3600_000);
        const placa = placaNueva();
        eventos.push({ t: llega, pid, tipo: 'entrada', placa });
      }
      // Abonados del día
      const abonadas = pid === 'octava' ? [...PLACAS_DIST, ...PLACAS_BANCO.slice(0, 4)] : [PLACA_PEREZ, ...PLACAS_BANCO.slice(4)];
      for (const placa of abonadas) if (dow >= 1 && dow <= 5 && prob(0.8)) eventos.push({ t: enLocal(fecha, '07:30') + rnd() * 3600_000, pid, tipo: 'entrada', placa, abonado: true });
      // Salidas de quienes durmieron dentro (nocturnidad) y de quienes siguen
      for (const [num, v] of verdad.dentro[pid]) {
        if (v.noche) eventos.push({ t: abre + 30 * 60_000 + rnd() * 3 * 3600_000, pid, tipo: 'salida', numero: num });
      }
      // Sincronización cada hora
      for (let h = abre; h < cierra + 3600_000; h += 3600_000) eventos.push({ t: h + 59 * 60_000, pid, tipo: 'sync' });
    }
    // Incidentes
    let caidaHacienda = null;
    if (fechasCaidaHacienda.has(fecha)) {
      const de = enLocal(fecha, `${String(9 + Math.floor(rnd() * 6)).padStart(2, '0')}:00`);
      caidaHacienda = { de, a: de + (1 + Math.floor(rnd() * 4)) * 3600_000 };
      eventos.push({ t: caidaHacienda.de, tipo: 'hacienda', caida: true }, { t: caidaHacienda.a, tipo: 'hacienda', caida: false });
    }
    if (fechasSinInternet.has(fecha)) {
      const pid = fechasSinInternet.get(fecha);
      const de = enLocal(fecha, '10:00');
      eventos.push({ t: de, pid, tipo: 'internet', caida: true }, { t: de + 5 * 3600_000, pid, tipo: 'internet', caida: false });
    }
    eventos.sort((a, b) => a.t - b.t);

    // ----- Ejecutar la jornada -----
    const cola = [...eventos];
    while (cola.length) {
      cola.sort((a, b) => a.t - b.t);
      const ev = cola.shift();
      AHORA = Math.max(AHORA, ev.t);
      const c = cajas[ev.pid];
      switch (ev.tipo) {
        case 'hacienda':
          motor.fallar = ev.caida;
          if (ev.caida) H.metricas.caidasHacienda = (H.metricas.caidasHacienda ?? 0) + 1;
          break;
        case 'internet':
          c.red.caida = ev.caida;
          if (ev.caida) H.metricas.caidasInternet = (H.metricas.caidasInternet ?? 0) + 1;
          break;
        case 'sync':
          await sincronizar(c);
          break;
        case 'abrir':
          await abrirTurno(c, ev.turno, fecha);
          break;
        case 'cerrar':
          await cerrarTurno(c, ev.turno, fecha);
          break;
        case 'entrada': {
          const salidaProgramada = await entrada(c, ev);
          if (salidaProgramada) cola.push(salidaProgramada);
          break;
        }
        case 'salida':
          await salida(c, ev);
          break;
      }
    }
    // Al final de la jornada sincroniza todo
    for (const c of Object.values(cajas)) await sincronizar(c);

    // ----- Siguiente mañana: cierre diario en la oficina -----
    AHORA = enLocal(sumarDias(fecha, 1), '07:30');
    for (const c of Object.values(cajas)) await sincronizar(c);
    await cierreDiario(fecha);

    // ----- Fin de mes: facturación, cobranza, cierre de período y reportes -----
    if (sumarDias(fecha, 1).slice(8) === '01') await finDeMesProceso(mes);

    if (d % 7 === 6 || d === DIAS - 1) {
      const vel = ((real() - t0) / 1000).toFixed(0);
      console.log(`${fecha} · día ${d + 1}/${DIAS} · ${verdad.boletos} boletos · ${verdad.ventas.length} cobros · ${H.errores.size} tipos de error · ${vel}s (${((real() - tDia) / 1000).toFixed(1)}s este día)`);
    }
  }

  // ===== Verificación final =====
  AHORA = enLocal(sumarDias(DESDE, DIAS), '10:00');
  for (const c of Object.values(cajas)) await sincronizar(c);
  await verificar();

  const resultado = {
    simulado: { desde: DESDE, dias: DIAS, escala: ESCALA, semilla: SEMILLA },
    duracionMin: r2((real() - t0) / 60000),
    metricas: H.metricas,
    errores: [...H.errores.entries()].map(([k, v]) => ({ clave: k, ...v })).sort((a, b) => b.veces - a.veces),
    notas: H.notas,
    latencias: Object.fromEntries(
      Object.entries(H.latencias)
        .map(([k, v]) => [k, { n: v.n, promedioMs: r2(v.total / v.n), maxMs: v.max, primerMes: primerUltimo(v.porMes)[0], ultimoMes: primerUltimo(v.porMes)[1] }])
        .sort((a, b) => b[1].promedioMs - a[1].promedioMs),
    ),
  };
  fs.writeFileSync(SALIDA, JSON.stringify(resultado, null, 2));
  console.log(`\nListo en ${resultado.duracionMin} min. Resultado en ${SALIDA}`);
  await app.close();
  await pool.end();
  for (const c of Object.values(cajas)) c.srv.close();
  process.exit(0);

  function primerUltimo(porMes) {
    const ks = Object.keys(porMes).sort();
    const f = (k) => (k ? r2(porMes[k].total / porMes[k].n) : null);
    return [f(ks[0]), f(ks.at(-1))];
  }

  // ---------- Acciones de caja ----------
  async function abrirTurno(c, t, fecha) {
    let quien = t.titular;
    if (t.titular === 'cmendez' && fecha >= MAYO_BAJA) quien = 'pnavarro';
    if (prob(0.03)) quien = 'lherrera'; // ausencia: cubre la cajera volante
    t.actual = quien;
    if (!(await login(c, quien))) return;
    const est = await api(c, 'GET', '/estado');
    if (est.j.turno) {
      // Quedó un turno abierto (p. ej. el anterior no cerró): lo cierra la supervisora.
      nota(c.parqueo.nombre, `Al abrir, ${quien} encontró abierto el turno de ${est.j.turno.cajero}; lo cierra la supervisora.`);
      await login(c, 'sgomez');
      await cerrarConDeclarado(c, est.j.turno.cajero);
      await login(c, quien);
    }
    const fondo = c.caja.estado().fondoSugerido ?? 25;
    const r = await api(c, 'POST', '/turno/abrir', { fondo: 25 });
    if (r.ok) efectivoCaja[c.parqueo.id] = 25;
  }

  async function cerrarConDeclarado(c, nombre) {
    const corte = await api(c, 'GET', '/corte');
    if (!corte.ok) return;
    const esperado = corte.j.esperadoC / 100;
    let declarado = esperado;
    let justificacion;
    const u = rnd();
    if (u < 0.04) {
      declarado = r2(esperado + pick([-2, -1, -0.5, -0.25, 0.25, 0.5, 1]));
      justificacion = 'Error al dar vuelto';
    } else if (u < 0.05) {
      declarado = r2(esperado - pick([5, 10, 20]));
      justificacion = 'Faltante en arqueo, se investiga';
    }
    const cuerpo = { declarado, fondoQueda: 25, ...(justificacion ? { justificacion } : {}) };
    let r = await api(c, 'POST', '/turno/cerrar', cuerpo, { silencioso: true });
    if (!r.ok && r.j.codigo === 'COLA_PENDIENTE') {
      H.metricas.cierresConCola = (H.metricas.cierresConCola ?? 0) + 1;
      await c.caja.transmitirContingencia().catch(() => 0);
      r = await api(c, 'POST', '/turno/cerrar', { ...cuerpo, autorizacion: SUP }, { silencioso: true });
    }
    if (!r.ok) {
      error(`Caja ${c.parqueo.nombre}`, `cerrar turno → ${r.j.codigo}: ${r.j.mensaje}`);
      return;
    }
    if (justificacion) pendientesRevision.push({ parqueo: c.parqueo.id, cajero: nombre, diferencia: r2(declarado - esperado) });
    efectivoCaja[c.parqueo.id] = 0;
  }

  async function cerrarTurno(c, t, fecha) {
    // Si quedan carros dentro al cierre, se quedan la noche (nocturnidad).
    if (!c.quien) return;
    if (c.quien !== t.actual) await login(c, t.actual);
    await cerrarConDeclarado(c, t.actual);
  }

  async function entrada(c, ev) {
    const pid = c.parqueo.id;
    const est = c.caja.estado();
    if (!est.turno) {
      H.metricas.entradasSinTurno = (H.metricas.entradasSinTurno ?? 0) + 1;
      return null;
    }
    const placa = ev.placa;
    // ¿Ya está dentro esa placa? (carro frecuente que ya entró hoy) → se descarta la llegada
    for (const v of verdad.dentro[pid].values()) if (v.placa === placa) return null;
    const tipo = tipoDe(placa);
    let r = await api(c, 'POST', '/boletos', { placa, tipo }, { silencioso: true });
    if (!r.ok && (r.j.codigo === 'CAPACIDAD' || /capacidad|lleno/i.test(r.j.mensaje ?? ''))) {
      H.metricas.entradasConParqueoLleno = (H.metricas.entradasConParqueoLleno ?? 0) + 1;
      r = await api(c, 'POST', '/boletos', { placa, tipo, autorizacion: SUP });
    } else if (!r.ok) error(`Caja ${c.parqueo.nombre}`, `POST /boletos → ${r.j.codigo ?? r.status}: ${r.j.mensaje}`);
    if (!r.ok) return null;
    verdad.boletos++;
    const numero = r.j.boleto.numero;
    // Duración de la estadía
    let horas = Math.exp(Math.log(1.6) + 0.75 * normal());
    if (ev.abonado) horas = entre(7, 9.5);
    let salidaT = AHORA + horas * 3600_000;
    const cierre = pid === 'octava' ? enLocal(sumarDias(fechaLocal(AHORA - 3 * 3600_000), 1), '01:00') : enLocal(fechaLocal(AHORA), '17:00');
    const turnoFin = cierre + (pid === 'octava' ? 10 : 15) * 60_000;
    let noche = false;
    if (salidaT > cierre - 10 * 60_000 || prob(0.012)) {
      noche = true; // se queda la noche: sale al día siguiente
      salidaT = null;
    }
    if (prob(0.001)) {
      // Abandonado: nunca sale (se depura a los 15 días)
      verdad.dentro[pid].set(numero, { placa, entrada: AHORA, abandonado: true });
      return null;
    }
    if (salidaT && salidaT >= turnoFin) {
      noche = true;
      salidaT = null;
    }
    verdad.dentro[pid].set(numero, { placa, entrada: AHORA, noche, abonado: Boolean(ev.abonado) });
    if (salidaT) return { t: salidaT, pid, tipo: 'salida', numero };
    return null;
  }

  async function salida(c, ev) {
    const pid = c.parqueo.id;
    const v = verdad.dentro[pid].get(ev.numero);
    if (!v) return;
    if (!c.caja.estado().turno) {
      // Llega cuando no hay turno: se le cobra al abrir (se reprograma 30 min).
      H.metricas.salidasSinTurno = (H.metricas.salidasSinTurno ?? 0) + 1;
      v.noche = true;
      return;
    }
    const perdido = !v.abonado && prob(0.012);
    const u = rnd();
    const conv = c.caja.convenios();
    let convenioId;
    let cortesia = false;
    if (!v.abonado && !perdido && conv.length && u < 0.09) convenioId = pick(conv).id;
    else if (!v.abonado && !perdido && u < 0.1) cortesia = true;
    const q = new URLSearchParams({ ...(perdido ? { perdido: '1' } : {}), ...(convenioId ? { convenio: convenioId } : {}), ...(cortesia ? { cortesia: '1' } : {}) });
    const cot = await api(c, 'GET', `/cotizar/${ev.numero}?${q}`, undefined, { silencioso: true });
    if (!cot.ok) {
      if (cot.j.codigo === 'CONVENIO') {
        H.metricas.convenioNoVigenteEnCaja = (H.metricas.convenioNoVigenteEnCaja ?? 0) + 1;
        convenioId = undefined;
        return salida(c, { ...ev, sinConvenio: true });
      }
      error(`Caja ${c.parqueo.nombre}`, `cotizar → ${cot.j.codigo ?? cot.status}: ${cot.j.mensaje}`);
      return;
    }
    const total = cot.j.cobro.total;
    const ccf = !v.abonado && total > 0 && prob(0.03) && clientes.clinica;
    const formaU = rnd();
    const forma = total === 0 ? 'efectivo' : formaU < 0.68 ? 'efectivo' : formaU < 0.86 ? 'tarjeta_debito' : formaU < 0.98 ? 'tarjeta_credito' : 'mixto';
    const tarjeta = forma === 'efectivo' ? undefined : { marca: pick(['Visa', 'Mastercard', 'American Express']), ultimos4: String(1000 + Math.floor(rnd() * 8999)), autorizacion: String(100000 + Math.floor(rnd() * 899999)) };
    const montoTarjeta = forma === 'mixto' ? r2(Math.max(0.01, total - Math.min(total - 0.01, 1))) : undefined;
    const recibido = forma === 'efectivo' ? Math.ceil(total) + (prob(0.4) ? pick([0, 1, 4, 9]) : 0) : forma === 'mixto' ? Math.ceil(total - montoTarjeta) : 0;
    const cuerpo = {
      recibido,
      boletoPerdido: perdido,
      formaPago: forma,
      ...(tarjeta ? { tarjeta } : {}),
      ...(montoTarjeta !== undefined ? { montoTarjeta } : {}),
      ...(convenioId ? { convenioId } : {}),
      ...(cortesia ? { cortesia: true, motivoCortesia: 'Cliente frecuente con reclamo atendido', autorizacion: SUP } : {}),
      ...(ccf ? { tipoDte: '03', clienteId: clientes.clinica } : {}),
    };
    const r = await api(c, 'POST', `/cobrar/${ev.numero}`, cuerpo);
    if (!r.ok) return;
    const tot = r.j.venta.totalC / 100;
    if (Math.abs(tot - total) > 0.001) nota('Cobro', `Cotización ${total} distinta del cobro ${tot} en ${ev.numero}`);
    verdad.dentro[pid].delete(ev.numero);
    const fecha = JORNADA;
    verdad.ventas.push({ pid, fecha, total: tot, forma, id: r.j.venta.id });
    sumar(pid, fecha, tot, forma === 'efectivo' ? 'efectivo' : 'tarjeta', { ccf, descuento: r.j.venta.descuento?.montoC ? r.j.venta.descuento.montoC / 100 : r.j.venta.descuento?.monto ?? 0 });
    if (forma === 'mixto') {
      // la parte en efectivo queda en gaveta, la de tarjeta no; para la verdad del día se separa
      const dd = verdad.porDia[pid][fecha];
      dd.tarjeta = r2(dd.tarjeta - tot + montoTarjeta);
      dd.efectivo = r2(dd.efectivo + tot - montoTarjeta);
    }
    if (forma === 'efectivo' || forma === 'mixto') efectivoCaja[pid] += forma === 'mixto' ? tot - montoTarjeta : tot;
    if (r.j.venta.dteEstado === 'contingencia') H.metricas.ventasEnContingencia = (H.metricas.ventasEnContingencia ?? 0) + 1;
    if (r.j.venta.descuento?.tipo === 'abonado') H.metricas.salidasAbonado = (H.metricas.salidasAbonado ?? 0) + 1;
    if (cot.j.abonoVencido) H.metricas.avisoAbonoVencidoEnCaja = (H.metricas.avisoAbonoVencidoEnCaja ?? 0) + 1;
    if (v.abonado && r.j.venta.descuento?.tipo !== 'abonado' && tot > 0) {
      H.metricas.abonadoCobrado = (H.metricas.abonadoCobrado ?? 0) + 1;
      if ((H.metricas.abonadoCobrado ?? 0) <= 3) nota('Abonados', `La placa ${v.placa} (abonado) pagó $${tot.toFixed(2)}: su abono ya no estaba vigente en esta caja.`);
    }
    // Sangría cuando la gaveta pasa de $200
    if (efectivoCaja[pid] > 200) {
      const monto = Math.floor((efectivoCaja[pid] - 40) / 10) * 10;
      const m = await api(c, 'POST', '/movimientos', { tipo: 'retiro', monto, concepto: 'Sangría a caja fuerte', autorizacion: SUP });
      if (m.ok) efectivoCaja[pid] -= monto;
    }
    // Anulación ocasional (error del cajero) el mismo turno
    if (prob(0.002) && tot > 0) {
      const a = await api(c, 'POST', `/ventas/${r.j.venta.id}/anular`, { motivo: 'Cobro duplicado por error del cajero', autorizacion: SUP, devolucion: forma === 'efectivo', vehiculoSalio: true });
      if (a.ok) {
        H.metricas.anulaciones = (H.metricas.anulaciones ?? 0) + 1;
        const dd = verdad.porDia[pid][fecha];
        dd.documentos--;
        dd.total = r2(dd.total - tot);
        if (forma === 'efectivo') {
          dd.efectivo = r2(dd.efectivo - tot);
          efectivoCaja[pid] -= tot;
        } else dd.tarjeta = r2(dd.tarjeta - (forma === 'mixto' ? montoTarjeta : tot));
        if (forma === 'mixto') dd.efectivo = r2(dd.efectivo - (tot - montoTarjeta));
        verdad.ventas.at(-1).anulada = true;
      }
    }
  }

  // ---------- Administración en el tiempo ----------
  async function eventosDeAdministracion({ fecha, convenios: cv, crearConvenio: cc, abonos: ab, crearAbono: ca, clientes: cl, cajas: cj }) {
    const md = fecha.slice(5);
    const anio = fecha.slice(0, 4);
    if (md === '03-01') {
      const r = await central('POST', '/admin/usuarios', { nombre: 'Pedro Navarro', usuario: 'pnavarro', rol: 'Cajero', parqueos: ['octava'], clave: CLAVE_INICIAL });
      if (r.ok) nota('Personal', 'Alta de Pedro Navarro (cajero La Octava).');
    }
    if (md === '04-01') nota('Convenios', 'Banco Cuscatlán: el convenio de 50 % terminó el 31 de marzo y empieza solo el de 30 % (cargados con fechas en enero).');
    if (fecha === MAYO_BAJA) {
      const r = await central('PATCH', '/admin/usuarios/cmendez', { activo: false });
      if (r.ok) nota('Personal', 'Baja de Carlos Méndez; Pedro Navarro toma el turno de la tarde.');
    }
    if (md === '07-01') {
      const r = await central('POST', '/admin/tarifas', {
        parqueoId: 'octava',
        porTipo: { moto: { diurna: 1, nocturna: 1 }, liviano: { diurna: 1.25, nocturna: 2 }, camion_pequeno: { diurna: 2.25, nocturna: 2.25 }, camion_grande: { diurna: 2.75, nocturna: 3.75 } },
        boletoPerdido: 2.5,
        nocturnidad: 10,
        minutosGracia: 5,
      });
      if (r.ok) nota('Tarifas', 'Nueva tarifa en La Octava: liviano diurno $1.25 y boleto perdido $2.50 desde el 1 de julio.');
    }
    if (md === '07-01' && cl.banco) {
      // El banco renueva su abono (vencía el 31 de marzo y no se renovó a tiempo: abril-junio pagaron normal)
      await ca('banco2', { clienteId: cl.banco, placas: PLACAS_BANCO, parqueos: null, espacios: 6, precio: 45, tipoDocumento: 'CCF', descripcion: 'Parqueo mensual empleados 6 espacios (renovación)', desde: fecha, hasta: `${anio}-12-31`, activo: true });
      nota('Abonos', 'El banco renueva su abono el 1 de julio (estuvo vencido de abril a junio).');
    }
    if (md === '07-25') {
      const r = await central('POST', '/admin/eventos', {
        nombre: 'Fiestas Agostinas',
        parqueos: ['octava'],
        desde: `${anio}-08-01T06:00:00-06:00`,
        hasta: `${anio}-08-07T01:00:00-06:00`,
        montoPorTipo: { moto: 2, liviano: 4, camion_pequeno: 6, camion_grande: 8 },
        activo: true,
      });
      if (r.ok) nota('Eventos', 'Tarifa especial de Fiestas Agostinas en La Octava (1–6 de agosto).');
    }
    if (md === '09-01') {
      await cc('universidad', { nombre: 'Universidad Centroamericana estudiantes', tipo: 'horas_gratis', valor: 2, parqueos: ['cruzroja'], activo: true });
      nota('Convenios', 'Nuevo convenio con la Universidad (2 horas gratis en Cruz Roja).');
    }
    if (md === '10-15') {
      // Depuración de boletos abandonados
      for (const c of Object.values(cj)) {
        for (const [num, v] of verdad.dentro[c.parqueo.id]) {
          if (v.abandonado && AHORA - v.entrada > 15 * 86400_000) {
            if (!c.quien) await login(c, 'sgomez');
            const r = await api(c, 'POST', `/boletos/${num}/depurar`, { motivo: 'Vehículo abandonado, reportado a la PNC', autorizacion: SUP });
            if (r.ok) {
              verdad.dentro[c.parqueo.id].delete(num);
              H.metricas.depurados = (H.metricas.depurados ?? 0) + 1;
            }
          }
        }
      }
    }
    if (md === '12-01' && cv.hotel) {
      const r = await central('PATCH', `/admin/convenios/${cv.hotel.id}`, { ...strip(cv.hotel), valor: 3.5 });
      if (r.ok) {
        cv.hotel.valor = 3.5;
        nota('Convenios', 'Hotel Centro Histórico sube su tarifa plana a $3.50 desde diciembre.');
      }
    }
    // Los cajeros toman las listas nuevas de la central cada 2 minutos en la vida real; aquí cada mañana.
    for (const c of Object.values(cj)) await c.caja.actualizarCatalogos().catch(() => false);
  }

  function strip(c) {
    const { id, ...resto } = c;
    return resto;
  }

  // ---------- Oficina: cierre diario ----------
  async function cierreDiario(fecha) {
    for (const pid of ['octava', 'cruzroja']) {
      const r = await central('GET', `/cierre-diario?fecha=${fecha}&parqueo=${pid}`);
      if (!r.ok) continue;
      const cd = r.j.parqueos[0];
      const v = verdad.porDia[pid]?.[fecha];
      if (!v && cd.ventas?.documentos === 0 && !cd.turnos?.length) continue; // día cerrado
      // Comparación con la verdad
      if (v) {
        if (Math.abs(cd.ventas.total - v.total) > 0.011) nota('Cierre diario', `${PQ[pid].nombre} ${fecha}: el cierre diario suma $${cd.ventas.total} y lo cobrado ese día fue $${v.total}`, { sistema: cd.ventas, simulacion: v });
        if (Math.abs(cd.ventas.tarjeta - v.tarjeta) > 0.011) nota('Cierre diario', `${PQ[pid].nombre} ${fecha}: tarjeta en sistema $${cd.ventas.tarjeta} vs cobrado con tarjeta $${v.tarjeta}`);
      }
      // Revisión de turnos con diferencia
      for (const t of cd.turnos ?? []) {
        if (t.revisionEstado === 'pendiente' || (t.diferencia !== 0 && !t.revisionEstado)) {
          const rv = await central('POST', `/cierre-diario/turnos/${t.id}/revision`, { estado: Math.abs(t.diferencia) >= 5 ? 'observado' : 'aprobado', comentario: Math.abs(t.diferencia) >= 5 ? 'Descontar al cajero según política' : 'Diferencia menor aceptada' });
          if (rv.ok) H.metricas.turnosRevisados = (H.metricas.turnosRevisados ?? 0) + 1;
        }
      }
      // Depósito del efectivo y lote de tarjetas
      const re = await central('GET', `/cierre-diario?fecha=${fecha}&parqueo=${pid}`);
      const x = re.j.parqueos[0];
      if (x.efectivo.aDepositar > 0 && x.efectivo.depositado < x.efectivo.aDepositar) {
        const monto = r2(x.efectivo.aDepositar - x.efectivo.depositado);
        await central('POST', '/cierre-diario/depositos', { parqueoId: pid, fecha, banco: 'Banco Agrícola', cuenta: '000-123456-7', boleta: `B${fecha.replace(/-/g, '')}${pid.slice(0, 2)}`, monto, fechaDeposito: sumarDias(fecha, 1) });
      }
      if (x.tarjetas.vendido > 0 && x.tarjetas.lotes < x.tarjetas.vendido) {
        await central('POST', '/cierre-diario/lotes', { parqueoId: pid, fecha, terminal: `POS-${pid}`, lote: `L${fecha.replace(/-/g, '')}`, monto: r2(x.tarjetas.vendido - x.tarjetas.lotes) });
      }
      const fin0 = await central('GET', `/cierre-diario?fecha=${fecha}&parqueo=${pid}`);
      const fin = { j: fin0.j.parqueos[0] };
      if (fin.j.puedeAprobar) {
        const a = await central('POST', '/cierre-diario/aprobar', { parqueoId: pid, fecha, comentario: 'Cuadrado' });
        if (a.ok) H.metricas.cierresAprobados = (H.metricas.cierresAprobados ?? 0) + 1;
      } else if (fin.j.cierre?.estado !== 'aprobado') {
        H.metricas.cierresBloqueados = (H.metricas.cierresBloqueados ?? 0) + 1;
        for (const b of fin.j.bloqueos ?? []) error('Cierre diario bloqueado', b);
        (H.metricas.diasBloqueados ??= []).length < 40 && H.metricas.diasBloqueados.push(`${pid} ${fecha}: ${(fin.j.bloqueos ?? []).join(' ')}`);
      }
      if (fin.j.efectivo && Math.abs(fin.j.efectivo.diferenciaDeposito) > 0.011) nota('Cierre diario', `${PQ[pid].nombre} ${fecha}: diferencia de depósito $${fin.j.efectivo.diferenciaDeposito}`);
    }
    // Alertas del día
    const al = await central('GET', '/alertas?dias=2');
    if (al.ok) {
      const lista = al.j.alertas ?? [];
      for (const a of lista) {
        const vistas = (H.alertasVistas ??= new Set());
        if (!vistas.has(a.id)) {
          vistas.add(a.id);
          H.metricas.alertas = H.metricas.alertas ?? {};
          H.metricas.alertas[a.tipo ?? 'otra'] = (H.metricas.alertas[a.tipo ?? 'otra'] ?? 0) + 1;
          if (/abono|convenio/.test(a.tipo ?? '')) nota('Alertas', a.mensaje);
        }
        if (!a.atendida && !a.atendidaEn && a.id) await central('POST', `/alertas/${a.id}/atender`, { comentario: 'Revisado por gerencia' }, { silencioso: true });
      }
    }
  }

  // ---------- Oficina: fin de mes ----------
  async function finDeMesProceso(mes) {
    const sig = sumarDias(`${mes}-28`, 5).slice(0, 7);
    // Facturación de abonos del mes siguiente (día 1 a las 09:00)
    AHORA = enLocal(`${sig}-01`, '09:00');
    const lista = await central('GET', `/mensual/abonos?periodo=${sig}`);
    if (lista.ok) {
      const f = await central('POST', '/mensual/abonos/facturar', { periodo: sig, abonos: null });
      if (f.ok) {
        H.metricas.facturasAbonos = (H.metricas.facturasAbonos ?? 0) + (f.j.emitidos ?? []).length;
        for (const o of f.j.omitidos ?? []) ((H.metricas.facturacionOmitida ??= {})[o.motivo] = ((H.metricas.facturacionOmitida ??= {})[o.motivo] ?? 0) + 1);
      }
    }
    // Cobranza: se pagan las facturas pendientes con 15-40 días de atraso; la Distribuidora paga tarde en mayo-junio.
    const cxc = await central('GET', `/mensual/cxc?corte=${sig}-01`);
    if (cxc.ok) {
      const docs = (cxc.j.parqueos ?? []).flatMap((p) => p.documentos ?? []);
      for (const d of docs) {
        const dias = d.dias ?? 0;
        const saldo = d.saldo;
        const atraso = /Distribuidora/.test(d.cliente ?? '') && (sig === `${sig.slice(0, 4)}-05` || sig === `${sig.slice(0, 4)}-06`);
        if (saldo > 0 && !atraso && dias >= 20) {
          const pg = await central('POST', '/mensual/cobros', { documentoId: d.documentoId, fecha: `${sig}-01`, monto: saldo, forma: 'Transferencia', referencia: `TRF-${sig}` });
          if (pg.ok) H.metricas.cobrosCxc = (H.metricas.cobrosCxc ?? 0) + 1;
        }
      }
      H.metricas.cxcMaxPendiente = Math.max(H.metricas.cxcMaxPendiente ?? 0, docs.length);
    }
    // Cierre del período anterior (día 10)
    AHORA = enLocal(`${sig}-10`, '16:00');
    const c = await central('POST', `/mensual/periodos/${mes}/cerrar`, { forzar: false }, { silencioso: true });
    if (!c.ok) {
      nota('Cierre mensual', `No se pudo cerrar ${mes}: ${c.j.mensaje ?? JSON.stringify(c.j).slice(0, 300)}`);
      const f = await central('POST', `/mensual/periodos/${mes}/cerrar`, { forzar: true, motivo: 'Cierre forzado por la gerencia en la simulación' }, { silencioso: true });
      if (f.ok) H.metricas.periodosForzados = (H.metricas.periodosForzados ?? 0) + 1;
    } else H.metricas.periodosCerrados = (H.metricas.periodosCerrados ?? 0) + 1;
    // Reportes del mes vs la verdad
    for (const pid of ['octava', 'cruzroja']) {
      const dias = Object.entries(verdad.porDia[pid] ?? {}).filter(([f]) => f.startsWith(mes));
      const tot = r2(dias.reduce((a, [, v]) => a + v.total, 0));
      const t1 = real();
      const vd = await central('GET', `/reportes/ventas-diarias?desde=${mes}-01&hasta=${sumarDias(`${sig}-01`, -1)}&parqueo=${pid}`);
      const totSis = vd.ok ? r2((vd.j.parqueos?.[0]?.dias ?? []).reduce((a, x) => a + x.total, 0)) : null;
      if (totSis !== null && Math.abs(totSis - tot) > 0.011) nota('Reportes', `${PQ[pid].nombre} ${mes}: ventas diarias suman $${totSis} y lo cobrado fue $${tot}`);
      const f07 = await central('GET', `/mensual/f07?periodo=${mes}&parqueo=${pid}`);
      const lib = await central('GET', `/mensual/libro-contribuyentes?periodo=${mes}&parqueo=${pid}`);
      const anexo = await central('GET', `/mensual/anexo?periodo=${mes}&tipo=consumidor-final&parqueo=${pid}`);
      const control = await central('GET', `/mensual/control?periodo=${mes}&parqueo=${pid}`);
      const partida = await central('GET', `/mensual/partida?periodo=${mes}&parqueo=${pid}`);
      const ind = await central('GET', `/reportes/indicadores?desde=${mes}-01&hasta=${sumarDias(`${sig}-01`, -1)}&parqueo=${pid}`);
      ((H.metricas.mensual ??= {})[mes] ??= {})[pid] = {
        cobradoSimulacion: tot,
        ventasDiarias: totSis,
        f07: f07.ok ? resumenF07(f07.j) : f07.j.mensaje,
        control: control.ok ? recortar(control.j) : control.j.mensaje,
        partidaCuadra: partida.ok ? cuadra(partida.j) : partida.j.mensaje,
        indicadores: ind.ok ? 'ok' : ind.j.mensaje,
        msReportes: real() - t1,
      };
    }
  }

  function resumenF07(j) {
    const s = JSON.stringify(j);
    return s.length > 400 ? JSON.parse(JSON.stringify(j, (k, v) => (Array.isArray(v) && v.length > 5 ? `[${v.length} filas]` : v))) : j;
  }
  function recortar(j) {
    return JSON.parse(JSON.stringify(j, (k, v) => (Array.isArray(v) && v.length > 6 ? `[${v.length} filas]` : v)));
  }
  function cuadra(p) {
    const lineas = p.lineas ?? p.partida ?? p.asientos ?? [];
    if (!Array.isArray(lineas)) return 'sin líneas';
    const debe = r2(lineas.reduce((a, l) => a + (l.debe ?? 0), 0));
    const haber = r2(lineas.reduce((a, l) => a + (l.haber ?? 0), 0));
    return Math.abs(debe - haber) < 0.011 ? `sí ($${debe})` : `NO (debe $${debe}, haber $${haber})`;
  }

  // ---------- Verificación del año ----------
  async function verificar() {
    console.log('\nVerificación del año…');
    const anio = DESDE.slice(0, 4);
    const hasta = sumarDias(DESDE, DIAS - 1);
    for (const pid of ['octava', 'cruzroja']) {
      const t1 = real();
      const vd = await central('GET', `/reportes/ventas-diarias?desde=${DESDE}&hasta=${hasta}&parqueo=${pid}`);
      const msVd = real() - t1;
      const sis = new Map((vd.j.parqueos?.[0]?.dias ?? []).map((x) => [x.fecha, x]));
      let difDias = 0;
      const ejemplos = [];
      for (const [f, v] of Object.entries(verdad.porDia[pid] ?? {})) {
        const x = sis.get(f);
        if (!x || Math.abs(x.total - v.total) > 0.011 || x.documentos !== v.documentos) {
          difDias++;
          if (ejemplos.length < 5) ejemplos.push({ fecha: f, sistema: x ? { documentos: x.documentos, total: x.total } : null, simulacion: { documentos: v.documentos, total: v.total } });
        }
      }
      const totV = r2(Object.values(verdad.porDia[pid] ?? {}).reduce((a, v) => a + v.total, 0));
      const totS = r2([...sis.values()].reduce((a, x) => a + x.total, 0));
      (H.metricas.anual ??= {})[pid] = { cobradoSimulacion: totV, reportadoSistema: totS, diasConDiferencia: difDias, ejemplos, msReporteAnual: msVd };
      const ind = await central('GET', `/reportes/indicadores?desde=${DESDE}&hasta=${hasta}&parqueo=${pid}`);
      H.metricas.anual[pid].msIndicadoresAnual = ind.ms;
      H.metricas.anual[pid].indicadores = ind.ok ? 'ok' : ind.j.mensaje;
      const tend = await central('GET', `/reportes/indicadores/tendencia?desde=${DESDE}&hasta=${hasta}&parqueo=${pid}`);
      H.metricas.anual[pid].msTendenciaAnual = tend.ms;
      const oc = await central('GET', `/reportes/ocupacion?desde=${DESDE}&hasta=${hasta}&parqueo=${pid}`);
      H.metricas.anual[pid].msOcupacionAnual = oc.ms;
      const lv = await central('GET', `/reportes/libro-ventas?desde=${DESDE}&hasta=${hasta}&parqueo=${pid}`);
      H.metricas.anual[pid].msLibroVentasAnual = lv.ms;
    }
    // Estado de las cajas
    for (const c of Object.values(cajas)) {
      const e = c.caja.estado();
      const tam = fs.statSync(c.ruta).size + (fs.existsSync(`${c.ruta}-wal`) ? fs.statSync(`${c.ruta}-wal`).size : 0);
      (H.metricas.cajas ??= {})[c.id] = {
        tamanoMB: r2(tam / 1048576),
        colaContingencia: c.caja.colaContingencia().length,
        vehiculosDentroSistema: e.vehiculosDentro,
        vehiculosDentroSimulacion: verdad.dentro[c.parqueo.id].size,
        pendientesSincronizar: c.caja.db?.prepare ? safe(() => c.caja.db.prepare('SELECT COUNT(*) n FROM ventas WHERE sincronizada = 0').get().n) : null,
      };
      // Numeración de boletos al cambiar de año
      const nums = safe(() => c.caja.db.prepare("SELECT numero FROM boletos ORDER BY rowid DESC LIMIT 1").get().numero);
      H.metricas.cajas[c.id].ultimoBoleto = nums;
    }
    // Abonos vencidos, cxc y alertas finales
    const cxc = await central('GET', `/mensual/cxc?corte=${hasta}`);
    H.metricas.cxcFinal = cxc.ok ? recortar(cxc.j) : cxc.j.mensaje;
    const per = await central('GET', '/mensual/periodos');
    H.metricas.periodos = per.ok ? recortar(per.j) : per.j.mensaje;
    const fug = await central('GET', `/reportes/fugas?desde=${DESDE}&hasta=${hasta}`);
    H.metricas.fugas = fug.ok ? recortar(fug.j) : fug.j.mensaje;
    const tamDb = await pool.query("SELECT pg_size_pretty(pg_database_size(current_database())) t");
    H.metricas.tamanoCentral = tamDb.rows[0].t;
    const cuentas = await pool.query("SELECT (SELECT COUNT(*) FROM ventas) ventas, (SELECT COUNT(*) FROM turnos) turnos, (SELECT COUNT(*) FROM bitacora) bitacora, (SELECT COUNT(*) FROM camaras) camaras").catch((e) => ({ rows: [{ error: e.message }] }));
    H.metricas.filasCentral = cuentas.rows[0];
    H.metricas.boletos = verdad.boletos;
    H.metricas.cobros = verdad.ventas.length;
    H.metricas.impresiones = impresora.impresos;
  }
  function safe(f) {
    try {
      return f();
    } catch (e) {
      return `error: ${e.message}`;
    }
  }
}

const MAYO_BAJA = `${DESDE.slice(0, 4)}-05-15`;

principal().catch((e) => {
  console.error('La simulación se detuvo:', e);
  fs.writeFileSync(SALIDA, JSON.stringify({ fallo: String(e?.stack ?? e), errores: [...H.errores.entries()], notas: H.notas, metricas: H.metricas }, null, 2));
  process.exit(1);
});

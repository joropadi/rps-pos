/**
 * Datos ficticios para demos: ~3 meses de ventas y cierres de caja de ambos parqueos,
 * con el horario proyectado de La Octava (6:00–1:00). Nunca se usa en producción.
 */
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { TARIFAS_RPS_2026, calcularCobro, desglosarIva, type TipoVehiculo } from '@rps/tarifas';
import { fechaOperacion } from '../comun/fechas';
import { PARQUEOS } from '../config';
import { hashClave } from '../admin/administracion';
import { fechaLocal } from '../comun/fechas';
import { calcularDocumento, PUNTO_VENTA_OFICINA } from '../oficina/oficina';

function generador(semilla: number) {
  let a = semilla;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const OFFSET_MS = -6 * 3_600_000;
const p2 = (n: number) => String(n).padStart(2, '0');
const isoLocal = (ms: number) => {
  const d = new Date(ms + OFFSET_MS);
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}T${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}-06:00`;
};
/** Instante de una hora local de El Salvador en la fecha dada (AAAA-MM-DD). */
const enLocal = (fecha: string, hora: number, minuto = 0) => Date.parse(`${fecha}T00:00:00-06:00`) + hora * 3_600_000 + minuto * 60_000;

const TIPOS: TipoVehiculo[] = ['moto', 'liviano', 'camion_pequeno', 'camion_grande'];
const MEZCLA: Record<string, number[]> = { octava: [15, 75, 7, 3], cruzroja: [20, 72, 6, 2] };
const PREFIJO: Record<TipoVehiculo, string> = { moto: 'M', liviano: 'P', camion_pequeno: 'C', camion_grande: 'C' };
const CAJEROS = { octava: ['Ana López', 'Carlos Méndez', 'José Rivas'], cruzroja: ['Marta Pérez'] } as const;

interface Venta {
  id: string; parqueo: string; caja: string; boleto: string; placa: string; tipo: TipoVehiculo; entrada: string; salida: string;
  fecha: string; perdido: boolean; total: number; gravada: number; iva: number; cajero: string; control: string; codigo: string;
  sello: string; contingencia: boolean; transmitida: string | null;
}

/** Usuarios de la demo, todos con la contraseña 1234 (igual que la demo aprobada). */
export const USUARIOS_DEMO = [
  { usuario: 'alopez', nombre: 'Ana López', rol: 'Cajero', parqueos: ['octava'] },
  { usuario: 'cmendez', nombre: 'Carlos Méndez', rol: 'Cajero', parqueos: ['octava'] },
  // José Rivas cubre turnos en los dos parqueos.
  { usuario: 'jrivas', nombre: 'José Rivas', rol: 'Cajero', parqueos: ['octava', 'cruzroja'] },
  { usuario: 'mperez', nombre: 'Marta Pérez', rol: 'Cajero', parqueos: ['cruzroja'] },
  { usuario: 'lherrera', nombre: 'Lucía Herrera', rol: 'Facturación oficina', parqueos: null },
  // Supervisora: autoriza anulaciones, cortesías, retiros y aprueba cierres en los dos parqueos.
  { usuario: 'sgomez', nombre: 'Sandra Gómez', rol: 'Supervisor', parqueos: null },
  { usuario: 'admin', nombre: 'Administrador RPS', rol: 'Administrador', parqueos: null },
] as const;

const CLIENTES_DEMO = [
  { nombre: 'Comercial El Roble, S.A. de C.V.', tipo: 'Jurídico', nit: '0614-010190-101-1', nrc: '12345-6', correo: 'facturas@elroble.com.sv', abonado: false },
  { nombre: 'Transportes Lempa, S.A. de C.V.', tipo: 'Jurídico', nit: '0614-150305-102-3', nrc: '23456-7', correo: 'contabilidad@tlempa.com.sv', abonado: true },
  { nombre: 'Institución de gobierno (ejemplo)', tipo: 'Gobierno', nit: '0614-010101-001-0', nrc: '', correo: 'ucp@gob.sv', abonado: true },
  { nombre: 'Juan Carlos Rivas', tipo: 'Persona natural', nit: '0614-120885-103-5', nrc: '', correo: '', abonado: false },
  { nombre: 'Servicios de vigilancia (sujeto excluido)', tipo: 'Sujeto excluido', nit: '0614-300790-104-8', nrc: '', correo: '', abonado: false },
] as const;

export async function sembrarDemo(pool: Pool, opciones: { dias?: number; hoy?: Date } = {}): Promise<{ ventas: number; turnos: number }> {
  const R = generador(20261210);
  const elegir = (pesos: number[]) => {
    const s = pesos.reduce((a, b) => a + b, 0);
    let x = R() * s;
    for (let i = 0; i < pesos.length; i++) if ((x -= pesos[i]!) <= 0) return i;
    return pesos.length - 1;
  };
  const gauss = () => Math.sqrt(-2 * Math.log(R() || 1e-9)) * Math.cos(2 * Math.PI * R());
  const hoy = new Date((opciones.hoy ?? new Date()).getTime() + OFFSET_MS).toISOString().slice(0, 10);
  const dias = opciones.dias ?? 92;
  const fechas = Array.from({ length: dias }, (_, i) => {
    const d = new Date(`${hoy}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - dias + i);
    return d.toISOString().slice(0, 10);
  });
  // Cortes de energía de hasta una hora: las ventas de esa hora salen en contingencia.
  const cortes = new Set(fechas.filter(() => R() < 0.08).map((f) => `octava|${f}|${8 + Math.floor(R() * 13)}`));
  fechas.filter(() => R() < 0.03).forEach((f) => cortes.add(`cruzroja|${f}|${8 + Math.floor(R() * 8)}`));

  const ventas: Venta[] = [];
  const correlativo: Record<string, number> = { octava: 0, cruzroja: 0 };
  for (const [di, fecha] of fechas.entries()) {
    const dow = new Date(`${fecha}T12:00:00Z`).getUTCDay();
    const crecimiento = 1 + (di / dias) * 0.08;
    for (const parqueoId of ['octava', 'cruzroja'] as const) {
      const parqueo = PARQUEOS[parqueoId]!;
      if (parqueoId === 'cruzroja' && (dow === 0 || dow === 6)) continue;
      const llegadas: { hora: number; media: number }[] = [];
      if (parqueoId === 'octava') {
        const f = [0.45, 1, 1, 1, 1.05, 1.1, 0.72][dow]!;
        const hd = [4, 9, 10, 8, 6, 6, 8, 8, 6, 5, 5, 5, 4];
        const hn = [9, 8, 6, 4, 2, 1];
        for (let i = 0; i < Math.round((265 + gauss() * 22) * f * crecimiento); i++) llegadas.push({ hora: 6 + elegir(hd), media: 1.6 });
        for (let i = 0; i < Math.round((215 + gauss() * 25) * f * crecimiento); i++) llegadas.push({ hora: 19 + elegir(hn), media: 1.7 });
      } else {
        const hd = [10, 9, 7, 6, 5, 5, 6, 5, 4, 2];
        for (let i = 0; i < Math.round((62 + gauss() * 10) * crecimiento); i++) llegadas.push({ hora: 7 + elegir(hd), media: 1.4 });
      }
      for (const l of llegadas) {
        const tipo = TIPOS[elegir(MEZCLA[parqueoId]!)]!;
        const e = enLocal(fecha, l.hora, Math.floor(R() * 60));
        const cierre = parqueoId === 'octava' ? enLocal(fecha, 25) : enLocal(fecha, 17);
        let s = e + Math.max(4 * 60_000, Math.exp(Math.log(l.media) + gauss() * 0.7) * 3_600_000);
        if (s > cierre - 300_000) {
          if (R() < (parqueoId === 'octava' ? 0.04 : 0.02)) s = enLocal(fecha, parqueoId === 'octava' ? 30 : 31) + R() * 3 * 3_600_000;
          else s = Math.max(e + 300_000, cierre - (5 + R() * 45) * 60_000);
        }
        if (s >= enLocal(hoy, 0)) continue;
        const perdido = R() < 0.006;
        const entrada = isoLocal(e);
        const salida = isoLocal(s);
        const total = calcularCobro({ tipo, entrada, salida, boletoPerdido: perdido, horario: parqueo.horario, tabla: TARIFAS_RPS_2026 }).total;
        const { gravada, iva } = desglosarIva(total);
        const fechaOp = fechaOperacion(salida, Number(parqueo.horario.abre.slice(0, 2)));
        const horaSalida = new Date(s + OFFSET_MS).getUTCHours();
        const contingencia = cortes.has(`${parqueoId}|${fechaOp}|${horaSalida}`);
        const turno = parqueoId === 'cruzroja' ? 0 : horaSalida >= 6 && horaSalida < 14 ? 0 : horaSalida >= 14 && horaSalida < 20 ? 1 : 2;
        const n = ++correlativo[parqueoId]!;
        ventas.push({
          id: randomUUID(), parqueo: parqueoId, caja: `${parqueoId}-1`, boleto: `${fecha.slice(0, 4)}-${String(n).padStart(6, '0')}`,
          placa: `${PREFIJO[tipo]}${100000 + Math.floor(R() * 899999)}`, tipo, entrada, salida, fecha: fechaOp, perdido, total, gravada, iva,
          cajero: CAJEROS[parqueoId][turno]!, control: `DTE-01-${parqueo.establecimiento}${parqueo.puntoVenta}-${String(n).padStart(15, '0')}`,
          codigo: randomUUID().toUpperCase(), sello: `2026${Math.floor(R() * 1e15).toString(16).toUpperCase().padStart(36, '0')}`,
          contingencia, transmitida: contingencia ? new Date(s + (60 + R() * 60) * 60_000).toISOString() : null,
        });
      }
    }
  }

  // Cerca de 3 de cada 10 cobros con tarjeta (crédito o débito), con el voucher del terminal.
  const MARCAS = ['Visa', 'Visa', 'Mastercard', 'American Express'] as const;
  const formaDe = (i: number) => (i % 10 < 2 ? 'tarjeta_credito' : i % 10 === 2 ? 'tarjeta_debito' : 'efectivo');
  const tarjetaDe = (i: number) =>
    formaDe(i) === 'efectivo'
      ? null
      : JSON.stringify({ marca: MARCAS[i % 4], ultimos4: String(1000 + ((i * 7919) % 9000)), autorizacion: String(100000 + ((i * 104729) % 900000)) });
  ventas.forEach((v, i) => ((v as Venta & { forma?: string }).forma = formaDe(i)));
  const cols = 24;
  for (let i = 0; i < ventas.length; i += 400) {
    const lote = ventas.slice(i, i + 400);
    const valores: unknown[] = [];
    const filas = lote.map((v, k) => {
      valores.push(v.id, v.parqueo, v.caja, v.boleto, v.placa, v.tipo, v.entrada, v.salida, v.fecha, v.perdido, v.total, v.gravada, v.iva,
        v.total, false, formaDe(i + k), v.cajero, v.control, v.codigo, v.sello, 'sellado', v.contingencia, v.transmitida, tarjetaDe(i + k));
      return `(${Array.from({ length: cols }, (_, j) => `$${k * cols + j + 1}`).join(',')})`;
    });
    await pool.query(
      `INSERT INTO ventas (id, parqueo_id, caja_id, boleto, placa, tipo_vehiculo, entrada, salida, fecha_operacion, boleto_perdido,
         total, gravada, iva, total_calculado, observada, forma_pago, cajero, dte_numero_control, dte_codigo_generacion, dte_sello,
         dte_estado, emitida_en_contingencia, transmitida_en, tarjeta) VALUES ${filas.join(',')}`,
      valores,
    );
  }

  // Un cierre por cajero y jornada, con diferencias ocasionales.
  const porTurno = new Map<string, { parqueo: string; fecha: string; cajero: string; docs: number; total: number; tarjeta: number; ini: number; fin: number }>();
  for (const v of ventas) {
    const k = `${v.parqueo}|${v.fecha}|${v.cajero}`;
    const t = porTurno.get(k) ?? { parqueo: v.parqueo, fecha: v.fecha, cajero: v.cajero, docs: 0, total: 0, tarjeta: 0, ini: Infinity, fin: 0 };
    t.docs++;
    t.total += v.total;
    if ((v as Venta & { forma?: string }).forma !== 'efectivo') t.tarjeta += v.total;
    t.ini = Math.min(t.ini, Date.parse(v.salida) - 30 * 60_000);
    t.fin = Math.max(t.fin, Date.parse(v.salida) + 10 * 60_000);
    porTurno.set(k, t);
  }
  let turnos = 0;
  const ultimaFecha = fechas.at(-1)!;
  const recientes = new Set(fechas.slice(-2));
  // Por jornada y parqueo: efectivo a depositar y tarjeta, para depósitos, lotes y cierres diarios de la demo.
  const jornadas = new Map<string, { parqueo: string; fecha: string; deposito: number; tarjeta: number; ventas: number }>();
  for (const t of porTurno.values()) {
    const total = Math.round(t.total * 100) / 100;
    const tarjeta = Math.round(t.tarjeta * 100) / 100;
    const efectivo = Math.round((total - tarjeta) * 100) / 100;
    const dif = R() < 0.08 ? Math.round((R() - 0.5) * 400) / 100 : 0;
    const declarado = Math.round((25 + efectivo + dif) * 100) / 100;
    // Las diferencias de los últimos dos días siguen pendientes de revisión del supervisor.
    const revision = dif === 0 ? 'no_requiere' : recientes.has(t.fecha) ? 'pendiente' : 'aprobado';
    await pool.query(
      `INSERT INTO turnos (id, parqueo_id, caja_id, cajero, abierto_en, cerrado_en, fecha_operacion, fondo, documentos, total_ventas, declarado, diferencia, total_efectivo, total_tarjeta,
         fondo_queda, justificacion, revision_estado, revisado_por, revisado_en, comentario_revision)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
      [
        randomUUID(), t.parqueo, `${t.parqueo}-1`, t.cajero, isoLocal(t.ini), isoLocal(t.fin), t.fecha, 25, t.docs, total, declarado, dif, efectivo, tarjeta,
        25, dif ? (dif < 0 ? 'Faltante al contar; se revisó la gaveta' : 'Sobrante: cliente no esperó el cambio') : null,
        revision, revision === 'aprobado' ? 'Sandra Gómez' : null, revision === 'aprobado' ? isoLocal(t.fin + 3_600_000) : null, revision === 'aprobado' ? 'Justificación aceptada' : null,
      ],
    );
    const kj = `${t.parqueo}|${t.fecha}`;
    const j = jornadas.get(kj) ?? { parqueo: t.parqueo, fecha: t.fecha, deposito: 0, tarjeta: 0, ventas: 0 };
    j.deposito = Math.round((j.deposito + declarado - 25) * 100) / 100;
    j.tarjeta = Math.round((j.tarjeta + tarjeta) * 100) / 100;
    j.ventas = Math.round((j.ventas + total) * 100) / 100;
    jornadas.set(kj, j);
    turnos++;
    await pool.query('INSERT INTO bitacora (id, momento, origen, parqueo_id, usuario, accion) VALUES ($1,$2,$3,$4,$5,$6),($7,$8,$9,$10,$11,$12)', [
      randomUUID(), isoLocal(t.ini), `caja ${t.parqueo}-1`, t.parqueo, t.cajero, 'Apertura de turno con fondo de $25.00',
      randomUUID(), isoLocal(t.fin), `caja ${t.parqueo}-1`, t.parqueo, t.cajero, `Cierre de turno: ${t.docs} cobros, $${total.toFixed(2)}, diferencia $${dif.toFixed(2)}`,
    ]);
  }

  // Usuarios, tarifa inicial y clientes de oficina.
  for (const u of USUARIOS_DEMO) {
    const { sal, hash } = hashClave('1234');
    await pool.query('INSERT INTO usuarios (usuario, nombre, rol, parqueo_id, parqueos, sal, hash) VALUES ($1,$2,$3,$4,$5,$6,$7)', [
      u.usuario, u.nombre, u.rol, u.parqueos?.[0] ?? null, u.parqueos ? JSON.stringify(u.parqueos) : 'todos', sal, hash,
    ]);
  }
  const inicio = `${fechas[0]}T00:00:00-06:00`;
  await pool.query('INSERT INTO tarifas (vigente_desde, tabla, creado_por) VALUES ($1,$2,$3)', [inicio, JSON.stringify(TARIFAS_RPS_2026), 'Administrador RPS']);
  const clientes: { id: string; c: (typeof CLIENTES_DEMO)[number] }[] = [];
  for (const c of CLIENTES_DEMO) {
    const id = randomUUID();
    clientes.push({ id, c });
    await pool.query('INSERT INTO clientes (id, nombre, tipo, nit, nrc, correo, abonado) VALUES ($1,$2,$3,$4,$5,$6,$7)', [id, c.nombre, c.tipo, c.nit, c.nrc, c.correo, c.abonado]);
  }

  // Documentos de oficina: mensualidades de abonados, crédito fiscal, sujeto excluido y una nota de crédito.
  const nOficina: Record<string, number> = {};
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const emitirDemo = async (fecha: string, tipo: 'CCF' | 'FCF' | 'NC' | 'FSE', cli: (typeof clientes)[number], descripcion: string, cantidad: number, precio: number, rel: string | null = null) => {
    const p = PARQUEOS.octava!;
    const cod = { CCF: '03', FCF: '01', NC: '05', FSE: '14' }[tipo];
    const n = (nOficina[cod] = (nOficina[cod] ?? 0) + 1);
    const control = `DTE-${cod}-${p.establecimiento}${PUNTO_VENTA_OFICINA}-${String(n).padStart(15, '0')}`;
    const m = calcularDocumento(tipo, cantidad, precio);
    const momento = isoLocal(enLocal(fecha, 9 + Math.floor(R() * 7), Math.floor(R() * 60)));
    await pool.query(
      `INSERT INTO documentos (id, tipo, parqueo_id, cliente_id, cliente_nombre, cliente_nit, cliente_nrc, descripcion, cantidad, precio_unitario,
         subtotal, iva, total, documento_relacionado, numero_control, codigo_generacion, sello, estado, emitido_por, emitido_en, transmitido_en)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,
      [randomUUID(), tipo, 'octava', cli.id, cli.c.nombre, cli.c.nit, cli.c.nrc, descripcion, cantidad, precio, m.subtotal, m.iva, m.total, rel, control,
        randomUUID().toUpperCase(), `2026${Math.floor(R() * 1e15).toString(16).toUpperCase().padStart(36, '0')}`, 'sellado', 'Lucía Herrera', momento, momento],
    );
    return control;
  };
  let ultimoCcf = '';
  for (const fecha of fechas) {
    const d = new Date(`${fecha}T12:00:00Z`);
    const dia = d.getUTCDate();
    const mes = MESES[d.getUTCMonth()];
    if (dia === 1 || fecha === fechas[0]) {
      ultimoCcf = await emitirDemo(fecha, 'CCF', clientes[1]!, `Servicio de estacionamiento mensual de ${mes}, 12 espacios para flota, La Octava`, 12, 60);
      await emitirDemo(fecha, 'FCF', clientes[2]!, `Servicio de estacionamiento para vehículos oficiales de la institución durante ${mes}, según orden de compra y contrato vigente, espacios asignados en La Octava`, 8, 67.8);
    }
    if (dia === 15) await emitirDemo(fecha, 'FSE', clientes[4]!, `Servicio de vigilancia nocturna, quincena de ${mes}`, 1, 300);
    if (R() < 0.12) await emitirDemo(fecha, 'CCF', clientes[0]!, 'Servicio de estacionamiento para clientes, vales canjeados', 40 + Math.floor(R() * 60), 1.5);
    if (R() < 0.05) await emitirDemo(fecha, 'FCF', clientes[3]!, 'Servicio de estacionamiento mensual, 1 espacio, La Octava', 1, 45);
    if (dia === 20 && ultimoCcf) await emitirDemo(fecha, 'NC', clientes[1]!, 'Descuento por 2 espacios no utilizados en el mes', 2, 60, ultimoCcf);
  }

  // Lecturas de cámara de las últimas dos semanas y casos de fuga en todo el período.
  const camaras: unknown[][] = [];
  const corte = fechas[Math.max(0, fechas.length - 14)]!;
  for (const v of ventas) {
    if (v.fecha < corte || v.entrada.slice(0, 10) < corte) continue;
    // La cámara lee la placa unos segundos antes del boleto; cerca de 6 de cada 100 entradas el cajero la digita (sin lectura).
    if (R() > 0.06) camaras.push([randomUUID(), v.parqueo, `${v.parqueo}-1`, 'entrada', R() < 0.004 ? v.placa.slice(0, -1) + ((Number(v.placa.at(-1)) + 3) % 10) : v.placa, isoLocal(Date.parse(v.entrada) - (3 + R() * 9) * 1000)]);
    camaras.push([randomUUID(), v.parqueo, `${v.parqueo}-1`, 'salida', v.placa, isoLocal(Date.parse(v.salida) - (18 + R() * 40) * 1000)]);
  }
  for (const fecha of fechas.filter((f) => f >= corte)) {
    for (const parqueoId of ['octava', 'cruzroja'] as const) {
      if (R() > (parqueoId === 'octava' ? 0.35 : 0.12)) continue;
      const ms = enLocal(fecha, 8 + Math.floor(R() * 10), Math.floor(R() * 60));
      const placa = `P${100000 + Math.floor(R() * 899999)}`;
      camaras.push([randomUUID(), parqueoId, `${parqueoId}-1`, 'entrada', placa, isoLocal(ms)]);
      if (R() < 0.55) camaras.push([randomUUID(), parqueoId, `${parqueoId}-1`, 'salida', placa, isoLocal(ms + (30 + R() * 180) * 60_000)]);
    }
  }
  for (let i = 0; i < camaras.length; i += 500) {
    const lote = camaras.slice(i, i + 500);
    await pool.query(
      `INSERT INTO camaras (id, parqueo_id, caja_id, camara, placa, momento) VALUES ${lote.map((_, k) => `(${[1, 2, 3, 4, 5, 6].map((j) => `$${k * 6 + j}`).join(',')})`).join(',')}`,
      lote.flat(),
    );
  }
  // Cierre diario aprobado (con depósito y cierre de lote) de todas las jornadas menos las dos últimas.
  for (const j of jornadas.values()) {
    if (recientes.has(j.fecha) || j.fecha > ultimaFecha) continue;
    const siguiente = fechas[fechas.indexOf(j.fecha) + 1] ?? j.fecha;
    if (j.deposito > 0) {
      await pool.query('INSERT INTO depositos (id, parqueo_id, fecha, banco, cuenta, boleta, monto, fecha_deposito, registrado_por) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [
        randomUUID(), j.parqueo, j.fecha, 'Banco Agrícola', '0123-456789', String(100000 + Math.floor(R() * 899999)), j.deposito, siguiente, 'Sandra Gómez',
      ]);
    }
    if (j.tarjeta > 0) {
      await pool.query('INSERT INTO lotes_tarjeta (id, parqueo_id, fecha, terminal, lote, monto, registrado_por) VALUES ($1,$2,$3,$4,$5,$6,$7)', [randomUUID(), j.parqueo, j.fecha, `POS-${j.parqueo === 'octava' ? 1 : 2}`, String(Math.floor(R() * 9000) + 1000), j.tarjeta, 'Sandra Gómez']);
    }
    await pool.query("INSERT INTO cierres_diarios (parqueo_id, fecha, estado, resumen, comentario, aprobado_por, aprobado_en) VALUES ($1,$2,'aprobado',$3,NULL,'Sandra Gómez',$4)", [
      j.parqueo, j.fecha, JSON.stringify({ ventas: { total: j.ventas }, efectivo: { aDepositar: j.deposito, depositado: j.deposito }, tarjetas: { vendido: j.tarjeta, lotes: j.tarjeta } }), isoLocal(enLocal(siguiente, 9)),
    ]);
  }
  // Meses anteriores completos: cerrados.
  for (const m of [...new Set(fechas.map((f) => f.slice(0, 7)))].filter((m) => m < ultimaFecha.slice(0, 7))) {
    await pool.query("INSERT INTO periodos (periodo, estado, cerrado_por, cerrado_en) VALUES ($1, 'cerrado', 'Administrador RPS', $2)", [m, isoLocal(enLocal(`${m}-28`, 10) + 5 * 86_400_000)]);
  }
  // Eventos de control de las cajas: cortesías, retiros, depuraciones, reimpresiones y anulaciones.
  const tiposEv: [string, number, number | null, boolean][] = [
    ['cortesia', 0.25, 2, true], ['retiro', 0.6, 40, true], ['boleto_depurado', 0.08, null, true], ['reimpresion_factura', 0.3, 2, false], ['boleto_anulado', 0.1, null, true], ['convenio', 0.5, 1, false],
    ['boleto_corregido', 0.9, null, false], ['fondo_diferente', 0.05, 5, false], ['sobrecupo', 0.04, null, true], ['usuario_bloqueado', 0.03, null, false], ['anulacion', 0.2, 3, true],
  ];
  const evs: unknown[][] = [];
  for (const fecha of fechas) {
    for (const parqueoId of ['octava', 'cruzroja'] as const) {
      for (const [tipo, p, monto, aut] of tiposEv) {
        if (R() > p) continue;
        const cajero = CAJEROS[parqueoId][Math.floor(R() * CAJEROS[parqueoId].length)]!;
        evs.push([`${parqueoId}-1:demo-${randomUUID()}`, `${parqueoId}-1`, parqueoId, tipo, isoLocal(enLocal(fecha, 8 + Math.floor(R() * 12), Math.floor(R() * 60))), cajero, aut ? 'Sandra Gómez' : null, monto, JSON.stringify({ motivo: tipo === 'cortesia' ? 'Vehículo de emergencia' : tipo === 'boleto_depurado' ? 'No está en el parqueo al hacer inventario' : tipo === 'boleto_anulado' ? 'Placa mal digitada' : 'Demo' })]);
      }
    }
  }
  for (let i = 0; i < evs.length; i += 200) {
    const lote = evs.slice(i, i + 200);
    await pool.query(
      `INSERT INTO eventos_control (id, caja_id, parqueo_id, tipo, momento, usuario, autorizado_por, monto, detalle) VALUES ${lote.map((_, k) => `(${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((j) => `$${k * 9 + j}`).join(',')})`).join(',')}`,
      lote.flat(),
    );
  }
  // Pagos de clientes: los documentos de más de 45 días están cobrados; algunos más recientes, en parte.
  const docsOf = await pool.query("SELECT id, total, emitido_en FROM documentos WHERE tipo IN ('CCF', 'FCF')");
  for (const d of docsOf.rows) {
    const dias = (enLocal(ultimaFecha, 12) - new Date(d.emitido_en).getTime()) / 86_400_000;
    const total = Number(d.total);
    const monto = dias > 45 ? total : dias > 20 && R() < 0.5 ? Math.round(total * 0.5 * 100) / 100 : 0;
    if (monto > 0) {
      await pool.query('INSERT INTO cobros (id, documento_id, fecha, monto, forma, referencia, registrado_por) VALUES ($1,$2,$3,$4,$5,$6,$7)', [
        randomUUID(), d.id, fechaLocal(new Date(d.emitido_en).getTime() + Math.min(dias, 30) * 86_400_000), monto, 'Transferencia', `TRF-${Math.floor(R() * 900000) + 100000}`, 'Lucía Herrera',
      ]);
    }
  }

  // Convenios con comercios, una tarifa especial de evento y abonos de flota.
  const conv: [string, string, string, number, string | null][] = [
    ['Farmacia San Nicolás (1 hora gratis)', 'horas_gratis', '', 1, null],
    ['Banco Cuscatlán (50 %)', 'porcentaje', '', 50, JSON.stringify(['octava'])],
    ['Restaurante El Zócalo ($1.00 menos)', 'monto_fijo', '', 1, null],
    ['Hospital Cruz Roja (tarifa plana $1.50)', 'tarifa_plana', '', 1.5, JSON.stringify(['cruzroja'])],
  ];
  for (const [nombre, tipo, , valor, parqueos] of conv) {
    await pool.query('INSERT INTO convenios (id, nombre, tipo, valor, parqueos, activo) VALUES ($1,$2,$3,$4,$5,TRUE)', [randomUUID(), nombre, tipo, valor, parqueos ?? 'todos']);
  }
  const hoyIso = fechas.at(-1)!;
  const finDeMes = `${hoyIso.slice(0, 7)}-${String(new Date(Date.UTC(Number(hoyIso.slice(0, 4)), Number(hoyIso.slice(5, 7)), 0)).getUTCDate()).padStart(2, '0')}`;
  await pool.query('INSERT INTO eventos_tarifa (id, nombre, parqueos, desde, hasta, monto_por_tipo, activo, creado_por) VALUES ($1,$2,$3,$4,$5,$6,TRUE,$7)', [
    randomUUID(),
    'Concierto en el Centro Histórico',
    JSON.stringify(['octava']),
    `${finDeMes}T14:00:00-06:00`,
    `${finDeMes}T23:59:00-06:00`,
    JSON.stringify({ moto: 2, liviano: 5, camion_pequeno: 8, camion_grande: 10 }),
    'admin',
  ]);
  const abonoFlota = randomUUID();
  const abonoGobierno = randomUUID();
  await pool.query(
    'INSERT INTO abonos (id, cliente_id, placas, parqueos, espacios, precio, tipo_documento, descripcion, desde, hasta, activo) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,TRUE)',
    [abonoFlota, clientes[1]!.id, JSON.stringify(['C123456', 'C234567', 'C345678', 'P777777']), JSON.stringify(['octava']), 12, 720, 'CCF', 'Servicio de estacionamiento mensual, 12 espacios para flota, La Octava', `${hoyIso.slice(0, 7)}-01`, finDeMes],
  );
  await pool.query(
    'INSERT INTO abonos (id, cliente_id, placas, parqueos, espacios, precio, tipo_documento, descripcion, desde, hasta, activo) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,TRUE)',
    [abonoGobierno, clientes[2]!.id, JSON.stringify(['N1234', 'N5678']), JSON.stringify(['octava']), 8, 542.4, 'FCF', 'Servicio de estacionamiento mensual para vehículos oficiales, 8 espacios, La Octava', `${hoyIso.slice(0, 7)}-01`, finDeMes],
  );
  // Las mensualidades emitidas el día 1 de cada mes quedan ligadas a su abono (facturación de abonados).
  const mensualidades = await pool.query("SELECT id, cliente_id, emitido_en FROM documentos WHERE cliente_id IN ($1, $2) AND tipo IN ('CCF', 'FCF') AND descripcion LIKE 'Servicio de estacionamiento %'", [clientes[1]!.id, clientes[2]!.id]);
  for (const d of mensualidades.rows) {
    if (!fechaLocal(new Date(d.emitido_en).getTime()).endsWith('-01')) continue;
    await pool.query('UPDATE documentos SET abono_id = $2, periodo_abono = $3 WHERE id = $1', [d.id, d.cliente_id === clientes[1]!.id ? abonoFlota : abonoGobierno, fechaLocal(new Date(d.emitido_en).getTime()).slice(0, 7)]);
  }
  // Cámaras de placas de la demo: la de cada computadora de caja, en el carril de entrada.
  await pool.query(
    `INSERT INTO camaras_config (id, parqueo_id, caja_id, carril, nombre, fuente, votos, confianza, actualizada_por) VALUES
     ('cam-octava-entrada', 'octava', 'octava-1', 'entrada', 'Entrada La Octava', 'navegador', 3, 0.6, 'demo'),
     ('cam-cruzroja-entrada', 'cruzroja', 'cruzroja-1', 'entrada', 'Entrada Cruz Roja', 'navegador', 3, 0.6, 'demo')
     ON CONFLICT (id) DO NOTHING`,
  );
  return { ventas: ventas.length, turnos };
}

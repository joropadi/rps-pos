/**
 * Datos ficticios para demos: ~3 meses de ventas y cierres de caja de ambos parqueos,
 * con el horario proyectado de La Octava (6:00–1:00). Nunca se usa en producción.
 */
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { TARIFAS_RPS_2026, calcularCobro, desglosarIva, type TipoVehiculo } from '@rps/tarifas';
import { fechaOperacion } from '../comun/fechas';
import { PARQUEOS } from '../config';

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
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}T${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:00-06:00`;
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

  const cols = 23;
  for (let i = 0; i < ventas.length; i += 400) {
    const lote = ventas.slice(i, i + 400);
    const valores: unknown[] = [];
    const filas = lote.map((v, k) => {
      valores.push(v.id, v.parqueo, v.caja, v.boleto, v.placa, v.tipo, v.entrada, v.salida, v.fecha, v.perdido, v.total, v.gravada, v.iva,
        v.total, false, 'efectivo', v.cajero, v.control, v.codigo, v.sello, 'sellado', v.contingencia, v.transmitida);
      return `(${Array.from({ length: cols }, (_, j) => `$${k * cols + j + 1}`).join(',')})`;
    });
    await pool.query(
      `INSERT INTO ventas (id, parqueo_id, caja_id, boleto, placa, tipo_vehiculo, entrada, salida, fecha_operacion, boleto_perdido,
         total, gravada, iva, total_calculado, observada, forma_pago, cajero, dte_numero_control, dte_codigo_generacion, dte_sello,
         dte_estado, emitida_en_contingencia, transmitida_en) VALUES ${filas.join(',')}`,
      valores,
    );
  }

  // Un cierre por cajero y jornada, con diferencias ocasionales.
  const porTurno = new Map<string, { parqueo: string; fecha: string; cajero: string; docs: number; total: number; ini: number; fin: number }>();
  for (const v of ventas) {
    const k = `${v.parqueo}|${v.fecha}|${v.cajero}`;
    const t = porTurno.get(k) ?? { parqueo: v.parqueo, fecha: v.fecha, cajero: v.cajero, docs: 0, total: 0, ini: Infinity, fin: 0 };
    t.docs++;
    t.total += v.total;
    t.ini = Math.min(t.ini, Date.parse(v.salida) - 30 * 60_000);
    t.fin = Math.max(t.fin, Date.parse(v.salida) + 10 * 60_000);
    porTurno.set(k, t);
  }
  let turnos = 0;
  for (const t of porTurno.values()) {
    const total = Math.round(t.total * 100) / 100;
    const dif = R() < 0.08 ? Math.round((R() - 0.5) * 400) / 100 : 0;
    await pool.query(
      `INSERT INTO turnos (id, parqueo_id, caja_id, cajero, abierto_en, cerrado_en, fecha_operacion, fondo, documentos, total_ventas, declarado, diferencia)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [randomUUID(), t.parqueo, `${t.parqueo}-1`, t.cajero, isoLocal(t.ini), isoLocal(t.fin), t.fecha, 25, t.docs, total, Math.round((25 + total + dif) * 100) / 100, dif],
    );
    turnos++;
  }
  return { ventas: ventas.length, turnos };
}

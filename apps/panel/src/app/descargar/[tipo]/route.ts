import { type NextRequest } from 'next/server';
import { obtenerSesion, puedeVer, type Seccion } from '@/lib/acceso';
import { aExcel, aPdf } from '@/lib/archivos';
import { ErrorCentral } from '@/lib/central';
import type { Documento } from '@/lib/exportar';
import { hoyLocal } from '@/lib/fechas';
import { operacion } from '@/lib/operacion';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const SECCION: Record<string, Seccion> = { 'libro-contribuyentes': 'mensual', partida: 'mensual', control: 'control', cxc: 'cobros' };
const TIPOS = { pdf: 'application/pdf', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv; charset=utf-8' } as const;
const generado = () => new Date().toLocaleString('es-SV', { timeZone: 'America/El_Salvador', dateStyle: 'medium', timeStyle: 'short' });

async function armar(tipo: string, q: URLSearchParams): Promise<Documento | string> {
  const periodo = /^\d{4}-\d{2}$/.test(q.get('periodo') ?? '') ? q.get('periodo')! : hoyLocal().slice(0, 7);
  if (tipo === 'libro-contribuyentes') {
    const { filas } = await operacion.libroContribuyentes(periodo);
    const parqueos = [...new Map(filas.map((f) => [f.parqueo.id, f.parqueo.nombre])).entries()];
    return {
      reporte: tipo, titulo: 'Libro de ventas a contribuyentes', filtros: `Período ${periodo}`, generado: generado(),
      bloques: (parqueos.length ? parqueos : [['-', 'Sin documentos']]).map(([id, nombre]) => {
        const fs = filas.filter((f) => f.parqueo.id === id);
        const s = (k: 'gravada' | 'iva' | 'total') => Math.round(fs.reduce((a, f) => a + f[k], 0) * 100) / 100;
        return {
          parqueo: nombre,
          secciones: [{
            titulo: 'Créditos fiscales y notas de crédito',
            columnas: [
              { titulo: 'Fecha', tipo: 'fecha' }, { titulo: 'Origen', tipo: 'texto', ancho: 0.8 }, { titulo: 'Tipo', tipo: 'texto', ancho: 0.6 }, { titulo: 'Número de control', tipo: 'texto', ancho: 3 },
              { titulo: 'Cliente', tipo: 'texto', ancho: 2.5 }, { titulo: 'NIT', tipo: 'texto', ancho: 1.6 }, { titulo: 'NRC', tipo: 'texto' }, { titulo: 'Gravado', tipo: 'dinero' }, { titulo: 'IVA', tipo: 'dinero' }, { titulo: 'Total', tipo: 'dinero' },
            ],
            filas: fs.map((f) => [f.fecha, f.origen === 'caja' ? 'Caja' : 'Oficina', f.tipo, f.numeroControl, f.cliente, f.nit, f.nrc, f.gravada, f.iva, f.total]),
            total: ['Total', null, null, `${fs.length} documentos`, null, null, null, s('gravada'), s('iva'), s('total')],
          }],
        };
      }),
    };
  }
  if (tipo === 'partida') {
    const { partidas } = await operacion.partida(periodo);
    if (q.get('formato') === 'csv') {
      return ['PARQUEO;PERIODO;CUENTA;NOMBRE;DETALLE;DEBE;HABER', ...partidas.flatMap((p) => p.lineas.map((l) => [p.parqueo.nombre, periodo, l.cuenta, `"${l.nombre}"`, `"${l.detalle}"`, l.debe.toFixed(2), l.haber.toFixed(2)].join(';')))].join('\r\n');
    }
    return {
      reporte: tipo, titulo: 'Partida contable mensual', filtros: `Período ${periodo} · validar con el contador`, generado: generado(),
      bloques: partidas.map((p) => ({
        parqueo: p.parqueo.nombre,
        secciones: [{
          titulo: 'Partida resumen del mes',
          columnas: [{ titulo: 'Cuenta', tipo: 'texto' }, { titulo: 'Nombre', tipo: 'texto', ancho: 2.5 }, { titulo: 'Detalle', tipo: 'texto', ancho: 3 }, { titulo: 'Debe', tipo: 'dinero' }, { titulo: 'Haber', tipo: 'dinero' }],
          filas: p.lineas.map((l) => [l.cuenta, l.nombre, l.detalle, l.debe || null, l.haber || null]),
          total: ['Totales', null, null, p.debe, p.haber],
        }],
      })),
    };
  }
  if (tipo === 'control') {
    const { parqueos } = await operacion.control(periodo);
    return {
      reporte: tipo, titulo: 'Control de operación', filtros: `Período ${periodo}`, generado: generado(),
      bloques: parqueos.map((c) => ({
        parqueo: c.parqueo.nombre,
        secciones: [
          {
            titulo: 'Indicadores de control',
            columnas: [{ titulo: 'Concepto', tipo: 'texto', ancho: 3 }, { titulo: 'Cantidad', tipo: 'entero' }, { titulo: 'Monto', tipo: 'dinero' }],
            filas: [
              ['Cortesías', c.cortesias.cantidad, c.cortesias.monto], ['Convenios', c.convenios.cantidad, c.convenios.monto], ['Anulaciones', c.anulaciones.cantidad, c.anulaciones.monto],
              ['Boletos perdidos', c.boletosPerdidos, null], ['Boletos anulados', c.boletosAnulados.cantidad, null], ['Boletos depurados', c.depuraciones.cantidad, null], ['Correcciones de boleto', c.correcciones.cantidad, null],
              ['Retiros parciales', c.retiros.cantidad, c.retiros.monto], ['Egresos', c.egresos.cantidad, c.egresos.monto], ['Reimpresiones', c.reimpresiones.cantidad, null], ['Entradas con sobrecupo', c.sobrecupos.cantidad, null],
              ['Fondos distintos al abrir', c.fondosDiferentes.cantidad, null], ['Cierres forzados', c.cierresForzados, null],
            ],
          },
          {
            titulo: 'Diferencias de caja por cajero',
            columnas: [{ titulo: 'Cajero', tipo: 'texto', ancho: 2.5 }, { titulo: 'Turnos', tipo: 'entero' }, { titulo: 'Con diferencia', tipo: 'entero' }, { titulo: 'Faltantes', tipo: 'dinero' }, { titulo: 'Sobrantes', tipo: 'dinero' }, { titulo: 'Neto', tipo: 'dinero' }],
            filas: c.diferenciasPorCajero.map((x) => [x.cajero, x.turnos, x.conDiferencia, x.faltantes, x.sobrantes, x.neto]),
          },
        ],
      })),
    };
  }
  // Cuentas por cobrar
  const corte = /^\d{4}-\d{2}-\d{2}$/.test(q.get('corte') ?? '') ? q.get('corte')! : hoyLocal();
  const { parqueos } = await operacion.cxc(corte);
  return {
    reporte: 'cxc', titulo: 'Cuentas por cobrar', filtros: `Saldos al ${corte}`, generado: generado(),
    bloques: parqueos.map((p) => ({
      parqueo: p.parqueo.nombre,
      secciones: [
        { titulo: 'Antigüedad de saldos', columnas: [{ titulo: 'Días', tipo: 'texto' }, { titulo: 'Saldo', tipo: 'dinero' }], filas: p.tramos.map((t) => [t.tramo, t.saldo]), total: ['Total', p.total] },
        {
          titulo: 'Documentos con saldo',
          columnas: [{ titulo: 'Cliente', tipo: 'texto', ancho: 2.5 }, { titulo: 'Tipo', tipo: 'texto', ancho: 0.6 }, { titulo: 'Número de control', tipo: 'texto', ancho: 3 }, { titulo: 'Emitido', tipo: 'fecha' }, { titulo: 'Días', tipo: 'entero' }, { titulo: 'Total', tipo: 'dinero' }, { titulo: 'NC', tipo: 'dinero' }, { titulo: 'Pagado', tipo: 'dinero' }, { titulo: 'Saldo', tipo: 'dinero' }],
          filas: p.documentos.map((d) => [d.cliente, d.tipo, d.numeroControl, d.emitidoEn.slice(0, 10), d.dias, d.total, d.notasCredito, d.cobrado, d.saldo]),
        },
      ],
    })),
  };
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ tipo: string }> }) {
  const sesion = await obtenerSesion();
  if (!sesion) return new Response('Sesión vencida. Vuelva a iniciar sesión.', { status: 401 });
  const { tipo } = await params;
  const seccion = SECCION[tipo];
  if (!seccion) return new Response('Descarga desconocida', { status: 404 });
  if (!puedeVer(sesion.rol, seccion)) return new Response('Su rol no tiene acceso a esta descarga.', { status: 403 });
  const q = req.nextUrl.searchParams;
  const formato = (['pdf', 'xlsx', 'csv'] as const).find((f) => f === q.get('formato')) ?? 'xlsx';
  try {
    const doc = await armar(tipo, q);
    const nombre = `${tipo}-${q.get('periodo') ?? q.get('corte') ?? hoyLocal()}`;
    if (typeof doc === 'string') {
      return new Response('﻿' + doc, { headers: { 'content-type': TIPOS.csv, 'content-disposition': `attachment; filename="${nombre}.csv"`, 'cache-control': 'no-store' } });
    }
    const archivo = formato === 'pdf' ? await aPdf(doc) : await aExcel(doc);
    const ext = formato === 'pdf' ? 'pdf' : 'xlsx';
    return new Response(new Uint8Array(archivo), { headers: { 'content-type': TIPOS[ext], 'content-disposition': `attachment; filename="${nombre}.${ext}"`, 'cache-control': 'no-store' } });
  } catch (e) {
    const msg = e instanceof ErrorCentral ? e.message : 'No se pudo generar el archivo.';
    if (!(e instanceof ErrorCentral)) console.error(e);
    return new Response(msg, { status: 502, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
}

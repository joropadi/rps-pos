import { calcularConReglas, desglosarIva, eventoPara, tarifaVigente, type Convenio, type Descuento, type EventoTarifa, type VersionTarifas } from '@rps/tarifas';
import { fechaOperacion } from '../comun/fechas';
import type { Caja, Parqueo } from '../config';
import type { ItemDte, SolicitudDte } from '../dte/motor-dte';
import type { Cliente } from '../oficina/oficina';
import { CODIGO_FORMA_PAGO, type Venta } from './ventas.schema';
import type { VentaRegistro } from './ventas.repository';

/** Lo que la central necesita para verificar un cobro igual que la caja. */
export interface ContextoCobro {
  versiones: VersionTarifas[];
  eventos: EventoTarifa[];
  convenios: Convenio[];
  clientes: Map<string, Cliente>;
}

/** Total que debió cobrarse según tarifa, evento y descuento declarado. */
export function totalEsperado(parqueo: Parqueo, v: Venta, ctx: ContextoCobro) {
  let descuento: Descuento | null = null;
  if (v.descuento?.tipo === 'cortesia') descuento = { tipo: 'cortesia', motivo: v.descuento.motivo ?? '' };
  else if (v.descuento?.tipo === 'abonado') descuento = { tipo: 'abonado', cliente: v.descuento.nombre };
  else if (v.descuento?.tipo === 'convenio') {
    const c = ctx.convenios.find((x) => x.id === v.descuento!.convenioId);
    if (c) descuento = { tipo: 'convenio', convenio: c };
  }
  return calcularConReglas({
    tipo: v.tipo,
    entrada: v.entrada,
    salida: v.salida,
    boletoPerdido: v.boletoPerdido,
    horario: parqueo.horario,
    tabla: tarifaVigente(ctx.versiones, v.entrada),
    evento: eventoPara(ctx.eventos, parqueo.id, v.entrada),
    descuento,
  });
}

/** Arma la solicitud al motor DTE y el registro de la venta a partir de lo que envía la caja. */
export function preparar(parqueo: Parqueo, caja: Caja, v: Venta, ctx: ContextoCobro): { solicitud: SolicitudDte; registro: VentaRegistro } {
  const cobro = totalEsperado(parqueo, v, ctx);
  const { gravada, iva } = desglosarIva(v.total);
  const coincide = Math.round(cobro.total * 100) === Math.round(v.total * 100);
  const items: ItemDte[] = coincide
    ? cobro.lineas.filter((l) => l.codigo !== 'descuento').map((l) => ({ descripcion: l.concepto, cantidad: l.cantidad, precioUnitario: l.precioUnitario, total: l.total }))
    : [{ descripcion: 'Servicio de estacionamiento', cantidad: 1, precioUnitario: v.total, total: v.total }];
  const placa = v.placa.toUpperCase();
  const cliente = v.clienteId ? ctx.clientes.get(v.clienteId) : undefined;
  return {
    solicitud: {
      tipoDte: v.tipoDte,
      emisor: { establecimiento: parqueo.establecimiento, puntoVenta: parqueo.puntoVenta },
      fechaEmision: v.salida,
      items,
      total: v.total,
      gravada,
      iva,
      formaPago: v.formaPago,
      codigoFormaPago: CODIGO_FORMA_PAGO[v.formaPago] ?? '01',
      referenciaPago: v.tarjeta?.autorizacion,
      descuento: coincide && cobro.montoDescuento ? cobro.montoDescuento : undefined,
      pagos:
        v.formaPago === 'mixto'
          ? [
              { codigo: '01', monto: Math.round((v.total - (v.montoTarjeta ?? 0)) * 100) / 100 },
              { codigo: '03', monto: v.montoTarjeta ?? 0, referencia: v.tarjeta?.autorizacion },
            ]
          : undefined,
      receptor: cliente ? { nombre: cliente.nombre, tipo: cliente.tipo, nit: cliente.nit, nrc: cliente.nrc, correo: cliente.correo, direccion: cliente.direccion } : undefined,
      referencia: { ventaId: v.id, boleto: v.boleto, placa },
    },
    registro: {
      id: v.id,
      parqueoId: parqueo.id,
      cajaId: caja.id,
      boleto: v.boleto,
      placa,
      tipo: v.tipo,
      entrada: v.entrada,
      salida: v.salida,
      fechaOperacion: fechaOperacion(v.salida, Number(parqueo.horario.abre.slice(0, 2))),
      boletoPerdido: v.boletoPerdido,
      total: v.total,
      gravada,
      iva,
      totalCalculado: cobro.total,
      observada: !coincide,
      formaPago: v.formaPago,
      tarjeta: v.tarjeta ?? null,
      montoTarjeta: v.formaPago === 'mixto' ? (v.montoTarjeta ?? null) : v.formaPago.startsWith('tarjeta') ? v.total : null,
      subtotal: v.subtotal ?? cobro.subtotal,
      descuento: v.descuento ?? null,
      tipoDte: v.tipoDte,
      cliente: cliente ? { id: cliente.id, nombre: cliente.nombre, nit: cliente.nit, nrc: cliente.nrc } : null,
      cajero: v.cajero,
      dteNumeroControl: v.dte?.numeroControl ?? null,
      dteCodigoGeneracion: v.dte?.codigoGeneracion ?? null,
      dteSello: v.dte?.sello ?? null,
      dteEstado: v.sinDte ? 'sin_dte' : (v.dte?.estado ?? 'pendiente'),
    },
  };
}

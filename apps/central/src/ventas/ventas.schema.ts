import { z } from 'zod';

const isoConZona = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/, 'Fecha ISO con zona horaria');

const dinero = z.number().nonnegative().max(100000).multipleOf(0.01);

export const VentaSchema = z
  .object({
    id: z.string().uuid(),
    boleto: z.string().min(1).max(40),
    placa: z.string().min(1).max(12),
    tipo: z.enum(['moto', 'liviano', 'camion_pequeno', 'camion_grande']),
    entrada: isoConZona,
    salida: isoConZona,
    boletoPerdido: z.boolean().default(false),
    total: dinero,
    formaPago: z.enum(['efectivo', 'tarjeta_credito', 'tarjeta_debito', 'mixto', 'tarjeta', 'transferencia']).default('efectivo'),
    /** Pago mixto: la parte cobrada con tarjeta; el resto es efectivo. */
    montoTarjeta: dinero.optional(),
    /** Total antes del descuento. */
    subtotal: dinero.optional(),
    descuento: z
      .object({
        tipo: z.enum(['convenio', 'cortesia', 'abonado']),
        convenioId: z.string().uuid().optional(),
        nombre: z.string().max(120),
        monto: dinero,
        motivo: z.string().max(200).optional(),
        autorizadoPor: z.string().max(120).optional(),
      })
      .optional(),
    /** 01 factura a consumidor final; 03 crédito fiscal a un cliente con NRC. */
    tipoDte: z.enum(['01', '03']).default('01'),
    clienteId: z.string().uuid().optional(),
    /** Cobro en cero (cortesía o abonado): no lleva DTE. */
    sinDte: z.boolean().default(false),
    /** Voucher del terminal de tarjetas: nunca el número completo. */
    tarjeta: z
      .object({
        marca: z.enum(['Visa', 'Mastercard', 'American Express', 'Otra']),
        ultimos4: z.string().regex(/^\d{4}$/),
        autorizacion: z.string().regex(/^[A-Z0-9]{4,12}$/),
      })
      .optional(),
    cajero: z.string().min(1).max(80),
    dte: z
      .object({
        numeroControl: z.string().min(1).max(40),
        codigoGeneracion: z.string().uuid(),
        sello: z.string().max(60).nullable(),
        estado: z.enum(['sellado', 'contingencia']),
      })
      .optional(),
  })
  .refine((v) => Date.parse(v.salida) >= Date.parse(v.entrada), { message: 'La salida es anterior a la entrada', path: ['salida'] })
  .refine((v) => !(v.formaPago.startsWith('tarjeta_') || v.formaPago === 'mixto') || v.tarjeta, { message: 'Falta el voucher de la tarjeta', path: ['tarjeta'] })
  .refine((v) => v.formaPago !== 'mixto' || (v.montoTarjeta !== undefined && v.montoTarjeta > 0 && v.montoTarjeta < v.total), { message: 'En pago mixto, la parte con tarjeta debe ser menor que el total', path: ['montoTarjeta'] })
  .refine((v) => v.tipoDte !== '03' || v.clienteId, { message: 'El crédito fiscal necesita el cliente', path: ['clienteId'] })
  .refine((v) => !v.sinDte || v.total === 0, { message: 'Solo un cobro en cero va sin DTE', path: ['sinDte'] });

/** Código de forma de pago de Hacienda (CAT-017). */
export const CODIGO_FORMA_PAGO: Record<string, string> = { efectivo: '01', tarjeta_debito: '02', tarjeta_credito: '03', tarjeta: '03', transferencia: '05', mixto: '99' };

export const LoteVentasSchema = z.object({
  ventas: z.array(VentaSchema).min(1).max(500),
});

export type Venta = z.infer<typeof VentaSchema>;
export type LoteVentas = z.infer<typeof LoteVentasSchema>;

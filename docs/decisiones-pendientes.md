# Decisiones pendientes

Estas definiciones cambian el cobro o el diseño. El código tiene un valor por defecto para cada una, marcado como propuesta.

## Reglas de cobro (RPS)

| Tema | Valor actual en el código | Dónde se cambia |
| --- | --- | --- |
| Estadía que cruza las 19:00 | Cada hora se cobra a la tarifa vigente al inicio de esa hora (`inicio_de_hora`) | `TablaTarifas.reglaTramos` |
| Nocturnidad en La Octava (cierre 1:00) | $10.00 si el vehículo sigue dentro después del cierre, más horas desde las 6:00 | `HORARIO_LA_OCTAVA`, `TablaTarifas.nocturnidad` |
| IVA del recargo por boleto perdido | Gravado, igual que la tarifa | `desglosarIva` |
| Tiempo de gracia | 0 minutos | Panel › Tarifas |
| Tarifa de autobuses (AB) y microbuses (MB) | Sin tarifa: la caja pide definirla | `CLASES_PLACA` |
| Placas de vendedor (V) | **Confirmado por RPS:** son vehículos nuevos que luego llevarán placa P; el cajero selecciona el tipo de vehículo | `CLASES_PLACA` |
| Abonados | Las placas del abono salen sin pagar con comprobante sin DTE; la mensualidad se factura en Panel › Abonados (un documento por abono y mes). Falta confirmar si el abonado debe tener tarjeta o sticker además de la placa | Panel › Abonados |
| Convenios con comercios | Cuatro tipos: horas gratis, descuento fijo, porcentaje y tarifa plana; el cajero elige el convenio al ver el sello o validación. Falta la lista real de comercios y si se les factura el descuento | Panel › Convenios y eventos |
| Cortesías | Con motivo y autorización de supervisor o administrador; si dejan el total en $0.00 no se emite DTE. Confirmar quiénes pueden autorizarlas | Caja |
| Tarifas de evento o feriado | Monto fijo por vehículo según tipo para los que entran en el horario del evento | Panel › Convenios y eventos |
| Capacidad de cada parqueo | La Octava 150 y Cruz Roja 60 (propuesta); al llenarse la caja pide autorización del administrador | Panel › Parqueos |
| Cambios de tarifa | Por parqueo o para todos; aplican a los boletos emitidos desde el momento elegido; no se permiten hacia atrás | Panel › Tarifas |
| Pago con tarjeta | Terminal del banco no integrado: el cajero copia marca, últimos 4 dígitos y autorización del voucher. Se permite pago mixto (efectivo y tarjeta); en el DTE va con código 99 y el detalle de pagos | `Caja.cobrar` |
| Anulación de facturas de caja | Con autorización de supervisor; se invalida el DTE y, si se elige, se devuelve el efectivo. No se anula un DTE en contingencia hasta transmitirlo | Caja › Ventas del turno |
| Fondo de caja | El cierre indica el fondo que queda para el siguiente turno; la apertura lo propone y pide motivo si cambia | Caja |
| Cierre diario | Lo aprueba un supervisor o administrador por parqueo; exige depósitos y cierres de lote, y comentario si no cuadran | Panel › Cierre diario |
| Umbrales de alertas | Caja sin conexión 10 min, contingencia 24 h, diferencias sin revisar 24 h, turno abierto 14 h | `UMBRALES` en `alertas.ts` |

## Contabilidad (contador de RPS)

- Casillas del F-07: cómo se clasifican ventas a consumidor final, a contribuyentes, notas de crédito y compras a sujetos excluidos (`MensualService.f07`).
- Formato de los anexos CSV para Hacienda (orden de columnas, clase de documento y separador). Hoy van con encabezado y punto y coma.
- Catálogo de cuentas y formato de importación de la partida en su sistema contable; las cuentas se ajustan en Panel › Cierre mensual.
- Retención de renta en facturas de sujeto excluido (no se calcula hoy).
- Si la cuota de los abonos con crédito fiscal se registra sin IVA (como está) o con IVA.

## Integración (TDW)

- Lenguaje y API del motor DTE v2 del grupo.
- Ambiente de pruebas de Hacienda para RPS como emisor.
- Códigos de establecimiento y punto de venta de La Octava y Cruz Roja.
- Rango de correlativos reservado para DTE emitidos en contingencia (la caja usa hoy `…-9XXXXXXXXXXXXXX` y la oficina `…-8XXXXXXXXXXXXXX`).
- Punto de venta de Hacienda para los documentos de oficina (hoy `P002`, variable `PUNTO_VENTA_OFICINA`), para que no compartan correlativo con las facturas de caja.
- Ruta y formato del API del motor DTE para emisión, evento de contingencia e invalidación (`MotorDteHttp`, `POST /dte/invalidar`).
- Proveedor de WhatsApp (por ejemplo, WhatsApp Business API) para las alertas; hoy salen en el panel y por correo SMTP.
- Banco adquirente y modelo del terminal de tarjetas (POS) de cada parqueo, para evaluar integrarlo con la caja y evitar digitar la autorización.
- Formato exacto de las placas con serie hexadecimal (confirmar con VMT o SERTRACEN). Hoy, una placa sin separador como `MB12345` se marca como ambigua.

## Infraestructura

- Usuarios: se administran en Panel › Usuarios (roles Administrador, Supervisor, Facturación oficina, Consulta y Cajero).
- Servidor SMTP y destinatarios de las alertas (`SMTP_*`, `ALERTAS_CORREOS`, `ALERTAS_INTERVALO_SEG`). `PANEL_USUARIOS` queda solo como acceso de respaldo de administración. Definir si se integran con el directorio de TDW.
- Cuenta y región de AWS, rol de despliegue con OIDC para GitHub Actions.
- Subdominio del panel web.
- Marca y modelo de las cámaras con IA para la lectura de placas.
- UPS en cada parqueo.

- Módulo Indicadores (adicional): precio por parqueo y vigencia de la licencia (`MODULO_INDICADORES`); horario de turnos de cada parqueo para medir APE-01; metas definitivas de los 35 KPIs (hoy son propuestas de TDW, tarea T04).

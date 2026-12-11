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
| Placas de vendedor (V) | Asignación manual: moto o liviano | `CLASES_PLACA` |
| Abonados y convenios | Se facturan en oficina (cliente marcado como abonado, CCF o factura mensual); falta definir el acceso del abonado en caja | Panel › Clientes |
| Capacidad de cada parqueo | La Octava 150 y Cruz Roja 60 (propuesta); al llenarse la caja pide autorización del administrador | Panel › Parqueos |
| Cambios de tarifa | Por parqueo o para todos; aplican a los boletos emitidos desde el momento elegido; no se permiten hacia atrás | Panel › Tarifas |
| Pago con tarjeta | Terminal del banco no integrado: el cajero copia marca, últimos 4 dígitos y autorización del voucher. Un solo medio de pago por cobro (sin pagos mixtos) | `Caja.cobrar` |

## Integración (TDW)

- Lenguaje y API del motor DTE v2 del grupo.
- Ambiente de pruebas de Hacienda para RPS como emisor.
- Códigos de establecimiento y punto de venta de La Octava y Cruz Roja.
- Rango de correlativos reservado para DTE emitidos en contingencia (la caja usa hoy `…-9XXXXXXXXXXXXXX` y la oficina `…-8XXXXXXXXXXXXXX`).
- Punto de venta de Hacienda para los documentos de oficina (hoy `P002`, variable `PUNTO_VENTA_OFICINA`), para que no compartan correlativo con las facturas de caja.
- Ruta y formato del API del motor DTE para emisión y para el evento de contingencia (`MotorDteHttp`).
- Banco adquirente y modelo del terminal de tarjetas (POS) de cada parqueo, para evaluar integrarlo con la caja y evitar digitar la autorización.
- Formato exacto de las placas con serie hexadecimal (confirmar con VMT o SERTRACEN). Hoy, una placa sin separador como `MB12345` se marca como ambigua.

## Infraestructura

- Usuarios: se administran en Panel › Usuarios (roles Administrador, Facturación oficina, Consulta y Cajero). `PANEL_USUARIOS` queda solo como acceso de respaldo de administración. Definir si se integran con el directorio de TDW.
- Cuenta y región de AWS, rol de despliegue con OIDC para GitHub Actions.
- Subdominio del panel web.
- Marca y modelo de las cámaras con IA para la lectura de placas.
- UPS en cada parqueo.

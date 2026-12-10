# Decisiones pendientes

Estas definiciones cambian el cobro o el diseño. El código tiene un valor por defecto para cada una, marcado como propuesta.

## Reglas de cobro (RPS)

| Tema | Valor actual en el código | Dónde se cambia |
| --- | --- | --- |
| Estadía que cruza las 19:00 | Cada hora se cobra a la tarifa vigente al inicio de esa hora (`inicio_de_hora`) | `TablaTarifas.reglaTramos` |
| Nocturnidad en La Octava (cierre 1:00) | $10.00 si el vehículo sigue dentro después del cierre, más horas desde las 6:00 | `HORARIO_LA_OCTAVA`, `TablaTarifas.nocturnidad` |
| IVA del recargo por boleto perdido | Gravado, igual que la tarifa | `desglosarIva` |
| Tiempo de gracia | 0 minutos | `TablaTarifas.minutosGracia` |
| Tarifa de autobuses (AB) y microbuses (MB) | Sin tarifa: la caja pide definirla | `CLASES_PLACA` |
| Placas de vendedor (V) | Asignación manual: moto o liviano | `CLASES_PLACA` |
| Abonados y convenios | Pendiente de diseño | — |

## Integración (TDW)

- Lenguaje y API del motor DTE v2 del grupo.
- Ambiente de pruebas de Hacienda para RPS como emisor.
- Códigos de establecimiento y punto de venta de La Octava y Cruz Roja.
- Rango de correlativos reservado para DTE emitidos en contingencia (la caja usa hoy `…-9XXXXXXXXXXXXXX`).
- Ruta y formato del API del motor DTE para emisión y para el evento de contingencia (`MotorDteHttp`).
- Formato exacto de las placas con serie hexadecimal (confirmar con VMT o SERTRACEN). Hoy, una placa sin separador como `MB12345` se marca como ambigua.

## Infraestructura

- Usuarios del panel: hoy se configuran por variable de entorno; definir si se integran con el directorio de TDW.

- Cuenta y región de AWS, rol de despliegue con OIDC para GitHub Actions.
- Subdominio del panel web.
- Marca y modelo de las cámaras con IA para la lectura de placas.
- UPS en cada parqueo.

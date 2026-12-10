# rps-pos

Sistema POS de parqueo y facturación electrónica DTE para Republic Parking System de Centro América, S.A. de C.V. (Grupo Altamirano). Cotización RPS-COT-2026-001, Alcance B.

Cubre los parqueos La Octava y Cruz Roja: boleto con QR a la entrada, cobro con DTE a la salida, contingencia cuando Hacienda no responde, cierre de caja por turno, facturación detallada en oficina y reportes por parqueo.

## Estructura

| Carpeta | Contenido | Estado |
| --- | --- | --- |
| `packages/tarifas` | Motor de tarifas y lectura de placas, en TypeScript, sin dependencias. Corre dentro de la caja, también sin internet. | Listo, con pruebas |
| `apps/caja` | App de caja local con base embebida y sincronización | Pendiente |
| `apps/central` | API central en NestJS: sincronización de cajas, DTE en tiempo real, catálogos y reportes | Primera versión, con pruebas y motor DTE simulado |
| `apps/panel` | Panel web en Next.js para administración y reportes | Pendiente |
| `infra` | Terraform para AWS (ECS Fargate, RDS PostgreSQL, S3, Secrets Manager, CloudWatch) | Pendiente: depende de la cuenta AWS |
| `docs` | Arquitectura y decisiones pendientes | En curso |

## Comandos

```bash
npm install
npm test          # pruebas de todos los paquetes
npm run typecheck # verificación de tipos
```

Requiere Node.js 20 o superior.

## API central

```bash
cp apps/central/.env.example apps/central/.env   # ajustar valores
docker compose -f apps/central/docker-compose.yml up --build
```

Todas las rutas van bajo `/api/v1`.

| Ruta | Quién la usa | Qué hace |
| --- | --- | --- |
| `GET /salud` | Balanceador de AWS | Estado del servicio y la base de datos |
| `GET /catalogos` | Caja | Parqueo, tarifas vigentes y clases de placa para operar sin internet |
| `POST /dte/consumidor-final` | Caja | Registra la venta y emite el DTE; si Hacienda no responde devuelve 503 con `contingencia: true` |
| `POST /sync/ventas` | Caja | Sube lotes de hasta 500 ventas; reenviar no duplica. Marca como observadas las ventas cuyo total no coincide con el motor de tarifas |
| `GET /reportes/ventas-diarias` | Administración | Ventas por día, cada parqueo por separado |

Las cajas se autentican con `x-caja-id` y `x-caja-key`; los reportes con `x-admin-key` mientras se construye el panel con usuarios. El motor DTE real se activa con `DTE_MODO=http` cuando TDW entregue la documentación de su API.

## Motor de tarifas

```ts
import { calcularCobro, HORARIO_LA_OCTAVA, TARIFAS_RPS_2026 } from '@rps/tarifas';

const cobro = calcularCobro({
  tipo: 'liviano',
  entrada: '2026-12-10T18:30:00-06:00',
  salida: '2026-12-10T20:10:00-06:00',
  horario: HORARIO_LA_OCTAVA,
  tabla: TARIFAS_RPS_2026,
});
// cobro.total = 3 (1 hora diurna $1.00 + 1 hora nocturna $2.00)
```

- Hora o fracción por tipo de vehículo, con cambio a tarifa nocturna a las 19:00.
- Nocturnidad de $10.00 cuando el vehículo queda dentro después del cierre, más las horas desde la siguiente apertura.
- Recargo de $2.00 por boleto perdido.
- Tiempo de gracia y regla de tramos configurables.
- Montos en centavos; gravada e IVA se redondean una sola vez por documento.

Las reglas que RPS aún debe confirmar están en [docs/decisiones-pendientes.md](docs/decisiones-pendientes.md).

## Seguridad

Credenciales de Hacienda, certificado de firma y llaves de AWS nunca se guardan en el repositorio: van en AWS Secrets Manager.

# rps-pos

Sistema POS de parqueo y facturación electrónica DTE para Republic Parking System de Centro América, S.A. de C.V. (Grupo Altamirano). Cotización RPS-COT-2026-001, Alcance B.

Cubre los parqueos La Octava y Cruz Roja: boleto con QR a la entrada, cobro con DTE a la salida, contingencia cuando Hacienda no responde, cierre de caja por turno, reportes por parqueo y respaldos.

## Piezas

| Carpeta | Qué es | Dónde corre |
| --- | --- | --- |
| `packages/tarifas` | Motor de tarifas y lectura de placas en TypeScript, sin dependencias | Dentro de la caja y de la central |
| `apps/caja` | App de caja: servidor local con SQLite y pantalla del cajero. Cobra sin internet | PC de caja de cada parqueo |
| `apps/central` | API central en NestJS: sincronización, DTE, catálogos y reportes | AWS ECS Fargate + RDS PostgreSQL |
| `apps/panel` | Panel web en Next.js: reportes por parqueo y estado del sistema | AWS ECS Fargate |
| `docs` | Decisiones pendientes | — |

```
Cámaras IA ─┐                          ┌─> Motor DTE v2 del grupo ─> Hacienda
Impresora ──┼─ Caja local (SQLite) ──> API central (NestJS + PostgreSQL)
Lector QR ──┘   cobra sin internet     └─> Panel web (Next.js)
```

## Comandos

```bash
npm install
npm test           # 111 pruebas de todo el repositorio
npm run typecheck
npm run build
```

Requiere Node.js 22.13 o superior (la caja usa el SQLite integrado de Node).

## Probar todo en una computadora, sin Docker

La forma rápida: `./scripts/iniciar-demo.sh` (en macOS, doble clic en `scripts/Iniciar demo RPS.command`). Instala, compila y arranca la API central, la caja y el panel, y abre el navegador.

Paso a paso:

```bash
npm install && npm run build

# 1. API central con base en memoria y motor DTE simulado (puerto 3000)
cd apps/central && node scripts/dev-memoria.js

# 2. Caja de La Octava (puerto 8080), en otra terminal
cd apps/caja && PARQUEO=octava CENTRAL_URL=http://127.0.0.1:3000 CAJA_ID=octava-1 \
  CAJA_CLAVE=local-octava SECRETO_QR=demo PIN_ADMIN=4321 TOKEN_CAMARA=demo \
  CAJA_USUARIOS="alopez|Ana López|Cajero|$(node scripts/hash-clave.mjs 1234)" MODO_DEMO=true CLAVE_DEMO=1234 \
  IMPRESORA=archivo:./impresiones.txt npm start

# 3. Panel (puerto 3001), en otra terminal
cd apps/panel && cp -r public .next/standalone/apps/panel/ && cp -r .next/static .next/standalone/apps/panel/.next/
PANEL_USUARIOS="admin:$(npm run -s hash-clave -- 'Clave-Demo-2026')" \
  SESION_SECRETO=$(openssl rand -hex 32) CENTRAL_URL=http://127.0.0.1:3000 \
  CENTRAL_ADMIN_KEY=local-admin PORT=3001 npm start
```

Abrir http://127.0.0.1:8080 para la caja y http://127.0.0.1:3001 para el panel (usuario `admin`, clave `Clave-Demo-2026`).

Con el lanzador, la caja tiene los usuarios `alopez`, `cmendez` y `jrivas` (cajeros) y `admin` (administrador), todos con contraseña `1234`. El PIN de administrador para autorizar cierres es `4321`.

## Caja local (`apps/caja`)

- Pantalla igual a la demo aprobada: inicio de sesión por usuario, apertura, entrada (F2), salida y cobro (F4), cierre (F8), modo claro y oscuro.
- Cada cajero entra con su usuario y contraseña (`CAJA_USUARIOS`, claves con scrypt; generar con `node scripts/hash-clave.mjs "<clave>"`). La sesión dura 12 horas; el turno queda a nombre del usuario.
- `MODO_DEMO=true` permite simular la caída de Hacienda desde la barra superior y elegir la hora de salida. No se usa en producción.
- Base SQLite en la PC de caja: turnos, boletos, ventas y bitácora. Cada cobro se guarda primero en local.
- Boleto con número correlativo que se reinicia cada año y QR firmado con HMAC; un QR alterado o de otra caja se rechaza.
- El tipo de vehículo se asigna por la placa; camiones, placas oficiales, diplomáticas y lecturas dudosas piden confirmación.
- Al cobrar pide el DTE a la central. Sin conexión emite el DTE en contingencia, imprime el tiquete con la leyenda y lo deja en cola.
- El cierre de caja no procede con DTE en cola salvo autorización: PIN del administrador, o sesión de un usuario Administrador.
- Cada 60 segundos transmite la contingencia y sincroniza ventas; cada 30 minutos descarga tarifas.
- Respaldo de la base en cada cierre y a las 02:00, con 90 días de retención.
- Tiquetes en ESC/POS para la Epson TM-T20 (QR, corte y apertura de gaveta).
- `POST /api/camara/evento` recibe las lecturas de placas de las cámaras con IA.

## API central (`apps/central`)

Todas las rutas van bajo `/api/v1`.

| Ruta | Quién la usa | Qué hace |
| --- | --- | --- |
| `GET /salud` | Balanceador de AWS | Estado del servicio y la base de datos |
| `GET /catalogos` | Caja | Parqueo, tarifas y clases de placa para operar sin internet |
| `POST /dte/consumidor-final` | Caja | Registra la venta y emite el DTE; sin Hacienda devuelve 503 con `contingencia: true` |
| `POST /dte/contingencia` | Caja | Transmite lotes de hasta 100 DTE emitidos sin conexión y devuelve sus sellos |
| `POST /sync/ventas` | Caja | Sube lotes de ventas; reenviar no duplica. Marca como observadas las que no coinciden con el motor de tarifas |
| `POST /sync/turnos` | Caja | Sube los cierres de caja de cada turno |
| `GET /reportes/resumen` | Panel | KPIs, ventas diarias, por tipo de vehículo y por cajero, con variación contra el periodo anterior |
| `GET /reportes/ocupacion` | Panel | Entradas por hora y ocupación por día de la semana y hora |
| `GET /reportes/cierres` | Panel | Cortes de caja con diferencias |
| `GET /reportes/contingencia` | Panel | Eventos de DTE emitidos sin conexión y su transmisión |
| `GET /reportes/libro-ventas` | Panel | Libro de ventas a consumidor final por día y parqueo |
| `GET /reportes/ventas-diarias` | Panel | Ventas por día, cada parqueo por separado |

Las cajas se autentican con `x-caja-id` y `x-caja-key`; el panel con `x-admin-key`. El motor DTE real se activa con `DTE_MODO=http` cuando TDW entregue la documentación de su API.

## Panel (`apps/panel`)

- Inicio de sesión con usuarios configurados en `PANEL_USUARIOS` (claves con scrypt) y sesión firmada de 8 horas.
- Mismo diseño que la demo aprobada: menú lateral, filtros de periodo y parqueo, modo claro y oscuro.
- Panel de ventas, ocupación y horas pico, cierres de caja, contingencia DTE, control de fugas (se activa con las cámaras) y libro de ventas con copia en CSV.
- Filtros en todos los reportes: período, parqueo y cajero (`GET /reportes/cajeros` lista los cajeros con actividad en el período).
- Cada reporte se descarga en PDF o Excel con los filtros activos (`/exportar/<reporte>?formato=pdf|xlsx`). Cada parqueo va en su propia hoja de Excel y en sus propias páginas del PDF; nunca se consolidan.
- Cada parqueo se muestra por separado. Estado de la conexión con la API central.
- La demo local arranca la API central con 3 meses de datos ficticios (`SEMILLA_DEMO=false` para arrancar vacía).

## Seguridad

Credenciales de Hacienda, certificado de firma, claves de cajas y llaves de AWS nunca se guardan en el repositorio: van en AWS Secrets Manager. Cada carpeta trae un `.env.example` con las variables que necesita.

Las reglas que RPS aún debe confirmar están en [docs/decisiones-pendientes.md](docs/decisiones-pendientes.md).

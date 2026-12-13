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

La forma rápida funciona igual en Windows, macOS y Linux; solo necesita Node.js 22.13 o superior:

| Sistema | Demo (central, panel y dos cajas) | Cámara de placas |
| --- | --- | --- |
| Windows | Doble clic en `scripts\Iniciar demo RPS.cmd` | Doble clic en `scripts\Iniciar camara de placas.cmd` |
| macOS | Doble clic en `scripts/Iniciar demo RPS.command` | Doble clic en `scripts/Iniciar cámara de placas.command` |
| Cualquiera, desde la terminal | `node scripts/iniciar-demo.mjs` | `node scripts/iniciar-camara.mjs` |

La demo instala, compila, arranca la API central, las cajas y el panel, y abre el navegador. `node scripts/iniciar-demo.mjs --prueba` arranca todo, verifica que responde y se detiene. La cámara instala su propio Python 3.12 con uv; no hace falta tener Python. El CI prueba los dos lanzadores en Windows, macOS y Linux.

La pantalla **Boleto de entrada** de la caja trae el **visor de la cámara** y el botón **Iniciar lector de placas**, que arranca el lector de cada cámara configurada para esa caja (`LPR_LANZADOR` apunta a `scripts/iniciar-camara.mjs`; entrada en `LPR_PUERTO`, salida en el siguiente; la contraseña de una cámara IP va en `CAMARA_CLAVE`, solo en esa computadora). Las cámaras se configuran en el panel, **Administración › Cámaras de placas** (caja, carril, cámara de la computadora, USB o IP por RTSP, lecturas para confirmar y confianza mínima). Con el lector encendido se presiona «Activar cámara» y se ve el video con la placa detectada; la caja pasa las imágenes al lector (`LPR_URL`, por omisión `http://127.0.0.1:8090`) o, si el lector usa una cámara IP, muestra su video.

Para probar la lectura de placas con la cámara del celular (misma red Wi-Fi): `Iniciar cámara en el celular.command` en Mac, `Iniciar camara en el celular.cmd` en Windows o `node scripts/iniciar-camara.mjs --celular`; escanee el código QR que aparece (detalles en `apps/lpr/README.md`).

Lector del QR del boleto con el celular: en la caja, **Salida y cobro › Leer QR con el celular** (también aparece solo al leer o simular la placa de salida). La caja inicia el lector (`node scripts/iniciar-camara.mjs --qr --celular`, puerto 8094 en La Octava y 8095 en Cruz Roja) y muestra un código para abrir la página en el celular; cada QR leído abre ese boleto en la caja, y si no coincide con la placa leída por la cámara de salida, la caja lo advierte.

En producción con Windows, la impresora TM-T20 por USB se configura con `IMPRESORA=dispositivo:\\localhost\TM-T20` (impresora compartida) o `dispositivo:\\.\COM3` (puerto del driver virtual de Epson); en Linux, `dispositivo:/dev/usb/lp0`; por red, `tcp://IP:9100`.

Paso a paso:

```bash
npm install && npm run build

# 1. API central con base en memoria y motor DTE simulado (puerto 3000)
cd apps/central && node scripts/dev-memoria.js

# 2. Caja de La Octava (puerto 8080), en otra terminal
cd apps/caja && PARQUEO=octava CENTRAL_URL=http://127.0.0.1:3000 CAJA_ID=octava-1 \
  CAJA_CLAVE=local-octava SECRETO_QR=demo TOKEN_CAMARA=demo \
  CAJA_USUARIOS="alopez|Ana López|Cajero|$(node scripts/hash-clave.mjs 1234)" MODO_DEMO=true CLAVE_DEMO=1234 \
  IMPRESORA=archivo:./impresiones.txt npm start

# 3. Panel (puerto 3001), en otra terminal
cd apps/panel && cp -r public .next/standalone/apps/panel/ && cp -r .next/static .next/standalone/apps/panel/.next/
PANEL_USUARIOS="admin:$(npm run -s hash-clave -- 'Clave-Demo-2026')" \
  SESION_SECRETO=$(openssl rand -hex 32) CENTRAL_URL=http://127.0.0.1:3000 \
  CENTRAL_ADMIN_KEY=local-admin PORT=3001 npm start
```

Abrir http://127.0.0.1:8080 para la caja y http://127.0.0.1:3001 para el panel.

Usuarios de la demo, todos con contraseña `1234` (los mismos de la demo aprobada):

| Usuario | Rol | Entra a |
| --- | --- | --- |
| `admin` | Administrador | Panel completo y cualquier caja |
| `lherrera` | Facturación oficina | Panel: Oficina y Libro de ventas |
| `alopez`, `cmendez` | Cajero de La Octava | Caja de La Octava (http://127.0.0.1:8080) |
| `jrivas` | Cajero de La Octava y Cruz Roja | Las dos cajas |
| `mperez` | Cajero de Cruz Roja | Caja de Cruz Roja (http://127.0.0.1:8081) |

Las operaciones sensibles de la caja (anulaciones, cortesías, retiros, egresos, boletos anulados o depurados, cierre con DTE en cola, entrada con el parqueo lleno) piden el usuario y la contraseña personal de un supervisor (`sgomez`) o administrador (`admin`); ya no hay PIN compartido. `PANEL_USUARIOS` (`admin` / `Clave-Demo-2026`) queda como acceso de respaldo al panel.

## Caja local (`apps/caja`)

- Pantalla igual a la demo aprobada: inicio de sesión por usuario, apertura, entrada (F2), salida y cobro (F4), cierre (F8), modo claro y oscuro.
- Cada cajero entra con su usuario y contraseña. Los usuarios, las tarifas y los datos del parqueo bajan de la central cada 2 minutos y se guardan en la base local, así que la caja sigue validando sin internet. `CAJA_USUARIOS` solo se usa hasta la primera descarga. La sesión dura 12 horas; el turno queda a nombre del usuario.
- Cada boleto se cobra con la tabla de tarifas de su parqueo vigente a su hora de entrada.
- Pago en efectivo o con tarjeta de crédito o débito. Con tarjeta, el cajero pasa la tarjeta en el terminal del banco y copia del voucher la marca, los últimos 4 dígitos y la autorización (nunca el número completo). No hay cambio ni se abre la gaveta. El DTE lleva el código de forma de pago de Hacienda (01 efectivo, 02 débito, 03 crédito) y el corte separa efectivo y tarjeta: el efectivo esperado solo cuenta el efectivo.
- Capacidad máxima: con el parqueo lleno la caja no emite otro boleto sin autorización de un supervisor o administrador, y lo anota en la bitácora.
- **Seguridad del turno:** el turno solo lo opera quien lo abrió, o un supervisor o administrador. Tras 5 intentos fallidos el usuario queda bloqueado 15 minutos (al entrar y al autorizar). La contraseña inicial se cambia obligatoriamente en el primer ingreso (en la caja o en el panel; vale para todos).
- **Apertura:** propone el fondo que dejó el cierre anterior; si se recibe otra cantidad pide el motivo.
- **Cobro:** efectivo, tarjeta o mixto (parte con tarjeta y parte en efectivo); factura o crédito fiscal para clientes con NRC; convenios con comercios (horas gratis, descuento fijo o porcentual, tarifa plana); cortesía con motivo y autorización; abonados vigentes salen sin pagar con un comprobante sin DTE; tarifas especiales de eventos y feriados (monto fijo por vehículo).
- **Ventas del turno (F6):** reimpresión de facturas y anulación con autorización: invalida el DTE ante Hacienda, puede devolver al cliente lo pagado en efectivo (sale de la gaveta) y deja el boleto dentro para cobrarlo bien. Un DTE en contingencia se transmite antes de anularlo.
- **Boletos:** reimprimir, corregir placa o tipo, anular (emitido por error) y depurar (el vehículo ya no está), con motivo y autorización.
- **Efectivo y retiros (F7):** retiros parciales (sangrías), ingresos y egresos con comprobante para firmar. Efectivo esperado = fondo + efectivo cobrado + ingresos − egresos − retiros − devoluciones.
- **Cierre:** arqueo por denominación, justificación obligatoria si hay diferencia, fondo que queda para el siguiente turno y efectivo a depositar.
- Aviso en pantalla de la antigüedad de la contingencia (Hacienda da 72 horas para transmitir).
- Un supervisor puede cerrar desde el panel un turno olvidado; la caja lo cierra en su siguiente sincronización y queda pendiente de arqueo y revisión.
- Envía a la central su estado (turno abierto, cola de contingencia, vehículos dentro), su bitácora y las lecturas de las cámaras.
- Un parqueo creado en el panel necesita conexión la primera vez para que la caja conozca sus datos.
- `MODO_DEMO=true` permite simular la caída de Hacienda desde la barra superior y elegir la hora de salida. No se usa en producción.
- Base SQLite en la PC de caja: turnos, boletos, ventas y bitácora. Cada cobro se guarda primero en local.
- Boleto con número correlativo que se reinicia cada año y QR firmado con HMAC; un QR alterado o de otra caja se rechaza.
- El tipo de vehículo se asigna por la placa; camiones, placas oficiales, diplomáticas y lecturas dudosas piden confirmación.
- Al cobrar pide el DTE a la central. Sin conexión emite el DTE en contingencia, imprime el tiquete con la leyenda y lo deja en cola.
- El cierre de caja no procede con DTE en cola salvo autorización de un supervisor o administrador.
- Cada 60 segundos transmite la contingencia y sincroniza ventas, cierres, bitácora, cámaras y estado.
- Respaldo de la base en cada cierre y a las 02:00, con 90 días de retención.
- Tiquetes en ESC/POS para la Epson TM-T20 (QR, corte y apertura de gaveta).
- `POST /api/camara/evento` recibe las lecturas de placas de las cámaras con IA.

## API central (`apps/central`)

Todas las rutas van bajo `/api/v1`.

| Ruta | Quién la usa | Qué hace |
| --- | --- | --- |
| `GET /salud` | Balanceador de AWS | Estado del servicio y la base de datos |
| `GET /catalogos` | Caja | Parqueo, versiones de tarifas, usuarios de esa caja y clases de placa para operar sin internet |
| `POST /dte/consumidor-final` | Caja | Registra la venta y emite el DTE; sin Hacienda devuelve 503 con `contingencia: true` |
| `POST /dte/contingencia` | Caja | Transmite lotes de hasta 100 DTE emitidos sin conexión y devuelve sus sellos |
| `POST /sync/ventas` | Caja | Sube lotes de ventas; reenviar no duplica. Marca como observadas las que no coinciden con el motor de tarifas |
| `POST /sync/turnos` | Caja | Sube los cierres de caja de cada turno |
| `POST /sync/estado`, `/sync/bitacora`, `/sync/camaras` | Caja | Turno abierto y cola, bitácora y lecturas de placas; la respuesta de estado trae las órdenes del panel (cerrar turno) |
| `POST /sync/eventos`, `/sync/clave`, `/sync/comandos/:id/ejecutado` | Caja | Eventos de control (anulaciones, cortesías, retiros…), cambio de contraseña y confirmación de órdenes |
| `POST /dte/anular` | Caja | Invalida el DTE de una venta ante Hacienda |
| `POST /auth/clave` | Panel | Cambio de la contraseña propia |
| `GET/POST/PATCH /admin/convenios`, `/admin/eventos`, `/oficina/abonos` | Panel | Convenios con comercios, tarifas especiales y abonos |
| `POST /admin/cajas/:id/cerrar-turno` | Panel | Ordena a una caja cerrar el turno abierto |
| `GET /cierre-diario`, `POST /cierre-diario/depositos`, `/lotes`, `/aprobar`, `/reabrir`, `/turnos/:id/revision` | Panel | Cierre diario por parqueo con depósitos, lotes de tarjeta y revisión de diferencias |
| `GET /mensual/libro-contribuyentes`, `/f07`, `/anexo`, `/partida`, `/control`, `/cxc`; `POST /mensual/periodos/:p/cerrar`, `/reabrir`, `/abonos/facturar`, `/cobros` | Panel | Cierre mensual, IVA, contabilidad, cuentas por cobrar y control |
| `GET /alertas`, `POST /alertas/:id/atender`, `POST /fugas/caso` | Panel | Alertas operativas y seguimiento de fugas |
| `POST /auth/login` | Panel | Valida usuario y contraseña; devuelve nombre y rol |
| `GET/POST/PATCH /admin/usuarios` | Panel | Alta, cambio de rol o parqueo, restablecer contraseña y baja lógica |
| `GET/POST /admin/tarifas`, `POST /admin/tarifas/probar` | Panel | Versiones de tarifas (desde ahora o programadas) y cálculo de prueba |
| `GET/POST/PATCH /admin/parqueos`, `POST /admin/parqueos/:id/cajas`, `PATCH /admin/cajas/:id` | Panel | Parqueos con capacidad y horario; cajas con su clave (solo se guarda el hash) |
| `GET /admin/bitacora` | Panel | Acciones del panel y de las cajas |
| `GET/POST/PATCH /oficina/clientes` | Panel | Clientes de oficina |
| `GET/POST /oficina/documentos`, `POST /oficina/documentos/transmitir` | Panel | CCF, factura, nota de crédito y sujeto excluido; contingencia de oficina |
| `GET /reportes/fugas`, `/reportes/parqueos`, `/reportes/cajeros` | Panel | Control de fugas y listas para los filtros |
| `GET /reportes/resumen` | Panel | KPIs, ventas diarias, por tipo de vehículo y por cajero, con variación contra el periodo anterior |
| `GET /reportes/ocupacion` | Panel | Entradas por hora y ocupación por día de la semana y hora |
| `GET /reportes/cierres` | Panel | Cortes de caja con diferencias |
| `GET /reportes/contingencia` | Panel | Eventos de DTE emitidos sin conexión y su transmisión |
| `GET /reportes/libro-ventas` | Panel | Libro de ventas a consumidor final por día y parqueo |
| `GET /reportes/ventas-diarias` | Panel | Ventas por día, cada parqueo por separado |
| `GET /reportes/indicadores`, `/reportes/indicadores/tendencia`, `/reportes/indicadores/licencia`, `/reportes/indicadores/catalogo` | Panel | **Módulo adicional Indicadores:** los 35 KPIs del mapa de procesos con meta y estado, solo en los parqueos con licencia (`MODULO_INDICADORES`) |

Las cajas se autentican con `x-caja-id` y `x-caja-key` (las de `CAJAS` o las creadas en el panel); el panel con `x-admin-key` y envía en `x-usuario` quién hace cada acción. El motor DTE real se activa con `DTE_MODO=http` cuando TDW entregue la documentación de su API.

## Panel (`apps/panel`)

- Inicio de sesión con los usuarios de la central y sesión firmada de 8 horas; cambio de contraseña obligatorio con la contraseña inicial y bloqueo tras 5 intentos. El menú depende del rol: Administrador ve todo; Supervisor, operación diaria, reportes, control, bitácora y estado del sistema; Facturación oficina, Oficina y Cierre mensual; Consulta, los reportes. Los cajeros usan la caja.
- **Operación diaria:** cierre diario por parqueo (turnos y cajas de la jornada, efectivo a depositar contra depósitos bancarios, tarjetas contra el cierre de lote; no se aprueba con turnos abiertos, contingencia o diferencias sin revisar; reapertura con motivo); revisión de cierres de caja con diferencia; alertas (caja sin conexión más de 10 min, contingencia de más de 24 h, diferencias sin revisar, parqueo lleno, turno de más de 14 h) con aviso por correo si se configura SMTP.
- **Mensual:** resumen F-07, libro de contribuyentes (caja y oficina), anexos CSV, partida contable con cuentas configurables (Excel o CSV), cierre de período que bloquea cambios del mes y reapertura con motivo; control de operación (diferencias por cajero, cortesías, anulaciones, boletos perdidos y depurados, retiros, autorizaciones).
- **Oficina:** además, abonados (placas, espacios, cuota, documento y vigencia) con facturación del mes en un clic, y cuentas por cobrar con antigüedad (0-30, 31-60, 61-90, más de 90 días) y registro de pagos.
- **Oficina:** facturación detallada (CCF, factura, nota de crédito que ajusta un CCF del cliente, sujeto excluido) con las reglas de IVA de cada tipo y el límite de 1000 caracteres; documentos emitidos con transmisión de los que quedaron en contingencia; clientes.
- **Administración:** convenios con comercios y tarifas especiales de eventos; tarifas propias de cada parqueo (o un cambio para todos), con prueba de cálculo e historial; usuarios, cada uno con uno, varios o todos los parqueos (un cajero entra a la caja de cualquiera de ellos), con desbloqueo; parqueos (crear, editar horario, capacidad y datos del DTE, activar o desactivar, agregar o dar de baja cajas); bitácora; estado del sistema con la última conexión de cada caja y cierre remoto de un turno olvidado.
- **Reportes:** panel de ventas (con ventas por forma de pago, anuladas y descuentos), ocupación con capacidad, cierres (con efectivo, tarjeta, retiros y revisión por turno, y turnos abiertos), contingencia (con la cola local de las cajas), control de fugas con las lecturas de cámara y seguimiento de cada caso, y libro de ventas a consumidor final.
- **Indicadores (módulo adicional, de pago):** los 35 KPIs del Mapa BPMN (apertura, entrada, cobro y DTE, contingencia, caja, cierre diario, oficina y cierre mensual) con su fórmula, meta propuesta, estado (cumple, atención, fuera de meta, referencia, sin dato) y la base del cálculo; descarga en PDF y Excel; y el **Tablero de indicadores** con ventas y cobros, entradas por hora y mapas de calor de ocupación y ventas por día de la semana y hora, y la tendencia de cada KPI ordenada por proceso, por día, semana o mes, la línea de meta, y la comparación por cajero (tabla del período y gráficas por semana). Se activa por parqueo con `MODULO_INDICADORES="octava:2027-12-31;cruzroja"` en la central (lo administra TDW); los parqueos sin licencia o con licencia vencida aparecen bloqueados. La demo lo trae activo en los dos parqueos.
- Mismo diseño que la demo aprobada: menú lateral, filtros de periodo y parqueo, modo claro y oscuro.
- Filtros en todos los reportes: período, parqueo y cajero (`GET /reportes/cajeros` lista los cajeros con actividad en el período).
- Cada reporte se descarga en PDF o Excel con los filtros activos (`/exportar/<reporte>?formato=pdf|xlsx`). Cada parqueo va en su propia hoja de Excel y en sus propias páginas del PDF; nunca se consolidan.
- Cada parqueo se muestra por separado. Estado de la conexión con la API central.
- La demo local arranca la API central con 3 meses de datos ficticios (`SEMILLA_DEMO=false` para arrancar vacía).

## Seguridad

Credenciales de Hacienda, certificado de firma, claves de cajas, credenciales SMTP y llaves de AWS nunca se guardan en el repositorio: van en AWS Secrets Manager. De las tarjetas solo se guarda marca, últimos 4 dígitos y autorización. Cada carpeta trae un `.env.example` con las variables que necesita.

Las reglas que RPS aún debe confirmar están en [docs/decisiones-pendientes.md](docs/decisiones-pendientes.md).

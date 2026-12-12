// Levanta la API central con una base PostgreSQL en memoria (pg-mem), sin Docker.
// Solo para demos y desarrollo: los datos se pierden al detenerla.
//   npm run dev:memoria -w @rps/central
require('reflect-metadata');
const { Logger } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { newDb } = require('pg-mem');
const { AppModule } = require('../dist/app.module');
const { leerConfig } = require('../dist/config');
const { migrar } = require('../dist/db/db');
const { sembrarDemo } = require('../dist/demo/semilla');
const { MotorDteSimulado } = require('../dist/dte/motor-dte');

(async () => {
  const env = {
    ADMIN_API_KEY: 'local-admin',
    ALERTAS_INTERVALO_SEG: '60',
    CAJAS: 'octava-1:octava:local-octava;cruzroja-1:cruzroja:local-cruz',
    // Demo: el módulo adicional Indicadores con licencia en los dos parqueos.
    MODULO_INDICADORES: 'octava;cruzroja',
    ...process.env,
  };
  const { Pool } = newDb().adapters.createPg();
  const pool = new Pool();
  await migrar(pool);
  if (env.SEMILLA_DEMO !== 'false') {
    const t0 = Date.now();
    const r = await sembrarDemo(pool);
    Logger.log(`Datos de demo: ${r.ventas} ventas y ${r.turnos} cierres en ${Math.round((Date.now() - t0) / 1000)} s`, 'Central');
  }
  const config = leerConfig(env);
  // El simulador sigue la numeración de los datos de demo para no repetir números de control.
  const motor = new MotorDteSimulado();
  const usados = await pool.query(
    `SELECT MAX(dte_numero_control) AS n FROM ventas WHERE dte_numero_control NOT LIKE 'DTE-__-________-9%' GROUP BY parqueo_id
     UNION SELECT MAX(numero_control) AS n FROM documentos WHERE numero_control NOT LIKE 'DTE-__-________-8%' GROUP BY tipo, parqueo_id`,
  );
  motor.continuarDesde(usados.rows.map((r) => r.n).filter(Boolean));
  const app = await NestFactory.create(AppModule.con(config, pool, config.dte.modo === 'http' ? undefined : motor));
  app.setGlobalPrefix('api/v1');
  await app.listen(config.puerto);
  Logger.log(`API central en memoria: http://localhost:${config.puerto}/api/v1 (DTE ${config.dte.modo})`, 'Central');
})();

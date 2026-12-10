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

(async () => {
  const env = {
    ADMIN_API_KEY: 'local-admin',
    CAJAS: 'octava-1:octava:local-octava;cruzroja-1:cruzroja:local-cruz',
    ...process.env,
  };
  const { Pool } = newDb().adapters.createPg();
  const pool = new Pool();
  await migrar(pool);
  const config = leerConfig(env);
  const app = await NestFactory.create(AppModule.con(config, pool));
  app.setGlobalPrefix('api/v1');
  await app.listen(config.puerto);
  Logger.log(`API central en memoria: http://localhost:${config.puerto}/api/v1 (DTE ${config.dte.modo})`, 'Central');
})();

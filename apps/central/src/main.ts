import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { AppModule } from './app.module';
import { leerConfig } from './config';
import { migrar } from './db/db';

async function iniciar() {
  const config = leerConfig();
  if (!config.databaseUrl) throw new Error('Falta DATABASE_URL');
  const pool = new Pool({ connectionString: config.databaseUrl, max: 10 });

  if (process.env.MIGRAR_AL_INICIAR !== 'false') {
    const aplicadas = await migrar(pool);
    if (aplicadas.length) Logger.log(`Migraciones aplicadas: ${aplicadas.join(', ')}`, 'BaseDeDatos');
  }

  const app = await NestFactory.create(AppModule.con(config, pool));
  app.setGlobalPrefix('api/v1');
  app.enableShutdownHooks();
  await app.listen(config.puerto);
  Logger.log(`API central escuchando en el puerto ${config.puerto} (DTE ${config.dte.modo})`, 'Central');
}

iniciar().catch((e) => {
  Logger.error(e instanceof Error ? e.message : e, 'Central');
  process.exit(1);
});

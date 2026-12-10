import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: { alias: { '@rps/tarifas': fileURLToPath(new URL('../../packages/tarifas/src/index.ts', import.meta.url)) } },
  test: { include: ['test/**/*.test.ts'] },
});

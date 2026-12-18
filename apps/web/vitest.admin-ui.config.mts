import path from 'node:path';
import { defineConfig } from 'vitest/config';

// Isolated admin presentation tests: no .env, migrations, global setup or database connection.
export default defineConfig({
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  test: { include: ['tests/admin-ui/**/*.test.ts', 'tests/admin-ui/**/*.test.tsx'], environment: 'node' },
});

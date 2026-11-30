import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@nova/shared': path.resolve(__dirname, '../shared/src/index.ts'),
      '@nova/scene3d-core': path.resolve(__dirname, '../scene3d-core/src/index.ts'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});

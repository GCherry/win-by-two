import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    conditions: ['@wb2/source'],
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
  },
});

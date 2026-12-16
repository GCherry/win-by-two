import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    conditions: ['@wb2/source'],
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['./src/test/setup.ts'],
  },
});

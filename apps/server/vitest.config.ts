import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    conditions: ['@wb2/source'],
  },
  ssr: {
    resolve: {
      // Vite 6+ decouples SSR resolve conditions from root resolve.conditions;
      // Vitest 5's Node environment uses Vite's ssr environment.
      conditions: ['@wb2/source', 'module', 'node', 'development|production'],
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    server: {
      deps: {
        inline: [/^@wb2\/core(?:\/|$)/],
      },
    },
  },
});

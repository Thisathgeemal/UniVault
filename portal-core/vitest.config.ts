import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { PORTAL_DEDUPE } from './src/vite/index.js';

export default defineConfig({
  plugins: [react()],
  resolve: { dedupe: PORTAL_DEDUPE },
  test: {
    environment: 'jsdom',
    include: ['test/**/*.test.{ts,tsx}'],
    setupFiles: ['test/setup.ts'],
    maxWorkers: 4, // Sprint 2, Issue 18
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/index.ts'],
      reporter: ['text', 'html', 'json-summary'],
      reportsDirectory: 'coverage',
      // Just below the figures on 1 Dec 2026 (98.6 / 94.69 / 98.21 / 99.45), rounded down.
      // Raise them when coverage improves; never lower them to make a change pass.
      thresholds: { statements: 98, branches: 94, functions: 98, lines: 99 },
    },
  },
});

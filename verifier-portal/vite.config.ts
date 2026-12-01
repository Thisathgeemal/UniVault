import tailwindcss from '@tailwindcss/vite';
import { cspMetaTag, PORTAL_BUILD, PORTAL_DEDUPE } from '@univault/portal-core/vite';
import react from '@vitejs/plugin-react';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

export const DEFAULT_API_BASE_URL = 'http://localhost:4000/api/v1';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const apiBaseUrl = env.VITE_API_BASE_URL || DEFAULT_API_BASE_URL;
  return {
    plugins: [react(), tailwindcss(), cspMetaTag(apiBaseUrl)],
    resolve: { dedupe: PORTAL_DEDUPE },
    // portal-ui's QR encoder (CommonJS) is not under this portal's node_modules: name it (dev server)
    optimizeDeps: { include: ['@univault/portal-ui > qrcode'] },
    server: { port: 5174, strictPort: true },
    preview: { port: 4174, strictPort: true },
    build: PORTAL_BUILD,
    test: {
      environment: 'jsdom',
      include: ['test/**/*.test.{ts,tsx}'],
      setupFiles: ['test/setup.ts'],
      maxWorkers: 4, // Sprint 2, Issue 18
      // MSW intercepts fetch; requests must never reach a real backend
      env: { VITE_API_BASE_URL: DEFAULT_API_BASE_URL },
      coverage: {
        provider: 'v8',
        include: ['src/**/*.{ts,tsx}'],
        exclude: ['src/main.tsx', 'src/vite-env.d.ts'],
        reporter: ['text', 'html', 'json-summary'],
        reportsDirectory: 'coverage',
        // Just below the figures on 1 Dec 2026 (100 / 100 / 100 / 100).
        // Raise them when coverage improves; never lower them to make a change pass.
        thresholds: { statements: 99, branches: 99, functions: 99, lines: 99 },
      },
    },
  };
});

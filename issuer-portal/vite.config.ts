import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { cspMetaTag, PORTAL_BUILD, PORTAL_DEDUPE } from '@univault/portal-core/vite';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import { claimsValidators } from './claims-validators-plugin.js';

export const DEFAULT_API_BASE_URL = 'http://localhost:4000/api/v1';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const apiBaseUrl = env.VITE_API_BASE_URL || DEFAULT_API_BASE_URL;
  return {
    plugins: [react(), tailwindcss(), claimsValidators(), cspMetaTag(apiBaseUrl)],
    resolve: { dedupe: PORTAL_DEDUPE },
    // The linked claims-validation package's CommonJS runtime helpers (ajv, ajv-formats) are
    // not under the portal's node_modules, so name them for pre-bundling (dev server)
    optimizeDeps: {
      include: [
        '@univault/claims-validation > ajv/dist/runtime/ucs2length.js',
        '@univault/claims-validation > ajv-formats/dist/formats.js',
        // portal-ui's QR encoder (CommonJS)
        '@univault/portal-ui > qrcode',
      ],
    },
    server: { port: 5173, strictPort: true },
    preview: { port: 4173, strictPort: true },
    build: PORTAL_BUILD,
    test: {
      environment: 'jsdom',
      include: ['test/**/*.test.{ts,tsx}'],
      setupFiles: ['test/setup.ts'],
      // Sprint 2, Issue 18: with the default (one worker per CPU thread but one, 15 on the development
      // laptop) jsdom files starve each other and tests exceed their 5 s; with 4 the run is also faster
      maxWorkers: 4,
      // MSW intercepts fetch; requests must never reach a real backend
      env: { VITE_API_BASE_URL: DEFAULT_API_BASE_URL },
      coverage: {
        provider: 'v8',
        include: ['src/**/*.{ts,tsx}'],
        exclude: ['src/main.tsx', 'src/vite-env.d.ts'],
        reporter: ['text', 'html', 'json-summary'],
        reportsDirectory: 'coverage',
        // Just below the figures on 25 Nov 2026 (96.86 / 91.84 / 97.80 / 98.80), rounded down.
        // Raise them when coverage improves; never lower them to make a change pass.
        thresholds: { statements: 96, branches: 91, functions: 97, lines: 98 },
      },
    },
  };
});

/** Build settings shared by the portals' vite.config.ts. Runs in Node, at build time only. */
import type { Plugin } from 'vite';
import { contentSecurityPolicy } from './csp.js';

export { apiOrigin, contentSecurityPolicy } from './csp.js';

/**
 * portal-ui and portal-core are linked (file:…) and have their own copies of these for their tests. The app
 * must have ONE of each: two Reacts break hooks, two routers, query clients or i18nexts break their contexts.
 */
export const PORTAL_DEDUPE = [
  'react',
  'react-dom',
  'react-router',
  '@tanstack/react-query',
  'i18next',
  'react-i18next',
  'lucide-react',
  'zod',
];

/** Adds the Content-Security-Policy <meta> tag to index.html in production builds only. */
export function cspMetaTag(apiBaseUrl: string): Plugin {
  return {
    name: 'univault-csp-meta',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: {
          'http-equiv': 'Content-Security-Policy',
          content: contentSecurityPolicy(apiBaseUrl),
        },
        injectTo: 'head-prepend',
      },
    ],
  };
}

/** No data: URIs, no source maps, and libraries in chunks of their own (they change less often). */
export const PORTAL_BUILD = {
  // No data: URIs for assets (fonts stay files, served from 'self')
  assetsInlineLimit: 0,
  sourcemap: false,
  // Libraries change less often than the app: separate chunks stay cached across releases
  rolldownOptions: {
    output: {
      codeSplitting: {
        groups: [
          {
            name: 'react',
            test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
            priority: 3,
          },
          { name: 'router', test: /node_modules[\\/]react-router[\\/]/, priority: 2 },
          { name: 'vendor', test: /node_modules[\\/]/, priority: 1 },
        ],
      },
    },
  },
};

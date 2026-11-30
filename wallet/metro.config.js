// @ts-check
/**
 * Metro configuration for the UniVault wallet.
 *
 * Shared code from the monorepo:
 *   - @univault/crypto-core is a `file:` dependency, so npm puts a SYMLINK in
 *     wallet/node_modules/@univault/ that points outside this folder. Metro follows symlinks
 *     (its default) but only bundles files inside its watch folders, so crypto-core is one,
 *     and its imports resolve from wallet/node_modules first, then from crypto-core's own
 *     node_modules (@sd-jwt/core, @noble/hashes): nodeModulesPaths.
 *   - @univault/portal-ui/tokens (the design tokens) is NOT an npm dependency: a `file:` link
 *     would expose portal-ui's own dev install of React (for its web tests) to expo-doctor's
 *     duplicate-native-module check. The import is resolved here straight to the SOURCE file
 *     portal-ui/src/tokens.ts (plain TypeScript, no imports; Metro transforms it like app code),
 *     so portal-ui never has to be built first (TypeScript: tsconfig paths; Jest:
 *     moduleNameMapper; app.config.ts: relative import). portal-ui's node_modules, dist and
 *     test folders are block-listed, and the guard below refuses any other portal-ui import, so
 *     tokens.ts is the only portal-ui file that can reach the bundle.
 *
 * Guards: only crypto-core's universal entry (".") may be bundled ("./node" needs node:crypto),
 * and nothing from portal-ui except the tokens (the rest is React DOM / Tailwind).
 *
 * THE CRYPTO BENCHMARK (src/benchmark, its route and @univault/crypto-core/bench) is bundled only when
 * EXPO_PUBLIC_CRYPTO_BENCHMARK=true. Otherwise its files do not exist for Metro: the route is not there, and an import of
 * them fails the build instead of reaching a release. scripts/check-benchmark-bundle.mjs checks real exports.
 *
 * Paths are built with path.join/resolve and the blockList regex accepts either separator, so
 * this works on Windows as well as macOS/Linux.
 */
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const cryptoCore = path.resolve(projectRoot, '../crypto-core');
const portalUi = path.resolve(projectRoot, '../portal-ui');
const tokensFile = path.join(portalUi, 'src', 'tokens.ts');

/** The source of a RegExp for this path, with either separator. */
const pattern = (/** @type {string} */ file) =>
  `^${file
    .split(/[/\\]/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('[/\\\\]')}`;

/** A RegExp matching everything below `dir`. */
const below = (/** @type {string} */ dir) => new RegExp(`${pattern(dir)}[/\\\\].*`);

/** A RegExp matching exactly this file. */
const exactly = (/** @type {string} */ file) => new RegExp(`${pattern(file)}$`);

const config = getDefaultConfig(projectRoot);
const benchmark = process.env.EXPO_PUBLIC_CRYPTO_BENCHMARK === 'true';

config.watchFolders = [cryptoCore, portalUi];
config.resolver.nodeModulesPaths = [
  path.join(projectRoot, 'node_modules'),
  path.join(cryptoCore, 'node_modules'),
];

const existingBlockList = config.resolver.blockList;
config.resolver.blockList = [
  ...(Array.isArray(existingBlockList)
    ? existingBlockList
    : existingBlockList
      ? [existingBlockList]
      : []),
  below(path.join(portalUi, 'node_modules')),
  below(path.join(portalUi, 'dist')),
  below(path.join(portalUi, 'test')),
  ...(benchmark
    ? []
    : [
        below(path.join(projectRoot, 'src', 'benchmark')),
        below(path.join(cryptoCore, 'dist', 'bench')),
        exactly(path.join(projectRoot, 'app', '(tabs)', 'settings', 'crypto-benchmark.tsx')),
      ]),
];

const defaultResolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === '@univault/portal-ui/tokens') {
    return { type: 'sourceFile', filePath: tokensFile };
  }
  if (moduleName === '@univault/crypto-core/node') {
    throw new Error(
      '@univault/crypto-core/node is Node.js only (node:crypto). The wallet must import ' +
        '"@univault/crypto-core" (the universal entry).',
    );
  }
  if (moduleName === '@univault/crypto-core/bench' && !benchmark) {
    throw new Error(
      '@univault/crypto-core/bench is bundled only with EXPO_PUBLIC_CRYPTO_BENCHMARK=true.',
    );
  }
  if (moduleName.startsWith('@univault/portal-ui')) {
    throw new Error(
      'The wallet may import only "@univault/portal-ui/tokens" (plain data), not the web ' +
        'components.',
    );
  }
  return (defaultResolve ?? context.resolveRequest)(context, moduleName, platform);
};

module.exports = config;

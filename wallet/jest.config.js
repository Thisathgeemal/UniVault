// @ts-check
/**
 * Jest (jest-expo preset + React Native Testing Library).
 *
 * The shared packages are symlinked from outside this folder (file: dependencies), and the
 * SD-JWT stack is ESM-only, so three additions to the preset:
 *   - modulePaths: files reached through the crypto-core symlink resolve their imports (and
 *     the Babel runtime helpers that the transform injects) from wallet/node_modules too, like
 *     nodeModulesPaths in metro.config.js;
 *   - transform: @sd-jwt/core and @owf/identity-common ship .mjs only; they get the same Babel
 *     transformer (babel-preset-expo) the preset uses for .js/.ts(x);
 *   - transformIgnorePatterns: jest-expo's list plus @noble, @sd-jwt, @owf, micro-rsa-dsa-dh, @univault and the
 *     Google font package, which would otherwise be loaded untransformed.
 */
const expoPreset = require('jest-expo/jest-preset');

const JS_PATTERN = String.raw`\.[jt]sx?$`;
const jsTransform = expoPreset.transform[JS_PATTERN];
if (!jsTransform) throw new Error('jest-expo preset no longer has a .js transform');

/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  setupFilesAfterEnv: ['<rootDir>/test/setup.ts'],
  // Windows + coverage: a cold first run (empty transform cache) can exceed Jest's 5 s default.
  testTimeout: 30000,
  // At most 4 test files at once, as the backend and the portals (Sprint 2, Issue 18; Sprint 3, Issue 5). Jest's default
  // (CPU threads − 1 = 15 on the development laptop) starts 15 React Native test environments that starve each other:
  // 2–3 random tests then hit the 30 s limit, a different set each run, and every one passes alone. A fixed number, not
  // a percentage, so the run behaves the same on any machine; never answer such a timeout with a longer timeout.
  maxWorkers: 4,
  // Fresh call history for every test (implementations stay): no call counts leak between tests.
  clearMocks: true,
  modulePaths: ['<rootDir>/node_modules'],
  // The design tokens are not an npm dependency (see metro.config.js): map them the same way.
  moduleNameMapper: {
    [String.raw`^@univault/portal-ui/tokens$`]: '<rootDir>/../portal-ui/src/tokens.ts',
    // Reanimated 4.7's own mock loads the real module, which throws under jest-expo; expo-router's
    // testing library (renderRouter) mocks reanimated with that file, so it is mapped to ours
    // (test/mocks/reanimated.ts; test/setup.ts uses the same one)
    [String.raw`^react-native-reanimated/mock$`]: '<rootDir>/test/mocks/reanimated.ts',
  },
  testMatch: ['<rootDir>/test/**/*.test.{ts,tsx}'],
  transform: { ...expoPreset.transform, [String.raw`\.mjs$`]: jsTransform },
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|standard-navigation|@noble/.*|@sd-jwt/.*|@owf/.*|micro-rsa-dsa-dh|@univault/.*)',
  ],
  collectCoverageFrom: [
    'app/**/*.{ts,tsx}',
    'src/**/*.{ts,tsx}',
    '!src/fixtures/**',
    '!src/components/index.ts',
    '!**/*.d.ts',
  ],
  // Just below the figures on 28 Nov 2026 after the PIN and typography pass (99.56 / 96.27 /
  // 99.43 / 99.9), rounded down; branches raised from 95 (after onboarding the same day: 99.54 /
  // 95.93 / 99.32 / 99.87, when functions were raised from 98) (app shell 27 Nov: 99.19 / 95.38 / 98.74 / 100;
  // initialisation: 98 / 93 / 96 / 99).
  // Raise them when coverage improves; never lower them to make a change pass.
  coverageThreshold: {
    global: { statements: 99, branches: 96, functions: 99, lines: 99 },
  },
  coverageReporters: ['text', 'html', 'json-summary'],
  coverageDirectory: 'coverage',
};

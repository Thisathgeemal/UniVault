/**
 * Decision 092 (mobile-wallet.md §34): English and Sinhala everywhere, enforced.
 *
 * - the lint rule univault/no-literal-ui-string: its cases, and the whole wallet clean;
 * - the translations: no empty values, plural pairs complete, every t(key, { count }) in the code
 *   has its plural forms, Sinhala plurals (0 and 1 are "one"), the Intl.PluralRules stand-in;
 * - dates in both languages (the CLDR month table for Sinhala, the ISO fallback);
 * - switching: tab labels, headers and dates change at once; the choice survives a restart; the
 *   first start follows the phone; the screen reader language follows the UI;
 * - errors: nothing the server or the OS writes is ever shown (codes only, words from en / si);
 * - iOS permission texts in both languages; the pseudo-locale in development builds only.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, screen, userEvent } from '@testing-library/react-native';
import { type ESLint, Linter } from 'eslint';
import { getLocales } from 'expo-localization';
import { renderRouter } from 'expo-router/testing-library';
import { createInstance } from 'i18next';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import appConfig, { NATIVE_LOCALES } from '../app.config';
import LanguageScreen from '../app/(tabs)/settings/language';
import SettingsScreen from '../app/(tabs)/settings/index';
import { AppText } from '../src/components';
import { choosePseudoLocale, i18n, PSEUDO_LOCALE, restoreLanguage } from '../src/i18n';
import { en } from '../src/i18n/locales/en';
import { si } from '../src/i18n/locales/si';
import { ensurePluralRules, pluralCategory } from '../src/i18n/plural-rules';
import { pseudoString, pseudoTree, registerPseudoLocale } from '../src/i18n/pseudo';
import { formatDate, formatDateTime, formatTime, SINHALA_MONTHS } from '../src/lib/format';
import { ROUTES } from '../src/navigation/routes';
import { classifyBiometricError } from '../src/security/biometrics';
import * as vault from '../src/vault/vault';
import { renderWithProviders } from './render';
import { newRecord } from './vault-helpers';

const plugin = require('../lint/no-literal-ui-string.cjs') as ESLint.Plugin;
const parser = require('@typescript-eslint/parser') as Linter.Parser;

const WALLET = join(__dirname, '..');
const APP_DIR = join(WALLET, 'app');
type Tree = { [key: string]: string | Tree };
const leaves = (tree: Tree, prefix = ''): [string, string][] =>
  Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'string' ? [[`${prefix}${key}`, value]] : leaves(value, `${prefix}${key}.`),
  );
const EN = new Map(leaves(en as unknown as Tree));
const SI = new Map(leaves(si as unknown as Tree));

/** The source files the rule applies to (as in eslint.config.js). */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}
const NOT_LINTED = [
  `src${sep}i18n${sep}locales${sep}`,
  `src${sep}benchmark${sep}texts.ts`,
  `src${sep}fixtures${sep}`,
];
const LINTED = [...sourceFiles(APP_DIR), ...sourceFiles(join(WALLET, 'src'))].filter(
  (file) => !NOT_LINTED.some((part) => relative(WALLET, file).startsWith(part)),
);

const linter = new Linter({ configType: 'flat' });
const lint = (code: string, filename = 'snippet.tsx') =>
  linter.verify(
    code,
    [
      {
        files: ['**/*.ts', '**/*.tsx'],
        languageOptions: { parser, parserOptions: { ecmaFeatures: { jsx: true } } },
        // only this rule runs here: the files' disable comments for other rules are not "unused"
        linterOptions: { reportUnusedDisableDirectives: 'off' },
        plugins: { univault: plugin },
        rules: { 'univault/no-literal-ui-string': 'error' },
      },
    ],
    filename,
  );

describe('lint rule univault/no-literal-ui-string', () => {
  it.each([
    ['JSX text', '<AppText>Hello</AppText>'],
    ['a title prop', '<Section title="Your credentials" />'],
    ['an accessibility label', '<Pressable accessibilityLabel="Close" />'],
    ['a hint', '<Pressable accessibilityHint={"Opens the camera"} />'],
    ['a *Label prop', '<Button confirmLabel={`Delete all`} />'],
    ['a literal branch', '<Button label={busy ? "Saving" : t("save")} />'],
    ['a fallback', '<ListItem title={name ?? "Untitled"} />'],
    ['Sinhala written in code', '<AppText>ආයුබෝවන්</AppText>'],
    ['navigation options', 'const o = { headerTitle: "Scan", tabBarLabel: "Scan" };'],
    ['a toast', 'toast.show({ message: "Saved" });'],
    ['a native alert', 'Alert.alert("Delete?", "This cannot be undone");'],
    // web attributes too: the same rule guards the portals (Decision 094)
    ['a web aria-label', '<button aria-label="Close" />'],
    ['a web alt text', '<img alt="Company logo" />'],
  ])('reports %s', (_name, code) => {
    const problems = lint(code);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.every((p) => p.ruleId === 'univault/no-literal-ui-string')).toBe(true);
  });

  it.each([
    ['t() text', '<AppText>{t("credentials.title")}</AppText>'],
    ['punctuation only', '<AppText> · </AppText>'],
    ['a test id', '<View testID="credentials-screen" />'],
    ['an icon name', '<Icon name="scan-outline" />'],
    ['a role', '<Pressable accessibilityRole="button" />'],
    ['a key, not text', 'const tab = { titleKey: "tabs.scan" };'],
    ['a style prop', '<AppText labelStyle="x" />'],
    ['an interpolated value', '<ListItem title={`${count}`} />'],
    ['an error message (never shown)', 'throw new Error("The vault is locked");'],
    ['a computed key', 'const o = { [name]: "x" };'],
    ['Alert with t()', 'Alert.alert(t("a"), t("b"));'],
  ])('allows %s', (_name, code) => {
    expect(lint(code)).toEqual([]);
  });

  it('the whole wallet is clean (app/ and src/, as eslint.config.js scopes it)', () => {
    expect(LINTED.length).toBeGreaterThan(150);
    const problems = LINTED.flatMap((file) =>
      lint(readFileSync(file, 'utf8'), file).map(
        (p) => `${relative(WALLET, file)}:${p.line} ${p.message}`,
      ),
    );
    expect(problems).toEqual([]);
  });
});

describe('translations', () => {
  it('no empty value in either language', () => {
    const empty = [...EN, ...SI].filter(([, text]) => text.trim() === '').map(([key]) => key);
    expect(empty).toEqual([]);
  });

  it('every plural has its "one" and "other" form in both languages', () => {
    for (const keys of [[...EN.keys()], [...SI.keys()]]) {
      const bases = new Set(
        keys.filter((k) => /_(one|other)$/.test(k)).map((k) => k.replace(/_(one|other)$/, '')),
      );
      for (const base of bases) {
        expect([base, keys.includes(`${base}_one`), keys.includes(`${base}_other`)]).toEqual([
          base,
          true,
          true,
        ]);
      }
    }
  });

  it('every t(key, { count }) in the code has its plural forms', () => {
    /** Counts whose sentence never changes form: "N of M …" (the noun goes with the total). */
    const NOT_PLURAL = new Set(['pin.dots', 'diagnostics.disclosures']);
    const used = new Set<string>();
    // the options object itself (no nested braces): a t() inside it is matched on its own
    const call = /\bt\(\s*['"`]([\w.]+)['"`]\s*,\s*\{[^{}]*\bcount\b/g;
    // the benchmark has its own namespace and only offers 10 runs or more
    for (const file of LINTED.filter((f) => !f.includes(`src${sep}benchmark${sep}`))) {
      for (const match of readFileSync(file, 'utf8').matchAll(call)) used.add(match[1]!);
    }
    for (const key of NOT_PLURAL) {
      expect([key, used.has(key), EN.has(key)]).toEqual([key, true, true]);
      used.delete(key);
    }
    expect(used.size).toBeGreaterThan(5);
    for (const key of used) {
      expect([key, EN.has(`${key}_one`) && EN.has(`${key}_other`)]).toEqual([key, true]);
    }
  });

  it('chooses the plural form by each language’s rules (Sinhala: 0 and 1 are "one")', async () => {
    const pick = (count: number) => i18n.t('ago.minutes', { count });
    expect(pick(1)).toBe(en.ago.minutes_one.replace('{{count}}', '1'));
    expect(pick(0)).toBe(en.ago.minutes_other.replace('{{count}}', '0'));
    await act(async () => {
      await i18n.changeLanguage('si');
    });
    expect(pick(0)).toBe(si.ago.minutes_one.replace('{{count}}', '0'));
    expect(pick(1)).toBe(si.ago.minutes_one.replace('{{count}}', '1'));
    expect(pick(5)).toBe(si.ago.minutes_other.replace('{{count}}', '5'));
  });
});

describe('Intl.PluralRules stand-in', () => {
  it('follows CLDR for en and si', () => {
    expect([0, 1, 2].map((n) => pluralCategory('en', n))).toEqual(['other', 'one', 'other']);
    expect([0, 1, 2, 0.1, 1.5].map((n) => pluralCategory('si-LK', n))).toEqual([
      'one',
      'one',
      'other',
      'one',
      'other',
    ]);
  });

  it('is installed only when the engine has none', () => {
    expect(ensurePluralRules({ Intl })).toBe(false);
    const bare: { Intl?: unknown } = {};
    expect(ensurePluralRules(bare)).toBe(true);
    const half: { Intl?: unknown } = { Intl: {} };
    expect(ensurePluralRules(half)).toBe(true);
    type Rules = new (l?: string | string[]) => {
      select: (n: number) => string;
      resolvedOptions: () => { locale: string; pluralCategories: string[] };
    };
    const Rules = (
      half.Intl as { PluralRules: Rules & { supportedLocalesOf: (l: unknown) => string[] } }
    ).PluralRules;
    expect(new Rules(['si']).select(0)).toBe('one');
    expect(new Rules().resolvedOptions()).toEqual({
      locale: 'en',
      pluralCategories: ['one', 'other'],
    });
    expect(Rules.supportedLocalesOf('si')).toEqual(['si']);
    expect(Rules.supportedLocalesOf(['en', 'si'])).toEqual(['en', 'si']);
  });

  it('gives i18next working plurals without the engine’s PluralRules', () => {
    const scope: { Intl?: unknown } = { Intl: {} };
    ensurePluralRules(scope);
    const original = Intl.PluralRules;
    (Intl as { PluralRules: unknown }).PluralRules = (
      scope.Intl as { PluralRules: unknown }
    ).PluralRules;
    try {
      const instance = createInstance();
      void instance.init({
        resources: { si: { translation: si } },
        lng: 'si',
        initAsync: false,
      });
      expect(instance.t('ago.minutes', { count: 0 })).toBe(
        si.ago.minutes_one.replace('{{count}}', '0'),
      );
      expect(instance.t('ago.minutes', { count: 3 })).toBe(
        si.ago.minutes_other.replace('{{count}}', '3'),
      );
    } finally {
      (Intl as { PluralRules: unknown }).PluralRules = original;
    }
  });
});

describe('dates and times', () => {
  const AT = '2026-11-30T06:30:00Z'; // 12:00 in Colombo
  const NEXT_DAY = '2027-01-31T20:00:00Z'; // already 1 February in Colombo

  it('English through Intl (en-GB, day first)', () => {
    expect(formatDate(AT, 'en')).toBe('30 Nov 2026');
    expect(formatDateTime(AT, 'en')).toBe('30 Nov 2026, 12:00');
    expect(formatTime(AT, 'en')).toBe('12:00');
  });

  it('Sinhala with the CLDR month names, in Sri Lanka time', () => {
    expect(formatDate(AT, 'si')).toBe('2026 නොවැම්බර් 30');
    expect(formatDateTime(AT, 'si')).toBe('2026 නොවැම්බර් 30, 12.00');
    expect(formatTime(AT, 'si')).toBe('12.00');
    expect(formatDate(NEXT_DAY, 'si')).toBe('2027 පෙබරවාරි 1');
    expect(formatDate('2026-03-05T00:00:00Z', 'si-LK')).toBe('2026 මාර්තු 5');
    expect(SINHALA_MONTHS).toHaveLength(12);
    expect(SINHALA_MONTHS.every((m) => /^[඀-෿‍]+$/.test(m))).toBe(true);
    expect(formatDate('not a date', 'si')).toBe('not a date');
  });

  it('without Intl data both languages fall back to the ISO form in UTC', () => {
    jest.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => {
      throw new RangeError('no time zone data');
    });
    try {
      for (const language of ['en', 'si']) {
        expect(formatDate(AT, language)).toBe('2026-11-30');
        expect(formatDateTime(AT, language)).toBe('2026-11-30 06:30 UTC');
        expect(formatTime(AT, language)).toBe('06:30 UTC');
      }
    } finally {
      jest.restoreAllMocks();
    }
  });
});

describe('switching, persistence and the first start', () => {
  afterEach(() => jest.restoreAllMocks());

  it('tab labels, the header and dates change at once, without a restart', async () => {
    vault.openVault();
    await vault.put(await newRecord());
    vault.closeVault();
    await renderRouter(APP_DIR, { initialUrl: ROUTES.credentials });
    const expiresEn = en.credentialCard.expires.replace('{{date}}', '29 Nov 2099');
    expect(await screen.findByText(expiresEn, {}, { timeout: 5000 })).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: en.credentials.title })).toBeOnTheScreen();
    expect(screen.getByTestId('tab-scan').props.accessibilityLabel).toBe(en.tabs.scan);

    await act(async () => {
      await i18n.changeLanguage('si');
    });

    const expiresSi = si.credentialCard.expires.replace('{{date}}', '2099 නොවැම්බර් 29');
    expect(await screen.findByText(expiresSi)).toBeOnTheScreen();
    expect(screen.queryByText(expiresEn)).toBeNull();
    expect(screen.getByRole('header', { name: si.credentials.title })).toBeOnTheScreen();
    expect(screen.getByTestId('tab-scan').props.accessibilityLabel).toBe(si.tabs.scan);
    expect(screen.getByTestId('tab-settings').props.accessibilityLabel).toBe(si.tabs.settings);
  });

  it('the saved choice is used on the next start, before the first frame', async () => {
    await AsyncStorage.setItem('univault.language', 'si');
    await i18n.changeLanguage('en'); // a new start: nothing in memory
    await renderRouter(APP_DIR, { initialUrl: ROUTES.credentials });
    expect(await screen.findByTestId('credentials-screen')).toBeOnTheScreen();
    expect(screen.getByTestId('tab-credentials').props.accessibilityLabel).toBe(
      si.tabs.credentials,
    );
    expect(screen.queryByText(en.tabs.credentials)).toBeNull();
  });

  it('first start: Sinhala only when the phone prefers a Sinhala locale', async () => {
    const locales = getLocales as jest.Mock;
    const original = locales.getMockImplementation();
    try {
      locales.mockReturnValue([{ languageCode: 'si', languageTag: 'si-LK' }]);
      expect(await restoreLanguage()).toBe('si');
      locales.mockReturnValue([{ languageCode: 'en', languageTag: 'en-LK' }]);
      expect(await restoreLanguage()).toBe('en');
      // a saved choice wins over the phone
      await AsyncStorage.setItem('univault.language', 'si');
      expect(await restoreLanguage()).toBe('si');
    } finally {
      if (original) locales.mockImplementation(original);
      else locales.mockReset();
    }
  });

  it('the screen reader language follows the UI language (code stays English)', async () => {
    await renderWithProviders(
      <>
        <AppText testID="plain">x</AppText>
        <AppText testID="code" variant="mono">
          x
        </AppText>
        <AppText testID="own" accessibilityLanguage="si">
          x
        </AppText>
      </>,
    );
    expect(screen.getByTestId('plain').props.accessibilityLanguage).toBe('en-LK');
    await act(async () => {
      await i18n.changeLanguage('si');
    });
    expect(screen.getByTestId('plain').props.accessibilityLanguage).toBe('si-LK');
    expect(screen.getByTestId('code').props.accessibilityLanguage).toBe('en-LK');
    expect(screen.getByTestId('own').props.accessibilityLanguage).toBe('si');
  });
});

describe('errors and OS texts', () => {
  it('never shows what a server or the OS wrote: no error_description, no rendered .message', () => {
    for (const file of LINTED) {
      const code = readFileSync(file, 'utf8');
      expect([relative(WALLET, file), /error_description/.test(code)]).toEqual([
        relative(WALLET, file),
        false,
      ]);
      // an error's or a response's own text rendered in JSX
      expect([
        relative(WALLET, file),
        /\{\s*(?:\w+\.)*(?:error|err|e|body|response)\.message\s*\}/.test(code),
      ]).toEqual([relative(WALLET, file), false]);
    }
  });

  it('an unknown OS biometric error becomes a fixed reason, never its text', () => {
    expect(classifyBiometricError(new Error('Something entirely new happened'))).toBe('failed');
    expect(classifyBiometricError('User canceled the authentication')).toBe('cancelled');
  });

  it('iOS permission texts exist in English and Sinhala (from en.ts / si.ts)', () => {
    const config = appConfig({ config: {} } as Parameters<typeof appConfig>[0]);
    expect(config.locales).toEqual(NATIVE_LOCALES);
    expect(NATIVE_LOCALES.en.ios.NSCameraUsageDescription).toBe(en.nativePrompts.cameraPermission);
    expect(NATIVE_LOCALES.si.ios.NSCameraUsageDescription).toBe(si.nativePrompts.cameraPermission);
    expect(NATIVE_LOCALES.si.ios.NSFaceIDUsageDescription).toBe(si.nativePrompts.faceIdPermission);
    expect(NATIVE_LOCALES.si.ios.NSFaceIDUsageDescription).toMatch(/[඀-෿]/);
    expect(config.ios?.infoPlist?.NSCameraUsageDescription).toBe(en.nativePrompts.cameraPermission);
  });
});

describe('pseudo-locale (development builds only)', () => {
  afterEach(() => {
    (global as unknown as { __DEV__: boolean }).__DEV__ = true;
  });

  it('accents, lengthens by about 40 % and brackets; placeholders and nesting stay', () => {
    const text = 'Expires {{date}}';
    const pseudo = pseudoString(text);
    expect(pseudo).toMatch(/^\[Éẋþîŕéš {{date}} ·+\]$/);
    expect(pseudo.length).toBeGreaterThanOrEqual(Math.round(text.length * 1.3));
    expect(pseudoString('See $t(tabs.scan)')).toContain('$t(tabs.scan)');
    const tree = pseudoTree({ a: 'Hi', b: { c: 'Go' } });
    expect(Object.keys(tree.b as object)).toEqual(['c']);
  });

  it('is chosen in Settings → Language, applies at once and is never saved', async () => {
    const user = userEvent.setup();
    await renderWithProviders(<LanguageScreen />);
    await user.press(screen.getByTestId('language-pseudo'));
    expect(i18n.language).toBe(PSEUDO_LOCALE);
    expect(await screen.findByText(pseudoString(en.settings.languageHint))).toBeOnTheScreen();
    expect(screen.getByRole('radio', { name: pseudoString(en.language.pseudo) })).toBeChecked();
    expect(await AsyncStorage.getItem('univault.language')).toBeNull();
    // choosing it again changes nothing
    await user.press(screen.getByTestId('language-pseudo'));
    expect(i18n.language).toBe(PSEUDO_LOCALE);
  });

  it('Settings names the pseudo-locale while it is on', async () => {
    await choosePseudoLocale(true);
    await renderWithProviders(<SettingsScreen />);
    expect(screen.getByText(pseudoString(en.language.pseudo))).toBeOnTheScreen();
  });

  it('a release build neither offers nor accepts it', async () => {
    (global as unknown as { __DEV__: boolean }).__DEV__ = false;
    await renderWithProviders(<LanguageScreen />);
    expect(screen.queryByTestId('language-pseudo')).toBeNull();
    expect(() => registerPseudoLocale(i18n, false)).toThrow(/development builds only/);
    await expect(choosePseudoLocale(false)).rejects.toThrow(/development builds only/);
  });
});

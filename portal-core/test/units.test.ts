/** returnTo, token expiry, API base URL, texts, dates and numbers, build settings. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  apiBaseUrlFrom,
  apiErrorMessage,
  DEFAULT_API_BASE_URL,
  formatCalendarDate,
  formatColomboDate,
  formatColomboDateTime,
  formatColomboTime,
  formatList,
  formatNumber,
  formatPercent,
  formatRelativeTime,
  i18n,
  loginErrorMessage,
  loginPathFor,
  mergeMessages,
  networkError,
  safeReturnTo,
  setupPortalI18n,
  sharedEn,
  sharedSi,
  storedLanguage,
  tokenExpiresAt,
} from '../src/index.js';
import { cspMetaTag, PORTAL_BUILD, PORTAL_DEDUPE } from '../src/vite/index.js';

const BACKSLASH = String.fromCharCode(92);

describe('returnTo', () => {
  it('accepts internal paths only', () => {
    expect(safeReturnTo('/credentials?status=valid#top')).toBe('/credentials?status=valid#top');
    expect(safeReturnTo('/a/../holders')).toBe('/holders');
    for (const bad of [
      null,
      undefined,
      '',
      'holders',
      'http://x.example',
      '//x.example',
      `/${BACKSLASH}x`,
      `/a${String.fromCharCode(0)}b`,
      `/${'a'.repeat(2050)}`,
      '/login',
      '/login?returnTo=/x',
    ]) {
      expect(safeReturnTo(bad)).toBe('/');
    }
    expect(loginPathFor({ pathname: '/', search: '', hash: '' })).toBe('/login');
    expect(loginPathFor({ pathname: '/login', search: '?a', hash: '' })).toBe('/login');
    expect(loginPathFor({ pathname: '/staff', search: '?q=1', hash: '' })).toBe(
      '/login?returnTo=%2Fstaff%3Fq%3D1',
    );
  });
});

describe('token expiry (for timing only)', () => {
  it('reads exp, and nothing else', () => {
    expect(tokenExpiresAt(`a.${btoa(JSON.stringify({ exp: 123 }))}.c`)).toBe(123);
    for (const token of ['not-a-jwt', 'a.%%%.c', `a.${btoa(JSON.stringify({ exp: 'soon' }))}.c`])
      expect(tokenExpiresAt(token)).toBeNull();
  });
});

describe('the API base URL', () => {
  it('default, and no slash at the end', () => {
    expect(apiBaseUrlFrom(undefined)).toBe(DEFAULT_API_BASE_URL);
    expect(apiBaseUrlFrom('')).toBe(DEFAULT_API_BASE_URL);
    expect(apiBaseUrlFrom('https://x.example/api/v1//')).toBe('https://x.example/api/v1');
  });
});

type Tree = { [key: string]: string | Tree };
const keys = (tree: Tree, prefix = ''): string[] =>
  Object.entries(tree).flatMap(([k, v]) =>
    typeof v === 'string' ? [`${prefix}${k}`] : keys(v, `${prefix}${k}.`),
  );
const leaf = (tree: Tree, key: string) =>
  key.split('.').reduce<unknown>((o, k) => (o as Tree | undefined)?.[k], tree);

describe('texts', () => {
  it('Sinhala has exactly the English keys and placeholders, in Sinhala script', () => {
    expect(keys(sharedSi).sort()).toEqual(keys(sharedEn).sort());
    const placeholders = (text: unknown) => (String(text).match(/{{\w+}}/g) ?? []).sort();
    for (const key of keys(sharedEn)) {
      expect(placeholders(leaf(sharedSi, key)), key).toEqual(placeholders(leaf(sharedEn, key)));
      if (!['app.brand', 'language.en'].includes(key))
        expect(leaf(sharedSi, key), key).toMatch(/[඀-෿]/);
    }
  });

  it('every key used here exists (the portal brings only app.roleTag and its menu labels)', () => {
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)],
      );
    const used = files('src').flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(/[^\w]t\('([\w.]+)'/g)].map((m) => m[1]!),
    );
    expect(used.length).toBeGreaterThan(30);
    const missing = used.filter((key) => typeof leaf(sharedEn, key) !== 'string');
    expect([...new Set(missing)]).toEqual(['app.roleTag']);
  });

  it('a portal adds to the sections and can have its own', () => {
    const merged = mergeMessages(sharedEn, { nav: { more: 'More' }, own: { a: 'A' } });
    expect(merged.nav).toMatchObject({ staff: 'Staff', more: 'More' });
    expect(merged.own.a).toBe('A');
    expect(sharedEn.nav).not.toHaveProperty('more');
  });

  it('the stored language: only a known one; blocked storage means English', async () => {
    window.localStorage.setItem('univault.language', 'si');
    expect(storedLanguage()).toBe('si');
    setupPortalI18n({ en: sharedEn, si: sharedSi });
    expect(document.documentElement.lang).toBe('si');
    window.localStorage.setItem('univault.language', 'fr');
    expect(storedLanguage()).toBe('en');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(storedLanguage()).toBe('en');
    await i18n.changeLanguage('en');
    expect(document.documentElement.lang).toBe('en');
    vi.restoreAllMocks();
  });
});

describe('error messages', () => {
  const error = (status: number, code: string) => new ApiError({ status, code, message: 'x' });
  it('network, rate limit, unexpected, not an API error', () => {
    const message = (e: unknown) => apiErrorMessage(e, i18n.t).message;
    expect(message(networkError())).toBe(sharedEn.errors.network);
    expect(message(error(429, 'X'))).toBe(sharedEn.errors.rateLimited);
    expect(apiErrorMessage(error(500, 'X'), i18n.t)).toEqual({ message: sharedEn.errors.generic });
    expect(message(new Error('x'))).toBe(sharedEn.errors.generic);
    expect(loginErrorMessage(new Error('x'), i18n.t, 'en').message).toBe(sharedEn.errors.generic);
  });
});

describe('dates and numbers', () => {
  const REF = '2026-11-30T12:00:00.000Z';
  it('in Sri Lanka time; null or the text itself when invalid', () => {
    expect(formatColomboDateTime('2026-11-24T10:00:00.000Z', 'en')).toMatch(/3:30\s?pm/i);
    expect(formatColomboDateTime('2026-11-24T10:00:00.000Z', 'si')).toBe(
      '2026 නොවැම්බර් 24, ප.ව. 3.30',
    );
    expect(formatColomboDate('2026-11-24T20:00:00.000Z', 'si')).toBe('2026 නොවැම්බර් 25');
    expect(formatColomboDate('2026-11-24T20:00:00.000Z', 'en')).toMatch(/25/);
    expect(formatColomboTime('2026-11-24T10:00:00.000Z', 'en')).toBe('15:30');
    expect(formatColomboTime('2026-11-24T03:00:00.000Z', 'si')).toMatch(/8.30/);
    expect(formatCalendarDate('1990-05-01', 'si')).toBe('1990 මැයි 1');
    expect(formatCalendarDate('1990-05-01', 'en')).toMatch(/1990/);
    expect(formatCalendarDate('x', 'en')).toBe('x');
    for (const format of [formatColomboDateTime, formatColomboDate, formatColomboTime])
      expect(format('not-a-date', 'en')).toBeNull();
  });

  it('relative times, lists and numbers in both languages', () => {
    expect(formatRelativeTime('2026-11-30T11:30:00.000Z', REF, 'en')).toBe('30 minutes ago');
    expect(formatRelativeTime('2026-11-30T11:30:00.000Z', REF, 'si')).toBe('මිනිත්තු 30කට පෙර');
    expect(formatRelativeTime('2026-11-30T11:59:50.000Z', REF, 'si')).toBe('දැන්');
    expect(formatRelativeTime('2026-11-29T11:00:00.000Z', REF, 'si')).toBe('ඊයේ');
    expect(formatRelativeTime('2026-12-01T13:00:00.000Z', REF, 'si')).toBe('හෙට');
    expect(formatRelativeTime('2026-12-03T13:00:00.000Z', REF, 'si')).toBe('දින 3කින්');
    expect(formatRelativeTime('x', REF, 'en')).toBeNull();
    expect(formatList(['A', 'B', 'C'], 'en')).toBe('A, B, and C');
    expect(formatList(['A', 'B'], 'si')).toBe('A, B');
    expect(formatNumber(1234567, 'en')).toBe('1,234,567');
    expect(formatPercent(0.734, 'en')).toBe('73%');
  });
});

describe('build settings', () => {
  it('one copy of everything that has a context, and no data: URIs or source maps', () => {
    for (const name of ['react', 'react-router', '@tanstack/react-query', 'react-i18next'])
      expect(PORTAL_DEDUPE).toContain(name);
    expect(PORTAL_BUILD).toMatchObject({ assetsInlineLimit: 0, sourcemap: false });
    const [react, router, vendor] = PORTAL_BUILD.rolldownOptions.output.codeSplitting.groups;
    expect(react!.test.test('D:/x/node_modules/react-dom/index.js')).toBe(true);
    expect(
      router!.test.test(`D:${BACKSLASH}node_modules${BACKSLASH}react-router${BACKSLASH}x`),
    ).toBe(true);
    expect(vendor!.test.test('/src/x.ts')).toBe(false);
  });

  it('the CSP tag is for builds only and comes first', () => {
    const plugin = cspMetaTag('https://api.example/api/v1');
    expect(plugin.apply).toBe('build');
    const tags = (
      plugin.transformIndexHtml as unknown as () => { attrs: object; injectTo: string }[]
    )();
    expect(tags).toEqual([expect.objectContaining({ tag: 'meta', injectTo: 'head-prepend' })]);
    expect(JSON.stringify(tags[0]!.attrs)).toContain("connect-src 'self' https://api.example");
  });
});

/**
 * The defects sweep of 30 Nov 2026 (docs/frontend/issuer-portal.md section 14): no placeholder page or sprint wording,
 * Sinhala dates and times in Sinhala whatever the browser knows, a browser tab title per page, the photo in the reissue
 * comparison.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '../src/i18n/index.js';
import { en } from '../src/i18n/locales/en.js';
import { si } from '../src/i18n/locales/si.js';
import {
  formatCalendarDate,
  formatColomboDate,
  formatColomboDateTime,
  formatList,
  formatRelativeTime,
} from '../src/lib/format.js';
import { addPendingCredential, ADMIN, HOLDER_IDS, holderStore, OFFICER } from './mock-backend.js';
import { renderApp } from './render-app.js';

afterEach(() => vi.restoreAllMocks());

type Tree = { [key: string]: string | Tree };
const texts = (tree: Tree): string[] =>
  Object.values(tree).flatMap((value) => (typeof value === 'string' ? [value] : texts(value)));

describe('no placeholders', () => {
  it('no text mentions a sprint or "coming soon"', () => {
    for (const text of [...texts(en as unknown as Tree), ...texts(si as unknown as Tree)]) {
      expect(text).not.toMatch(/sprint|coming soon|ස්ප්‍රින්ට්/i);
    }
  });

  it('the old placeholder address is not found, and not in the menu', async () => {
    renderApp('/credential-offers', { signedInAs: OFFICER });
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Credential offers' })).not.toBeInTheDocument();
  });
});

describe('dates and times in Sinhala', () => {
  const REF = '2026-11-30T12:00:00.000Z';

  it('do not need the browser’s Sinhala data (Chromium has none)', () => {
    const real = Intl.DateTimeFormat;
    const asked: unknown[] = [];
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (this: unknown, locales, options) {
      asked.push(locales);
      return new real(locales, options);
    } as typeof Intl.DateTimeFormat);
    expect(formatColomboDateTime('2026-11-24T10:00:00.000Z', 'si')).toBe(
      '2026 නොවැම්බර් 24, ප.ව. 3.30',
    );
    expect(formatColomboDate('2026-11-24T20:00:00.000Z', 'si')).toBe('2026 නොවැම්බර් 25'); // Colombo's day
    expect(formatCalendarDate('1990-05-01', 'si')).toBe('1990 මැයි 1'); // never shifted
    expect(formatRelativeTime('2026-11-30T11:30:00.000Z', REF, 'si')).toBe('මිනිත්තු 30කට පෙර');
    expect(asked).not.toContain('si-LK');
  });

  it('midnight and noon', () => {
    expect(formatColomboDateTime('2026-01-31T18:30:00.000Z', 'si')).toBe(
      '2026 පෙබරවාරි 1, පෙ.ව. 12.00',
    );
    expect(formatColomboDateTime('2026-02-01T06:35:00.000Z', 'si')).toBe(
      '2026 පෙබරවාරි 1, ප.ව. 12.05',
    );
  });

  it('all twelve months are different Sinhala words', () => {
    const names = Array.from(
      { length: 12 },
      (_, m) =>
        formatCalendarDate(`2026-${String(m + 1).padStart(2, '0')}-15`, 'si').split(' ')[1]!,
    );
    expect(new Set(names).size).toBe(12);
    for (const name of names) expect(name).toMatch(/^[඀-෿‍]+$/);
  });

  it.each([
    ['2026-11-30T11:59:40.000Z', 'දැන්'],
    ['2026-11-30T09:00:00.000Z', 'පැය 3කට පෙර'],
    ['2026-11-29T12:00:00.000Z', 'ඊයේ'],
    ['2026-11-27T12:00:00.000Z', 'දින 3කට පෙර'],
    ['2026-11-10T12:00:00.000Z', 'සති 2කට පෙර'],
    ['2026-08-30T12:00:00.000Z', 'මාස 3කට පෙර'],
    ['2024-01-01T12:00:00.000Z', 'වසර 2කට පෙර'],
    ['2026-12-01T12:00:00.000Z', 'හෙට'],
    ['2026-11-30T14:00:00.000Z', 'පැය 2කින්'],
  ])('%s is "%s"', (iso, text) => {
    expect(formatRelativeTime(iso, REF, 'si')).toBe(text);
  });

  it('invalid values are handled as in English; English is unchanged', () => {
    expect(formatColomboDateTime('x', 'si')).toBeNull();
    expect(formatColomboDate('x', 'si')).toBeNull();
    expect(formatCalendarDate('soon', 'si')).toBe('soon');
    expect(formatCalendarDate('2026-13-45', 'si')).toBe('2026-13-45');
    expect(formatColomboDateTime('2026-11-24T10:00:00.000Z', 'en')).toMatch(/Nov 2026|Nov 24/);
  });

  it('lists', () => {
    expect(formatList(['A', 'B', 'C'], 'en')).toBe('A, B, and C');
    expect(formatList(['ක', 'ග'], 'si')).toBe('ක, ග');
  });
});

describe('the browser tab', () => {
  it.each([
    ['/holders', 'Holders'],
    ['/credentials', 'Credentials'],
    ['/issuer-keys', 'Issuer keys'],
    ['/staff', 'Staff'],
    [`/holders/${HOLDER_IDS.lahiru}`, 'Lahiru Silva'],
    ['/no-such-page', 'Page not found'],
  ])('%s: "%s"', async (path, title) => {
    renderApp(path, { signedInAs: ADMIN });
    await waitFor(() => expect(document.title).toBe(`${title} – UniVault Issuer portal`));
  });

  it('login, not permitted, and the language', async () => {
    const { unmount } = renderApp('/login');
    await waitFor(() => expect(document.title).toBe('Sign in – UniVault Issuer portal'));
    unmount();
    renderApp('/staff', { signedInAs: OFFICER });
    await waitFor(() => expect(document.title).toBe('Not permitted – UniVault Issuer portal'));
    await i18n.changeLanguage('si');
    await waitFor(() => expect(document.title).toContain(si.errors.notPermitted.title));
  });
});

describe('the reissue comparison', () => {
  it('shows a changed photo as a photo on both sides, and other values as text', async () => {
    const index = holderStore.findIndex((h) => h.id === HOLDER_IDS.nimesha);
    const photo = (n: number) => `data:image/jpeg;base64,/9j/${'A'.repeat(n)}`;
    holderStore[index]!.claims.portrait = photo(8);
    const id = addPendingCredential(HOLDER_IDS.nimesha, 'valid');
    holderStore[index]!.claims.portrait = photo(12);
    renderApp(`/credentials/${id}/reissue?reason=details_changed`, { signedInAs: ADMIN });
    const table = await screen.findByRole('table', {
      name: 'Current credential and its replacement, field by field',
    });
    const images = within(table).getAllByRole('img', { name: 'Photograph on record' });
    expect(images.map((image) => image.getAttribute('src'))).toEqual([photo(8), photo(12)]);
    expect(within(table).getByRole('row', { name: /^Photograph/ })).toHaveAttribute(
      'data-changed',
      'true',
    );
  });

  it('something that is no JPEG data URI is never an image source', async () => {
    const index = holderStore.findIndex((h) => h.id === HOLDER_IDS.nimesha);
    holderStore[index]!.claims.portrait = 'https://example.org/track.png';
    const id = addPendingCredential(HOLDER_IDS.nimesha, 'valid');
    renderApp(`/credentials/${id}/reissue?reason=details_changed`, { signedInAs: ADMIN });
    const table = await screen.findByRole('table', {
      name: 'Current credential and its replacement, field by field',
    });
    expect(within(table).queryByRole('img')).not.toBeInTheDocument();
    expect(within(table).getAllByText('Photograph on record')).toHaveLength(2);
  });
});

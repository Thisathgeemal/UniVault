/**
 * The pseudo-locale "en-XA" (Decision 092, mobile-wallet.md §34.4), DEVELOPMENT BUILDS ONLY: every
 * English string accented, about 40 % longer and in brackets, "[Ŝćàñ ÇŔ ćöðé ·····]". It shows
 * text that is not translated (no accents), cut off (no closing bracket) or squeezed (the longer
 * Sinhala strings need the room), without waiting for a translation. Placeholders ({{name}}) and
 * nesting ($t(...)) are left intact so interpolation and plurals still work.
 *
 * Never saved (memory only) and never offered in a release: the Language screen shows it behind an
 * inline `__DEV__` and registerPseudoLocale() refuses outside development.
 */
import type { i18n as I18n } from 'i18next';
import { en } from './locales/en';

export const PSEUDO_LOCALE = 'en-XA';

/** a → à, b → ƀ, …: the same letters, visibly not plain English. */
const PLAIN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const ACCENTED = Array.from('àƀćðéƒĝĥîĵķļɱñöþǫŕšţûṽŵẋýžÀƁÇÐÉƑĜĤÎĴĶĻṀÑÖÞǪŔŠŢÛṼŴẊÝŽ');
/** Kept as they are: interpolation and nesting. */
const PROTECTED = /({{[^}]*}}|\$t\([^)]*\))/;

/** One string in the pseudo-locale. */
export function pseudoString(text: string): string {
  const accented = text
    .split(PROTECTED)
    .map((part) =>
      PROTECTED.test(part) ? part : part.replace(/[A-Za-z]/g, (c) => ACCENTED[PLAIN.indexOf(c)]!),
    )
    .join('');
  const letters = text.replace(new RegExp(PROTECTED.source, 'g'), '').length;
  const padding = '·'.repeat(Math.max(1, Math.round(letters * 0.4)));
  return `[${accented} ${padding}]`;
}

type Tree = { [key: string]: string | Tree };

/** A whole message tree in the pseudo-locale (same keys). */
export function pseudoTree<T extends Tree>(tree: T): T {
  return Object.fromEntries(
    Object.entries(tree).map(([key, value]) => [
      key,
      typeof value === 'string' ? pseudoString(value) : pseudoTree(value),
    ]),
  ) as T;
}

/** Adds "en-XA" to i18next (once); development builds only. */
export function registerPseudoLocale(instance: I18n, dev: boolean = __DEV__): void {
  if (!dev) throw new Error('The pseudo-locale is for development builds only');
  if (instance.hasResourceBundle(PSEUDO_LOCALE, 'translation')) return;
  instance.addResourceBundle(PSEUDO_LOCALE, 'translation', pseudoTree(en as unknown as Tree));
}

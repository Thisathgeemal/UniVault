/**
 * Plural forms (Decision 092). i18next chooses `_one` / `_other` with `Intl.PluralRules`. Hermes has
 * it (Intl is on in Expo SDK 58), but if an engine ever lacks it i18next cannot pick a form and the
 * holder would see a key. This installs a minimal stand-in ONLY then: the CLDR cardinal rules of the
 * wallet's languages, which both have just "one" and "other":
 *
 * - en: one = exactly 1 (integer, no visible fraction);
 * - si: one = 0 or 1, or an integer part of 0 with fraction digits "1" (CLDR: n = 0,1 or i = 0 and f = 1).
 *
 * Counts in the wallet are whole numbers, so the fraction rule only matters for completeness.
 */
type Category = 'one' | 'other';

export function pluralCategory(language: string, count: number): Category {
  const n = Math.abs(count);
  if (language.split('-')[0] === 'si') {
    const [integer = '', fraction = ''] = String(n).split('.');
    return n === 0 || n === 1 || (integer === '0' && fraction === '1') ? 'one' : 'other';
  }
  return n === 1 ? 'one' : 'other';
}

/** The stand-in: what i18next uses of Intl.PluralRules (select, resolvedOptions). */
class MinimalPluralRules {
  private readonly language: string;
  constructor(locales?: string | readonly string[]) {
    const first = Array.isArray(locales) ? locales[0] : locales;
    this.language = typeof first === 'string' && first ? first : 'en';
  }
  select(count: number): Category {
    return pluralCategory(this.language, count);
  }
  resolvedOptions() {
    return { locale: this.language, pluralCategories: ['one', 'other'] as Category[] };
  }
  static supportedLocalesOf(locales: string | readonly string[]): string[] {
    return Array.isArray(locales) ? [...locales] : [locales as string];
  }
}

/** Installs the stand-in when the engine has no Intl.PluralRules; true if it did. */
export function ensurePluralRules(scope: { Intl?: unknown } = globalThis): boolean {
  const intl = scope.Intl as { PluralRules?: unknown } | undefined;
  if (intl && typeof intl.PluralRules === 'function') return false;
  const target = (intl ?? {}) as { PluralRules?: unknown };
  target.PluralRules = MinimalPluralRules;
  if (!intl) scope.Intl = target;
  return true;
}

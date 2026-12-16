/**
 * i18n of both portals (NFR-02; Decisions 038 and 094, docs/i18n/portal-i18n.md): English and Sinhala through
 * react-i18next. Every UI string goes through t() (the lint rule univault/no-literal-ui-string). The chosen language
 * is a preference stored in localStorage (never anything secret) and in the staff member's profile (the portal
 * applies it at sign-in, PortalProvider), and is reflected in <html lang>, so screen readers and fonts switch with it.
 *
 * A portal's texts are the shared ones (the "common" part: sign-in, frame, errors, settings) plus its own, section
 * by section: mergeMessages(sharedEn, en). One i18next namespace holds both, so a key never says where it lives.
 */
import i18n, { type InitOptions } from 'i18next';
import { initReactI18next } from 'react-i18next';

export { sharedEn, type SharedMessages } from './locales/en.js';
export { sharedSi } from './locales/si.js';

export const SUPPORTED_LANGUAGES = ['en', 'si'] as const;
export type Language = (typeof SUPPORTED_LANGUAGES)[number];
export const DEFAULT_LANGUAGE: Language = 'en';
export const LANGUAGE_STORAGE_KEY = 'univault.language';
/** Development only: English with accents and brackets, to find unwrapped text and tight layouts. Never saved. */
export const PSEUDO_LANGUAGE = 'en-XA';

export const isLanguage = (value: unknown): value is Language =>
  typeof value === 'string' && (SUPPORTED_LANGUAGES as readonly string[]).includes(value);

/** The browser's language as a portal language: any Sinhala (si, si-LK) → si; otherwise null. */
export function browserLanguage(): Language | null {
  try {
    const languages = [...(navigator.languages ?? []), navigator.language];
    return languages.some((l) => typeof l === 'string' && /^si(-|$)/i.test(l)) ? 'si' : null;
  } catch {
    return null;
  }
}

/**
 * The language to start in: the choice saved in this browser, else the browser's language (si* → Sinhala), else
 * English. Storage may be unavailable (private mode): ignore it.
 */
export function storedLanguage(): Language {
  try {
    const value = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (isLanguage(value)) return value;
  } catch {
    // preference only
  }
  return browserLanguage() ?? DEFAULT_LANGUAGE;
}

function applyLanguage(language: string): void {
  document.documentElement.lang = language;
  if (!isLanguage(language)) return; // the pseudo-locale is never remembered
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    // preference only: nothing to do if storage is blocked
  }
}

type Sections = Record<string, object>;
/** Sections of both, with the entries of both. */
export type MergedMessages<A, B> = {
  [K in keyof A | keyof B]: (K extends keyof A ? A[K] : unknown) &
    (K extends keyof B ? B[K] : unknown);
};

/** The shared texts and a portal's own, section by section ("nav" has entries from both). */
export function mergeMessages<A extends object, B extends object>(
  shared: A,
  own: B,
): MergedMessages<A, B> {
  const merged: Sections = { ...(shared as Sections) };
  for (const [section, entries] of Object.entries(own as Sections)) {
    merged[section] = { ...merged[section], ...entries };
  }
  return merged as MergedMessages<A, B>;
}

const ACCENTED: Record<string, string> = {
  a: 'á',
  e: 'é',
  i: 'í',
  o: 'ó',
  u: 'ú',
  A: 'Á',
  E: 'É',
  I: 'Í',
  O: 'Ó',
  U: 'Ú',
  c: 'ç',
  n: 'ñ',
  y: 'ý',
};

/**
 * One text in the pseudo-locale: vowels accented, about 30 % longer, in brackets; {{placeholders}}, $t() nesting
 * and <tags> untouched. "Sign in" → "[Šíǵñ íñ ~~]"-like text that still reads as English.
 */
export function pseudoText(text: string): string {
  const parts = text.split(/({{[^}]*}}|\$t\([^)]*\)|<[^>]+>)/);
  const body = parts
    .map((part, index) =>
      index % 2 === 1 ? part : part.replace(/[aeiouAEIOUcny]/g, (c) => ACCENTED[c]!),
    )
    .join('');
  const padding = '~'.repeat(Math.ceil(text.length * 0.3));
  return `[${body}${padding ? ` ${padding}` : ''}]`;
}

/** A whole message tree in the pseudo-locale. */
export function pseudoMessages<T>(messages: T): T {
  const walk = (value: unknown): unknown =>
    typeof value === 'string'
      ? pseudoText(value)
      : Object.fromEntries(Object.entries(value as object).map(([k, v]) => [k, walk(v)]));
  return walk(messages) as T;
}

export interface PortalI18nOptions {
  /** Development builds: offer the pseudo-locale (pass an inline `import.meta.env.DEV`). */
  pseudo?: boolean;
  /** Development builds: warn in the console about a key that is missing (and shown in English). */
  warnMissing?: boolean;
}

/** The i18next options of a portal (pure: tests read them). */
export function portalI18nOptions(
  messages: Record<Language, object>,
  language: Language,
  options: PortalI18nOptions = {},
): InitOptions {
  return {
    resources: {
      en: { translation: messages.en as Sections },
      si: { translation: messages.si as Sections },
      ...(options.pseudo
        ? { [PSEUDO_LANGUAGE]: { translation: pseudoMessages(messages.en) as Sections } }
        : {}),
    },
    lng: language,
    fallbackLng: DEFAULT_LANGUAGE,
    supportedLngs: [...SUPPORTED_LANGUAGES, ...(options.pseudo ? [PSEUDO_LANGUAGE] : [])],
    interpolation: { escapeValue: false }, // React escapes already
    initAsync: false,
    returnNull: false,
    ...(options.warnMissing
      ? {
          saveMissing: true,
          missingKeyHandler: (languages: readonly string[], _ns: string, key: string) => {
            console.warn(
              `[i18n] missing text "${key}" (${languages.join(', ')}): shown in English`,
            );
          },
        }
      : {}),
  };
}

/** Initialises i18next once (synchronously: the resources are bundled). */
export function setupPortalI18n(
  messages: Record<Language, object>,
  language: Language = storedLanguage(),
  options: PortalI18nOptions = {},
) {
  if (!i18n.isInitialized) {
    void i18n.use(initReactI18next).init(portalI18nOptions(messages, language, options));
    i18n.on('languageChanged', applyLanguage);
  } else if (i18n.language !== language) {
    void i18n.changeLanguage(language);
  }
  document.documentElement.lang = i18n.language;
  return i18n;
}

/** True when the pseudo-locale was set up (development builds). */
export const hasPseudoLanguage = () => i18n.hasResourceBundle(PSEUDO_LANGUAGE, 'translation');

export { i18n };

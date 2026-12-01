/** This portal's texts: the shared ones (portal-core) plus its own, en and si. */
import {
  mergeMessages,
  setupPortalI18n,
  sharedEn,
  sharedSi,
  type Language,
} from '@univault/portal-core';
import { en as ownEn } from './locales/en.js';
import { si as ownSi } from './locales/si.js';

export { i18n, LANGUAGE_STORAGE_KEY, storedLanguage } from '@univault/portal-core';

export const en = mergeMessages(sharedEn, ownEn);
export const si: typeof en = mergeMessages(sharedSi, ownSi);

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation';
    resources: { translation: typeof en };
  }
}

export const setupI18n = (language?: Language) => setupPortalI18n({ en, si }, language);

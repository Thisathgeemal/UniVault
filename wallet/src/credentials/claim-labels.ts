/**
 * What a claim is called. The first that exists:
 *   1. the issuer's own name for it in this language, stored with the credential
 *   2. the wallet's built-in name (Employment and KYC schemas) in this language
 *   3. the issuer's name in the other language
 *   4. the claim's technical name made readable ("employee_id" → "Employee id")
 */
import type { TFunction } from 'i18next';
import { en } from '../i18n/locales/en';
import type { Language } from '../i18n/languages';
import { displayText } from '../offers/parse-offer';

/** The issuer's names for one claim, from its metadata when the credential was received. */
export interface StoredClaimLabel {
  name: string;
  en?: string;
  si?: string;
}

export const MAX_STORED_LABELS = 100;
const MAX_LABEL = 100;

interface DescribedClaim {
  name: string;
  display: readonly { name: string; locale?: string | undefined }[];
}

/** Metadata → what is stored: en and si only, cleaned; a text without a language counts as English. */
export function labelsToStore(claims: readonly DescribedClaim[]): StoredClaimLabel[] {
  const labels = claims.flatMap(({ name, display }): StoredClaimLabel[] => {
    const textIn = (language: Language) => {
      const found = display.find(
        ({ locale }) => (locale ?? 'en').toLowerCase().split('-')[0] === language,
      );
      return found ? displayText(found.name).trim().slice(0, MAX_LABEL) : '';
    };
    const [english, sinhala] = [textIn('en'), textIn('si')];
    if (!name || (!english && !sinhala)) return [];
    return [{ name, ...(english ? { en: english } : {}), ...(sinhala ? { si: sinhala } : {}) }];
  });
  return labels.slice(0, MAX_STORED_LABELS);
}

/** "employee_id" → "Employee id", "homeTown" → "Home town". */
export function readableName(name: string): string {
  const words = displayText(name)
    .replace(/([a-z0-9])([A-Z])/g, (_match, end: string, start: string) => {
      return `${end} ${start.toLowerCase()}`;
    })
    .replace(/[_\-.\s]+/g, ' ')
    .trim()
    .slice(0, MAX_LABEL);
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : '–';
}

const BUILT_IN = en.claims.labels;
type BuiltIn = keyof typeof BUILT_IN;

export function claimLabel(
  t: TFunction,
  labels: readonly StoredClaimLabel[],
  name: string,
  locale: Language,
): string {
  const stored = labels.find((label) => label.name === name);
  const builtIn = Object.hasOwn(BUILT_IN, name) ? t(`claims.labels.${name as BuiltIn}`) : undefined;
  return stored?.[locale] ?? builtIn ?? stored?.en ?? stored?.si ?? readableName(name);
}

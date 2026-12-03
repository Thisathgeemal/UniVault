/**
 * The purpose of a verification request (Decision 046, docs/verification/templates.md): the signed request names a
 * TEMPLATE and its version in UniVault's extension claim `univault_purpose`, never a text. The words are the wallet's
 * own (`purposes.*` in src/i18n/locales, English and Sinhala), so a verifier cannot put arbitrary text in front of the
 * holder. A template or version this wallet has no words for, or a malformed claim, is "Purpose not provided": the
 * holder can still decline or continue.
 *
 * KNOWN_PURPOSES must list every released template version of claims-validation/src/templates.ts with the same words
 * (`holderPurpose`); test/purpose.test.ts compares them.
 */
import { z } from 'zod';

/** UniVault's extension claim in the request object (not an OpenID4VP parameter). */
export const PURPOSE_CLAIM = 'univault_purpose';

export interface RequestPurpose {
  templateId: string;
  version: number;
}

/** Template id → version → the i18n key of its words. A new template version needs a line here and its words. */
const PURPOSE_KEYS = {
  'employment-verification': { 1: 'purposes.employment-verification.v1' },
  'kyc-verification': {
    1: 'purposes.kyc-verification.v1',
    2: 'purposes.kyc-verification.v2',
  },
  'age-verification': { 1: 'purposes.age-verification.v1' },
} as const;
type PurposeKeys = typeof PURPOSE_KEYS;
export type PurposeKey = {
  [id in keyof PurposeKeys]: PurposeKeys[id][keyof PurposeKeys[id]];
}[keyof PurposeKeys];

/** Template id → the versions this wallet has words for. */
export const KNOWN_PURPOSES: Readonly<Record<string, readonly number[]>> = Object.fromEntries(
  Object.entries(PURPOSE_KEYS).map(([id, versions]) => [id, Object.keys(versions).map(Number)]),
);

/** On the wire: `{ "template_id": …, "version": … }` (snake_case, like the other claims of a request object). */
const purposeSchema = z.strictObject({
  template_id: z.string().regex(/^[a-z][a-z0-9-]{2,59}$/),
  version: z.number().int().min(1).max(10_000),
});

/** The purpose a signed request names; null when it names none or the claim is malformed. Never throws. */
export function readPurpose(payload: Record<string, unknown>): RequestPurpose | null {
  const parsed = purposeSchema.safeParse(payload[PURPOSE_CLAIM]);
  return parsed.success
    ? { templateId: parsed.data.template_id, version: parsed.data.version }
    : null;
}

/** The i18n key of the purpose's words, or null for one this wallet does not know ("Purpose not provided"). */
export function purposeKey(purpose: RequestPurpose | null): PurposeKey | null {
  if (!purpose || !Object.hasOwn(PURPOSE_KEYS, purpose.templateId)) return null;
  const versions: Readonly<Record<number, PurposeKey>> =
    PURPOSE_KEYS[purpose.templateId as keyof PurposeKeys];
  return Object.hasOwn(versions, purpose.version) ? versions[purpose.version]! : null;
}

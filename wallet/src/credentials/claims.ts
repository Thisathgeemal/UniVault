/**
 * Showing a credential's claims: the groups and their order (as in the issuer portal's forms) and the
 * values as text. Which claims exist, and their names, come from the issuer (its metadata and the
 * credential); this only arranges them, and text from a credential passes displayText().
 */
import type { TFunction } from 'i18next';
import { en } from '../i18n/locales/en';
import { formatDate } from '../lib/format';
import { displayText } from '../offers/parse-offer';
import type { CredentialTypeKey } from './types';

/** Group ids as in the portal's FORM_UI; test/receive-display.test.ts compares both. */
export const CLAIM_GROUPS = {
  EmploymentCredential: {
    personal: ['full_name', 'nic_number'],
    employment: [
      'employee_id',
      'designation',
      'department',
      'employment_type',
      'date_of_joining',
      'work_location',
    ],
    contact: ['work_email', 'work_phone'],
  },
  KYCCredential: {
    personal: [
      'full_name',
      'date_of_birth',
      'age_over_18',
      'nationality',
      'occupation',
      'employer_name',
      'public_position',
    ],
    identity: ['id_document_type', 'id_document_number', 'id_document_expiry'],
    contact: ['mobile_number', 'email'],
    permanentAddress: ['permanent_address'],
    residentialAddress: ['residential_address', 'residence_proof_type'],
  },
} as const satisfies Record<CredentialTypeKey, Record<string, readonly string[]>>;

export type ClaimGroupId = keyof typeof en.claims.groups;

export interface Claim {
  name: string;
  value: unknown;
}

/** The claims in their groups (of an unknown type: one group); unknown ones (and the photo) come last, in 'other'. */
export function groupClaims(
  type: CredentialTypeKey | null,
  claims: readonly Claim[],
): { id: ClaimGroupId; claims: Claim[] }[] {
  const groups = Object.entries(type ? CLAIM_GROUPS[type] : {}).map(([id, names]) => ({
    id: id as ClaimGroupId,
    claims: names.flatMap((name: string) => claims.filter((claim) => claim.name === name)),
  }));
  const placed = new Set(groups.flatMap((group) => group.claims));
  const other = claims.filter((claim) => !placed.has(claim));
  return [...groups, { id: 'other' as const, claims: other }].filter((g) => g.claims.length > 0);
}

const OPTIONS: Record<string, Record<string, string>> = en.claims.options;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const ADDRESS_PARTS = ['line1', 'line2', 'city', 'district', 'postal_code'] as const;

/** The translated word of a fixed option ("permanent"), or the text itself. */
export function optionText(t: TFunction, name: string, value: string): string {
  const known = Object.hasOwn(OPTIONS, name) && Object.hasOwn(OPTIONS[name]!, value);
  return known ? t(`claims.options.${name}.${value}` as 'claims.yes') : displayText(value);
}

/** A claim value as text: options, dates, yes / no, addresses on one line. */
export function claimText(t: TFunction, { name, value }: Claim, language: string): string {
  if (typeof value === 'boolean') return value ? t('claims.yes') : t('claims.no');
  if (name === 'portrait') return t('claims.photo');
  if (typeof value === 'object' && value !== null) {
    const address = value as Record<string, unknown>;
    return ADDRESS_PARTS.flatMap((part) => {
      const text = address[part];
      if (typeof text !== 'string' || text === '') return [];
      return [part === 'district' ? optionText(t, 'district', text) : displayText(text)];
    }).join(', ');
  }
  const text = String(value);
  return DATE_ONLY.test(text) ? formatDate(text, language) : optionText(t, name, text);
}

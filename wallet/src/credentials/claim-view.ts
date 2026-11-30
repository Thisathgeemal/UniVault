/**
 * A stored credential as the detail screen shows it: what every verifier sees, what the holder chooses
 * to share, and the technical details. Pure: everything comes from the decoded SD-JWT, so the first two
 * sections are exactly what a verifier can get. Untrusted text passes displayText().
 */
import type { DecodedSdJwt } from '@univault/crypto-core';
import type { TFunction } from 'i18next';
import { i18n, type Language } from '../i18n';
import { formatDate } from '../lib/format';
import { displayText } from '../offers/parse-offer';
import { claimLabel, type StoredClaimLabel } from './claim-labels';
import { groupClaims, optionText, type ClaimGroupId } from './claims';
import { issuerHostOf } from './sections';
import { CREDENTIAL_TYPES } from './types';

/** The decoded credential and what the vault knows about it. */
export interface ClaimViewInput extends Pick<DecodedSdJwt, 'header' | 'payload' | 'disclosures'> {
  holderKid: string;
  receivedAt: string;
}

export interface ClaimLine {
  text: string;
  /** Nested objects: how deep (0 = not). */
  indent: number;
}

export interface ClaimField {
  name: string;
  label: string;
  lines: ClaimLine[];
  /** The lines while hidden; only for a value with an ID number in it. */
  masked?: ClaimLine[];
  /** An extra line under the value ("Calculated by the issuer"). */
  note?: string;
  /** A picture inside the credential (a data URI). */
  photo?: string;
  /** The full text, where `lines` shortens it and it may be copied. */
  copy?: string;
}

export interface ClaimGroup {
  id: ClaimGroupId;
  title: string;
  fields: ClaimField[];
}

export interface ClaimView {
  always: ClaimField[];
  choose: ClaimGroup[];
  technical: ClaimField[];
  /** For "Photo of …"; null if the credential has no name. */
  holderName: string | null;
}

const ID_NUMBERS = new Set([
  'nic',
  'nic_number',
  'id_document_number',
  'passport_number',
  'driving_licence_number',
  'driving_license_number',
]);
const DERIVED = new Set(['age_over_18']);
/** Shown in their own rows; every other visible claim is listed by name. */
const ENVELOPE = new Set([
  ...['iss', 'issuer_name', 'vct', 'iat', 'nbf', 'exp', 'jti', 'cnf', 'status'],
  ...['schema_version', '_sd', '_sd_alg'],
]);
const ADDRESS_LINES = ['line1', 'line2', 'city', 'district', 'postal_code', 'country'];
const DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}.*)?$/;
/** Only pictures inside the credential: anything else would make the phone fetch an address. */
const PHOTO = /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/]+=*$/;
const MAX_TEXT = 500;
const MAX_DEPTH = 6;
const MASK = '••••••';
const NONE = '–';

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const textOf = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? displayText(value) : null;

/** The last four characters (none of a number that short). */
export const maskNumber = (text: string): string =>
  text.length > 4 ? MASK + text.slice(-4) : MASK;

/** "3b9f0f6e…0001" */
export const shorten = (id: string): string =>
  id.length > 16 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;

interface Context {
  t: TFunction;
  locale: Language;
  labels: readonly StoredClaimLabel[];
  mask: boolean;
}

function scalar({ t, locale, mask }: Context, name: string, value: unknown): string {
  if (typeof value === 'boolean') return t(value ? 'claims.yes' : 'claims.no');
  if (value === null || value === undefined || value === '') return NONE;
  const full = displayText(String(value));
  if (ID_NUMBERS.has(name)) return mask ? maskNumber(full) : full;
  if (DATE.test(full)) return formatDate(full, locale);
  if ((name === 'country' || name === 'nationality') && full === 'LK') return t('claims.sriLanka');
  return optionText(t, name, full.length > MAX_TEXT ? `${full.slice(0, MAX_TEXT)}…` : full);
}

const isAddress = (value: Record<string, unknown>) =>
  typeof value.line1 === 'string' && typeof value.city === 'string';

function linesOf(context: Context, name: string, value: unknown, indent = 0): ClaimLine[] {
  if (typeof value !== 'object' || value === null) {
    return [{ text: scalar(context, name, value), indent }];
  }
  if (indent >= MAX_DEPTH) return [{ text: '…', indent }];
  const members: [string | null, unknown][] = Array.isArray(value)
    ? value.map((item: unknown) => [null, item])
    : Object.entries(value);
  if (members.length === 0) return [{ text: NONE, indent }];

  const lines: ClaimLine[] = [];
  let rest = members;
  if (isObject(value) && isAddress(value)) {
    for (const part of ADDRESS_LINES) {
      if (textOf(value[part])) lines.push({ text: scalar(context, part, value[part]), indent });
    }
    rest = members.filter(([key]) => !ADDRESS_LINES.includes(key!));
  }
  for (const [key, member] of rest) {
    const nested = typeof member === 'object' && member !== null;
    if (key === null) {
      lines.push(...linesOf(context, name, member, nested ? indent + 1 : indent));
    } else if (nested) {
      lines.push({ text: labelIn(context, key), indent: indent + 1 });
      lines.push(...linesOf(context, key, member, indent + 2));
    } else {
      const text = `${labelIn(context, key)}: ${scalar(context, key, member)}`;
      lines.push({ text, indent: indent + 1 });
    }
  }
  return lines;
}

const labelIn = ({ t, labels, locale }: Context, name: string): string =>
  claimLabel(t, labels, name, locale);

function fieldOf(context: Context, name: string, value: unknown): ClaimField {
  const base = { name, label: labelIn(context, name) };
  if (typeof value === 'string' && PHOTO.test(value)) return { ...base, lines: [], photo: value };
  if (name === 'portrait') {
    return { ...base, lines: [{ text: context.t('detail.photoUnavailable'), indent: 0 }] };
  }
  const lines = linesOf({ ...context, mask: false }, name, value);
  const masked = linesOf({ ...context, mask: true }, name, value);
  return {
    ...base,
    lines,
    ...(JSON.stringify(masked) !== JSON.stringify(lines) ? { masked } : {}),
    ...(DERIVED.has(name) ? { note: context.t('detail.calculated') } : {}),
  };
}

/** Seconds since 1970, as JWTs have them → ISO; null for anything else. */
const instantOf = (value: unknown): string | null =>
  typeof value === 'number' && value > 0 && value < 1e11
    ? new Date(value * 1000).toISOString()
    : null;

export function buildClaimView(
  decoded: ClaimViewInput,
  labels: readonly StoredClaimLabel[],
  locale: Language,
  now: number,
): ClaimView {
  const t = i18n.getFixedT(locale) as TFunction;
  const { header, payload, disclosures, holderKid, receivedAt } = decoded;
  const context: Context = { t, locale, labels, mask: false };
  /** A row, or none if the credential does not have it. */
  const row = (
    name: string,
    label: string,
    text: string | null,
    more: Partial<ClaimField> = {},
  ): ClaimField[] =>
    text === null ? [] : [{ name, label, lines: [{ text, indent: 0 }], ...more }];
  const dateRow = (name: string, label: string, instant: string | null) =>
    row(name, label, instant && formatDate(instant, locale));

  const iss = textOf(payload.iss);
  const vct = textOf(payload.vct);
  const jti = textOf(payload.jti);
  const expiresAt = instantOf(payload.exp);
  const expired = expiresAt !== null && now >= Date.parse(expiresAt);
  const type = CREDENTIAL_TYPES.find((known) => vct?.startsWith(`urn:univault:vct:${known}:`));
  const claims = disclosures.map(({ name, value }) => ({ name, value }));
  const status = isObject(payload.status) ? textOf(payload.status.status_uri) : null;

  return {
    always: [
      ...row(
        'issuer',
        t('detail.issuer'),
        textOf(payload.issuer_name) ?? (iss && issuerHostOf(iss)),
      ),
      ...row('type', t('detail.type'), type ? t(`credentialTypes.${type}`) : vct),
      ...dateRow('iat', t('detail.issuedOn'), instantOf(payload.iat)),
      ...dateRow('exp', t(expired ? 'detail.expiredOn' : 'detail.expiresOn'), expiresAt),
      ...row('jti', t('detail.credentialId'), jti && shorten(jti), jti ? { copy: jti } : {}),
      ...Object.entries(payload)
        .filter(([name]) => !ENVELOPE.has(name))
        .map(([name, value]) => fieldOf(context, name, value)),
    ],
    choose: groupClaims(type ?? null, claims).map((group) => ({
      id: group.id,
      title: t(`claims.groups.${group.id}`),
      fields: group.claims.map(({ name, value }) => fieldOf(context, name, value)),
    })),
    technical: [
      ...row('typ', t('detail.format'), textOf(header.typ)),
      ...row('vct', t('detail.vct'), vct),
      ...row('alg', t('detail.algorithm'), textOf(header.alg)),
      ...row('kid', t('detail.issuerKey'), textOf(header.kid)),
      ...row('holderKid', t('detail.walletKey'), shorten(holderKid)),
      ...row('iss', t('detail.issuerId'), iss),
      ...dateRow('receivedAt', t('detail.receivedOn'), receivedAt),
      ...row('schema_version', t('detail.schemaVersion'), textOf(payload.schema_version)),
      ...row('status', t('detail.statusAddress'), status),
    ],
    holderName: textOf(claims.find(({ name }) => name === 'full_name')?.value),
  };
}

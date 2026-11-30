/**
 * The Credentials tab's list, built only from the vault's index summaries (vault.list()): no credential
 * is decrypted for it.
 */
import { displayText } from '../offers/parse-offer';
import type { VaultSummary } from '../vault/record';
import type { VaultListItem } from '../vault/vault';
import { displayStatus, type WalletStatus } from './status';

export interface CredentialItem {
  id: string;
  summary: VaultSummary;
  status: WalletStatus;
}

export interface CredentialSection {
  issuerId: string;
  /** The name in the most recently received credential. */
  issuerName: string;
  /** The web address's host (the whole identifier if it is no web address). */
  issuerHost: string;
  items: CredentialItem[];
}

export type NeedsAttentionItem = Exclude<VaultListItem, { state: 'readable' }>;

export interface CredentialSections {
  needsAttention: NeedsAttentionItem[];
  sections: CredentialSection[];
  /** Of the sections only: what needs attention is not counted (its organisation may be unknown). */
  totals: { credentials: number; organisations: number };
}

/** Usable first; "not checked" may well be valid, so it comes right after valid. */
const STATUS_ORDER: readonly WalletStatus[] = [
  'valid',
  'checking',
  'notChecked',
  'expired',
  'revoked',
  'replaced',
];
const rank = (status: WalletStatus) => STATUS_ORDER.indexOf(status);

/** Host of an issuer identifier (the receive flow accepts only http(s) ones without user info). */
export function issuerHostOf(issuerId: string): string {
  return /^https?:\/\/([^/?#@\\\s]+)(?:[/?#]|$)/i.exec(issuerId)?.[1] ?? displayText(issuerId);
}

const newestFirst = (a: CredentialItem, b: CredentialItem) =>
  Date.parse(b.summary.receivedAt) - Date.parse(a.summary.receivedAt);

function sectionOf(issuerId: string, items: CredentialItem[]): CredentialSection {
  const [newest] = [...items].sort(newestFirst);
  return {
    issuerId,
    issuerName: newest!.summary.issuerName,
    issuerHost: issuerHostOf(issuerId),
    items: [...items].sort((a, b) => rank(a.status) - rank(b.status) || newestFirst(a, b)),
  };
}

/** `language`: whose alphabet sorts the organisation names. */
export function buildCredentialSections(
  summaries: readonly VaultListItem[],
  now: number,
  language = 'en',
): CredentialSections {
  const needsAttention: NeedsAttentionItem[] = [];
  const groups = new Map<string, CredentialItem[]>();
  for (const entry of summaries) {
    if (entry.state !== 'readable') {
      needsAttention.push(entry);
      continue;
    }
    const { id, summary } = entry;
    const group = groups.get(summary.issuerId) ?? [];
    group.push({ id, summary, status: displayStatus(summary, now) });
    groups.set(summary.issuerId, group);
  }
  const compare = (a: string, b: string) => a.localeCompare(b, language, { sensitivity: 'base' });
  const sections = [...groups]
    .map(([issuerId, items]) => sectionOf(issuerId, items))
    .sort(
      (a, b) =>
        compare(a.issuerName, b.issuerName) ||
        compare(a.issuerHost, b.issuerHost) ||
        compare(a.issuerId, b.issuerId), // one server may host several organisations
    );
  return {
    needsAttention,
    sections,
    totals: {
      credentials: summaries.length - needsAttention.length,
      organisations: sections.length,
    },
  };
}

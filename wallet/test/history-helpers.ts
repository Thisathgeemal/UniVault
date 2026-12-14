/**
 * Synthetic verification history entries (Decision 090) for the tests. Names only; the verifier names are invented.
 */
import type { HistoryEntry, NewHistoryEntry } from '../src/history/entry';

export const VERIFIER = {
  displayName: 'Zyx Verifier',
  displayNameSi: 'සයික්ස් සත්‍යාපකයා',
  legalName: 'Zyx Verifier (Private) Limited',
  domain: 'zyx-verifier.example',
  verifiedStatus: 'verified',
} as const satisfies NewHistoryEntry['verifier'];

const BASE: NewHistoryEntry = {
  kind: 'shared',
  outcome: 'accepted',
  notSentReason: null,
  verifier: VERIFIER,
  template: { id: 'employment-verification', version: 1 },
  credentials: [{ type: 'EmploymentCredential', issuerName: 'Zyx Works', vaultId: null }],
  sharedClaimNames: ['full_name', 'employee_id'],
  withheldOptionalClaimNames: ['designation'],
  sessionReference: null,
};

/** A new entry as a caller gives it to vault.recordActivity(). */
export const newEntry = (overrides: Partial<NewHistoryEntry> = {}): NewHistoryEntry => ({
  ...BASE,
  verifier: { ...BASE.verifier },
  credentials: BASE.credentials.map((credential) => ({ ...credential })),
  sharedClaimNames: [...BASE.sharedClaimNames],
  withheldOptionalClaimNames: [...BASE.withheldOptionalClaimNames],
  ...overrides,
});

export const DECLINED = newEntry({
  kind: 'declined',
  outcome: null,
  sharedClaimNames: [],
  withheldOptionalClaimNames: [],
});

export const notSent = (reason: NonNullable<NewHistoryEntry['notSentReason']>) =>
  newEntry({
    kind: 'not_sent',
    outcome: null,
    notSentReason: reason,
    sharedClaimNames: [],
    withheldOptionalClaimNames: [],
  });

/** A stored version 2 entry (for the pure functions). */
export const storedEntry = (
  overrides: Partial<HistoryEntry> = {},
  base: NewHistoryEntry = BASE,
): HistoryEntry => ({
  ...base,
  v: 2,
  id: 'b'.repeat(32),
  createdAt: '2026-12-10T05:00:00.000Z',
  migratedFrom: null,
  ...overrides,
});

/** A version 1 entry as the index held it from 2 to 14 Dec 2026. */
export const V1_SHARE = {
  id: 'a'.repeat(32),
  verifierName: 'Zyx Verifier',
  verifierNameSi: null,
  at: '2026-12-03T05:00:00.000Z',
  credentialTypes: ['EmploymentCredential'],
  claimNames: ['full_name'],
  result: 'shared',
} as const;

/**
 * The verification history entry, version 2 (Decision 090, src/history/entry.ts) and its presentation
 * (src/history/presentation.ts): the allow-list, the deny-list (values, JWT- and nonce-like text, keys, NIC, e-mail,
 * phone), the migration of version 1 entries, retention, the index (record.ts), badges, days, search and filters.
 */
import {
  checkNewEntry,
  deniedPattern,
  entryOf,
  isClaimName,
  isHistoryEntry,
  isKept,
  isRetention,
  isSafeText,
  isV1Entry,
  migrateV1,
  retentionCutoff,
  type HistoryEntry,
} from '../src/history/entry';
import {
  badgeOf,
  BADGE_PRESENTATION,
  BADGES,
  dayKey,
  filterEntries,
  groupByDay,
  isFiltered,
  NO_FILTERS,
  typesIn,
  verifierName,
} from '../src/history/presentation';
import { VaultRecordUnreadable } from '../src/vault/errors';
import { parseIndex, serializeIndex } from '../src/vault/record';
import { DECLINED, newEntry, notSent, storedEntry, V1_SHARE, VERIFIER } from './history-helpers';

describe('the deny-list (texts that must never be kept)', () => {
  it.each<[string, string, string]>([
    ['a JWT', 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJl', 'jwt'],
    ['a JWT header alone', 'header eyJhbGciOiJSUzI1NiJ9.', 'jwt'],
    ['a dotted token', 'abcdefgh12.ijklmnop34.qrstuvwx56', 'jwt'],
    ['a nonce', 'Nonce-fixture-0123456789-0123456789', 'token'],
    ['a hex value', 'value 3f9a1c0e7b2d4f6a8c0e', 'token'],
    ['a base64url salt', 'salt: dGhpcyBpcyBhIHNhbHQx9w', 'token'],
    ['a PEM key', '-----BEGIN PRIVATE KEY-----', 'key'],
    ['a JWK', '{"kty":"EC"}', 'key'],
    ['a private JWK member', '"d": "abc"', 'key'],
    ['an e-mail address', 'Contact zyx.person@example.lk now', 'email'],
    ['an old NIC', 'Zyx 912345678V', 'nic'],
    ['an old NIC with x', '912345678x', 'nic'],
    ['a new NIC', '199112345678', 'phone'],
    ['a phone number', '+94 77 123 4567', 'phone'],
    ['a phone number with dashes', '077-123-4567', 'phone'],
    ['a phone number in brackets', '(011) 2345678', 'phone'],
  ])('%s is refused (%s)', (_label, text, kind) => {
    expect(deniedPattern(text)).toBe(kind);
    expect(isSafeText(text)).toBe(false);
  });

  it.each([
    'Lanka Talent Bridge (Demo)',
    'ලංකා ටැලන්ට් බ්‍රිජ්',
    'Bank A PLC',
    'Zyx Verifier (Private) Limited',
    'Est. 2026, branch 12',
    'verylongorganisationname',
  ])('an organisation name is kept: %s', (text) => {
    expect(deniedPattern(text)).toBeNull();
    expect(isSafeText(text)).toBe(true);
  });

  it('a website host may have many digits (an address), never a token or an e-mail', () => {
    expect(isSafeText('192.168.1.20:4000', { digits: false })).toBe(true);
    expect(isSafeText('1921681020:4000', { digits: false })).toBe(true);
    expect(isSafeText('1921681020:4000')).toBe(false);
    expect(isSafeText('a1b2c3d4e5f6g7h8i9.example', { digits: false })).toBe(false);
  });

  it('empty, blank, too long or not a text: refused', () => {
    expect(isSafeText('')).toBe(false);
    expect(isSafeText('   ')).toBe(false);
    expect(isSafeText('x'.repeat(201))).toBe(false);
    expect(isSafeText(42)).toBe(false);
    expect(isSafeText(null)).toBe(false);
  });

  it('claim NAMES only: snake case, no part token-like, never a value', () => {
    for (const name of ['full_name', 'age_over_18', 'nic_number', 'employeeId', 'address_line_1'])
      expect(isClaimName(name)).toBe(true);
    for (const value of [
      'Zyx Person',
      'zyx@example.lk',
      '912345678V',
      '_name',
      'name_',
      'a'.repeat(65),
      'claim_a1b2c3d4e5f6g7h8i9',
      3,
    ])
      expect(isClaimName(value)).toBe(false);
  });
});

describe('the allow-list (checkNewEntry: what the vault accepts)', () => {
  it('a shared, a declined and a not-sent entry are accepted', () => {
    expect(checkNewEntry(newEntry())).toBeNull();
    expect(checkNewEntry(DECLINED)).toBeNull();
    expect(checkNewEntry(notSent('network'))).toBeNull();
    expect(checkNewEntry(newEntry({ createdAt: '2026-12-01T00:00:00.000Z' }))).toBeNull();
    expect(checkNewEntry(newEntry({ outcome: null }))).toBeNull(); // sent, unconfirmed
    expect(checkNewEntry(newEntry({ template: null, sessionReference: '1c26a0f3' }))).toBeNull();
  });

  it.each<[string, unknown]>([
    ['an extra member', { ...newEntry(), claims: { full_name: 'Zyx' } }],
    ['a value next to the names', { ...newEntry(), values: ['Zyx'] }],
    [
      'an extra member of the verifier',
      newEntry({ verifier: { ...VERIFIER, nonce: 'x' } as never }),
    ],
    [
      'an extra member of a credential',
      newEntry({
        credentials: [
          { type: 'KYCCredential', issuerName: null, vaultId: null, sdJwt: 'x' },
        ] as never,
      }),
    ],
    [
      'an extra member of the template',
      newEntry({ template: { id: 'kyc-verification', version: 1, text: 'x' } as never }),
    ],
    ['an id given by the caller', { ...newEntry(), id: 'c'.repeat(32) }],
    ['a version given by the caller', { ...newEntry(), v: 2 }],
  ])('%s: refused as a field', (_label, entry) => {
    expect(checkNewEntry(entry)).toBe('field');
  });

  it.each<[string, unknown]>([
    ['not an object', 'shared'],
    ['an unknown kind', newEntry({ kind: 'maybe' as never })],
    ['an unknown outcome', newEntry({ outcome: 'great' as never })],
    ['an unknown reason', notSent('lost' as never)],
    [
      'a not-sent entry without a reason',
      newEntry({ kind: 'not_sent', outcome: null, notSentReason: null, sharedClaimNames: [] }),
    ],
    [
      'a declined entry with an outcome',
      newEntry({ kind: 'declined', outcome: 'accepted', sharedClaimNames: [] }),
    ],
    [
      'a declined entry with a reason',
      newEntry({ kind: 'declined', outcome: null, notSentReason: 'network', sharedClaimNames: [] }),
    ],
    ['a declined entry that shared', newEntry({ kind: 'declined', outcome: null })],
    ['a shared entry with a reason', newEntry({ notSentReason: 'network' })],
    [
      'a not-sent entry with an outcome',
      newEntry({
        kind: 'not_sent',
        outcome: 'accepted',
        notSentReason: 'network',
        sharedClaimNames: [],
      }),
    ],
    [
      'a not-sent entry that shared',
      newEntry({ kind: 'not_sent', outcome: null, notSentReason: 'network' }),
    ],
    ['a claim value', newEntry({ sharedClaimNames: ['Zyx Request Person'] })],
    ['a NIC as a claim name', newEntry({ sharedClaimNames: ['912345678V'] })],
    ['a withheld value', newEntry({ withheldOptionalClaimNames: ['zyx@example.lk'] })],
    ['a name twice', newEntry({ sharedClaimNames: ['full_name', 'full_name'] })],
    [
      'too many names',
      newEntry({ sharedClaimNames: Array.from({ length: 51 }, (_, i) => `claim_${i}`) }),
    ],
    [
      'a JWT as the verifier name',
      newEntry({ verifier: { ...VERIFIER, displayName: 'eyJhbGciOiJFUzI1NiJ9.eyJ4IjoxfQ.c2ln' } }),
    ],
    [
      'a nonce as the legal name',
      newEntry({ verifier: { ...VERIFIER, legalName: 'Nonce-fixture-0123456789-0123456789' } }),
    ],
    [
      'an e-mail as the Sinhala name',
      newEntry({ verifier: { ...VERIFIER, displayNameSi: 'zyx@example.lk' } }),
    ],
    [
      'a phone number as the issuer',
      newEntry({
        credentials: [{ type: 'KYCCredential', issuerName: '+94 77 123 4567', vaultId: null }],
      }),
    ],
    [
      'a path as the domain',
      newEntry({ verifier: { ...VERIFIER, domain: 'zyx.example/path?x=1' } }),
    ],
    [
      'an unknown verified status',
      newEntry({ verifier: { ...VERIFIER, verifiedStatus: 'trusted' as never } }),
    ],
    ['no credential', newEntry({ credentials: [] })],
    [
      'eleven credentials',
      newEntry({
        credentials: Array.from({ length: 11 }, () => ({
          type: 'KYCCredential' as const,
          issuerName: null,
          vaultId: null,
        })),
      }),
    ],
    [
      'an unknown credential type',
      newEntry({ credentials: [{ type: 'Passport' as never, issuerName: null, vaultId: null }] }),
    ],
    [
      'a vault id that is not one',
      newEntry({ credentials: [{ type: 'KYCCredential', issuerName: null, vaultId: 'gone' }] }),
    ],
    [
      'a template id that is a nonce',
      newEntry({ template: { id: 'a3f9c2e1b7d4a3f9c2e1b7d4', version: 1 } }),
    ],
    ['a template id of another form', newEntry({ template: { id: 'Employment', version: 1 } })],
    ['a template version of 0', newEntry({ template: { id: 'kyc-verification', version: 0 } })],
    [
      'a template version that is no integer',
      newEntry({ template: { id: 'kyc-verification', version: 1.5 } }),
    ],
    [
      'a template version too high',
      newEntry({ template: { id: 'kyc-verification', version: 10_001 } }),
    ],
    ['a session reference that is no reference', newEntry({ sessionReference: 'NONCE-1234' })],
    ['a time that is no time', newEntry({ createdAt: 'soon' })],
  ])('%s: refused as a value', (_label, entry) => {
    expect(checkNewEntry(entry)).toBe('value');
  });
});

describe('stored entries (isHistoryEntry, entryOf)', () => {
  it('a stored entry is read; one with an unknown member, a wrong id or version is not', () => {
    const entry = storedEntry();
    expect(isHistoryEntry(entry)).toBe(true);
    expect(isHistoryEntry({ ...entry, migratedFrom: 1 })).toBe(true);
    expect(isHistoryEntry({ ...entry, extra: 1 })).toBe(false);
    expect(isHistoryEntry({ ...entry, v: 1 })).toBe(false);
    expect(isHistoryEntry({ ...entry, id: 'x' })).toBe(false);
    expect(isHistoryEntry({ ...entry, id: 3 })).toBe(false);
    expect(isHistoryEntry({ ...entry, migratedFrom: 2 })).toBe(false);
    expect(isHistoryEntry([entry])).toBe(false);
  });

  it('entryOf() copies the known members only', () => {
    const entry = storedEntry({ template: null });
    const copy = entryOf({ ...entry, extra: 'x' } as HistoryEntry);
    expect(copy).toEqual(entry);
    expect(copy.verifier).not.toBe(entry.verifier);
    expect(entryOf(storedEntry()).template).toEqual({ id: 'employment-verification', version: 1 });
  });
});

describe('migration of version 1 entries', () => {
  it.each<[string, Partial<HistoryEntry>]>([
    ['accepted', { kind: 'shared', outcome: 'accepted' }],
    ['rejected', { kind: 'shared', outcome: 'not_accepted' }],
    ['shared', { kind: 'shared', outcome: 'delivered_unknown' }],
    ['unknown', { kind: 'shared', outcome: null }],
    ['failed', { kind: 'not_sent', outcome: null, notSentReason: null, sharedClaimNames: [] }],
  ])('a v1 %s entry: what it had is kept, the rest is "not recorded"', (result, expected) => {
    const migrated = migrateV1({ ...V1_SHARE, result } as never);
    expect(migrated).toMatchObject({
      v: 2,
      id: V1_SHARE.id,
      createdAt: V1_SHARE.at,
      verifier: {
        displayName: 'Zyx Verifier',
        displayNameSi: null,
        legalName: null,
        domain: null,
        verifiedStatus: 'unknown',
      },
      template: null,
      credentials: [{ type: 'EmploymentCredential', issuerName: null, vaultId: null }],
      withheldOptionalClaimNames: [],
      sessionReference: null,
      migratedFrom: 1,
      ...expected,
    });
    expect(isHistoryEntry(migrated)).toBe(true);
  });

  it('a v1 id that is not 32 hex gets a stable one; a name the deny-list refuses is not shown as-is', () => {
    const migrated = migrateV1({
      ...V1_SHARE,
      id: 'short',
      verifierName: 'zyx@example.lk',
      verifierNameSi: 'ලංකා',
      claimNames: ['full_name', 'full_name', 'claim_a1b2c3d4e5f6g7h8i9'],
    } as never);
    expect(migrated.id).toMatch(/^[0-9a-f]{32}$/);
    expect(migrateV1({ ...V1_SHARE, id: 'short' } as never).id).toBe(migrated.id);
    expect(migrated.verifier.displayName).toBe('—');
    expect(migrated.verifier.displayNameSi).toBe('ලංකා');
    expect(migrated.sharedClaimNames).toEqual(['full_name']);
    expect(isHistoryEntry(migrated)).toBe(true);
  });

  it.each<[string, unknown]>([
    ['not an object', 'x'],
    ['no id', { ...V1_SHARE, id: '' }],
    ['no name', { ...V1_SHARE, verifierName: '' }],
    ['a Sinhala name that is no text', { ...V1_SHARE, verifierNameSi: 3 }],
    ['an empty Sinhala name', { ...V1_SHARE, verifierNameSi: '' }],
    ['no time', { ...V1_SHARE, at: 'soon' }],
    ['no credential type', { ...V1_SHARE, credentialTypes: [] }],
    ['an unknown credential type', { ...V1_SHARE, credentialTypes: ['Passport'] }],
    ['a value instead of a claim name', { ...V1_SHARE, claimNames: ['Zyx Person'] }],
    ['too many names', { ...V1_SHARE, claimNames: Array.from({ length: 51 }, () => 'x') }],
    ['an unknown result', { ...V1_SHARE, result: 'maybe' }],
  ])('a damaged v1 entry (%s) is not one', (_label, value) => {
    expect(isV1Entry(value)).toBe(false);
  });
});

describe('the index (record.ts): activity, migration, retention', () => {
  const index = (members: Record<string, unknown> = {}) =>
    JSON.stringify({ v: 1, indexVersion: 1, entries: [], ...members });

  it('an index from before the history has none and keeps 12 months', () => {
    expect(parseIndex(index())).toMatchObject({ activity: [], retention: '12m' });
    expect(serializeIndex(1, [])).not.toMatch(/activity|retention|shares/);
  });

  it('round trip: activity and a retention other than the default are written; the default is not', () => {
    const entry = storedEntry();
    const text = serializeIndex(1, [], { activity: [entry], retention: '3m' });
    expect(parseIndex(text)).toMatchObject({ activity: [entry], retention: '3m' });
    expect(serializeIndex(1, [], { activity: [entry] })).not.toContain('retention');
  });

  it('version 1 shares are migrated (before the v2 entries) and written back as activity only', () => {
    const v2 = storedEntry();
    const parsed = parseIndex(index({ shares: [V1_SHARE], activity: [v2] }));
    expect(parsed.activity.map((e) => [e.id, e.migratedFrom])).toEqual([
      [V1_SHARE.id, 1],
      [v2.id, null],
    ]);
    const written = serializeIndex(2, [], { activity: parsed.activity });
    expect(written).not.toContain('"shares"');
    expect(parseIndex(written).activity).toEqual(parsed.activity);
  });

  it.each<[string, Record<string, unknown>]>([
    ['shares not a list', { shares: {} }],
    ['a damaged v1 share', { shares: [{ ...V1_SHARE, result: 'maybe' }] }],
    ['activity not a list', { activity: 'x' }],
    ['a v2 entry with a value', { activity: [{ ...storedEntry(), values: ['Zyx'] }] }],
    [
      'a v2 entry with a nonce as a name',
      { activity: [storedEntry({ sharedClaimNames: ['Nonce_0123456789abcdefABCD'] })] },
    ],
    ['an unknown retention', { retention: '5y' }],
  ])('damaged (%s): unreadable, never half understood', (_label, members) => {
    expect(() => parseIndex(index(members))).toThrow(VaultRecordUnreadable);
  });
});

describe('retention', () => {
  const NOW = Date.parse('2026-12-14T10:00:00.000Z');
  it('3, 6 and 12 calendar months; forever keeps everything', () => {
    expect(new Date(retentionCutoff('3m', NOW)!).toISOString()).toBe('2026-09-14T10:00:00.000Z');
    expect(new Date(retentionCutoff('6m', NOW)!).toISOString()).toBe('2026-06-14T10:00:00.000Z');
    expect(new Date(retentionCutoff('12m', NOW)!).toISOString()).toBe('2025-12-14T10:00:00.000Z');
    expect(retentionCutoff('forever', NOW)).toBeNull();
    expect(isKept('2025-12-14T09:59:59.999Z', retentionCutoff('12m', NOW))).toBe(false);
    expect(isKept('2025-12-14T10:00:00.000Z', retentionCutoff('12m', NOW))).toBe(true);
    expect(isKept('2000-01-01T00:00:00.000Z', null)).toBe(true);
    expect(isRetention('6m')).toBe(true);
    expect(isRetention('1m')).toBe(false);
  });
});

describe('presentation: badges, days, search and filters', () => {
  it('every kind and outcome has its badge, each with its own word key, icon and a status colour set', () => {
    expect(badgeOf(storedEntry())).toBe('accepted');
    expect(badgeOf(storedEntry({ outcome: 'not_accepted' }))).toBe('not_accepted');
    expect(badgeOf(storedEntry({ outcome: 'delivered_unknown' }))).toBe('delivered');
    expect(badgeOf(storedEntry({ outcome: null }))).toBe('unconfirmed');
    expect(badgeOf(storedEntry({ kind: 'declined', outcome: null }))).toBe('declined');
    expect(badgeOf(storedEntry({ kind: 'not_sent', outcome: null }))).toBe('not_sent');
    expect(new Set(BADGES.map((b) => BADGE_PRESENTATION[b].icon)).size).toBe(BADGES.length);
    for (const badge of BADGES)
      expect(['valid', 'expired', 'revoked', 'pending']).toContain(BADGE_PRESENTATION[badge].set);
  });

  it('the verifier name in Sinhala when there is one', () => {
    expect(verifierName(storedEntry(), 'si')).toBe(VERIFIER.displayNameSi);
    expect(verifierName(storedEntry(), 'en')).toBe(VERIFIER.displayName);
    const noSi = storedEntry({ verifier: { ...VERIFIER, displayNameSi: null } });
    expect(verifierName(noSi, 'si')).toBe(VERIFIER.displayName);
  });

  it('days in Sri Lanka time (+05:30): today, yesterday, then dates; order kept', () => {
    const NOW = Date.parse('2026-12-14T10:00:00.000Z'); // 15:30 in Colombo
    // 19:00 UTC on 13 Dec is 00:30 on 14 Dec in Colombo: today
    expect(dayKey(Date.parse('2026-12-13T19:00:00.000Z'))).toBe('2026-12-14');
    const entries = [
      storedEntry({ id: '1'.repeat(32), createdAt: '2026-12-14T09:00:00.000Z' }),
      storedEntry({ id: '2'.repeat(32), createdAt: '2026-12-13T19:00:00.000Z' }),
      storedEntry({ id: '3'.repeat(32), createdAt: '2026-12-13T10:00:00.000Z' }),
      storedEntry({ id: '4'.repeat(32), createdAt: '2026-12-01T10:00:00.000Z' }),
      storedEntry({ id: '5'.repeat(32), createdAt: '2026-12-01T08:00:00.000Z' }),
    ];
    const groups = groupByDay(entries, NOW);
    expect(groups.map(({ key, label, entries: e }) => [key, label.kind, e.length])).toEqual([
      ['2026-12-14', 'today', 2],
      ['2026-12-13', 'yesterday', 1],
      ['2026-12-01', 'date', 2],
    ]);
    expect(groups[2]!.label).toEqual({ kind: 'date', iso: '2026-12-01T10:00:00.000Z' });
    expect(groupByDay([], NOW)).toEqual([]);
  });

  it('search (local, every name of the verifier, any case) and filters by result and credential type', () => {
    const kyc = storedEntry({
      id: '1'.repeat(32),
      verifier: { ...VERIFIER, displayName: 'Bank A', displayNameSi: null, legalName: null },
      credentials: [{ type: 'KYCCredential', issuerName: null, vaultId: null }],
      kind: 'declined',
      outcome: null,
    });
    const work = storedEntry({ id: '2'.repeat(32) });
    const all = [kyc, work];
    expect(filterEntries(all, NO_FILTERS)).toEqual(all);
    expect(filterEntries(all, { ...NO_FILTERS, search: '  bank ' })).toEqual([kyc]);
    expect(filterEntries(all, { ...NO_FILTERS, search: 'PRIVATE' })).toEqual([work]);
    expect(filterEntries(all, { ...NO_FILTERS, search: 'සයික්ස්' })).toEqual([work]);
    expect(filterEntries(all, { ...NO_FILTERS, search: 'nobody' })).toEqual([]);
    expect(filterEntries(all, { ...NO_FILTERS, result: 'declined' })).toEqual([kyc]);
    expect(filterEntries(all, { ...NO_FILTERS, credential: 'EmploymentCredential' })).toEqual([
      work,
    ]);
    expect(isFiltered(NO_FILTERS)).toBe(false);
    expect(isFiltered({ ...NO_FILTERS, search: ' ' })).toBe(false);
    expect(isFiltered({ ...NO_FILTERS, search: 'x' })).toBe(true);
    expect(isFiltered({ ...NO_FILTERS, result: 'accepted' })).toBe(true);
    expect(isFiltered({ ...NO_FILTERS, credential: 'KYCCredential' })).toBe(true);
    expect(typesIn([work, kyc, work])).toEqual(['EmploymentCredential', 'KYCCredential']);
  });
});

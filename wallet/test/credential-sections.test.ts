/**
 * The Credentials tab's pure functions, at a fixed clock: displayStatus() (cached status and offline
 * expiry), buildCredentialSections() (grouping, sorting, totals) and lastCheckedText() (en and si).
 */
import { lastCheckedText } from '../src/credentials/last-checked';
import { buildCredentialSections, issuerHostOf } from '../src/credentials/sections';
import { displayStatus, USABLE_STATUSES, type BackendStatus } from '../src/credentials/status';
import { i18n } from '../src/i18n';
import type { VaultSummary } from '../src/vault/record';
import type { VaultListItem } from '../src/vault/vault';

const NOW = Date.parse('2026-11-30T10:00:00Z');
const FUTURE = '2027-10-12T00:00:00Z';
const PAST = '2026-10-12T00:00:00Z';
const cached = (value: BackendStatus) => ({ value, checkedAt: '2026-11-30T09:00:00Z' });

describe('displayStatus', () => {
  it.each([
    ['valid, before its date', cached('valid'), FUTURE, 'valid'],
    ['cached valid, but past its date (offline)', cached('valid'), PAST, 'expired'],
    ['cached expired, past its date', cached('expired'), PAST, 'expired'],
    ['cached expired, the phone clock says not yet', cached('expired'), FUTURE, 'expired'],
    ['revoked', cached('revoked'), FUTURE, 'revoked'],
    ['revoked, past its date', cached('revoked'), PAST, 'revoked'],
    ['superseded', cached('superseded'), FUTURE, 'replaced'],
    ['superseded, past its date', cached('superseded'), PAST, 'replaced'],
    ['never checked', null, FUTURE, 'notChecked'],
    ['never checked, past its date', null, PAST, 'expired'],
    // a lost device (Decision 087): only the live channel tells this wallet
    [
      'revoked, device_lost',
      { ...cached('revoked'), reason: 'device_lost' },
      FUTURE,
      'deactivated',
    ],
    [
      'revoked, device_lost, past its date',
      { ...cached('revoked'), reason: 'device_lost' },
      PAST,
      'deactivated',
    ],
  ] as const)('%s', (_name, status, expiresAt, expected) => {
    expect(displayStatus({ status, expiresAt }, NOW)).toBe(expected);
  });

  it('a deactivated credential cannot be shared', () => {
    expect(USABLE_STATUSES).not.toContain('deactivated');
  });

  it.each([
    [-1, 'valid'],
    [0, 'expired'], // inclusive, as in the backend
    [1, 'expired'],
  ] as const)('at expiresAt %+d ms: %s', (offset, expected) => {
    const expiry = Date.parse(FUTURE);
    expect(displayStatus({ status: cached('valid'), expiresAt: FUTURE }, expiry + offset)).toBe(
      expected,
    );
  });
});

let counter = 0;
const readable = (
  overrides: Partial<VaultSummary> = {},
): Extract<VaultListItem, { state: 'readable' }> => {
  const summary: VaultSummary = {
    credentialType: 'EmploymentCredential',
    issuerId: 'https://a.example/issuers/1',
    credentialId: 'c-1',
    issuerName: 'Alpha',
    holderDisplayName: 'Holder',
    expiresAt: FUTURE,
    receivedAt: '2026-11-01T00:00:00Z',
    status: cached('valid'),
    ...overrides,
  };
  return { id: `id-${++counter}`, state: 'readable', summary };
};
const issuer = (issuerId: string, issuerName: string) => ({ issuerId, issuerName });
const names = (items: readonly VaultListItem[], language?: string) =>
  buildCredentialSections(items, NOW, language).sections.map((s) => s.issuerName);

describe('buildCredentialSections', () => {
  it('nothing: no sections', () => {
    expect(buildCredentialSections([], NOW)).toEqual({
      needsAttention: [],
      sections: [],
      totals: { credentials: 0, organisations: 0 },
    });
  });

  it('groups by issuer id, not by name', () => {
    const one = readable(issuer('https://a.example/1', 'Same Name'));
    const two = readable(issuer('https://b.example/1', 'Same Name'));
    const three = readable(issuer('https://a.example/1', 'Same Name'));
    const { sections } = buildCredentialSections([one, two, three], NOW);
    expect(sections.map((s) => [s.issuerHost, s.items.map((i) => i.id)])).toEqual([
      ['a.example', [one.id, three.id]],
      ['b.example', [two.id]],
    ]);
  });

  it('two organisations on one server stay apart, in a fixed order', () => {
    const two = readable(issuer('https://a.example/issuers/2', 'Same Name'));
    const one = readable(issuer('https://a.example/issuers/1', 'Same Name'));
    const ids = (items: VaultListItem[]) =>
      buildCredentialSections(items, NOW).sections.map((s) => s.issuerId);
    expect(ids([two, one])).toEqual(['https://a.example/issuers/1', 'https://a.example/issuers/2']);
    expect(ids([one, two])).toEqual(ids([two, one]));
  });

  it('an organisation that changed its name is shown under the newest one', () => {
    const items = [
      readable({ issuerName: 'New Name', receivedAt: '2026-11-20T00:00:00Z' }),
      readable({ issuerName: 'Old Name', receivedAt: '2026-01-20T00:00:00Z' }),
    ];
    expect(names(items)).toEqual(['New Name']);
    expect(names([...items].reverse())).toEqual(['New Name']);
  });

  it('sorts sections by name as people do (case, accents, Sinhala), ties by host', () => {
    const items = [
      readable(issuer('https://z.example', 'zeta')),
      readable(issuer('https://e.example', 'Émile')),
      readable(issuer('https://f.example', 'Foxtrot')),
      readable(issuer('https://b2.example', 'beta')),
      readable(issuer('https://b1.example', 'Beta')),
      readable(issuer('https://a.example', 'Alpha')),
    ];
    expect(names(items)).toEqual(['Alpha', 'Beta', 'beta', 'Émile', 'Foxtrot', 'zeta']);
    const sinhala = [
      readable(issuer('https://1.example', 'ලංකා බැංකුව')),
      readable(issuer('https://2.example', 'කොළඹ සමාගම')),
    ];
    expect(names(sinhala, 'si')).toEqual(['කොළඹ සමාගම', 'ලංකා බැංකුව']);
  });

  it('in a section: valid, not checked, expired, revoked, replaced', () => {
    const items = [
      readable({ status: cached('superseded') }),
      readable({ status: cached('revoked') }),
      readable({ expiresAt: PAST }),
      readable({ status: null }),
      readable(),
    ];
    const [section] = buildCredentialSections(items, NOW).sections;
    expect(section!.items.map((i) => i.status)).toEqual([
      'valid',
      'notChecked',
      'expired',
      'revoked',
      'replaced',
    ]);
  });

  it('then the newest receivedAt first (as instants, not as text)', () => {
    const old = readable({ receivedAt: '2026-11-01T00:00:00Z' });
    const newest = readable({ receivedAt: '2026-11-10T01:00:00Z' });
    const middle = readable({ receivedAt: '2026-11-10T06:00:00+05:30' }); // 00:30 UTC
    const revoked = readable({ status: cached('revoked'), receivedAt: '2026-11-29T00:00:00Z' });
    const [section] = buildCredentialSections([old, revoked, middle, newest], NOW).sections;
    expect(section!.items.map((i) => i.id)).toEqual([newest.id, middle.id, old.id, revoked.id]);
  });

  it('unreadable and missing entries are apart, in their order, and not counted', () => {
    const { summary } = readable();
    const missing = { id: 'm', state: 'missing', summary } as const;
    const unreadable = { id: 'u', state: 'unreadable' } as const;
    const good = readable();
    const other = readable(issuer('https://b.example', 'Beta'));
    const result = buildCredentialSections([missing, good, unreadable, other], NOW);
    expect(result.needsAttention).toEqual([missing, unreadable]);
    expect(result.sections.flatMap((s) => s.items.map((i) => i.id))).toEqual([good.id, other.id]);
    expect(result.totals).toEqual({ credentials: 2, organisations: 2 });
  });

  it('does not change its input', () => {
    const items = Object.freeze([readable({ status: cached('revoked') }), readable()]);
    const before = JSON.stringify(items);
    buildCredentialSections(items, NOW);
    expect(JSON.stringify(items)).toBe(before);
  });
});

describe('issuerHostOf', () => {
  it.each([
    ['https://issuer.example/api/v1/issuers/a', 'issuer.example'],
    ['http://192.168.1.20:4000/api/v1/issuers/a', '192.168.1.20:4000'],
    ['https://issuer.example', 'issuer.example'],
    ['https://bank.example@evil.example/x', 'https://bank.example@evil.example/x'], // never half of it
    ['did:example:1\u202e23', 'did:example:123'],
  ])('%s', (id, expected) => expect(issuerHostOf(id)).toBe(expected));
});

describe('lastCheckedText', () => {
  const MINUTE = 60_000;
  const HOUR = 60 * MINUTE;
  const DAY = 24 * HOUR;
  const text = (ago: number, language: 'en' | 'si' = 'en') =>
    lastCheckedText(i18n.getFixedT(language), new Date(NOW - ago).toISOString(), NOW, language);

  it.each([
    [0, 'Checked just now'],
    [MINUTE - 1, 'Checked just now'],
    [-10 * MINUTE, 'Checked just now'], // the issuer's clock is ahead of the phone's
    [MINUTE, 'Checked 1 minute ago'],
    [5 * MINUTE, 'Checked 5 minutes ago'],
    [HOUR - 1, 'Checked 59 minutes ago'],
    [HOUR, 'Checked 1 hour ago'],
    [DAY - 1, 'Checked 23 hours ago'],
    [DAY, 'Checked 1 day ago'],
    [2 * DAY, 'Checked 2 days ago'],
    [30 * DAY - 1, 'Checked 29 days ago'],
    [30 * DAY, 'Checked on 31 Oct 2026'],
    [-10 * MINUTE - 1, 'Checked on 30 Nov 2026'], // a time in the future is no "ago"
  ])('%d ms ago: %s', (ago, expected) => expect(text(ago)).toBe(expected));

  it('Sinhala', () => {
    expect(text(5 * MINUTE, 'si')).toBe('මිනිත්තු 5 කට පෙර පරීක්ෂා කළා');
    expect(text(DAY, 'si')).toBe('දින 1 කට පෙර පරීක්ෂා කළා');
    expect(text(0, 'si')).toMatch(/[඀-෿]/);
    expect(text(60 * DAY, 'si')).toMatch(/2026/);
  });

  it('none if it was never checked', () => {
    for (const never of [null, undefined]) {
      expect(lastCheckedText(i18n.getFixedT('en'), never, NOW, 'en')).toBeNull();
    }
  });
});

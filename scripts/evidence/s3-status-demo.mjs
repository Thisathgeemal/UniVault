/**
 * EVIDENCE ONLY: one valid presentation checked by verifyPresentationForSession() against every kind of credential status
 * (Decisions 057, 060, 061; docs/verification/presentation-verification.md §3.4), as a table: the case, the outcome,
 * the reason code and the status evidence that is stored with the result (result, source, checkedAt, age, limit).
 *
 *   npm run evidence:status-demo          (from the repository root)
 *
 * In-process and self-contained (s3-engine-fixtures.mjs): throwaway test keys, synthetic claims, a fixed clock
 * (2026-12-02T08:00:00Z) and injected status lookups: the "unavailable" case throws, "timeout" never answers, "stale"
 * and "future" move checkedAt against the fixed clock. No network, no database, never reads .env or backend/keys.
 * Prints codes, times and ages only, never a token, disclosure or claim value. Screenshot: s3-stat-demo-table
 * (docs/dev-log/evidence/s3-status-freshness-guide.md).
 */
import { findTemplate } from '../../claims-validation/dist/templates.js';
import {
  ASKED,
  context,
  deps,
  NOW,
  present,
  QUERY,
  verifyPresentationForSession,
  vpToken,
  world,
} from './s3-engine-fixtures.mjs';

const { issuer, holder, credential } = await world();
const token = vpToken(await present(credential, ASKED, holder));
const at = (seconds) => new Date(NOW.getTime() + seconds * 1000);
/** A lookup that answers `status` from `source`, checked at `checkedAt`. */
const answering = (status, checkedAt, source = 'live') => ({
  ...deps(issuer),
  lookupStatus: async () => ({ status, source, checkedAt }),
});

const KYC_LIKE = { ...findTemplate(QUERY), maxStatusAgeSeconds: 60 };
const cases = [
  ['1', 'active, fresh (live)', answering('valid', NOW), 'accepted', null],
  ['2', 'revoked', answering('revoked', NOW), 'rejected', 'credential_revoked'],
  [
    '3',
    'superseded (replaced by a reissue)',
    answering('superseded', NOW),
    'rejected',
    'credential_superseded',
  ],
  [
    '4',
    'unknown (no status record)',
    answering('unknown', NOW),
    'rejected',
    'credential_status_unknown',
  ],
  [
    '5',
    'unavailable (lookup error)',
    {
      ...deps(issuer),
      lookupStatus: async () => {
        throw new Error('simulated: status source down');
      },
    },
    'rejected',
    'status_unavailable',
  ],
  [
    '6',
    'unavailable (lookup timeout, 100 ms limit)',
    {
      ...deps(issuer),
      statusLookupTimeoutMs: 100,
      lookupStatus: () => new Promise(() => undefined),
    },
    'rejected',
    'status_unavailable',
  ],
  [
    '7',
    'cached, exactly 300 s old (at the limit)',
    answering('valid', at(-300), 'cached'),
    'accepted',
    null,
  ],
  [
    '8',
    'stale: cached, 301 s old (fake clock)',
    answering('valid', at(-301), 'cached'),
    'rejected',
    'status_stale',
  ],
  [
    '9',
    'future-dated: 61 s ahead (clock problem)',
    answering('valid', at(61), 'signed_list'),
    'rejected',
    'status_unavailable',
  ],
  [
    '10',
    '90 s old under a 60 s template limit',
    answering('valid', at(-90), 'cached'),
    'rejected',
    'status_stale',
    KYC_LIKE,
  ],
];

const rows = [];
for (const [id, label, lookups, expectedOutcome, expectedReason, template] of cases) {
  const result = await verifyPresentationForSession(
    token,
    template ? { ...context(), template } : context(),
    lookups,
  );
  const status = result.status;
  rows.push({
    id,
    label,
    outcome: result.outcome,
    reason: result.firstFailureCode ?? '',
    status: status?.result ?? '',
    source: status?.source ?? '-',
    checkedAt: status?.checkedAt ? status.checkedAt.toISOString() : '-',
    age:
      status?.ageSeconds === null || status?.ageSeconds === undefined
        ? '-'
        : `${status.ageSeconds} s`,
    limit: status ? `${status.maxAgeSeconds} s` : '',
    ok: result.outcome === expectedOutcome && result.firstFailureCode === expectedReason,
  });
}

const columns = [
  ['id', '#'],
  ['label', 'case'],
  ['outcome', 'outcome'],
  ['reason', 'reason code'],
  ['status', 'status'],
  ['source', 'source'],
  ['checkedAt', 'checkedAt (UTC)'],
  ['age', 'age'],
  ['limit', 'limit'],
];
const widths = columns.map(([key, title]) =>
  Math.max(title.length, ...rows.map((r) => r[key].length)),
);
const line = (cells) => cells.map((cell, i) => cell.padEnd(widths[i])).join(' | ');
console.log(
  'verifyPresentationForSession(): one valid presentation, every kind of status (test keys, synthetic data)',
);
console.log(`clock fixed at ${NOW.toISOString()}; platform limit STATUS_MAX_AGE_SECONDS = 300 s`);
console.log('');
console.log(line(columns.map(([, title]) => title)));
console.log(widths.map((w) => '-'.repeat(w)).join('-+-'));
for (const row of rows) console.log(line(columns.map(([key]) => row[key])));
console.log('');
console.log(
  'status, source, checkedAt, age and limit = what is stored with the result (migration 0023)',
);
console.log(
  'only an active, fresh status passes; unknown and unavailable are never treated as valid',
);
const ok = rows.every((r) => r.ok);
console.log(ok ? `result: ${rows.length}/${rows.length} cases as expected` : 'result: UNEXPECTED');
process.exitCode = ok ? 0 : 1;

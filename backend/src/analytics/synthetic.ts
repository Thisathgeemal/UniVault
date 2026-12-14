/**
 * SUPERSEDED (Decision 073, 9 Dec 2026): the single source of synthetic training data is now the Python dataset pipeline
 * (ai-service/pipeline, docs/ai/dataset-v1.md). This generator keeps working for the existing command and tests, but it
 * does not model the schema version 3 signals (credential activity counts, device recognition): they stay null here.
 *
 * SYNTHETIC verification events for the Sprint 4 anomaly service (Decision 062, docs/analytics/verification-events.md
 * §7): realistic normal traffic of `orgs` verifiers over `days` days (working hours in Asia/Colombo, fewer on Saturday
 * and Sunday, a template mix per verifier, the usual failure codes, declines, expiries, re-fetches, result views) with
 * LABELLED anomalies injected (burst_sessions, high_failure_rate, odd_hour_activity, replay_attempts,
 * fetch_limit_abuse, stale_status_spike) until about `anomalyRate` of the rows belong to one.
 *
 * Deterministic: the same options (seed and end date included) give the same rows, byte for byte. Never written to
 * the events table; every row has is_synthetic = true. All identifiers are made up (syn-org-NN, syn-issuer-NN, random
 * session ids and network hints from the seed).
 */
import { EVENT_SCHEMA_VERSION } from '../services/verification-events.js';
import type { SyntheticRow } from './dataset.js';

export const ANOMALY_TYPES = [
  'burst_sessions',
  'high_failure_rate',
  'odd_hour_activity',
  'replay_attempts',
  'fetch_limit_abuse',
  'stale_status_spike',
] as const;
export type AnomalyType = (typeof ANOMALY_TYPES)[number];

export interface SyntheticOptions {
  days: number;
  orgs: number;
  /** Target share of rows that belong to an anomaly (0 to 0.5). */
  anomalyRate: number;
  seed: number;
  /** The end of the period (exclusive). Default 2026-12-05T00:00:00Z: fixed, so a seed always gives the same rows. */
  end?: Date;
}

export interface SyntheticSummary {
  rows: number;
  normalRows: number;
  anomalyRows: number;
  anomalyShare: number;
  sessions: number;
  byType: Record<AnomalyType, { episodes: number; rows: number }>;
  from: string;
  to: string;
}

export const DEFAULT_SYNTHETIC_END = new Date('2026-12-05T00:00:00Z');
const COLOMBO_OFFSET_MS = 5.5 * 3600_000;
const SESSION_TTL_MS = 300_000;
const DAY_MS = 86_400_000;

const TEMPLATES = [
  { id: 'employment-verification', version: 1, vct: 'urn:univault:vct:EmploymentCredential:1' },
  { id: 'kyc-verification', version: 2, vct: 'urn:univault:vct:KYCCredential:1' },
  { id: 'age-verification', version: 1, vct: 'urn:univault:vct:KYCCredential:1' },
] as const;
type Template = (typeof TEMPLATES)[number];

/** Typical rejection codes and their weights (presentation-verification.md §4). */
const REJECTIONS: [string, number][] = [
  ['credential_expired', 30],
  ['credential_revoked', 15],
  ['missing_claim', 14],
  ['issuer_not_accepted', 10],
  ['extra_claim', 7],
  ['invalid_signature', 5],
  ['wrong_nonce', 4],
  ['key_binding_stale', 5],
  ['claim_value_not_accepted', 5],
  ['credential_superseded', 3],
  ['status_stale', 2],
];
const STATUS_OF_CODE: Record<string, string> = {
  credential_revoked: 'revoked',
  credential_superseded: 'superseded',
  status_stale: 'stale',
};

/** mulberry32: a small seeded PRNG (deterministic across platforms). */
function prng(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  const chance = (p: number) => next() < p;
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!;
  const weighted = <T>(items: readonly [T, number][]): T => {
    const total = items.reduce((sum, [, w]) => sum + w, 0);
    let r = next() * total;
    for (const [item, w] of items) {
      r -= w;
      if (r < 0) return item;
    }
    /* v8 ignore next -- rounding only */
    return items.at(-1)![0];
  };
  /** Log-normal milliseconds around a median. */
  const lognormal = (median: number, sigma = 0.6) => {
    const u = Math.max(next(), 1e-12);
    const v = next();
    const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    return Math.round(median * Math.exp(sigma * z));
  };
  const hex = (length: number) =>
    Array.from({ length }, () => Math.floor(next() * 16).toString(16)).join('');
  const uuid = () => {
    const h = hex(32);
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${'89ab'[int(0, 3)]}${h.slice(17, 20)}-${h.slice(20)}`;
  };
  return { next, int, chance, pick, weighted, lognormal, hex, uuid };
}

interface Org {
  id: string;
  /** Sessions on a full working day. */
  dailySessions: number;
  templates: [Template, number][];
  issuers: string[];
}

export function generateSynthetic(options: SyntheticOptions): {
  rows: SyntheticRow[];
  summary: SyntheticSummary;
} {
  if (!Number.isInteger(options.days) || options.days < 1 || options.days > 366)
    throw new RangeError('days must be a whole number from 1 to 366');
  if (!Number.isInteger(options.orgs) || options.orgs < 1 || options.orgs > 100)
    throw new RangeError('orgs must be a whole number from 1 to 100');
  if (!(options.anomalyRate >= 0 && options.anomalyRate <= 0.5))
    throw new RangeError('anomaly-rate must be from 0 to 0.5');
  if (!Number.isInteger(options.seed)) throw new RangeError('seed must be a whole number');
  const rng = prng(options.seed);
  const end = options.end ?? DEFAULT_SYNTHETIC_END;
  const start = new Date(end.getTime() - options.days * DAY_MS);

  const orgs: Org[] = Array.from({ length: options.orgs }, (_, i) => {
    const kind = i % 3;
    return {
      id: `syn-org-${String(i + 1).padStart(2, '0')}`,
      dailySessions: rng.int(8, 40),
      // an employer-checking agency, a bank, a shop selling age-restricted goods
      templates:
        kind === 0
          ? [[TEMPLATES[0], 1]]
          : kind === 1
            ? [
                [TEMPLATES[1], 4],
                [TEMPLATES[0], 1],
              ]
            : [
                [TEMPLATES[2], 5],
                [TEMPLATES[1], 1],
              ],
      issuers: kind === 0 ? ['syn-issuer-01', 'syn-issuer-02'] : ['syn-issuer-03'],
    };
  });
  // the day's pool of network hints (holders' networks), shared by everyone
  const hintPools = new Map<number, string[]>();
  const hintOf = (at: number) => {
    const day = Math.floor(at / DAY_MS);
    if (!hintPools.has(day))
      hintPools.set(
        day,
        Array.from({ length: 60 }, () => rng.hex(32)),
      );
    return rng.pick(hintPools.get(day)!);
  };
  const device = () => {
    const platform = rng.chance(0.78) ? 'android' : 'ios';
    return { device_platform: platform, wallet_version: rng.chance(0.6) ? '1.0.0' : '1.0.1' };
  };

  let order = 0;
  const rows: (SyntheticRow & { _order: number })[] = [];
  const emit = (
    at: number,
    fields: Partial<SyntheticRow> & { event_type: string },
    anomaly: AnomalyType | null,
  ) => {
    rows.push({
      occurred_at: new Date(Math.round(at)).toISOString(),
      org: null,
      session: null,
      template_id: null,
      template_version: null,
      credential_type: null,
      issuer_org: null,
      outcome: null,
      reason_codes: [],
      status_result: null,
      status_age_seconds: null,
      fetch_after_create_ms: null,
      response_after_fetch_ms: null,
      verification_duration_ms: null,
      // NFR-07 server timings (schema version 2): not modelled by the generator
      handling_ms: null,
      request_object_ms: null,
      request_fetch_count: null,
      device_platform: null,
      wallet_version: null,
      network_hint: null,
      // schema version 3 signals (Decisions 071, 072): not modelled here; the Python pipeline (ai-service/pipeline) does
      credential_verifications_1h: null,
      credential_distinct_verifiers_1h: null,
      device_unrecognised: null,
      org_distinct_credentials_1h: null,
      org_seconds_since_last_session: null,
      // schema version 5 (Decision 083): no event ids and no scores in this superseded generator
      event: null,
      scored_event: null,
      anomaly_status: null,
      anomaly_label: null,
      anomaly_score: null,
      anomaly_threshold: null,
      anomaly_model_version: null,
      anomaly_contract_version: null,
      anomaly_reasons: null,
      anomaly_not_scored_reason: null,
      anomaly_latency_ms: null,
      anomaly_scored_at: null,
      schema_version: EVENT_SCHEMA_VERSION,
      // Decision 089: no human reviews in synthetic data
      review_decision: null,
      review_category: null,
      ...fields,
      is_anomaly: anomaly !== null,
      anomaly_type: anomaly,
      is_synthetic: true,
      _order: order++,
    });
  };

  let sessions = 0;
  /**
   * One session from creation to its end, as the backend would record it. `force` fixes parts of it for anomalies:
   * the result, its codes, no fetch at all, an extra number of fetches.
   */
  const session = (
    org: Org,
    t0: number,
    anomaly: AnomalyType | null,
    force: {
      result?: 'verified' | 'rejected' | 'unfetched';
      codes?: string[];
      status?: { result: string; age: number };
      hint?: string;
      fetches?: number;
    } = {},
  ) => {
    sessions += 1;
    const template = rng.weighted(org.templates);
    const id = rng.uuid();
    const base = {
      org: org.id,
      session: id,
      template_id: template.id,
      template_version: template.version,
    };
    emit(t0, { ...base, event_type: 'session_created', request_fetch_count: 0 }, anomaly);
    const unfetched = force.result === 'unfetched' || (!force.result && rng.chance(0.06));
    if (!force.result && rng.chance(0.02)) {
      emit(
        t0 + rng.int(30_000, 200_000),
        {
          ...base,
          event_type: 'cancelled',
          outcome: 'cancelled',
          request_fetch_count: 0,
        },
        anomaly,
      );
      return;
    }
    if (unfetched) {
      emit(
        t0 + SESSION_TTL_MS,
        {
          ...base,
          event_type: 'expired',
          outcome: 'expired',
          request_fetch_count: 0,
        },
        anomaly,
      );
      return;
    }
    const wallet = { ...device(), network_hint: force.hint ?? hintOf(t0) };
    const fetchAfter = Math.min(rng.lognormal(25_000), SESSION_TTL_MS - 60_000);
    const t1 = t0 + fetchAfter;
    const fetches = force.fetches ?? (rng.chance(0.03) ? 2 : 1);
    for (let n = 1; n <= fetches; n += 1)
      emit(
        t1 + (n - 1) * rng.int(5_000, 20_000),
        {
          ...base,
          ...wallet,
          event_type: 'request_retrieved',
          request_fetch_count: n,
          fetch_after_create_ms: fetchAfter,
        },
        anomaly,
      );
    const timing = { request_fetch_count: fetches, fetch_after_create_ms: fetchAfter };
    if (!force.result && rng.chance(0.05)) {
      emit(
        t1 + rng.lognormal(15_000),
        {
          ...base,
          ...wallet,
          ...timing,
          event_type: 'declined',
          outcome: 'declined',
          reason_codes: ['access_denied'],
        },
        anomaly,
      );
      return;
    }
    if (!force.result && rng.chance(0.03)) {
      emit(
        t0 + SESSION_TTL_MS,
        { ...base, ...timing, event_type: 'expired', outcome: 'expired' },
        anomaly,
      );
      return;
    }
    const answerAfter = Math.min(rng.lognormal(40_000), SESSION_TTL_MS - fetchAfter - 1_000);
    const t2 = t1 + answerAfter;
    const answered = { ...base, ...wallet, ...timing, response_after_fetch_ms: answerAfter };
    emit(t2, { ...answered, event_type: 'response_received' }, anomaly);
    const result = force.result ?? (rng.chance(0.88) ? 'verified' : 'rejected');
    let codes: string[] = [];
    if (result === 'rejected') {
      codes = force.codes ?? [rng.weighted(REJECTIONS)];
      if (!force.codes && rng.chance(0.1))
        codes = [...new Set([...codes, rng.weighted(REJECTIONS)])];
    }
    const statusCode = codes.find((c) => STATUS_OF_CODE[c]);
    const status = force.status ?? {
      result: statusCode ? STATUS_OF_CODE[statusCode]! : 'active',
      age: statusCode === 'status_stale' ? rng.int(301, 900) : 0,
    };
    const signatureChecked = !codes.includes('invalid_signature');
    const t3 = t2 + rng.int(3, 15);
    const final = {
      ...answered,
      credential_type: signatureChecked ? template.vct : null,
      issuer_org: signatureChecked ? rng.pick(org.issuers) : null,
      reason_codes: codes,
      status_result: signatureChecked ? status.result : null,
      status_age_seconds: signatureChecked ? status.age : null,
      verification_duration_ms: rng.lognormal(5, 0.4),
    };
    emit(
      t3,
      {
        ...final,
        event_type: result,
        outcome: result === 'verified' ? 'accepted' : 'rejected',
      },
      anomaly,
    );
    if (rng.chance(0.7))
      emit(
        t3 + rng.lognormal(240_000),
        {
          ...final,
          event_type: 'result_viewed',
          outcome: result === 'verified' ? 'accepted' : 'rejected',
          device_platform: null,
          wallet_version: null,
          network_hint: null,
          verification_duration_ms: null,
        },
        anomaly,
      );
  };

  /** A time on `day` at a Colombo clock time (hours, fractional). */
  const colombo = (day: number, hours: number) =>
    start.getTime() + day * DAY_MS + hours * 3600_000 - COLOMBO_OFFSET_MS;
  /** Working-hour clock times: 08:30-18:00 Colombo, a dip at lunch. */
  const workingHour = () => {
    for (;;) {
      const h = 8.5 + rng.next() * 9.5;
      if (h >= 12.5 && h < 13.5 && rng.chance(0.6)) continue;
      return h;
    }
  };

  // Normal traffic
  for (let day = 0; day < options.days; day += 1) {
    // the weekday in Colombo at noon of that day
    const weekday = new Date(colombo(day, 12) + COLOMBO_OFFSET_MS).getUTCDay();
    const factor = weekday === 0 ? 0.1 : weekday === 6 ? 0.5 : 1;
    for (const org of orgs) {
      const count = Math.round(org.dailySessions * factor * (0.7 + rng.next() * 0.6));
      for (let i = 0; i < count; i += 1) session(org, colombo(day, workingHour()), null);
    }
  }
  const normalRows = rows.length;

  // Anomalies until their share reaches the target
  const byType = Object.fromEntries(
    ANOMALY_TYPES.map((t) => [t, { episodes: 0, rows: 0 }]),
  ) as SyntheticSummary['byType'];
  const target =
    options.anomalyRate === 0
      ? 0
      : Math.round((options.anomalyRate * normalRows) / (1 - options.anomalyRate));
  let anomalyRows = 0;
  let next = rng.int(0, ANOMALY_TYPES.length - 1);
  while (anomalyRows < target) {
    const type = ANOMALY_TYPES[next % ANOMALY_TYPES.length]!;
    next += 1;
    const before = rows.length;
    const org = rng.pick(orgs);
    const day = rng.int(0, options.days - 1);
    const at = colombo(day, workingHour());
    switch (type) {
      case 'burst_sessions': {
        const n = rng.int(30, 60);
        for (let i = 0; i < n; i += 1)
          session(org, at + rng.int(0, 600_000), type, {
            result: rng.chance(0.8) ? 'unfetched' : 'verified',
          });
        break;
      }
      case 'high_failure_rate': {
        const n = rng.int(15, 25);
        for (let i = 0; i < n; i += 1)
          session(org, at + rng.int(0, 3_600_000), type, {
            result: rng.chance(0.85) ? 'rejected' : 'verified',
            codes: [rng.weighted(REJECTIONS)],
          });
        break;
      }
      case 'odd_hour_activity': {
        const n = rng.int(8, 15);
        for (let i = 0; i < n; i += 1) session(org, colombo(day, 1 + rng.next() * 3), type);
        break;
      }
      case 'replay_attempts': {
        // a captured presentation sent again and again: wrong nonce on new sessions, then refusals of a used one
        const hint = rng.hex(32);
        const n = rng.int(6, 12);
        for (let i = 0; i < n; i += 1)
          session(org, at + rng.int(0, 900_000), type, {
            result: 'rejected',
            codes: ['wrong_nonce'],
            hint,
          });
        const used = rows.at(-1)!;
        for (let i = 0; i < rng.int(3, 8); i += 1)
          emit(
            at + 900_000 + i * rng.int(10_000, 60_000),
            {
              org: org.id,
              session: used.session,
              template_id: used.template_id,
              template_version: used.template_version,
              event_type: 'submission_refused',
              outcome: 'refused',
              reason_codes: ['session_closed'],
              network_hint: hint,
              ...device(),
            },
            type,
          );
        break;
      }
      case 'fetch_limit_abuse': {
        const hint = rng.hex(32);
        session(org, at, type, { hint, fetches: 3, result: 'verified' });
        const abused = rows.find((r) => r._order === before)!;
        for (let i = 0; i < rng.int(10, 20); i += 1)
          emit(
            at + 120_000 + i * rng.int(2_000, 15_000),
            {
              org: org.id,
              session: abused.session,
              template_id: abused.template_id,
              template_version: abused.template_version,
              event_type: 'request_fetch_limit_exceeded',
              request_fetch_count: 3,
              network_hint: hint,
              device_platform: 'unknown',
            },
            type,
          );
        break;
      }
      case 'stale_status_spike': {
        const n = rng.int(10, 20);
        for (let i = 0; i < n; i += 1)
          session(org, at + rng.int(0, 3_600_000), type, {
            result: 'rejected',
            codes: ['status_stale'],
            status: { result: 'stale', age: rng.int(400, 900) },
          });
        break;
      }
    }
    byType[type].episodes += 1;
    byType[type].rows += rows.length - before;
    anomalyRows += rows.length - before;
  }

  rows.sort((a, b) =>
    a.occurred_at < b.occurred_at ? -1 : a.occurred_at > b.occurred_at ? 1 : a._order - b._order,
  );
  const clean: SyntheticRow[] = rows.map(({ _order: _, ...row }) => row);
  return {
    rows: clean,
    summary: {
      rows: clean.length,
      normalRows,
      anomalyRows,
      anomalyShare: clean.length === 0 ? 0 : anomalyRows / clean.length,
      sessions,
      byType,
      from: start.toISOString(),
      to: end.toISOString(),
    },
  };
}

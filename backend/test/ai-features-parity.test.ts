/**
 * Feature parity with the Python pipeline (Decision 084): every golden sequence of docs/api/ai-service/golden/ (written by
 * `python -m pipeline.golden`, which runs the dataset pipeline's own code: export_real.load_real â†’ features_context â†’
 * contract_parts) is loaded into a fresh database as stored events, and buildScoreRequest() must build EXACTLY the request
 * the pipeline built for each event (deep equality, every field, every number). ai-service/tests/test_pipeline_golden.py
 * checks the files are what the pipeline builds today. A failure here = the two definitions differ: fix the side that is
 * wrong; regenerate the goldens only on a deliberate change of a definition (docs/ai/integration.md Â§6).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../src/db/client.js';
import {
  organisations,
  organisationStaff,
  verificationEventChains,
  verificationEvents,
  verificationSessions,
  verifierProfiles,
  type VerificationEvent,
} from '../src/db/schema.js';
import {
  buildScoreRequest,
  CONTRACT_VERSION,
  type ScoreRequest,
} from '../src/services/ai-features.js';
import { freshDatabase } from './db/helpers.js';

const GOLDEN_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'docs',
  'api',
  'ai-service',
  'golden',
);

type GoldenEvent = Record<string, unknown> & {
  occurred_at: string;
  event_type: string;
  org: string | null;
  session: string | null;
  event: string;
};
interface Golden {
  name: string;
  contract_version: string;
  events: GoldenEvent[];
  expected: (ScoreRequest | null)[];
}

const goldens: Golden[] = readdirSync(GOLDEN_DIR)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(readFileSync(path.join(GOLDEN_DIR, f), 'utf8')) as Golden);

/** The pipeline's organisation names ARE the organisation ids here: chain keys org:alpha < org:bravo < â€¦ < platform in every collation. */
const ORGS = [...new Set(goldens.flatMap((g) => g.events.map((e) => e.org)))].filter(
  (o): o is string => o !== null,
);

const hex = () => randomBytes(32).toString('hex');
const optional = <T>(e: GoldenEvent, key: string): T | null => (e[key] ?? null) as T | null;

let database: Database;
const staffOf = new Map<string, string>();

// a fresh database per sequence: the sequences share organisations and days, and must not see each other
beforeEach(async () => {
  database = await freshDatabase();
  staffOf.clear();
  await database.db
    .insert(organisations)
    .values(ORGS.map((id) => ({ id, name: `Golden ${id}`, canIssue: false, canVerify: true })));
  await database.db.insert(verifierProfiles).values(
    ORGS.map((id) => ({
      organisationId: id,
      displayName: `Golden ${id}`,
      legalName: `Golden ${id} (Pvt) Ltd`,
      website: `https://${id}.example`,
    })),
  );
  for (const id of ORGS) {
    const [staff] = await database.db
      .insert(organisationStaff)
      .values({
        organisationId: id,
        email: `officer@${id}.example`,
        displayName: 'Officer',
        verifierRole: 'verifier_officer',
        passwordHash: 'scrypt$unused',
      })
      .returning({ id: organisationStaff.id });
    staffOf.set(id, staff!.id);
  }
});
afterEach(async () => {
  await database.close();
});

/** Loads one sequence (its own sessions, chains and events, in file order = the export's order) and returns the stored rows. */
async function load(golden: Golden): Promise<VerificationEvent[]> {
  const sessionIds = new Map<string, string>();
  const eventIds = new Map<string, string>();
  const chains = new Map<string, { seq: number; hash: string | null }>();
  const rows: VerificationEvent[] = [];
  await database.db.transaction(async (tx) => {
    for (const e of golden.events) {
      if (e.session === null || sessionIds.has(e.session)) continue;
      const id = randomUUID();
      const at = new Date(e.occurred_at);
      await tx.insert(verificationSessions).values({
        id,
        organisationId: e.org!,
        staffId: staffOf.get(e.org!)!,
        templateId: 'employment-verification',
        templateVersion: 1,
        requestHandleHash: randomBytes(32).toString('base64url'),
        state: randomBytes(32).toString('base64url'),
        createdAt: at,
        expiresAt: new Date(at.getTime() + 300_000),
      });
      sessionIds.set(e.session, id);
    }
    for (const e of golden.events) {
      const chainKey = e.org === null ? 'platform' : `org:${e.org}`;
      let chain = chains.get(chainKey);
      if (chain === undefined) {
        await tx.insert(verificationEventChains).values({ chainKey });
        chain = { seq: 0, hash: null };
        chains.set(chainKey, chain);
      }
      const id = randomUUID();
      eventIds.set(e.event, id);
      const eventHash = hex();
      const scored = optional<string>(e, 'scored_event');
      const [row] = await tx
        .insert(verificationEvents)
        .values({
          id,
          chainKey,
          chainSeq: chain.seq + 1,
          occurredAt: new Date(e.occurred_at),
          eventType: e.event_type as VerificationEvent['eventType'],
          orgId: e.org,
          sessionId: e.session === null ? null : sessionIds.get(e.session)!,
          templateId: optional(e, 'template_id'),
          templateVersion: optional(e, 'template_version'),
          credentialType: optional(e, 'credential_type'),
          outcome: optional(e, 'outcome'),
          reasonCodes: (e.reason_codes as string[] | undefined) ?? [],
          statusResult: optional(e, 'status_result'),
          statusAgeSeconds: optional(e, 'status_age_seconds'),
          fetchAfterCreateMs: optional(e, 'fetch_after_create_ms'),
          responseAfterFetchMs: optional(e, 'response_after_fetch_ms'),
          verificationDurationMs: optional(e, 'verification_duration_ms'),
          requestFetchCount: optional(e, 'request_fetch_count'),
          devicePlatform: optional(e, 'device_platform'),
          walletVersion: optional(e, 'wallet_version'),
          networkHint: optional(e, 'network_hint'),
          schemaVersion: e.schema_version as number,
          prevHash: chain.hash,
          eventHash,
          credentialVerifications1h: optional(e, 'credential_verifications_1h'),
          credentialDistinctVerifiers1h: optional(e, 'credential_distinct_verifiers_1h'),
          deviceUnrecognised: optional(e, 'device_unrecognised'),
          orgDistinctCredentials1h: optional(e, 'org_distinct_credentials_1h'),
          scoredEventId: scored === null ? null : eventIds.get(scored)!,
          anomalyStatus: optional(e, 'anomaly_status'),
          anomalyLabel: optional(e, 'anomaly_label'),
          anomalyScore: optional(e, 'anomaly_score'),
          anomalyThreshold: optional(e, 'anomaly_threshold'),
          anomalyModelVersion: optional(e, 'anomaly_model_version'),
          anomalyContractVersion: optional(e, 'anomaly_contract_version'),
          anomalyReasons: optional(e, 'anomaly_reasons'),
          anomalyNotScoredReason: optional(e, 'anomaly_not_scored_reason'),
          anomalyLatencyMs: optional(e, 'anomaly_latency_ms'),
          anomalyScoredAt:
            optional<string>(e, 'anomaly_scored_at') === null
              ? null
              : new Date(e.anomaly_scored_at as string),
        })
        .returning();
      chain.seq += 1;
      chain.hash = eventHash;
      rows.push(row!);
    }
    for (const [chainKey, chain] of chains) {
      await tx
        .update(verificationEventChains)
        .set({ lastSeq: chain.seq, lastHash: chain.hash })
        .where(eqChain(chainKey));
    }
  });
  return rows;
}

const eqChain = (key: string) => eq(verificationEventChains.chainKey, key);

describe('feature parity with the Python pipeline (Decision 084)', () => {
  it('finds every golden sequence, each for this contract version', () => {
    expect(goldens.map((g) => g.name).sort()).toEqual(
      ['clock', 'inert', 'rounding', 'ties', 'windows'].sort(),
    );
    for (const g of goldens) {
      expect(g.contract_version).toBe(CONTRACT_VERSION);
      expect(g.expected).toHaveLength(g.events.length);
    }
  });

  for (const golden of goldens) {
    it(`${golden.name}: buildScoreRequest() = the pipeline's request for every event`, async () => {
      const rows = await load(golden);
      let compared = 0;
      for (const [i, row] of rows.entries()) {
        const expected = golden.expected[i];
        if (row.eventType === 'anomaly_scored') {
          expect(expected).toBeNull(); // a score is never scored, and never counted
          continue;
        }
        expect(
          await buildScoreRequest(database.db, row),
          `${golden.name} ${golden.events[i]!.event}`,
        ).toStrictEqual(expected);
        compared += 1;
      }
      expect(compared).toBeGreaterThan(0);
    });
  }
});

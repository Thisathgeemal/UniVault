/**
 * Migration 0028 (Decision 083): the anomaly fields' CHECKs on verification_events (anomaly_scored rows only, a consistent
 * set, schema version 5) and on verification_results, and recordEvent()'s rule that a score and the anomaly_scored type
 * go together.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/db/client.js';
import { verificationEventChains, verificationEvents } from '../src/db/schema.js';
import { notScored } from '../src/services/anomaly-scoring.js';
import { recordEvent, type AnomalyFields } from '../src/services/verification-events.js';
import { dbError, freshDatabase } from './db/helpers.js';

const AT = new Date('2026-12-13T05:00:00.000Z');
const SCORED: AnomalyFields = {
  status: 'scored',
  label: 'suspicious',
  score: 0.8,
  threshold: 0.6,
  modelVersion: 'iforest-v1',
  contractVersion: '1.2',
  reasons: ['org_sessions_1h'],
  notScoredReason: null,
  latencyMs: 5,
  scoredAt: AT,
};

let database: Database;
let seq = 0;
beforeAll(async () => {
  database = await freshDatabase();
  await database.db.insert(verificationEventChains).values({ chainKey: 'platform' });
});
afterAll(async () => {
  await database.close();
});

/** A raw platform-chain row (the CHECKs see it as it is; the chain head is not kept: CHECKs only). */
const insert = (fields: Partial<typeof verificationEvents.$inferInsert>) =>
  database.db.insert(verificationEvents).values({
    id: randomUUID(),
    chainKey: 'platform',
    chainSeq: (seq += 1),
    occurredAt: AT,
    eventType: 'anomaly_scored',
    orgId: null,
    sessionId: null,
    schemaVersion: 5,
    eventHash: randomBytes(32).toString('hex'),
    prevHash: seq === 1 ? null : randomBytes(32).toString('hex'),
    orgDistinctCredentials1h: 0,
    scoredEventId: randomUUID(),
    anomalyStatus: 'scored',
    anomalyLabel: 'suspicious',
    anomalyScore: 0.8,
    anomalyThreshold: 0.6,
    anomalyModelVersion: 'iforest-v1',
    anomalyContractVersion: '1.2',
    anomalyReasons: ['org_sessions_1h'],
    anomalyLatencyMs: 5,
    anomalyScoredAt: AT,
    ...fields,
  });

describe('migration 0028: verification_events', () => {
  it('accepts a consistent score and a consistent Not Scored', async () => {
    await insert({});
    await insert({ anomalyLabel: 'normal', anomalyScore: 0.5999, anomalyReasons: [] });
    await insert({
      anomalyStatus: 'not_scored',
      anomalyLabel: null,
      anomalyScore: null,
      anomalyThreshold: null,
      anomalyModelVersion: null,
      anomalyContractVersion: null,
      anomalyReasons: null,
      anomalyNotScoredReason: 'queue_full',
      anomalyLatencyMs: null,
    });
  });

  it.each([
    ['label not score >= threshold', { anomalyLabel: 'normal' }],
    ['score above 1', { anomalyScore: 1.01, anomalyLabel: 'suspicious' }],
    ['threshold 1', { anomalyThreshold: 1 }],
    ['a model version with capitals', { anomalyModelVersion: 'IForest' }],
    ['contract 1.3', { anomalyContractVersion: '1.3' }],
    ['six reasons', { anomalyReasons: ['a', 'b', 'c', 'd', 'e', 'f'] }],
    ['a reason that is not a field name', { anomalyReasons: ['Org Sessions'] }],
    ['a negative latency', { anomalyLatencyMs: -1 }],
    ['no time', { anomalyScoredAt: null }],
    ['a reason AND a score', { anomalyNotScoredReason: 'timeout' }],
    ['an unknown status', { anomalyStatus: 'maybe' }],
    [
      'an unknown Not Scored reason',
      {
        anomalyStatus: 'not_scored',
        anomalyLabel: null,
        anomalyScore: null,
        anomalyThreshold: null,
        anomalyModelVersion: null,
        anomalyContractVersion: null,
        anomalyReasons: null,
        anomalyNotScoredReason: 'busy',
      },
    ],
    ['no scored event', { scoredEventId: null }],
    ['a template on a score', { templateId: 'employment-verification', templateVersion: 1 }],
    ['reason codes on a score', { reasonCodes: ['malformed'] }],
    ['schema version 4', { schemaVersion: 4 }],
    [
      'a score on a verification event',
      { eventType: 'submission_refused', outcome: 'refused', reasonCodes: ['malformed'] },
    ],
  ] as const)('refuses %s', async (_name, fields) => {
    expect(
      await dbError(insert(fields as Partial<typeof verificationEvents.$inferInsert>)),
    ).toMatch(/verification_events_(anomaly|type|schema_version|org_context)/);
  });
});

describe('recordEvent(): a score and anomaly_scored go together', () => {
  it('refuses anomaly_scored without a score or a scored event, and a score on another type', async () => {
    const base = { occurredAt: AT, orgId: null, sessionId: null };
    await expect(
      database.db.transaction((tx) => recordEvent(tx, { ...base, type: 'anomaly_scored' })),
    ).rejects.toThrow(TypeError);
    await expect(
      database.db.transaction((tx) =>
        recordEvent(tx, { ...base, type: 'anomaly_scored', anomaly: SCORED }),
      ),
    ).rejects.toThrow(TypeError);
    await expect(
      database.db.transaction((tx) =>
        recordEvent(tx, {
          ...base,
          type: 'submission_refused',
          outcome: 'refused',
          reasonCodes: ['malformed'],
          anomaly: SCORED,
          scoredEventId: randomUUID(),
        }),
      ),
    ).rejects.toThrow(TypeError);
  });

  it('writes a Not Scored event on the platform chain', async () => {
    const own = await freshDatabase();
    try {
      const row = await own.db.transaction((tx) =>
        recordEvent(tx, {
          type: 'anomaly_scored',
          occurredAt: AT,
          orgId: null,
          sessionId: null,
          scoredEventId: randomUUID(),
          anomaly: notScored('timeout', 301.6, AT),
        }),
      );
      expect(row).toMatchObject({
        chainKey: 'platform',
        schemaVersion: 5,
        anomalyStatus: 'not_scored',
        anomalyNotScoredReason: 'timeout',
        anomalyLatencyMs: 302,
        reasonCodes: [],
      });
    } finally {
      await own.close();
    }
  });
});

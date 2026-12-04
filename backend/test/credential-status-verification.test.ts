/**
 * credentialStatus.lookupForVerification() (Decision 061): the verifier's internal status lookup returns the effective
 * status and when the issuer last changed it (issued / revoked / superseded / expired), or unknown with no time. The
 * database is a stub returning one row: the real query runs in verification-results.test.ts.
 */
import { describe, expect, it } from 'vitest';
import type { Db } from '../src/db/client.js';
import { createCredentialStatusService } from '../src/services/credential-status.js';

const AT = new Date('2026-12-04T08:00:00Z');
const ISSUED = new Date('2026-11-01T08:00:00Z');
const REVOKED = new Date('2026-12-01T08:00:00Z');
const SUPERSEDED = new Date('2026-12-02T08:00:00Z');
const EXPIRES = new Date('2027-11-01T08:00:00Z');
const ID = 'C0FFEE00-0000-4000-8000-000000000001';

interface Row {
  status: 'pending' | 'valid' | 'revoked' | 'superseded';
  expiresAt: Date;
  issuedAt: Date | null;
  revokedAt: Date | null;
  supersededAt: Date | null;
}

/** A database whose one SELECT answers `rows`; records the queries it was asked. */
function stubDb(rows: Row[]) {
  let queries = 0;
  const db = {
    select: () => ({
      from: () => ({
        where: () => {
          queries += 1;
          return Promise.resolve(rows);
        },
      }),
    }),
  } as unknown as Pick<Db, 'select'>;
  return { db, queries: () => queries };
}

const row = (overrides: Partial<Row>): Row => ({
  status: 'valid',
  expiresAt: EXPIRES,
  issuedAt: ISSUED,
  revokedAt: null,
  supersededAt: null,
  ...overrides,
});

const lookup = (rows: Row[], at = AT) =>
  createCredentialStatusService(stubDb(rows).db).lookupForVerification('employer-a', ID, at);

describe('lookupForVerification() (Decision 061)', () => {
  it('valid: the issue time', async () => {
    await expect(lookup([row({})])).resolves.toEqual({ status: 'valid', statusUpdatedAt: ISSUED });
  });

  it('revoked: the revocation time', async () => {
    await expect(lookup([row({ status: 'revoked', revokedAt: REVOKED })])).resolves.toEqual({
      status: 'revoked',
      statusUpdatedAt: REVOKED,
    });
  });

  it('superseded: the time it was replaced', async () => {
    await expect(
      lookup([row({ status: 'superseded', supersededAt: SUPERSEDED })]),
    ).resolves.toEqual({ status: 'superseded', statusUpdatedAt: SUPERSEDED });
  });

  it('expired (computed): the expiry time', async () => {
    await expect(lookup([row({})], EXPIRES)).resolves.toEqual({
      status: 'expired',
      statusUpdatedAt: EXPIRES,
    });
  });

  it('a stored time that is missing reads as null, never as another time', async () => {
    await expect(lookup([row({ status: 'revoked', revokedAt: null })])).resolves.toEqual({
      status: 'revoked',
      statusUpdatedAt: null,
    });
  });

  it('no record (unknown id or another issuer): unknown, no time', async () => {
    await expect(lookup([])).resolves.toEqual({ status: 'unknown', statusUpdatedAt: null });
  });

  it('never signed (pending, or revoked while pending): unknown, like no record', async () => {
    await expect(lookup([row({ status: 'pending', issuedAt: null })])).resolves.toEqual({
      status: 'unknown',
      statusUpdatedAt: null,
    });
    await expect(
      lookup([row({ status: 'revoked', issuedAt: null, revokedAt: REVOKED })]),
    ).resolves.toEqual({ status: 'unknown', statusUpdatedAt: null });
  });

  it('one query per lookup', async () => {
    const stub = stubDb([row({})]);
    await createCredentialStatusService(stub.db).lookupForVerification('employer-a', ID, AT);
    expect(stub.queries()).toBe(1);
  });
});

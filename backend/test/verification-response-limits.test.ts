/**
 * Conformance of the wallet's answer at the response_uri (POST /api/v1/verifications/<handle>/response, OpenID4VP 1.0
 * direct_post; docs/api/verification-sessions-api.md §4.3, presentation-verification.md §2.1–§2.2), item by item of the
 * S3 audit (a–j), against the real backend with real presentations signed by the backend's issuance path:
 *   a Content-Type          b body size              c session association (state, newest nonce)
 *   d vp_token XOR error    e presentation limits    f time limit and failed lookups (fail closed)
 *   g ended sessions        h duplicates             i rate limit, no-store     j nothing of the answer logged
 */
import { performance } from 'node:perf_hooks';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  jsonDepthWithin,
  MAX_DISCLOSURES,
  MAX_JSON_DEPTH,
  MAX_PRESENTATIONS,
  MAX_QUERIES,
  MAX_VP_TOKEN_LENGTH,
} from '../src/services/presentation-verification.js';
import { STAFF } from './auth-helpers.js';
import {
  claimValues,
  createVerificationWorld,
  EMPLOYMENT,
  EMPLOYMENT_NAMES,
  UNKNOWN_HANDLE,
  vpToken,
  type Fetched,
  type VerificationWorld,
} from './verification-world.js';

const TIMEOUT_MS = 1_500;
const NOT_AVAILABLE = {
  error: 'invalid_request',
  error_description: 'This request is not available',
};
const MALFORMED = { error: 'invalid_request', error_description: 'The response is malformed' };

let w: VerificationWorld;
beforeAll(async () => {
  w = await createVerificationWorld({}, { timeoutMs: TIMEOUT_MS });
});
afterAll(async () => {
  await w.close();
});
beforeEach(() => {
  w.now = new Date();
  w.delayMs = 0;
  w.statusLookupFails = false;
});

/** A fetched session and a valid presentation for it. */
async function ready(): Promise<{ session: Fetched; token: string }> {
  const session = await w.fetched();
  return { session, token: await w.presentation(EMPLOYMENT_NAMES, session) };
}
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const nested = (depth: number) => '['.repeat(depth) + ']'.repeat(depth);

/** The session is refused and unchanged (status and version). */
async function unchanged(
  session: Pick<Fetched, 'sessionId'>,
  before: { status: string; version: number },
) {
  const row = await w.sessionRow(session.sessionId);
  expect({ status: row.status, version: row.version }).toEqual(before);
}
const snapshot = async (session: Pick<Fetched, 'sessionId'>) => {
  const row = await w.sessionRow(session.sessionId);
  return { status: row.status, version: row.version };
};

describe('a. Content-Type: form-encoded only', () => {
  it.each([
    ['JSON', 'application/json'],
    ['plain text', 'text/plain'],
    ['multipart', 'multipart/form-data; boundary=x'],
  ])('a %s body is refused as malformed and changes nothing', async (_label, type) => {
    const { session, token } = await ready();
    const before = await snapshot(session);
    const body =
      type === 'application/json'
        ? JSON.stringify({ vp_token: vpToken(token), state: session.state })
        : `vp_token=${encodeURIComponent(vpToken(token))}&state=${session.state}`;
    const res = await request(w.t.app)
      .post(session.answerPath)
      .set('Content-Type', type)
      .send(body);
    expect([res.status, res.body]).toEqual([400, MALFORMED]);
    await unchanged(session, before);
  });
});

describe('b. body size: 256 KB for this route', () => {
  it('a body over 256 KB is refused: 413 with the OAuth body invalid_request, and changes nothing', async () => {
    const { session } = await ready();
    const before = await snapshot(session);
    const res = await w.answer(session, { vp_token: 'x'.repeat(270_000), state: session.state });
    expect([res.status, res.body]).toEqual([413, MALFORMED]);
    await unchanged(session, before);
  });

  it('a vp_token over MAX_VP_TOKEN_LENGTH but under the body cap is checked and rejected as malformed_presentation', async () => {
    const { session, token } = await ready();
    const padded = JSON.stringify({ [EMPLOYMENT]: [token], pad: 'p'.repeat(MAX_VP_TOKEN_LENGTH) });
    expect(padded.length).toBeGreaterThan(MAX_VP_TOKEN_LENGTH);
    const res = await w.answer(session, { vp_token: padded, state: session.state });
    expect([res.status, res.body]).toEqual([200, { univault_outcome: 'rejected' }]);
    expect(await w.resultRow(session.sessionId)).toMatchObject({
      firstFailureCode: 'malformed_presentation',
    });
  });
});

describe('c. session association: the handle, the state, the newest nonce', () => {
  it('without state: malformed; a wrong state is the same answer as an unknown handle', async () => {
    const { session, token } = await ready();
    const before = await snapshot(session);
    const missing = await w.answer(session, { vp_token: vpToken(token) });
    expect([missing.status, missing.body]).toEqual([400, MALFORMED]);
    const wrong = await w.answer(session, { vp_token: vpToken(token), state: 'x'.repeat(43) });
    const unknown = await w.answer(
      { answerPath: `/api/v1/verifications/${UNKNOWN_HANDLE}/response` },
      { vp_token: vpToken(token), state: session.state },
    );
    expect([wrong.status, wrong.body]).toEqual([400, NOT_AVAILABLE]);
    expect([unknown.status, unknown.body]).toEqual([wrong.status, wrong.body]);
    await unchanged(session, before);
  });

  it('only the newest nonce counts: an answer to an older fetch is rejected (wrong_nonce)', async () => {
    const session = await w.fetched();
    const newer = await w.fetchRequest(session.path); // a second fetch: a new nonce
    expect(newer.nonce).not.toBe(session.nonce);
    const stale = await w.presentation(EMPLOYMENT_NAMES, session);
    const res = await w.answer(session, { vp_token: vpToken(stale), state: newer.state });
    expect([res.status, res.body]).toEqual([200, { univault_outcome: 'rejected' }]);
    expect(await w.resultRow(session.sessionId)).toMatchObject({ firstFailureCode: 'wrong_nonce' });
  });

  it('an answer to the newest nonce is verified', async () => {
    const session = await w.fetched();
    const newer = { ...session, ...(await w.fetchRequest(session.path)) };
    const token = await w.presentation(EMPLOYMENT_NAMES, newer);
    const res = await w.answer(session, { vp_token: vpToken(token), state: newer.state });
    expect([res.status, res.body]).toEqual([200, { univault_outcome: 'accepted' }]);
  });
});

describe('d. exactly one of vp_token and error; error codes on the whitelist', () => {
  it('both, or neither, is malformed and changes nothing', async () => {
    const { session, token } = await ready();
    const before = await snapshot(session);
    for (const form of [
      { vp_token: vpToken(token), error: 'access_denied', state: session.state },
      { state: session.state },
    ]) {
      const res = await w.answer(session, form);
      expect([res.status, res.body]).toEqual([400, MALFORMED]);
    }
    await unchanged(session, before);
  });

  it.each([
    ['access_denied', 'access_denied'],
    ['an error not on the whitelist', 'wallet_error'],
  ])('%s: declined with %s (never the text the wallet sent)', async (_label, expected) => {
    const session = await w.fetched();
    const error = expected === 'access_denied' ? 'access_denied' : 'made_up_error';
    const res = await w.answer(session, {
      error,
      error_description: 'a description that is never stored',
      state: session.state,
    });
    expect([res.status, res.body]).toEqual([200, {}]);
    expect(await w.sessionRow(session.sessionId)).toMatchObject({
      status: 'declined',
      outcomeReasonCode: expected,
    });
    expect(w.logged.join('\n')).not.toContain('a description that is never stored');
  });
});

describe('e. presentation limits: malformed_presentation, quickly, never a crash', () => {
  const rejectedAs = async (session: Fetched, vp: string, code = 'malformed_presentation') => {
    const started = performance.now();
    const res = await w.answer(session, { vp_token: vp, state: session.state });
    const elapsed = performance.now() - started;
    expect([res.status, res.body]).toEqual([200, { univault_outcome: 'rejected' }]);
    const result = (await w.resultRow(session.sessionId))!;
    expect(result.firstFailureCode).toBe(code);
    expect(result.checks.map((c) => [c.id, c.status])).toEqual([
      ['issuer_signature', 'failed'],
      ['credential_integrity', 'failed'],
      ['holder_binding', 'not_checked'],
      ['revocation_status', 'not_checked'],
      ['policy', 'not_checked'],
    ]);
    return elapsed;
  };

  it(`more than ${MAX_QUERIES} query ids`, async () => {
    const { session, token } = await ready();
    const queries = Object.fromEntries(
      Array.from({ length: MAX_QUERIES + 1 }, (_, i) => [`q${i}`, [token]]),
    );
    await rejectedAs(session, JSON.stringify(queries));
  });

  it(`more than ${MAX_PRESENTATIONS} presentations for one query`, async () => {
    const { session, token } = await ready();
    await rejectedAs(
      session,
      JSON.stringify({ [EMPLOYMENT]: Array.from({ length: MAX_PRESENTATIONS + 1 }, () => token) }),
    );
  });

  it(`more than ${MAX_DISCLOSURES} disclosures in one credential`, async () => {
    const { session, token } = await ready();
    const parts = token.split('~');
    const extra = Array.from({ length: MAX_DISCLOSURES }, (_, i) => b64([`salt${i}`, `n${i}`, i]));
    const padded = [parts[0], ...parts.slice(1, -1), ...extra, parts.at(-1)].join('~');
    expect(padded.split('~').length - 2).toBeGreaterThan(MAX_DISCLOSURES);
    await rejectedAs(session, vpToken(padded));
  });

  it('a vp_token nested deeper than MAX_JSON_DEPTH (a 60 KB bracket bomb, 180 KB form-encoded, is refused at once)', async () => {
    const { session } = await ready();
    expect(await rejectedAs(session, `{"${EMPLOYMENT}":[${nested(30_000)}]}`)).toBeLessThan(5_000);
  });

  it('a disclosure nested deeper than MAX_JSON_DEPTH', async () => {
    const { session, token } = await ready();
    const parts = token.split('~');
    const deep = Buffer.from(`["salt","name",${nested(MAX_JSON_DEPTH + 1)}]`).toString('base64url');
    await rejectedAs(session, vpToken([parts[0], deep, ...parts.slice(1)].join('~')));
  });

  it('a key-binding JWT header nested deeper than MAX_JSON_DEPTH', async () => {
    const { session, token } = await ready();
    const parts = token.split('~');
    const kb = parts.at(-1)!.split('.');
    const deepHeader = Buffer.from(`{"a":${nested(MAX_JSON_DEPTH + 1)}}`).toString('base64url');
    await rejectedAs(
      session,
      vpToken([...parts.slice(0, -1), [deepHeader, ...kb.slice(1)].join('.')].join('~')),
    );
  });

  it('the depth rule: brackets inside strings and escaped quotes do not count', () => {
    expect(jsonDepthWithin(nested(MAX_JSON_DEPTH), MAX_JSON_DEPTH)).toBe(true);
    expect(jsonDepthWithin(nested(MAX_JSON_DEPTH + 1), MAX_JSON_DEPTH)).toBe(false);
    expect(jsonDepthWithin(JSON.stringify({ a: '[[[[[[[[[[[[[[[[[[[[' }), 2)).toBe(true);
    expect(jsonDepthWithin(JSON.stringify({ a: 'say \\"[[[[' }), 1)).toBe(true);
    expect(jsonDepthWithin('{"a":"\\"","b":[[[]]]}', 3)).toBe(false);
  });

  it('a real presentation is well within every limit', async () => {
    const { session, token } = await ready();
    expect(vpToken(token).length).toBeLessThan(MAX_VP_TOKEN_LENGTH / 2);
    const res = await w.answer(session, { vp_token: vpToken(token), state: session.state });
    expect(res.body).toEqual({ univault_outcome: 'accepted' });
  });
});

describe('f. the time limit and failed lookups fail closed', () => {
  it(`a check slower than the limit (${TIMEOUT_MS} ms here, 5 s by default) is rejected with internal_error`, async () => {
    const { session, token } = await ready();
    w.delayMs = TIMEOUT_MS + 500;
    const started = performance.now();
    const res = await w.answer(session, { vp_token: vpToken(token), state: session.state });
    const elapsed = performance.now() - started;
    expect([res.status, res.body]).toEqual([200, { univault_outcome: 'rejected' }]);
    expect(elapsed).toBeLessThan(TIMEOUT_MS + 450); // answered at the limit, not after the slow lookup
    const result = (await w.resultRow(session.sessionId))!;
    expect(result).toMatchObject({ outcome: 'rejected', firstFailureCode: 'internal_error' });
    expect(result.checks[0]).toMatchObject({ id: 'issuer_signature', status: 'failed' });
    expect(await w.disclosureRow(session.sessionId)).toBeUndefined();
    // the late check finishes and changes nothing
    await new Promise((r) => setTimeout(r, 700));
    expect(await w.sessionRow(session.sessionId)).toMatchObject({
      status: 'rejected',
      outcomeReasonCode: 'internal_error',
    });
  });

  it('a status lookup that fails: rejected with status_unavailable, never accepted', async () => {
    const { session, token } = await ready();
    w.statusLookupFails = true;
    const res = await w.answer(session, { vp_token: vpToken(token), state: session.state });
    expect(res.body).toEqual({ univault_outcome: 'rejected' });
    const result = (await w.resultRow(session.sessionId))!;
    expect(result.firstFailureCode).toBe('status_unavailable');
    expect(result.checks.find((c) => c.id === 'revocation_status')).toMatchObject({
      status: 'failed',
    });
  });
});

describe('g. expired, cancelled, completed and unknown: the same refusal, nothing changes', () => {
  it('four ended or unknown sessions answer exactly alike (only the request id differs)', async () => {
    const answers: unknown[] = [];

    const expired = await ready();
    w.now = new Date(w.now.getTime() + 6 * 60_000);
    answers.push(
      (
        await w.answer(expired.session, {
          vp_token: vpToken(expired.token),
          state: expired.session.state,
        })
      ).body,
    );
    expect(await w.sessionRow(expired.session.sessionId)).toMatchObject({ status: 'expired' });
    w.now = new Date();

    const cancelled = await ready();
    const cancel = await request(w.t.app)
      .post(`/api/v1/verifier/sessions/${cancelled.session.sessionId}/cancel`)
      .set(await w.bearer(STAFF.agencyOfficer));
    expect(cancel.status).toBe(200);
    const beforeCancelled = await snapshot(cancelled.session);
    answers.push(
      (
        await w.answer(cancelled.session, {
          vp_token: vpToken(cancelled.token),
          state: cancelled.session.state,
        })
      ).body,
    );
    await unchanged(cancelled.session, beforeCancelled);

    const completed = await ready();
    await w.answer(completed.session, {
      vp_token: vpToken(completed.token),
      state: completed.session.state,
    });
    const beforeCompleted = await snapshot(completed.session);
    answers.push(
      (
        await w.answer(completed.session, {
          vp_token: vpToken(completed.token),
          state: completed.session.state,
        })
      ).body,
    );
    await unchanged(completed.session, beforeCompleted);

    answers.push(
      (
        await w.answer(
          { answerPath: `/api/v1/verifications/${UNKNOWN_HANDLE}/response` },
          { vp_token: vpToken(completed.token), state: completed.session.state },
        )
      ).body,
    );
    for (const body of answers) expect(body).toEqual(NOT_AVAILABLE);
  });
});

describe('h. duplicates: only the first answer counts', () => {
  it('a second answer is refused; the result of the first stays', async () => {
    const { session, token } = await ready();
    const first = await w.answer(session, { vp_token: vpToken(token), state: session.state });
    expect(first.body).toEqual({ univault_outcome: 'accepted' });
    const result = await w.resultRow(session.sessionId);
    const second = await w.answer(session, { error: 'access_denied', state: session.state });
    expect([second.status, second.body]).toEqual([400, NOT_AVAILABLE]);
    expect(await w.resultRow(session.sessionId)).toEqual(result);
    expect(await w.sessionRow(session.sessionId)).toMatchObject({ status: 'verified' });
  });

  it('two answers at the same moment: exactly one is taken', async () => {
    const { session, token } = await ready();
    const form = { vp_token: vpToken(token), state: session.state };
    const both = await Promise.all([w.answer(session, form), w.answer(session, form)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(both.find((r) => r.status === 400)!.body).toEqual(NOT_AVAILABLE);
    expect(await w.sessionRow(session.sessionId)).toMatchObject({ status: 'verified' });
  });
});

describe('i. rate limit per IP and no-store', () => {
  it('every answer is no-store, accepted or refused', async () => {
    const { session, token } = await ready();
    const ok = await w.answer(session, { vp_token: vpToken(token), state: session.state });
    const refused = await w.answer(session, { vp_token: vpToken(token), state: session.state });
    for (const res of [ok, refused]) expect(res.headers['cache-control']).toBe('no-store');
  });

  it('beyond VERIFICATION_RATE_LIMIT_MAX per window the answer is temporarily_unavailable (429 inside)', async () => {
    const limited = await createVerificationWorld({ VERIFICATION_RATE_LIMIT_MAX: '3' });
    try {
      const statuses: number[] = [];
      let last: request.Response | undefined;
      for (let i = 0; i < 4; i += 1) {
        last = await limited.answer(
          { answerPath: `/api/v1/verifications/${UNKNOWN_HANDLE}/response` },
          { error: 'access_denied', state: 'x'.repeat(43) },
        );
        statuses.push(last.status);
      }
      expect(statuses.slice(0, 3)).toEqual([400, 400, 400]);
      expect(last!.body).toMatchObject({ error: 'temporarily_unavailable' });
      expect(last!.headers['cache-control']).toBe('no-store');
    } finally {
      await limited.close();
    }
  });
});

describe('j. nothing of the answer is logged', () => {
  it('no vp_token, disclosure, KB-JWT, nonce, state or claim value in any log line', async () => {
    w.logged.length = 0;
    const { session, token } = await ready();
    await w.answer(session, { vp_token: vpToken(token), state: session.state });
    const result = await w.resultOf(session.sessionId);
    expect(result.status).toBe(200);
    const parts = token.split('~');
    const log = w.logged.join('\n');
    for (const secret of [
      parts[0]!,
      ...parts.slice(1, -1),
      parts.at(-1)!,
      session.nonce,
      session.state,
      ...claimValues(result.body.disclosedClaims as Record<string, unknown>),
    ])
      expect(log).not.toContain(secret);
    expect(log).toContain('Verification response received');
  });
});
